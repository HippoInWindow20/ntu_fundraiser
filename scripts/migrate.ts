// Applies sql/NNN_*.sql in order, recording each in schema_migrations.
// Usage: npm run db:migrate              (local docker Postgres)
//        DATABASE_URL=... npm run db:migrate
//        npm run db:migrate -- --only 001,003  (apply only migrations whose name starts with one of these)
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { DATABASE_URL } from "./env.ts";

const sqlDir = path.resolve(import.meta.dirname, "../sql");
const onlyIdx = process.argv.indexOf("--only");
const only = onlyIdx > 0 ? process.argv[onlyIdx + 1]?.split(",") : undefined;

const client = new pg.Client({ connectionString: DATABASE_URL });
await client.connect();
try {
  await client.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())",
  );
  const applied = new Set(
    (await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name),
  );
  const files = (await readdir(sqlDir)).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
  for (const file of files) {
    if (applied.has(file) || (only && !only.some((prefix) => file.startsWith(prefix)))) continue;
    const sql = await readFile(path.join(sqlDir, file), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`applied ${file}`);
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  }
  console.log("migrations up to date");
} finally {
  await client.end();
}
