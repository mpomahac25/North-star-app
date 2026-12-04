import { randomUUID } from "node:crypto";
import pg from "pg";

const databaseUrl = process.env.DB_TEST_URL;

if (!databaseUrl) {
    throw new Error("DB_TEST_URL is required for migration tests.");
}

const schemas = ["ci_fresh", "ci_upgrade"];

describe.each(schemas)("V008 booking-payment synchronization in %s", schema => {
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

    async function insertPayment(status = "paid") {
        const paymentId = randomUUID();
        const expiresAt = new Date(Date.now() + 600000);
        await client.query(`INSERT INTO ${schema}.payment_checkout_groups
            (id, amount_cents, currency, status, expires_at) VALUES ($1, 1250, 'eur', $2, $3)`, [paymentId, status, expiresAt]);
        await client.query(
            `INSERT INTO ${schema}.payment_attempts (
                id, group_id, booking_id, checkout_attempt_id,
                amount_cents, currency, status, expires_at
             ) VALUES ($1, $1, $2, $3, 1250, 'eur', $4, $5)`,
            [paymentId, 900100, randomUUID(), status, expiresAt]
        );
        return paymentId;
    }

    test("creates the synchronization table and pending index", async () => {
        const tables = await client.query(
            `SELECT table_name FROM information_schema.tables
             WHERE table_schema = $1 AND table_name = 'booking_payment_sync'`,
            [schema]
        );
        expect(tables.rows).toHaveLength(1);

        const indexes = await client.query(
            `SELECT indexdef FROM pg_indexes
             WHERE schemaname = $1
               AND indexname = 'booking_payment_sync_pending_idx'`,
            [schema]
        );
        expect(indexes.rows).toHaveLength(1);
        expect(indexes.rows[0].indexdef).toContain("synced_at IS NULL");
    });

    test("records an unsynchronized payment outcome with defaults", async () => {
        const paymentId = await insertPayment("paid");
        const result = await client.query(
            `INSERT INTO ${schema}.booking_payment_sync
                (payment_id, desired_status)
             VALUES ($1, 'paid')
             RETURNING payment_id, desired_status, attempts,
                       synced_at, last_error, created_at, updated_at`,
            [paymentId]
        );

        expect(result.rows[0]).toMatchObject({
            payment_id: paymentId,
            desired_status: "paid",
            attempts: 0,
            synced_at: null,
            last_error: null
        });
        expect(result.rows[0].created_at).toBeInstanceOf(Date);
        expect(result.rows[0].updated_at).toBeInstanceOf(Date);
    });

    test("rejects unsupported synchronization outcomes", async () => {
        const paymentId = await insertPayment("pending_payment");

        await expect(client.query(
            `INSERT INTO ${schema}.booking_payment_sync
                (payment_id, desired_status)
             VALUES ($1, 'pending_payment')`,
            [paymentId]
        )).rejects.toMatchObject({ code: "23514" });
    });

    test("rejects synchronization of a nonexistent payment", async () => {
        await expect(client.query(
            `INSERT INTO ${schema}.booking_payment_sync
                (payment_id, desired_status)
             VALUES ($1, 'expired')`,
            [randomUUID()]
        )).rejects.toMatchObject({ code: "23503" });
    });

    test("permits only one synchronization record per payment", async () => {
        const paymentId = await insertPayment("expired");

        await client.query(
            `INSERT INTO ${schema}.booking_payment_sync
                (payment_id, desired_status)
             VALUES ($1, 'expired')`,
            [paymentId]
        );

        await expect(client.query(
            `INSERT INTO ${schema}.booking_payment_sync
                (payment_id, desired_status)
             VALUES ($1, 'failed')`,
            [paymentId]
        )).rejects.toMatchObject({ code: "23505" });
    });
});
