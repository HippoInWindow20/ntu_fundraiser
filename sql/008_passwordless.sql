-- Passwordless sign-in: a 6-digit code mailed to <student id>@ntu.edu.tw (better-auth email-otp,
-- stored in `verification`), or a passkey registered after signing in. Passwords are gone.

-- better-auth passkey plugin (@better-auth/passkey), mapped to snake_case in src/worker/auth.ts.
CREATE TABLE passkey (
    id             SERIAL PRIMARY KEY,
    name           TEXT,
    public_key     TEXT        NOT NULL,
    user_id        INT         NOT NULL REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
    credential_id  TEXT        NOT NULL UNIQUE,
    -- WebAuthn signature counter. INT, not BIGINT, because node-postgres returns BIGINT as a string;
    -- most passkeys report 0 and none get near 2^31.
    counter        INT         NOT NULL CHECK (counter >= 0),
    device_type    TEXT        NOT NULL CHECK (device_type IN ('singleDevice', 'multiDevice')),
    backed_up      BOOLEAN     NOT NULL,
    transports     TEXT,
    aaguid         TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX passkey_user_id_idx ON passkey (user_id);

-- The old password hashes. `account` stays: better-auth still needs the table.
DELETE FROM account WHERE provider_id = 'credential';
