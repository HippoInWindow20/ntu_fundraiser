import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { STUDENT_ID_RE, ntuEmail } from "../../shared/validation";
import type { AppEnv } from "../types";

const body = z.object({
  studentId: z.string().trim().toLowerCase().regex(STUDENT_ID_RE, "學號格式不正確"),
  fname: z.string().trim().min(1).max(100),
  lname: z.string().trim().min(1).max(100),
  displayName: z.string().trim().min(1).max(50),
  telNo: z.string().trim().min(1).max(20),
  // The sign-up form's terms of service checkbox; registering requires agreeing to them.
  acceptTerms: z.literal(true, "請先閱讀並同意服務條款"),
});

/**
 * Registration. The account is bound to <student id>@ntu.edu.tw and can only be used after the
 * owner of that mailbox signs in with the 6-digit code we mail there, which also verifies it.
 * Re-registering an unverified student ID (e.g. squatted by someone else) just mails a fresh code
 * to the real mailbox and replaces the profile fields. Registering a verified student ID mails a
 * sign-in code and changes nothing, so the response never tells whether a student ID is registered.
 */
export const register = new Hono<AppEnv>().post("/", zValidator("json", body), async (c) => {
  const b = c.req.valid("json");
  const email = ntuEmail(b.studentId);
  const auth = c.var.auth;
  const db = await c.var.db();

  const { rows } = await db.query<{ id: number; email_verified: boolean }>(
    "SELECT id, email_verified FROM users WHERE email = $1 AND status = 'A'",
    [email],
  );
  const existing = rows[0];
  if (!existing) {
    // Through the internal adapter, so databaseHooks.user.create (student ID / email checks) runs;
    // better-auth has no public sign-up endpoint without a password.
    const { internalAdapter } = await auth.$context;
    await internalAdapter.createUser(
      { email, emailVerified: false, name: b.displayName, studentId: b.studentId, fname: b.fname, lname: b.lname, telNo: b.telNo },
      { method: "email-otp" },
    );
  } else if (!existing.email_verified) {
    await db.query(
      "UPDATE users SET fname = $2, lname = $3, display_name = $4, tel_no = $5, updated_at = now() WHERE id = $1",
      [existing.id, b.fname, b.lname, b.displayName, b.telNo],
    );
  }
  // A verified account is left as it is: the code just signs its owner in.
  auth.mail.failed = false;
  await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
  if (auth.mail.failed) {
    // The account exists but is unusable until the mail arrives; registering again resends it.
    return c.json({ error: "寄送驗證碼失敗，請稍後再按一次註冊" }, 502);
  }
  return c.json({ email }, 201);
});
