import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { admin } from "better-auth/plugins";
import { createMiddleware } from "hono/factory";
import { WorkerMailer } from "worker-mailer";
import type { Pool } from "pg";
import { STUDENT_ID_RE, ntuEmail } from "../shared/validation";
import { hashPassword, verifyPassword } from "../shared/password";
import type { AppEnv, SessionUser } from "./types";

function createAuth(env: Env, pool: Pool) {
  // better-auth logs and swallows errors thrown by mail senders, so delivery failures are
  // recorded here for callers (routes/register.ts) to check.
  const mail = { failed: false };
  const auth = betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    basePath: "/api/auth",
    database: pool,
    // Owning <student id>@ntu.edu.tw is the proof of being that student (NTU SSO is not available
    // to us). Registration (routes/register.ts) creates the account with a random password nobody
    // knows and mails a set-password link; setting the password proves the mailbox and verifies
    // the account. So registering someone else's student ID gains nothing, and the real student
    // can always take the account over through the link. The same link serves "forgot password".
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      requireEmailVerification: true,
      autoSignIn: false,
      revokeSessionsOnPasswordReset: true,
      password: { hash: (p) => hashPassword(p), verify: verifyPassword },
      sendResetPassword: async ({ user, url }) => {
        try {
          await sendMail(env, user.email, "NTU FUN 設定密碼", "請點擊以下連結設定 NTU FUN 帳號的密碼（一小時內有效）：", url);
        } catch (err) {
          mail.failed = true;
          throw err;
        }
      },
      onPasswordReset: async ({ user }) => {
        await pool.query("UPDATE users SET email_verified = TRUE, updated_at = now() WHERE id = $1", [user.id]);
      },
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
  return Object.assign(auth, { mail });
}

export type Auth = ReturnType<typeof createAuth>;

/**
 * Sends a link through Gmail SMTP (smtp.gmail.com:465, TLS) with an app password when
 * GMAIL_USER / GMAIL_APP_PASSWORD are configured; otherwise (local development) prints it to
 * the Worker log so it can be opened by hand.
 */
async function sendMail(env: Env, to: string, subject: string, text: string, url: string) {
  const user = env.GMAIL_USER;
  const password = env.GMAIL_APP_PASSWORD?.replace(/\s+/g, ""); // Google shows it as "abcd efgh ijkl mnop"
  if (!user || !password) {
    console.log(`[email] ${to} · ${subject}: ${url}`);
    return;
  }
  try {
    await WorkerMailer.send(
      { host: "smtp.gmail.com", port: 465, secure: true, authType: "plain", credentials: { username: user, password } },
      {
        from: { name: env.MAIL_FROM_NAME || "NTU FUN", email: user }, // Gmail always sends as the account itself
        to,
        subject,
        text: `${text}\n${url}`,
        html: `<p>${text}</p><p><a href="${url}">${url}</a></p>`,
      },
    );
  } catch (err) {
    console.error("email failed", err);
    throw new APIError("BAD_GATEWAY", { message: "寄送 Email 失敗，請稍後再試" });
  }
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
