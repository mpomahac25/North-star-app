import { randomUUID } from "node:crypto";
import { preparePaymentAttempt, synchronizePendingBookingPayment } from "../../services/paymentService.js";
import { stageVerifiedStripeEvent, getCheckoutSessionStatus } from "../../services/paymentPersistenceService.js";
import { validatePaymentTransition } from "../../../services/booking/services/bookingRules.js";
import { synchronizeBookingPayment } from "../../services/bookingPersistenceService.js";
import { planBookingCreation, planBookingCheckout } from "../../../services/booking/services/bookingLifecycleService.js";
import bookingApp from "../../../services/booking/app.js";
import { planBookingCreation as planCreationOverHttp, planBookingSeatChange as planSeatChangeOverHttp } from "../../services/bookingRulesClient.js";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, test } from "@jest/globals";

import { findBookingById, listBookingSeats, listOccupiedSeatsForScreening } from "../../dao/booking/bookingReadDao.js";
import { findPaymentById, findPaymentByStripeSessionId, findPendingBookingPaymentSync,
    listPendingBookingPaymentSync } from "../../dao/payment/paymentReadDao.js";
import { storeCheckoutSession, markBookingPaymentSynced, finalizeSyncedWebhookEvents } from "../../dao/payment/paymentWriteDao.js";

import {
    withBookingTransaction,
    insertBookingSeats,
    updateBookingPaymentResult,
    expireInactiveBookings,
    replaceBookingSeats
} from "../../dao/booking/bookingWriteDao.js";

import {
    createHeldBooking,
    createHeldBookingBatch,
    changeBookingSeats,
    preparePersistedBookingCheckout
} from "../../services/bookingPersistenceService.js";

import {
    createPaymentGroup,
    updatePaymentStatus
} from "../../dao/payment/paymentWriteDao.js";

const databaseUrl = process.env.DB_TEST_URL;

if (!databaseUrl) {
    throw new Error("DB_TEST_URL is required for PostgreSQL integration tests.");
}

const schemaName = `booking_test_${randomUUID().replaceAll("-", "")}`;
const adminPool = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
const databasePool = new pg.Pool({
    connectionString: databaseUrl,
    options: `-c search_path=${schemaName}`,
    connectionTimeoutMillis: 5000
});
let schemaCreated = false;

const transaction = operation => withBookingTransaction(operation, databasePool);

function testPricing({ unitPriceCents, seats }) {
    return {
        valid: true,
        currency: "eur",
        amountCents: unitPriceCents * seats.length,
        tickets: seats.map(seat => ({
            row: seat.row,
            number: seat.number,
            ticketType: seat.ticketType ?? "adult",
            discountType: null,
            priceCents: unitPriceCents
        }))
    };
}

async function seedScreening() {
    const movie = await databasePool.query(
        "INSERT INTO movies (title, duration_minutes) VALUES ($1, 120) RETURNING id",
        [`Booking test ${randomUUID()}`]
    );
    const theatre = await databasePool.query(
        "INSERT INTO theatres (name, city, address) VALUES ($1, 'Oulu', 'Test address') RETURNING id",
        [`Theatre ${randomUUID()}`]
    );
    const room = await databasePool.query(
        "INSERT INTO rooms (theatre_id, name, capacity) VALUES ($1, 'Room A', 100) RETURNING id",
        [theatre.rows[0].id]
    );
    const screening = await databasePool.query(
        `INSERT INTO screenings
            (movie_id, room_id, start_time, end_time, ticket_price)
         VALUES ($1, $2, NOW() + INTERVAL '1 day',
                 NOW() + INTERVAL '1 day 2 hours', 12.50)
         RETURNING id`,
        [movie.rows[0].id, room.rows[0].id]
    );
    return screening.rows[0].id;
}

function createBooking(screeningId, email, seats = [{ row: 3, number: 25 }], now = Date.now()) {
    return createHeldBooking({ screeningId, email, seats }, {
        transaction,
        plan: details => planBookingCreation(details, { calculatePricing: testPricing }),
        now: () => now
    });
}

