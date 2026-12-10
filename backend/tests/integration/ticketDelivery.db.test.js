import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { beforeAll, afterAll, beforeEach, describe, expect, test } from "@jest/globals";
import { withBookingTransaction, replaceBookingSeats } from "../../dao/booking/bookingWriteDao.js";
import {
    initializeHistoricalTickets, queueNewConfirmedGroups, claimDueDelivery,
    finishDelivery, findConfirmedGroup, readGroupBookings, isCurrentClaim
} from "../../dao/ticket/ticketDao.js";
import { getScreeningSeatAvailability } from "../../services/bookingPersistenceService.js";
import { createTicketService } from "../../services/ticket/ticketService.js";
import { createTicketPayload } from "../../services/ticket/ticketPayload.js";

const databaseUrl = process.env.DB_TEST_URL;
if (!databaseUrl) throw new Error("DB_TEST_URL is required for PostgreSQL integration tests.");
const schema = `ticket_test_${randomUUID().replaceAll("-", "")}`;
const admin = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
const database = new pg.Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}`, connectionTimeoutMillis: 5000 });
const transaction = operation => withBookingTransaction(operation, database);
const service = createTicketService({
    findGroup: (input, db = database) => findConfirmedGroup(input, db),
    readBookings: (id, db = database) => readGroupBookings(id, db), transaction
});

async function id(sql, params = []) {
    return (await database.query(sql, params)).rows[0].id;
}

async function fixture({ upcoming = true, synchronized = true, count = 1 } = {}) {
    const groupId = randomUUID();
    const bookings = [];
    await database.query(`INSERT INTO payment_checkout_groups (id, amount_cents, currency, status, expires_at, completed_at)
        VALUES ($1, $2, 'eur', 'paid', NOW() + INTERVAL '1 hour', NOW())`, [groupId, count * 1250]);
    for (let i = 0; i < count; i += 1) {
        const movie = await id("INSERT INTO movies (title, duration_minutes) VALUES ('Test movie', 120) RETURNING id");
        const theatre = await id("INSERT INTO theatres (name, city, address) VALUES ('Rio', 'Oulu', 'Test address') RETURNING id");
        const room = await id("INSERT INTO rooms (theatre_id, name, capacity) VALUES ($1, 'Room 1', 100) RETURNING id", [theatre]);
        const screening = await id(`INSERT INTO screenings (movie_id, room_id, start_time, end_time, ticket_price)
            VALUES ($1, $2, NOW() + $3::INTERVAL, NOW() + $3::INTERVAL + INTERVAL '2 hours', 12.50) RETURNING id`,
            [movie, room, upcoming ? '1 day' : '-1 day']);
        const attempt = randomUUID();
        const token = randomBytes(32).toString("base64url");
        const tokenHash = createHash("sha256").update(token).digest("hex");
        const bookingId = await id(`INSERT INTO orders (screening_id, guest_email, guest_access_token_hash, status_id,
            checkout_attempt_id, amount_cents, paid_at) VALUES ($1, 'guest@example.test', $2,
            (SELECT id FROM order_statuses WHERE name = 'paid'), $3, 1250, NOW()) RETURNING id`, [screening, tokenHash, attempt]);
        await database.query(`INSERT INTO reservations (order_id, screening_id, seat_row, seat_number, status_id, price)
            VALUES ($1, $2, 1, 2, (SELECT id FROM reservation_statuses WHERE name = 'paid'), 12.50)`, [bookingId, screening]);
        const paymentId = randomUUID();
        await database.query(`INSERT INTO payment_attempts (id, booking_id, checkout_attempt_id, amount_cents, currency, status, expires_at, group_id)
            SELECT $1, $2, $3, 1250, currency, status, expires_at, id FROM payment_checkout_groups WHERE id = $4`,
            [paymentId, bookingId, attempt, groupId]);
        await database.query(`INSERT INTO booking_payment_sync (payment_id, desired_status, synced_at)
            VALUES ($1, 'paid', CASE WHEN $2 THEN NOW() ELSE NULL END)`, [paymentId, synchronized]);
        bookings.push({ bookingId, screening, paymentId, token });
    }
    return { groupId, bookings, input: { paymentGroupId: groupId, bookings: bookings.map(({ bookingId, token }) => ({ bookingId, bookingAccessToken: token })) } };
}

async function delivery(id) {
    return (await database.query("SELECT * FROM ticket_email_deliveries WHERE payment_group_id = $1", [id])).rows[0];
}

describe("Persistent ticket delivery and validation", () => {
    beforeAll(async () => {
        await admin.query(`CREATE SCHEMA "${schema}"`);
        for (const migration of ["V001__initial_schema.sql", "V002__payment.sql", "V006__google_auth.sql",
            "V007__email_verification_and_user_profile.sql", "V009__payment_booking_sync.sql", "V010__booking_persistence.sql",
            "V011__wheelchair_spaces.sql", "V012__ticket_pricing.sql", "V013__unpaid_reservations.sql",
            "V014__guest_booking_access.sql", "V015__reservation_seat_changes.sql", "V017__payment_checkout_groups.sql",
            "V019__ticket_delivery.sql", "V020__fix_ticket_seat_trigger.sql"]) {
            await database.query(await readFile(new URL(`../../../db/migrations/${migration}`, import.meta.url), "utf8"));
        }
    }, 30000);
    afterAll(async () => {
        await database.end();
        try { await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
        finally { await admin.end(); }
    }, 30000);
    beforeEach(async () => {
        await database.query("TRUNCATE movies, theatres, users, orders, payment_checkout_groups CASCADE");
    });

    test("backfills paid historical purchases once and queues only upcoming screenings", async () => {
        const past = await fixture({ upcoming: false });
        const future = await fixture();
        expect(await initializeHistoricalTickets(database)).toBe(2);
        const original = (await readGroupBookings(past.groupId, database))[0].validationToken;
        expect(original).toMatch(/^[a-f0-9]{64}$/);
        expect((await delivery(past.groupId)).status).toBe("idle");
        expect((await delivery(future.groupId)).status).toBe("pending");
        expect(await initializeHistoricalTickets(database)).toBe(0);
        expect((await readGroupBookings(past.groupId, database))[0].validationToken).toBe(original);
        expect((await claimDueDelivery(database)).payment_group_id).toBe(future.groupId);
    });

    test("issues only after the entire payment group has synchronized", async () => {
        const group = await fixture({ synchronized: false, count: 2 });
        await queueNewConfirmedGroups(database);
        expect(await claimDueDelivery(database)).toBeNull();
        await database.query("UPDATE booking_payment_sync SET synced_at = NOW() WHERE payment_id = $1", [group.bookings[0].paymentId]);
        await queueNewConfirmedGroups(database);
        expect(await claimDueDelivery(database)).toBeNull();
        await database.query("UPDATE booking_payment_sync SET synced_at = NOW() WHERE payment_id = $1", [group.bookings[1].paymentId]);
        await queueNewConfirmedGroups(database);
        expect((await readGroupBookings(group.groupId, database)).every(booking => /^[a-f0-9]{64}$/.test(booking.validationToken))).toBe(true);
        expect((await claimDueDelivery(database)).payment_group_id).toBe(group.groupId);
    });

    test("concurrent claims and resends cannot create overlapping delivery cycles", async () => {
        const group = await fixture();
        await queueNewConfirmedGroups(database);
        const claims = (await Promise.all([claimDueDelivery(database), claimDueDelivery(database)])).filter(Boolean);
        expect(claims).toHaveLength(1);
        await finishDelivery(claims[0], { success: true, retry: false, recipient: "guest@example.test" }, database);
        expect(await claimDueDelivery(database)).toBeNull();
        await Promise.all([service.resend(group.input, null), service.resend(group.input, null)]);
        expect(await delivery(group.groupId)).toMatchObject({ cycle: 2, status: "pending", attempts: 0 });
        const second = await claimDueDelivery(database);
        await finishDelivery(second, { success: true, retry: false }, database);
        await expect(service.resend(group.input, null)).rejects.toMatchObject({ status: 429 });
        expect(await claimDueDelivery(database)).toBeNull();
    });

    test("seat availability works when expiration updates no reservations", async () => {
        const group = await fixture();
        await queueNewConfirmedGroups(database);
        const before = (await readGroupBookings(group.groupId, database))[0];
        const result = await getScreeningSeatAvailability(group.bookings[0].screening, { transaction });

        expect(result).toEqual({
            screeningId: group.bookings[0].screening,
            capacity: 100,
            occupiedSeats: [{ row: 1, number: 2 }]
        });
        expect((await readGroupBookings(group.groupId, database))[0].validationToken).toBe(before.validationToken);
        expect(await delivery(group.groupId)).toMatchObject({ revision: 1, cycle: 1, status: "pending" });
    });

    test("seat availability releases expired holds without rotating paid tickets", async () => {
        const group = await fixture();
        await queueNewConfirmedGroups(database);
        const before = (await readGroupBookings(group.groupId, database))[0];
        const screening = group.bookings[0].screening;
        const now = Date.now();
        const held = [];

        for (const [number, expiresAt] of [[3, now - 60000], [4, now + 60000]]) {
            const bookingId = await id(`INSERT INTO orders (screening_id, guest_email, status_id,
                hold_expires_at, amount_cents) VALUES ($1, 'guest@example.test',
                (SELECT id FROM order_statuses WHERE name = 'held'), $2, 1250) RETURNING id`,
                [screening, new Date(expiresAt)]);
            await database.query(`INSERT INTO reservations (order_id, screening_id, seat_row, seat_number, status_id, price)
                VALUES ($1, $2, 1, $3, (SELECT id FROM reservation_statuses WHERE name = 'held'), 12.50)`,
                [bookingId, screening, number]);
            held.push(bookingId);
        }

        const result = await getScreeningSeatAvailability(screening, { transaction, now: () => now });
        expect(result.occupiedSeats).toEqual([{ row: 1, number: 2 }, { row: 1, number: 4 }]);
        const { rows } = await database.query(`SELECT o.id, os.name AS status, o.ticket_validation_token AS token,
            r.released_at IS NOT NULL AS released, rs.name AS reservation_status
            FROM orders o JOIN order_statuses os ON os.id = o.status_id
            JOIN reservations r ON r.order_id = o.id JOIN reservation_statuses rs ON rs.id = r.status_id
            WHERE o.id = ANY($1::INTEGER[]) ORDER BY o.id`, [held]);
        expect(rows).toEqual([
            { id: held[0], status: "expired", token: null, released: true, reservation_status: "expired" },
            { id: held[1], status: "held", token: null, released: false, reservation_status: "held" }
        ]);
        expect((await readGroupBookings(group.groupId, database))[0].validationToken).toBe(before.validationToken);
        expect(await delivery(group.groupId)).toMatchObject({ revision: 1, cycle: 1, status: "pending" });
        expect(await getScreeningSeatAvailability(screening, { transaction, now: () => now })).toEqual(result);
    });

    test("a paid seat move rotates only that booking and supersedes the whole PDF delivery", async () => {
        const group = await fixture({ count: 2 });
        await queueNewConfirmedGroups(database);
        const before = await readGroupBookings(group.groupId, database);
        const payload = createTicketPayload(before[0]);
        expect(await service.validate(payload)).toBe(true);
        const claim = await claimDueDelivery(database);
        await transaction(client => replaceBookingSeats({ bookingId: before[0].bookingId,
            screeningId: before[0].screeningId, status: "paid",
            tickets: [{ row: 1, number: 3, ticketType: "adult", discountType: null, priceCents: 1250 }]
        }, client));
        const after = await readGroupBookings(group.groupId, database);
        expect(after[0].validationToken).not.toBe(before[0].validationToken);
        expect(after[1].validationToken).toBe(before[1].validationToken);
        expect(await service.validate(payload)).toBe(false);
        expect(await service.validate(createTicketPayload(after[0]))).toBe(true);
        expect(await isCurrentClaim(claim, database)).toBe(false);
        expect(await claimDueDelivery(database)).toBeNull();
        await finishDelivery(claim, { success: true, retry: false }, database);
        expect(await delivery(group.groupId)).toMatchObject({ revision: 2, status: "pending", attempts: 0 });
        expect((await claimDueDelivery(database)).revision).toBe(2);
    });

    test("rollback preserves the old ticket and does not enqueue a seat change", async () => {
        const group = await fixture();
        await queueNewConfirmedGroups(database);
        const before = (await readGroupBookings(group.groupId, database))[0];
        await expect(transaction(async client => {
            await replaceBookingSeats({ bookingId: before.bookingId, screeningId: before.screeningId, status: "paid",
                tickets: [{ row: 1, number: 3, ticketType: "adult", discountType: null, priceCents: 1250 }]
            }, client);
            throw new Error("rollback");
        })).rejects.toThrow("rollback");
        expect((await readGroupBookings(group.groupId, database))[0]).toEqual(before);
        expect((await delivery(group.groupId)).revision).toBe(1);
    });
});
