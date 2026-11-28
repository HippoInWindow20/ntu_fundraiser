# Implementation notes

This is working material for the final report's sections 系統設計 / 系統實作 (course brief §4.2.2–4.2.3).
Every SQL statement quoted here is the one the system actually runs (file references point to the source).

## 1. Architecture (client–server)

```
Browser (React SPA)  ──HTTPS / JSON──▶  Cloudflare Worker (Hono API)  ──Hyperdrive──▶  PostgreSQL (Neon)
  src/web/                                src/worker/                    │
                                           └──RPC──▶ Durable Object "EventSink" ──TCP──▶ MongoDB (Atlas)
```

- **Frontend** (`src/web`): React, Tailwind CSS and shadcn/ui, compiled to static files. Pages fetch
  JSON from `/api/*` (TanStack Query) and hold no data of their own. The fundraiser page polls every 5 s,
  so two browsers see each other's donations.
- **Backend** (`src/worker`): one Cloudflare Worker serves both the static files and the API. Authentication
  uses better-auth with email and password and a session cookie. Roles: `users.role` (user / admin) and
  `fundraiser_staff.role` (admin / staff per fundraiser). Only the better-auth endpoints the app needs
  are reachable: sign-in, sign-out, session, password reset, change password, and the admin plugin's
  ban and unban (which refuse platform admins). Sign-up, update-user, hard delete, role changes and
  impersonation are closed, because they would bypass the rules below.
- **Relational DB**: PostgreSQL. Each request gets a small `pg` pool through Hyperdrive, which pools
  connections to Neon. A transaction runs on one dedicated connection (`withTx` in `src/worker/db.ts`).
- **NoSQL DB**: MongoDB, for behavior data (section 6).
- **Payments**: PayUNi (統一金流) UPP. The Worker builds the encrypted order. PayUNi calls back
  `/api/payuni/notify` (server to server) and `/api/payuni/return` (browser redirect).

All users use the same frontend; what a user can do depends on their role. Locally, `npm run dev` runs the same Worker in workerd
with Docker Postgres and Mongo, and two browser windows act as two clients.

## 2. Data

| Table | Rows | Source |
|---|---:|---|
| donation | 693,675 | simulated (below) |
| topup | 84,298 | semester grants + simulated PayUNi top-ups |
| comment_fundraiser | 40,523 | supporters of each fundraiser, ~20% replies |
| users / account | 30,000 | realistic student IDs (real NTU department codes, degree, entry year), zh-TW names |
| comment_post | 27,810 | |
| transaction_event | 11,193 | notify (+ usually return) per PayUNi top-up |
| post | 3,496 | written by fundraiser staff |
| fundraiser_image / milestone / tier / fundraiser_staff | 3–4k each | |
| fundraiser | 1,500 | templates built on real NTU clubs and typical student projects |
| report | 1,126 | concentrated on ~5% "problematic" fundraisers |
| MongoDB view_events | 790,331 | derived from donations: every donor viewed first, most viewers don't donate |
| MongoDB search_events | 45,091 | keyword pool from real titles + 12% queries with no matching fundraiser |

`scripts/seed.ts` is a simulation, not independent random tables. It runs as follows:

1. Students enrol by degree and entry year: undergraduates 4 years, masters 2, PhD 5. The semesters are
   113-2 to 115-1, with real start dates.
2. Each enrolled student receives 1000 credits at the start of each semester (`topup.type = 'G'`).
   About 6% also top up through PayUNi, and 5% of those payments fail.
3. 22% of students never donate. The rest donate at times spread through the semester, to fundraisers
   that are active at that moment. Fundraisers are picked by a heavy-tailed popularity (Pareto) that
   is boosted while they are new. Amounts are 10–1000 credits, skewed small, and never exceed the
   student's balance.
4. Milestone goals are set relative to what each fundraiser actually raised, so some are reached and
   some are not.

The generated data passes these invariants:

- `account_balance` equals successful top-ups minus donations, for every user.
- `amount_raised` equals the sum of the fundraiser's donations.
- No donation falls outside its fundraiser's active window.
- `milestone.status` agrees with `amount_raised`.

## 3. Ten key functions and their SQL

### Operations by general users and fundraiser organizers

**F1. Donate** (`POST /api/fundraisers/:id/donations`, `src/worker/routes/fundraisers.ts`). One transaction:

