import { afterAll, beforeAll, describe, expect, test } from "@jest/globals";
import express from "express";
import request from "supertest";
import bookingApp from "../../../services/booking/app.js";
import { createBookingRouter } from "../../routes/bookingRoutes.js";
import { createPublicBooking } from "../../services/bookingService.js";

import {
    createHeldBooking,
    createHeldBookingBatch
} from "../../services/bookingPersistenceService.js";

import {
    planBookingCreation
} from "../../services/bookingRulesClient.js";

// Real HTTP to the actual booking microservice. Database persistence is injected
// here; the PostgreSQL transaction/SQL behavior is verified in test:db.
describe("Backend-to-booking HTTP integration", () => {
    let bookingServer;
    let bookingUrl;

    beforeAll(async () => {
        bookingServer = await new Promise(resolve => {
            const server = bookingApp.listen(0, "127.0.0.1", () => resolve(server));
        });
        bookingUrl = `http://127.0.0.1:${bookingServer.address().port}`;
    });

    afterAll(async () => {
        if (bookingServer) await new Promise((resolve, reject) => bookingServer.close(error => error ? reject(error) : resolve()));
    });

    test("backend receives a public request, obtains real booking decisions, and persists the resulting reservation", async () => {
        const screening = {
            id: 7, capacity: 100, priceCents: 1250,
            startTime: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
        };
        let nextBookingId = 700;
        const stored = [];
        const occupied = [];
        const publicApp = express();
        publicApp.use(express.json());
        publicApp.use(createBookingRouter({
            resolveCustomer: async () => null,
            createBooking: (input, { customer }) => createPublicBooking(input, {
                customer,
                create: batch => createHeldBookingBatch(batch, {
                    transaction: operation => operation({}),
                    lockScreening: async () => screening,
                    plan: details => planBookingCreation(details, { bookingUrl }),
                    createBooking: (booking, options) => createHeldBooking(booking, {
                        ...options,
                        expireHolds: async () => { },
                        listOccupiedSeats: async () => occupied,
                        createOrder: async order => {
                            stored.push({
                                ...order,
                                bookingId: ++nextBookingId,
                                seats: []
                            });

                            return nextBookingId;
                        },
                        createSeats: async ({ bookingId, tickets, status }) => {
                            const order = stored.find(
                                order => order.bookingId === bookingId
                            );

                            order.seats = tickets;
                            order.seatStatus = status;

                            occupied.push(
                                ...tickets.map(({ row, number }) => ({
                                    row,
                                    number
                                }))
                            );
                        }
                    })
                })
            })
        }));

        const payload = {
            screeningId: 7, email: "guest@example.com",
            seats: [{ row: 3, number: 25, ticketType: "adult" }]
        };
        const created = await request(publicApp).post("/api/bookings").send(payload).expect(201);
        expect(created.body).toMatchObject({
            bookingId: 701, screeningId: 7, amountCents: 1250, status: "held"
        });
        expect(stored).toHaveLength(1);
        expect(stored[0]).toMatchObject({
            bookingId: 701, amountCents: 1250, seatStatus: "held",
            seats: [{ row: 3, number: 25, ticketType: "adult", priceCents: 1250 }]
        });
        const conflicted = await request(publicApp).post("/api/bookings").send(payload).expect(409);
        expect(conflicted.body.error.code).toBe("SEAT_UNAVAILABLE");
        expect(stored).toHaveLength(1);
    });
});
