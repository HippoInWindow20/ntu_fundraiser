-- Every fundraiser now needs a deadline. Fundraisers created without one get the end of
-- 2027-04-18 (Asia/Taipei); closed ones stay closed, since status 'C' already marks them ended.
UPDATE fundraiser SET ends_at = TIMESTAMPTZ '2027-04-18 23:59:59+08' WHERE ends_at IS NULL;

ALTER TABLE fundraiser ALTER COLUMN ends_at SET NOT NULL;
