// PBKDF2-SHA256 password hashing on WebCrypto (native in Workers and Node).
// better-auth's default scrypt runs in JS and blows the Workers free plan's 10ms CPU budget.
// Format: pbkdf2$<iterations>$<salt b64>$<hash b64>, so the cost can be raised later
// without invalidating existing hashes.

export const PBKDF2_ITERATIONS = 50_000;

const enc = new TextEncoder();

const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${iterations}$${b64(salt)}$${b64(await derive(password, salt, iterations))}`;
}

export async function verifyPassword({ hash, password }: { hash: string; password: string }) {
  const [scheme, iter, salt, expected] = hash.split("$");
  if (scheme !== "pbkdf2" || !iter || !salt || !expected) return false;
  const actual = new Uint8Array(await derive(password, unb64(salt), Number(iter)));
  const want = unb64(expected);
  if (actual.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= actual[i]! ^ want[i]!;
  return diff === 0;
}
