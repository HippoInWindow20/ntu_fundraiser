import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { withTx } from "../db";
import { IMAGE_URL_RE } from "../../shared/validation";
import type { AppEnv } from "../types";
import { fail, requireUser } from "../util";

export const me = new Hono<AppEnv>()
  .get("/", async (c) => {
    const user = requireUser(c);
    const db = await c.var.db();
    const { rows } = await db.query(
      `SELECT id, student_id, fname, lname, display_name, email, email_verified, tel_no, pfp_url, account_balance, role, status, created_at
       FROM users WHERE id = $1`,
      [user.id],
    );
    // A cached session cookie can outlive its user row (e.g. after the database is reseeded).
    return rows[0] ? c.json(rows[0]) : fail(401, "請重新登入");
  })

  .patch(
    "/",
    zValidator(
      "json",
      z.object({
        displayName: z.string().trim().min(1).max(50),
        fname: z.string().trim().min(1).max(100),
        lname: z.string().trim().min(1).max(100),
        telNo: z.string().trim().min(1).max(20),
        pfpUrl: z.string().regex(IMAGE_URL_RE).nullable(),
      }),
    ),
    async (c) => {
      const user = requireUser(c);
      const b = c.req.valid("json");
      const db = await c.var.db();
      // status = 'A': a save racing with account deletion must not write personal data back.
      const { rowCount } = await db.query(
        `UPDATE users SET display_name = $2, fname = $3, lname = $4, tel_no = $5, pfp_url = $6, updated_at = now()
         WHERE id = $1 AND status = 'A'`,
        [user.id, b.displayName, b.fname, b.lname, b.telNo, b.pfpUrl],
      );
      if (!rowCount) fail(403, "帳號已停用");
      return c.json({ ok: true });
    },
  )

  // Soft delete: donations, top-ups and comments keep pointing at the row (FKs are RESTRICT),
  // personal data is cleared, and the email / student ID become free to register again.
  // student_id itself is kept, because the row still accounts for university-funded credits;
  // queries that show other users never return it for deleted accounts.
  .delete("/", async (c) => {
    const user = requireUser(c);
    await withTx(c, async (db) => {
      // The platform must keep an admin. The advisory lock serializes admins deleting themselves.
      if (user.role === "admin") {
        await db.query("SELECT pg_advisory_xact_lock(hashtext('platform_admins'))");
        const { rows } = await db.query("SELECT 1 FROM users WHERE role = 'admin' AND status = 'A' AND id <> $1 LIMIT 1", [user.id]);
        if (!rows.length) fail(409, "你是唯一的平台管理員，無法刪除帳號");
      }
      // Same lock order as the PayUNi callback (user, then order), so a payment cannot slip in.
      await db.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [user.id]);
      // A recent order may still be paid, even after a failure report (the customer can retry on
      // PayUNi's page), so both pending and recently failed orders block deletion.
      const pending = await db.query(
        "SELECT 1 FROM topup WHERE user_id = $1 AND type = 'P' AND status IN ('P', 'F') AND created_at > now() - interval '1 hour' LIMIT 1",
        [user.id],
      );
      if (pending.rows.length) fail(409, "最近一小時內有尚未完成的儲值訂單，請等付款完成或一小時後再刪除帳號");
      // Older pending orders were abandoned on the payment page.
      await db.query("UPDATE topup SET status = 'F' WHERE user_id = $1 AND status = 'P'", [user.id]);

      // A fundraiser must not be left without an active manager. Lock the fundraisers first (the
      // same serialization as staff changes), so two admins deleting their accounts at the same
      // time cannot each count the other as the remaining admin.
      await db.query(
        `SELECT f.fundraiser_id FROM fundraiser f JOIN fundraiser_staff s USING (fundraiser_id)
         WHERE s.user_id = $1 ORDER BY f.fundraiser_id FOR UPDATE OF f`,
        [user.id],
      );
      const orphaned = await db.query<{ title: string }>(
        `SELECT f.title FROM fundraiser_staff s JOIN fundraiser f USING (fundraiser_id)
         WHERE s.user_id = $1 AND s.role = 'admin' AND f.status <> 'D'
           AND NOT EXISTS (SELECT 1 FROM fundraiser_staff o JOIN users u ON u.id = o.user_id
                           WHERE o.fundraiser_id = s.fundraiser_id AND o.role = 'admin' AND o.user_id <> $1 AND u.status = 'A')`,
        [user.id],
      );
      if (orphaned.rows.length) {
        fail(409, `請先為以下募資活動指定其他負責人：${orphaned.rows.map((r) => r.title).join("、")}`);
      }
      await db.query("DELETE FROM fundraiser_staff WHERE user_id = $1", [user.id]);
      await db.query(
        `UPDATE users SET status = 'D', display_name = '已刪除的使用者', email = 'deleted-' || id || '@deleted.invalid',
                fname = '', lname = '', tel_no = '', pfp_url = NULL, updated_at = now()
         WHERE id = $1`,
        [user.id],
      );
      await db.query("DELETE FROM session WHERE user_id = $1", [user.id]);
      await db.query("DELETE FROM account WHERE user_id = $1", [user.id]);
      await db.query("DELETE FROM passkey WHERE user_id = $1", [user.id]);
    });
    return c.json({ ok: true });
  })

  .get("/donations", async (c) => {
    const user = requireUser(c);
    const db = await c.var.db();
    const { rows } = await db.query(
      `SELECT d.donation_id, d.fundraiser_id, f.title, d.amount, d.created_at, d.status
       FROM donation d JOIN fundraiser f ON f.fundraiser_id = d.fundraiser_id
       WHERE d.user_id = $1
       ORDER BY d.created_at DESC LIMIT 200`,
      [user.id],
    );
    // Per-fundraiser totals and the highest tier reached with them.
    const summary = await db.query(
      `WITH totals AS (
         SELECT fundraiser_id, SUM(amount)::int AS total FROM donation
         WHERE user_id = $1 AND status = 'S' GROUP BY fundraiser_id
       )
       SELECT t.fundraiser_id, f.title, t.total,
              (SELECT name FROM tier WHERE tier.fundraiser_id = t.fundraiser_id AND min_amount <= t.total
               ORDER BY min_amount DESC LIMIT 1) AS tier_name
       FROM totals t JOIN fundraiser f ON f.fundraiser_id = t.fundraiser_id
       ORDER BY t.total DESC`,
      [user.id],
    );
    return c.json({ donations: rows, byFundraiser: summary.rows });
  })

  .get("/fundraisers", async (c) => {
    const user = requireUser(c);
    const db = await c.var.db();
    const { rows } = await db.query(
      `SELECT f.fundraiser_id, f.title, f.status, f.amount_raised, f.ends_at, s.role
       FROM fundraiser_staff s JOIN fundraiser f ON f.fundraiser_id = s.fundraiser_id
       WHERE s.user_id = $1 AND f.status <> 'D'
       ORDER BY f.created_at DESC`,
      [user.id],
    );
    return c.json(rows);
  })

  // Credit history: successful top-ups / grants (+) and donations (-), newest first.
  .get("/wallet", async (c) => {
    const user = requireUser(c);
    const db = await c.var.db();
    const [balance, ledger, topups] = await Promise.all([
      db.query("SELECT account_balance FROM users WHERE id = $1", [user.id]),
      db.query(
        `SELECT * FROM (
           SELECT 'topup' AS kind, order_id AS ref_id, amount, created_at,
                  CASE type WHEN 'G' THEN '學期點數發放' ELSE '儲值' END AS description
           FROM topup WHERE user_id = $1 AND status = 'S'
           UNION ALL
           SELECT 'donation', d.donation_id, -d.amount, d.created_at, f.title
           FROM donation d JOIN fundraiser f ON f.fundraiser_id = d.fundraiser_id
           WHERE d.user_id = $1 AND d.status = 'S'
         ) x ORDER BY created_at DESC LIMIT 200`,
        [user.id],
      ),
      db.query(
        `SELECT order_id, amount, created_at, status, type FROM topup WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [user.id],
      ),
    ]);
    return c.json({ balance: balance.rows[0]?.account_balance ?? 0, ledger: ledger.rows, topups: topups.rows });
  });
