import { createHash } from "node:crypto";
import express from "express";
import request from "supertest";
import { createBookingRouter } from "../../routes/bookingRoutes.js";

function createTestApp() {
    const app = express();
    app.use(express.json());
    app.use(createBookingRouter());
    return app;
}

const BOOKING = {
    screeningId: 7,
    email: "guest@example.com",
    capacity: 100,
    seats: [
        { row: 3, number: 25 },
        { row: 3, number: 26 }
    ]
};

describe("Booking validation API", () => {
    test("accepts a valid booking request", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/validate")
            .send(BOOKING)
            .expect(200);
        expect(response.body).toEqual({ valid: true });
    });

    test("rejects duplicate seats", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/validate")
            .send({ ...BOOKING, seats: [{ row: 3, number: 25 }, { row: 3, number: 25 }] })
            .expect(400);
        expect(response.body.error.code).toBe("DUPLICATE_SEATS");
    });

    test("rejects the cinema-reserved seat", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/validate")
            .send({ ...BOOKING, seats: [{ row: 1, number: 1 }] })
            .expect(409);
        expect(response.body.error.code).toBe("SEAT_RESERVED");
    });

    test("rejects invalid seat coordinates", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/validate")
            .send({ ...BOOKING, seats: [{ row: 13, number: 5 }] })
            .expect(400);
        expect(response.body.error.code).toBe("INVALID_SEATS");
    });

    test("accepts valid wheelchair spaces", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/validate")
            .send({
                ...BOOKING,
                seats: [
                    { row: 0, number: 1 },
                    { row: 0, number: 10 },
                    { row: 3, number: 25 }
                ]
            })
            .expect(200);

        expect(response.body).toEqual({ valid: true });
    });

    test("rejects nonexistent wheelchair spaces", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/validate")
            .send({
                ...BOOKING,
                seats: [
                    { row: 0, number: 11 }
                ]
            })
            .expect(400);

        expect(response.body.error.code).toBe(
            "INVALID_WHEELCHAIR_SPACE"
        );
    });

    test("rejects negative wheelchair identifiers", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/validate")
            .send({
                ...BOOKING,
                seats: [
                    { row: 0, number: -1 }
                ]
            })
            .expect(400);

        expect(response.body.error.code).toBe(
            "INVALID_SEATS"
        );
    });

    test("rejects duplicate wheelchair spaces", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/validate")
            .send({
                ...BOOKING,
                seats: [
                    { row: 0, number: 3 },
                    { row: 0, number: 3 }
                ]
            })
            .expect(400);

        expect(response.body.error.code).toBe(
            "DUPLICATE_SEATS"
        );
    });

    test("accepts globally numbered regular seats", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/validate")
            .send({
                ...BOOKING,
                seats: [
                    { row: 2, number: 11 },
                    { row: 2, number: 14 }
                ]
            })
            .expect(200);

        expect(response.body).toEqual({ valid: true });
    });

    test("rejects the old per-row numbering scheme", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/validate")
            .send({
                ...BOOKING,
                seats: [
                    { row: 3, number: 5 }
                ]
            })
            .expect(400);

        expect(response.body.error.code).toBe("INVALID_SEATS");
    });

    test("rejects the skipped global Seat #13", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/validate")
            .send({
                ...BOOKING,
                seats: [
                    { row: 2, number: 13 }
                ]
            })
            .expect(400);

        expect(response.body.error.code).toBe("INVALID_SEATS");
    });

    test("rejects Row 13 in a 200-seat room", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/validate")
            .send({
                ...BOOKING,
                capacity: 200,
                seats: [
                    { row: 13, number: 122 }
                ]
            })
            .expect(400);

        expect(response.body.error.code).toBe("INVALID_SEATS");
    });

    test("allows Checkout near the original hold deadline", async () => {
        const now = new Date().toISOString();
        const response = await request(createTestApp())
            .post("/internal/bookings/checkout/plan")
            .send({ customer: { id: 12 }, now, bookings: [{
                booking: { id: 123, userId: 12, email: "customer@example.com", amountCents: 1250, currency: "eur",
                    status: "held", holdExpiresAt: new Date(Date.parse(now) + 120000).toISOString() },
                screeningStartTime: new Date(Date.parse(now) + 86400000).toISOString()
            }] }).expect(200);
        expect(response.body).toMatchObject({ valid: true, action: "start", paymentExpiresAt: new Date(Date.parse(now) + 600000).toISOString() });
    });

    test("rejects expired selection holds", async () => {
        const now = new Date().toISOString();
        const response = await request(createTestApp())
            .post("/internal/bookings/checkout/plan")
            .send({ customer: { id: 12 }, now, bookings: [{
                booking: { id: 123, userId: 12, email: "customer@example.com", amountCents: 1250, currency: "eur",
                    status: "held", holdExpiresAt: new Date(Date.parse(now) - 60000).toISOString() },
                screeningStartTime: new Date(Date.parse(now) + 86400000).toISOString()
            }] }).expect(409);
        expect(response.body.error.code).toBe("SELECTION_EXPIRED");
    });

    test("accepts pending-to-paid transitions", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/payment-result/validate")
            .send({ currentStatus: "pending_payment", status: "paid" })
            .expect(200);
        expect(response.body).toEqual({ valid: true });
    });

    test("rejects expired-to-paid transitions", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/payment-result/validate")
            .send({ currentStatus: "expired", status: "paid" })
            .expect(409);
        expect(response.body.error.code).toBe("INVALID_BOOKING_TRANSITION");
    });

    test("analyzes a screening's seating layout", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/seating/analyze")
            .send({
                capacity: 100,
                occupiedSeats: [
                    { row: 5, number: 46 }
                ],
                selectedSeats: [
                    { row: 1, number: 3 }
                ],
                ticketCount: 3
            })
            .expect(200);

        expect(response.body.valid).toBe(true);

        expect(response.body.seatRows).toHaveLength(10);

        expect(response.body.wheelchairSpaces).toHaveLength(10);
        expect(response.body.wheelchairCapacity).toBe(10);
        expect(response.body.totalCapacity).toBe(110);
        expect(response.body.reservedSeats).toEqual([{ row: 1, number: 1 }]);

        expect(response.body.newIsolatedSeats).toEqual([
            { row: 1, number: 2 }
        ]);

        expect(response.body.hasIsolatedSeatWarning).toBe(true);

        const row5 = response.body.seatRows.find(
            row => row.rowNumber === 5
        );

        const occupiedSeat = row5.displaySeats.find(
            seat => seat.number === 46
        );

        expect(occupiedSeat.status).toBe("occupied");

        expect(response.body.suggestedSeats).toHaveLength(3);

        expect(response.body.suggestedSeats).not.toContainEqual({
            row: 5,
            number: 46
        });
    });

    test("supports wheelchair selections in seating analysis", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/seating/analyze")
            .send({
                capacity: 100,
                occupiedSeats: [
                    { row: 0, number: 3 }
                ],
                selectedSeats: [
                    { row: 0, number: 1 }
                ],
                ticketCount: 1
            })
            .expect(200);

        expect(response.body.wheelchairSpaces[0].status)
            .toBe("selected");

        expect(response.body.wheelchairSpaces[2].status)
            .toBe("occupied");

        expect(response.body.newIsolatedSeats).toEqual([]);
    });

    test("rejects selections containing occupied seats", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/seating/analyze")
            .send({
                capacity: 100,
                occupiedSeats: [
                    { row: 5, number: 46 }
                ],
                selectedSeats: [
                    { row: 5, number: 46 }
                ],
                ticketCount: 1
            })
            .expect(409);

        expect(response.body.error.code).toBe("SEAT_UNAVAILABLE");
    });

    test("rejects invalid ticket counts", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/seating/analyze")
            .send({
                capacity: 100,
                occupiedSeats: [],
                selectedSeats: [],
                ticketCount: 0
            })
            .expect(400);

        expect(response.body.error.code).toBe("INVALID_TICKET_COUNT");
    });

    test("calculates loyalty and child prices within a booking plan", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/create/plan")
            .send({
                booking: {
                    screeningId: 7, email: "registered@example.com", userId: 12,
                    seats: [
                        { row: 3, number: 25, ticketType: "adult" },
                        { row: 3, number: 26, ticketType: "child" }
                    ]
                },
                screening: {
                    capacity: 100, priceCents: 1495,
                    startTime: "2026-11-26T18:00:00.000Z"
                },
                previousPaidTicketCount: 9, customerExists: true,
                occupiedSeats: [], now: "2026-11-26T12:00:00.000Z"
            })
            .expect(200);
        expect(response.body).toMatchObject({ valid: true, amountCents: 1496, currency: "eur" });
        expect(response.body.tickets).toEqual([
            { row: 3, number: 25, ticketType: "adult", discountType: "loyalty", priceCents: 748 },
            { row: 3, number: 26, ticketType: "child", discountType: "child", priceCents: 748 }
        ]);
    });

});

