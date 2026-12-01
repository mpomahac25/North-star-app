import pg from "pg";

const databaseUrl = process.env.DB_TEST_URL;

if (!databaseUrl) {
    throw new Error("DB_TEST_URL is required for migration tests.");
}

describe.each(["ci_fresh", "ci_upgrade"])(
    "V014 guest booking access in %s",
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

        test("adds the guest access token hash column", async () => {
            const result = await client.query(
                `SELECT column_name, data_type, character_maximum_length
                 FROM information_schema.columns
                 WHERE table_schema = $1
                   AND table_name = 'orders'
                   AND column_name = 'guest_access_token_hash'`,
                [schema]
            );

            expect(result.rows).toEqual([{
                column_name: "guest_access_token_hash",
                data_type: "character",
                character_maximum_length: 64
            }]);
        });
    }
);