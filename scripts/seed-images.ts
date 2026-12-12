// A fixed pool of placeholder images (fundraiser covers and avatars) stored in the R2 bucket
// under stable keys, so seed.ts and the committed backup can point at them without randomness.
//
// Running it downloads the pool (once, into scripts/out/), puts it into R2, and repoints existing
// rows that still hold external URLs at the pool, in place: no reseed, so every count and amount
// in the report stays the same.
//
// Usage: npm run images:seed              local bucket used by `npm run dev` (.wrangler/state)
//        npm run images:seed -- --remote  the deployed bucket (create it first, see README)
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import pg from "pg";
import { DATABASE_URL } from "./env.ts";

export const COVERS = 40;
export const AVATARS = 20;
const BUCKET = "ntu-fundraiser-images";

const key = (kind: "cover" | "avatar", i: number) => `seed-${kind}-${String(i).padStart(2, "0")}`;
export const coverUrl = (i: number) => `/api/images/${key("cover", i % COVERS)}`;
export const avatarUrl = (i: number) => `/api/images/${key("avatar", i % AVATARS)}`;

async function main() {
  const remote = process.argv.includes("--remote");
  const dir = path.resolve(import.meta.dirname, "out/seed-images");
  mkdirSync(dir, { recursive: true });

  const pool = [
    ...Array.from({ length: COVERS }, (_, i) => ({ key: key("cover", i), src: `https://picsum.photos/seed/ntufun-cover-${i}/800/450` })),
    ...Array.from({ length: AVATARS }, (_, i) => ({ key: key("avatar", i), src: `https://i.pravatar.cc/256?img=${i + 1}` })),
  ];

  const run = promisify(execFile);
  for (const [n, img] of pool.entries()) {
    const file = path.join(dir, `${img.key}.jpg`);
    if (!existsSync(file)) {
      const res = await fetch(img.src);
      if (!res.ok) throw new Error(`${img.src}: HTTP ${res.status}`);
      writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    }
    await run("npx", [
      "wrangler", "r2", "object", "put", `${BUCKET}/${img.key}`,
      "--file", file, "--content-type", "image/jpeg", remote ? "--remote" : "--local",
    ]);
    process.stdout.write(`\r${remote ? "remote" : "local"} R2: ${n + 1}/${pool.length}`);
  }
  console.log();

  // Same formulas as seed.ts; uploaded images (already /api/images/…) are left alone.
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  try {
    const images = await db.query(
      `UPDATE fundraiser_image SET url = '/api/images/seed-cover-' || lpad(((fundraiser_id * 7 + seq_no) % $1)::text, 2, '0')
       WHERE url NOT LIKE '/api/images/%'`,
      [COVERS],
    );
    const avatars = await db.query(
      `UPDATE users SET pfp_url = '/api/images/seed-avatar-' || lpad((id % $1)::text, 2, '0')
       WHERE pfp_url IS NOT NULL AND pfp_url NOT LIKE '/api/images/%'`,
      [AVATARS],
    );
    console.log(`repointed ${images.rowCount} fundraiser images and ${avatars.rowCount} avatars`);
  } finally {
    await db.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
