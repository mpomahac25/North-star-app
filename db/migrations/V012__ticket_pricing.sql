ALTER TABLE reservations
    ADD COLUMN ticket_type VARCHAR(10) NOT NULL DEFAULT 'adult',
    ADD COLUMN discount_type VARCHAR(10),
    ADD CONSTRAINT reservations_ticket_type_check
        CHECK (ticket_type IN ('adult', 'child')),
    ADD CONSTRAINT reservations_discount_type_check
        CHECK (discount_type IS NULL OR discount_type IN ('child', 'loyalty')),
    ADD CONSTRAINT reservations_discount_compatibility_check
        CHECK (
            discount_type IS NULL
            OR (discount_type = 'child' AND ticket_type = 'child')
            OR (discount_type = 'loyalty' AND ticket_type = 'adult')
        );

CREATE INDEX orders_customer_history_idx
    ON orders (user_id)
    WHERE user_id IS NOT NULL;