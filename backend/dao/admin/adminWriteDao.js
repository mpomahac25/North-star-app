import { pool } from "../../db/pool.js";
import {
    ACTIVE_CUSTOMER_SEAT,
    BASE_TICKET_PRICE,
    PREMIERE_TICKET_PRICE,
    SCREENING_SELECT,
    hasCustomerBookingHistory,
    listActiveCustomerSeats,
    mapRoomRow,
    mapScreeningRow,
    mapTheatreRow,
} from "./adminScreeningData.js";

function isScreeningOverlapError(error) {
    return (
        error?.code === "23P01" &&
        error?.constraint === "screenings_room_occupancy_no_overlap"
    );
}

function isUniqueViolationError(error) {
    return error?.code === "23505";
}

async function resolveRoomAndWindow(
    client,
    { movieId, roomId, date, startTime },
) {
    const roomRes = await client.query(
        `SELECT
            r.id AS room_id,
            r.capacity AS room_capacity,
            t.timezone
         FROM rooms r
         JOIN theatres t ON t.id = r.theatre_id
         WHERE r.id = $1
         FOR SHARE OF r`,
        [roomId],
    );

    if (roomRes.rows.length === 0) {
        return { error: "ROOM_NOT_FOUND" };
    }

    const {
        room_id: resolvedRoomId,
        room_capacity: roomCapacity,
        timezone,
    } = roomRes.rows[0];

    const localTimestamp = `${date} ${startTime}:00`;

    const windowRes = await client.query(
        `SELECT
            ($1::timestamp AT TIME ZONE $2) AS start_ts,
            ($1::timestamp AT TIME ZONE $2)
                + (m.duration_minutes * INTERVAL '1 minute') AS end_ts
         FROM movies m
         WHERE m.id = $3`,
        [localTimestamp, timezone, movieId],
    );

    if (windowRes.rows.length === 0) {
        return { error: "MOVIE_NOT_FOUND" };
    }

    return {
        roomId: resolvedRoomId,
        roomCapacity,
        startTs: windowRes.rows[0].start_ts,
        endTs: windowRes.rows[0].end_ts,
    };
}

async function findScreeningById(client, screeningId) {
    const result = await client.query(
        `${SCREENING_SELECT}
         WHERE s.id = $1`,
        [screeningId],
    );

    return result.rows[0] ? mapScreeningRow(result.rows[0]) : null;
}

async function updatePremierePricing(client, movieId) {
    const screeningsRes = await client.query(
        `SELECT id, ticket_price
         FROM screenings
         WHERE movie_id = $1
         ORDER BY start_time ASC, id ASC`,
        [movieId],
    );

    const changes = screeningsRes.rows
        .map((screening, index) => ({
            id: screening.id,
            currentPrice: Number(screening.ticket_price),
            expectedPrice:
                index === 0
                    ? PREMIERE_TICKET_PRICE
                    : BASE_TICKET_PRICE,
        }))
        .filter(
            (screening) =>
                screening.currentPrice !== screening.expectedPrice,
        );

    // Screening locks are already held. Validate every affected screening
    // before applying any price changes.
    for (const screening of changes) {
        const committedSeats = await listActiveCustomerSeats(screening.id, client);

        if (committedSeats.length > 0) {
            return "PREMIERE_PRICE_LOCKED";
        }
    }

    for (const screening of changes) {
        await client.query(
            `UPDATE screenings
             SET ticket_price = $1
             WHERE id = $2`,
            [screening.expectedPrice, screening.id],
        );
    }

    return null;
}

async function lockMovieScheduling(client, movieIds) {
    const uniqueIds = [...new Set(movieIds)]
        .filter((id) => Number.isSafeInteger(id) && id > 0)
        .sort((a, b) => a - b);

    if (uniqueIds.length === 0) {
        return;
    }

    await client.query(
        `SELECT id
         FROM movies
         WHERE id = ANY($1::int[])
         ORDER BY id
         FOR UPDATE`,
        [uniqueIds],
    );

    // Match the booking workflow's screening lock order so that reservations
    // cannot be created between validation and a scheduling change.
    await client.query(
        `SELECT id
         FROM screenings
         WHERE movie_id = ANY($1::int[])
         ORDER BY id
         FOR UPDATE`,
        [uniqueIds],
    );
}

