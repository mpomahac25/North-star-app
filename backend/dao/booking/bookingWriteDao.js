import { pool } from "../../db/pool.js";

export async function withBookingTransaction(operation, database = pool) {
    const client = await database.connect();

    try {
        await client.query("BEGIN");
        const result = await operation(client);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function expireHeldBookingsForScreening(
    screeningId,
    now,
    database = pool
) {
    await database.query(
        `WITH expired AS (
            UPDATE orders
            SET status_id = (
                    SELECT id FROM order_statuses WHERE name = 'expired'
                ),
                updated_at = $2
            WHERE screening_id = $1
              AND (
                  (
                      status_id = (
                          SELECT id FROM order_statuses WHERE name = 'held'
                      )
                      AND hold_expires_at <= $2
                  )
                  OR
                  (
                      status_id = (
                          SELECT id FROM order_statuses WHERE name = 'reserved'
                      )
                      AND (
                          SELECT start_time
                          FROM screenings
                          WHERE id = $1
                      ) <= $2 + INTERVAL '2 hours'
                  )
              )
            RETURNING id
         )
         UPDATE reservations r
         SET status_id = (
                 SELECT id FROM reservation_statuses WHERE name = 'expired'
             ),
             released_at = $2
         FROM expired
         WHERE r.order_id = expired.id
           AND r.released_at IS NULL`,
        [screeningId, now]
    );
}

export async function insertHeldBooking({
    screeningId,
    userId = null,
    email,
    amountCents,
    currency,
    holdExpiresAt,
    status = "held",
    bookingMode = "checkout",
    guestAccessTokenHash = null
}, database = pool) {
    const result = await database.query(
        `INSERT INTO orders (
            screening_id,
            user_id,
            guest_email,
            status_id,
            amount_cents,
            currency,
            hold_expires_at,
            booking_mode,
            guest_access_token_hash
         )
         VALUES (
            $1, $2, $3,
            (SELECT id FROM order_statuses WHERE name = $7),
            $4, $5, $6, $8, $9
         )
         RETURNING id`,
        [
            screeningId,
            userId,
            email,
            amountCents,
            currency,
            holdExpiresAt,
            status,
            bookingMode,
            guestAccessTokenHash
        ]
    );

    return result.rows[0].id;
}

export async function insertBookingSeats({
    bookingId,
    screeningId,
    tickets,
    status = "held"
}, database = pool) {
    for (const ticket of tickets) {
        const price = (ticket.priceCents / 100).toFixed(2);

        await database.query(
            `INSERT INTO reservations (
                order_id,
                screening_id,
                seat_row,
                seat_number,
                status_id,
                price,
                ticket_type,
                discount_type
             ) VALUES (
                $1, $2, $3, $4,
                (SELECT id FROM reservation_statuses WHERE name = $8),
                $5, $6, $7
             )`,
            [
                bookingId,
                screeningId,
                ticket.row,
                ticket.number,
                price,
                ticket.ticketType,
                ticket.discountType,
                status
            ]
        );
    }
}

export async function startBookingCheckout({
    bookingId,
    checkoutAttemptId,
    paymentExpiresAt
}, database = pool) {
    const result = await database.query(
        `UPDATE orders
         SET status_id = (SELECT id FROM order_statuses WHERE name = 'pending_payment'),
             checkout_attempt_id = $2,
             payment_expires_at = $3,
             updated_at = NOW()
         WHERE id = $1
           AND status_id IN (
               SELECT id
               FROM order_statuses
               WHERE name IN ('held', 'reserved')
           )
           AND checkout_attempt_id IS NULL
         RETURNING id`,
        [bookingId, checkoutAttemptId, paymentExpiresAt]
    );

    if (result.rowCount !== 1) return false;

    await database.query(
        `UPDATE reservations
         SET status_id = (SELECT id FROM reservation_statuses WHERE name = 'pending_payment')
         WHERE order_id = $1 AND released_at IS NULL`,
        [bookingId]
    );

    return true;
}

export async function updateBookingPaymentResult({
    bookingId,
    checkoutAttemptId,
    expectedStatus,
    status
}, database = pool) {
    const result = await database.query(
        `UPDATE orders
         SET status_id = (SELECT id FROM order_statuses WHERE name = $4),
             paid_at = CASE WHEN $4 = 'paid' THEN COALESCE(paid_at, NOW()) ELSE paid_at END,
             updated_at = NOW()
         WHERE id = $1 AND checkout_attempt_id = $2
           AND status_id = (SELECT id FROM order_statuses WHERE name = $3)
         RETURNING id`,
        [bookingId, checkoutAttemptId, expectedStatus, status]
    );

    if (result.rowCount !== 1) return false;

    await database.query(
        `UPDATE reservations
         SET status_id = (SELECT id FROM reservation_statuses WHERE name = $2),
             released_at = CASE
                WHEN $2 IN ('failed', 'expired', 'cancelled')
                THEN COALESCE(released_at, NOW())
                ELSE released_at
             END
         WHERE order_id = $1 AND released_at IS NULL`,
        [bookingId, status]
    );

    return true;
}

export async function expireInactiveBookings({
    limit = 50,
    now = new Date()
} = {}, database = pool) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
        throw new RangeError("Expiration batch limit must be between 1 and 500.");
    }

    const result = await database.query(
        `WITH due AS MATERIALIZED (
            SELECT o.id, s.name AS previous_status
            FROM orders o
            JOIN order_statuses s ON s.id = o.status_id
            LEFT JOIN screenings sc ON sc.id = o.screening_id
            WHERE (
                s.name = 'held'
                AND o.hold_expires_at <= $1
            ) OR (
                s.name = 'reserved'
                AND sc.start_time <= $1 + INTERVAL '2 hours'
            ) OR (
                s.name = 'pending_payment'
                AND o.payment_expires_at <= $1
                AND NOT EXISTS (
                    SELECT 1 FROM payment_attempts p WHERE p.booking_id = o.id
                        AND p.checkout_attempt_id = o.checkout_attempt_id
                )
            )
            ORDER BY o.id
            LIMIT $2
            FOR UPDATE OF o SKIP LOCKED
        ),
        expired AS (
            UPDATE orders o
            SET status_id = (SELECT id FROM order_statuses WHERE name = 'expired'),
                updated_at = $1
            FROM due
            WHERE o.id = due.id
            RETURNING o.id, due.previous_status
        ),
        released AS (
            UPDATE reservations r
            SET status_id = (SELECT id FROM reservation_statuses WHERE name = 'expired'),
                released_at = $1
            FROM expired e
            WHERE r.order_id = e.id AND r.released_at IS NULL
            RETURNING r.id
        )
        SELECT
            (SELECT COUNT(*)::INTEGER FROM expired WHERE previous_status = 'held') AS held_expired,
            (SELECT COUNT(*)::INTEGER FROM expired WHERE previous_status = 'pending_payment') AS checkout_expired,
            (SELECT COUNT(*)::INTEGER FROM expired WHERE previous_status = 'reserved') AS reserved_expired,
            (SELECT COUNT(*)::INTEGER FROM released) AS seats_released`,
        [now, limit]
    );

    const row = result.rows[0];

    return {
        heldExpired: Number(row.held_expired),
        orphanedCheckoutExpired: Number(row.checkout_expired),
        reservedExpired: Number(row.reserved_expired),
        seatsReleased: Number(row.seats_released)
    };
}

