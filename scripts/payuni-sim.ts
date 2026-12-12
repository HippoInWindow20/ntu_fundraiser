// Local stand-in for PayUNi's callbacks. Creates a top-up through the API, then posts
// correctly encrypted NotifyURL / ReturnURL callbacks (plus a replay, a tampered one and a
// failed payment) and checks the wallet ends up credited exactly once.
//
// Encryption here uses node:crypto, mirroring the official PHP SDK line by line
// (openssl_encrypt(..., 'aes-256-gcm', key, 0, iv, $tag) -> base64; bin2hex(enc . ':::' . base64(tag))),
// so it independently checks the Worker's WebCrypto implementation in src/shared/payuni.ts.
//
// Usage: npm run payuni:sim   (with `npm run dev` running)
import { createCipheriv, createDecipheriv, createHash, randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { APP_URL, DATABASE_URL } from "./env.ts";
import { createTestUser } from "./test-user.ts";

const vars = Object.fromEntries(
  readFileSync(path.resolve(import.meta.dirname, "../.dev.vars"), "utf8")
    .split("\n")
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);
const KEY = vars.PAYUNI_HASH_KEY!;
const IV = vars.PAYUNI_HASH_IV!;
const MER_ID = vars.PAYUNI_MER_ID!;

function phpEncrypt(params: Record<string, string | number>) {
  const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(KEY), Buffer.from(IV));
  const encrypted = Buffer.concat([cipher.update(query, "utf8"), cipher.final()]).toString("base64");
  const tag = cipher.getAuthTag().toString("base64");
  return Buffer.from(`${encrypted}:::${tag}`).toString("hex");
}

function phpDecrypt(hex: string) {
  const [enc, tag] = Buffer.from(hex, "hex").toString().split(":::");
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(KEY), Buffer.from(IV));
  decipher.setAuthTag(Buffer.from(tag!, "base64"));
  const plain = Buffer.concat([decipher.update(Buffer.from(enc!, "base64")), decipher.final()]).toString();
  return Object.fromEntries(new URLSearchParams(plain));
}

const phpHash = (encryptInfo: string) => createHash("sha256").update(KEY + encryptInfo + IV).digest("hex").toUpperCase();

