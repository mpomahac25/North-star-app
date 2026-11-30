import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, jest, test } from "@jest/globals";

const databaseUrl = process.env.DB_TEST_URL;

if (!databaseUrl) {
    throw new Error("DB_TEST_URL is required to run PostgreSQL integration tests.");
}

const { Pool } = pg;

const schemaName = `admin_test_${randomUUID().replaceAll("-", "")}`;

const adminPool = new Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5000,
});

const databasePool = new Pool({
    connectionString: databaseUrl,
    options: `-c search_path=${schemaName}`,
    connectionTimeoutMillis: 5000,
});

jest.unstable_mockModule("../../db/pool.js", () => ({
    pool: databasePool,
}));

const { listAdminSales, listAdminScreenings, listAdminTheatres } =
    await import("../../dao/admin/adminReadDao.js");

const {
    deleteAdminRoomById,
    deleteAdminScreeningById,
    deleteAdminTheatreById,
    insertAdminRoom,
    insertAdminScreening,
    insertAdminTheatre,
    updateAdminRoomById,
    updateAdminScreeningById,
    updateAdminTheatreById,
} = await import("../../dao/admin/adminWriteDao.js");

function futureIsoDate(daysAhead = 30) {
    const date = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
    return date.toISOString().slice(0, 10);
}

