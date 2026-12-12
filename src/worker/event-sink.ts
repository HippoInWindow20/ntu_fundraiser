import { DurableObject } from "cloudflare:workers";
import { MongoBulkWriteError, MongoClient, type Collection } from "mongodb";
import { EVENT_RETENTION_DAYS } from "../shared/analytics";

// Behavioral events go to MongoDB through this single Durable Object instance. It keeps
// one MongoClient open between requests and batches inserts, instead of every Worker
// request opening its own Mongo connection.

export interface ViewEvent {
  type: "view";
  fundraiser_id: number;
  user_id: number | null;
  session_id: string;
  src: string | null; // "search" | "home" | "direct" | ...
  q: string | null; // search query that led here, if any
  ua: string | null;
  ts: Date;
}

export interface SearchEvent {
  type: "search";
  q: string;
  filters: Record<string, string>;
  result_count: number;
  user_id: number | null;
  session_id: string;
  ts: Date;
}

export type BehaviorEvent = ViewEvent | SearchEvent;

/** Aggregation output rows are flat records of scalars. */
export type AnalysisRow = Record<string, string | number | null>;

const COLLECTION = { view: "view_events", search: "search_events" } as const;

/** insertMany where documents already stored by an earlier, partly failed attempt are skipped. */
async function insertIgnoringDuplicates<T extends { _id: string }>(collection: Collection<T>, docs: T[]) {
  try {
    await collection.insertMany(docs as never[], { ordered: false });
  } catch (err) {
    const writeErrors = err instanceof MongoBulkWriteError ? [err.writeErrors].flat() : [];
    if (writeErrors.length === 0 || writeErrors.some((e) => e.code !== 11000)) throw err;
  }
}
const FLUSH_SIZE = 50;
const FLUSH_DELAY_MS = 2000;

