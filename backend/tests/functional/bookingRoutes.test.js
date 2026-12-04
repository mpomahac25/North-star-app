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
        expect(getSeats).toHaveBeenCalledWith(7, {
            ticketCount: 1
        });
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

    test("passes the requested ticket count to seating analysis", async () => {
        const getSeats = jest.fn(async () => ({
            screeningId: 7,
            capacity: 100,
            suggestedSeats: [
                { row: 5, number: 45 },
                { row: 5, number: 46 },
                { row: 5, number: 47 }
            ]
        }));

        const response = await request(
            createTestApp({ getSeats })
        )
            .get("/api/screenings/7/seats?ticketCount=3")
            .expect(200);

        expect(getSeats).toHaveBeenCalledWith(7, {
            ticketCount: 3
        });

        expect(response.body.suggestedSeats).toHaveLength(3);
    });

    test("analyzes a proposed selection", async () => {
        const selectedSeats = [
            { row: 1, number: 3 }
        ];

        const getSeats = jest.fn(async () => ({
            screeningId: 7,
            capacity: 100,
            newIsolatedSeats: [
                { row: 1, number: 2 }
            ],
            hasIsolatedSeatWarning: true
        }));

        const response = await request(
            createTestApp({ getSeats })
        )
            .post("/api/screenings/7/seats/analyze")
            .send({
                selectedSeats,
                ticketCount: 1
            })
            .expect(200);

        expect(getSeats).toHaveBeenCalledWith(7, {
            selectedSeats,
            ticketCount: 1
        });

        expect(response.body.hasIsolatedSeatWarning).toBe(true);
    });

    test("rejects invalid ticket counts before querying seats", async () => {
        const getSeats = jest.fn();

        const response = await request(
            createTestApp({ getSeats })
        )
            .get("/api/screenings/7/seats?ticketCount=invalid")
            .expect(400);

        expect(response.body.error.code).toBe(
            "INVALID_TICKET_COUNT"
        );

        expect(getSeats).not.toHaveBeenCalled();
    });

    test("rejects missing selections in analysis requests", async () => {
        const getSeats = jest.fn();

        const response = await request(
            createTestApp({ getSeats })
        )
            .post("/api/screenings/7/seats/analyze")
            .send({ ticketCount: 2 })
            .expect(400);

        expect(response.body.error.code).toBe("INVALID_SEATS");

        expect(getSeats).not.toHaveBeenCalled();
    });

    test("uses the authenticated customer instead of submitted identity fields", async () => {
        const customer = {
            id: 12,
            email: "registered@example.com"
        };

        const resolveCustomer = jest.fn(async () => customer);

        const createBooking = jest.fn(async () => CREATED_BOOKING);

        await request(createTestApp({
            createBooking,
            resolveCustomer
        }))
            .post("/api/bookings")
            .send({
                screeningId: 7,
                email: "attacker@example.com",
                userId: 999,
                previousPaidTicketCount: 9,
                seats: [
                    { row: 3, number: 25 }
                ]
            })
            .expect(201);

        expect(resolveCustomer).toHaveBeenCalledTimes(1);

        expect(createBooking).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 999
            }),
            {
                customer
            }
        );
    });

    test("allows authenticated customers to request seat changes", async () => {
        const customer = {
            id: 12,
            email: "registered@example.com"
        };

        const changeSeats = jest.fn(async () => ({
            bookingId: 123,
            status: "reserved",
            amountCents: 1250,
            currency: "eur",
            seats: [
                {
                    reservationId: 503,
                    row: 4,
                    number: 35,
                    ticketType: "adult",
                    discountType: null,
                    priceCents: 1250
                }
            ]
        }));

        const selectedSeats = [
            {
                reservationId: 501,
                row: 4,
                number: 35
            }
        ];

        const response = await request(
            createTestApp({
                resolveCustomer: jest.fn(async () => customer),
                changeSeats
            })
        )
            .put("/api/bookings/123/seats")
            .send({ seats: selectedSeats })
            .expect(200);

        expect(changeSeats).toHaveBeenCalledWith(
            123,
            selectedSeats,
            { customer }
        );

        expect(response.body.seats[0]).toMatchObject({
            row: 4,
            number: 35,
            priceCents: 1250
        });
    });
});
