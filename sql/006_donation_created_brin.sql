-- Replaces the B-tree on donation(created_at) from 002 with a BRIN index. Donations are appended
-- in time order, so a BRIN index (min/max created_at per block range) narrows a time-range scan
-- almost as well as the B-tree at well under 1% of its size; with ~3M donations that is 66 MB
-- saved against Neon's 1 GB storage limit (docs/benchmark.md).
DROP INDEX IF EXISTS donation_created_idx;
CREATE INDEX IF NOT EXISTS donation_created_brin ON donation USING brin (created_at);
