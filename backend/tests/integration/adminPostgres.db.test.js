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
const { listCustomerBookings } = await import("../../dao/booking/bookingReadDao.js");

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

    async function createPricingTestScreening(movieId, roomId, date, startTime) {
        const result = await insertAdminScreening(
            {
                movieId,
                roomId,
                date,
                startTime,
            },
            databasePool,
        );

        expect(result.error).toBeUndefined();
        expect(result.screening).toBeDefined();

        createdScreeningIds.push(result.screening.id);

        return result.screening;
    }

    async function getScreeningPrice(screeningId) {
        const screenings = await listAdminScreenings(databasePool);

        const screening = screenings.find(
            (item) => item.id === screeningId,
        );

        expect(screening).toBeDefined();

        return screening.ticketPrice;
    }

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

    test("premiere pricing follows chronological order after creating, editing, and deleting screenings", async () => {
        const screeningDate = futureIsoDate(40);

        // Create a screening at 20:00.
        // Since it is currently the only screening, it is the premiere.
        const firstCreated = await createPricingTestScreening(
            testMovieId,
            roomIds["Oulu:Room 1"],
            screeningDate,
            "20:00",
        );

        expect(firstCreated.ticketPrice).toBe(14.95);
        expect(await getScreeningPrice(firstCreated.id)).toBe(14.95);

        // Create a later screening at 22:00.
        // It should receive the standard price.
        const secondCreated = await createPricingTestScreening(
            testMovieId,
            roomIds["Tampere:Room 2"],
            screeningDate,
            "22:00",
        );

        expect(secondCreated.ticketPrice).toBe(13.0);

        // Now create an EARLIER screening at 18:00.
        // The premiere surcharge should move to this screening.
        const earliest = await createPricingTestScreening(
            testMovieId,
            roomIds["Oulu:Room 2"],
            screeningDate,
            "18:00",
        );

        expect(earliest.ticketPrice).toBe(14.95);

        // The previously created premiere must be repriced.
        expect(await getScreeningPrice(firstCreated.id)).toBe(13.0);
        expect(await getScreeningPrice(secondCreated.id)).toBe(13.0);

        // Move the 18:00 premiere to 23:00.
        // The 20:00 screening should become the premiere again.
        const updated = await updateAdminScreeningById(
            earliest.id,
            {
                movieId: testMovieId,
                roomId: roomIds["Oulu:Room 2"],
                date: screeningDate,
                startTime: "23:00",
            },
            databasePool,
        );

        expect(updated.error).toBeUndefined();
        expect(updated.screening.ticketPrice).toBe(13.0);

        expect(await getScreeningPrice(firstCreated.id)).toBe(14.95);
        expect(await getScreeningPrice(secondCreated.id)).toBe(13.0);
        expect(await getScreeningPrice(earliest.id)).toBe(13.0);

        // Delete the 20:00 premiere.
        // The 22:00 screening should become the new premiere.
        const deleted = await deleteAdminScreeningById(
            firstCreated.id,
            databasePool,
        );

        expect(deleted).toEqual({
            deleted: true,
            id: firstCreated.id,
        });

        expect(await getScreeningPrice(secondCreated.id)).toBe(14.95);
        expect(await getScreeningPrice(earliest.id)).toBe(13.0);

        // Remove the deleted screening from automatic cleanup tracking.
        const index = createdScreeningIds.indexOf(firstCreated.id);

        if (index !== -1) {
            createdScreeningIds.splice(index, 1);
        }
    });

    test("rejects premiere repricing when affected screenings have customer reservations", async () => {
        const screeningDate = futureIsoDate(45);

        const premiere = await createPricingTestScreening(
            testMovieId,
            roomIds["Oulu:Room 1"],
            screeningDate,
            "18:00",
        );

        const laterScreening = await createPricingTestScreening(
            testMovieId,
            roomIds["Tampere:Room 2"],
            screeningDate,
            "21:00",
        );

        expect(await getScreeningPrice(premiere.id)).toBe(14.95);
        expect(await getScreeningPrice(laterScreening.id)).toBe(13.0);

        // Create a test customer.
        const suffix = randomUUID().replaceAll("-", "").slice(0, 12);

        const customerRes = await databasePool.query(
            `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, $3)
         RETURNING id`,
            [
                `pricing_${suffix}`,
                `pricing_${suffix}@example.test`,
                "test-password-hash",
            ],
        );

        const customerId = customerRes.rows[0].id;

        // Create a confirmed order for the customer.
        const orderRes = await databasePool.query(
            `INSERT INTO orders (user_id, status_id)
         SELECT $1, id
         FROM order_statuses
         WHERE name = 'confirmed'
         RETURNING id`,
            [customerId],
        );

        const orderId = orderRes.rows[0].id;
        createdOrderIds.push(orderId);

        // Reserve a customer seat in the premiere screening.
        await databasePool.query(
            `INSERT INTO reservations (
            order_id,
            screening_id,
            seat_row,
            seat_number,
            status_id,
            price
         )
         SELECT $1, $2, 2, 1, id, 14.95
         FROM reservation_statuses
         WHERE name = 'reserved'`,
            [orderId, premiere.id],
        );

        // Attempt to create an earlier screening.
        // This would reduce the existing premiere price.
        const blockedCreation = await insertAdminScreening(
            {
                movieId: testMovieId,
                roomId: roomIds["Oulu:Room 2"],
                date: screeningDate,
                startTime: "16:00",
            },
            databasePool,
        );

        expect(blockedCreation).toEqual({
            error: "PREMIERE_PRICE_LOCKED",
        });

        // The transaction must have rolled back.
        const screeningsAfterFailure = await listAdminScreenings(databasePool);

        expect(
            screeningsAfterFailure.filter(
                (screening) => screening.movieId === testMovieId,
            ),
        ).toHaveLength(2);

        expect(await getScreeningPrice(premiere.id)).toBe(14.95);
        expect(await getScreeningPrice(laterScreening.id)).toBe(13.0);

        // Attempt to move the premiere after the second screening.
        const blockedUpdate = await updateAdminScreeningById(
            premiere.id,
            {
                movieId: testMovieId,
                roomId: roomIds["Oulu:Room 1"],
                date: screeningDate,
                startTime: "23:00",
            },
            databasePool,
        );

        expect(blockedUpdate).toEqual({
            error: "PREMIERE_PRICE_LOCKED",
        });

        // The original screening must remain unchanged.
        const screeningsAfterUpdate = await listAdminScreenings(databasePool);

        const unchangedPremiere = screeningsAfterUpdate.find(
            (screening) => screening.id === premiere.id,
        );

        expect(unchangedPremiere.startTime).toBe("18:00");
        expect(unchangedPremiere.ticketPrice).toBe(14.95);

        // Remove the first customer reservation.
        await databasePool.query(
            `DELETE FROM reservations WHERE order_id = $1`,
            [orderId],
        );

        // Reserve a customer seat in the later, standard-price screening.
        await databasePool.query(
            `INSERT INTO reservations (
            order_id,
            screening_id,
            seat_row,
            seat_number,
            status_id,
            price
         )
         SELECT $1, $2, 2, 1, id, 13.00
         FROM reservation_statuses
         WHERE name = 'reserved'`,
            [orderId, laterScreening.id],
        );

        // The original premiere has no customer reservations.
        // However, deleting it would increase the price of a
        // different screening that already has a customer reservation.
        const blockedDeletion = await deleteAdminScreeningById(
            premiere.id,
            databasePool,
        );

        expect(blockedDeletion).toEqual({
            error: "PREMIERE_PRICE_LOCKED",
        });

        // Verify that both screenings still exist with unchanged prices.
        expect(await getScreeningPrice(premiere.id)).toBe(14.95);
        expect(await getScreeningPrice(laterScreening.id)).toBe(13.0);
    });

    test("recalculates premiere pricing for both movies when a screening changes movies", async () => {
        const screeningDate = futureIsoDate(50);

        // Create a second movie for this test.
        const secondMovieRes = await databasePool.query(
            `INSERT INTO movies (imdb_id, title, duration_minutes)
         VALUES ($1, $2, $3)
         RETURNING id`,
            [
                `tt${randomUUID().replaceAll("-", "").slice(0, 12)}`,
                "[TEST] Second Pricing Movie",
                120,
            ],
        );

        const secondMovieId = secondMovieRes.rows[0].id;

        // Movie A: two screenings at 10:00 and 12:00.
        const movieAFirst = await createPricingTestScreening(
            testMovieId,
            roomIds["Oulu:Room 1"],
            screeningDate,
            "10:00",
        );

        const movieASecond = await createPricingTestScreening(
            testMovieId,
            roomIds["Oulu:Room 2"],
            screeningDate,
            "12:00",
        );

        // Movie B: one screening at 11:00.
        const movieBFirst = await createPricingTestScreening(
            secondMovieId,
            roomIds["Tampere:Room 1"],
            screeningDate,
            "11:00",
        );

        expect(await getScreeningPrice(movieAFirst.id)).toBe(14.95);
        expect(await getScreeningPrice(movieASecond.id)).toBe(13.0);
        expect(await getScreeningPrice(movieBFirst.id)).toBe(14.95);

        // Move Movie A's premiere to Movie B at 09:00.
        const updated = await updateAdminScreeningById(
            movieAFirst.id,
            {
                movieId: secondMovieId,
                roomId: roomIds["Oulu:Room 1"],
                date: screeningDate,
                startTime: "09:00",
            },
            databasePool,
        );

        expect(updated.error).toBeUndefined();

        // Movie A's remaining screening becomes its premiere.
        expect(await getScreeningPrice(movieASecond.id)).toBe(14.95);

        // The moved screening becomes Movie B's premiere.
        expect(await getScreeningPrice(movieAFirst.id)).toBe(14.95);

        // Movie B's previous premiere becomes a standard screening.
        expect(await getScreeningPrice(movieBFirst.id)).toBe(13.0);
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
        const paidOrderRes = await databasePool.query(
            `SELECT id FROM order_statuses WHERE name = 'paid' LIMIT 1`,
        );
        const paidSeatRes = await databasePool.query(
            `SELECT id FROM reservation_statuses WHERE name = 'paid' LIMIT 1`,
        );
        const cancelledRes = await databasePool.query(
            `SELECT id FROM reservation_statuses WHERE name = 'cancelled' LIMIT 1`,
        );

        const orderRes = await databasePool.query(
            `INSERT INTO orders (user_id, status_id) VALUES ($1, $2) RETURNING id`,
            [ownerRes.rows[0].id, paidOrderRes.rows[0].id],
        );
        const orderId = orderRes.rows[0].id;
        createdOrderIds.push(orderId);

        await databasePool.query(
            `INSERT INTO reservations (order_id, screening_id, seat_row, seat_number, status_id, price, released_at)
             VALUES
               ($1, $2, 3, 25, $3, 14.95, NULL),
               ($1, $2, 3, 26, $4, 14.95, NOW())`,
            [orderId, screeningId, paidSeatRes.rows[0].id, cancelledRes.rows[0].id],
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
             SELECT $1, $2, 1 + ((g - 1) / 10),
                    CASE WHEN g >= 13 THEN g + 1 ELSE g END, $3, 14.95
             FROM generate_series(2, 111) AS g`,
            [orderId, screeningId, paidSeatRes.rows[0].id],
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

    test("sales exclude unpaid, released and moved seats and use paid ticket prices", async () => {
        const screening = await createPricingTestScreening(
            testMovieId,
            roomIds["Oulu:Room 1"],
            futureIsoDate(70),
            "18:00",
        );
        const client = await databasePool.connect();

        try {
            await client.query("BEGIN");

            async function addOrder(status, amountCents) {
                const result = await client.query(
                    `INSERT INTO orders (screening_id, guest_email, status_id, amount_cents, currency)
                     SELECT $1, $2, id, $3, 'eur' FROM order_statuses WHERE name = $4
                     RETURNING id`,
                    [screening.id, `${randomUUID()}@example.test`, amountCents, status],
                );
                return result.rows[0].id;
            }

            async function addSeat(orderId, status, row, number, price, released = false) {
                await client.query(
                    `INSERT INTO reservations (
                        order_id, screening_id, seat_row, seat_number, status_id, price, released_at
                     )
                     SELECT $1, $2, $3, $4, id, $5, $6
                     FROM reservation_statuses WHERE name = $7`,
                    [orderId, screening.id, row, number, price, released ? new Date() : null, status],
                );
            }

            const paidOrder = await addOrder("paid", 1950);
            await addSeat(paidOrder, "paid", 3, 25, 13);
            await addSeat(paidOrder, "paid", 0, 1, 6.5);
            await addSeat(paidOrder, "moved", 3, 24, 13, true);

            const statuses = ["held", "reserved", "pending_payment", "expired", "failed", "cancelled"];
            for (const [index, status] of statuses.entries()) {
                const orderId = await addOrder(status, 1300);
                await addSeat(orderId, status, 4, 32 + index, 13, index >= 3);
            }

            const sales = await listAdminSales(client);
            expect(sales.find((item) => item.id === screening.id)).toMatchObject({
                seatsSold: 2,
                revenue: 19.5,
            });
        } finally {
            await client.query("ROLLBACK");
            client.release();
        }
    });

    test("customer history exposes the complete payment group only to its owner", async () => {
        const screening = await createPricingTestScreening(
            testMovieId,
            roomIds["Oulu:Room 1"],
            futureIsoDate(71),
            "18:00",
        );
        const client = await databasePool.connect();

        try {
            await client.query("BEGIN");

            async function addUser() {
                const suffix = randomUUID().replaceAll("-", "");
                const result = await client.query(
                    `INSERT INTO users (username, email, password_hash)
                     VALUES ($1, $2, NULL) RETURNING id`,
                    [`customer_${suffix.slice(0, 12)}`, `${suffix}@example.test`],
                );
                return result.rows[0].id;
            }

            const firstUser = await addUser();
            const otherUser = await addUser();
            const groupId = randomUUID();
            const expiresAt = new Date(Date.now() + 600000);

            await client.query(
                `INSERT INTO payment_checkout_groups (
                    id, stripe_session_id, amount_cents, currency, status, expires_at
                 ) VALUES ($1, 'cs_test_history', 2600, 'eur', 'pending_payment', $2)`,
                [groupId, expiresAt],
            );

            async function addBooking(userId, seatNumber) {
                const attemptId = randomUUID();
                const order = await client.query(
                    `INSERT INTO orders (
                        user_id, screening_id, status_id, amount_cents, currency,
                        checkout_attempt_id, payment_expires_at
                     ) SELECT $1, $2, id, 1300, 'eur', $3, $4
                       FROM order_statuses WHERE name = 'pending_payment'
                       RETURNING id`,
                    [userId, screening.id, attemptId, expiresAt],
                );
                const bookingId = order.rows[0].id;

                await client.query(
                    `INSERT INTO reservations (
                        order_id, screening_id, seat_row, seat_number, status_id, price
                     ) SELECT $1, $2, 3, $3, id, 13
                       FROM reservation_statuses WHERE name = 'pending_payment'`,
                    [bookingId, screening.id, seatNumber],
                );
                await client.query(
                    `INSERT INTO payment_attempts (
                        id, group_id, booking_id, checkout_attempt_id, amount_cents, currency, status, expires_at
                     ) VALUES ($1, $2, $3, $4, 1300, 'eur', 'pending_payment', $5)`,
                    [randomUUID(), groupId, bookingId, attemptId, expiresAt],
                );
                return bookingId;
            }

            const first = await addBooking(firstUser, 25);
            const second = await addBooking(firstUser, 26);
            const history = await listCustomerBookings(firstUser, client);

            expect(history.map((item) => item.bookingId).sort((a, b) => a - b)).toEqual([first, second]);
            expect(history[0].paymentGroup).toMatchObject({
                paymentGroupId: groupId,
                bookingIds: [first, second],
                stripeSessionId: "cs_test_history",
                status: "pending_payment",
            });
            expect(history[0].tickets).toHaveLength(1);
            expect(history[0].tickets[0]).toMatchObject({ priceCents: 1300, status: "pending_payment" });
            expect(await listCustomerBookings(otherUser, client)).toEqual([]);

            // A group containing another customer's order must not disclose
            // its other booking references or Stripe session through history.
            await client.query("UPDATE orders SET user_id = $1 WHERE id = $2", [otherUser, second]);
            const ownHistory = await listCustomerBookings(firstUser, client);
            expect(ownHistory).toHaveLength(1);
            expect(ownHistory[0].bookingId).toBe(first);
            expect(ownHistory[0].paymentGroup).toBeNull();
            const otherHistory = await listCustomerBookings(otherUser, client);
            expect(otherHistory).toHaveLength(1);
            expect(otherHistory[0].bookingId).toBe(second);
            expect(otherHistory[0].paymentGroup).toBeNull();
        } finally {
            await client.query("ROLLBACK");
            client.release();
        }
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

    test("concurrent screening creation assigns premiere pricing to exactly one screening", async () => {
        const screeningDate = futureIsoDate(55);

        const results = await Promise.all([
            insertAdminScreening(
                {
                    movieId: testMovieId,
                    roomId: roomIds["Oulu:Room 1"],
                    date: screeningDate,
                    startTime: "18:00",
                },
                databasePool,
            ),

            insertAdminScreening(
                {
                    movieId: testMovieId,
                    roomId: roomIds["Tampere:Room 2"],
                    date: screeningDate,
                    startTime: "20:00",
                },
                databasePool,
            ),
        ]);

        // Both screenings should be successfully created.
        for (const result of results) {
            expect(result.error).toBeUndefined();
            createdScreeningIds.push(result.screening.id);
        }

        const screenings = await listAdminScreenings(databasePool);

        const created = screenings.filter(
            (screening) => results.some(
                (result) => result.screening.id === screening.id,
            ),
        );

        expect(created).toHaveLength(2);

        const premiereScreenings = created.filter(
            (screening) => screening.ticketPrice === 14.95,
        );

        expect(premiereScreenings).toHaveLength(1);
        expect(premiereScreenings[0].startTime).toBe("18:00");

        const standardScreenings = created.filter(
            (screening) => screening.ticketPrice === 13.0,
        );

        expect(standardScreenings).toHaveLength(1);
        expect(standardScreenings[0].startTime).toBe("20:00");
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
