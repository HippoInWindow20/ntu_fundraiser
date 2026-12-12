-- How many different fundraisers each supporter backs, and how many come back to the same one.
WITH per_user AS (
    SELECT user_id,
           COUNT(DISTINCT fundraiser_id) AS fundraisers,
           COUNT(*)                      AS donations
    FROM donation
    WHERE status = 'S'
    GROUP BY user_id
)
SELECT CASE WHEN fundraisers >= 10 THEN '10+' ELSE fundraisers::text END AS fundraisers_supported,
       COUNT(*)::int                                                AS users,
       ROUND(AVG(donations), 1)::float                              AS avg_donations,
       COUNT(*) FILTER (WHERE donations > fundraisers)::int         AS repeat_donors
FROM per_user
GROUP BY 1
ORDER BY MIN(fundraisers);
