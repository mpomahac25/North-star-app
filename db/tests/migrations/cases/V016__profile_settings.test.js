import { randomUUID, randomBytes } from "node:crypto";
import pg from "pg";

const schemas = ["ci_fresh", "ci_upgrade"];

describe.each(schemas)("V016 profile settings in %s", (schema) => {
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

    async function insertUser(email = `${randomUUID()}@example.test`) {
        const result = await client.query(
            `INSERT INTO ${schema}.users (
                username,
                email,
                password_hash
            )
            VALUES ($1, $2, $3)
            RETURNING id`,
            [
                `viewer_${randomUUID()}`,
                email,
                "password-hash",
            ],
        );

        return result.rows[0].id;
    }

    async function setPendingEmail(
        userId,
        email,
        tokenHash,
        expiresAt
    ) {
        return client.query(
            `UPDATE ${schema}.users
             SET pending_email = $1,
                 email_change_token_hash = $2,
                 email_change_expires_at = $3,
                 email_change_sent_at = NOW()
             WHERE id = $4`,
            [email, tokenHash, expiresAt, userId],
        );
    }

    test("initializes profile settings with default values", async () => {
        const userId = await insertUser();

        const result = await client.query(
            `SELECT
                display_name_customized,
                pending_email,
                email_change_token_hash,
                email_change_expires_at,
                email_change_sent_at
             FROM ${schema}.users
             WHERE id = $1`,
            [userId],
        );

        expect(result.rows).toEqual([
            {
                display_name_customized: false,
                pending_email: null,
                email_change_token_hash: null,
                email_change_expires_at: null,
                email_change_sent_at: null,
            },
        ]);
    });

    test("stores customized display name and pending email change", async () => {
        const userId = await insertUser();
        const email = `${randomUUID()}@example.test`;
        const tokenHash = randomBytes(32).toString("hex");
        const expiresAt = new Date(Date.now() + 3600000);

        await client.query(
            `UPDATE ${schema}.users
             SET display_name = $1,
                 display_name_customized = TRUE
             WHERE id = $2`,
            ["Rio Viewer", userId],
        );

        await setPendingEmail(
            userId,
            email,
            tokenHash,
            expiresAt
        );

        const result = await client.query(
            `SELECT
                display_name,
                display_name_customized,
                pending_email,
                email_change_token_hash,
                email_change_expires_at,
                email_change_sent_at
             FROM ${schema}.users
             WHERE id = $1`,
            [userId],
        );

        expect(result.rows[0]).toMatchObject({
            display_name: "Rio Viewer",
            display_name_customized: true,
            pending_email: email,
            email_change_token_hash: tokenHash,
            email_change_expires_at: expiresAt,
        });

        expect(
            result.rows[0].email_change_sent_at
        ).toBeInstanceOf(Date);
    });

    test.each([
        ["pending email", null, "a".repeat(64), new Date()],
        ["token hash", "pending@example.test", null, new Date()],
        ["expiration", "pending@example.test", "a".repeat(64), null],
    ])(
        "rejects incomplete email change state without %s",
        async (_, email, tokenHash, expiresAt) => {
            const userId = await insertUser();

            await expect(
                setPendingEmail(
                    userId,
                    email,
                    tokenHash,
                    expiresAt
                )
            ).rejects.toMatchObject({
                code: "23514",
                constraint: "users_email_change_state_check",
            });
        }
    );

    test("enforces case-insensitive email uniqueness", async () => {
        const email = `${randomUUID()}@example.test`;

        await insertUser(email);

        await expect(
            insertUser(email.toUpperCase())
        ).rejects.toMatchObject({
            code: "23505",
            constraint: "users_email_case_insensitive_idx",
        });
    });

    test("enforces case-insensitive pending email uniqueness", async () => {
        const firstUserId = await insertUser();
        const secondUserId = await insertUser();

        const email = `${randomUUID()}@example.test`;
        const expiresAt = new Date(Date.now() + 3600000);

        await setPendingEmail(
            firstUserId,
            email,
            randomBytes(32).toString("hex"),
            expiresAt
        );

        await expect(
            setPendingEmail(
                secondUserId,
                email.toUpperCase(),
                randomBytes(32).toString("hex"),
                expiresAt
            )
        ).rejects.toMatchObject({
            code: "23505",
            constraint: "users_pending_email_case_insensitive_idx",
        });
    });

    test("enforces email change token uniqueness", async () => {
        const firstUserId = await insertUser();
        const secondUserId = await insertUser();

        const tokenHash = randomBytes(32).toString("hex");
        const expiresAt = new Date(Date.now() + 3600000);

        await setPendingEmail(
            firstUserId,
            `${randomUUID()}@example.test`,
            tokenHash,
            expiresAt
        );

        await expect(
            setPendingEmail(
                secondUserId,
                `${randomUUID()}@example.test`,
                tokenHash,
                expiresAt
            )
        ).rejects.toMatchObject({
            code: "23505",
            constraint: "users_email_change_token_hash_idx",
        });
    });

    if (schema === "ci_upgrade") {
        test("preserves existing users and initializes their profile settings", async () => {
            const result = await client.query(
                `SELECT
                    username,
                    email,
                    display_name_customized,
                    pending_email,
                    email_change_token_hash,
                    email_change_expires_at,
                    email_change_sent_at
                 FROM ${schema}.users
                 WHERE id = 900001`,
            );

            expect(result.rows).toEqual([
                {
                    username: "migration_test_user",
                    email: "migration-test@example.com",
                    display_name_customized: false,
                    pending_email: null,
                    email_change_token_hash: null,
                    email_change_expires_at: null,
                    email_change_sent_at: null,
                },
            ]);
        });
    }
});