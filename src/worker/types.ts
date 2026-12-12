import type { Pool, PoolClient } from "pg";
import type { Auth } from "./auth";

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  role: "user" | "admin";
  emailVerified: boolean;
  status: "A" | "D";
}

export type AppEnv = {
  Bindings: Env;
  Variables: {
    /** Per-request pool (through Hyperdrive), shared with better-auth. */
    pool: Pool;
    /** The request's dedicated connection, checked out on first use. */
    db: () => Promise<PoolClient>;
    auth: Auth;
    user: SessionUser | null;
    sessionId: string;
  };
};
