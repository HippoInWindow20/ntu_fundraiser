import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import type { PoolClient as Client } from "pg";
import type { BehaviorEvent } from "./event-sink";
import type { AppEnv, SessionUser } from "./types";

export const fail = (status: 400 | 401 | 403 | 404 | 409 | 422, message: string): never => {
  throw new HTTPException(status, { message });
};

export function requireUser(c: Context<AppEnv>): SessionUser {
  const user = c.var.user;
  if (!user) return fail(401, "請先登入");
  return user;
}

export const adminOnly = createMiddleware<AppEnv>(async (c, next) => {
  if (requireUser(c).role !== "admin") fail(403, "需要管理員權限");
  await next();
});

export function idParam(c: Context<AppEnv>, name = "id") {
  const id = Number(c.req.param(name));
  if (!Number.isInteger(id) || id <= 0) fail(404, "找不到資料");
  return id;
}

export type StaffRole = "admin" | "staff" | null;

export async function staffRole(db: Client, userId: number, fundraiserId: number): Promise<StaffRole> {
  const { rows } = await db.query<{ role: "admin" | "staff" }>(
    "SELECT role FROM fundraiser_staff WHERE user_id = $1 AND fundraiser_id = $2",
    [userId, fundraiserId],
  );
  return rows[0]?.role ?? null;
}

/** Fundraiser staff (or, with need = "admin", only its admins); platform admins always pass. */
export async function requireStaff(c: Context<AppEnv>, fundraiserId: number, need: "admin" | "staff" = "staff") {
  const user = requireUser(c);
  if (user.role === "admin") return user;
  const role = await staffRole(await c.var.db(), user.id, fundraiserId);
  if (!role || (need === "admin" && role !== "admin")) fail(403, "沒有管理此募資活動的權限");
  return user;
}

/** 404 for fundraisers that don't exist or were removed (status D), except for platform admins. */
export async function requireVisibleFundraiser(c: Context<AppEnv>, fundraiserId: number) {
  const db = await c.var.db();
  const { rows } = await db.query<{ status: string }>("SELECT status FROM fundraiser WHERE fundraiser_id = $1", [fundraiserId]);
  const status = rows[0]?.status;
  if (!status || (status === "D" && c.var.user?.role !== "admin")) fail(404, "找不到募資活動");
}

/** Anonymous per-browser id, so behavior events can count unique viewers without an account. */
export function browserSession(c: Context<AppEnv>) {
  let sid = getCookie(c, "ntufun_sid");
  if (!sid) {
    sid = crypto.randomUUID();
    setCookie(c, "ntufun_sid", sid, { path: "/", httpOnly: true, sameSite: "Lax", maxAge: 60 * 60 * 24 * 365 });
  }
  return sid;
}

/** Fire-and-forget behavior logging to MongoDB via the EventSink Durable Object. */
export function logEvent(c: Context<AppEnv>, event: BehaviorEvent) {
  const sink = c.env.EVENT_SINK.get(c.env.EVENT_SINK.idFromName("main"));
  c.executionCtx.waitUntil(sink.log(event).catch((err) => console.error("logEvent failed", err)));
}

export function eventSink(env: Env) {
  return env.EVENT_SINK.get(env.EVENT_SINK.idFromName("main"));
}

export interface AdminLogEntry {
  action: string;
  targetType: "fundraiser" | "report" | "user" | "post" | "comment_fundraiser" | "comment_post" | "grant";
  targetId: number | null;
  detail?: Record<string, unknown>;
}

/** Records a platform admin's write in admin_log. Pass the transaction's connection so the entry commits with the change. */
export async function logAdminAction(db: Client, adminId: number, entry: AdminLogEntry) {
  await db.query("INSERT INTO admin_log (admin_id, action, target_type, target_id, detail) VALUES ($1, $2, $3, $4, $5)", [
    adminId,
    entry.action,
    entry.targetType,
    entry.targetId,
    JSON.stringify(entry.detail ?? {}),
  ]);
}

/**
 * True when the current user passed requireStaff only because they are a platform admin, i.e.
 * they are not on the fundraiser's team with the needed role. Such writes are admin operations.
 */
export async function isAdminOverride(c: Context<AppEnv>, db: Client, fundraiserId: number, need: "admin" | "staff" = "staff") {
  const user = requireUser(c);
  if (user.role !== "admin") return false;
  const role = await staffRole(db, user.id, fundraiserId);
  return !role || (need === "admin" && role !== "admin");
}
