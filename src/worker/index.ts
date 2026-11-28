import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { logger } from "hono/logger";
import { Client } from "pg";
import { authMiddleware } from "./auth";
import { dbMiddleware } from "./db";
import { admin } from "./routes/admin";
import { fundraisers } from "./routes/fundraisers";
import { me } from "./routes/me";
import { fundraiserPosts, posts } from "./routes/posts";
import { register } from "./routes/register";
import { payuni, wallet } from "./routes/wallet";
import type { AppEnv } from "./types";
import { eventSink } from "./util";

export { EventSink } from "./event-sink";

const app = new Hono<AppEnv>().basePath("/api");

app.use(logger());
// PayUNi callbacks are authenticated by HashInfo, not by session, and need no auth instance.
app.use(dbMiddleware);
app.use("*", async (c, next) => (c.req.path.startsWith("/api/payuni/") ? next() : authMiddleware(c, next)));

// Accounts are created through /api/register only (no self-chosen password before the NTU
// mailbox is proven), so better-auth's own sign-up endpoint is closed.
app.post("/auth/sign-up/*", (c) => c.json({ error: "Not found" }, 404));
app.on(["GET", "POST"], "/auth/*", (c) => c.var.auth.handler(c.req.raw));

const routes = app
  .route("/register", register)
  .route("/me", me)
  .route("/fundraisers", fundraisers)
  .route("/fundraisers", fundraiserPosts)
  .route("/", posts)
  .route("/wallet", wallet)
  .route("/payuni", payuni)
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

  /** Daily: close fundraisers past their end date, and roll up yesterday's MongoDB events. */
  async scheduled(_controller, env, ctx) {
    const client = new Client({ connectionString: env.HYPERDRIVE.connectionString });
    await client.connect();
    try {
      const { rowCount } = await client.query("UPDATE fundraiser SET status = 'C' WHERE status = 'A' AND ends_at <= now()");
      console.log(`closed ${rowCount} ended fundraisers`);
    } finally {
      ctx.waitUntil(client.end());
    }
    const yesterday = new Date(Date.now() + 8 * 3_600_000 - 86_400_000).toISOString().slice(0, 10); // Asia/Taipei
    await eventSink(env).rollup(yesterday);
  },
} satisfies ExportedHandler<Env>;
