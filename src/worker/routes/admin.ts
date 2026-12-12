import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import creditUtilization from "../../../sql/analytics/credit_utilization.sql?raw";
import donationsTimeseries from "../../../sql/analytics/donations_timeseries.sql?raw";
import funnelDonations from "../../../sql/analytics/funnel_donations.sql?raw";
import reportHotspots from "../../../sql/analytics/report_hotspots.sql?raw";
import supporterLoyalty from "../../../sql/analytics/supporter_loyalty.sql?raw";
import tierReach from "../../../sql/analytics/tier_reach.sql?raw";
import topFundraisers from "../../../sql/analytics/top_fundraisers.sql?raw";
import { EVENT_RETENTION_DAYS } from "../../shared/analytics";
import { withTx } from "../db";
import type { AppEnv } from "../types";
import { adminOnly, eventSink, fail, idParam, logAdminAction, requireUser } from "../util";

const range = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  bucket: z.enum(["day", "week"]).default("day"),
  days: z.coerce.number().int().min(1).max(EVENT_RETENTION_DAYS).default(30),
  fundraiserId: z.coerce.number().int().positive().optional(),
});

/** Default window: the last 90 days, ending tomorrow so today is included. */
function window(q: z.infer<typeof range>) {
  const to = q.to ? new Date(`${q.to}T00:00:00+08:00`) : new Date(Date.now() + 86_400_000);
  const from = q.from ? new Date(`${q.from}T00:00:00+08:00`) : new Date(to.getTime() - 90 * 86_400_000);
  return [from, to] as const;
}

