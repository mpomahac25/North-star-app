import { pool } from "../../db/pool.js";

export const BASE_TICKET_PRICE = 13.0;
export const PREMIERE_TICKET_PRICE = 14.95;
const WHEELCHAIR_CAPACITY = 10;

export const SCREENING_SELECT = `SELECT
    s.id,
    s.movie_id,
    m.title AS movie_title,
    r.id AS room_id,
    t.name AS theatre_name,
    t.city,
    r.name AS room_name,
    r.capacity,
    TO_CHAR(s.start_time AT TIME ZONE t.timezone, 'YYYY-MM-DD') AS date,
    TO_CHAR(s.start_time AT TIME ZONE t.timezone, 'HH24:MI') AS start_time,
    s.ticket_price,
    (s.start_time > CURRENT_TIMESTAMP) AS is_upcoming
 FROM screenings s
 JOIN movies m ON m.id = s.movie_id
 JOIN rooms r ON r.id = s.room_id
 JOIN theatres t ON t.id = r.theatre_id`;

export function mapScreeningRow(row) {
    const ticketPrice = Number(row.ticket_price);

    return {
        id: row.id,
        movieId: row.movie_id,
        movieTitle: row.movie_title,
        roomId: row.room_id,
        theatreName: row.theatre_name,
        city: row.city,
        roomName: row.room_name,
        capacity: row.capacity,
        date: row.date,
        startTime: row.start_time,
        ticketPrice,
        isFirstScreening: ticketPrice > BASE_TICKET_PRICE,
        isUpcoming: row.is_upcoming
    };
}

export function mapTheatreRow(row, rooms = []) {
    return {
        id: row.id,
        name: row.name,
        city: row.city,
        address: row.address,
        timezone: row.timezone,
        rooms,
    };
}

export function mapRoomRow(row) {
    return {
        id: row.id,
        theatreId: row.theatre_id,
        name: row.name,
        capacity: row.capacity,
    };
}

export function getScreeningCapacity(capacity) {
    return {
        capacity,
        wheelchairCapacity: WHEELCHAIR_CAPACITY,
        totalCapacity: capacity + WHEELCHAIR_CAPACITY,
    };
}

// A seat remains physically committed until the booking workflow releases it.
// This includes pending payments whose final Stripe outcome is not yet known.
export const ACTIVE_CUSTOMER_SEAT = `res.released_at IS NULL
    AND NOT (res.seat_row = 1 AND res.seat_number = 1)`;

export async function listActiveCustomerSeats(screeningId, database = pool) {
    const result = await database.query(
        `SELECT res.seat_row AS row, res.seat_number AS number
         FROM reservations res
         WHERE res.screening_id = $1
           AND ${ACTIVE_CUSTOMER_SEAT}`,
        [screeningId],
    );

    return result.rows;
}

export async function hasCustomerBookingHistory(screeningId, database = pool) {
    const result = await database.query(
        `WITH owner_reservation AS (
            SELECT res.id, res.order_id
            FROM reservations res
            JOIN orders o ON o.id = res.order_id
            JOIN users u ON u.id = o.user_id
            JOIN order_statuses os ON os.id = o.status_id
            JOIN reservation_statuses rs ON rs.id = res.status_id
            WHERE res.screening_id = $1
              AND res.seat_row = 1
              AND res.seat_number = 1
              AND res.price = 0
              AND res.released_at IS NULL
              AND u.username = 'owner'
              AND os.name = 'confirmed'
              AND rs.name = 'reserved'
              AND o.checkout_attempt_id IS NULL
              AND o.amount_cents IS NULL
              AND o.paid_at IS NULL
        )
        SELECT EXISTS (
            SELECT 1 FROM orders o
            WHERE o.screening_id = $1
              AND NOT EXISTS (
                  SELECT 1 FROM owner_reservation owner
                  WHERE owner.order_id = o.id
              )

            UNION ALL

            SELECT 1 FROM reservations res
            WHERE res.screening_id = $1
              AND NOT EXISTS (
                  SELECT 1 FROM owner_reservation owner
                  WHERE owner.id = res.id
              )
        ) AS has_history`,
        [screeningId],
    );

    return result.rows[0].has_history;
}
