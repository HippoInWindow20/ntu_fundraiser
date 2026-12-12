// Generates behavioral events in MongoDB (view_events, search_events, daily_stats) that agree
// with the Postgres data from `npm run db:seed`: every recent donation is preceded by a view
// from the same user, most viewers never donate, and search result counts are computed against
// the real fundraiser titles.
//
// Usage: npm run mongo:seed [-- --days 180]   (run after db:seed; raw events are kept 180 days)
import { MongoClient } from "mongodb";
import pg from "pg";
import { EVENT_RETENTION_DAYS } from "../src/shared/analytics.ts";
import { CLUBS, COMPETITIONS, FILL, ZERO_RESULT_QUERIES } from "./seed-content.ts";
import { DATABASE_URL, MONGODB_URI } from "./env.ts";

const args = process.argv.slice(2);
const DAYS = Math.min(Number(args[args.indexOf("--days") + 1]) || EVENT_RETENTION_DAYS, EVENT_RETENTION_DAYS);
const DAY = 86_400_000;
const NOW = Date.now();
const SINCE = NOW - DAYS * DAY;

let seed = 2026;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
const chance = (p: number) => rand() < p;
const UAS = [
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
  "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
];
const sessionFor = (userId: number | null, t: number) =>
  userId ? `u${userId}-${Math.floor(t / DAY)}` : `anon-${Math.floor(rand() * 1e9).toString(36)}`;

const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();
const { rows: funds } = await db.query<{ fundraiser_id: number; title: string; created_by: string; created_at: Date; ends_at: Date | null; status: string }>(
  "SELECT fundraiser_id, title, created_by, created_at, ends_at, status FROM fundraiser",
);
const { rows: recent } = await db.query<{ user_id: number; fundraiser_id: number; created_at: Date }>(
  "SELECT user_id, fundraiser_id, created_at FROM donation WHERE status = 'S' AND created_at >= $1",
  [new Date(SINCE)],
);
const { rows: userIds } = await db.query<{ id: number }>("SELECT id FROM users WHERE role = 'user'");
await db.end();

type View = { fundraiser_id: number; user_id: number | null; session_id: string; src: string | null; q: string | null; ua: string; ts: Date };
type Search = { q: string; filters: Record<string, string>; result_count: number; user_id: number | null; session_id: string; ts: Date };
const views: View[] = [];
const searches: Search[] = [];
const ua = new Map<number, string>();
const uaOf = (u: number | null) => (u ? (ua.get(u) ?? (ua.set(u, pick(UAS)), ua.get(u)!)) : pick(UAS));

// 1. Every recent donation was preceded by a visit to the fundraiser page.
const donorsByFund = new Map<number, number>();
for (const d of recent) {
  const t = d.created_at.getTime() - (0.5 + rand() * 30) * 60_000;
  views.push({ fundraiser_id: d.fundraiser_id, user_id: d.user_id, session_id: sessionFor(d.user_id, t), src: pick(["home", "home", "direct", null]), q: null, ua: uaOf(d.user_id), ts: new Date(t) });
  donorsByFund.set(d.fundraiser_id, (donorsByFund.get(d.fundraiser_id) ?? 0) + 1);
}

// 2. Most visits don't end in a donation: browsing visits proportional to each fundraiser's traffic.
for (const f of funds) {
  const start = Math.max(SINCE, f.created_at.getTime());
  const end = Math.min(NOW, (f.ends_at?.getTime() ?? NOW) + 14 * DAY);
  if (end <= start) continue;
  const extra = Math.round((donorsByFund.get(f.fundraiser_id) ?? 0) * (1.5 + rand() * 3.5) + rand() * 25);
  for (let i = 0; i < extra; i++) {
    const t = start + rand() * (end - start);
    const user = chance(0.55) ? pick(userIds).id : null;
    views.push({ fundraiser_id: f.fundraiser_id, user_id: user, session_id: sessionFor(user, t), src: pick(["home", "home", "direct", "direct", null]), q: null, ua: uaOf(user), ts: new Date(t) });
  }
}

