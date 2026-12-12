import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { passkey } from "@better-auth/passkey";
import { admin, emailOTP } from "better-auth/plugins";
import { createMiddleware } from "hono/factory";
import { WorkerMailer } from "worker-mailer";
import type { Pool } from "pg";
import { STUDENT_ID_RE, ntuEmail } from "../shared/validation";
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
      // Owning <student id>@ntu.edu.tw is the proof of being that student (NTU SSO is not available
      // to us), so there are no passwords: signing in takes a 6-digit code mailed there.
      // Registration (routes/register.ts) creates an unverified account and mails a code; signing
      // in with it verifies the account. Signing in to an unverified account also revokes whatever
      // access it had, so registering someone else's student ID gains nothing and the real student
      // can always take the account over. Accounts are only created through /api/register.
      emailOTP({
        otpLength: 6,
        expiresIn: 300,
        disableSignUp: true,
        storeOTP: "hashed",
        sendVerificationOTP: async ({ email, otp }) => {
          try {
            await sendMail(env, email, `NTU FUN 驗證碼 ${otp}`, `你的 NTU FUN 登入驗證碼是 ${otp}，5 分鐘內有效。若不是你本人操作，請忽略此信。`);
          } catch (err) {
            mail.failed = true;
            throw err;
          }
        },
      }),
      // After signing in with a code, a passkey can be added (Account page) to sign in without mail.
      // rpID and origin default to BETTER_AUTH_URL.
      passkey({
        rpName: "NTU FUN",
        schema: {
          passkey: {
            modelName: "passkey",
            fields: {
              publicKey: "public_key",
              userId: "user_id",
              credentialID: "credential_id",
              deviceType: "device_type",
              backedUp: "backed_up",
              createdAt: "created_at",
            },
          },
        },
      }),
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
 * Sends a plain message through Gmail SMTP (smtp.gmail.com:465, TLS) with an app password when
 * GMAIL_USER / GMAIL_APP_PASSWORD are configured; otherwise (local development) prints it to
 * the Worker log so the code can be read there.
 */
async function sendMail(env: Env, to: string, subject: string, text: string) {
  const user = env.GMAIL_USER;
  const password = env.GMAIL_APP_PASSWORD?.replace(/\s+/g, ""); // Google shows it as "abcd efgh ijkl mnop"
  if (!user || !password) {
    console.log(`[email] ${to} · ${subject}`);
    return;
  }
  try {
    await WorkerMailer.send(
      { host: "smtp.gmail.com", port: 465, secure: true, authType: "plain", credentials: { username: user, password } },
      {
        from: { name: env.MAIL_FROM_NAME || "NTU FUN", email: user }, // Gmail always sends as the account itself
        to,
        subject,
        text,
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
