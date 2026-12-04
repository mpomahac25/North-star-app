import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import {
    afterAll,
    beforeAll,
    describe,
    expect,
    test
} from "@jest/globals";
import {
    findPaymentById,
    findPaymentByCheckoutAttemptId,
    findPaymentByStripeSessionId,
    listPaymentsByBookingIds,
    listDuePaymentAttempts
} from "../../dao/payment/paymentReadDao.js";

const databaseUrl = process.env.DB_TEST_URL;

if (!databaseUrl) {
    throw new Error("DB_TEST_URL is required to run PostgreSQL integration tests.");
}

const schemaName = `payment_test_${randomUUID().replaceAll("-", "")}`;
const adminPool = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
const databasePool = new pg.Pool({
    connectionString: databaseUrl,
    options: `-c search_path=${schemaName}`,
    connectionTimeoutMillis: 5000
});
let schemaCreated = false;

async function insertGroup({
    bookingIds,
    status = "creating",
    stripeSessionId = null,
    createdAt = new Date(Date.now() - 20 * 60 * 1000).toISOString(),
    expiresAt = new Date(Date.now() - 10 * 60 * 1000).toISOString(),
}) {
    const id = randomUUID();

    await databasePool.query(`INSERT INTO payment_checkout_groups
        (id, stripe_session_id, amount_cents, currency, status, expires_at, created_at, stripe_request)
        VALUES ($1, $2, $3, 'eur', $4, $5, $6, '{}'::jsonb)`, [id, stripeSessionId, bookingIds.length * 1250, status, expiresAt, createdAt]);
    const bookings = [];

    for (const bookingId of bookingIds) {
        const paymentId = randomUUID(),
            checkoutAttemptId = randomUUID();

        await databasePool.query(`INSERT INTO payment_attempts (id, group_id, booking_id, checkout_attempt_id, amount_cents, currency, status, expires_at)
            VALUES ($1,$2,$3,$4,1250,'eur',$5,$6)`, [paymentId, id, bookingId, checkoutAttemptId, status, expiresAt]);
        bookings.push({
            paymentId,
            bookingId,
            checkoutAttemptId,
            amountCents: 1250,
            synchronized: false
        });
    }

    return {
        id,
        bookings,
        stripeSessionId
    };
}

describe("Payment group read DAO with PostgreSQL", () => {
    beforeAll(async () => {
        await adminPool.query(`CREATE SCHEMA "${schemaName}"`);
        schemaCreated = true;

        for (const name of ["V002__payment.sql", "V009__payment_booking_sync.sql", "V017__payment_checkout_groups.sql"]) {
            await databasePool.query(
                await readFile(
                    new URL(
                        `../../../db/migrations/${name}`,
                        import.meta.url
                    ),
                    "utf8"
                )
            );
        }
    });

    afterAll(async () => {
        try {
            await databasePool.end();
        }
        finally {
            try {
                if (schemaCreated) {
                    await adminPool.query(`DROP SCHEMA "${schemaName}" CASCADE`);
                }
            } finally {
                await adminPool.end();
            }
        }
    });

    test("finds the complete group by ID", async () => {
        const payment = await insertGroup({ bookingIds: [1001, 1002] });
        const result = await findPaymentById(payment.id, databasePool);

        expect(result).toMatchObject({
            id: payment.id,
            bookings: payment.bookings,
            amountCents: 2500,
            currency: "eur",
            status: "creating"
        });
        expect(result.expiresAt).toBeInstanceOf(Date);
    });

    test("finds a group by any member checkout attempt", async () => {
        const payment = await insertGroup({ bookingIds: [1003, 1004] });

        for (const booking of payment.bookings) {
            expect(
                (await findPaymentByCheckoutAttemptId(
                    booking.checkoutAttemptId,
                    databasePool
                )).id
            ).toBe(payment.id);
        }
    });

    test("finds a group by its single Stripe Session", async () => {
        const payment = await insertGroup({
            bookingIds: [1005],
            status: "pending_payment",
            stripeSessionId: "cs_test_payment_1005"
        });

        expect(await findPaymentByStripeSessionId(payment.stripeSessionId, databasePool)).toMatchObject({
            id: payment.id,
            bookings: payment.bookings,
            stripeSessionId: payment.stripeSessionId,
            status: "pending_payment"
        });
    });

    test("returns null for unknown identities", async () => {
        expect(await findPaymentById(randomUUID(), databasePool)).toBeNull();
        expect(await findPaymentByCheckoutAttemptId(randomUUID(), databasePool)).toBeNull();
        expect(await findPaymentByStripeSessionId("cs_test_nonexistent", databasePool)).toBeNull();
    });

    test("lists intersecting groups once each, newest first", async () => {
        const first = await insertGroup({
            bookingIds: [1006, 1007],
            status: "expired",
            createdAt: "2026-11-20T12:00:00Z"
        });
        const second = await insertGroup({
            bookingIds: [1006, 1007],
            status: "pending_payment",
            createdAt: "2026-11-20T12:15:00Z"
        });
        const results = await listPaymentsByBookingIds([1006, 1007], databasePool);

        expect(results.map(payment => payment.id)).toEqual([second.id, first.id]);
        expect(results.map(payment => payment.status)).toEqual(["pending_payment", "expired"]);
        expect(await listPaymentsByBookingIds([9999], databasePool)).toEqual([]);
    });

    test("lists due groups rather than duplicated allocation work", async () => {
        const payment = await insertGroup({
            bookingIds: [1008, 1009],
            status: "pending_payment",
            stripeSessionId: "cs_test_payment_1008"
        });
        const future = await insertGroup({
            bookingIds: [1010, 1011],
            status: "pending_payment",
            stripeSessionId: "cs_test_payment_1010",
            expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        });
        const due = await listDuePaymentAttempts(100, databasePool);

        expect(due.some(group => group.id === future.id)).toBe(false);
        expect(due.filter(group => group.id === payment.id)).toHaveLength(1);
        expect(due.find(group => group.id === payment.id).bookings).toHaveLength(2);
    });
});
