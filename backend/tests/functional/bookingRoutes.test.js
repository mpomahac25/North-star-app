import { jest } from "@jest/globals";
import express from "express";
import request from "supertest";
import { createBookingRouter } from "../../routes/bookingRoutes.js";
import { BookingPersistenceError } from "../../services/bookingPersistenceService.js";

function createTestApp(dependencies = {}) {
    const app = express();
    app.use(express.json());
    app.use(createBookingRouter(dependencies));
    return app;
}

const CREATED_BOOKING = {
    bookingId: 123,
    screeningId: 7,
    email: "guest@example.com",
    seats: [{ row: 3, number: 5 }],
    amountCents: 1250,
    currency: "eur",
    status: "held",
    holdExpiresAt: "2026-11-26T12:15:00.000Z",
    selectionExpiresAt: "2026-11-26T12:15:00.000Z"
};

describe("Public booking API", () => {
    test("creates a persistent booking", async () => {
        const createBooking = jest.fn(async () => CREATED_BOOKING);
        const response = await request(createTestApp({ createBooking }))
            .post("/api/bookings")
            .send({ screeningId: 7, email: "guest@example.com", seats: [{ row: 3, number: 5 }] })
            .expect(201);
        expect(response.body).toEqual(CREATED_BOOKING);
        expect(createBooking).toHaveBeenCalledTimes(1);
    });

    test("reports occupied seats", async () => {
        const getSeats = jest.fn(async () => ({
            screeningId: 7,
            capacity: 100,
            occupiedSeats: [{ row: 3, number: 5 }],
            reservedSeats: [{ row: 1, number: 1 }]
        }));
        const response = await request(createTestApp({ getSeats }))
            .get("/api/screenings/7/seats")
            .expect(200);
        expect(response.body.occupiedSeats).toEqual([{ row: 3, number: 5 }]);
        expect(getSeats).toHaveBeenCalledWith(7);
    });

    test("rejects invalid screening identifiers", async () => {
        const getSeats = jest.fn();
        const response = await request(createTestApp({ getSeats }))
            .get("/api/screenings/invalid/seats")
            .expect(400);
        expect(response.body.error.code).toBe("INVALID_SCREENING_ID");
        expect(getSeats).not.toHaveBeenCalled();
    });

    test("preserves seat conflicts", async () => {
        const createBooking = jest.fn(async () => {
            throw new BookingPersistenceError(409, "SEAT_UNAVAILABLE", "One or more selected seats are unavailable.");
        });
        const response = await request(createTestApp({ createBooking }))
            .post("/api/bookings")
            .send({ screeningId: 7, email: "guest@example.com", seats: [{ row: 3, number: 5 }] })
            .expect(409);
        expect(response.body.error.code).toBe("SEAT_UNAVAILABLE");
    });

    test("does not expose unexpected database errors", async () => {
        const createBooking = jest.fn(async () => { throw new Error("Sensitive database information"); });
        const consoleSpy = jest.spyOn(console, "error").mockImplementation(() => {});

        try {
            const response = await request(createTestApp({ createBooking }))
                .post("/api/bookings")
                .send({ screeningId: 7, email: "guest@example.com", seats: [{ row: 3, number: 5 }] })
                .expect(500);
            expect(JSON.stringify(response.body)).not.toContain("Sensitive database information");
        } finally {
            consoleSpy.mockRestore();
        }
    });
});