```sql
BEGIN;
SELECT account_balance FROM users WHERE id = $user AND status = 'A' FOR UPDATE;          -- lock 1: the donor
SELECT fundraiser_id FROM fundraiser
 WHERE fundraiser_id = $f AND status = 'A' AND (ends_at IS NULL OR ends_at > now())
 FOR UPDATE;                                                                              -- lock 2: the fundraiser
-- (application checks balance >= amount, else ROLLBACK + 409)
UPDATE users SET account_balance = account_balance - $amt WHERE id = $user RETURNING account_balance;
INSERT INTO donation (user_id, fundraiser_id, amount, status) VALUES ($user, $f, $amt, 'S') RETURNING donation_id;
UPDATE fundraiser SET amount_raised = amount_raised + $amt WHERE fundraiser_id = $f RETURNING amount_raised;
UPDATE milestone SET status = 'R' WHERE fundraiser_id = $f AND status = 'F' AND goal_amt <= $new_total RETURNING name;
COMMIT;
```

After this runs, the credits move from the donor to the fundraiser and newly reached milestones flip to
`R`. The response lists them so the UI can celebrate.

**F2. Browse and search fundraisers** (`GET /api/fundraisers`). For example "popular", "active", or a keyword:

```sql
SELECT f.fundraiser_id, f.title, f.created_by, f.created_at, f.ends_at, f.amount_raised, f.status,
       (SELECT url FROM fundraiser_image i WHERE i.fundraiser_id = f.fundraiser_id ORDER BY seq_no LIMIT 1) AS cover_url,
       (SELECT MIN(goal_amt) FROM milestone m WHERE m.fundraiser_id = f.fundraiser_id AND m.status = 'F') AS next_goal,
       COUNT(*) OVER () AS total
FROM fundraiser f
LEFT JOIN (SELECT fundraiser_id, COUNT(*) AS recent_donations FROM donation
           WHERE status = 'S' AND created_at > now() - interval '30 days' GROUP BY fundraiser_id) r
       ON r.fundraiser_id = f.fundraiser_id
WHERE f.status <> 'D' AND f.status = 'A' AND (f.ends_at IS NULL OR f.ends_at > now())
  AND (f.title ILIKE '%' || $q || '%' OR f.created_by ILIKE '%' || $q || '%')
ORDER BY COALESCE(r.recent_donations, 0) DESC, f.fundraiser_id DESC
LIMIT 12 OFFSET $offset;
```

A search also writes a `search_events` document to MongoDB (F10).

**F3. Start a fundraiser** (`POST /api/fundraisers`). One transaction inserts the fundraiser, makes the creator its admin,
and inserts the multi-valued parts with `unnest(... ) WITH ORDINALITY`, which numbers them:

```sql
INSERT INTO fundraiser (title, description, created_by, ends_at) VALUES ($1, $2, $3, $4) RETURNING fundraiser_id;
INSERT INTO fundraiser_staff (user_id, fundraiser_id, role) VALUES ($user, $f, 'admin');
INSERT INTO fundraiser_image (fundraiser_id, seq_no, url)
  SELECT $f, n, url FROM unnest($urls::text[]) WITH ORDINALITY AS t(url, n);
INSERT INTO milestone (fundraiser_id, seq_no, name, description, goal_amt, status)
  SELECT $f, t.n, t.name, t.description, t.goal, CASE WHEN t.goal <= f.amount_raised THEN 'R' ELSE 'F' END
  FROM unnest($names::text[], $descs::text[], $goals::int[]) WITH ORDINALITY AS t(name, description, goal, n)
  JOIN fundraiser f ON f.fundraiser_id = $f;
INSERT INTO tier (...) SELECT ... FROM unnest(...) WITH ORDINALITY ...;
```

**F4. Top up credits through PayUNi** (`POST /api/wallet/topups`, then `/api/payuni/notify|return`, `src/worker/routes/wallet.ts`):

```sql
INSERT INTO topup (user_id, amount, status, type) VALUES ($user, $amt, 'P', 'P') RETURNING order_id;   -- order created
-- ... later, on each PayUNi callback (HashInfo verified, EncryptInfo decrypted), one transaction:
SELECT amount, user_id FROM topup WHERE order_id = $o AND type = 'P' FOR UPDATE;
INSERT INTO transaction_event (order_id, event_type, payuni_trade_no, amount, status) VALUES ($o, 'notify', $tradeNo, $amt, 'S');
-- paid = Status SUCCESS and TradeStatus 1 (a missing TradeStatus is not proof of payment)
UPDATE topup SET status = 'S' WHERE order_id = $o AND status IN ('P', 'F') RETURNING order_id;  -- only the transition into S matches
UPDATE users SET account_balance = account_balance + $amt WHERE id = $user;                       -- only if the row above was updated
-- a failure report never downgrades a paid order:
UPDATE topup SET status = CASE WHEN status = 'S' THEN 'S' ELSE 'F' END WHERE order_id = $o RETURNING status;
```

