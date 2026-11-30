import { randomUUID } from "node:crypto";
import pg from "pg";

const databaseUrl = process.env.DB_TEST_URL;

if (!databaseUrl) {
    throw new Error("DB_TEST_URL is required for migration tests.");
}

const schemas = ["ci_fresh", "ci_upgrade"];

describe.each(schemas)("V009 persistent bookings in %s", schema => {
    let client;

    beforeAll(async () => {
        client = new pg.Client({
            connectionString: databaseUrl,
            connectionTimeoutMillis: 5000
        });
        await client.connect();
    });

    afterAll(async () => {
        if (client) await client.end();
    });

    beforeEach(async () => client.query("BEGIN"));
    afterEach(async () => client.query("ROLLBACK"));

    async function insertScreening() {
        const movie = await client.query(
            `INSERT INTO ${schema}.movies (title, duration_minutes)
             VALUES ($1, 120) RETURNING id`,
            [`Booking migration test ${randomUUID()}`]
        );
        const theatre = await client.query(
            `INSERT INTO ${schema}.theatres (name, city, address)
             VALUES ($1, 'Oulu', 'Test address') RETURNING id`,
            [`Test theatre ${randomUUID()}`]
        );
        const room = await client.query(
            `INSERT INTO ${schema}.rooms (theatre_id, name, capacity)
             VALUES ($1, 'Room A', 100) RETURNING id`,
            [theatre.rows[0].id]
        );
        const screening = await client.query(
            `INSERT INTO ${schema}.screenings
                (movie_id, room_id, start_time, end_time, ticket_price)
             VALUES ($1, $2, NOW() + INTERVAL '7 days',
                     NOW() + INTERVAL '7 days 2 hours', 12.50)
             RETURNING id`,
            [movie.rows[0].id, room.rows[0].id]
        );
        return screening.rows[0].id;
    }

    async function insertOrder(screeningId, overrides = {}) {
        const values = {
            guestEmail: `${randomUUID()}@example.test`,
            amountCents: 1250,
            ...overrides
        };
        return client.query(
            `INSERT INTO ${schema}.orders (
                screening_id, guest_email, user_id, status_id,
                amount_cents, currency, hold_expires_at
             ) VALUES (
                $1, $2, NULL,
                (SELECT id FROM ${schema}.order_statuses WHERE name = 'held'),
                $3, 'eur', NOW() + INTERVAL '15 minutes'
             ) RETURNING id, guest_email, user_id, amount_cents`,
            [screeningId, values.guestEmail, values.amountCents]
        );
    }

    async function insertSeat(screeningId, orderId, row = 3, number = 5) {
        return client.query(
            `INSERT INTO ${schema}.reservations (
                order_id, screening_id, seat_row, seat_number,
                status_id, price
             ) VALUES (
                $1, $2, $3, $4,
                (SELECT id FROM ${schema}.reservation_statuses WHERE name = 'held'),
                12.50
             ) RETURNING id`,
            [orderId, screeningId, row, number]
        );
    }

    test("seeds booking and reservation lifecycle statuses", async () => {
        const expected = ["cancelled", "expired", "failed", "held", "paid", "pending_payment"];
        for (const table of ["order_statuses", "reservation_statuses"]) {
            const result = await client.query(
                `SELECT name FROM ${schema}.${table} WHERE name = ANY($1::text[])
                 ORDER BY name`,
                [expected]
            );
            expect(result.rows.map(row => row.name)).toEqual(expected);
        }
    });

    test("allows guest bookings without a registered user", async () => {
        const screeningId = await insertScreening();
        const result = await insertOrder(screeningId);

        expect(result.rows[0].user_id).toBeNull();
        expect(result.rows[0].guest_email).toMatch(/@example\.test$/);
        expect(result.rows[0].amount_cents).toBe(1250);
    });

    test("rejects an order without a guest email or account", async () => {
        const screeningId = await insertScreening();
        await expect(insertOrder(screeningId, { guestEmail: null }))
            .rejects.toMatchObject({ code: "23514" });
    });

    test("prevents two active reservations for the same seat", async () => {
        const screeningId = await insertScreening();
        const first = await insertOrder(screeningId);
        const second = await insertOrder(screeningId);
        await insertSeat(screeningId, first.rows[0].id);

        await expect(insertSeat(screeningId, second.rows[0].id))
            .rejects.toMatchObject({ code: "23505" });
    });

    test("allows released seats to be reserved again", async () => {
        const screeningId = await insertScreening();
        const first = await insertOrder(screeningId);
        const second = await insertOrder(screeningId);
        const originalSeat = await insertSeat(screeningId, first.rows[0].id);

        await client.query(
            `UPDATE ${schema}.reservations
             SET released_at = NOW(),
                 status_id = (SELECT id FROM ${schema}.reservation_statuses
                              WHERE name = 'expired')
             WHERE id = $1`,
            [originalSeat.rows[0].id]
        );

        const replacement = await insertSeat(screeningId, second.rows[0].id);
        expect(replacement.rowCount).toBe(1);

        const active = await client.query(
            `SELECT COUNT(*)::integer AS count FROM ${schema}.reservations
             WHERE screening_id = $1 AND seat_row = 3 AND seat_number = 5
               AND released_at IS NULL`,
            [screeningId]
        );
        expect(active.rows[0].count).toBe(1);
    });

    test("stores the unique checkout attempt and payment deadline", async () => {
        const screeningId = await insertScreening();
        const order = await insertOrder(screeningId);
        const checkoutAttemptId = randomUUID();
        const result = await client.query(
            `UPDATE ${schema}.orders
             SET status_id = (SELECT id FROM ${schema}.order_statuses
                              WHERE name = 'pending_payment'),
                 checkout_attempt_id = $1,
                 payment_expires_at = NOW() + INTERVAL '10 minutes'
             WHERE id = $2
             RETURNING checkout_attempt_id, payment_expires_at`,
            [checkoutAttemptId, order.rows[0].id]
        );
        expect(result.rows[0].checkout_attempt_id).toBe(checkoutAttemptId);
        expect(result.rows[0].payment_expires_at).toBeInstanceOf(Date);
    });
});