export async function insertAdminTheatre(
    { name, city, address, timezone = "Europe/Helsinki" },
    database = pool,
) {
    const client = await database.connect();

    try {
        await client.query("BEGIN");

        const duplicateRes = await client.query(
            `SELECT id
             FROM theatres
             WHERE LOWER(city) = LOWER($1) AND LOWER(name) = LOWER($2)
             LIMIT 1`,
            [city, name],
        );
        if (duplicateRes.rows.length > 0) {
            await client.query("ROLLBACK");
            return { error: "THEATRE_ALREADY_EXISTS" };
        }

        const insertRes = await client.query(
            `INSERT INTO theatres (name, city, address, timezone)
             VALUES ($1, $2, $3, $4)
             RETURNING id, name, city, address, timezone`,
            [name, city, address, timezone],
        );

        await client.query("COMMIT");
        return { theatre: mapTheatreRow(insertRes.rows[0], []) };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function updateAdminTheatreById(
    theatreId,
    { name, city, address, timezone = "Europe/Helsinki" },
    database = pool,
) {
    const client = await database.connect();

    try {
        await client.query("BEGIN");

        const existingRes = await client.query(
            `SELECT id FROM theatres WHERE id = $1`,
            [theatreId],
        );
        if (existingRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return { error: "THEATRE_NOT_FOUND" };
        }

        const duplicateRes = await client.query(
            `SELECT id
             FROM theatres
             WHERE id <> $1 AND LOWER(city) = LOWER($2) AND LOWER(name) = LOWER($3)
             LIMIT 1`,
            [theatreId, city, name],
        );
        if (duplicateRes.rows.length > 0) {
            await client.query("ROLLBACK");
            return { error: "THEATRE_ALREADY_EXISTS" };
        }

        const updateRes = await client.query(
            `UPDATE theatres
             SET name = $1, city = $2, address = $3, timezone = $4
             WHERE id = $5
             RETURNING id, name, city, address, timezone`,
            [name, city, address, timezone, theatreId],
        );

        const roomsRes = await client.query(
            `SELECT id, theatre_id, name, capacity
             FROM rooms
             WHERE theatre_id = $1
             ORDER BY name ASC, id ASC`,
            [theatreId],
        );

        await client.query("COMMIT");
        return {
            theatre: mapTheatreRow(updateRes.rows[0], roomsRes.rows.map(mapRoomRow)),
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function deleteAdminTheatreById(theatreId, database = pool) {
    const client = await database.connect();

    try {
        await client.query("BEGIN");

        const existingRes = await client.query(
            `SELECT id FROM theatres WHERE id = $1`,
            [theatreId],
        );
        if (existingRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return { error: "THEATRE_NOT_FOUND" };
        }

        const screeningsRes = await client.query(
            `SELECT EXISTS (
                SELECT 1
                FROM screenings s
                JOIN rooms r ON r.id = s.room_id
                WHERE r.theatre_id = $1
            ) AS has_screenings`,
            [theatreId],
        );
        if (screeningsRes.rows[0].has_screenings) {
            await client.query("ROLLBACK");
            return { error: "THEATRE_HAS_SCREENINGS" };
        }

        await client.query(`DELETE FROM rooms WHERE theatre_id = $1`, [theatreId]);
        await client.query(`DELETE FROM theatres WHERE id = $1`, [theatreId]);

        await client.query("COMMIT");
        return { deleted: true, id: theatreId };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function insertAdminRoom(theatreId, { name, capacity }, database = pool) {
    const client = await database.connect();

    try {
        await client.query("BEGIN");

        const theatreRes = await client.query(
            `SELECT id FROM theatres WHERE id = $1`,
            [theatreId],
        );
        if (theatreRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return { error: "THEATRE_NOT_FOUND" };
        }

        const dupRes = await client.query(
            `SELECT id
             FROM rooms
             WHERE theatre_id = $1 AND LOWER(name) = LOWER($2)
             LIMIT 1`,
            [theatreId, name],
        );
        if (dupRes.rows.length > 0) {
            await client.query("ROLLBACK");
            return { error: "ROOM_ALREADY_EXISTS" };
        }

        const insertRes = await client.query(
            `INSERT INTO rooms (theatre_id, name, capacity)
             VALUES ($1, $2, $3)
             RETURNING id, theatre_id, name, capacity`,
            [theatreId, name, capacity],
        );

        await client.query("COMMIT");
        return { room: mapRoomRow(insertRes.rows[0]) };
    } catch (error) {
        await client.query("ROLLBACK");
        if (isUniqueViolationError(error)) {
            return { error: "ROOM_ALREADY_EXISTS" };
        }
        throw error;
    } finally {
        client.release();
    }
}

export async function updateAdminRoomById(roomId, { name, capacity }, database = pool) {
    const client = await database.connect();

    try {
        await client.query("BEGIN");

        const existingRes = await client.query(
            `SELECT id, theatre_id, capacity
             FROM rooms
             WHERE id = $1
             FOR UPDATE`,
            [roomId],
        );
        if (existingRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return { error: "ROOM_NOT_FOUND" };
        }

        const { theatre_id: theatreId, capacity: previousCapacity } = existingRes.rows[0];

        const dupRes = await client.query(
            `SELECT id
             FROM rooms
             WHERE theatre_id = $1 AND id <> $2 AND LOWER(name) = LOWER($3)
             LIMIT 1`,
            [theatreId, roomId, name],
        );
        if (dupRes.rows.length > 0) {
            await client.query("ROLLBACK");
            return { error: "ROOM_ALREADY_EXISTS" };
        }

        if (capacity < previousCapacity) {
            await client.query(
                `SELECT id
                 FROM screenings
                 WHERE room_id = $1
                 ORDER BY id
                 FOR UPDATE`,
                [roomId],
            );

            const committed = await client.query(
                `SELECT EXISTS (
                    SELECT 1
                    FROM screenings s
                    JOIN reservations res ON res.screening_id = s.id
                    WHERE s.room_id = $1
                      AND res.seat_row > 0
                      AND ${ACTIVE_CUSTOMER_SEAT}
                 ) AS has_commitments`,
                [roomId],
            );

            // Ticket counts alone cannot prove that the assigned seats will
            // still exist in a smaller room. Do not shrink occupied layouts.
            if (committed.rows[0].has_commitments) {
                await client.query("ROLLBACK");
                return { error: "ROOM_CAPACITY_EXCEEDED" };
            }
        }

        const updateRes = await client.query(
            `UPDATE rooms
             SET name = $1, capacity = $2
             WHERE id = $3
             RETURNING id, theatre_id, name, capacity`,
            [name, capacity, roomId],
        );

        await client.query("COMMIT");
        return { room: mapRoomRow(updateRes.rows[0]) };
    } catch (error) {
        await client.query("ROLLBACK");
        if (isUniqueViolationError(error)) {
            return { error: "ROOM_ALREADY_EXISTS" };
        }
        throw error;
    } finally {
        client.release();
    }
}

export async function deleteAdminRoomById(roomId, database = pool) {
    const client = await database.connect();

    try {
        await client.query("BEGIN");

        const existingRes = await client.query(
            `SELECT id FROM rooms WHERE id = $1`,
            [roomId],
        );
        if (existingRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return { error: "ROOM_NOT_FOUND" };
        }

        const screeningsRes = await client.query(
            `SELECT EXISTS (
                SELECT 1 FROM screenings WHERE room_id = $1
            ) AS has_screenings`,
            [roomId],
        );
        if (screeningsRes.rows[0].has_screenings) {
            await client.query("ROLLBACK");
            return { error: "ROOM_HAS_SCREENINGS" };
        }

        await client.query(`DELETE FROM rooms WHERE id = $1`, [roomId]);
        await client.query("COMMIT");
        return { deleted: true, id: roomId };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function insertAdminScreening(data, database = pool) {
    const client = await database.connect();

    try {
        await client.query("BEGIN");

        const resolved = await resolveRoomAndWindow(client, data);
        if (resolved.error) {
            await client.query("ROLLBACK");
            return { error: resolved.error };
        }

        await lockMovieScheduling(client, [data.movieId]);

        const insertRes = await client.query(
            `INSERT INTO screenings (movie_id, room_id, start_time, end_time, ticket_price)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id`,
            [
                data.movieId,
                resolved.roomId,
                resolved.startTs,
                resolved.endTs,
                BASE_TICKET_PRICE,
            ],
        );

        const screeningId = insertRes.rows[0].id;

        const ownerRes = await client.query(
            `SELECT id
             FROM users
             WHERE username = 'owner'
               AND LOWER(email) = 'riotheaters@gmail.com'
               AND is_admin = TRUE
               AND email_verified = TRUE
             LIMIT 1`,
        );

        const orderStatusRes = await client.query(
            `SELECT id
             FROM order_statuses
             WHERE name = 'confirmed'
             LIMIT 1`,
        );

        const resStatusRes = await client.query(
            `SELECT id
             FROM reservation_statuses
             WHERE name = 'reserved'
             LIMIT 1`,
        );

        // A screening must never be created without the owner's reserved seat.
        if (
            ownerRes.rows.length === 0 ||
            orderStatusRes.rows.length === 0 ||
            resStatusRes.rows.length === 0
        ) {
            await client.query("ROLLBACK");
            return { error: "OWNER_SEAT_UNAVAILABLE" };
        }

        const orderRes = await client.query(
            `INSERT INTO orders (user_id, status_id)
             VALUES ($1, $2)
             RETURNING id`,
            [ownerRes.rows[0].id, orderStatusRes.rows[0].id],
        );

        await client.query(
            `INSERT INTO reservations (
                order_id,
                screening_id,
                seat_row,
                seat_number,
                status_id,
                price
            )
            VALUES ($1, $2, 1, 1, $3, 0.00)`,
            [orderRes.rows[0].id, screeningId, resStatusRes.rows[0].id],
        );

        const premiereError = await updatePremierePricing(
            client,
            data.movieId,
        );

        if (premiereError) {
            await client.query("ROLLBACK");
            return { error: premiereError };
        }

        const created = await findScreeningById(client, screeningId);
        await client.query("COMMIT");
        return { screening: created };
    } catch (error) {
        await client.query("ROLLBACK");

        if (isScreeningOverlapError(error)) {
            return { error: "SCREENING_OVERLAP" };
        }

        throw error;
    } finally {
        client.release();
    }
}

export async function updateAdminScreeningById(screeningId, data, database = pool) {
    const client = await database.connect();

    try {
        await client.query("BEGIN");

        const original = await findScreeningById(client, screeningId);
        if (!original) {
            await client.query("ROLLBACK");
            return { error: "SCREENING_NOT_FOUND" };
        }

        const resolved = await resolveRoomAndWindow(client, data);
        if (resolved.error) {
            await client.query("ROLLBACK");
            return { error: resolved.error };
        }

        await lockMovieScheduling(client, [original.movieId, data.movieId]);

        const existing = await findScreeningById(client, screeningId);
        if (!existing || existing.movieId !== original.movieId) {
            await client.query("ROLLBACK");
            return { error: "SCREENING_STATE_CHANGED" };
        }

        if (
            existing.movieId !== data.movieId &&
            await hasCustomerBookingHistory(screeningId, client)
        ) {
            await client.query("ROLLBACK");
            return { error: "SCREENING_HAS_SALES" };
        }

        if (resolved.roomCapacity < existing.capacity) {
            const committedSeats = await listActiveCustomerSeats(screeningId, client);

            if (committedSeats.some((seat) => seat.row > 0)) {
                await client.query("ROLLBACK");
                return { error: "ROOM_CAPACITY_EXCEEDED" };
            }
        }

        await client.query(
            `UPDATE screenings
             SET movie_id = $1,
                 room_id = $2,
                 start_time = $3,
                 end_time = $4
             WHERE id = $5`,
            [
                data.movieId,
                resolved.roomId,
                resolved.startTs,
                resolved.endTs,
                screeningId,
            ],
        );

        const affectedMovieIds = [
            ...new Set([existing.movieId, data.movieId]),
        ];

        for (const movieId of affectedMovieIds) {
            const premiereError = await updatePremierePricing(
                client,
                movieId,
            );

            if (premiereError) {
                await client.query("ROLLBACK");
                return { error: premiereError };
            }
        }

        const updated = await findScreeningById(client, screeningId);
        await client.query("COMMIT");
        return { screening: updated };
    } catch (error) {
        await client.query("ROLLBACK");

        if (isScreeningOverlapError(error)) {
            return { error: "SCREENING_OVERLAP" };
        }

        throw error;
    } finally {
        client.release();
    }
}

export async function deleteAdminScreeningById(screeningId, database = pool) {
    const client = await database.connect();

    try {
        await client.query("BEGIN");

        const original = await findScreeningById(client, screeningId);
        if (!original) {
            await client.query("ROLLBACK");
            return { error: "SCREENING_NOT_FOUND" };
        }

        await lockMovieScheduling(client, [original.movieId]);

        const existing = await findScreeningById(client, screeningId);
        if (!existing || existing.movieId !== original.movieId) {
            await client.query("ROLLBACK");
            return { error: "SCREENING_STATE_CHANGED" };
        }

        if (await hasCustomerBookingHistory(screeningId, client)) {
            await client.query("ROLLBACK");
            return { error: "SCREENING_HAS_SALES" };
        }

        const orderIdsRes = await client.query(
            `SELECT DISTINCT order_id FROM reservations WHERE screening_id = $1`,
            [screeningId],
        );
        const orderIds = orderIdsRes.rows.map((r) => r.order_id);

        await client.query(`DELETE FROM reservations WHERE screening_id = $1`, [screeningId]);

        if (orderIds.length > 0) {
            await client.query(
                `DELETE FROM orders
                 WHERE id = ANY($1::int[])
                   AND NOT EXISTS (
                       SELECT 1 FROM reservations r WHERE r.order_id = orders.id
                   )`,
                [orderIds],
            );
        }

        await client.query(`DELETE FROM screenings WHERE id = $1`, [screeningId]);

        const premiereError = await updatePremierePricing(
            client,
            existing.movieId,
        );

        if (premiereError) {
            await client.query("ROLLBACK");
            return { error: premiereError };
        }

        await client.query("COMMIT");
        return { deleted: true, id: screeningId };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