describe("Booking lifecycle processing API", () => {
    const screening = {
        startTime: "2026-11-26T18:00:00.000Z",
        capacity: 100,
        priceCents: 1250
    };
    const now = "2026-11-26T12:00:00.000Z";

    test("returns a complete, priced booking operation", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/create/plan")
            .send({
                booking: {
                    screeningId: 7,
                    email: "guest@example.com",
                    seats: [{ row: 3, number: 25 }]
                },
                screening,
                occupiedSeats: [],
                now
            })
            .expect(200);
        expect(response.body).toMatchObject({
            valid: true,
            status: "held",
            amountCents: 1250,
            currency: "eur",
            holdExpiresAt: "2026-11-26T12:15:00.000Z"
        });
        expect(response.body.guestAccessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    });

    test("rejects an occupied seat before persistence", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/create/plan")
            .send({
                booking: { screeningId: 7, email: "guest@example.com", seats: [{ row: 3, number: 25 }] },
                screening,
                occupiedSeats: [{ row: 3, number: 25 }],
                now
            })
            .expect(409);
        expect(response.body.error.code).toBe("SEAT_UNAVAILABLE");
    });

    test("rejects paid booking cancellation", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/cancellation/validate")
            .send({ booking: { userId: 12, status: "paid" }, customer: { id: 12 } })
            .expect(409);
        expect(response.body.error.code).toBe("PAID_BOOKING_CANNOT_BE_CANCELLED");
    });

    test("plans post-payment seat changes only for the registered owner", async () => {
        const payload = {
            booking: {
                id: 123, screeningId: 7, email: "registered@example.com",
                userId: 12, status: "paid"
            },
            customer: { id: 12 },
            selectedSeats: [{ reservationId: 501, row: 4, number: 35 }],
            activeSeats: [{ id: 501, row: 3, number: 25, ticketType: "adult", discountType: null, priceCents: 1250 }],
            occupiedSeats: [{ row: 3, number: 25 }],
            capacity: 100, screeningStartTime: screening.startTime, now
        };
        const accepted = await request(createTestApp())
            .post("/internal/bookings/seats/change/plan")
            .send(payload).expect(200);
        expect(accepted.body).toMatchObject({ valid: true, changed: true,
            tickets: [{ row: 4, number: 35, priceCents: 1250 }]
        });
        const rejected = await request(createTestApp())
            .post("/internal/bookings/seats/change/plan")
            .send({ ...payload, customer: { id: 13 } }).expect(403);
        expect(rejected.body.error.code).toBe("BOOKING_ACCESS_DENIED");
    });

    test("plans fresh checkout attempts for all bookings through one route", async () => {
        const booking = { id: 123, userId: 12, email: "customer@example.com", amountCents: 1250, currency: "eur",
            status: "held", holdExpiresAt: "2026-11-26T12:15:00.000Z" };
        const response = await request(createTestApp())
            .post("/internal/bookings/checkout/plan")
            .send({ customer: { id: 12 }, now, bookings: [
                { booking, screeningStartTime: screening.startTime },
                { booking: { ...booking, id: 124 }, screeningStartTime: screening.startTime }
            ] }).expect(200);
        expect(response.body.action).toBe("start");
        expect(response.body.bookings).toHaveLength(2);
        expect(response.body.bookings[0].checkoutAttemptId).toMatch(/^[0-9a-f-]{36}$/);
        expect(response.body.bookings[0].checkoutAttemptId).not.toBe(response.body.bookings[1].checkoutAttemptId);
        expect(response.body.paymentExpiresAt).toBe("2026-11-26T12:10:00.000Z");
    });
});


describe("Booking access validation API", () => {
    const token = "A".repeat(43);
    const guest = {
        userId: null,
        guestAccessTokenHash: createHash("sha256").update(token).digest("hex")
    };

    test("accepts the registered booking owner", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/access/validate")
            .send({ booking: { userId: 12 }, customer: { id: 12 } })
            .expect(200);
        expect(response.body).toEqual({ valid: true });
    });

    test("rejects another registered customer", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/access/validate")
            .send({ booking: { userId: 12 }, customer: { id: 15 } })
            .expect(403);
        expect(response.body.error.code).toBe("BOOKING_ACCESS_DENIED");
    });

    test("accepts guest token and rejects an invalid guest token", async () => {
        await request(createTestApp())
            .post("/internal/bookings/access/validate")
            .send({ booking: guest, guestToken: token })
            .expect(200);
        const response = await request(createTestApp())
            .post("/internal/bookings/access/validate")
            .send({ booking: guest, guestToken: "B".repeat(43) })
            .expect(403);
        expect(response.body.error.code).toBe("BOOKING_ACCESS_DENIED");
    });
});
