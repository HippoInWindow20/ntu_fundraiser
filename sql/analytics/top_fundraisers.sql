-- Fundraisers ranked by credits received in a date range, with share of the total.
-- $1 from, $2 to
WITH w AS (
    SELECT fundraiser_id, SUM(amount) AS amount, COUNT(DISTINCT user_id) AS donors, COUNT(*) AS donations
    FROM donation
    WHERE status = 'S' AND created_at >= $1 AND created_at < $2
    GROUP BY fundraiser_id
)
SELECT RANK() OVER (ORDER BY w.amount DESC)::int               AS rank,
       f.fundraiser_id, f.title, f.created_by,
       w.amount::int, w.donors::int, w.donations::int,
       ROUND(100.0 * w.amount / SUM(w.amount) OVER (), 2)::float AS share_pct
FROM w JOIN fundraiser f USING (fundraiser_id)
ORDER BY rank
LIMIT 20;
