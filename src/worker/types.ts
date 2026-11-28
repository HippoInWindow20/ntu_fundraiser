import type { Client } from "pg";
import type { Auth } from "./auth";

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  role: "user" | "admin";
  status: "A" | "D";
}

export type AppEnv = {
  Bindings: Env;
  Variables: {
    /** Lazily connects one pg client per request (through Hyperdrive). */
    db: () => Promise<Client>;
    auth: Auth;
    user: SessionUser | null;
    sessionId: string;
  };
};
