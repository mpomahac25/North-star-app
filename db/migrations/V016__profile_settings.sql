ALTER TABLE users
    ADD COLUMN display_name_customized BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN pending_email VARCHAR(255),
    ADD COLUMN email_change_token_hash CHAR(64),
    ADD COLUMN email_change_expires_at TIMESTAMPTZ,
    ADD COLUMN email_change_sent_at TIMESTAMPTZ,
    ADD CONSTRAINT users_email_change_state_check
        CHECK (
            (pending_email IS NULL) =
            (email_change_token_hash IS NULL)
            AND
            (pending_email IS NULL) =
            (email_change_expires_at IS NULL)
        );

CREATE UNIQUE INDEX users_email_case_insensitive_idx
    ON users (lower(email));

CREATE UNIQUE INDEX users_pending_email_case_insensitive_idx
    ON users (lower(pending_email))
    WHERE pending_email IS NOT NULL;

CREATE UNIQUE INDEX users_email_change_token_hash_idx
    ON users (email_change_token_hash)
    WHERE email_change_token_hash IS NOT NULL;
