import { zValidator } from "@hono/zod-validator";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { decryptInfo, encryptInfo, hashInfo, merTradeNo, orderIdFromMerTradeNo, safeEqual, type PayuniKeys } from "../../shared/payuni";
import { withTx } from "../db";
import type { AppEnv } from "../types";
import { fail, requireUser } from "../util";

const keys = (env: Env): PayuniKeys => ({ hashKey: env.PAYUNI_HASH_KEY, hashIV: env.PAYUNI_HASH_IV });

export const wallet = new Hono<AppEnv>()
  // Creates a pending top-up and returns the fields for an auto-submitted form to PayUNi's UPP page.
  .post("/topups", zValidator("json", z.object({ amount: z.number().int().min(10).max(50_000) })), async (c) => {
    const user = requireUser(c);
    const { amount } = c.req.valid("json");
    // Lock the user first (as account deletion does): an order is never created for an account
    // that is being deleted, and a deletion always sees orders created before it.
    const orderId = await withTx(c, async (db) => {
      const { rows: u } = await db.query("SELECT 1 FROM users WHERE id = $1 AND status = 'A' FOR UPDATE", [user.id]);
      if (!u.length) fail(403, "帳號已停用");
      const { rows } = await db.query<{ order_id: number }>(
        "INSERT INTO topup (user_id, amount, status, type) VALUES ($1, $2, 'P', 'P') RETURNING order_id",
        [user.id, amount],
      );
      return rows[0]!.order_id;
    });
    const origin = new URL(c.req.url).origin;
    const encrypted = await encryptInfo(keys(c.env), {
      MerID: c.env.PAYUNI_MER_ID,
      MerTradeNo: merTradeNo(orderId),
      TradeAmt: amount,
      Timestamp: Math.floor(Date.now() / 1000),
      ProdDesc: `NTU FUN 點數儲值 ${amount} 點`,
      UsrMail: user.email,
      ReturnURL: `${origin}/api/payuni/return`,
      NotifyURL: `${origin}/api/payuni/notify`,
    });
    return c.json({
      orderId,
      action: c.env.PAYUNI_API_URL,
      fields: {
        MerID: c.env.PAYUNI_MER_ID,
        Version: "1.0",
        EncryptInfo: encrypted,
        HashInfo: await hashInfo(keys(c.env), encrypted),
      },
    });
  });

type CallbackResult = { orderId: number; status: "P" | "S" | "F" };

/**
 * Shared by NotifyURL (server-to-server) and ReturnURL (browser redirect). Both may arrive,
 * in any order and possibly repeated; each is recorded in transaction_event, and only the
 * first one that flips the order from P to S credits the balance.
 */
async function handleCallback(c: Context<AppEnv>, eventType: "notify" | "return"): Promise<CallbackResult> {
  const form = await c.req.parseBody();
  const encrypted = String(form.EncryptInfo ?? "");
  const hash = String(form.HashInfo ?? "");
  if (!encrypted || !safeEqual(await hashInfo(keys(c.env), encrypted), hash)) fail(400, "HashInfo mismatch");

  let info: Record<string, string>;
  try {
    info = await decryptInfo(keys(c.env), encrypted);
  } catch {
    return fail(400, "cannot decrypt EncryptInfo");
  }
  if (info.MerID && info.MerID !== c.env.PAYUNI_MER_ID) fail(400, "MerID mismatch");
  const orderId = orderIdFromMerTradeNo(info.MerTradeNo ?? "") ?? fail(400, "unknown MerTradeNo");
  const amount = Number(info.TradeAmt ?? 0);
  // Status SUCCESS only means the API call succeeded. Payment is confirmed by TradeStatus:
  // 1 = paid, 0 = awaiting payment (e.g. ATM), anything else or missing = not paid.
  const tradeStatus = info.TradeStatus ?? "";
  const ok = info.Status === "SUCCESS" && tradeStatus === "1";

  return withTx(c, async (db) => {
    // Lock the customer before the order (the same order as account deletion), so a deletion and
    // a payment for the same user are serialized.
    const owner = await db.query<{ user_id: number }>("SELECT user_id FROM topup WHERE order_id = $1 AND type = 'P'", [orderId]);
    if (!owner.rows[0]) return fail(400, "unknown order");
    const { rows: users } = await db.query<{ status: string }>("SELECT status FROM users WHERE id = $1 FOR UPDATE", [owner.rows[0].user_id]);
    const { rows } = await db.query<{ amount: number; user_id: number; status: "P" | "S" | "F" }>(
      "SELECT amount, user_id, status FROM topup WHERE order_id = $1 FOR UPDATE",
      [orderId],
    );
    const order = rows[0]!;
    await db.query(
      `INSERT INTO transaction_event (order_id, event_type, payuni_trade_no, amount, status)
       VALUES ($1, $2, $3, $4, $5)`,
      [orderId, eventType, (info.TradeNo ?? "").slice(0, 25), amount, ok ? "S" : "F"],
    );
    // Already credited: a replayed callback stays a no-op success, whatever happened since.
    if (order.status === "S") return { orderId, status: "S" };
    if (ok && users[0]?.status !== "A") {
      // Paid after the account was deleted (its order had expired): crediting a deleted account
      // would swallow the money. Keep the order failed; the 'S' transaction_event above alongside
      // a failed topup marks it for a manual refund.
      console.error(`PayUNi payment for deleted account, refund needed: order ${orderId}, trade ${info.TradeNo}`);
      await db.query("UPDATE topup SET status = 'F' WHERE order_id = $1 AND status <> 'S'", [orderId]);
      return { orderId, status: "F" };
    }
    if (ok && amount === order.amount) {
      // A confirmed payment wins over an earlier failure report (callbacks can arrive out of
      // order, and a customer may retry on the payment page). Only the transition into S credits,
      // so replays and the second of notify/return add nothing.
      const credited = await db.query(
        "UPDATE topup SET status = 'S' WHERE order_id = $1 AND status IN ('P', 'F') RETURNING order_id",
        [orderId],
      );
      if (credited.rowCount) {
        await db.query("UPDATE users SET account_balance = account_balance + $2 WHERE id = $1", [order.user_id, order.amount]);
      }
      return { orderId, status: "S" };
    }
    // A failure never downgrades an order that was already paid; report its actual state.
    const next = ok ? "F" /* paid, but the amount does not match the order */ : tradeStatus === "0" ? "P" : "F";
    const { rows: updated } = await db.query<{ status: "P" | "S" | "F" }>(
      "UPDATE topup SET status = CASE WHEN status = 'S' THEN 'S' ELSE $2 END WHERE order_id = $1 RETURNING status",
      [orderId, next],
    );
    return { orderId, status: updated[0]!.status };
  });
}

export const payuni = new Hono<AppEnv>()
  .post("/notify", async (c) => {
    await handleCallback(c, "notify");
    return c.text("OK");
  })
  .post("/return", async (c) => {
    const { orderId, status } = await handleCallback(c, "return");
    return c.redirect(`/wallet?order=${orderId}&result=${status}`, 303);
  });
