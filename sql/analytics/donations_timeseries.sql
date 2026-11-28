-- Donation volume per day/week in a date range (Asia/Taipei calendar).
-- $1 from (timestamptz), $2 to (timestamptz), $3 bucket: 'day' | 'week'
SELECT date_trunc($3, created_at AT TIME ZONE 'Asia/Taipei')::date::text AS bucket,
       COUNT(*)::int                AS donations,
       SUM(amount)::int             AS amount,
       COUNT(DISTINCT user_id)::int AS donors
FROM donation
WHERE status = 'S' AND created_at >= $1 AND created_at < $2
GROUP BY 1
ORDER BY 1;
