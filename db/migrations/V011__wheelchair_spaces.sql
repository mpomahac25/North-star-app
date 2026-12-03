-- Support ten wheelchair spaces per screening.
--
-- Wheelchair spaces use:
--   seat_row = 0
--   seat_number = 1..10
--
-- Examples:
--   (0, 1)  = W1
--   (0, 10) = W10
--
-- Regular seats continue using positive row numbers.
-- The room's capacity column continues to represent
-- regular seating capacity only.

ALTER TABLE reservations
    DROP CONSTRAINT reservations_seat_row_check;

ALTER TABLE reservations
    ADD CONSTRAINT reservations_seat_row_check
    CHECK (
        seat_row > 0
        OR (
            seat_row = 0
            AND seat_number BETWEEN 1 AND 10
        )
    );