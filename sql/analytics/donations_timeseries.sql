-- Donation volume per day/week in a date range (Asia/Taipei calendar).
-- $1 from (timestamptz), $2 to (timestamptz), $3 bucket: 'day' | 'week'
-- Complete days come from the donation_daily rollup (one row per day and fundraiser instead of one
-- per donation); only donations after its last day are read from the raw table. The distinct donor
-- count was dropped: it cannot be summed from daily rows, and the dashboard never showed it.
WITH cutoff AS (
    SELECT COALESCE(MAX(day) + 1, DATE '2000-01-01')::timestamp AT TIME ZONE 'Asia/Taipei' AS ts FROM donation_daily
),
days AS (
    SELECT day, donations, amount
    FROM donation_daily
    WHERE day >= ($1::timestamptz AT TIME ZONE 'Asia/Taipei')::date
      AND day <  ($2::timestamptz AT TIME ZONE 'Asia/Taipei')::date
    UNION ALL
    SELECT (created_at AT TIME ZONE 'Asia/Taipei')::date, 1, amount
    FROM donation
    WHERE status = 'S' AND created_at >= $1 AND created_at < $2
      AND created_at >= (SELECT ts FROM cutoff)
)
SELECT date_trunc($3, day)::date::text AS bucket,
       SUM(donations)::int             AS donations,
       SUM(amount)::int                AS amount
FROM days
GROUP BY 1
ORDER BY 1;