export async function cancelUnpaidBooking(
    bookingId,
    database = pool
) {
    const result = await database.query(
        `UPDATE orders
         SET status_id = (
                 SELECT id
                 FROM order_statuses
                 WHERE name = 'cancelled'
             ),
             updated_at = NOW()
         WHERE id = $1
           AND status_id IN (
               SELECT id
               FROM order_statuses
               WHERE name IN ('held', 'reserved')
           )
         RETURNING id`,
        [bookingId]
    );

    if (result.rowCount !== 1) {
        return false;
    }

    await database.query(
        `UPDATE reservations
         SET status_id = (
                 SELECT id
                 FROM reservation_statuses
                 WHERE name = 'cancelled'
             ),
             released_at = NOW()
         WHERE order_id = $1
           AND released_at IS NULL`,
        [bookingId]
    );

    return true;
}

export async function replaceBookingSeats({
    bookingId,
    screeningId,
    tickets,
    status
}, database = pool) {
    const result = await database.query(
        `UPDATE reservations
         SET status_id = (
                 SELECT id
                 FROM reservation_statuses
                 WHERE name = 'moved'
             ),
             released_at = NOW()
         WHERE order_id = $1
           AND released_at IS NULL
         RETURNING id`,
        [bookingId]
    );

    if (result.rowCount !== tickets.length) {
        throw new Error(
            "The booking's active reservation count changed."
        );
    }

    await insertBookingSeats({
        bookingId,
        screeningId,
        tickets,
        status
    }, database);
}
