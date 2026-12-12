import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import type { PoolClient as Client } from "pg";
import { z } from "zod";
import { withTx } from "../db";
import { IMAGE_URL_RE, MAX_TAGS, normalizeTag, splitTags, TAG_MAX_LENGTH, TAG_SEPARATOR_RE } from "../../shared/validation";
import type { AppEnv } from "../types";
import {
  browserSession,
  fail,
  idParam,
  isAdminOverride,
  logAdminAction,
  logEvent,
  requireStaff,
  requireUser,
  requireVisibleFundraiser,
  staffRole,
} from "../util";

const imageList = z.array(z.string().regex(IMAGE_URL_RE)).max(20);
const milestoneList = z
  .array(z.object({ name: z.string().min(1).max(100), description: z.string().max(500), goalAmt: z.number().int().positive() }))
  .max(20);
const tierList = z
  .array(z.object({ name: z.string().min(1).max(100), description: z.string().max(500), minAmount: z.number().int().positive() }))
  .max(20);

// Tags arrive as typed; they are normalized here, then must be non-empty, comma-free and distinct.
const tagList = z
  .array(
    z
      .string()
      .transform(normalizeTag)
      .pipe(z.string().min(1).max(TAG_MAX_LENGTH).refine((t) => !TAG_SEPARATOR_RE.test(t), "標籤不能包含逗號")),
  )
  .min(1, "至少需要一個標籤")
  .max(MAX_TAGS)
  .transform((tags) => [...new Set(tags)]);

const fundraiserBody = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(1000),
  createdBy: z.string().trim().min(1).max(100),
  // Required: every new or edited fundraiser has a deadline (older rows may still have none).
  endsAt: z.iso.datetime({ offset: true }),
  images: imageList,
  milestones: milestoneList,
  tiers: tierList,
  tags: tagList,
});

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  // Comma-separated; a fundraiser must carry every listed tag.
  tags: z
    .string()
    .max(300)
    .optional()
    .transform((t) => (t ? splitTags(t).slice(0, MAX_TAGS) : [])),
  status: z.enum(["active", "ended", "all"]).default("active"),
  sort: z.enum(["new", "popular", "ending", "raised"]).default("new"),
  page: z.coerce.number().int().min(1).default(1),
  src: z.string().max(20).optional(),
});

const PAGE_SIZE = 12;

const SORT_SQL = {
  new: "f.created_at DESC",
  raised: "f.amount_raised DESC",
  ending: "f.ends_at ASC NULLS LAST",
  // Most donations in the last 30 days (see POPULAR_JOIN).
  popular: "COALESCE(r.recent_donations, 0) DESC",
} as const;

// Aggregating recent donations once and joining is ~100x faster than a correlated subquery per
// fundraiser without indexes and still a bit faster with them. Reading complete days from the
// donation_daily rollup instead was measured too and gained nothing: 30 days are a small slice
// of donation that the index already finds (docs/benchmark.md).
const POPULAR_JOIN = `LEFT JOIN (
    SELECT fundraiser_id, COUNT(*) AS recent_donations FROM donation
    WHERE status = 'S' AND created_at > now() - interval '30 days'
    GROUP BY fundraiser_id
  ) r ON r.fundraiser_id = f.fundraiser_id`;

async function replaceImages(db: Client, fundraiserId: number, images: string[]) {
  await db.query("DELETE FROM fundraiser_image WHERE fundraiser_id = $1", [fundraiserId]);
  if (images.length) {
    await db.query(
      "INSERT INTO fundraiser_image (fundraiser_id, seq_no, url) SELECT $1, n, url FROM unnest($2::text[]) WITH ORDINALITY AS t(url, n)",
      [fundraiserId, images],
    );
  }
}

async function replaceTags(db: Client, fundraiserId: number, tags: string[]) {
  await db.query("DELETE FROM fundraiser_tag WHERE fundraiser_id = $1", [fundraiserId]);
  await db.query("INSERT INTO fundraiser_tag (fundraiser_id, tag) SELECT $1, unnest($2::text[])", [fundraiserId, tags]);
}

