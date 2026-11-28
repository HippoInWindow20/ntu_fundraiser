-- NTU FUN relational schema (see sql/README.md for deviations from the proposal's data dictionary)

-- ---------------------------------------------------------------------------
-- USER (+ better-auth tables)
-- ---------------------------------------------------------------------------
CREATE TABLE users (
    id               SERIAL PRIMARY KEY,
    student_id       CHAR(9)      NOT NULL CHECK (student_id ~ '^[a-z][0-9]{2}[0-9a-z][0-9]{5}$'),
    fname            VARCHAR(100) NOT NULL,
    lname            VARCHAR(100) NOT NULL,
    display_name     VARCHAR(50)  NOT NULL,
    email            VARCHAR(100) NOT NULL UNIQUE,
    email_verified   BOOLEAN      NOT NULL DEFAULT FALSE,
    tel_no           VARCHAR(20)  NOT NULL,
    pfp_url          VARCHAR(200),
    account_balance  INT          NOT NULL DEFAULT 0 CHECK (account_balance >= 0),
    role             VARCHAR(20)  NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    status           CHAR(1)      NOT NULL DEFAULT 'A' CHECK (status IN ('A', 'D')),
    banned           BOOLEAN      NOT NULL DEFAULT FALSE,
    ban_reason       TEXT,
    ban_expires      TIMESTAMPTZ,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE session (
    id               SERIAL PRIMARY KEY,
    user_id          INT          NOT NULL REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
    token            TEXT         NOT NULL UNIQUE,
    expires_at       TIMESTAMPTZ  NOT NULL,
    ip_address       TEXT,
    user_agent       TEXT,
    impersonated_by  INT          REFERENCES users (id) ON DELETE SET NULL,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE account (
    id                        SERIAL PRIMARY KEY,
    user_id                   INT         NOT NULL REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
    account_id                TEXT        NOT NULL,
    provider_id               TEXT        NOT NULL,
    access_token              TEXT,
    refresh_token             TEXT,
    id_token                  TEXT,
    access_token_expires_at   TIMESTAMPTZ,
    refresh_token_expires_at  TIMESTAMPTZ,
    scope                     TEXT,
    password                  TEXT,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE verification (
    id          SERIAL PRIMARY KEY,
    identifier  TEXT        NOT NULL,
    value       TEXT        NOT NULL,
    expires_at  TIMESTAMPTZ NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- FUNDRAISER and its multi-valued parts
-- ---------------------------------------------------------------------------
CREATE TABLE fundraiser (
    fundraiser_id  SERIAL PRIMARY KEY,
    title          VARCHAR(100)  NOT NULL,
    description    VARCHAR(1000) NOT NULL,
    created_by     VARCHAR(100)  NOT NULL,           -- name of the representing group / individual
    created_at     TIMESTAMPTZ   NOT NULL DEFAULT now(),
    ends_at        TIMESTAMPTZ,
    amount_raised  INT           NOT NULL DEFAULT 0 CHECK (amount_raised >= 0),  -- derived, kept in sync by donations
    status         CHAR(1)       NOT NULL DEFAULT 'A' CHECK (status IN ('A', 'C', 'D'))  -- Active / Closed / Deleted
);

CREATE TABLE fundraiser_image (
    fundraiser_id  INT          NOT NULL REFERENCES fundraiser (fundraiser_id) ON DELETE CASCADE ON UPDATE CASCADE,
    seq_no         INT          NOT NULL CHECK (seq_no BETWEEN 1 AND 20),
    url            VARCHAR(200) NOT NULL,
    PRIMARY KEY (fundraiser_id, seq_no)
);

CREATE TABLE fundraiser_staff (
    user_id        INT         NOT NULL REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
    fundraiser_id  INT         NOT NULL REFERENCES fundraiser (fundraiser_id) ON DELETE CASCADE ON UPDATE CASCADE,
    role           VARCHAR(20) NOT NULL CHECK (role IN ('admin', 'staff')),
    PRIMARY KEY (user_id, fundraiser_id)
);

CREATE TABLE milestone (
    fundraiser_id  INT          NOT NULL REFERENCES fundraiser (fundraiser_id) ON DELETE CASCADE ON UPDATE CASCADE,
    seq_no         INT          NOT NULL,
    name           VARCHAR(100) NOT NULL,
    description    VARCHAR(500) NOT NULL,
    goal_amt       INT          NOT NULL CHECK (goal_amt > 0),
    status         CHAR(1)      NOT NULL DEFAULT 'F' CHECK (status IN ('F', 'R')),  -- not yet reached (F) / Reached (R); derived
    PRIMARY KEY (fundraiser_id, seq_no)
);

CREATE TABLE tier (
    fundraiser_id  INT          NOT NULL REFERENCES fundraiser (fundraiser_id) ON DELETE CASCADE ON UPDATE CASCADE,
    seq_no         INT          NOT NULL,
    name           VARCHAR(100) NOT NULL,
    description    VARCHAR(500) NOT NULL,
    min_amount     INT          NOT NULL CHECK (min_amount > 0),
    PRIMARY KEY (fundraiser_id, seq_no)
);

-- ---------------------------------------------------------------------------
-- Posts and comments (soft-deleted through status, so FKs RESTRICT)
-- ---------------------------------------------------------------------------
CREATE TABLE post (
    post_id           SERIAL PRIMARY KEY,
    fundraiser_id     INT           NOT NULL REFERENCES fundraiser (fundraiser_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    creator_id        INT           NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
    title             VARCHAR(100)  NOT NULL,
    content           VARCHAR(1000) NOT NULL,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT now(),
    status            CHAR(1)       NOT NULL DEFAULT 'A' CHECK (status IN ('A', 'D')),
    last_modified_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE TABLE comment_fundraiser (
    comment_id        SERIAL PRIMARY KEY,
    user_id           INT           NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
    fundraiser_id     INT           NOT NULL REFERENCES fundraiser (fundraiser_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    title             VARCHAR(100),
    content           VARCHAR(1000) NOT NULL,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT now(),
    reply_to          INT           REFERENCES comment_fundraiser (comment_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    status            CHAR(1)       NOT NULL DEFAULT 'A' CHECK (status IN ('A', 'D')),
    last_modified_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE TABLE comment_post (
    comment_id        SERIAL PRIMARY KEY,
    user_id           INT           NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
    post_id           INT           NOT NULL REFERENCES post (post_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    title             VARCHAR(100),
    content           VARCHAR(1000) NOT NULL,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT now(),
    reply_to          INT           REFERENCES comment_post (comment_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    status            CHAR(1)       NOT NULL DEFAULT 'A' CHECK (status IN ('A', 'D')),
    last_modified_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE TABLE report (
    report_id      SERIAL PRIMARY KEY,
    user_id        INT           NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
    fundraiser_id  INT           NOT NULL REFERENCES fundraiser (fundraiser_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    title          VARCHAR(100)  NOT NULL,
    content        VARCHAR(1000),
    submitted_at   TIMESTAMPTZ   NOT NULL DEFAULT now(),
    status         CHAR(1)       NOT NULL DEFAULT 'A' CHECK (status IN ('A', 'R'))  -- Awaiting review / Reviewed
);

-- ---------------------------------------------------------------------------
-- Money: top-ups, payment-processor events, donations (never deleted)
-- ---------------------------------------------------------------------------
CREATE TABLE topup (
    order_id    SERIAL PRIMARY KEY,
    user_id     INT         NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
    amount      INT         NOT NULL CHECK (amount > 0),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    status      CHAR(1)     NOT NULL DEFAULT 'P' CHECK (status IN ('P', 'S', 'F')),  -- Pending / Success / Failed
    type        CHAR(1)     NOT NULL DEFAULT 'P' CHECK (type IN ('P', 'G'))          -- PayUNi payment / semester Grant
);

CREATE TABLE transaction_event (
    event_id         SERIAL PRIMARY KEY,
    order_id         INT         NOT NULL REFERENCES topup (order_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    event_type       VARCHAR(10) NOT NULL CHECK (event_type IN ('return', 'notify')),
    payuni_trade_no  VARCHAR(25) NOT NULL,
    amount           INT         NOT NULL,
    received_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    status           CHAR(1)     NOT NULL CHECK (status IN ('S', 'F'))
);

CREATE TABLE donation (
    donation_id    SERIAL PRIMARY KEY,
    user_id        INT         NOT NULL REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
    fundraiser_id  INT         NOT NULL REFERENCES fundraiser (fundraiser_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    amount         INT         NOT NULL CHECK (amount > 0),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    status         CHAR(1)     NOT NULL DEFAULT 'S' CHECK (status IN ('S', 'F'))
);

-- A student may re-register after deleting their account, so uniqueness covers active users only.
CREATE UNIQUE INDEX users_student_id_active_idx ON users (student_id) WHERE status = 'A';

-- Lookups every request path needs regardless of the benchmarked indexes in 002.
CREATE INDEX session_user_id_idx ON session (user_id);
CREATE INDEX account_user_id_idx ON account (user_id);
CREATE INDEX verification_identifier_idx ON verification (identifier);
