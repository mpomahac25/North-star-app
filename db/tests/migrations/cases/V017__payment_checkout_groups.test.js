import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";

const databaseUrl = process.env.DB_TEST_URL;

if (!databaseUrl) {
    throw new Error("DB_TEST_URL is required for migration tests.");
}

const readMigration = name => readFile(new URL(`../../../migrations/${name}`, import.meta.url), "utf8");
let client;

beforeAll(async () => {
    client = new pg.Client({
        connectionString: databaseUrl,
        connectionTimeoutMillis: 5000
    });
    await client.connect();
});

afterAll(async () => {
    if (client) {
        await client.end();
    }
});

async function legacySchema(operation) {
    const schema = `payment_v017_${randomUUID().replaceAll("-", "")}`;
    await client.query("BEGIN");

    try {
        await client.query(`CREATE SCHEMA "${schema}"`);
        await client.query(`SET LOCAL search_path TO "${schema}"`);
        await client.query(await readMigration("V002__payment.sql"));
        await client.query(await readMigration("V009__payment_booking_sync.sql"));
        await operation();
    } finally {
        await client.query("ROLLBACK");
    }
}

async function insertLegacy(status) {
    const id = randomUUID(),
        checkoutAttemptId = randomUUID(),
        stripeSessionId = `cs_test_${id.replaceAll("-", "")}`;

    await client.query(`INSERT INTO payment_attempts (id, booking_id, checkout_attempt_id, stripe_session_id, stripe_checkout_url,
        amount_cents, currency, status, expires_at, stripe_payment_intent_id)
        VALUES ($1,1,$2,$3,'https://checkout.stripe.com/example',1250,'eur',$4,NOW()+INTERVAL '10 minutes',$5)`,
        [id, checkoutAttemptId, stripeSessionId, status, status === "paid" ? `pi_${id}` : null]);

    return {
        id,
        checkoutAttemptId,
        stripeSessionId
    };
}

describe("V017 migration of existing payment records", () => {
    test("backfills singleton groups without losing Stripe, webhook or booking synchronization IDs", async () => {
        await legacySchema(async () => {
            const first = await insertLegacy("paid");
            // Use another booking ID so historical paid and pending rows are unambiguous.
            const second = await insertLegacy("pending_payment");
            await client.query("UPDATE payment_attempts SET booking_id = 2 WHERE id = $1", [second.id]);
            await client.query(
                "INSERT INTO stripe_webhook_events (event_id,event_type,payment_id) VALUES ('evt_migration','checkout.session.completed',$1)",
                [first.id]
            );
            await client.query(
                "INSERT INTO booking_payment_sync (payment_id,desired_status,synced_at) VALUES ($1,'paid',NOW())",
                [first.id]
            );
            await client.query(await readMigration("V017__payment_checkout_groups.sql"));

            for (const payment of [first, second]) {
                const result = await client.query(`SELECT g.id, g.stripe_session_id, a.group_id, a.checkout_attempt_id, a.id AS allocation_id,
                    g.amount_cents, a.status FROM payment_checkout_groups g JOIN payment_attempts a ON a.group_id=g.id WHERE g.id=$1`, [payment.id]);

                expect(result.rows[0]).toMatchObject({
                    id: payment.id,
                    stripe_session_id: payment.stripeSessionId,
                    group_id: payment.id,
                    checkout_attempt_id: payment.checkoutAttemptId,
                    allocation_id: payment.id,
                    amount_cents: 1250
                });
            }

            expect(
                (await client.query(
                    "SELECT payment_group_id FROM stripe_webhook_events WHERE event_id='evt_migration'"
                )).rows[0].payment_group_id
            ).toBe(first.id);
            expect(
                (await client.query(
                    "SELECT synced_at FROM booking_payment_sync WHERE payment_id=$1",
                    [first.id]
                )).rows[0].synced_at
            ).toBeInstanceOf(Date);
        });
    });

    test("refuses to migrate an unresolved legacy creation rather than replay different Stripe parameters", async () => {
        await legacySchema(async () => {
            await insertLegacy("creating");
            await expect(
                client.query(
                    await readMigration("V017__payment_checkout_groups.sql")
                )
            ).rejects.toThrow("Resolve existing creating payment attempts");
        });
    });
});

describe.each(["ci_fresh", "ci_upgrade"])("V017 final schema in %s", schema => {
    beforeEach(async () => client.query("BEGIN"));

    afterEach(async () => client.query("ROLLBACK"));

    async function createGroup() {
        const id = randomUUID(),
            deadline = new Date(Date.now() + 600000);

        await client.query(`INSERT INTO ${schema}.payment_checkout_groups(id,amount_cents,currency,expires_at,stripe_request)
            VALUES ($1,2500,'eur',$2,'{}'::jsonb)`, [id, deadline]);

        for (const bookingId of [900090, 900091]) {
            await client.query(`INSERT INTO ${schema}.payment_attempts(id,group_id,booking_id,checkout_attempt_id,amount_cents,currency,expires_at)
                VALUES ($1,$2,$3,$4,1250,'eur',$5)`, [randomUUID(), id, bookingId, randomUUID(), deadline]);
        }

        return { id, deadline };
    }

    test("cascades one group outcome to all allocations", async () => {
        const { id } = await createGroup();
        await client.query(`UPDATE ${schema}.payment_checkout_groups SET status='paid' WHERE id=$1`, [id]);

        expect(
            (await client.query(
                `SELECT status FROM ${schema}.payment_attempts WHERE group_id=$1 ORDER BY booking_id`,
                [id]
            )).rows
        ).toEqual([{ status: "paid" }, { status: "paid" }]);
    });

    test("rejects divergent allocation status", async () => {
        const { id } = await createGroup();
        await expect(
            client.query(
                `UPDATE ${schema}.payment_attempts SET status='paid' WHERE group_id=$1`,
                [id]
            )
        ).rejects.toMatchObject({ code: "23503" });
    });

    test("rejects a second active allocation for an already allocated booking", async () => {
        const { id, deadline } = await createGroup();
        const other = randomUUID();
        await client.query(
            `INSERT INTO ${schema}.payment_checkout_groups(id,amount_cents,currency,expires_at,stripe_request) VALUES ($1,1250,'eur',$2,'{}')`,
            [other, deadline]
        );
        await expect(
            client.query(
                `INSERT INTO ${schema}.payment_attempts(id,group_id,booking_id,checkout_attempt_id,amount_cents,currency,expires_at) VALUES ($1,$2,900090,$3,1250,'eur',$4)`,
                [randomUUID(), other, randomUUID(), deadline]
            )
        ).rejects.toMatchObject({ code: "23505" });
    });
});
