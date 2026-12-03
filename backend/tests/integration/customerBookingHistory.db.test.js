import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, test } from "@jest/globals";
import { listCustomerBookings } from "../../dao/booking/bookingReadDao.js";

const databaseUrl = process.env.DB_TEST_URL;

if (!databaseUrl) {
    throw new Error("DB_TEST_URL is required for PostgreSQL integration tests.");
}

const schemaName = `history_test_${randomUUID().replaceAll("-", "")}`;
const adminPool = new pg.Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5000,
});
const database = new pg.Pool({
    connectionString: databaseUrl,
    options: `-c search_path=${schemaName}`,
    connectionTimeoutMillis: 5000,
});
let schemaCreated = false;

const migrations = [
    "V001__initial_schema.sql",
    "V002__payment.sql",
    "V009__payment_booking_sync.sql",
    "V010__booking_persistence.sql",
    "V011__wheelchair_spaces.sql",
    "V012__ticket_pricing.sql",
    "V013__unpaid_reservations.sql",
    "V014__guest_booking_access.sql",
    "V015__reservation_seat_changes.sql",
    "V017__payment_checkout_groups.sql",
];

beforeAll(async () => {
    await adminPool.query(`CREATE SCHEMA "${schemaName}"`);
    schemaCreated = true;

    for (const migration of migrations) {
        const sql = await readFile(
            new URL(`../../../db/migrations/${migration}`, import.meta.url),
            "utf8",
        );
        await database.query(sql);
    }
}, 30000);

afterAll(async () => {
    try {
        await database.end();
        if (schemaCreated) {
            await adminPool.query(`DROP SCHEMA "${schemaName}" CASCADE`);
        }
    } finally {
        await adminPool.end();
    }
}, 30000);

async function isolatedTest(operation) {
    const client = await database.connect();

    try {
        await client.query("BEGIN");
        await operation(client);
    } finally {
        try {
            await client.query("ROLLBACK");
        } finally {
            client.release();
        }
    }
}

async function insertCustomer(client) {
    const username = randomUUID();
    const result = await client.query(
        `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'unused-test-hash') RETURNING id`,
        [username, `${username}@example.test`],
    );
    return result.rows[0].id;
}

async function insertScreening(client) {
    const movie = await client.query(
        `INSERT INTO movies (title, duration_minutes)
         VALUES ('Test movie', 120) RETURNING id`,
    );
    const theatre = await client.query(
        `INSERT INTO theatres (name, city, address)
         VALUES ('Test cinema', 'Oulu', 'Test address') RETURNING id`,
    );
    const room = await client.query(
        `INSERT INTO rooms (theatre_id, name, capacity)
         VALUES ($1, 'Room 1', 100) RETURNING id`,
        [theatre.rows[0].id],
    );
    const screening = await client.query(
        `INSERT INTO screenings (movie_id, room_id, start_time, end_time, ticket_price)
         VALUES ($1, $2, NOW() + INTERVAL '1 day', NOW() + INTERVAL '26 hours', 13.00)
         RETURNING id`,
        [movie.rows[0].id, room.rows[0].id],
    );
    return screening.rows[0].id;
}

async function insertBooking(client, userId, screeningId, number, expiresAt) {
    const checkoutAttemptId = randomUUID();
    const order = await client.query(
        `INSERT INTO orders (
            user_id, screening_id, status_id, checkout_attempt_id,
            payment_expires_at, amount_cents, currency
         )
         SELECT $1, $2, id, $3, $4, 1300, 'eur'
         FROM order_statuses WHERE name = 'pending_payment'
         RETURNING id`,
        [userId, screeningId, checkoutAttemptId, expiresAt],
    );
    const bookingId = order.rows[0].id;
    await client.query(
        `INSERT INTO reservations (order_id, screening_id, seat_row, seat_number, status_id, price)
         SELECT $1, $2, 1, $3, id, 13.00
         FROM reservation_statuses WHERE name = 'pending_payment'`,
        [bookingId, screeningId, number],
    );
    return { bookingId, checkoutAttemptId };
}

