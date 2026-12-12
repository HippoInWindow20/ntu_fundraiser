import { Hono } from "hono";
import type { AppEnv } from "../types";
import { fail, requireUser } from "../util";

// The browser re-encodes photos before uploading (src/web/lib/image.ts), so real uploads are far
// below this limit; it only stops oversized files sent to the API directly.
const MAX_BYTES = 2 * 1024 * 1024;
const TYPES = new Set(["image/webp", "image/jpeg", "image/png"]);
const KEY_RE = /^[\w-]{1,64}$/;

/** Stores an image under a fresh random key and returns its URL (what fundraiser_image.url / pfp_url hold). */
export const uploads = new Hono<AppEnv>().post("/", async (c) => {
  requireUser(c);
  const { file } = await c.req.parseBody();
  if (!(file instanceof File)) return fail(422, "請選擇圖片");
  if (!TYPES.has(file.type)) return fail(422, "只接受 JPEG、PNG 或 WebP 圖片");
  if (file.size > MAX_BYTES) return fail(422, "圖片不能超過 2 MB");
  const key = crypto.randomUUID();
  await c.env.IMAGES.put(key, file, { httpMetadata: { contentType: file.type } });
  return c.json({ url: `/api/images/${key}` });
});

/** Public, no session needed. A key is never reused, so its content can be cached forever. */
export const images = new Hono<AppEnv>().get("/:key", async (c) => {
  const key = c.req.param("key");
  const obj = KEY_RE.test(key) ? await c.env.IMAGES.get(key) : null;
  if (!obj) return fail(404, "找不到圖片");
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("etag", obj.httpEtag);
  headers.set("cache-control", "public, max-age=31536000, immutable");
  // The stored type came from the uploader; never let a browser sniff it into something else.
  headers.set("x-content-type-options", "nosniff");
  return new Response(obj.body, { headers });
});
