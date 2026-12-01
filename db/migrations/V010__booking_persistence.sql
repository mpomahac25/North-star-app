ALTER TABLE orders
    ALTER COLUMN user_id DROP NOT NULL,
    ADD COLUMN screening_id INTEGER REFERENCES screenings(id),
    ADD COLUMN guest_email VARCHAR(255),
    ADD COLUMN hold_expires_at TIMESTAMPTZ,
    ADD COLUMN payment_expires_at TIMESTAMPTZ,
    ADD COLUMN checkout_attempt_id UUID UNIQUE,
    ADD COLUMN amount_cents INTEGER CHECK (amount_cents > 0),
    ADD COLUMN currency VARCHAR(3) NOT NULL DEFAULT 'eur',
    ADD COLUMN paid_at TIMESTAMPTZ,
    ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE orders
    ADD CONSTRAINT orders_customer_required
    CHECK (user_id IS NOT NULL OR guest_email IS NOT NULL);

ALTER TABLE reservations
    ADD COLUMN released_at TIMESTAMPTZ;

INSERT INTO order_statuses (name)
VALUES ('held'), ('pending_payment'), ('paid'), ('failed'), ('expired'), ('cancelled')
ON CONFLICT (name) DO NOTHING;

INSERT INTO reservation_statuses (name)
VALUES ('held'), ('pending_payment'), ('paid'), ('failed'), ('expired'), ('cancelled')
ON CONFLICT (name) DO NOTHING;

UPDATE reservations r
SET released_at = NOW()
FROM reservation_statuses s
WHERE r.status_id = s.id
  AND s.name IN ('failed', 'expired', 'cancelled')
  AND r.released_at IS NULL;

DROP INDEX IF EXISTS unique_active_seat;

CREATE UNIQUE INDEX unique_active_seat
ON reservations (screening_id, seat_row, seat_number)
WHERE released_at IS NULL;

CREATE INDEX orders_screening_idx ON orders (screening_id);
CREATE INDEX orders_hold_expiration_idx
ON orders (hold_expires_at)
WHERE hold_expires_at IS NOT NULL;
CREATE INDEX reservations_order_idx ON reservations (order_id);
CREATE INDEX reservations_active_screening_idx
ON reservations (screening_id)
WHERE released_at IS NULL;
