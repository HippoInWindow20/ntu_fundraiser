// Test accounts for the scripts. Signing in takes a code mailed to the account, which scripts can't
// read, so they create a verified account directly in the database, store a sign-in code for it the
// way better-auth's email-otp plugin does (storeOTP: "hashed"), and sign in through the API.
import { createHash, randomInt } from "node:crypto";
import type pg from "pg";
import { APP_URL } from "./env.ts";

export async function createTestUser(db: pg.Client, label: string, balance = 0) {
  const studentId = `b1${randomInt(0, 9)}${randomInt(100, 999)}${randomInt(100, 999)}`;
  const email = `${studentId}@ntu.edu.tw`;
  const otp = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO users (student_id, fname, lname, display_name, email, email_verified, tel_no, account_balance)
     VALUES ($1, $2, '測試', $2, $3, TRUE, '0900000000', $4) RETURNING id`,
    [studentId, label, email, balance],
  );
  const id = rows[0]!.id;
  // "<base64url(SHA-256(otp))>:<attempts used>" under "sign-in-otp-<email>", as issueOTP stores it.
  await db.query("INSERT INTO verification (identifier, value, expires_at) VALUES ($1, $2, now() + interval '5 minutes')", [
    `sign-in-otp-${email}`,
    `${createHash("sha256").update(otp).digest("base64url")}:0`,
  ]);
  const res = await fetch(`${APP_URL}/api/auth/sign-in/email-otp`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: APP_URL },
    body: JSON.stringify({ email, otp }),
  });
  if (!res.ok) throw new Error(`sign in failed: ${res.status} ${await res.text()}`);
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return { id, email, cookie };
}