async function replaceMilestones(db: Client, fundraiserId: number, list: z.infer<typeof milestoneList>) {
  await db.query("DELETE FROM milestone WHERE fundraiser_id = $1", [fundraiserId]);
  const sorted = [...list].sort((a, b) => a.goalAmt - b.goalAmt);
  if (sorted.length) {
    // Derived status: reached if the fundraiser already raised at least the goal.
    await db.query(
      `INSERT INTO milestone (fundraiser_id, seq_no, name, description, goal_amt, status)
       SELECT $1, t.n, t.name, t.description, t.goal, CASE WHEN t.goal <= f.amount_raised THEN 'R' ELSE 'F' END
       FROM unnest($2::text[], $3::text[], $4::int[]) WITH ORDINALITY AS t(name, description, goal, n)
       JOIN fundraiser f ON f.fundraiser_id = $1`,
      [fundraiserId, sorted.map((m) => m.name), sorted.map((m) => m.description), sorted.map((m) => m.goalAmt)],
    );
  }
}

async function replaceTiers(db: Client, fundraiserId: number, list: z.infer<typeof tierList>) {
  await db.query("DELETE FROM tier WHERE fundraiser_id = $1", [fundraiserId]);
  const sorted = [...list].sort((a, b) => a.minAmount - b.minAmount);
  if (sorted.length) {
    await db.query(
      `INSERT INTO tier (fundraiser_id, seq_no, name, description, min_amount)
       SELECT $1, n, name, description, amt
       FROM unnest($2::text[], $3::text[], $4::int[]) WITH ORDINALITY AS t(name, description, amt, n)`,
      [fundraiserId, sorted.map((t) => t.name), sorted.map((t) => t.description), sorted.map((t) => t.minAmount)],
    );
  }
}

