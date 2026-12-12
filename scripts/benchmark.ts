// Measures the heaviest queries with and without the secondary indexes of sql/002 and 006,
// different formulations of the same result (correlated subquery, pre-aggregated join, the
// donation_daily rollup), and a B-tree against the BRIN index on donation(created_at), using
// EXPLAIN ANALYZE execution times and relation sizes. Writes docs/benchmark.md for the report.
//
// Usage: npm run db:benchmark   (on a freshly seeded database; leaves the indexes in place)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { DATABASE_URL } from "./env.ts";

const RUNS = 7;
const root = path.resolve(import.meta.dirname, "..");
const sql = (f: string) => readFileSync(path.join(root, "sql", f), "utf8");
// 006 replaces 002's B-tree on donation(created_at) with a BRIN index.
const INDEX_MIGRATIONS = ["002_indexes.sql", "006_donation_created_brin.sql"];
const indexSql = INDEX_MIGRATIONS.map(sql).join("\n");
const indexNames = [...indexSql.matchAll(/CREATE INDEX IF NOT EXISTS (\w+)/g)].map((m) => m[1]!);

const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();

// Pick realistic parameters from the data: the busiest fundraiser and an active donor.
const { rows: [busy] } = await db.query("SELECT fundraiser_id FROM fundraiser ORDER BY amount_raised DESC LIMIT 1");
const { rows: [donor] } = await db.query("SELECT user_id FROM donation GROUP BY user_id ORDER BY COUNT(*) DESC LIMIT 1");
const to = new Date();
const days = (n: number) => new Date(to.getTime() - n * 86_400_000);

// The first versions of the time series and the "popular" sort, which read every donation in range.
const TIMESERIES_RAW = `SELECT date_trunc($3, created_at AT TIME ZONE 'Asia/Taipei')::date::text AS bucket,
         COUNT(*)::int AS donations, SUM(amount)::int AS amount, COUNT(DISTINCT user_id)::int AS donors
  FROM donation WHERE status = 'S' AND created_at >= $1 AND created_at < $2 GROUP BY 1 ORDER BY 1`;
// The first version of supporter loyalty (COUNT(DISTINCT) per user).
const LOYALTY_DISTINCT = `WITH per_user AS (
    SELECT user_id, COUNT(DISTINCT fundraiser_id) AS fundraisers, COUNT(*) AS donations
    FROM donation WHERE status = 'S' GROUP BY user_id
  )
  SELECT CASE WHEN fundraisers >= 10 THEN '10+' ELSE fundraisers::text END AS fundraisers_supported,
         COUNT(*)::int AS users, ROUND(AVG(donations), 1)::float AS avg_donations,
         COUNT(*) FILTER (WHERE donations > fundraisers)::int AS repeat_donors
  FROM per_user GROUP BY 1 ORDER BY MIN(fundraisers)`;
