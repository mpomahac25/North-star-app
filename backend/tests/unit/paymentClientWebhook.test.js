import { jest } from "@jest/globals";
import { planVerifiedPaymentEvent } from "../../services/paymentClient.js";

describe("Backend payment-planning transport", () => {
    test("accepts a structurally valid payment microservice instruction", async () => {
        const instruction = { valid: true, outcome: "paid", shouldUpdate: true, needsBookingUpdate: true, stripePaymentIntentId: "pi_123" };
        const request = jest.fn(async () => new Response(JSON.stringify(instruction), { status: 200 }));
        const result = await planVerifiedPaymentEvent({ event: { eventId: "evt_1" }, payment: { id: "1" } }, { request });
        expect(result).toEqual(instruction);
        expect(request.mock.calls[0][0].pathname).toBe("/internal/payments/webhooks/plan");
    });
    test("rejects invalid results", async () => {
        const request = jest.fn(async () => new Response(JSON.stringify({ valid: true, outcome: "refunded" }), { status: 200 }));
        await expect(planVerifiedPaymentEvent({ event: {}, payment: {} }, { request })).rejects.toMatchObject({ status: 503, code: "INVALID_PAYMENT_RESPONSE" });
    });
});
