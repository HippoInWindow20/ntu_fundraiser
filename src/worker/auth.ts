import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { admin } from "better-auth/plugins";
import { createMiddleware } from "hono/factory";
import type { Pool } from "pg";
import { STUDENT_ID_RE, ntuEmail } from "../shared/validation";
import { hashPassword, verifyPassword } from "../shared/password";
import type { AppEnv, SessionUser } from "./types";

function createAuth(env: Env, pool: Pool) {
  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    basePath: "/api/auth",
    database: pool,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      password: { hash: (p) => hashPassword(p), verify: verifyPassword },
    },
    // Owning <student id>@ntu.edu.tw is the proof of being that student (NTU SSO is not available
    // to us). Unverified accounts can use the platform but get no semester grant.
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => sendVerificationEmail(env, user.email, url),
    },
    // Map better-auth's models onto the proposal's snake_case schema (sql/001_schema.sql).
    user: {
      modelName: "users",
      fields: {
        name: "display_name",
        image: "pfp_url",
        emailVerified: "email_verified",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
      additionalFields: {
        studentId: { type: "string", required: true, fieldName: "student_id" },
        fname: { type: "string", required: true },
        lname: { type: "string", required: true },
        telNo: { type: "string", required: true, fieldName: "tel_no" },
        accountBalance: { type: "number", input: false, defaultValue: 0, fieldName: "account_balance" },
        status: { type: "string", input: false, defaultValue: "A" },
      },
    },
    session: {
      fields: {
        userId: "user_id",
        expiresAt: "expires_at",
        ipAddress: "ip_address",
        userAgent: "user_agent",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
      // No cookie cache: every request re-reads the session, so deleting, banning or signing
      // out takes effect immediately.
    },
    account: {
      fields: {
        userId: "user_id",
        accountId: "account_id",
        providerId: "provider_id",
        accessToken: "access_token",
        refreshToken: "refresh_token",
        idToken: "id_token",
        accessTokenExpiresAt: "access_token_expires_at",
        refreshTokenExpiresAt: "refresh_token_expires_at",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
    },
    verification: {
      fields: { expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at" },
    },
    advanced: { database: { generateId: "serial" } },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const studentId = String((user as { studentId?: unknown }).studentId ?? "").toLowerCase();
            if (!STUDENT_ID_RE.test(studentId)) {
              throw new APIError("BAD_REQUEST", { message: "學號格式不正確" });
            }
            if (user.email.toLowerCase() !== ntuEmail(studentId)) {
              throw new APIError("BAD_REQUEST", { message: `請使用臺大信箱 ${ntuEmail(studentId)} 註冊` });
            }
            return { data: { ...user, studentId } };
          },
        },
      },
      session: {
        create: {
          // Soft-deleted accounts (status D) can no longer sign in. Runs on its own pooled
          // connection: during sign-up the new user row is not committed yet and simply isn't found.
          before: async (session) => {
            const { rows } = await pool.query("SELECT status FROM users WHERE id = $1", [session.userId]);
            if (rows[0] && rows[0].status !== "A") throw new APIError("FORBIDDEN", { message: "帳號已停用" });
          },
        },
      },
    },
    plugins: [
      admin({
        schema: {
          user: { fields: { banReason: "ban_reason", banExpires: "ban_expires" } },
          session: { fields: { impersonatedBy: "impersonated_by" } },
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

/**
 * Sends the verification link through Resend when RESEND_API_KEY is configured; otherwise
 * (local development) prints it to the Worker log so it can be opened by hand.
 */
async function sendVerificationEmail(env: Env, to: string, url: string) {
  const key = (env as { RESEND_API_KEY?: string }).RESEND_API_KEY;
  if (!key) {
    console.log(`[email verification] ${to}: ${url}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: (env as { MAIL_FROM?: string }).MAIL_FROM ?? "NTU FUN <noreply@ntufun.tw>",
      to,
      subject: "NTU FUN 信箱驗證",
      html: `<p>請點擊以下連結完成 NTU FUN 帳號驗證，驗證後即可領取學期點數：</p><p><a href="${url}">${url}</a></p>`,
    }),
  });
  if (!res.ok) console.error("verification email failed", res.status, await res.text());
}

/**
 * better-auth needs bindings, which only exist per request, so the instance is created per
 * request on the request's pool (see db.ts). The pool has more than one connection because
 * the session hook above queries while better-auth may be holding one in a transaction.
 */
export const authMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const auth = createAuth(c.env, c.var.pool);
  c.set("auth", auth);
  if (!c.req.path.startsWith("/api/auth/")) {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    c.set("user", session ? toSessionUser(session.user) : null);
  } else {
    c.set("user", null);
  }
  await next();
});

function toSessionUser(u: Record<string, unknown>): SessionUser {
  return {
    id: Number(u.id),
    email: String(u.email),
    name: String(u.name),
    role: u.role === "admin" ? "admin" : "user",
    emailVerified: u.emailVerified === true,
    status: u.status === "D" ? "D" : "A",
  };
}
