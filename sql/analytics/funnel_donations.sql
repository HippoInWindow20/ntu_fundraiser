-- Postgres half of the view -> donation funnel: donors per fundraiser in the same window
-- as the MongoDB view_events aggregation. $1 days, $2 fundraiser ids
SELECT f.fundraiser_id, f.title,
       COUNT(DISTINCT d.user_id)::int     AS donors,
       COUNT(d.donation_id)::int          AS donations,
       COALESCE(SUM(d.amount), 0)::int    AS amount
FROM fundraiser f
LEFT JOIN donation d
       ON d.fundraiser_id = f.fundraiser_id AND d.status = 'S'
      AND d.created_at > now() - make_interval(days => $1)
WHERE f.fundraiser_id = ANY($2::int[])
GROUP BY f.fundraiser_id, f.title;
