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
        const response = await request(createTestApp())
            .post("/internal/bookings/checkout/validate")
            .send({
                status: "held",
                holdExpiresAt: new Date(Date.now() + 2 * 60 * 1000).toISOString(),
                paymentExpiresAt: null
            })
            .expect(200);
        expect(response.body).toEqual({ valid: true });
    });

    test("rejects expired selection holds", async () => {
        const response = await request(createTestApp())
            .post("/internal/bookings/checkout/validate")
            .send({ status: "held", holdExpiresAt: new Date(Date.now() - 60000).toISOString() })
            .expect(409);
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
});
