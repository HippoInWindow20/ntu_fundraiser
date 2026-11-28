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
import { APP_URL } from "./env.ts";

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

// 1. A fresh user
const n = randomInt(10000, 99999);
const studentId = `b13${randomInt(100, 999)}${String(n).slice(-3)}`;
const signUp = await call("POST", "/auth/sign-up/email", {
  email: `${studentId}@ntu.edu.tw`,
  password: "password123",
  name: `PayUNi 測試 ${n}`,
  studentId,
  fname: "測試",
  lname: "金流",
  telNo: "0900000000",
});
check("sign up test user", signUp.ok, String(signUp.status));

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