export class EventSink extends DurableObject<Env> {
  private client?: MongoClient;
  private indexesReady = false;
  private flushing?: Promise<void>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Pending events live in the object's own SQLite storage until MongoDB has them, so an
    // eviction or restart between log() and the flush alarm loses nothing.
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS pending (id INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL)");
  }

  private async db() {
    if (!this.client) {
      this.client = new MongoClient(this.env.MONGODB_URI, {
        maxPoolSize: 1,
        serverSelectionTimeoutMS: 5000,
      });
    }
    const db = this.client.db();
    if (!this.indexesReady) {
      await Promise.all([
        db.collection(COLLECTION.view).createIndex({ fundraiser_id: 1, ts: -1 }),
        // TTL: raw events are deleted after the retention period (daily_stats keeps the totals).
        db.collection(COLLECTION.view).createIndex({ ts: 1 }, { expireAfterSeconds: EVENT_RETENTION_DAYS * 86_400 }),
        db.collection(COLLECTION.search).createIndex({ ts: 1 }, { expireAfterSeconds: EVENT_RETENTION_DAYS * 86_400 }),
        db.collection("daily_stats").createIndex({ day: 1 }, { unique: true }), // required by $merge on: "day"
      ]);
      this.indexesReady = true;
    }
    return db;
  }

  /** Drop the client after a failure so the next call reconnects ("Topology is closed"). */
  private async reset() {
    const c = this.client;
    this.client = undefined;
    this.indexesReady = false;
    await c?.close().catch(() => {});
  }

  private pendingCount() {
    return this.ctx.storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM pending").one().n;
  }

  async log(event: BehaviorEvent) {
    // A stable _id makes retries idempotent: a batch that partly reached MongoDB can be resent.
    this.ctx.storage.sql.exec("INSERT INTO pending (event) VALUES (?)", JSON.stringify({ ...event, _id: crypto.randomUUID() }));
    if (this.pendingCount() >= FLUSH_SIZE) {
      await this.flush();
    } else if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + FLUSH_DELAY_MS);
    }
  }

  async alarm() {
    await this.flush();
  }

  /** Moves pending events to MongoDB; concurrent callers share one run. */
  flush(): Promise<void> {
    this.flushing ??= this.drain().finally(() => (this.flushing = undefined));
    return this.flushing;
  }

  private async drain() {
    for (;;) {
      const rows = this.ctx.storage.sql
        .exec<{ id: number; event: string }>("SELECT id, event FROM pending ORDER BY id LIMIT 500")
        .toArray();
      if (rows.length === 0) return;
      const batch = rows.map((r) => {
        const e = JSON.parse(r.event) as BehaviorEvent & { _id: string };
        return { ...e, ts: new Date(e.ts) };
      });
      try {
        const db = await this.db();
        for (const type of ["view", "search"] as const) {
          const docs = batch.filter((e) => e.type === type).map(({ type: _, ...doc }) => doc);
          if (docs.length) await insertIgnoringDuplicates(db.collection<{ _id: string }>(COLLECTION[type]), docs);
        }
      } catch (err) {
        console.error("EventSink flush failed", err);
        await this.reset();
        // Keep the events for the next attempt, but cap the backlog while MongoDB is unreachable.
        this.ctx.storage.sql.exec("DELETE FROM pending WHERE id <= (SELECT MAX(id) FROM pending) - 50000");
        await this.ctx.storage.setAlarm(Date.now() + 10_000);
        return;
      }
      this.ctx.storage.sql.exec("DELETE FROM pending WHERE id <= ?", rows.at(-1)!.id);
    }
  }

  /** Runs one of the predefined analysis pipelines. */
  async analyze(name: "funnel" | "searches" | "daily", params: { days: number }): Promise<AnalysisRow[]> {
    return (await this.runAnalysis(name, params)) as AnalysisRow[];
  }

  private async runAnalysis(name: "funnel" | "searches" | "daily", params: { days: number }) {
    await this.flush();
    const since = new Date(Date.now() - params.days * 86_400_000);
    try {
      const db = await this.db();
      switch (name) {
        case "funnel":
          // Views and unique viewers per fundraiser; the Worker joins donations from Postgres.
          return await db
            .collection(COLLECTION.view)
            .aggregate([
              { $match: { ts: { $gte: since } } },
              {
                $group: {
                  _id: "$fundraiser_id",
                  views: { $sum: 1 },
                  sessions: { $addToSet: "$session_id" },
                  from_search: { $sum: { $cond: [{ $eq: ["$src", "search"] }, 1, 0] } },
                },
              },
              { $project: { _id: 0, fundraiser_id: "$_id", views: 1, from_search: 1, unique_viewers: { $size: "$sessions" } } },
              { $sort: { views: -1 } },
              { $limit: 30 },
            ])
            .toArray();
        case "searches":
          // Most frequent queries, how often they found nothing, and how often a result was opened.
          return await db
            .collection(COLLECTION.search)
            .aggregate([
              { $match: { ts: { $gte: since }, q: { $ne: "" } } },
              { $group: { _id: { $toLower: "$q" }, searches: { $sum: 1 }, zero_results: { $sum: { $cond: [{ $eq: ["$result_count", 0] }, 1, 0] } }, avg_results: { $avg: "$result_count" } } },
              {
                $lookup: {
                  from: COLLECTION.view,
                  let: { q: "$_id" },
                  pipeline: [
                    { $match: { ts: { $gte: since }, src: "search" } },
                    { $match: { $expr: { $eq: [{ $toLower: "$q" }, "$$q"] } } },
                    { $count: "n" },
                  ],
                  as: "clicks",
                },
              },
              {
                $project: {
                  _id: 0,
                  q: "$_id",
                  searches: 1,
                  zero_results: 1,
                  avg_results: { $round: ["$avg_results", 1] },
                  clicks: { $ifNull: [{ $first: "$clicks.n" }, 0] },
                },
              },
              { $sort: { searches: -1 } },
              { $limit: 30 },
            ])
            .toArray();
        case "daily":
          return await db
            .collection("daily_stats")
            .find({ day: { $gte: since.toISOString().slice(0, 10) } }, { projection: { _id: 0 } })
            .sort({ day: 1 })
            .toArray();
      }
    } catch (err) {
      await this.reset();
      throw err;
    }
  }

  /** Daily cron: summarize yesterday's (Asia/Taipei) events into daily_stats. */
  async rollup(day: string) {
    await this.flush();
    const start = new Date(`${day}T00:00:00+08:00`);
    const end = new Date(start.getTime() + 86_400_000);
    const db = await this.db();
    await db
      .collection(COLLECTION.view)
      .aggregate([
        { $match: { ts: { $gte: start, $lt: end } } },
        { $group: { _id: null, views: { $sum: 1 }, sessions: { $addToSet: "$session_id" }, fundraisers: { $addToSet: "$fundraiser_id" } } },
        { $project: { _id: 0, day: { $literal: day }, views: 1, unique_viewers: { $size: "$sessions" }, fundraisers_viewed: { $size: "$fundraisers" } } },
        { $merge: { into: "daily_stats", on: "day", whenMatched: "merge", whenNotMatched: "insert" } },
      ])
      .toArray();
    await db
      .collection(COLLECTION.search)
      .aggregate([
        { $match: { ts: { $gte: start, $lt: end } } },
        { $group: { _id: null, searches: { $sum: 1 }, zero_result_searches: { $sum: { $cond: [{ $eq: ["$result_count", 0] }, 1, 0] } } } },
        { $project: { _id: 0, day: { $literal: day }, searches: 1, zero_result_searches: 1 } },
        { $merge: { into: "daily_stats", on: "day", whenMatched: "merge", whenNotMatched: "insert" } },
      ])
      .toArray();
  }
}