export const fundraisers = new Hono<AppEnv>()
  .get("/", zValidator("query", listQuery), async (c) => {
    const { q, tags, status, sort, page, src } = c.req.valid("query");
    const db = await c.var.db();
    const where = ["f.status <> 'D'"];
    const args: unknown[] = [];
    if (status === "active") where.push("f.status = 'A' AND (f.ends_at IS NULL OR f.ends_at > now())");
    if (status === "ended") where.push("(f.status = 'C' OR f.ends_at <= now())");
    if (q) {
      args.push(`%${q}%`);
      where.push(`(f.title ILIKE $${args.length} OR f.created_by ILIKE $${args.length})`);
    }
    if (tags.length) {
      // Fundraisers that carry all of the tags: count the matching tags per fundraiser.
      args.push(tags);
      where.push(`f.fundraiser_id IN (
        SELECT fundraiser_id FROM fundraiser_tag WHERE tag = ANY($${args.length}::text[])
        GROUP BY fundraiser_id HAVING COUNT(*) = ${tags.length})`);
    }
    args.push(PAGE_SIZE, (page - 1) * PAGE_SIZE);
    const { rows } = await db.query(
      `SELECT f.fundraiser_id, f.title, f.created_by, f.created_at, f.ends_at, f.amount_raised, f.status,
              (SELECT url FROM fundraiser_image i WHERE i.fundraiser_id = f.fundraiser_id ORDER BY seq_no LIMIT 1) AS cover_url,
              (SELECT MIN(goal_amt) FROM milestone m WHERE m.fundraiser_id = f.fundraiser_id AND m.status = 'F') AS next_goal,
              (SELECT MAX(goal_amt) FROM milestone m WHERE m.fundraiser_id = f.fundraiser_id) AS top_goal,
              ARRAY(SELECT tag FROM fundraiser_tag t WHERE t.fundraiser_id = f.fundraiser_id ORDER BY tag) AS tags,
              COUNT(*) OVER () AS total
       FROM fundraiser f ${sort === "popular" ? POPULAR_JOIN : ""}
       WHERE ${where.join(" AND ")}
       ORDER BY ${SORT_SQL[sort]}, f.fundraiser_id DESC
       LIMIT $${args.length - 1} OFFSET $${args.length}`,
      args,
    );
    const total = Number(rows[0]?.total ?? 0);
    if (q || tags.length) {
      logEvent(c, {
        type: "search",
        q: q ?? "",
        filters: { status, sort, ...(tags.length ? { tags: tags.join(",") } : {}), ...(src ? { src } : {}) },
        result_count: total,
        user_id: c.var.user?.id ?? null,
        session_id: browserSession(c),
        ts: new Date(),
      });
    }
    return c.json({ items: rows.map(({ total: _, ...r }) => r), total, page, pageSize: PAGE_SIZE });
  })

  .post("/", zValidator("json", fundraiserBody), async (c) => {
    const user = requireUser(c);
    const body = c.req.valid("json");
    if (new Date(body.endsAt).getTime() <= Date.now()) fail(422, "截止時間必須在未來");
    const id = await withTx(c, async (db) => {
      // The creator becomes the first admin, so they must still be active when this commits
      // (account deletion holds this lock while it checks the user's fundraisers).
      await lockActiveUser(db, user.id);
      const { rows } = await db.query<{ fundraiser_id: number }>(
        `INSERT INTO fundraiser (title, description, created_by, ends_at)
         VALUES ($1, $2, $3, $4) RETURNING fundraiser_id`,
        [body.title, body.description, body.createdBy, body.endsAt],
      );
      const fid = rows[0]!.fundraiser_id;
      await db.query("INSERT INTO fundraiser_staff (user_id, fundraiser_id, role) VALUES ($1, $2, 'admin')", [user.id, fid]);
      await replaceImages(db, fid, body.images);
      await replaceMilestones(db, fid, body.milestones);
      await replaceTiers(db, fid, body.tiers);
      await replaceTags(db, fid, body.tags);
      return fid;
    });
    return c.json({ fundraiserId: id }, 201);
  })

  .get("/:id", async (c) => {
    const id = idParam(c);
    const db = await c.var.db();
    const user = c.var.user;
    const { rows } = await db.query(
      `SELECT f.*, (SELECT COUNT(DISTINCT user_id) FROM donation d WHERE d.fundraiser_id = f.fundraiser_id AND d.status = 'S')::int AS supporter_count
       FROM fundraiser f WHERE f.fundraiser_id = $1`,
      [id],
    );
    const f = rows[0];
    if (!f || (f.status === "D" && user?.role !== "admin")) return fail(404, "找不到募資活動");
    const [images, tags, milestones, tiers, staff, mine] = await Promise.all([
      db.query("SELECT seq_no, url FROM fundraiser_image WHERE fundraiser_id = $1 ORDER BY seq_no", [id]),
      db.query<{ tag: string }>("SELECT tag FROM fundraiser_tag WHERE fundraiser_id = $1 ORDER BY tag", [id]),
      db.query("SELECT seq_no, name, description, goal_amt, status FROM milestone WHERE fundraiser_id = $1 ORDER BY seq_no", [id]),
      db.query("SELECT seq_no, name, description, min_amount FROM tier WHERE fundraiser_id = $1 ORDER BY seq_no", [id]),
      db.query(
        `SELECT s.user_id, s.role, u.display_name, u.student_id, u.email, u.status FROM fundraiser_staff s JOIN users u ON u.id = s.user_id
         WHERE s.fundraiser_id = $1 ORDER BY s.role, u.display_name`,
        [id],
      ),
      user
        ? db.query<{ total: number }>(
            "SELECT COALESCE(SUM(amount), 0)::int AS total FROM donation WHERE user_id = $1 AND fundraiser_id = $2 AND status = 'S'",
            [user.id, id],
          )
        : Promise.resolve(null),
    ]);
    const myTotal = mine?.rows[0]?.total ?? 0;
    const myTier = [...tiers.rows].reverse().find((t) => myTotal >= t.min_amount) ?? null;
    const myRole = user ? (staff.rows.find((s) => s.user_id === user.id)?.role ?? null) : null;

    // The page polls for live totals with poll=1; only the initial load counts as a view.
    if (c.req.query("poll") !== "1") {
      logEvent(c, {
        type: "view",
        fundraiser_id: id,
        user_id: user?.id ?? null,
        session_id: browserSession(c),
        src: c.req.query("src") ?? null,
        q: c.req.query("q") ?? null,
        ua: c.req.header("user-agent") ?? null,
        ts: new Date(),
      });
    }

    // Student IDs identify accounts (they are staff lookup keys); only managers see them.
    const canManage = !!myRole || user?.role === "admin";
    return c.json({
      ...f,
      images: images.rows,
      tags: tags.rows.map((t) => t.tag),
      milestones: milestones.rows,
      tiers: tiers.rows,
      staff: staff.rows.map(({ student_id, email: _e, status: _s, ...s }) => (canManage ? { ...s, student_id } : s)),
      // Contact for the fundraiser, for signed-in users only: its active 負責人 (the creator is one of
      // them; rows carry no order). null when signed out, so emails never reach anonymous visitors.
      contacts: user
        ? staff.rows.filter((s) => s.role === "admin" && s.status === "A").map((s) => ({ display_name: s.display_name, email: s.email }))
        : null,
      me: user ? { totalDonated: myTotal, tier: myTier, role: myRole } : null,
    });
  })

  .patch(
    "/:id",
    zValidator("json", fundraiserBody.partial().extend({ status: z.enum(["A", "C"]).optional() })),
    async (c) => {
      const id = idParam(c);
      const body = c.req.valid("json");
      await withTx(c, async (db) => {
        await lockFundraiser(db, id);
        const user = await requireStaff(c, id, "admin"); // under the lock: a concurrent removal is seen first
        const override = await isAdminOverride(c, db, id, "admin");
        const { rows: beforeRows } = await db.query<{ status: string }>("SELECT status FROM fundraiser WHERE fundraiser_id = $1", [id]);
        if (body.status === "A") {
          // Reopening needs a deadline in the future; otherwise the fundraiser stays unreachable
          // (listing and donating require ends_at > now()) and the cron closes it again.
          const { rows } = await db.query<{ ends_at: Date | null }>("SELECT ends_at FROM fundraiser WHERE fundraiser_id = $1", [id]);
          const endsAt = body.endsAt !== undefined ? new Date(body.endsAt) : rows[0]?.ends_at;
          if (endsAt && endsAt.getTime() <= Date.now()) fail(422, "截止時間已過，請先設定新的截止時間再重新開放");
        }
        const { rowCount } = await db.query(
          `UPDATE fundraiser SET
             title = COALESCE($2, title),
             description = COALESCE($3, description),
             created_by = COALESCE($4, created_by),
             ends_at = CASE WHEN $5::boolean THEN $6::timestamptz ELSE ends_at END,
             status = COALESCE($7, status)
           WHERE fundraiser_id = $1 AND status <> 'D'`,
          [id, body.title, body.description, body.createdBy, body.endsAt !== undefined, body.endsAt ?? null, body.status],
        );
        if (!rowCount) fail(404, "找不到募資活動");
        if (body.images) await replaceImages(db, id, body.images);
        if (body.milestones) await replaceMilestones(db, id, body.milestones);
        if (body.tiers) await replaceTiers(db, id, body.tiers);
        if (body.tags) await replaceTags(db, id, body.tags);
        if (override) {
          const { status, ...fields } = body;
          await logAdminAction(db, user.id, {
            action: status ? "fundraiser.status" : "fundraiser.update",
            targetType: "fundraiser",
            targetId: id,
            detail: {
              ...(status ? { from: beforeRows[0]?.status, to: status } : {}),
              fields: Object.keys(fields).filter((k) => fields[k as keyof typeof fields] !== undefined),
            },
          });
        }
      });
      return c.json({ ok: true });
    },
  )

  // ---- staff ----
  .post(
    "/:id/staff",
    zValidator("json", z.object({ identifier: z.string().trim().min(1), role: z.enum(["admin", "staff"]) })),
    async (c) => {
      const id = idParam(c);
      const { identifier, role } = c.req.valid("json");
      await withTx(c, async (db) => {
        // Lock the target user, then the fundraiser: the same order as account deletion, so the
        // target cannot be deleted halfway through being added (and the two cannot deadlock).
        const { rows } = await db.query<{ id: number }>(
          "SELECT id FROM users WHERE (lower(email) = lower($1) OR student_id = lower($1)) AND status = 'A' FOR UPDATE",
          [identifier],
        );
        const target = rows[0] ?? fail(404, "找不到此使用者（請輸入 Email 或學號）");
        await lockFundraiser(db, id);
        // Checked under the lock, so a concurrent removal of this admin is seen before acting.
        const user = await requireStaff(c, id, "admin");
        const override = await isAdminOverride(c, db, id, "admin");
        const previous = await staffRole(db, target.id, id);
        await db.query(
          `INSERT INTO fundraiser_staff (user_id, fundraiser_id, role) VALUES ($1, $2, $3)
           ON CONFLICT (user_id, fundraiser_id) DO UPDATE SET role = EXCLUDED.role`,
          [target.id, id, role],
        );
        await requireAnAdmin(db, id); // e.g. the only admin demoting themselves
        if (override) {
          await logAdminAction(db, user.id, {
            action: previous ? "staff.role" : "staff.add",
            targetType: "fundraiser",
            targetId: id,
            detail: { user_id: target.id, ...(previous ? { from: previous, to: role } : { role }) },
          });
        }
      });
      return c.json({ ok: true });
    },
  )

  // Changes an existing member's role (e.g. promote a 協作者 to 負責人).
  .patch("/:id/staff/:userId", zValidator("json", z.object({ role: z.enum(["admin", "staff"]) })), async (c) => {
    const id = idParam(c);
    const userId = idParam(c, "userId");
    const { role } = c.req.valid("json");
    await withTx(c, async (db) => {
      await lockFundraiser(db, id);
      const user = await requireStaff(c, id, "admin"); // under the lock, like adding and removing members
      const override = await isAdminOverride(c, db, id, "admin");
      const previous = (await staffRole(db, userId, id)) ?? fail(404, "此使用者不是團隊成員");
      await db.query("UPDATE fundraiser_staff SET role = $3 WHERE fundraiser_id = $1 AND user_id = $2", [id, userId, role]);
      await requireAnAdmin(db, id); // e.g. the only admin demoting themselves
      if (override) {
        await logAdminAction(db, user.id, {
          action: "staff.role",
          targetType: "fundraiser",
          targetId: id,
          detail: { user_id: userId, from: previous, to: role },
        });
      }
    });
    return c.json({ ok: true });
  })

  .delete("/:id/staff/:userId", async (c) => {
    const id = idParam(c);
    const userId = idParam(c, "userId");
    await withTx(c, async (db) => {
      await lockFundraiser(db, id);
      const user = await requireStaff(c, id, "admin");
      const override = await isAdminOverride(c, db, id, "admin");
      const previous = await staffRole(db, userId, id);
      await db.query("DELETE FROM fundraiser_staff WHERE fundraiser_id = $1 AND user_id = $2", [id, userId]);
      await requireAnAdmin(db, id);
      if (override && previous) {
        await logAdminAction(db, user.id, {
          action: "staff.remove",
          targetType: "fundraiser",
          targetId: id,
          detail: { user_id: userId, role: previous },
        });
      }
    });
    return c.json({ ok: true });
  })

  // ---- supporters (staff view): per-user totals and the tier each reached ----
  .get("/:id/supporters", async (c) => {
    const id = idParam(c);
    await requireStaff(c, id);
    const db = await c.var.db();
    const { rows } = await db.query(
      `WITH totals AS (
         SELECT user_id, SUM(amount)::int AS total, COUNT(*)::int AS times, MAX(created_at) AS last_at
         FROM donation WHERE fundraiser_id = $1 AND status = 'S' GROUP BY user_id
       )
       SELECT t.*, u.display_name,
              CASE WHEN u.status = 'A' THEN u.student_id END AS student_id,
              CASE WHEN u.status = 'A' THEN u.email END AS email,
              (SELECT name FROM tier WHERE fundraiser_id = $1 AND min_amount <= t.total ORDER BY min_amount DESC LIMIT 1) AS tier_name
       FROM totals t JOIN users u ON u.id = t.user_id
       ORDER BY t.total DESC`,
      [id],
    );
    return c.json(rows);
  })

  // ---- recent donations (public feed) ----
  .get("/:id/donations", async (c) => {
    const id = idParam(c);
    const db = await c.var.db();
    await requireVisibleFundraiser(c, id);
    const { rows } = await db.query(
      `SELECT d.donation_id, d.amount, d.created_at, u.display_name
       FROM donation d JOIN users u ON u.id = d.user_id
       WHERE d.fundraiser_id = $1 AND d.status = 'S'
       ORDER BY d.created_at DESC LIMIT 20`,
      [id],
    );
    return c.json(rows);
  })

  // ---- donate ----
  .post("/:id/donations", zValidator("json", z.object({ amount: z.number().int().positive().max(1_000_000) })), async (c) => {
    const user = requireUser(c);
    const id = idParam(c);
    const { amount } = c.req.valid("json");
    const result = await withTx(c, async (db) => {
      // Lock order is always user -> fundraiser, so concurrent donations cannot deadlock.
      const bal = await db.query<{ account_balance: number }>(
        "SELECT account_balance FROM users WHERE id = $1 AND status = 'A' FOR UPDATE",
        [user.id],
      );
      if (!bal.rows[0]) return fail(403, "帳號已停用");
      const fr = await db.query(
        `SELECT fundraiser_id FROM fundraiser
         WHERE fundraiser_id = $1 AND status = 'A' AND (ends_at IS NULL OR ends_at > now())
         FOR UPDATE`,
        [id],
      );
      if (!fr.rows[0]) return fail(409, "此募資活動已結束或不存在");
      if (bal.rows[0].account_balance < amount) return fail(409, "點數餘額不足");

      const { rows: u } = await db.query<{ account_balance: number }>(
        "UPDATE users SET account_balance = account_balance - $2 WHERE id = $1 RETURNING account_balance",
        [user.id, amount],
      );
      const { rows: d } = await db.query<{ donation_id: number }>(
        "INSERT INTO donation (user_id, fundraiser_id, amount, status) VALUES ($1, $2, $3, 'S') RETURNING donation_id",
        [user.id, id, amount],
      );
      const { rows: f } = await db.query<{ amount_raised: number }>(
        "UPDATE fundraiser SET amount_raised = amount_raised + $2 WHERE fundraiser_id = $1 RETURNING amount_raised",
        [id, amount],
      );
      const { rows: reached } = await db.query<{ name: string }>(
        "UPDATE milestone SET status = 'R' WHERE fundraiser_id = $1 AND status = 'F' AND goal_amt <= $2 RETURNING name",
        [id, f[0]!.amount_raised],
      );
      return {
        donationId: d[0]!.donation_id,
        balance: u[0]!.account_balance,
        amountRaised: f[0]!.amount_raised,
        milestonesReached: reached.map((r) => r.name),
      };
    });
    return c.json(result, 201);
  })

  // ---- report: any signed-in user except the fundraiser's own team; no donation needed ----
  .post(
    "/:id/reports",
    zValidator("json", z.object({ title: z.string().trim().min(1).max(100), content: z.string().trim().max(1000).optional() })),
    async (c) => {
      const user = requireUser(c);
      const id = idParam(c);
      const { title, content } = c.req.valid("json");
      const db = await c.var.db();
      await requireVisibleFundraiser(c, id);
      // The creator is the fundraiser's first admin, and staff rows carry no order, so the whole team is excluded.
      if (await staffRole(db, user.id, id)) fail(403, "不能檢舉自己的募資活動");
      await db.query("INSERT INTO report (user_id, fundraiser_id, title, content) VALUES ($1, $2, $3, $4)", [
        user.id,
        id,
        title,
        content ?? null,
      ]);
      return c.json({ ok: true }, 201);
    },
  );