A confirmed payment wins over an earlier failure report, because callbacks can arrive out of order and
a customer may retry on the payment page.

**F5. Comment on a fundraiser** (`POST /api/fundraisers/:id/comments`). Only supporters and staff may comment:

```sql
SELECT role FROM fundraiser_staff WHERE user_id = $user AND fundraiser_id = $f;
SELECT 1 FROM donation WHERE user_id = $user AND fundraiser_id = $f AND status = 'S' LIMIT 1;
INSERT INTO comment_fundraiser (user_id, fundraiser_id, title, content, reply_to) VALUES ($1, $2, $3, $4, $5) RETURNING comment_id;
```

**F6. Supporter list with reached tiers** (organizer view, `GET /api/fundraisers/:id/supporters`):

```sql
WITH totals AS (
  SELECT user_id, SUM(amount)::int AS total, COUNT(*)::int AS times, MAX(created_at) AS last_at
  FROM donation WHERE fundraiser_id = $1 AND status = 'S' GROUP BY user_id
)
SELECT t.*, u.display_name, u.student_id, u.email,
       (SELECT name FROM tier WHERE fundraiser_id = $1 AND min_amount <= t.total ORDER BY min_amount DESC LIMIT 1) AS tier_name
FROM totals t JOIN users u ON u.id = t.user_id
ORDER BY t.total DESC;
```

**F7. Semester credit grant** (platform admin, `POST /api/admin/grants`). One statement that both inserts
and updates, inside a transaction guarded by an advisory lock:

```sql
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('semester_grant'));
SELECT max(created_at) AS last FROM topup WHERE type = 'G';      -- refuse a second grant within 30 days
WITH g AS (
  INSERT INTO topup (user_id, amount, status, type)
  SELECT id, $amt, 'S', 'G' FROM users WHERE status = 'A' AND role = 'user' AND email_verified AND NOT banned
  RETURNING user_id
)
UPDATE users u SET account_balance = u.account_balance + $amt FROM g WHERE u.id = g.user_id;
COMMIT;
```

**F8. Handle a report** (platform admin, `POST /api/admin/reports/:id/resolve` with action `remove`):

```sql
BEGIN;
UPDATE report SET status = 'R' WHERE report_id = $1 RETURNING fundraiser_id;
UPDATE fundraiser SET status = 'D' WHERE fundraiser_id = $f;                    -- hidden from everyone but admins
UPDATE report SET status = 'R' WHERE fundraiser_id = $f AND status = 'A';      -- close the other reports too
COMMIT;
```

### Analyses for the business operator / data analyst (`sql/analytics/*.sql`)

**A1. Top fundraisers in a period** (`top_fundraisers.sql`) uses the window functions `RANK()` and `SUM() OVER ()`
for each fundraiser's share.

**A2. Credit utilization by entry-year cohort** (`credit_utilization.sql`). It derives the cohort from the student ID
(`'1' || substring(student_id FROM 2 FOR 2)`), joins the aggregated grants, top-ups and donations per
user, and shows which cohorts leave their semester credits unspent.

```sql
WITH u AS (SELECT id, '1' || substring(student_id FROM 2 FOR 2) AS cohort, account_balance FROM users WHERE status = 'A' AND role = 'user'),
     t AS (SELECT user_id, SUM(amount) FILTER (WHERE type = 'G') AS granted, SUM(amount) FILTER (WHERE type = 'P') AS purchased
           FROM topup WHERE status = 'S' GROUP BY user_id),
     d AS (SELECT user_id, SUM(amount) AS donated FROM donation WHERE status = 'S' GROUP BY user_id)
SELECT u.cohort, COUNT(*) AS students, COUNT(d.user_id) AS donors, SUM(t.granted) AS granted, SUM(t.purchased) AS purchased,
       SUM(d.donated) AS donated, SUM(u.account_balance) AS unspent,
       ROUND(100.0 * SUM(d.donated) / NULLIF(SUM(t.granted) + SUM(t.purchased), 0), 1) AS utilization_pct
FROM u LEFT JOIN t ON t.user_id = u.id LEFT JOIN d ON d.user_id = u.id
GROUP BY u.cohort ORDER BY u.cohort;
```

**A3. Supporter loyalty** (`supporter_loyalty.sql`): the distribution of how many different fundraisers each
supporter backs, and how many donate repeatedly to the same one.

**A4. Tier reach** (`tier_reach.sql`): for the 10 fundraisers that raised the most, how many supporters reached
each tier. Donations are aggregated per (fundraiser, user), and each total is matched to the highest
tier whose threshold it meets.