// The "popular" sort reading complete days from the rollup (evaluated; the API keeps v2).
const POPULAR_ROLLUP = `SELECT f.fundraiser_id, f.title FROM fundraiser f LEFT JOIN (
    SELECT fundraiser_id, SUM(n) AS recent_donations FROM (
      SELECT fundraiser_id, donations AS n FROM donation_daily
      WHERE day >= (now() AT TIME ZONE 'Asia/Taipei')::date - 29
      UNION ALL
      SELECT fundraiser_id, 1 FROM donation
      WHERE status = 'S'
        AND created_at >= ((now() AT TIME ZONE 'Asia/Taipei')::date - 29)::timestamp AT TIME ZONE 'Asia/Taipei'
        AND created_at >= (SELECT COALESCE(MAX(day) + 1, DATE '2000-01-01')::timestamp AT TIME ZONE 'Asia/Taipei' FROM donation_daily)
    ) recent GROUP BY fundraiser_id
  ) r ON r.fundraiser_id = f.fundraiser_id
  WHERE f.status = 'A' AND f.ends_at > now()
  ORDER BY COALESCE(r.recent_donations, 0) DESC, f.fundraiser_id DESC
  LIMIT 12`;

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
    name: "Donations in the last 24 hours",
    sql: "SELECT COUNT(*), SUM(amount) FROM donation WHERE status = 'S' AND created_at > now() - interval '1 day'",
    params: [],
  },
  {
    name: "Browse by popularity — correlated subquery (v1)",
    sql: `SELECT f.fundraiser_id, f.title FROM fundraiser f
          WHERE f.status = 'A' AND f.ends_at > now()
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
          WHERE f.status = 'A' AND f.ends_at > now()
          ORDER BY COALESCE(r.n, 0) DESC, f.fundraiser_id DESC
          LIMIT 12`,
    params: [],
  },
  { name: "Browse by popularity — donation_daily rollup (v3)", sql: POPULAR_ROLLUP, params: [] },
  { name: "Analytics: donations per day, 90 days — raw (v1)", sql: TIMESERIES_RAW, params: [days(90), to, "day"] },
  { name: "Analytics: donations per day, 90 days — rollup (v2)", sql: sql("analytics/donations_timeseries.sql"), params: [days(90), to, "day"] },
  { name: "Analytics: donations per week, 180 days — raw (v1)", sql: TIMESERIES_RAW, params: [days(180), to, "week"] },
  { name: "Analytics: donations per week, 180 days — rollup (v2)", sql: sql("analytics/donations_timeseries.sql"), params: [days(180), to, "week"] },
  { name: "Analytics: top fundraisers (90 days)", sql: sql("analytics/top_fundraisers.sql"), params: [days(90), to] },
  { name: "Analytics: tier reach (top 10)", sql: sql("analytics/tier_reach.sql"), params: [null] },
  { name: "Analytics: report hotspots", sql: sql("analytics/report_hotspots.sql"), params: [] },
  { name: "Analytics: credit utilization by cohort", sql: sql("analytics/credit_utilization.sql"), params: [] },
  { name: "Analytics: supporter loyalty — COUNT(DISTINCT) (v1)", sql: LOYALTY_DISTINCT, params: [] },
  { name: "Analytics: supporter loyalty — two-step GROUP BY (v2)", sql: sql("analytics/supporter_loyalty.sql"), params: [] },
];
// Queries that range-scan donation by created_at, timed again with a B-tree instead of BRIN.
const TIME_RANGE = [
  "Donations in the last 24 hours",
  "Browse by popularity — pre-aggregated join (v2)",
  "Analytics: donations per day, 90 days — raw (v1)",
  "Analytics: top fundraisers (90 days)",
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

const relSize = async (name: string) =>
  Number((await db.query("SELECT pg_relation_size($1::regclass) AS b", [name])).rows[0].b) as number;

console.log("without secondary indexes…");
for (const name of indexNames) await db.query(`DROP INDEX IF EXISTS ${name}`);
await db.query("ANALYZE");
const before: { ms: number; plan: string }[] = [];
for (const q of QUERIES) before.push(await measure(q));

console.log("with secondary indexes…");
await db.query(indexSql);
await db.query("INSERT INTO schema_migrations (name) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING", [INDEX_MIGRATIONS]);
await db.query("ANALYZE");
const after: { ms: number; plan: string }[] = [];
for (const q of QUERIES) after.push(await measure(q));
const brinBytes = await relSize("donation_created_brin");

console.log("B-tree instead of BRIN on donation(created_at)…");
await db.query("DROP INDEX donation_created_brin");
await db.query("CREATE INDEX donation_created_btree ON donation (created_at)");
await db.query("ANALYZE donation");
const btreeBytes = await relSize("donation_created_btree");
const btree = new Map<string, { ms: number; plan: string }>();
for (const q of QUERIES.filter((q) => TIME_RANGE.includes(q.name))) btree.set(q.name, await measure(q));
await db.query("DROP INDEX donation_created_btree");
await db.query(indexSql);
await db.query("ANALYZE donation");

const { rows: [counts] } = await db.query(
  `SELECT (SELECT COUNT(*) FROM donation) AS donations, (SELECT COUNT(*) FROM users) AS users,
          (SELECT COUNT(*) FROM fundraiser) AS fundraisers, (SELECT COUNT(*) FROM donation_daily) AS rollup_rows`,
);
const { rows: storage } = await db.query<{ name: string; kind: string; bytes: string }>(
  `SELECT c.relname AS name, CASE c.relkind WHEN 'r' THEN 'table' ELSE am.amname || ' index' END AS kind,
          pg_relation_size(c.oid) AS bytes
   FROM pg_class c LEFT JOIN pg_am am ON am.oid = c.relam
   WHERE c.relname IN ('donation', 'donation_daily')
      OR c.oid IN (SELECT indexrelid FROM pg_index WHERE indrelid IN ('donation'::regclass, 'donation_daily'::regclass))
   ORDER BY pg_relation_size(c.oid) DESC`,
);
const { rows: [dbSize] } = await db.query("SELECT pg_database_size(current_database()) AS b");
await db.end();

const fmt = (ms: number) => (ms < 10 ? ms.toFixed(2) : ms.toFixed(1));
const mb = (b: number | string) => {
  const n = Number(b);
  return n < 1e6 ? `${(n / 1024).toFixed(0)} kB` : `${(n / 1048576).toFixed(1)} MB`;
};
const num = (n: number | string) => Number(n).toLocaleString("en-US");
const byName = (name: string) => QUERIES.findIndex((q) => q.name === name);
const lines = [
  "# Query benchmark",
  "",
  `Median of ${RUNS} \`EXPLAIN ANALYZE\` runs on the seeded dataset (${num(counts.donations)} donations, ${num(counts.users)} users,`,
  `${num(counts.fundraisers)} fundraisers; database ${mb(dbSize.b)}), local PostgreSQL 17.`,
  `Generated by \`npm run db:benchmark\` on ${new Date().toISOString().slice(0, 10)}.`,
  "",
  "## Secondary indexes (`sql/002_indexes.sql` + `006_donation_created_brin.sql`)",
  "",
  "| Query | Without indexes (ms) | With indexes (ms) | Speed-up |",
  "|---|---:|---:|---:|",
  ...QUERIES.map((q, i) => `| ${q.name} | ${fmt(before[i]!.ms)} | ${fmt(after[i]!.ms)} | ${(before[i]!.ms / after[i]!.ms).toFixed(1)}× |`),
  "",
  "## B-tree vs BRIN on `donation(created_at)`",
  "",
  `| | B-tree | BRIN |`,
  `|---|---:|---:|`,
  `| Index size | ${mb(btreeBytes)} | ${mb(brinBytes)} |`,
  ...TIME_RANGE.map((name) => `| ${name} (ms) | ${fmt(btree.get(name)!.ms)} | ${fmt(after[byName(name)]!.ms)} |`),
  "",
  "## Storage",
  "",
  `\`donation_daily\` holds ${num(counts.rollup_rows)} rows (one per day and fundraiser) for ${num(counts.donations)} donations.`,
  "",
  "| Relation | Kind | Size |",
  "|---|---|---:|",
  ...storage.map((r) => `| ${r.name} | ${r.kind} | ${mb(r.bytes)} |`),
  "",
  "## Plans with indexes",
  "",
  ...QUERIES.map((q, i) => `- **${q.name}**: ${after[i]!.plan}`),
  ...TIME_RANGE.map((name) => `- **${name}** (B-tree): ${btree.get(name)!.plan}`),
  "",
];
mkdirSync(path.join(root, "docs"), { recursive: true });
writeFileSync(path.join(root, "docs/benchmark.md"), lines.join("\n"));
console.log(lines.slice(6).join("\n"));
console.log("\nwritten to docs/benchmark.md");