export const admin = new Hono<AppEnv>()
  .use(adminOnly)

  // ---- report queue ----
  .get("/reports", zValidator("query", z.object({ status: z.enum(["A", "R", "all"]).default("A") })), async (c) => {
    const { status } = c.req.valid("query");
    const db = await c.var.db();
    const { rows } = await db.query(
      `SELECT r.report_id, r.title, r.content, r.submitted_at, r.status,
              r.fundraiser_id, f.title AS fundraiser_title, f.status AS fundraiser_status,
              u.display_name AS reporter_name,
              CASE WHEN u.status = 'A' THEN u.student_id END AS reporter_student_id
       FROM report r JOIN fundraiser f USING (fundraiser_id) JOIN users u ON u.id = r.user_id
       WHERE $1 = 'all' OR r.status = $1
       ORDER BY r.submitted_at
       LIMIT 200`,
      [status],
    );
    return c.json(rows);
  })

  // Resolve a report; "remove" also takes the fundraiser down and closes its other pending reports.
  .post("/reports/:id/resolve", zValidator("json", z.object({ action: z.enum(["dismiss", "remove"]) })), async (c) => {
    const id = idParam(c);
    const { action } = c.req.valid("json");
    const adminId = requireUser(c).id;
    await withTx(c, async (db) => {
      const { rows } = await db.query<{ fundraiser_id: number }>(
        "UPDATE report SET status = 'R' WHERE report_id = $1 AND status = 'A' RETURNING fundraiser_id",
        [id],
      );
      // Two admins with the same report open: only the first resolution applies.
      const report = rows[0] ?? fail(409, "此檢舉已被處理或不存在");
      if (action === "remove") {
        const { rows: before } = await db.query<{ status: string }>(
          "SELECT status FROM fundraiser WHERE fundraiser_id = $1 FOR UPDATE",
          [report.fundraiser_id],
        );
        await db.query("UPDATE fundraiser SET status = 'D' WHERE fundraiser_id = $1", [report.fundraiser_id]);
        const { rows: closed } = await db.query<{ report_id: number }>(
          "UPDATE report SET status = 'R' WHERE fundraiser_id = $1 AND status = 'A' RETURNING report_id",
          [report.fundraiser_id],
        );
        await logAdminAction(db, adminId, {
          action: "report.remove",
          targetType: "report",
          targetId: id,
          detail: {
            fundraiser_id: report.fundraiser_id,
            fundraiser_status: { from: before[0]?.status, to: "D" },
            also_resolved_reports: closed.map((r) => r.report_id),
          },
        });
      } else {
        await logAdminAction(db, adminId, {
          action: "report.dismiss",
          targetType: "report",
          targetId: id,
          detail: { fundraiser_id: report.fundraiser_id },
        });
      }
    });
    return c.json({ ok: true });
  })

  .patch("/fundraisers/:id", zValidator("json", z.object({ status: z.enum(["A", "C", "D"]) })), async (c) => {
    const id = idParam(c);
    const { status } = c.req.valid("json");
    const adminId = requireUser(c).id;
    await withTx(c, async (db) => {
      const { rows } = await db.query<{ status: string }>("SELECT status FROM fundraiser WHERE fundraiser_id = $1 FOR UPDATE", [id]);
      const before = rows[0] ?? fail(404, "找不到募資活動");
      // Same rule as the organizer's reopen: an active fundraiser needs a deadline in the future.
      const { rowCount } = await db.query(
        `UPDATE fundraiser SET status = $2
         WHERE fundraiser_id = $1 AND ($2 <> 'A' OR ends_at IS NULL OR ends_at > now())`,
        [id, status],
      );
      if (!rowCount) fail(422, "截止時間已過，需先由負責人設定新的截止時間");
      await logAdminAction(db, adminId, {
        action: "fundraiser.status",
        targetType: "fundraiser",
        targetId: id,
        detail: { from: before.status, to: status },
      });
    });
    return c.json({ ok: true });
  })

  // ---- users (ban/unban goes through better-auth's admin plugin from the client) ----
  .get(
    "/users",
    zValidator("query", z.object({ q: z.string().trim().max(100).optional(), page: z.coerce.number().int().min(1).default(1) })),
    async (c) => {
      const { q, page } = c.req.valid("query");
      const db = await c.var.db();
      const { rows } = await db.query(
        `SELECT id, CASE WHEN status = 'A' THEN student_id END AS student_id, display_name, email, role, status,
                banned, ban_reason, account_balance, created_at,
                COUNT(*) OVER () AS total
         FROM users
         WHERE $1::text IS NULL OR student_id ILIKE $1 || '%' OR email ILIKE '%' || $1 || '%' OR display_name ILIKE '%' || $1 || '%'
         ORDER BY id
         LIMIT 50 OFFSET $2`,
        [q || null, (page - 1) * 50],
      );
      return c.json({ items: rows.map(({ total: _, ...r }) => r), total: Number(rows[0]?.total ?? 0) });
    },
  )

  // ---- semester credit grant: every active, verified student gets `amount` credits in one transaction ----
  .post(
    "/grants",
    zValidator("json", z.object({ amount: z.number().int().positive().max(10_000), force: z.boolean().default(false) })),
    async (c) => {
      const { amount, force } = c.req.valid("json");
      const adminId = requireUser(c).id;
      const granted = await withTx(c, async (db) => {
        // Serialize concurrent grant requests, then refuse an accidental second grant within 30 days.
        await db.query("SELECT pg_advisory_xact_lock(hashtext('semester_grant'))");
        if (!force) {
          const { rows } = await db.query("SELECT max(created_at) AS last FROM topup WHERE type = 'G'");
          const last = rows[0]?.last as Date | null;
          if (last && Date.now() - last.getTime() < 30 * 86_400_000) {
            fail(409, `最近一次發放在 ${last.toISOString().slice(0, 10)}，30 天內不可重複發放`);
          }
        }
        const { rowCount } = await db.query(
          // FOR UPDATE makes the grant wait for in-flight changes to those users (e.g. an account
          // being deleted) and re-check the conditions against the committed row.
          `WITH eligible AS (
             SELECT id FROM users
             WHERE status = 'A' AND role = 'user' AND email_verified AND NOT banned
             ORDER BY id
             FOR UPDATE
           ), g AS (
             INSERT INTO topup (user_id, amount, status, type)
             SELECT id, $1, 'S', 'G' FROM eligible
             RETURNING user_id
           )
           UPDATE users u SET account_balance = u.account_balance + $1 FROM g WHERE u.id = g.user_id`,
          [amount],
        );
        await logAdminAction(db, adminId, {
          action: "grant",
          targetType: "grant",
          targetId: null,
          detail: { amount, students: rowCount ?? 0, force },
        });
        return rowCount ?? 0;
      });
      return c.json({ students: granted, amount });
    },
  )

  // ---- admin operation log (sql/007_admin_log.sql), newest first ----
  .get(
    "/logs",
    zValidator(
      "query",
      z.object({
        // "content" groups posts and both comment kinds.
        type: z.enum(["all", "report", "fundraiser", "user", "grant", "content"]).default("all"),
        page: z.coerce.number().int().min(1).default(1),
      }),
    ),
    async (c) => {
      const { type, page } = c.req.valid("query");
      const types =
        type === "all" ? null : type === "content" ? ["post", "comment_fundraiser", "comment_post"] : [type];
      const db = await c.var.db();
      // The fundraiser an entry concerns: its target, or detail.fundraiser_id for reports, posts and comments.
      const { rows } = await db.query(
        `SELECT l.log_id, l.action, l.target_type, l.target_id, l.detail, l.created_at,
                a.display_name AS admin_name,
                f.fundraiser_id, f.title AS fundraiser_title,
                t.display_name AS target_user_name,
                COUNT(*) OVER () AS total
         FROM admin_log l
         JOIN users a ON a.id = l.admin_id
         LEFT JOIN fundraiser f ON f.fundraiser_id =
              CASE WHEN l.target_type = 'fundraiser' THEN l.target_id ELSE (l.detail->>'fundraiser_id')::int END
         LEFT JOIN users t ON l.target_type = 'user' AND t.id = l.target_id
         WHERE $1::text[] IS NULL OR l.target_type = ANY($1)
         ORDER BY l.created_at DESC, l.log_id DESC
         LIMIT 50 OFFSET $2`,
        [types, (page - 1) * 50],
      );
      return c.json({ items: rows.map(({ total: _, ...r }) => r), total: Number(rows[0]?.total ?? 0), page, pageSize: 50 });
    },
  )

  // ---- analytics ----
  .get("/analytics/:name", zValidator("query", range), async (c) => {
    const q = c.req.valid("query");
    const db = await c.var.db();
    const [from, to] = window(q);
    switch (c.req.param("name")) {
      case "donations":
        return c.json((await db.query(donationsTimeseries, [from, to, q.bucket])).rows);
      case "top-fundraisers":
        return c.json((await db.query(topFundraisers, [from, to])).rows);
      case "credit-utilization":
        return c.json((await db.query(creditUtilization)).rows);
      case "loyalty":
        return c.json((await db.query(supporterLoyalty)).rows);
      case "tiers":
        return c.json((await db.query(tierReach, [q.fundraiserId ?? null])).rows);
      case "report-hotspots":
        return c.json((await db.query(reportHotspots)).rows);
      case "funnel": {
        // MongoDB: views per fundraiser; Postgres: donors in the same window. Joined here.
        const views = (await eventSink(c.env).analyze("funnel", { days: q.days })) as unknown as {
          fundraiser_id: number;
          views: number;
          unique_viewers: number;
          from_search: number;
        }[];
        const ids = views.map((v) => v.fundraiser_id);
        const { rows } = await db.query(funnelDonations, [q.days, ids]);
        const byId = new Map(rows.map((r) => [r.fundraiser_id, r]));
        return c.json(
          views.map((v) => {
            const d = byId.get(v.fundraiser_id);
            return {
              ...v,
              title: d?.title ?? `#${v.fundraiser_id}`,
              donors: d?.donors ?? 0,
              amount: d?.amount ?? 0,
              conversion_pct: v.unique_viewers ? Math.round((1000 * (d?.donors ?? 0)) / v.unique_viewers) / 10 : 0,
            };
          }),
        );
      }
      case "searches":
        return c.json(await eventSink(c.env).analyze("searches", { days: q.days }));
      case "daily":
        return c.json(await eventSink(c.env).analyze("daily", { days: q.days }));
      default:
        return fail(404, "unknown analysis");
    }
  });
