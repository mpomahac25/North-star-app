import pg from "pg";

const databaseUrl = process.env.DB_TEST_URL;

if (!databaseUrl) {
    throw new Error("DB_TEST_URL is required for migration tests.");
}

describe.each(["ci_fresh", "ci_upgrade"])(
    "V013 unpaid reservations in %s",
    schema => {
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

        test("adds booking modes and reservation statuses", async () => {
            const columns = await client.query(
                `SELECT column_name
                 FROM information_schema.columns
                 WHERE table_schema = $1
                   AND table_name = 'orders'
                   AND column_name = 'booking_mode'`,
                [schema]
            );

            expect(columns.rowCount).toBe(1);

            for (const table of ["order_statuses", "reservation_statuses"]) {
                const result = await client.query(
                    `SELECT name
                     FROM ${schema}.${table}
                     WHERE name = 'reserved'`
                );

                expect(result.rows).toEqual([
                    { name: "reserved" }
                ]);
            }
        });
    }
);