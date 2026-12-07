import { randomUUID } from "node:crypto";
import pg from "pg";

const schemas = ["ci_fresh", "ci_upgrade"];

describe.each(schemas)("V018 user avatar migration in %s", (schema) => {
    let client;

    beforeAll(async () => {
        const connectionString = process.env.DB_TEST_URL;

        if (!connectionString) {
            throw new Error("DB_TEST_URL is required");
        }

        client = new pg.Client({
            connectionString,
            connectionTimeoutMillis: 5000,
        });
        await client.connect();
    });

    afterAll(async () => {
        if (client) await client.end();
    });

    beforeEach(async () => client.query("BEGIN"));
    afterEach(async () => client.query("ROLLBACK"));

    async function insertUser() {
        const suffix = randomUUID();
        const result = await client.query(
            `INSERT INTO ${schema}.users (username, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id`,
            [`viewer_${suffix}`, `${suffix}@example.test`, "password-hash"],
        );
        return result.rows[0].id;
    }

    test("defaults avatar_url to null for new users", async () => {
        const userId = await insertUser();
        const result = await client.query(
            `SELECT avatar_url
       FROM ${schema}.users
       WHERE id = $1`,
            [userId],
        );

        expect(result.rows).toEqual([{ avatar_url: null }]);
    });

    test("stores Allas bucket URLs and external OAuth avatar URLs", async () => {
        const defaultUserId = await insertUser();
        const oauthUserId = await insertUser();
        const defaultAvatar = "https://a3s.fi/swift/v1/rio-theaters-avatars/avatar-3.svg";
        const oauthAvatar = "https://lh3.googleusercontent.com/a/ACg8ocK-example-avatar-url=s96-c";

        await client.query(
            `UPDATE ${schema}.users
       SET avatar_url = $1
       WHERE id = $2`,
            [defaultAvatar, defaultUserId],
        );

        await client.query(
            `UPDATE ${schema}.users
       SET avatar_url = $1
       WHERE id = $2`,
            [oauthAvatar, oauthUserId],
        );

        const result = await client.query(
            `SELECT id, avatar_url
       FROM ${schema}.users
       WHERE id = ANY($1::int[])
       ORDER BY id ASC`,
            [[defaultUserId, oauthUserId]],
        );

        expect(result.rows).toEqual([
            { id: defaultUserId, avatar_url: defaultAvatar },
            { id: oauthUserId, avatar_url: oauthAvatar },
        ]);
    });
});
