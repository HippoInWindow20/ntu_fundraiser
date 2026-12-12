import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { logger } from "hono/logger";
import { Client } from "pg";
import donationDailyRefresh from "../../sql/rollup/donation_daily_refresh.sql?raw";
import { authMiddleware } from "./auth";
import { dbMiddleware } from "./db";
import { admin } from "./routes/admin";
import { fundraisers } from "./routes/fundraisers";
import { images, uploads } from "./routes/images";
import { me } from "./routes/me";
import { fundraiserPosts, posts } from "./routes/posts";
import { register } from "./routes/register";
import { payuni, wallet } from "./routes/wallet";
import type { AppEnv } from "./types";
import { eventSink, logAdminAction } from "./util";

export { EventSink } from "./event-sink";

const app = new Hono<AppEnv>().basePath("/api");

app.use(logger());
// PayUNi callbacks are authenticated by HashInfo, not by session, and images are public: neither
// needs an auth instance (nor a session lookup per image).
const NO_AUTH = ["/api/payuni/", "/api/images/"];
app.use(dbMiddleware);
app.use("*", async (c, next) => (NO_AUTH.some((p) => c.req.path.startsWith(p)) ? next() : authMiddleware(c, next)));

// Accounts are created through /api/register only (it checks the student ID and the terms), so
// better-auth's own sign-up endpoint is closed.
app.post("/auth/sign-up/*", (c) => c.json({ error: "Not found" }, 404));
// Of the email-otp plugin only sign-in codes are used (POST /auth/sign-in/email-otp signs in).
// The rest would reset passwords or change the email, which is bound to the student ID.
app.all("/auth/forget-password/email-otp", (c) => c.json({ error: "Not found" }, 404));
app.all("/auth/email-otp/:action", async (c) => {
  if (c.req.param("action") !== "send-verification-otp") return c.json({ error: "Not found" }, 404);
  const { type } = await c.req.raw.clone().json<{ type?: string }>().catch(() => ({ type: undefined }));
  if (type !== "sign-in") return c.json({ error: "Not found" }, 404);
  const auth = c.var.auth;
  auth.mail.failed = false;
  const res = await auth.handler(c.req.raw);
  // better-auth swallows mail errors and answers success; say so instead of leaving the user waiting
  // (in better-auth's error shape, which the auth client reads).
  return auth.mail.failed ? c.json({ message: "寄送驗證碼失敗，請稍後再試" }, 502) : res;
});
// Profile edits go through PATCH /api/me (validated, and student_id is never editable).
app.post("/auth/update-user", (c) => c.json({ error: "Not found" }, 404));
// Of the admin plugin's endpoints only banning is used; the rest (hard delete, role changes,
// impersonation, …) would bypass the soft-delete and last-admin rules, so they are closed.
app.all("/auth/admin/:action", async (c, next) => {
  const action = c.req.param("action");
  if (action !== "ban-user" && action !== "unban-user") return c.json({ error: "Not found" }, 404);
  const { userId, banReason } = await c.req.raw
    .clone()
    .json<{ userId?: string | number; banReason?: string }>()
    .catch(() => ({ userId: undefined, banReason: undefined }));
  const db = await c.var.db();
  if (action === "ban-user") {
    const { rows } = await db.query<{ role: string }>("SELECT role FROM users WHERE id = $1", [Number(userId)]);
    if (rows[0]?.role === "admin") return c.json({ error: "不能停權平台管理員" }, 403);
  }
  await next();
  // better-auth commits the ban in its own transaction, so it is logged right after it succeeds.
  if (c.res.ok) {
    const session = await c.var.auth.api.getSession({ headers: c.req.raw.headers });
    if (session) {
      await logAdminAction(db, Number(session.user.id), {
        action: action === "ban-user" ? "user.ban" : "user.unban",
        targetType: "user",
        targetId: Number(userId),
        detail: action === "ban-user" ? { reason: banReason ?? null } : {},
      });
    }
  }
});
app.on(["GET", "POST"], "/auth/*", (c) => c.var.auth.handler(c.req.raw));

const routes = app
  .route("/register", register)
  .route("/me", me)
  .route("/fundraisers", fundraisers)
  .route("/fundraisers", fundraiserPosts)
  .route("/", posts)
  .route("/wallet", wallet)
  .route("/payuni", payuni)
  .route("/uploads", uploads)
  .route("/images", images)
  .route("/admin", admin);

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: "伺服器發生錯誤" }, 500);
});
app.notFound((c) => c.json({ error: "Not found" }, 404));

export type AppType = typeof routes;

export default {
  fetch: app.fetch,

  /** Daily: close fundraisers past their end date, roll up donations per day, and roll up recent MongoDB events. */
  async scheduled(_controller, env, ctx) {
    const client = new Client({ connectionString: env.HYPERDRIVE.connectionString });
    await client.connect();
    try {
      const { rowCount } = await client.query("UPDATE fundraiser SET status = 'C' WHERE status = 'A' AND ends_at <= now()");
      console.log(`closed ${rowCount} ended fundraisers`);
      const rollup = await client.query(donationDailyRefresh);
      console.log(`donation_daily: ${rollup.rowCount} (day, fundraiser) rows refreshed`);
    } finally {
      ctx.waitUntil(client.end());
    }
    // Recompute the last 7 days (Asia/Taipei): the rollup is idempotent, so a day missed while
    // MongoDB was unreachable, or events flushed after midnight, are filled in on later runs.
    const sink = eventSink(env);
    for (let daysAgo = 1; daysAgo <= 7; daysAgo++) {
      await sink.rollup(new Date(Date.now() + 8 * 3_600_000 - daysAgo * 86_400_000).toISOString().slice(0, 10));
    }
  },
} satisfies ExportedHandler<Env>;
