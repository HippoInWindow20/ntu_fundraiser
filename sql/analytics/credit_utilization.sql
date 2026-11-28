-- How much of the semester credit each entry-year cohort actually spends.
-- Cohort = ROC entry year from the student ID (b13705017 -> 113).
WITH u AS (
    SELECT id, '1' || substring(student_id FROM 2 FOR 2) AS cohort, account_balance
    FROM users
    WHERE status = 'A' AND role = 'user'
),
t AS (
    SELECT user_id,
           SUM(amount) FILTER (WHERE type = 'G') AS granted,
           SUM(amount) FILTER (WHERE type = 'P') AS purchased
    FROM topup WHERE status = 'S'
    GROUP BY user_id
),
d AS (
    SELECT user_id, SUM(amount) AS donated FROM donation WHERE status = 'S' GROUP BY user_id
)
SELECT u.cohort,
       COUNT(*)::int                                          AS students,
       COUNT(d.user_id)::int                                  AS donors,
       COALESCE(SUM(t.granted), 0)::int                       AS granted,
       COALESCE(SUM(t.purchased), 0)::int                     AS purchased,
       COALESCE(SUM(d.donated), 0)::int                       AS donated,
       SUM(u.account_balance)::int                            AS unspent,
       ROUND(100.0 * COALESCE(SUM(d.donated), 0)
             / NULLIF(COALESCE(SUM(t.granted), 0) + COALESCE(SUM(t.purchased), 0), 0), 1)::float AS utilization_pct
FROM u
LEFT JOIN t ON t.user_id = u.id
LEFT JOIN d ON d.user_id = u.id
GROUP BY u.cohort
ORDER BY u.cohort;
