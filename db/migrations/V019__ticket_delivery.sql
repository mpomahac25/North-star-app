ALTER TABLE orders
    ADD COLUMN ticket_validation_token CHAR(64) UNIQUE,
    ADD CONSTRAINT orders_ticket_token_format CHECK (
        ticket_validation_token IS NULL OR ticket_validation_token ~ '^[0-9a-f]{64}$'
    );

CREATE TABLE ticket_email_deliveries (
    payment_group_id UUID PRIMARY KEY REFERENCES payment_checkout_groups(id),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    cycle INTEGER NOT NULL DEFAULT 1 CHECK (cycle > 0),
    status VARCHAR(10) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('idle', 'pending', 'sending', 'sent', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    claim_id UUID,
    lease_until TIMESTAMPTZ,
    guest_email_override VARCHAR(255),
    recipient_email VARCHAR(255),
    last_manual_request_at TIMESTAMPTZ,
    last_attempt_at TIMESTAMPTZ,
    sent_at TIMESTAMPTZ,
    last_error TEXT,
    CHECK ((claim_id IS NULL) = (lease_until IS NULL))
);

CREATE INDEX ticket_email_due_idx
    ON ticket_email_deliveries (next_attempt_at)
    WHERE status IN ('pending', 'sending');

CREATE VIEW confirmed_ticket_payment_groups AS
SELECT g.id FROM payment_checkout_groups g
WHERE g.status = 'paid'
  AND EXISTS (SELECT 1 FROM payment_attempts a WHERE a.group_id = g.id)
  AND NOT EXISTS (
      SELECT 1 FROM payment_attempts a
      LEFT JOIN booking_payment_sync b ON b.payment_id = a.id
      LEFT JOIN orders o ON o.id = a.booking_id
      LEFT JOIN order_statuses os ON os.id = o.status_id
      WHERE a.group_id = g.id AND (
          b.synced_at IS NULL OR b.desired_status IS DISTINCT FROM 'paid'
          OR os.name IS DISTINCT FROM 'paid'
          OR o.checkout_attempt_id IS DISTINCT FROM a.checkout_attempt_id
          OR o.screening_id IS NULL
          OR NOT EXISTS (SELECT 1 FROM reservations r WHERE r.order_id = o.id
              AND r.released_at IS NULL)
      )
  );

-- PostgreSQL's cryptographically random UUID generator is available in the
-- existing PostgreSQL version. Two UUIDs supply 244 random bits; no extension
-- or additional signing secret is required.
CREATE FUNCTION new_ticket_validation_token() RETURNS TEXT
LANGUAGE SQL VOLATILE AS $$
    SELECT encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex');
$$;

-- The existing seat-change operation releases all old reservations in a single
-- statement and inserts their replacements in the same booking transaction.
-- Rotate once per affected order, not once per seat. Queue the new PDF in that
-- transaction so a rollback cannot leave an invalid token or an email request.
-- If initial issuance has not run yet, its durable group discovery will queue
-- the first delivery using the new seats and the rotated token.
CREATE FUNCTION rotate_moved_ticket_tokens() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    WITH moved AS (
        SELECT DISTINCT updated_seat.order_id FROM new_seats updated_seat
        JOIN old_seats previous_seat ON previous_seat.id = updated_seat.id
        JOIN reservation_statuses rs ON rs.id = updated_seat.status_id
        WHERE previous_seat.released_at IS NULL AND updated_seat.released_at IS NOT NULL
          AND rs.name = 'moved'
    ), rotated AS (
        UPDATE orders o SET ticket_validation_token = new_ticket_validation_token()
        FROM moved m, order_statuses os
        WHERE o.id = m.order_id AND os.id = o.status_id AND os.name = 'paid'
        RETURNING o.id
    )
    UPDATE ticket_email_deliveries d SET
        revision = d.revision + 1, cycle = d.cycle + 1,
        status = 'pending', attempts = 0, next_attempt_at = NOW(),
        sent_at = NULL, last_error = NULL, recipient_email = NULL
    WHERE EXISTS (SELECT 1 FROM rotated o
        JOIN payment_attempts a ON a.booking_id = o.id
        JOIN payment_checkout_groups g ON g.id = a.group_id
        WHERE g.status = 'paid' AND g.id = d.payment_group_id);
    RETURN NULL;
END;
$$;

CREATE TRIGGER rotate_moved_ticket_tokens
AFTER UPDATE ON reservations
REFERENCING OLD TABLE AS old_seats NEW TABLE AS new_seats
FOR EACH STATEMENT EXECUTE FUNCTION rotate_moved_ticket_tokens();