/**
 * Staff changes lock the fundraiser row first, so two concurrent changes (e.g. two admins
 * removing each other) are serialized and the "at least one admin" check sees the other's result.
 */
export async function lockFundraiser(db: Client, fundraiserId: number) {
  const { rows } = await db.query("SELECT 1 FROM fundraiser WHERE fundraiser_id = $1 FOR UPDATE", [fundraiserId]);
  if (!rows.length) fail(404, "找不到募資活動");
}

async function lockActiveUser(db: Client, userId: number) {
  const { rows } = await db.query("SELECT 1 FROM users WHERE id = $1 AND status = 'A' FOR UPDATE", [userId]);
  if (!rows.length) fail(403, "帳號已停用");
}

async function requireAnAdmin(db: Client, fundraiserId: number) {
  const { rows } = await db.query(
    `SELECT 1 FROM fundraiser_staff s JOIN users u ON u.id = s.user_id
     WHERE s.fundraiser_id = $1 AND s.role = 'admin' AND u.status = 'A' LIMIT 1`,
    [fundraiserId],
  );
  if (!rows.length) fail(409, "募資活動至少需要一位負責人");
}

/** Commenting is for supporters (anyone who donated) and the fundraiser's staff. */
export async function requireSupporterOrStaff(db: Client, userId: number, fundraiserId: number) {
  if (await staffRole(db, userId, fundraiserId)) return;
  const { rows } = await db.query(
    "SELECT 1 FROM donation WHERE user_id = $1 AND fundraiser_id = $2 AND status = 'S' LIMIT 1",
    [userId, fundraiserId],
  );
  if (!rows.length) fail(403, "支持此募資活動後才能留言");
}
