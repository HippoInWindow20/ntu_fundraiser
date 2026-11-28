// PayUNi (統一金流) message crypto, matching the official PHP SDK (payuni/PHP_SDK, src/PayuniApi.php):
//   EncryptInfo = hex( base64(AES-256-GCM(query string, key=HashKey, iv=HashIV)) + ":::" + base64(tag) )
//   HashInfo    = UPPER( SHA256(HashKey + EncryptInfo + HashIV) )
// Shared by the Worker and scripts/payuni-sim.ts.

export interface PayuniKeys {
  hashKey: string; // 32 chars
  hashIV: string; // 16 chars
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const TAG_BYTES = 16;

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function aesKey({ hashKey }: PayuniKeys, usage: "encrypt" | "decrypt") {
  return crypto.subtle.importKey("raw", enc.encode(hashKey.trim()), "AES-GCM", false, [usage]);
}

export async function encryptInfo(keys: PayuniKeys, params: Record<string, string | number>) {
  const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: enc.encode(keys.hashIV.trim()), tagLength: TAG_BYTES * 8 },
      await aesKey(keys, "encrypt"),
      enc.encode(query),
    ),
  );
  const cipher = sealed.slice(0, -TAG_BYTES);
  const tag = sealed.slice(-TAG_BYTES);
  return toHex(enc.encode(`${b64(cipher)}:::${b64(tag)}`));
}

export async function decryptInfo(keys: PayuniKeys, encrypted: string): Promise<Record<string, string>> {
  const [cipherB64, tagB64] = dec.decode(fromHex(encrypted)).split(":::");
  if (!cipherB64 || !tagB64) throw new Error("malformed EncryptInfo");
  const cipher = unb64(cipherB64);
  const tag = unb64(tagB64);
  const sealed = new Uint8Array(cipher.length + tag.length);
  sealed.set(cipher);
  sealed.set(tag, cipher.length);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: enc.encode(keys.hashIV.trim()), tagLength: tag.length * 8 },
    await aesKey(keys, "decrypt"),
    sealed,
  );
  return Object.fromEntries(new URLSearchParams(dec.decode(plain)));
}

export async function hashInfo(keys: PayuniKeys, encrypted: string) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(keys.hashKey.trim() + encrypted + keys.hashIV.trim()));
  return toHex(new Uint8Array(digest)).toUpperCase();
}

/** Constant-time comparison for HashInfo. */
export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** MerTradeNo <-> topup.order_id */
export const merTradeNo = (orderId: number) => `NTUFUN${orderId}`;
export const orderIdFromMerTradeNo = (no: string) => (/^NTUFUN(\d+)$/.exec(no) ? Number(no.slice(6)) : null);
