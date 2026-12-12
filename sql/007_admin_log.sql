-- ADMIN_LOG: an append-only record of every write a platform admin makes, including the ones
-- they make on fundraisers they don't belong to (platform admins pass the staff checks).
-- Each row is written in the same transaction as the change it records (see src/worker/util.ts,
-- logAdminAction), except ban/unban, which better-auth commits on its own (logged right after).
CREATE TABLE admin_log (
    log_id       SERIAL       PRIMARY KEY,
    admin_id     INT          NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
    action       VARCHAR(40)  NOT NULL,           -- e.g. report.remove, fundraiser.status, user.ban
    target_type  VARCHAR(20)  NOT NULL CHECK (target_type IN
                     ('fundraiser', 'report', 'user', 'post', 'comment_fundraiser', 'comment_post', 'grant')),
    target_id    INT,                             -- NULL for a semester grant (it targets every student)
    detail       JSONB        NOT NULL DEFAULT '{}',  -- what changed, e.g. {"from": "A", "to": "D"}
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- Reading the log newest first, and the history of one target.
CREATE INDEX admin_log_created_idx ON admin_log (created_at);
CREATE INDEX admin_log_target_idx ON admin_log (target_type, target_id, created_at);
