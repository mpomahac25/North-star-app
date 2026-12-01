import { pool } from "../../db/pool.js";

function mapBooking(row) {
    if (!row) return null;

    return {
        id: row.id,
        screeningId: row.screening_id,
        userId: row.user_id,
        email: row.guest_email,
        guestAccessTokenHash: row.guest_access_token_hash,
        status: row.status,
        amountCents: row.amount_cents,
        currency: row.currency,
        holdExpiresAt: row.hold_expires_at,
        paymentExpiresAt: row.payment_expires_at,
        checkoutAttemptId: row.checkout_attempt_id,
        bookingMode: row.booking_mode,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        paidAt: row.paid_at
    };
}

function mapScreening(row) {
    if (!row) return null;

    return {
        id: row.id,
        roomId: row.room_id,
        capacity: row.capacity,
        startTime: row.start_time,
        priceCents: row.price_cents
    };
}

async function queryBooking(bookingId, database, forUpdate) {
    const result = await database.query(
        `SELECT o.*, s.name AS status
         FROM orders o
         JOIN order_statuses s ON s.id = o.status_id
         WHERE o.id = $1
         ${forUpdate ? "FOR UPDATE OF o" : ""}`,
        [bookingId]
    );

    return mapBooking(result.rows[0]);
}

async function queryScreening(screeningId, database, forUpdate) {
    const result = await database.query(
        `SELECT s.id, s.room_id, s.start_time, r.capacity,
                ROUND(s.ticket_price * 100)::INTEGER AS price_cents
         FROM screenings s
         JOIN rooms r ON r.id = s.room_id
         WHERE s.id = $1
         ${forUpdate ? "FOR UPDATE OF s" : ""}`,
        [screeningId]
    );

    return mapScreening(result.rows[0]);
}

export async function findBookingById(bookingId, database = pool) {
    return queryBooking(bookingId, database, false);
}

export async function findBookingByIdForUpdate(bookingId, database = pool) {
    return queryBooking(bookingId, database, true);
}

export async function findScreeningForBooking(screeningId, database = pool) {
    return queryScreening(screeningId, database, false);
}

export async function findScreeningForBookingForUpdate(screeningId, database = pool) {
    return queryScreening(screeningId, database, true);
}

export async function listOccupiedSeatsForScreening(screeningId, database = pool) {
    const result = await database.query(
        `SELECT seat_row, seat_number
         FROM reservations
         WHERE screening_id = $1 AND released_at IS NULL
         ORDER BY seat_row, seat_number`,
        [screeningId]
    );

    return result.rows.map(row => ({ row: row.seat_row, number: row.seat_number }));
}

export async function listBookingSeats(bookingId, database = pool) {
    const result = await database.query(
        `SELECT
            r.id,
            r.seat_row,
            r.seat_number,
            r.price,
            r.ticket_type,
            r.discount_type,
            r.released_at,
            s.name AS status
         FROM reservations r
         JOIN reservation_statuses s ON s.id = r.status_id
         WHERE r.order_id = $1
         ORDER BY r.seat_row, r.seat_number`,
        [bookingId]
    );

    return result.rows.map(row => ({
        id: row.id,
        row: row.seat_row,
        number: row.seat_number,
        ticketType: row.ticket_type,
        discountType: row.discount_type,
        priceCents: Math.round(Number(row.price) * 100),
        status: row.status,
        releasedAt: row.released_at
    }));
}

export async function lockBookingCustomer(userId, database = pool) {
    const result = await database.query(
        `SELECT id
         FROM users
         WHERE id = $1
         FOR UPDATE`,
        [userId]
    );

    return result.rowCount === 1;
}

export async function countCustomerCommittedTickets(
    userId,
    now,
    database = pool
) {
    const result = await database.query(
        `SELECT COUNT(r.id)::INTEGER AS ticket_count
         FROM orders o
         JOIN order_statuses os ON os.id = o.status_id
         JOIN reservations r ON r.order_id = o.id
         LEFT JOIN screenings sc ON sc.id = o.screening_id
         WHERE o.user_id = $1
           AND r.released_at IS NULL
           AND (
               os.name = 'paid'
               OR os.name = 'pending_payment'
               OR (
                   os.name = 'held'
                   AND o.hold_expires_at > $2
               )
               OR (
                   os.name = 'reserved'
                   AND sc.start_time > $2 + INTERVAL '2 hours'
               )
           )`,
        [userId, now]
    );

    return result.rows[0].ticket_count;
}

export async function listCustomerBookings(
    userId,
    database = pool
) {
    const result = await database.query(
        `SELECT
            o.id,
            o.screening_id,
            o.amount_cents,
            o.currency,
            o.booking_mode,
            o.created_at,
            o.paid_at,
            o.hold_expires_at,
            o.payment_expires_at,
            os.name AS status,
            sc.start_time,
            m.title AS movie_title,
            t.name AS theatre_name,
            rm.name AS room_name
         FROM orders o
         JOIN order_statuses os ON os.id = o.status_id
         JOIN screenings sc ON sc.id = o.screening_id
         JOIN movies m ON m.id = sc.movie_id
         JOIN rooms rm ON rm.id = sc.room_id
         JOIN theatres t ON t.id = rm.theatre_id
         WHERE o.user_id = $1
         ORDER BY o.created_at DESC, o.id DESC
         LIMIT 100`,
        [userId]
    );

    const bookings = result.rows.map(row => ({
        bookingId: row.id,
        screeningId: row.screening_id,
        movieTitle: row.movie_title,
        theatreName: row.theatre_name,
        roomName: row.room_name,
        screeningStartTime: row.start_time,
        status: row.status,
        bookingMode: row.booking_mode,
        amountCents: row.amount_cents,
        currency: row.currency,
        createdAt: row.created_at,
        paidAt: row.paid_at,
        holdExpiresAt: row.hold_expires_at,
        paymentExpiresAt: row.payment_expires_at,
        tickets: []
    }));

    if (bookings.length === 0) {
        return bookings;
    }

    const bookingIds = bookings.map(booking => booking.bookingId);

    const seatResult = await database.query(
        `SELECT
            r.id,
            r.order_id,
            r.seat_row,
            r.seat_number,
            r.price,
            r.ticket_type,
            r.discount_type,
            r.released_at,
            rs.name AS status
         FROM reservations r
         JOIN reservation_statuses rs ON rs.id = r.status_id
         WHERE r.order_id = ANY($1::INTEGER[])
           AND rs.name <> 'moved'
         ORDER BY r.order_id, r.seat_row, r.seat_number`,
        [bookingIds]
    );

    const byId = new Map(
        bookings.map(booking => [booking.bookingId, booking])
    );

    for (const row of seatResult.rows) {
        byId.get(row.order_id).tickets.push({
            reservationId: row.id,
            row: row.seat_row,
            number: row.seat_number,
            ticketType: row.ticket_type,
            discountType: row.discount_type,
            priceCents: Math.round(Number(row.price) * 100),
            status: row.status,
            releasedAt: row.released_at
        });
    }

    return bookings;
}
