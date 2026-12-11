import pg from "pg";
import { beforeAll, afterAll, describe, expect, test } from "@jest/globals";

const schemas = ["ci_fresh", "ci_upgrade"];

describe.each(schemas)("V019 ticket delivery migration in %s", schema => {
    let client;
    beforeAll(async () => {
        if (!process.env.DB_TEST_URL) throw new Error("DB_TEST_URL is required");
        client = new pg.Client({ connectionString: process.env.DB_TEST_URL, connectionTimeoutMillis: 5000 });
        await client.connect();
    });
    afterAll(async () => { if (client) await client.end(); });

    test("creates nullable validation tokens and cryptographically random distinct values", async () => {
        const { rows } = await client.query(`SELECT is_nullable FROM information_schema.columns
            WHERE table_schema = $1 AND table_name = 'orders' AND column_name = 'ticket_validation_token'`, [schema]);
        expect(rows).toEqual([{ is_nullable: "YES" }]);
        const tokens = (await client.query(`SELECT ${schema}.new_ticket_validation_token() AS token FROM generate_series(1, 25)`)).rows.map(row => row.token);
        expect(tokens.every(token => /^[a-f0-9]{64}$/.test(token))).toBe(true);
        expect(new Set(tokens).size).toBe(25);
    });

    test("deploys the seat-change trigger and one-row-per-payment delivery table", async () => {
        const trigger = await client.query(`SELECT trigger_name FROM information_schema.triggers
            WHERE trigger_schema = $1 AND event_object_table = 'reservations' AND trigger_name = 'rotate_moved_ticket_tokens'`, [schema]);
        expect(trigger.rowCount).toBe(1);
        const primary = await client.query(`SELECT k.column_name FROM information_schema.table_constraints c
            JOIN information_schema.key_column_usage k ON k.constraint_schema = c.constraint_schema AND k.constraint_name = c.constraint_name
            WHERE c.table_schema = $1 AND c.table_name = 'ticket_email_deliveries' AND c.constraint_type = 'PRIMARY KEY'`, [schema]);
        expect(primary.rows).toEqual([{ column_name: "payment_group_id" }]);
    });
});
