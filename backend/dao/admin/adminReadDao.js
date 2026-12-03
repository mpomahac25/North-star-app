import { pool } from "../../db/pool.js";
import {
    ACTIVE_CUSTOMER_SEAT,
    getScreeningCapacity,
    mapRoomRow,
    mapScreeningRow,
    mapTheatreRow,
    SCREENING_SELECT,
} from "./adminScreeningData.js";

export async function listAdminSales(database = pool) {
    const result = await database.query(
        `SELECT
            s.id,
            s.movie_id,
            m.title AS movie_title,
            t.city,
            r.name AS room_name,
            r.capacity,
            TO_CHAR(s.start_time AT TIME ZONE t.timezone, 'YYYY-MM-DD') AS date,
            TO_CHAR(s.start_time AT TIME ZONE t.timezone, 'HH24:MI') AS showtime,
            s.ticket_price,
            COUNT(res.id) FILTER (
                WHERE rs.name = 'paid' AND os.name = 'paid'
            )::INTEGER AS seats_sold,
            COALESCE(
                SUM(res.price) FILTER (
                    WHERE rs.name = 'paid' AND os.name = 'paid'
                ),
                0
            )::NUMERIC(12, 2) AS revenue
         FROM screenings s
         JOIN movies m ON m.id = s.movie_id
         JOIN rooms r ON r.id = s.room_id
         JOIN theatres t ON t.id = r.theatre_id
         LEFT JOIN reservations res
            ON res.screening_id = s.id
           AND ${ACTIVE_CUSTOMER_SEAT}
         LEFT JOIN reservation_statuses rs ON rs.id = res.status_id
         LEFT JOIN orders o ON o.id = res.order_id
         LEFT JOIN order_statuses os ON os.id = o.status_id
         GROUP BY s.id, m.title, t.city, r.name, r.capacity, t.timezone, s.start_time, s.ticket_price
         ORDER BY s.start_time ASC, s.id ASC`,
    );

    return result.rows.map((row) => ({
        id: row.id,
        movieId: row.movie_id,
        movieTitle: row.movie_title,
        city: row.city,
        roomName: row.room_name,
        ...getScreeningCapacity(row.capacity),
        date: row.date,
        showtime: row.showtime,
        ticketPrice: Number(row.ticket_price),
        seatsSold: row.seats_sold,
        revenue: Number(row.revenue),
    }));
}

export async function listAdminScreenings(database = pool) {
    const result = await database.query(
        `${SCREENING_SELECT}
         ORDER BY s.start_time ASC, s.id ASC`,
    );

    return result.rows.map(mapScreeningRow);
}

export async function listAdminTheatres(database = pool) {
    const theatresRes = await database.query(
        `SELECT id, name, city, address, timezone
         FROM theatres
         ORDER BY city ASC, name ASC, id ASC`,
    );

    const roomsRes = await database.query(
        `SELECT id, theatre_id, name, capacity
         FROM rooms
         ORDER BY name ASC, id ASC`,
    );

    const roomsByTheatreId = new Map();
    for (const row of roomsRes.rows) {
        const list = roomsByTheatreId.get(row.theatre_id) || [];
        list.push(mapRoomRow(row));
        roomsByTheatreId.set(row.theatre_id, list);
    }

    return theatresRes.rows.map((row) =>
        mapTheatreRow(row, roomsByTheatreId.get(row.id) || []),
    );
}
