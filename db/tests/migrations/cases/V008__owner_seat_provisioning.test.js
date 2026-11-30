import pg from "pg";

const schemas = ["ci_fresh", "ci_upgrade"];

describe.each(schemas)(
    "V008 owner seat provisioning in %s",
    (schema) => {
        let client;

        beforeAll(async () => {
            if (!process.env.DB_TEST_URL) {
                throw new Error("DB_TEST_URL is required");
            }

            client = new pg.Client({
                connectionString: process.env.DB_TEST_URL,
                connectionTimeoutMillis: 5000,
            });

            await client.connect();
        });

        afterAll(async () => {
            if (client) {
                await client.end();
            }
        });

        test("provisions the correct owner account", async () => {
            const result = await client.query(`
                SELECT
                    username,
                    email,
                    password_hash,
                    email_verified,
                    is_admin,
                    display_name
                FROM ${schema}.users
                WHERE username = 'owner'
            `);

            expect(result.rows).toEqual([
                {
                    username: "owner",
                    email: "riotheaters@gmail.com",
                    password_hash: null,
                    email_verified: true,
                    is_admin: true,
                    display_name: "Rio Theatres",
                },
            ]);
        });

        test("provisions the required order status", async () => {
            const result = await client.query(`
                SELECT name
                FROM ${schema}.order_statuses
                WHERE name = 'confirmed'
            `);

            expect(result.rows).toEqual([
                { name: "confirmed" },
            ]);
        });

        test("provisions the required reservation statuses", async () => {
            const result = await client.query(`
                SELECT name
                FROM ${schema}.reservation_statuses
                WHERE name IN ('reserved', 'cancelled')
                ORDER BY name
            `);

            expect(result.rows).toEqual([
                { name: "cancelled" },
                { name: "reserved" },
            ]);
        });

        test("provisions exactly one owner account", async () => {
            const result = await client.query(`
                SELECT COUNT(*)::int AS count
                FROM ${schema}.users
                WHERE LOWER(username) = 'owner'
                   OR LOWER(email) = 'riotheaters@gmail.com'
            `);

            expect(result.rows[0].count).toBe(1);
        });
    },
);