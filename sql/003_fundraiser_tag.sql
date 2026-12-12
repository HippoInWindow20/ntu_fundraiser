-- FUNDRAISER_TAG: free-form tags on a fundraiser (multi-valued attribute, like fundraiser_image).
-- Tags are stored normalized (trimmed, no leading '#', lower-case Latin letters; see
-- src/shared/validation.ts) so that filtering is a plain equality match.
CREATE TABLE fundraiser_tag (
    fundraiser_id  INT         NOT NULL REFERENCES fundraiser (fundraiser_id) ON DELETE CASCADE ON UPDATE CASCADE,
    tag            VARCHAR(20) NOT NULL CHECK (tag <> '' AND tag !~ '[,，、#]'),
    PRIMARY KEY (fundraiser_id, tag)
);

-- Filtering the list by tag looks fundraisers up by tag (the PK covers fundraiser_id first).
CREATE INDEX fundraiser_tag_tag_idx ON fundraiser_tag (tag);
