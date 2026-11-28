-- Secondary indexes. Kept in a separate migration so the report can compare
-- query plans before and after (see README "Indexing").

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Donation history per user / per fundraiser, newest first; analytics by time range.
CREATE INDEX IF NOT EXISTS donation_fundraiser_created_idx ON donation (fundraiser_id, created_at);
CREATE INDEX IF NOT EXISTS donation_user_created_idx ON donation (user_id, created_at);
CREATE INDEX IF NOT EXISTS donation_created_idx ON donation (created_at);

-- Comment threads under a fundraiser / post.
CREATE INDEX IF NOT EXISTS comment_fundraiser_thread_idx ON comment_fundraiser (fundraiser_id, created_at);
CREATE INDEX IF NOT EXISTS comment_post_thread_idx ON comment_post (post_id, created_at);
CREATE INDEX IF NOT EXISTS post_fundraiser_created_idx ON post (fundraiser_id, created_at);

-- Browsing active fundraisers and searching titles (ILIKE '%term%').
CREATE INDEX IF NOT EXISTS fundraiser_status_ends_idx ON fundraiser (status, ends_at);
CREATE INDEX IF NOT EXISTS fundraiser_title_trgm_idx ON fundraiser USING gin (title gin_trgm_ops);

-- Staff lookups by fundraiser (PK covers user_id first).
CREATE INDEX IF NOT EXISTS fundraiser_staff_fundraiser_idx ON fundraiser_staff (fundraiser_id);

-- Admin report queue.
CREATE INDEX IF NOT EXISTS report_status_submitted_idx ON report (status, submitted_at);
CREATE INDEX IF NOT EXISTS report_fundraiser_idx ON report (fundraiser_id);

-- Wallet history and pending PayUNi orders.
CREATE INDEX IF NOT EXISTS topup_user_created_idx ON topup (user_id, created_at);
CREATE INDEX IF NOT EXISTS topup_pending_idx ON topup (user_id) WHERE status = 'P';
CREATE INDEX IF NOT EXISTS transaction_event_order_idx ON transaction_event (order_id);