let cookie = "";
async function call(method: string, p: string, body?: unknown) {
  const res = await fetch(`${APP_URL}/api${p}`, {
    method,
    headers: { "content-type": "application/json", origin: APP_URL, cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  const setCookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  if (setCookie) cookie = [cookie, setCookie].filter(Boolean).join("; ");
  return res;
}

async function callback(kind: "notify" | "return", fields: Record<string, string>) {
  return fetch(`${APP_URL}/api/payuni/${kind}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
    redirect: "manual",
  });
}

function paymentResult(merTradeNo: string, amount: number, tradeStatus: "1" | "2" | null) {
  const encryptInfo = phpEncrypt({
    Status: "SUCCESS",
    Message: tradeStatus === "1" ? "授權成功" : "授權失敗",
    MerID: MER_ID,
    MerTradeNo: merTradeNo,
    TradeNo: `${Date.now()}${randomInt(1000, 9999)}`,
    TradeAmt: amount,
    ...(tradeStatus === null ? {} : { TradeStatus: tradeStatus }),
    PaymentType: "1",
  });
  return { Status: "SUCCESS", MerID: MER_ID, Version: "1.0", EncryptInfo: encryptInfo, HashInfo: phpHash(encryptInfo) };
}

const check = (label: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
  if (!ok) process.exitCode = 1;
};

// 1. A fresh, verified user
const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();
const user = await createTestUser(db, "PayUNi 測試");
await db.end();
cookie = user.cookie;
check("test user signed in", !!cookie);

// 2. Create a top-up; the Worker's EncryptInfo must decrypt with node:crypto (PHP semantics)
const AMOUNT = 300;
const created = (await (await call("POST", "/wallet/topups", { amount: AMOUNT })).json()) as {
  orderId: number;
  action: string;
  fields: Record<string, string>;
};
const sent = phpDecrypt(created.fields.EncryptInfo!);
check("Worker HashInfo matches PHP formula", phpHash(created.fields.EncryptInfo!) === created.fields.HashInfo);
check("Worker EncryptInfo decrypts like PHP", sent.MerTradeNo === `NTUFUN${created.orderId}` && Number(sent.TradeAmt) === AMOUNT, JSON.stringify(sent));

// 3. NotifyURL then ReturnURL (both carry the same successful result)
const result = paymentResult(sent.MerTradeNo!, AMOUNT, "1");
const notify = await callback("notify", result);
check("notify accepted", notify.status === 200, `${notify.status} ${await notify.text()}`);
const ret = await callback("return", result);
check("return redirects to wallet", ret.status === 303 && (ret.headers.get("location") ?? "").includes("result=S"), ret.headers.get("location") ?? "");

// 4. Replayed notify must not credit again; tampered hash is rejected
await callback("notify", result);
const tampered = await callback("notify", { ...result, HashInfo: "0".repeat(64) });
check("tampered HashInfo rejected", tampered.status === 400, String(tampered.status));

// 5. A second order whose payment fails
const failedOrder = (await (await call("POST", "/wallet/topups", { amount: 100 })).json()) as { orderId: number };
await callback("notify", paymentResult(`NTUFUN${failedOrder.orderId}`, 100, "2"));

// 6. Status SUCCESS without TradeStatus is not proof of payment
const noStatus = (await (await call("POST", "/wallet/topups", { amount: 50 })).json()) as { orderId: number };
await callback("notify", paymentResult(`NTUFUN${noStatus.orderId}`, 50, null));

// 7. A failure report followed by a confirmed payment (out-of-order callbacks / retry) is credited once
const lateOrder = (await (await call("POST", "/wallet/topups", { amount: 200 })).json()) as { orderId: number };
await callback("return", paymentResult(`NTUFUN${lateOrder.orderId}`, 200, "2"));
const late = await callback("return", paymentResult(`NTUFUN${lateOrder.orderId}`, 200, "1"));
check("paid-after-failed reports success", (late.headers.get("location") ?? "").includes("result=S"), late.headers.get("location") ?? "");
await callback("notify", paymentResult(`NTUFUN${lateOrder.orderId}`, 200, "1"));
// ...and a later failure report does not downgrade it
await callback("notify", paymentResult(`NTUFUN${lateOrder.orderId}`, 200, "2"));

// 8. Final state
const wallet = (await (await call("GET", "/me/wallet")).json()) as {
  balance: number;
  topups: { order_id: number; status: string }[];
};
const statusOf = (id: number) => wallet.topups.find((t) => t.order_id === id)?.status;
check("balance credited exactly once per paid order", wallet.balance === AMOUNT + 200, `balance ${wallet.balance}`);
check("paid order is S", statusOf(created.orderId) === "S");
check("failed order is F", statusOf(failedOrder.orderId) === "F");
check("SUCCESS without TradeStatus is not credited", statusOf(noStatus.orderId) !== "S", String(statusOf(noStatus.orderId)));
check("paid-after-failed order is S and stays S", statusOf(lateOrder.orderId) === "S");

// 9. Payment that completes after the customer deleted their account: never credited to the
//    deleted row; the order stays failed and its 'S' transaction_event flags a manual refund.
{
  const db2 = new pg.Client({ connectionString: DATABASE_URL });
  await db2.connect();
  const ghost = await createTestUser(db2, "PayUNi 刪帳號");
  cookie = ghost.cookie;
  const order = (await (await call("POST", "/wallet/topups", { amount: 150 })).json()) as { orderId: number };
  const blocked = await call("DELETE", "/me");
  check("deletion refused while a payment is pending", blocked.status === 409, String(blocked.status));
  await db2.query("UPDATE topup SET created_at = now() - interval '2 hours' WHERE order_id = $1", [order.orderId]);
  const deleted = await call("DELETE", "/me");
  check("deletion allowed once the order expired", deleted.ok, String(deleted.status));
  await callback("notify", paymentResult(`NTUFUN${order.orderId}`, 150, "1"));
  const { rows } = await db2.query(
    `SELECT t.status, u.account_balance, (SELECT COUNT(*) FROM transaction_event e WHERE e.order_id = t.order_id AND e.status = 'S')::int AS paid_events
     FROM topup t JOIN users u ON u.id = t.user_id WHERE t.order_id = $1`,
    [order.orderId],
  );
  await db2.end();
  check("payment after deletion is not credited", rows[0].status === "F" && rows[0].account_balance === 0 && rows[0].paid_events === 1, JSON.stringify(rows[0]));
}

// 10. A credited order whose callback is replayed after the account was deleted stays a success.
{
  const db3 = new pg.Client({ connectionString: DATABASE_URL });
  await db3.connect();
  const u = await createTestUser(db3, "PayUNi 重送");
  cookie = u.cookie;
  const order = (await (await call("POST", "/wallet/topups", { amount: 120 })).json()) as { orderId: number };
  const paid = paymentResult(`NTUFUN${order.orderId}`, 120, "1");
  await callback("notify", paid);
  await db3.query("UPDATE topup SET created_at = now() - interval '2 hours' WHERE order_id = $1", [order.orderId]);
  check("deletion allowed after a completed payment", (await call("DELETE", "/me")).ok);
  const replay = await callback("return", paid);
  const { rows } = await db3.query("SELECT status FROM topup WHERE order_id = $1", [order.orderId]);
  await db3.end();
  check("replay after deletion stays S", rows[0].status === "S" && (replay.headers.get("location") ?? "").includes("result=S"), `${rows[0].status} ${replay.headers.get("location")}`);
}