**A5. Report hotspots** (`report_hotspots.sql`): fundraisers with pending reports, ranked by report count and by
how much money they still collected in the last 7 days. This is a moderation priority list.

**A6. View → donation funnel (MongoDB + PostgreSQL)**. The `EventSink` Durable Object aggregates
`view_events`. The Worker then joins the result with Postgres donor counts for the same fundraisers
and window (`funnel_donations.sql`):

```js
db.view_events.aggregate([
  { $match: { ts: { $gte: since } } },
  { $group: { _id: "$fundraiser_id", views: { $sum: 1 }, sessions: { $addToSet: "$session_id" },
              from_search: { $sum: { $cond: [{ $eq: ["$src", "search"] }, 1, 0] } } } },
  { $project: { _id: 0, fundraiser_id: "$_id", views: 1, from_search: 1, unique_viewers: { $size: "$sessions" } } },
  { $sort: { views: -1 } }, { $limit: 30 }
])
```

```sql
SELECT f.fundraiser_id, f.title, COUNT(DISTINCT d.user_id) AS donors, COALESCE(SUM(d.amount), 0) AS amount
FROM fundraiser f
LEFT JOIN donation d ON d.fundraiser_id = f.fundraiser_id AND d.status = 'S' AND d.created_at > now() - make_interval(days => $days)
WHERE f.fundraiser_id = ANY($ids::int[])
GROUP BY f.fundraiser_id, f.title;
```

Conversion = donors / unique viewers.

**A7. Searches that find nothing (MongoDB)**. This groups `search_events` by lower-cased query, counts
searches with no results, and uses `$lookup` into `view_events` to count click-throughs
(`src = "search"` with the same query). It shows what students look for that the platform doesn't
offer yet.

## 4. Indexes and query tuning

The full numbers are in `docs/benchmark.md`, regenerated by `npm run db:benchmark`. Highlights from the 694k-donation dataset:

| Query | Without `002` indexes | With | Change |
|---|---:|---:|---:|
| Recent donations of a fundraiser (`donation(fundraiser_id, created_at)`) | 9.4 ms | 0.03 ms | 304× |
| A user's total for one fundraiser (`donation(user_id, created_at)`) | 8.7 ms | 0.18 ms | 48× |
| Report hotspots (`report(fundraiser_id)`, donation index for the 7-day sum) | 542 ms | 0.8 ms | 679× |
| "Popular" browse, correlated subquery | 4346 ms | 11.7 ms | 371× |
| "Popular" browse, pre-aggregated join | 30.2 ms | 5.9 ms | 5.1× |

Findings:

- **The way the SQL is written mattered as much as the index.** The first version of the "popular" sort ran a
  correlated `COUNT(*)` subquery for each fundraiser. Rewriting it to aggregate recent donations once and
  `LEFT JOIN` the result is 140× faster without indexes and still 2× faster with them. The API now uses the
  join (`POPULAR_JOIN` in `routes/fundraisers.ts`).
- **The 90-day analytics (A1, the time series) barely benefit from indexes.** They read about 25% of `donation`, and
  the cost is the sort behind `COUNT(DISTINCT user_id)`, which spills to disk (`Sort Method: external
  merge`). A covering index `donation(created_at) INCLUDE (...)` was tested and not chosen by the planner. The
  remedies are more `work_mem` for that query, or a pre-aggregated daily summary table refreshed by the
  daily cron.
- **Title search uses a `pg_trgm` GIN index** so that `ILIKE '%…%'` can use an index. At 1,500 fundraisers the
  table is small enough that a sequential scan is just as fast. The index is there for growth.

## 5. Transactions and concurrency control

