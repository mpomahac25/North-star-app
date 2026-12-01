import pg from "pg";

const databaseUrl = process.env.DB_TEST_URL;

if (!databaseUrl) {
    throw new Error("DB_TEST_URL is required for migration tests.");
}

describe.each(["ci_fresh", "ci_upgrade"])(
    "V015 reservation seat changes in %s",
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

        test("adds the moved reservation status", async () => {
            const result = await client.query(
                `SELECT name
                 FROM ${schema}.reservation_statuses
                 WHERE name = 'moved'`
            );

            expect(result.rows).toEqual([
                { name: "moved" }
            ]);
        });
    }
);