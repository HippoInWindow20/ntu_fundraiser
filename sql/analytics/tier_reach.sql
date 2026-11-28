-- Supporters reaching each tier, for one fundraiser ($1) or the 10 that raised the most ($1 NULL).
WITH target AS (
    SELECT fundraiser_id FROM fundraiser
    WHERE ($1::int IS NULL AND status <> 'D') OR fundraiser_id = $1::int
    ORDER BY amount_raised DESC
    LIMIT 10
),
totals AS (
    SELECT d.fundraiser_id, d.user_id, SUM(d.amount) AS total
    FROM donation d JOIN target USING (fundraiser_id)
    WHERE d.status = 'S'
    GROUP BY d.fundraiser_id, d.user_id
),
reached AS (
    SELECT t.fundraiser_id, t.user_id,
           (SELECT seq_no FROM tier
            WHERE tier.fundraiser_id = t.fundraiser_id AND tier.min_amount <= t.total
            ORDER BY min_amount DESC LIMIT 1) AS tier_seq
    FROM totals t
)
SELECT f.fundraiser_id, f.title, ti.seq_no, ti.name AS tier_name, ti.min_amount,
       COUNT(r.user_id)::int AS supporters
FROM tier ti
JOIN target USING (fundraiser_id)
JOIN fundraiser f USING (fundraiser_id)
LEFT JOIN reached r ON r.fundraiser_id = ti.fundraiser_id AND r.tier_seq = ti.seq_no
GROUP BY f.fundraiser_id, f.title, f.amount_raised, ti.seq_no, ti.name, ti.min_amount
ORDER BY f.amount_raised DESC, ti.seq_no;
