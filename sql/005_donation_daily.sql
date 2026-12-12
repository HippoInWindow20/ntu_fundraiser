-- DONATION_DAILY: donations rolled up per Asia/Taipei calendar day and fundraiser. Derived data,
-- maintained by sql/rollup/donation_daily_refresh.sql (daily cron, and db:seed after loading).
-- It holds complete days only: queries read it up to its last day and the raw donation table after
-- that, so results stay exact even when the cron has not run yet.
CREATE TABLE donation_daily (
    day            DATE NOT NULL,
    fundraiser_id  INT  NOT NULL REFERENCES fundraiser (fundraiser_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    donations      INT  NOT NULL CHECK (donations > 0),
    amount         INT  NOT NULL CHECK (amount > 0),
    PRIMARY KEY (day, fundraiser_id)
);
