import { jest } from "@jest/globals";
import express from "express";
import request from "supertest";
import { createInternalMaintenanceRouter } from "../../routes/internalMaintenanceRoutes.js";

function app(overrides = {}) {
    const server = express();
    server.use(express.json());
    server.use(createInternalMaintenanceRouter({
        expire: jest.fn(async () => ({ heldExpired: 1, reservedExpired: 0, orphanedCheckoutExpired: 0, seatsReleased: 1 })),
        listDue: jest.fn(async () => []),
        listPending: jest.fn(async () => []),
        apply: jest.fn(async () => true),
        synchronize: jest.fn(async () => true),
        finalizeEvents: jest.fn(async () => 1),
        ...overrides
    }));
    return server;
}

describe("Backend internal persistence gateway", () => {
    test("exposes booking expiration without exposing arbitrary SQL", async () => {
        const expire = jest.fn(async () => ({ heldExpired: 1, reservedExpired: 0, orphanedCheckoutExpired: 0, seatsReleased: 1 }));
        const response = await request(app({ expire })).post("/internal/maintenance/bookings/expire")
            .send({ limit: 25, now: "2099-01-01T00:00:00Z" }).expect(200);
        expect(response.body.heldExpired).toBe(1);
        expect(expire.mock.calls[0][0].limit).toBe(25);
        expect(expire.mock.calls[0][0].now.getFullYear()).not.toBe(2099);
    });
    test("fetches payment reconciliation work", async () => {
        const response = await request(app()).post("/internal/maintenance/payments/work").send({ limit: 25 }).expect(200);
        expect(response.body).toEqual({ duePayments: [], pendingBookings: [] });
    });
    test("rejects invalid batch sizes", async () => {
        await request(app()).post("/internal/maintenance/payments/work").send({ limit: 0 }).expect(400);
    });
    test("does not expose maintenance operations under the public /api path", async () => {
        const listDue = jest.fn(async () => []);
        await request(app({ listDue }))
            .post("/api/internal/maintenance/payments/work")
            .send({ limit: 25 })
            .expect(404);
        expect(listDue).not.toHaveBeenCalled();
    });
    test("does not require a service token on the internal network", async () => {
        await request(app())
            .post("/internal/maintenance/payments/work")
            .send({ limit: 25 })
            .expect(200);
    });
});
