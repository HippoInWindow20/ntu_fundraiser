import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { Client, DatabaseError } from "pg";
import type { AppEnv } from "./types";

/** One pg connection per request, opened on first use and closed after the response. */
export const dbMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  let client: Promise<Client> | undefined;
  c.set("db", () => {
    client ??= (async () => {
      const cl = new Client({ connectionString: c.env.HYPERDRIVE.connectionString });
      await cl.connect();
      return cl;
    })();
    return client;
  });
  try {
    await next();
  } finally {
    if (client) c.executionCtx.waitUntil(client.then((cl) => cl.end()).catch(() => {}));
  }
});

const RETRYABLE = new Set(["40001", "40P01"]); // serialization_failure, deadlock_detected

/**
 * Runs fn inside BEGIN/COMMIT on the request's connection, retrying on
 * serialization failures and deadlocks.
 */
export async function withTx<T>(c: Context<AppEnv>, fn: (db: Client) => Promise<T>, attempts = 3): Promise<T> {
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