async function prepareCheckout(booking, now) {
    const stored = await findBookingById(booking.bookingId, databasePool);
    const result = await preparePersistedBookingCheckout([{ bookingId: booking.bookingId, guestToken: booking.bookingAccessToken }], {
        transaction, customer: stored.userId == null ? null : { id: stored.userId },
        plan: details => planBookingCheckout(details), now: () => now
    });
    return { ...result.bookings[0], paymentExpiresAt: result.paymentExpiresAt, currency: result.currency, email: result.email };
}


async function withLiveBookingService(operation) {
    const server = await new Promise(resolve => {
        const instance = bookingApp.listen(0, "127.0.0.1", () => resolve(instance));
    });
    try {
        return await operation(`http://127.0.0.1:${server.address().port}`);
    } finally {
        await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
}

describe("Persistent booking lifecycle with PostgreSQL", () => {
    beforeAll(async () => {
        await adminPool.query(`CREATE SCHEMA "${schemaName}"`);
        schemaCreated = true;

        for (const migrationName of [
            "V001__initial_schema.sql",
            "V002__payment.sql",
            "V009__payment_booking_sync.sql",
            "V010__booking_persistence.sql",
            "V011__wheelchair_spaces.sql",
            "V012__ticket_pricing.sql",
            "V013__unpaid_reservations.sql",
            "V014__guest_booking_access.sql",
            "V015__reservation_seat_changes.sql",
            "V017__payment_checkout_groups.sql"
        ]) {
            const sql = await readFile(
                new URL(`../../../db/migrations/${migrationName}`, import.meta.url),
                "utf8"
            );
            await databasePool.query(sql);
        }
    }, 30000);

    afterAll(async () => {
        try {
            await databasePool.end();
        } finally {
            try {
                if (schemaCreated) {
                    await adminPool.query(`DROP SCHEMA "${schemaName}" CASCADE`);
                }
            } finally {
                await adminPool.end();
            }
        }
    }, 30000);

    test("creates a guest order and all requested seats atomically", async () => {
        const screeningId = await seedScreening();
        const result = await createBooking(screeningId, `${randomUUID()}@example.test`, [
            { row: 3, number: 25 },
            { row: 3, number: 26 }
        ]);

        const order = await findBookingById(result.bookingId, databasePool);
        const seats = await listBookingSeats(result.bookingId, databasePool);

        expect(order).toMatchObject({
            id: result.bookingId,
            screeningId,
            status: "held",
            amountCents: 2500,
            currency: "eur"
        });
        expect(order.userId).toBeNull();
        expect(seats.map(seat => [seat.row, seat.number])).toEqual([[3, 25], [3, 26]]);
        expect(seats.every(seat => seat.releasedAt === null)).toBe(true);
    });

    test("concurrent requests cannot book the same seat twice", async () => {
        const screeningId = await seedScreening();
        const results = await Promise.allSettled([
            createBooking(screeningId, `${randomUUID()}@example.test`),
            createBooking(screeningId, `${randomUUID()}@example.test`)
        ]);

        expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
        const rejection = results.find(result => result.status === "rejected");
        expect(rejection.reason).toMatchObject({
            status: 409,
            code: "SEAT_UNAVAILABLE"
        });
        expect(await listOccupiedSeatsForScreening(screeningId, databasePool))
            .toEqual([{ row: 3, number: 25 }]);
    });

    test("wheelchair spaces are booked independently and cannot be double-booked", async () => {
        const screeningId = await seedScreening();

        const first = await createBooking(
            screeningId,
            `${randomUUID()}@example.test`,
            [{ row: 0, number: 1 }]
        );

        const second = await createBooking(
            screeningId,
            `${randomUUID()}@example.test`,
            [{ row: 0, number: 2 }]
        );

        expect(first.bookingId).not.toBe(second.bookingId);

        const occupied = await listOccupiedSeatsForScreening(
            screeningId,
            databasePool
        );

        expect(occupied).toEqual([
            { row: 0, number: 1 },
            { row: 0, number: 2 }
        ]);

        await expect(
            createBooking(
                screeningId,
                `${randomUUID()}@example.test`,
                [{ row: 0, number: 1 }]
            )
        ).rejects.toMatchObject({
            status: 409,
            code: "SEAT_UNAVAILABLE"
        });
    });

    test("rolls back both the order and seats after a write failure", async () => {
        const screeningId = await seedScreening();
        const email = `${randomUUID()}@example.test`;

        await expect(createHeldBooking({
            screeningId,
            email,
            seats: [{ row: 3, number: 25 }]
        }, {
            transaction,
            plan: details => planBookingCreation(details, { calculatePricing: testPricing }),
            createSeats: async (details, client) => {
                await insertBookingSeats(details, client);
                throw new Error("Simulated post-insert failure");
            }
        })).rejects.toThrow("Simulated post-insert failure");

        const result = await databasePool.query(
            "SELECT COUNT(*)::integer AS count FROM orders WHERE guest_email = $1",
            [email]
        );
        expect(result.rows[0].count).toBe(0);
        expect(await listOccupiedSeatsForScreening(screeningId, databasePool))
            .toEqual([]);
    });

    test("Checkout grants ten new minutes without releasing the original seat", async () => {
        const screeningId = await seedScreening();
        const selectionTime = Date.now();
        const booking = await createBooking(
            screeningId,
            `${randomUUID()}@example.test`,
            [{ row: 3, number: 25 }],
            selectionTime
        );

        const checkoutTime = selectionTime + 13 * 60 * 1000;
        const checkout = await prepareCheckout(booking, checkoutTime);

        expect(Date.parse(checkout.paymentExpiresAt)).toBe(
            checkoutTime + 10 * 60 * 1000
        );

        const order = await findBookingById(booking.bookingId, databasePool);
        expect(order.status).toBe("pending_payment");
        expect(order.checkoutAttemptId).toBe(checkout.checkoutAttemptId);
        expect(await listOccupiedSeatsForScreening(screeningId, databasePool))
            .toEqual([{ row: 3, number: 25 }]);
    });

    test("a confirmed expired payment releases seats for another customer", async () => {
        const screeningId = await seedScreening();
        const selectionTime = Date.now();
        const booking = await createBooking(
            screeningId,
            `${randomUUID()}@example.test`,
            [{ row: 3, number: 25 }],
            selectionTime
        );
        const checkout = await prepareCheckout(booking, selectionTime);

        const changed = await transaction(client => updateBookingPaymentResult({
            bookingId: booking.bookingId,
            checkoutAttemptId: checkout.checkoutAttemptId,
            expectedStatus: "pending_payment",
            status: "expired"
        }, client));
        expect(changed).toBe(true);

        const replacement = await createBooking(
            screeningId,
            `${randomUUID()}@example.test`
        );
        expect(replacement.bookingId).not.toBe(booking.bookingId);
        expect(await listOccupiedSeatsForScreening(screeningId, databasePool))
            .toEqual([{ row: 3, number: 25 }]);
    });

    test("abandoned checkout with no attempt expires and releases seats", async () => {
        const screeningId = await seedScreening();
        const selectionTime = Date.now();
        const booking = await createBooking(
            screeningId,
            `${randomUUID()}@example.test`,
            [{ row: 3, number: 25 }],
            selectionTime
        );
        const checkout = await prepareCheckout(booking, selectionTime);
        const expiration = await expireInactiveBookings({
            now: new Date(Date.parse(checkout.paymentExpiresAt) + 60 * 1000)
        }, databasePool);

        expect(expiration.orphanedCheckoutExpired).toBe(1);
        expect(expiration.seatsReleased).toBe(1);
        expect(await listOccupiedSeatsForScreening(screeningId, databasePool))
            .toEqual([]);
    });

    test("persists individual discounted prices and their metadata", async () => {
        const screeningId = await seedScreening();

        const booking = await createHeldBooking({
            screeningId,
            email: `${randomUUID()}@example.test`,
            seats: [
                {
                    row: 3,
                    number: 25,
                    ticketType: "adult"
                },
                {
                    row: 3,
                    number: 26,
                    ticketType: "child"
                }
            ]
        }, {
            transaction,

            plan: details => planBookingCreation(details, { calculatePricing: () => ({
                valid: true,
                currency: "eur",
                amountCents: 1875,
                tickets: [
                    {
                        row: 3,
                        number: 25,
                        ticketType: "adult",
                        discountType: null,
                        priceCents: 1250
                    },
                    {
                        row: 3,
                        number: 26,
                        ticketType: "child",
                        discountType: "child",
                        priceCents: 625
                    }
                ]
            }) })
        });

        const result = await databasePool.query(
            `SELECT
            seat_number,
            price,
            ticket_type,
            discount_type
         FROM reservations
         WHERE order_id = $1
         ORDER BY seat_number`,
            [booking.bookingId]
        );

        expect(result.rows).toHaveLength(2);

        expect(result.rows[0]).toMatchObject({
            seat_number: 25,
            ticket_type: "adult",
            discount_type: null
        });

        expect(Number(result.rows[0].price)).toBe(12.50);

        expect(result.rows[1]).toMatchObject({
            seat_number: 26,
            ticket_type: "child",
            discount_type: "child"
        });

        expect(Number(result.rows[1].price)).toBe(6.25);

        const order = await findBookingById(
            booking.bookingId,
            databasePool
        );

        expect(order.amountCents).toBe(1875);
    });

    test("seat replacement releases old seats and preserves ticket prices", async () => {
        const screeningId = await seedScreening();

        const booking = await createBooking(
            screeningId,
            `${randomUUID()}@example.test`,
            [
                { row: 3, number: 25 },
                { row: 3, number: 26 }
            ]
        );

        const originalSeats = await listBookingSeats(
            booking.bookingId,
            databasePool
        );

        await transaction(client => replaceBookingSeats({
            bookingId: booking.bookingId,
            screeningId,
            status: "held",
            tickets: [
                {
                    row: 4,
                    number: 35,
                    ticketType: originalSeats[0].ticketType,
                    discountType: originalSeats[0].discountType,
                    priceCents: originalSeats[0].priceCents
                },
                {
                    row: 4,
                    number: 36,
                    ticketType: originalSeats[1].ticketType,
                    discountType: originalSeats[1].discountType,
                    priceCents: originalSeats[1].priceCents
                }
            ]
        }, client));

        const allSeats = await listBookingSeats(
            booking.bookingId,
            databasePool
        );

        const active = allSeats.filter(
            seat => seat.releasedAt === null
        );

        const moved = allSeats.filter(
            seat => seat.status === "moved"
        );

        expect(active).toHaveLength(2);
        expect(moved).toHaveLength(2);

        expect(active.map(seat => [seat.row, seat.number]))
            .toEqual([
                [4, 35],
                [4, 36]
            ]);

        expect(active.map(seat => seat.priceCents))
            .toEqual(
                originalSeats.map(seat => seat.priceCents)
            );

        const occupied = await listOccupiedSeatsForScreening(
            screeningId,
            databasePool
        );

        expect(occupied).toEqual([
            { row: 4, number: 35 },
            { row: 4, number: 36 }
        ]);

        const persistedBooking = await findBookingById(
            booking.bookingId,
            databasePool
        );

        expect(persistedBooking.amountCents)
            .toBe(booking.amountCents);
    });

    test("booking microservice HTTP decisions are committed to PostgreSQL by the backend", async () => {
        await withLiveBookingService(async bookingUrl => {
            const screeningId = await seedScreening();
            const email = `${randomUUID()}@example.test`;
            const result = await createHeldBooking({
                screeningId, email,
                seats: [{ row: 3, number: 25 }]
            }, {
                transaction,
                plan: details => planCreationOverHttp(details, { bookingUrl })
            });
            expect(result).toMatchObject({ amountCents: 1250, status: "held" });
            const stored = await findBookingById(result.bookingId, databasePool);
            expect(stored).toMatchObject({ screeningId, status: "held", amountCents: 1250 });
            expect(await listOccupiedSeatsForScreening(screeningId, databasePool))
                .toEqual([{ row: 3, number: 25 }]);
        });
    });

    test("a paid registered customer moves seats through the booking microservice without changing the sale", async () => {
        await withLiveBookingService(async bookingUrl => {
            const screeningId = await seedScreening();
            const email = `${randomUUID()}@example.test`;
            const user = await databasePool.query(
                "INSERT INTO users (username, email, password_hash) VALUES ($1, $2, 'unused') RETURNING id",
                [`user-${randomUUID()}`, email]
            );
            const userId = user.rows[0].id;
            const order = await createHeldBooking({
                screeningId, email, userId,
                seats: [{ row: 3, number: 25 }]
            }, {
                transaction,
                plan: details => planCreationOverHttp(details, { bookingUrl })
            });
            const checkout = await prepareCheckout(order, Date.now());
            expect(await transaction(client => updateBookingPaymentResult({
                bookingId: order.bookingId,
                checkoutAttemptId: checkout.checkoutAttemptId,
                expectedStatus: "pending_payment", status: "paid"
            }, client))).toBe(true);
            const original = (await listBookingSeats(order.bookingId, databasePool))
                .find(seat => seat.releasedAt === null);
            const changed = await changeBookingSeats(order.bookingId, [{
                reservationId: original.id, row: 4, number: 35
            }], { customer: { id: userId } }, {
                transaction,
                findBooking: id => findBookingById(id, databasePool),
                plan: details => planSeatChangeOverHttp(details, { bookingUrl })
            });
            expect(changed).toMatchObject({ status: "paid", amountCents: order.amountCents,
                seats: [{ row: 4, number: 35, priceCents: original.priceCents }]
            });
            const allSeats = await listBookingSeats(order.bookingId, databasePool);
            expect(allSeats).toHaveLength(2);
            expect(allSeats.find(seat => seat.id === original.id)).toMatchObject({ status: "moved" });
            expect(allSeats.find(seat => seat.releasedAt === null)).toMatchObject({
                row: 4, number: 35, status: "paid", priceCents: original.priceCents
            });
            const persisted = await findBookingById(order.bookingId, databasePool);
            expect(persisted).toMatchObject({ status: "paid", amountCents: order.amountCents });
            expect(await listOccupiedSeatsForScreening(screeningId, databasePool))
                .toEqual([{ row: 4, number: 35 }]);
        });
    });

    test.each(["paid", "expired", "failed"])(
        "persists a singleton payment group and transitions it to %s",
        async (status) => {
            const screeningId = await seedScreening();
            const booking = await createBooking(screeningId, `${randomUUID()}@example.test`);
            const checkout = await prepareCheckout(booking, Date.now());
            const id = randomUUID();
            const paymentId = await transaction(client => createPaymentGroup({ id,
                bookings: [{ bookingId: booking.bookingId, checkoutAttemptId: checkout.checkoutAttemptId, amountCents: checkout.amountCents }],
                amountCents: checkout.amountCents, currency: checkout.currency, expiresAt: checkout.paymentExpiresAt,
                stripeRequest: { metadata: { paymentGroupId: id } }
            }, client));
            expect(paymentId).toBe(id);
            expect(await findPaymentById(id, databasePool)).toMatchObject({ id,
                bookings: [{ bookingId: booking.bookingId, checkoutAttemptId: checkout.checkoutAttemptId, amountCents: checkout.amountCents }],
                amountCents: checkout.amountCents, currency: "eur", status: "creating" });
            expect(await updatePaymentStatus({ paymentGroupId: id, expectedStatus: "creating", status }, databasePool)).toBe(true);
            const updatedPayment = await findPaymentById(id, databasePool);
            expect(updatedPayment.status).toBe(status);
            expect(updatedPayment.completedAt).toBeInstanceOf(Date);
            const allocations = await databasePool.query("SELECT status FROM payment_attempts WHERE group_id = $1", [id]);
            expect(allocations.rows).toEqual([{ status }]);
        });

    test("creates multiple bookings with authoritative prices and a common hold deadline", async () => {
        const first = await seedScreening();
        const second = await seedScreening();

        const result = await createHeldBookingBatch({
            email: `${randomUUID()}@example.test`,
            items: [
                {
                    screeningId: first,
                    seats: [
                        {
                            row: 3,
                            number: 25,
                            ticketType: "adult"
                        },
                        {
                            row: 3,
                            number: 26,
                            ticketType: "child"
                        }
                    ]
                },
                {
                    screeningId: second,
                    seats: [
                        {
                            row: 0,
                            number: 1,
                            ticketType: "adult"
                        }
                    ]
                }
            ]
        }, {
            transaction,
            plan: planBookingCreation
        });

        expect(result.bookings).toHaveLength(2);
        expect(result.amountCents).toBe(3125);

        expect(
            result.bookings.map(booking => booking.amountCents)
        ).toEqual([1875, 1250]);

        for (const booking of result.bookings) {
            expect(booking.holdExpiresAt)
                .toBe(result.holdExpiresAt);

            expect(booking.bookingAccessToken).toBeTruthy();

            const stored = await findBookingById(
                booking.bookingId,
                databasePool
            );

            expect(stored.status).toBe("held");
            expect(stored.amountCents).toBe(booking.amountCents);
        }
    });

    test("rolls back all cart bookings when any requested seat is unavailable", async () => {
        const first = await seedScreening();
        const second = await seedScreening();

        await createBooking(
            second,
            `${randomUUID()}@example.test`
        );

        await expect(createHeldBookingBatch({
            email: `${randomUUID()}@example.test`,
            items: [
                {
                    screeningId: first,
                    seats: [{ row: 3, number: 25 }]
                },
                {
                    screeningId: second,
                    seats: [{ row: 3, number: 25 }]
                }
            ]
        }, {
            transaction,
            plan: planBookingCreation
        })).rejects.toMatchObject({
            code: "SEAT_UNAVAILABLE"
        });

        expect(
            await listOccupiedSeatsForScreening(
                first,
                databasePool
            )
        ).toEqual([]);

        const orders = await databasePool.query(
            `SELECT COUNT(*)::INTEGER AS count
         FROM orders
         WHERE screening_id = $1`,
            [first]
        );

        expect(orders.rows[0].count).toBe(0);
    });

    test("calculates loyalty discounts across screenings within the same cart", async () => {
        const first = await seedScreening();
        const second = await seedScreening();
        const third = await seedScreening();

        const email = `${randomUUID()}@example.test`;

        const user = await databasePool.query(
            `INSERT INTO users (username, email, password_hash)
         VALUES ($1, $2, 'unused')
         RETURNING id`,
            [`user-${randomUUID()}`, email]
        );

        const userId = user.rows[0].id;

        // Eight previously committed tickets.
        await createHeldBooking({
            screeningId: first,
            email,
            userId,
            seats: Array.from(
                { length: 8 },
                (_, index) => ({
                    row: 1,
                    number: index + 2
                })
            )
        }, {
            transaction,
            plan: planBookingCreation
        });

        const result = await createHeldBookingBatch({
            email,
            userId,
            items: [
                {
                    screeningId: second,
                    seats: [{ row: 3, number: 25 }]
                },
                {
                    screeningId: third,
                    seats: [{ row: 3, number: 25 }]
                }
            ]
        }, {
            transaction,
            plan: planBookingCreation
        });

        // Ninth ticket.
        expect(result.bookings[0].tickets[0]).toMatchObject({
            discountType: null,
            priceCents: 1250
        });

        // Tenth ticket.
        expect(result.bookings[1].tickets[0]).toMatchObject({
            discountType: "loyalty",
            priceCents: 625
        });

        expect(result.amountCents).toBe(1875);
    });

    function paymentOptions(overrides = {}) {
        return {
            transaction,
            prepare: (requests, options) => preparePersistedBookingCheckout(requests, {
                ...options, plan: planBookingCheckout
            }),
            // HTTP integration tests exercise the actual payment planner. Here
            // inject its instruction to test PostgreSQL's transaction boundary.
            plan: async (details, attempts) => attempts.length
                ? { action: "reuse", paymentGroupId: attempts[0].id }
                : { action: "create", stripeRequest: { metadata: { paymentGroupId: details.proposedPaymentGroupId } } },
            ...overrides
        };
    }

    async function createPair() {
        const email = `${randomUUID()}@example.test`;
        const first = await createBooking(await seedScreening(), email);
        const second = await createBooking(await seedScreening(), email);
        return [first, second].map(booking => ({ bookingId: booking.bookingId, guestToken: booking.bookingAccessToken }));
    }

    test("concurrent requests persist one payment group and two allocations, then synchronize every booking", async () => {
        const requests = await createPair();
        const [first, repeated] = await Promise.all([
            preparePaymentAttempt(requests, paymentOptions()),
            preparePaymentAttempt([...requests].reverse(), paymentOptions())
        ]);
        const group = first.payment;
        expect(repeated.payment.id).toBe(group.id);
        expect(group.bookings).toHaveLength(2);
        expect(group.amountCents).toBe(2500);
        const sessionId = `cs_test_${randomUUID().replaceAll("-", "")}`;
        expect(await storeCheckoutSession(group.id, sessionId, "https://checkout.stripe.com/example", databasePool)).toBe(true);
        const event = { paymentGroupId: group.id, eventId: `evt_${randomUUID()}`, eventType: "checkout.session.completed",
            stripeSessionId: sessionId, stripePaymentIntentId: `pi_${randomUUID()}` };
        const stageOptions = { transaction, plan: async () => ({ outcome: "paid", shouldUpdate: true, needsBookingUpdate: true,
            stripePaymentIntentId: event.stripePaymentIntentId }) };
        const staged = await stageVerifiedStripeEvent(event, stageOptions);
        expect(staged.bookingUpdates).toHaveLength(2);
        const status = () => getCheckoutSessionStatus(sessionId, { findPayment: id => findPaymentByStripeSessionId(id, databasePool) });
        expect(await status()).toMatchObject({ status: "paid", bookingConfirmed: false });
        const sync = entry => synchronizePendingBookingPayment(entry, {
            findPending: id => findPendingBookingPaymentSync(id, databasePool),
            synchronize: item => synchronizeBookingPayment(item, { transaction, validate: validatePaymentTransition }),
            markSynced: (id, value) => markBookingPaymentSynced(id, value, databasePool)
        });
        await sync(staged.bookingUpdates[0]);
        expect(await status()).toMatchObject({ status: "paid", bookingConfirmed: false });
        expect(await finalizeSyncedWebhookEvents(databasePool)).toBe(0);
        await sync(staged.bookingUpdates[1]);
        expect(await status()).toMatchObject({ status: "paid", bookingConfirmed: true });
        expect(await finalizeSyncedWebhookEvents(databasePool)).toBe(1);
        expect((await listPendingBookingPaymentSync(100, databasePool)).filter(entry =>
            staged.bookingUpdates.some(item => item.paymentId === entry.paymentId))).toEqual([]);
        expect(await stageVerifiedStripeEvent(event, stageOptions)).toMatchObject({ alreadyProcessed: true });
        for (const item of requests) expect((await findBookingById(item.bookingId, databasePool)).status).toBe("paid");
    });

    test("rolls back both prepared bookings and allocations if group persistence fails", async () => {
        const requests = await createPair();
        await expect(preparePaymentAttempt(requests, paymentOptions({ createGroup: async (group, client) => {
            await createPaymentGroup(group, client);
            throw new Error("Injected group persistence failure");
        } }))).rejects.toThrow("Injected group persistence failure");
        for (const item of requests) expect((await findBookingById(item.bookingId, databasePool)).status).toBe("held");
        const result = await databasePool.query("SELECT id FROM payment_attempts WHERE booking_id = ANY($1::integer[])", [requests.map(item => item.bookingId)]);
        expect(result.rows).toHaveLength(0);
    });
});
