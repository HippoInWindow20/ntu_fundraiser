import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { STUDENT_ID_RE, ntuEmail } from "../../shared/validation";
import type { AppEnv } from "../types";
import { fail } from "../util";

const body = z.object({
  studentId: z.string().trim().toLowerCase().regex(STUDENT_ID_RE, "學號格式不正確"),
  fname: z.string().trim().min(1).max(100),
  lname: z.string().trim().min(1).max(100),
  displayName: z.string().trim().min(1).max(50),
  telNo: z.string().trim().min(1).max(20),
  // The sign-up form's terms of service checkbox; registering requires agreeing to them.
  acceptTerms: z.literal(true, "請先閱讀並同意服務條款"),
});

/** Random password nobody knows; the student sets their own through the mailed link. */
function unguessablePassword() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
}

/**
 * Registration without a password. The account is bound to <student id>@ntu.edu.tw and can only
 * be used after the owner of that mailbox sets a password through the link we mail there.
 * Re-registering an unverified student ID (e.g. squatted by someone else) just mails a fresh link
 * to the real mailbox and replaces the profile fields.
 */
export const register = new Hono<AppEnv>().post("/", zValidator("json", body), async (c) => {
  const b = c.req.valid("json");
  const email = ntuEmail(b.studentId);
  const auth = c.var.auth;
  const db = await c.var.db();
  const redirectTo = `${new URL(c.req.url).origin}/set-password`;

  const { rows } = await db.query<{ id: number; email_verified: boolean }>(
    "SELECT id, email_verified FROM users WHERE email = $1 AND status = 'A'",
    [email],
  );
  const existing = rows[0];
  if (existing?.email_verified) return fail(409, "此學號已註冊，請直接登入；忘記密碼可用「忘記密碼」重設");
  if (existing) {
    await db.query(
      "UPDATE users SET fname = $2, lname = $3, display_name = $4, tel_no = $5, updated_at = now() WHERE id = $1",
      [existing.id, b.fname, b.lname, b.displayName, b.telNo],
    );
  } else {
    await auth.api.signUpEmail({
      body: {
        email,
        password: unguessablePassword(),
        name: b.displayName,
        studentId: b.studentId,
        fname: b.fname,
        lname: b.lname,
        telNo: b.telNo,
      },
    });
  }
  auth.mail.failed = false;
  await auth.api.requestPasswordReset({ body: { email, redirectTo } });
  if (auth.mail.failed) {
    // The account exists but is unusable until the mail arrives; registering again resends it.
    return c.json({ error: "註冊資料已建立，但寄送設定密碼信失敗，請稍後再按一次註冊或使用「忘記密碼」" }, 502);
  }
  return c.json({ email }, 201);
});
