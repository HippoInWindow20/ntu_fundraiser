/**
 * Re-encodes a photo so its longer side is at most maxSide px: WebP where the browser can encode
 * it, JPEG otherwise (Safari's canvas silently falls back to PNG for WebP). A phone photo of
 * 5–10 MB becomes a few hundred KB, well under the 2 MB the upload API accepts.
 */
export async function compressImage(file: File, maxSide: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file); // applies the EXIF orientation
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; // transparent PNGs would turn black as JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const encode = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.82));
  const webp = await encode("image/webp");
  if (webp?.type === "image/webp") return webp;
  const jpeg = await encode("image/jpeg");
  if (!jpeg) throw new Error("無法處理這張圖片");
  return jpeg;
}
