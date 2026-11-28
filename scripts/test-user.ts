// Test accounts for the scripts. Registration mails a set-password link, which scripts can't
// read, so they create a verified account directly in the database and sign in through the API.
import { randomInt } from "node:crypto";
import type pg from "pg";
import { hashPassword } from "../src/shared/password.ts";
import { APP_URL } from "./env.ts";

export async function createTestUser(db: pg.Client, label: string, balance = 0) {
  const studentId = `b1${randomInt(0, 9)}${randomInt(100, 999)}${randomInt(100, 999)}`;
  const email = `${studentId}@ntu.edu.tw`;
  const password = "password123";
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO users (student_id, fname, lname, display_name, email, email_verified, tel_no, account_balance)
     VALUES ($1, $2, '測試', $2, $3, TRUE, '0900000000', $4) RETURNING id`,
    [studentId, label, email, balance],
  );
  const id = rows[0]!.id;
  await db.query("INSERT INTO account (user_id, account_id, provider_id, password) VALUES ($1, $2, 'credential', $3)", [
    id,
    String(id),
    await hashPassword(password),
  ]);
  const res = await fetch(`${APP_URL}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: APP_URL },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`sign in failed: ${res.status} ${await res.text()}`);
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  return { id, email, cookie };
}
