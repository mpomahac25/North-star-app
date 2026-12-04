INSERT INTO order_statuses (name)
VALUES ('reserved')
ON CONFLICT (name) DO NOTHING;

INSERT INTO reservation_statuses (name)
VALUES ('reserved')
ON CONFLICT (name) DO NOTHING;

ALTER TABLE orders
    ADD COLUMN booking_mode VARCHAR(20) NOT NULL DEFAULT 'checkout',
    ADD CONSTRAINT orders_booking_mode_check
        CHECK (booking_mode IN ('checkout', 'pay_later'));