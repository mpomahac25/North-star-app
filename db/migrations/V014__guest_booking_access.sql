ALTER TABLE orders
    ADD COLUMN guest_access_token_hash CHAR(64);

CREATE UNIQUE INDEX orders_guest_access_token_hash_idx
    ON orders (guest_access_token_hash)
    WHERE guest_access_token_hash IS NOT NULL;