// 3. Searches: keywords people would type, plus things the platform doesn't have.
const keywords = [
  ...CLUBS.map((c) => c.replace(/^臺大\s?/, "")),
  "吉他", "環島", "偏鄉", "營隊", "公演", "音樂會", "創業", "平台", "比賽", "冰島", "極光", "課輔", "服務隊", "競賽",
  ...FILL.place!.map((p) => p.slice(-2)),
  ...COMPETITIONS.map(([, c]) => c.split(" ")[0]!),
];
const visible = funds.filter((f) => f.status !== "D");
const searchCount = Math.round(Math.max(5000, recent.length * 0.25));
for (let i = 0; i < searchCount; i++) {
  const t = SINCE + rand() * (NOW - SINCE);
  const user = chance(0.6) ? pick(userIds).id : null;
  const q = chance(0.12) ? pick(ZERO_RESULT_QUERIES) : pick(keywords);
  const needle = q.toLowerCase();
  const matches = visible.filter((f) => f.title.toLowerCase().includes(needle) || f.created_by.toLowerCase().includes(needle));
  const session = sessionFor(user, t);
  searches.push({ q, filters: { status: chance(0.7) ? "active" : "all", sort: pick(["new", "popular", "raised"]) }, result_count: matches.length, user_id: user, session_id: session, ts: new Date(t) });
  // About half of successful searches lead to opening a result.
  if (matches.length && chance(0.45)) {
    const tv = t + (3 + rand() * 40) * 1000;
    views.push({ fundraiser_id: pick(matches).fundraiser_id, user_id: user, session_id: session, src: "search", q, ua: uaOf(user), ts: new Date(tv) });
  }
}

// 4. Write, then build daily_stats the same way the Worker's daily cron does.
const mongo = new MongoClient(MONGODB_URI);
await mongo.connect();
const m = mongo.db();
for (const name of ["view_events", "search_events", "daily_stats"]) await m.collection(name).drop().catch(() => {});
const insert = async <T extends object>(name: string, docs: T[]) => {
  for (let i = 0; i < docs.length; i += 10_000) await m.collection(name).insertMany(docs.slice(i, i + 10_000), { ordered: false });
  console.log(`  ${name.padEnd(14)} ${docs.length} documents`);
};
await insert("view_events", views.sort((a, b) => a.ts.getTime() - b.ts.getTime()));
await insert("search_events", searches.sort((a, b) => a.ts.getTime() - b.ts.getTime()));
await Promise.all([
  m.collection("view_events").createIndex({ fundraiser_id: 1, ts: -1 }),
  // Same TTL indexes as the Worker's EventSink.
  m.collection("view_events").createIndex({ ts: 1 }, { expireAfterSeconds: EVENT_RETENTION_DAYS * 86_400 }),
  m.collection("search_events").createIndex({ ts: 1 }, { expireAfterSeconds: EVENT_RETENTION_DAYS * 86_400 }),
  m.collection("daily_stats").createIndex({ day: 1 }, { unique: true }),
]);
const dayOf = { $dateToString: { format: "%Y-%m-%d", date: "$ts", timezone: "Asia/Taipei" } };
await m.collection("view_events").aggregate([
  { $group: { _id: dayOf, views: { $sum: 1 }, sessions: { $addToSet: "$session_id" }, fundraisers: { $addToSet: "$fundraiser_id" } } },
  { $project: { _id: 0, day: "$_id", views: 1, unique_viewers: { $size: "$sessions" }, fundraisers_viewed: { $size: "$fundraisers" } } },
  { $merge: { into: "daily_stats", on: "day", whenMatched: "merge", whenNotMatched: "insert" } },
]).toArray();
await m.collection("search_events").aggregate([
  { $group: { _id: dayOf, searches: { $sum: 1 }, zero_result_searches: { $sum: { $cond: [{ $eq: ["$result_count", 0] }, 1, 0] } } } },
  { $project: { _id: 0, day: "$_id", searches: 1, zero_result_searches: 1 } },
  { $merge: { into: "daily_stats", on: "day", whenMatched: "merge", whenNotMatched: "insert" } },
]).toArray();
console.log(`  daily_stats    ${await m.collection("daily_stats").countDocuments()} days`);
await mongo.close();
