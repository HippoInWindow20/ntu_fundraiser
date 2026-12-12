-- Fundraisers with unresolved reports, prioritised by report count and how fast money is still coming in.
SELECT f.fundraiser_id, f.title, f.status, f.amount_raised,
       COUNT(*) FILTER (WHERE r.status = 'A')::int        AS pending_reports,
       COUNT(*)::int                                      AS total_reports,
       MIN(r.submitted_at) FILTER (WHERE r.status = 'A')  AS oldest_pending,
       (SELECT COALESCE(SUM(d.amount), 0) FROM donation d
        WHERE d.fundraiser_id = f.fundraiser_id AND d.status = 'S'
          AND d.created_at > now() - interval '7 days')::int AS raised_7d
FROM report r
JOIN fundraiser f USING (fundraiser_id)
GROUP BY f.fundraiser_id
HAVING COUNT(*) FILTER (WHERE r.status = 'A') > 0
ORDER BY pending_reports DESC, raised_7d DESC
LIMIT 30;