async function insertGroup(client, bookings, expiresAt) {
    const paymentGroupId = randomUUID();
    const stripeSessionId = `cs_test_${paymentGroupId.replaceAll("-", "")}`;
    await client.query(
        `INSERT INTO payment_checkout_groups (
            id, stripe_session_id, amount_cents, currency, status, expires_at
         ) VALUES ($1, $2, $3, 'eur', 'pending_payment', $4)`,
        [paymentGroupId, stripeSessionId, bookings.length * 1300, expiresAt],
    );

    for (const booking of bookings) {
        await client.query(
            `INSERT INTO payment_attempts (
                id, group_id, booking_id, checkout_attempt_id, amount_cents,
                currency, status, expires_at
             ) VALUES ($1, $2, $3, $4, 1300, 'eur', 'pending_payment', $5)`,
            [randomUUID(), paymentGroupId, booking.bookingId, booking.checkoutAttemptId, expiresAt],
        );
    }

    return { paymentGroupId, stripeSessionId };
}

describe("Customer booking history with PostgreSQL", () => {
    test("returns complete owned payment membership and excludes superseded seats", async () => {
        await isolatedTest(async client => {
            const customer = await insertCustomer(client);
            const stranger = await insertCustomer(client);
            const screening = await insertScreening(client);
            const expiresAt = new Date(Date.now() + 600000);
            const first = await insertBooking(client, customer, screening, 2, expiresAt);
            const second = await insertBooking(client, customer, screening, 3, expiresAt);
            const other = await insertBooking(client, stranger, screening, 4, expiresAt);
            const group = await insertGroup(client, [first, second], expiresAt);

            await client.query(
                `INSERT INTO reservations (
                    order_id, screening_id, seat_row, seat_number, status_id, price, released_at
                 ) SELECT $1, $2, 1, 5, id, 13.00, NOW()
                 FROM reservation_statuses WHERE name = 'moved'`,
                [first.bookingId, screening],
            );

            const history = await listCustomerBookings(customer, client);
            expect(history.map(item => item.bookingId).sort((a, b) => a - b))
                .toEqual([first.bookingId, second.bookingId]);

            for (const item of history) {
                expect(item.paymentGroup).toEqual({
                    ...group,
                    status: "pending_payment",
                    paymentExpiresAt: expiresAt,
                    bookingIds: [first.bookingId, second.bookingId],
                });
                expect(item.tickets).toHaveLength(1);
                expect(item.tickets[0]).toMatchObject({ priceCents: 1300, releasedAt: null });
            }

            const otherHistory = await listCustomerBookings(stranger, client);
            expect(otherHistory).toHaveLength(1);
            expect(otherHistory[0]).toMatchObject({ bookingId: other.bookingId, paymentGroup: null });
        });
    });

    test.each(["foreign customer", "missing booking"])(
        "does not disclose group details when membership includes a %s",
        async scenario => {
            await isolatedTest(async client => {
                const customer = await insertCustomer(client);
                const screening = await insertScreening(client);
                const expiresAt = new Date(Date.now() + 600000);
                const owned = await insertBooking(client, customer, screening, 2, expiresAt);

                // Simulate inconsistent historical data at the persistence layer.
                // The normal checkout workflow rejects groups with mixed owners.
                const member = scenario === "foreign customer"
                    ? await insertBooking(client, await insertCustomer(client), screening, 3, expiresAt)
                    : { bookingId: 2147483647, checkoutAttemptId: randomUUID() };
                await insertGroup(client, [owned, member], expiresAt);

                const history = await listCustomerBookings(customer, client);
                expect(history).toHaveLength(1);
                expect(history[0]).toMatchObject({
                    bookingId: owned.bookingId,
                    paymentGroup: null,
                });
            });
        },
    );
});
