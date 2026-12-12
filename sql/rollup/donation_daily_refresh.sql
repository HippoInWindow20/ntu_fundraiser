-- Rolls donations up into donation_daily for every complete day (Asia/Taipei) from the day after
-- the last rolled-up one, or 7 days back if that is earlier, up to yesterday. Donations are never
-- updated or deleted, so recomputing a day and upserting it is idempotent. An empty table is
-- filled from the beginning. Bounds are scalar subqueries, so they become InitPlan parameters
-- and the scan can use the created_at index.
INSERT INTO donation_daily (day, fundraiser_id, donations, amount)
SELECT (created_at AT TIME ZONE 'Asia/Taipei')::date, fundraiser_id, COUNT(*), SUM(amount)
FROM donation
WHERE status = 'S'
  AND created_at >= (SELECT LEAST(COALESCE(MAX(day) + 1, DATE '2000-01-01'), (now() AT TIME ZONE 'Asia/Taipei')::date - 7)
                            ::timestamp AT TIME ZONE 'Asia/Taipei'
                     FROM donation_daily)
  AND created_at < ((now() AT TIME ZONE 'Asia/Taipei')::date)::timestamp AT TIME ZONE 'Asia/Taipei'
GROUP BY 1, 2
ON CONFLICT (day, fundraiser_id) DO UPDATE SET donations = EXCLUDED.donations, amount = EXCLUDED.amount;
