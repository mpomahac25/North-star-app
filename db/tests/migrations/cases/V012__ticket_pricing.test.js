import pg from "pg";

const databaseUrl = process.env.DB_TEST_URL;

if (!databaseUrl) {
    throw new Error("DB_TEST_URL is required for migration tests.");
}

describe.each(["ci_fresh", "ci_upgrade"])(
    "V012 ticket pricing in %s",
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

        test("adds ticket pricing metadata", async () => {
            const result = await client.query(
                `SELECT column_name
                 FROM information_schema.columns
                 WHERE table_schema = $1
                   AND table_name = 'reservations'
                   AND column_name IN ('ticket_type', 'discount_type')`,
                [schema]
            );

            expect(result.rows.map(row => row.column_name).sort())
                .toEqual(["discount_type", "ticket_type"]);
        });

        test("enforces valid ticket and discount types", async () => {
            const result = await client.query(
                `SELECT conname
                 FROM pg_constraint
                 WHERE conrelid = $1::regclass`,
                [`${schema}.reservations`]
            );

            const constraints = result.rows.map(row => row.conname);

            expect(constraints).toEqual(expect.arrayContaining([
                "reservations_ticket_type_check",
                "reservations_discount_type_check",
                "reservations_discount_compatibility_check"
            ]));
        });
    }
);