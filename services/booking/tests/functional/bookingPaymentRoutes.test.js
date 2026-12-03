import express from "express";
import request from "supertest";
import { createBookingRouter } from "../../routes/bookingRoutes.js";

const ENDPOINT = "/internal/bookings/payment-result/validate";

function createTestApp() {
    const app = express();
    app.use(express.json());
    app.use(createBookingRouter());
    return app;
}

describe("Internal booking payment-result validation API", () => {
    test.each(["paid", "failed", "expired"])("accepts pending_payment to %s", async status => {
        const response = await request(createTestApp())
            .post(ENDPOINT)
            .send({ currentStatus: "pending_payment", status })
            .expect(200);
        expect(response.body).toEqual({ valid: true });
    });

    test("accepts an already applied payment result", async () => {
        const response = await request(createTestApp())
            .post(ENDPOINT)
            .send({ currentStatus: "paid", status: "paid" })
            .expect(200);
        expect(response.body).toEqual({ valid: true });
    });

    test("rejects invalid payment statuses", async () => {
        const response = await request(createTestApp())
            .post(ENDPOINT)
            .send({ currentStatus: "pending_payment", status: "refunded" })
            .expect(400);
        expect(response.body.error.code).toBe("INVALID_PAYMENT_STATUS");
    });

    test.each([
        ["paid", "expired"],
        ["expired", "paid"],
        ["failed", "paid"]
    ])("rejects transition from %s to %s", async (currentStatus, status) => {
        const response = await request(createTestApp())
            .post(ENDPOINT)
            .send({ currentStatus, status })
            .expect(409);
        expect(response.body.error.code).toBe("INVALID_BOOKING_TRANSITION");
    });

    test("rejects payment results for held bookings", async () => {
        const response = await request(createTestApp())
            .post(ENDPOINT)
            .send({ currentStatus: "held", status: "paid" })
            .expect(409);
        expect(response.body.error.code).toBe("INVALID_BOOKING_TRANSITION");
    });
});
