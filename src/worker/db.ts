import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { DatabaseError, Pool, type PoolClient } from "pg";
import type { AppEnv } from "./types";

/**
 * One small pool per request (through Hyperdrive), shared by better-auth and the routes.
 * Connections open lazily: a request whose session comes from the cookie cache and that
 * runs no queries never connects. Routes get one dedicated client via c.var.db(), so a
 * transaction's statements all run on the same connection.
 */
export const dbMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const pool = new Pool({ connectionString: c.env.HYPERDRIVE.connectionString, max: 3 });
  let client: Promise<PoolClient> | undefined;
  c.set("pool", pool);
  c.set("db", () => (client ??= pool.connect()));
  try {
    await next();
  } finally {
    const done = (client ? client.then((cl) => cl.release()) : Promise.resolve()).then(() => pool.end());
    c.executionCtx.waitUntil(done.catch(() => {}));
  }
});

const RETRYABLE = new Set(["40001", "40P01"]); // serialization_failure, deadlock_detected

/**
 * Runs fn inside BEGIN/COMMIT on the request's connection, retrying on
 * serialization failures and deadlocks.
 */
export async function withTx<T>(c: Context<AppEnv>, fn: (db: PoolClient) => Promise<T>, attempts = 3): Promise<T> {
  const db = await c.var.db();
  for (let i = 1; ; i++) {
    await db.query("BEGIN");
    try {
      const result = await fn(db);
      await db.query("COMMIT");
      return result;
    } catch (err) {
      await db.query("ROLLBACK");
      if (i < attempts && err instanceof DatabaseError && err.code && RETRYABLE.has(err.code)) continue;
      throw err;
    }
  }
}