| Situation | Risk | Handling |
|---|---|---|
| Two donations by the same user at once (two tabs, double click) | both read the same balance → balance goes negative | `SELECT … FOR UPDATE` on the user row serializes them; the second sees the reduced balance |
| Many users donate to one fundraiser at once | lost update on `amount_raised`, milestone flipped twice | the fundraiser row is locked too; `amount_raised = amount_raised + $amt` is atomic |
| Deadlock between the two locks | A locks user then fundraiser, B the reverse | every code path locks **user first, then fundraiser**; `withTx` also retries on `40P01` / `40001` |
| PayUNi sends notify and return, possibly twice, possibly out of order | credits added twice, or a payment lost after a failure report | the order row is locked; only the `UPDATE topup … SET status = 'S' WHERE status IN ('P','F')` that actually changes the row credits the balance (idempotent), and a failure never downgrades `S` |
| Two admins press "grant semester credits" | double grant | `pg_advisory_xact_lock` + a 30-day check inside the transaction |
| Grant runs while an account is being deleted | credits granted to a deleted account | the grant selects eligible users `FOR UPDATE`, so it waits for the deletion and re-checks `status = 'A'` on the committed row |
| Two staff edit the same post | the later save silently overwrites | optimistic concurrency: `UPDATE post … WHERE last_modified_at = $seen`; 0 rows → HTTP 409, the editor loads the latest version and keeps the draft, so overwriting is a conscious second save |
| Two admins resolve the same report | a stale "remove" takes down a fundraiser another admin already cleared | `UPDATE report … WHERE status = 'A'`; the second resolution gets 409 |
| A top-up is created while the account is being deleted | an order (and a real payment) for a deleted account | order creation locks the user row and re-checks `status = 'A'` first, the same lock as deletion |
| Last staff admin removed or demoted, or two admins removing each other at once | fundraiser without a manager | staff changes lock the fundraiser row (`SELECT … FOR UPDATE`) first, then check "at least one admin remains" in the same transaction |
| Account deleted or banned while a session is open | requests keep working until the session expires | no session cookie cache: every request re-reads the session row, which deletion and banning remove |
| Account deleted while a PayUNi payment is in flight | money captured for an account nobody can use | the deletion and the callback both lock the user row first, then the order; deletion is refused while an order from the last hour is pending or failed (a failed order can still be retried and paid); a payment that still arrives for a deleted account is not credited and is flagged for refund, while replays of an already credited order stay successful |
| Staff permission revoked while a change is queued behind the fundraiser lock | removed admin acts anyway | every staff write (staff changes, fundraiser edits, posts) takes the fundraiser lock first and checks the actor's role under it |
| Two admins of one fundraiser delete their accounts at once | both see the other as the remaining admin | deletion locks the user row, then every fundraiser the user staffs, before the "another active admin exists" check |
| A user is added as staff, or creates a fundraiser, while deleting their account | a deleted account becomes a fundraiser manager | creating a fundraiser and adding staff lock the (target) user row and re-check `status = 'A'`, always user before fundraiser, the same order as deletion, so these never deadlock |
| The last platform admins delete their accounts | nobody can reach the admin panel | an advisory lock serializes admin self-deletion, and the last active admin is refused |

`npm run race` exercises the first three rows. Two users each send 30 donations at once with balances that
cover 20. The result was exactly 40 successes and 20 rejections, both balances at 0, and `amount_raised` up by
exactly 40 × 50. `npm run payuni:sim` covers the callback row, including a replayed notify and a tampered hash.

## 6. NoSQL (MongoDB)

**What goes there.** Page views (`view_events`) and searches (`search_events`). This data is high volume, append-only,
loosely structured (filters, referrer and user agent vary), never updated, never part of a transaction,
and only read in aggregate. Putting it in Postgres would bloat the transactional tables and their backups.
A document store keeps the write path cheap and the aggregation pipeline expresses the analyses directly.

**Documents.**

```js
// view_events — index { fundraiser_id: 1, ts: -1 }, { ts: -1 }
{ fundraiser_id: 85, user_id: 1234 | null, session_id: "…", src: "search" | "home" | "direct" | null,
  q: "吉他" | null, ua: "Mozilla/5.0 …", ts: ISODate(…) }
// search_events — index { ts: -1 }
{ q: "吉他", filters: { status: "active", sort: "popular" }, result_count: 7, user_id: 1234 | null, session_id: "…", ts: ISODate(…) }
// daily_stats — unique index { day: 1 }; written by the daily cron with $merge
{ day: "2026-11-27", views: 6512, unique_viewers: 6100, fundraisers_viewed: 310, searches: 380, zero_result_searches: 41 }
```

**Write path.** The Worker records events with `ctx.waitUntil()`, after the response has been sent. Events go to the `EventSink`
Durable Object, which keeps one MongoClient open and batches inserts: it flushes after 50 events or 2 s,
whichever comes first. A Worker request is short-lived, and opening a Mongo connection per request would
cost more than the request itself.

Pending events are stored in the Durable Object's own SQLite storage and deleted only after MongoDB has
accepted them. An eviction between logging and the flush alarm therefore loses nothing. Each event
gets a UUID `_id` when it is logged, and a retried batch skips duplicate-key errors, so a partly
written batch is never double counted.

**Analyses.** The funnel (A6), searches with no results (A7), and `daily_stats` for daily traffic.
The daily cron recomputes the last 7 days. The rollup is idempotent (`$merge`), so a day missed
while MongoDB was down, or events flushed after midnight, get filled in later.