describe("Admin PostgreSQL integration tests", () => {
    let testMovieId;
    let roomIds = {};
    let schemaCreated = false;
    const createdScreeningIds = [];
    const createdOrderIds = [];

    beforeAll(async () => {
        await adminPool.query(`CREATE SCHEMA "${schemaName}"`);
        schemaCreated = true;

        const migrationsPath = fileURLToPath(new URL("../../../db/migrations/", import.meta.url));

        const migrationFiles = (await readdir(migrationsPath))
            .filter((file) => /^V\d+__.*\.sql$/.test(file))
            .sort();

        if (migrationFiles.length === 0) {
            throw new Error("No database migration files were found.");
        }

        const client = await databasePool.connect();
        try {
            for (const file of migrationFiles) {
                const migrationSql = await readFile(path.join(migrationsPath, file), "utf8");
                await client.query(migrationSql);
            }

            await client.query(`
                INSERT INTO theatres (id, name, city, address, timezone) VALUES
                    (1, 'Rio Cinema Oulu', 'Oulu', 'Hallituskatu 11', 'Europe/Helsinki'),
                    (2, 'Rio Cinema Tampere', 'Tampere', 'Hämeenkatu 14', 'Europe/Helsinki')
                ON CONFLICT DO NOTHING;

                SELECT setval(pg_get_serial_sequence('theatres', 'id'), COALESCE((SELECT MAX(id) FROM theatres), 1), true);

                INSERT INTO rooms (theatre_id, name, capacity)
                SELECT t.id, r.name, r.capacity
                FROM theatres t
                CROSS JOIN (VALUES ('Room 1', 100), ('Room 2', 200)) AS r(name, capacity)
                WHERE LOWER(t.city) IN ('oulu', 'tampere')
                  AND NOT EXISTS (
                      SELECT 1 FROM rooms existing
                      WHERE existing.theatre_id = t.id AND existing.name = r.name
                  );

                INSERT INTO users (
                    username,
                    email,
                    password_hash,
                    email_verified,
                    is_admin
                )
                VALUES (
                    'owner',
                    'owner@riocinema.fi',
                    NULL,
                    TRUE,
                    TRUE
                )
                ON CONFLICT DO NOTHING;

                INSERT INTO order_statuses (name) VALUES ('confirmed')
                ON CONFLICT DO NOTHING;

                INSERT INTO reservation_statuses (name) VALUES ('reserved'), ('cancelled')
                ON CONFLICT DO NOTHING;
            `);
        } finally {
            client.release();
        }

        const movieRes = await databasePool.query(
            `INSERT INTO movies (imdb_id, title, duration_minutes)
             VALUES ('tt9988771', '[TEST] Rio Admin Integration Movie', 120)
             ON CONFLICT (imdb_id)
             DO UPDATE SET title = EXCLUDED.title, duration_minutes = EXCLUDED.duration_minutes
             RETURNING id`,
        );
        testMovieId = movieRes.rows[0].id;

        const seededTheatres = await listAdminTheatres(databasePool);

        for (const theatre of seededTheatres) {
            for (const room of theatre.rooms) {
                roomIds[`${theatre.city}:${room.name}`] = room.id;
            }
        }

        expect(roomIds["Oulu:Room 1"]).toEqual(expect.any(Number));
        expect(roomIds["Oulu:Room 2"]).toEqual(expect.any(Number));
        expect(roomIds["Tampere:Room 1"]).toEqual(expect.any(Number));
        expect(roomIds["Tampere:Room 2"]).toEqual(expect.any(Number));
    }, 30000);

    afterEach(async () => {
        if (createdOrderIds.length > 0) {
            await databasePool.query(`DELETE FROM reservations WHERE order_id = ANY($1::int[])`, [
                createdOrderIds,
            ]);
            await databasePool.query(`DELETE FROM orders WHERE id = ANY($1::int[])`, [
                createdOrderIds,
            ]);
            createdOrderIds.length = 0;
        }

        if (createdScreeningIds.length > 0) {
            const ownerOrdersRes = await databasePool.query(
                `SELECT DISTINCT order_id FROM reservations WHERE screening_id = ANY($1::int[])`,
                [createdScreeningIds],
            );
            const ownerOrderIds = ownerOrdersRes.rows.map((r) => r.order_id);

            await databasePool.query(
                `DELETE FROM reservations WHERE screening_id = ANY($1::int[])`,
                [createdScreeningIds],
            );
            if (ownerOrderIds.length > 0) {
                await databasePool.query(`DELETE FROM orders WHERE id = ANY($1::int[])`, [
                    ownerOrderIds,
                ]);
            }
            await databasePool.query(`DELETE FROM screenings WHERE id = ANY($1::int[])`, [
                createdScreeningIds,
            ]);
            createdScreeningIds.length = 0;
        }
    });

    afterAll(async () => {
        try {
            if (schemaCreated) {
                await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
            }
        } finally {
            await databasePool.end();
            await adminPool.end();
        }
    });

    test.each([
        [
            "owner account",
            "UPDATE users SET username = 'owner_hidden' WHERE username = 'owner'",
            "UPDATE users SET username = 'owner' WHERE username = 'owner_hidden'",
        ],
        [
            "owner administrative privileges",
            "UPDATE users SET is_admin = FALSE WHERE username = 'owner'",
            "UPDATE users SET is_admin = TRUE WHERE username = 'owner'",
        ],
        [
            "confirmed order status",
            "UPDATE order_statuses SET name = 'confirmed_hidden' WHERE name = 'confirmed'",
            "UPDATE order_statuses SET name = 'confirmed' WHERE name = 'confirmed_hidden'",
        ],
        [
            "reserved reservation status",
            "UPDATE reservation_statuses SET name = 'reserved_hidden' WHERE name = 'reserved'",
            "UPDATE reservation_statuses SET name = 'reserved' WHERE name = 'reserved_hidden'",
        ],
    ])(
        "does not create a screening when %s is unavailable",
        async (scenario, disableSql, restoreSql) => {
            const before = await databasePool.query(
                "SELECT COUNT(*)::int AS count FROM screenings",
            );

            await databasePool.query(disableSql);

            try {
                const result = await insertAdminScreening(
                    {
                        movieId: testMovieId,
                        roomId: roomIds["Oulu:Room 1"],
                        date: futureIsoDate(60),
                        startTime: "18:00",
                    },
                    databasePool,
                );

                expect(result).toEqual({
                    error: "OWNER_SEAT_UNAVAILABLE",
                });

                const after = await databasePool.query(
                    "SELECT COUNT(*)::int AS count FROM screenings",
                );

                expect(after.rows[0].count).toBe(before.rows[0].count);
            } finally {
                await databasePool.query(restoreSql);
            }
        },
    );

    test("insertAdminScreening persists screening, reserves Seat #1 for owner, and excludes it from sales", async () => {
        const screeningDate = futureIsoDate(31);

        const result = await insertAdminScreening(
            {
                movieId: testMovieId,
                roomId: roomIds["Oulu:Room 1"],
                date: screeningDate,
                startTime: "18:00",
            },
            databasePool,
        );

        expect(result.error).toBeUndefined();
        expect(result.screening).toMatchObject({
            movieId: testMovieId,
            movieTitle: "[TEST] Rio Admin Integration Movie",
            roomId: roomIds["Oulu:Room 1"],
            theatreName: "Rio Cinema Oulu",
            city: "Oulu",
            roomName: "Room 1",
            capacity: 100,
            date: screeningDate,
            startTime: "18:00",
            ticketPrice: 14.95,
            isFirstScreening: true,
        });
        createdScreeningIds.push(result.screening.id);

        const ownerSeatRes = await databasePool.query(
            `SELECT res.seat_row, res.seat_number, res.price, u.username
             FROM reservations res
             JOIN orders o ON o.id = res.order_id
             JOIN users u ON u.id = o.user_id
             WHERE res.screening_id = $1`,
            [result.screening.id],
        );
        expect(ownerSeatRes.rows).toEqual([
            { seat_row: 1, seat_number: 1, price: "0.00", username: "owner" },
        ]);

        const sales = await listAdminSales(databasePool);
        const createdSaleRow = sales.find((row) => row.id === result.screening.id);
        expect(createdSaleRow).toMatchObject({
            id: result.screening.id,
            seatsSold: 0,
            revenue: 0,
        });
    });

    test("insertAdminScreening applies +15% premiere automatically on first screening and standard price after", async () => {
        const screeningDate = futureIsoDate(31);

        const result = await insertAdminScreening(
            {
                movieId: testMovieId,
                roomId: roomIds["Oulu:Room 1"],
                date: screeningDate,
                startTime: "18:00",
            },
            databasePool,
        );

        expect(result.error).toBeUndefined();
        expect(result.screening).toMatchObject({
            movieId: testMovieId,
            movieTitle: "[TEST] Rio Admin Integration Movie",
            city: "Oulu",
            roomName: "Room 1",
            capacity: 100,
            date: screeningDate,
            startTime: "18:00",
            ticketPrice: 14.95,
            isFirstScreening: true,
        });
        createdScreeningIds.push(result.screening.id);

        const second = await insertAdminScreening(
            {
                movieId: testMovieId,
                roomId: roomIds["Tampere:Room 2"],
                date: screeningDate,
                startTime: "19:00",
            },
            databasePool,
        );
        expect(second.screening).toMatchObject({
            ticketPrice: 13.0,
            isFirstScreening: false,
        });
        createdScreeningIds.push(second.screening.id);
    });

    test("insertAdminScreening enforces room occupancy and allows adjacent occupancy windows or other rooms", async () => {
        const screeningDate = futureIsoDate(32);

        const first = await insertAdminScreening(
            {
                movieId: testMovieId,
                roomId: roomIds["Tampere:Room 1"],
                date: screeningDate,
                startTime: "16:00",
            },
            databasePool,
        );
        createdScreeningIds.push(first.screening.id);

        const overlap = await insertAdminScreening(
            {
                movieId: testMovieId,
                roomId: roomIds["Tampere:Room 1"],
                date: screeningDate,
                startTime: "17:30",
            },
            databasePool,
        );
        expect(overlap).toEqual({ error: "SCREENING_OVERLAP" });

        const insufficientTurnaround = await insertAdminScreening(
            {
                movieId: testMovieId,
                roomId: roomIds["Tampere:Room 1"],
                date: screeningDate,
                startTime: "18:44",
            },
            databasePool,
        );
        expect(insufficientTurnaround).toEqual({
            error: "SCREENING_OVERLAP",
        });

        const nextAvailable = await insertAdminScreening(
            {
                movieId: testMovieId,
                roomId: roomIds["Tampere:Room 1"],
                date: screeningDate,
                startTime: "18:45",
            },
            databasePool,
        );
        expect(nextAvailable.error).toBeUndefined();
        createdScreeningIds.push(nextAvailable.screening.id);

        const otherRoom = await insertAdminScreening(
            {
                movieId: testMovieId,
                roomId: roomIds["Tampere:Room 2"],
                date: screeningDate,
                startTime: "16:30",
            },
            databasePool,
        );
        expect(otherRoom.error).toBeUndefined();
        createdScreeningIds.push(otherRoom.screening.id);
    });

    test("uses the correct room when two theatres in the same city have identical room names", async () => {
        const createdTheatre = await insertAdminTheatre(
            {
                name: "Rio Cinema Oulu Central",
                city: "Oulu",
                address: "Testikatu 25",
            },
            databasePool,
        );

        const theatreId = createdTheatre.theatre.id;

        let newRoomId = null;
        let screeningId = null;

        try {
            const createdRoom = await insertAdminRoom(
                theatreId,
                {
                    name: "Room 1",
                    capacity: 150,
                },
                databasePool,
            );

            newRoomId = createdRoom.room.id;

            // Both rooms have the same city and name.
            expect(newRoomId).not.toBe(roomIds["Oulu:Room 1"]);

            // Create a screening in the second theatre.
            const created = await insertAdminScreening(
                {
                    movieId: testMovieId,
                    roomId: newRoomId,
                    date: futureIsoDate(50),
                    startTime: "18:00",
                },
                databasePool,
            );

            expect(created.error).toBeUndefined();

            screeningId = created.screening.id;
            createdScreeningIds.push(screeningId);

            expect(created.screening).toMatchObject({
                roomId: newRoomId,
                theatreName: "Rio Cinema Oulu Central",
                city: "Oulu",
                roomName: "Room 1",
                capacity: 150,
            });

            // Verify the actual database relationship.
            const stored = await databasePool.query(
                `SELECT room_id
             FROM screenings
             WHERE id = $1`,
                [screeningId],
            );

            expect(stored.rows[0].room_id).toBe(newRoomId);

            // Move the screening to Room 1 in the original theatre.
            const originalRoomId = roomIds["Oulu:Room 1"];

            const updated = await updateAdminScreeningById(
                screeningId,
                {
                    movieId: testMovieId,
                    roomId: originalRoomId,
                    date: futureIsoDate(50),
                    startTime: "18:00",
                },
                databasePool,
            );

            expect(updated.error).toBeUndefined();

            expect(updated.screening).toMatchObject({
                roomId: originalRoomId,
                theatreName: "Rio Cinema Oulu",
                city: "Oulu",
                roomName: "Room 1",
                capacity: 100,
            });

            const storedAfterUpdate = await databasePool.query(
                `SELECT room_id
             FROM screenings
             WHERE id = $1`,
                [screeningId],
            );

            expect(storedAfterUpdate.rows[0].room_id).toBe(originalRoomId);
        } finally {
            if (screeningId !== null) {
                await deleteAdminScreeningById(
                    screeningId,
                    databasePool,
                );

                const index = createdScreeningIds.indexOf(screeningId);

                if (index !== -1) {
                    createdScreeningIds.splice(index, 1);
                }
            }

            if (newRoomId !== null) {
                await deleteAdminRoomById(
                    newRoomId,
                    databasePool,
                );
            }

            await deleteAdminTheatreById(
                theatreId,
                databasePool,
            );
        }
    });

    test("updateAdminScreeningById updates screening, enforces room capacity, and enforces sales protection", async () => {
        const screeningDate = futureIsoDate(33);

        const created = await insertAdminScreening(
            {
                movieId: testMovieId,
                roomId: roomIds["Oulu:Room 2"],
                date: screeningDate,
                startTime: "15:00",
            },
            databasePool,
        );
        const screeningId = created.screening.id;
        createdScreeningIds.push(screeningId);

        const updated = await updateAdminScreeningById(
            screeningId,
            {
                movieId: testMovieId,
                roomId: roomIds["Oulu:Room 2"],
                date: screeningDate,
                startTime: "15:30",
            },
            databasePool,
        );
        expect(updated.screening).toMatchObject({
            id: screeningId,
            startTime: "15:30",
            ticketPrice: 14.95,
            isFirstScreening: true,
        });

        const ownerRes = await databasePool.query(
            `SELECT id FROM users WHERE username = 'owner' LIMIT 1`,
        );
        const confirmedRes = await databasePool.query(
            `SELECT id FROM order_statuses WHERE name = 'confirmed' LIMIT 1`,
        );
        const reservedRes = await databasePool.query(
            `SELECT id FROM reservation_statuses WHERE name = 'reserved' LIMIT 1`,
        );
        const cancelledRes = await databasePool.query(
            `SELECT id FROM reservation_statuses WHERE name = 'cancelled' LIMIT 1`,
        );

        const orderRes = await databasePool.query(
            `INSERT INTO orders (user_id, status_id) VALUES ($1, $2) RETURNING id`,
            [ownerRes.rows[0].id, confirmedRes.rows[0].id],
        );
        const orderId = orderRes.rows[0].id;
        createdOrderIds.push(orderId);

        await databasePool.query(
            `INSERT INTO reservations (order_id, screening_id, seat_row, seat_number, status_id, price)
             VALUES
               ($1, $2, 3, 4, $3, 14.95),
               ($1, $2, 3, 5, $4, 14.95)`,
            [orderId, screeningId, reservedRes.rows[0].id, cancelledRes.rows[0].id],
        );

        const salesWithCustomer = await listAdminSales(databasePool);
        const rowWithSale = salesWithCustomer.find((r) => r.id === screeningId);
        expect(rowWithSale).toMatchObject({
            seatsSold: 1,
            revenue: 14.95,
        });

        const blockedDelete = await deleteAdminScreeningById(screeningId, databasePool);
        expect(blockedDelete).toEqual({ error: "SCREENING_HAS_SALES" });

        await databasePool.query(`DELETE FROM reservations WHERE order_id = $1`, [orderId]);

        await databasePool.query(
            `INSERT INTO reservations (order_id, screening_id, seat_row, seat_number, status_id, price)
             SELECT $1, $2, 2 + (g / 20), 1 + (g % 20), $3, 14.95
             FROM generate_series(0, 104) AS g`,
            [orderId, screeningId, reservedRes.rows[0].id],
        );

        const blockedMove = await updateAdminScreeningById(
            screeningId,
            {
                movieId: testMovieId,
                roomId: roomIds["Oulu:Room 1"],
                date: screeningDate,
                startTime: "15:30",
            },
            databasePool,
        );
        expect(blockedMove).toEqual({ error: "ROOM_CAPACITY_EXCEEDED" });

        await databasePool.query(`DELETE FROM reservations WHERE order_id = $1`, [orderId]);
        await databasePool.query(`DELETE FROM orders WHERE id = $1`, [orderId]);
        createdOrderIds.length = 0;

        const deleted = await deleteAdminScreeningById(screeningId, databasePool);
        expect(deleted).toEqual({ deleted: true, id: screeningId });

        const remaining = await listAdminScreenings(databasePool);
        expect(remaining.some((s) => s.id === screeningId)).toBe(false);
    });

    test("concurrent screening creation allows only one request", async () => {
        const screeningDate = futureIsoDate(34);

        const payload = {
            movieId: testMovieId,
            roomId: roomIds["Oulu:Room 1"],
            date: screeningDate,
            startTime: "18:00",
        };

        const results = await Promise.all([
            insertAdminScreening(payload, databasePool),
            insertAdminScreening(payload, databasePool),
        ]);

        const created = results.filter((result) => result.screening);
        const conflicts = results.filter((result) => result.error === "SCREENING_OVERLAP");

        expect(created).toHaveLength(1);
        expect(conflicts).toHaveLength(1);

        createdScreeningIds.push(...created.map((result) => result.screening.id));
    });

    test("supports theatre and room CRUD from an empty database and protects active screenings", async () => {
        const createdTheatre = await insertAdminTheatre(
            {
                name: "Rio Jyväskylä",
                city: "Jyväskylä",
                address: "Kauppakatu 10",
            },
            databasePool,
        );
        expect(createdTheatre.theatre).toMatchObject({
            name: "Rio Jyväskylä",
            city: "Jyväskylä",
        });

        const theatreId = createdTheatre.theatre.id;
        const createdRoom = await insertAdminRoom(
            theatreId,
            { name: "Studio A", capacity: 60 },
            databasePool,
        );
        expect(createdRoom.room).toMatchObject({
            theatreId,
            name: "Studio A",
            capacity: 60,
        });

        const roomId = createdRoom.room.id;
        const theatresList = await listAdminTheatres(databasePool);
        expect(theatresList.some((t) => t.id === theatreId && t.rooms.length === 1)).toBe(true);

        const scheduled = await insertAdminScreening(
            {
                movieId: testMovieId,
                roomId,
                date: futureIsoDate(45),
                startTime: "18:00",
            },
            databasePool,
        );
        expect(scheduled.screening.city).toBe("Jyväskylä");
        createdScreeningIds.push(scheduled.screening.id);

        const blockedRoomDelete = await deleteAdminRoomById(roomId, databasePool);
        expect(blockedRoomDelete).toEqual({ error: "ROOM_HAS_SCREENINGS" });

        const blockedTheatreDelete = await deleteAdminTheatreById(theatreId, databasePool);
        expect(blockedTheatreDelete).toEqual({ error: "THEATRE_HAS_SCREENINGS" });

        const updatedRoom = await updateAdminRoomById(
            roomId,
            { name: "Studio A+", capacity: 80 },
            databasePool,
        );
        expect(updatedRoom.room.capacity).toBe(80);

        const updatedTheatre = await updateAdminTheatreById(
            theatreId,
            {
                name: "Rio Jyväskylä Center",
                city: "Jyväskylä",
                address: "Kauppakatu 12",
            },
            databasePool,
        );
        expect(updatedTheatre.theatre.name).toBe("Rio Jyväskylä Center");

        await deleteAdminScreeningById(scheduled.screening.id, databasePool);
        const index = createdScreeningIds.indexOf(scheduled.screening.id);
        if (index !== -1) createdScreeningIds.splice(index, 1);

        expect(await deleteAdminRoomById(roomId, databasePool)).toEqual({
            deleted: true,
            id: roomId,
        });
        expect(await deleteAdminTheatreById(theatreId, databasePool)).toEqual({
            deleted: true,
            id: theatreId,
        });
    });
});
