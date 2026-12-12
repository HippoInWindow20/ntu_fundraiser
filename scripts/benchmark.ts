// Measures the heaviest queries with and without the secondary indexes in sql/002_indexes.sql
// (and two formulations of the "popular" sort), using EXPLAIN ANALYZE execution times.
// Writes the results to docs/benchmark.md for the report.
//
// Usage: npm run db:benchmark   (on a seeded database; leaves the indexes in place)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { DATABASE_URL } from "./env.ts";

const RUNS = 7;
const root = path.resolve(import.meta.dirname, "..");
const sql = (f: string) => readFileSync(path.join(root, "sql", f), "utf8");
const indexSql = sql("002_indexes.sql");
const indexNames = [...indexSql.matchAll(/CREATE INDEX IF NOT EXISTS (\w+)/g)].map((m) => m[1]!);

const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();

// Pick realistic parameters from the data: the busiest fundraiser and an active donor.
const { rows: [busy] } = await db.query("SELECT fundraiser_id FROM fundraiser ORDER BY amount_raised DESC LIMIT 1");
const { rows: [donor] } = await db.query("SELECT user_id FROM donation GROUP BY user_id ORDER BY COUNT(*) DESC LIMIT 1");
const to = new Date();
const from = new Date(to.getTime() - 90 * 86_400_000);

const QUERIES: { name: string; sql: string; params: unknown[] }[] = [
  {
    name: "Recent donations feed of a fundraiser",
    sql: `SELECT d.donation_id, d.amount, d.created_at, u.display_name FROM donation d JOIN users u ON u.id = d.user_id
          WHERE d.fundraiser_id = $1 AND d.status = 'S' ORDER BY d.created_at DESC LIMIT 20`,
    params: [busy.fundraiser_id],
  },
  {
    name: "A user's total for one fundraiser (tier check)",
    sql: "SELECT COALESCE(SUM(amount), 0) FROM donation WHERE user_id = $1 AND fundraiser_id = $2 AND status = 'S'",
    params: [donor.user_id, busy.fundraiser_id],
  },
  {
    name: "Wallet ledger of a user",
    sql: `SELECT * FROM (
            SELECT order_id AS id, amount, created_at FROM topup WHERE user_id = $1 AND status = 'S'
            UNION ALL SELECT donation_id, -amount, created_at FROM donation WHERE user_id = $1 AND status = 'S'
          ) x ORDER BY created_at DESC LIMIT 200`,
    params: [donor.user_id],
  },
  {
    name: "Title search ILIKE '%吉他%'",
    sql: "SELECT fundraiser_id, title FROM fundraiser WHERE status <> 'D' AND (title ILIKE $1 OR created_by ILIKE $1) LIMIT 12",
    params: ["%吉他%"],
  },
  {
    name: "Browse by popularity — correlated subquery (v1)",
    sql: `SELECT f.fundraiser_id, f.title FROM fundraiser f
          WHERE f.status = 'A' AND (f.ends_at IS NULL OR f.ends_at > now())
          ORDER BY (SELECT COUNT(*) FROM donation d WHERE d.fundraiser_id = f.fundraiser_id AND d.status = 'S'
                    AND d.created_at > now() - interval '30 days') DESC, f.fundraiser_id DESC
          LIMIT 12`,
    params: [],
  },
  {
    name: "Browse by popularity — pre-aggregated join (v2)",
    sql: `WITH recent AS (
            SELECT fundraiser_id, COUNT(*) AS n FROM donation
            WHERE status = 'S' AND created_at > now() - interval '30 days' GROUP BY fundraiser_id
          )
          SELECT f.fundraiser_id, f.title FROM fundraiser f LEFT JOIN recent r USING (fundraiser_id)
          WHERE f.status = 'A' AND (f.ends_at IS NULL OR f.ends_at > now())
          ORDER BY COALESCE(r.n, 0) DESC, f.fundraiser_id DESC
          LIMIT 12`,
    params: [],
  },
  { name: "Analytics: donations per day (90 days)", sql: sql("analytics/donations_timeseries.sql"), params: [from, to, "day"] },
  { name: "Analytics: top fundraisers (90 days)", sql: sql("analytics/top_fundraisers.sql"), params: [from, to] },
  { name: "Analytics: tier reach (top 10)", sql: sql("analytics/tier_reach.sql"), params: [null] },
  { name: "Analytics: report hotspots", sql: sql("analytics/report_hotspots.sql"), params: [] },
  { name: "Analytics: credit utilization by cohort", sql: sql("analytics/credit_utilization.sql"), params: [] },
];

async function measure(q: (typeof QUERIES)[number]) {
  const times: number[] = [];
  let plan = "";
  for (let i = 0; i < RUNS; i++) {
    const { rows } = await db.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${q.sql}`, q.params);
    const result = rows[0]["QUERY PLAN"][0];
    times.push(result["Execution Time"]);
    plan = summarize(result.Plan);
  }
  times.sort((a, b) => a - b);
  return { ms: times[Math.floor(RUNS / 2)]!, plan };
}

/** The plan's node types, outermost first, e.g. "Limit > Index Scan using donation_fundraiser_created_idx". */
function summarize(node: Record<string, unknown>, depth = 0): string {
  const self = `${node["Node Type"]}${node["Index Name"] ? ` (${node["Index Name"]})` : ""}`;
  const kids = (node.Plans as Record<string, unknown>[] | undefined) ?? [];
  const scans = kids.map((k) => summarize(k, depth + 1)).filter(Boolean);
  return depth > 3 ? "" : [self, ...scans].join(" > ");
}

console.log("without secondary indexes…");
for (const name of indexNames) await db.query(`DROP INDEX IF EXISTS ${name}`);
await db.query("ANALYZE");
const before: { ms: number; plan: string }[] = [];
for (const q of QUERIES) before.push(await measure(q));

console.log("with secondary indexes…");
await db.query(indexSql);
await db.query("INSERT INTO schema_migrations (name) VALUES ('002_indexes.sql') ON CONFLICT DO NOTHING");
await db.query("ANALYZE");
const after: { ms: number; plan: string }[] = [];
for (const q of QUERIES) after.push(await measure(q));

const { rows: [counts] } = await db.query(
  "SELECT (SELECT COUNT(*) FROM donation) AS donations, (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM fundraiser) AS fundraisers",
);
await db.end();

const fmt = (ms: number) => (ms < 10 ? ms.toFixed(2) : ms.toFixed(1));
const lines = [
  "# Query benchmark",
  "",
  `Median of ${RUNS} \`EXPLAIN ANALYZE\` runs on the seeded dataset (${counts.donations} donations, ${counts.users} users, ${counts.fundraisers} fundraisers), local PostgreSQL 17.`,
  `Generated by \`npm run db:benchmark\` on ${new Date().toISOString().slice(0, 10)}.`,
  "",
  "| Query | Without indexes (ms) | With indexes (ms) | Speed-up |",
  "|---|---:|---:|---:|",
  ...QUERIES.map((q, i) => `| ${q.name} | ${fmt(before[i]!.ms)} | ${fmt(after[i]!.ms)} | ${(before[i]!.ms / after[i]!.ms).toFixed(1)}× |`),
  "",
  "## Plans with indexes",
  "",
  ...QUERIES.map((q, i) => `- **${q.name}**: ${after[i]!.plan}`),
  "",
];
mkdirSync(path.join(root, "docs"), { recursive: true });
writeFileSync(path.join(root, "docs/benchmark.md"), lines.join("\n"));
console.log(lines.slice(5, 7 + QUERIES.length).join("\n"));
console.log("\nwritten to docs/benchmark.md");
