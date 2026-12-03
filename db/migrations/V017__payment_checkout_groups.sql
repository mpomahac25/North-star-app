-- A Checkout Session is a transaction covering one or more existing orders.
-- The allocation retains the per-order attempt UUID and uniqueness constraints.
-- Stripe creation requests from older versions cannot safely be replayed with
-- the new parameters. Resolve any creating attempts before upgrading.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM payment_attempts WHERE status = 'creating') THEN
        RAISE EXCEPTION 'Resolve existing creating payment attempts before applying V017';
    END IF;
END $$;

CREATE TABLE payment_checkout_groups (
    id UUID PRIMARY KEY,
    stripe_session_id TEXT UNIQUE,
    stripe_checkout_url TEXT,
    stripe_payment_intent_id TEXT UNIQUE,
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    currency VARCHAR(3) NOT NULL CHECK (currency ~ '^[a-z]{3}$'),
    status VARCHAR(30) NOT NULL DEFAULT 'creating'
        CHECK (status IN ('creating', 'pending_payment', 'paid', 'expired', 'cancelled', 'failed')),
    expires_at TIMESTAMPTZ NOT NULL,
    stripe_request JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    CONSTRAINT payment_groups_creating_request_check
        CHECK (status <> 'creating' OR (stripe_request IS NOT NULL AND jsonb_typeof(stripe_request) = 'object')),
    CONSTRAINT payment_groups_projection_key UNIQUE (id, status, currency, expires_at)
);

-- Keep existing Stripe identity, webhook links and attempt IDs intact.
INSERT INTO payment_checkout_groups (
    id, stripe_session_id, stripe_checkout_url, stripe_payment_intent_id,
    amount_cents, currency, status, expires_at, created_at, updated_at, completed_at
)
SELECT id, stripe_session_id, stripe_checkout_url, stripe_payment_intent_id,
       amount_cents, currency, status, expires_at, created_at, updated_at, completed_at
FROM payment_attempts;

ALTER TABLE payment_attempts ADD COLUMN group_id UUID;
UPDATE payment_attempts SET group_id = id;
ALTER TABLE payment_attempts ALTER COLUMN group_id SET NOT NULL;

-- Status is a database-enforced projection for the existing per-booking
-- partial unique indexes; application code only updates the group status.
ALTER TABLE payment_attempts
    ADD CONSTRAINT payment_attempts_group_projection_fk
        FOREIGN KEY (group_id, status, currency, expires_at)
        REFERENCES payment_checkout_groups (id, status, currency, expires_at)
        ON UPDATE CASCADE,
    ADD CONSTRAINT payment_attempts_group_booking_key UNIQUE (group_id, booking_id);

ALTER TABLE stripe_webhook_events DROP CONSTRAINT stripe_webhook_events_payment_id_fkey;
ALTER TABLE stripe_webhook_events RENAME COLUMN payment_id TO payment_group_id;
ALTER TABLE stripe_webhook_events ADD CONSTRAINT stripe_webhook_events_payment_group_id_fkey
    FOREIGN KEY (payment_group_id) REFERENCES payment_checkout_groups(id);

ALTER TABLE payment_attempts
    DROP COLUMN stripe_session_id,
    DROP COLUMN stripe_checkout_url,
    DROP COLUMN stripe_payment_intent_id,
    DROP COLUMN created_at,
    DROP COLUMN updated_at,
    DROP COLUMN completed_at;

CREATE INDEX payment_groups_due_idx ON payment_checkout_groups (expires_at, id)
WHERE status IN ('creating', 'pending_payment');
