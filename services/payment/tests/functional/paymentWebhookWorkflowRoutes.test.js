import express from "express";
import request from "supertest";
import { createPaymentWebhookWorkflowRouter } from "../../routes/paymentWebhookWorkflowRoutes.js";

function createApp(plan) {
    const app = express();
    app.use(express.json());
    app.use(createPaymentWebhookWorkflowRouter({ plan }));
    return app;
}

describe("Payment webhook planning API", () => {
    test("returns the decision from payment domain", async () => {
        const decision = { valid: true, outcome: "paid", shouldUpdate: true, needsBookingUpdate: true, stripePaymentIntentId: null };
        const response = await request(createApp(() => decision))
            .post("/internal/payments/webhooks/plan")
            .send({ event: { eventId: "evt_1" }, payment: { status: "pending_payment" } })
            .expect(200);
        expect(response.body).toEqual(decision);
    });
    test("rejects malformed events", async () => {
        const response = await request(createApp(undefined))
            .post("/internal/payments/webhooks/plan")
            .send({ event: {}, payment: {} })
            .expect(422);
        expect(response.body.error.code).toBe("INVALID_VERIFIED_EVENT");
    });
});
