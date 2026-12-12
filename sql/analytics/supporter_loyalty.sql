-- How many different fundraisers each supporter backs, and how many come back to the same one.
-- Aggregated in two steps (per user and fundraiser, then per user) instead of
-- COUNT(DISTINCT fundraiser_id) per user: DISTINCT needs input sorted by user, which makes the
-- planner walk donation_user_created_idx through every row; the two GROUP BYs hash-aggregate a
-- parallel sequential scan instead, about 3x faster on 3M donations (docs/benchmark.md).
WITH per_pair AS (
    SELECT user_id, COUNT(*) AS donations
    FROM donation
    WHERE status = 'S'
    GROUP BY user_id, fundraiser_id
),
per_user AS (
    SELECT user_id, COUNT(*) AS fundraisers, SUM(donations) AS donations
    FROM per_pair
    GROUP BY user_id
)
SELECT CASE WHEN fundraisers >= 10 THEN '10+' ELSE fundraisers::text END AS fundraisers_supported,
       COUNT(*)::int                                                AS users,
       ROUND(AVG(donations), 1)::float                              AS avg_donations,
       COUNT(*) FILTER (WHERE donations > fundraisers)::int         AS repeat_donors
FROM per_user
GROUP BY 1
ORDER BY MIN(fundraisers);
