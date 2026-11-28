// Concurrency check for the donation transaction: two users fire many donations at the same
// fundraiser at once, with balances that only cover some of them. Afterwards no balance may be
// negative, and every successful donation must be reflected exactly once in amount_raised.
//
// Usage: npm run race   (with `npm run dev` running and the docker DB up)
import { randomInt } from "node:crypto";
import pg from "pg";
import { APP_URL, DATABASE_URL } from "./env.ts";

const REQUESTS_PER_USER = 30;
const AMOUNT = 50;
const BALANCE = 1000; // covers 20 of the 30 requests per user

const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();

async function newUser(tag: string) {
  const n = randomInt(10000, 99999);
  const res = await fetch(`${APP_URL}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: APP_URL },
    body: JSON.stringify({
      email: `race-${tag}-${n}@ntu.edu.tw`,
      password: "password123",
      name: `race ${tag}`,
      studentId: `b12${randomInt(100, 999)}${randomInt(100, 999)}`,
      fname: tag,
      lname: "race",
      telNo: "0900000000",
    }),
  });
  if (!res.ok) throw new Error(`sign up failed: ${res.status} ${await res.text()}`);
  const { user } = (await res.json()) as { user: { id: string } };
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  await db.query("UPDATE users SET account_balance = $2 WHERE id = $1", [user.id, BALANCE]);
  return { id: Number(user.id), cookie };
}

const { rows } = await db.query<{ fundraiser_id: number; amount_raised: number }>(
  "SELECT fundraiser_id, amount_raised FROM fundraiser WHERE status = 'A' AND (ends_at IS NULL OR ends_at > now()) ORDER BY fundraiser_id LIMIT 1",
);
const target = rows[0];
if (!target) throw new Error("no active fundraiser; create one first");

const users = [await newUser("a"), await newUser("b")];
console.log(`fundraiser #${target.fundraiser_id}, amount_raised before: ${target.amount_raised}`);
console.log(`${users.length} users × ${REQUESTS_PER_USER} concurrent donations of ${AMOUNT} (balance ${BALANCE} each)`);

const started = performance.now();
const results = await Promise.all(
  users.flatMap((u) =>
    Array.from({ length: REQUESTS_PER_USER }, () =>
      fetch(`${APP_URL}/api/fundraisers/${target.fundraiser_id}/donations`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: APP_URL, cookie: u.cookie },
        body: JSON.stringify({ amount: AMOUNT }),
      }).then((r) => ({ user: u.id, status: r.status })),
    ),
  ),
);
const elapsed = Math.round(performance.now() - started);

const ok = results.filter((r) => r.status === 201).length;
const rejected = results.filter((r) => r.status === 409).length;
const other = results.length - ok - rejected;
const after = await db.query<{ amount_raised: number }>("SELECT amount_raised FROM fundraiser WHERE fundraiser_id = $1", [target.fundraiser_id]);
const balances = await db.query<{ id: number; account_balance: number }>("SELECT id, account_balance FROM users WHERE id = ANY($1)", [users.map((u) => u.id)]);
const donated = await db.query<{ n: string; sum: string }>(
  "SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS sum FROM donation WHERE user_id = ANY($1) AND status = 'S'",
  [users.map((u) => u.id)],
);
await db.end();

const delta = after.rows[0]!.amount_raised - target.amount_raised;
const expectedOk = users.length * Math.min(REQUESTS_PER_USER, Math.floor(BALANCE / AMOUNT));
console.log(`done in ${elapsed} ms: ${ok} succeeded, ${rejected} rejected (insufficient balance), ${other} other`);
console.log(`balances after: ${balances.rows.map((b) => b.account_balance).join(", ")}`);
console.log(`amount_raised delta: ${delta}; donation rows: ${donated.rows[0]!.n} totalling ${donated.rows[0]!.sum}`);

const checks: [string, boolean][] = [
  ["no unexpected errors", other === 0],
  [`exactly ${expectedOk} donations succeeded`, ok === expectedOk],
  ["no negative balance", balances.rows.every((b) => b.account_balance >= 0)],
  ["amount_raised delta == successful donations", delta === ok * AMOUNT],
  ["donation rows == successful responses", Number(donated.rows[0]!.n) === ok],
];
for (const [label, pass] of checks) console.log(`${pass ? "PASS" : "FAIL"}  ${label}`);
if (checks.some(([, pass]) => !pass)) process.exitCode = 1;
