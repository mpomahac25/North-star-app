import { planVerifiedPaymentEvent } from "../../services/paymentWebhookWorkflow.js";

const paymentId = "8f3b3e0b-8a1d-4b82-9fd6-2ef79a809a50";
const checkoutAttemptId = "b37ed126-fd9a-430c-b9e1-0c82fc3a976e";
const payment = {
    id: paymentId, bookingId: 123, checkoutAttemptId,
    stripeSessionId: "cs_test_abc", amountCents: 2500, currency: "eur", status: "pending_payment"
};
const event = {
    eventId: "evt_test_123", eventType: "checkout.session.completed", ignored: false,
    stripeSessionId: "cs_test_abc", paymentStatus: "paid", stripePaymentIntentId: "pi_123",
    amountCents: 2500, currency: "eur", bookingId: "123", paymentId, checkoutAttemptId
};

describe("Payment microservice webhook decisions", () => {
    test("paid event requires persistence and booking synchronization", () => {
        expect(planVerifiedPaymentEvent({ event, payment })).toEqual({
            valid: true, outcome: "paid", shouldUpdate: true, needsBookingUpdate: true,
            stripePaymentIntentId: "pi_123"
        });
    });
    test("unpaid completed event does not mark payment as paid", () => {
        expect(planVerifiedPaymentEvent({ event: { ...event, paymentStatus: "unpaid" }, payment }))
            .toMatchObject({ outcome: null, shouldUpdate: false, needsBookingUpdate: false });
    });
    test("late expiration cannot overwrite a paid payment", () => {
        const result = planVerifiedPaymentEvent({
            event: { ...event, eventType: "checkout.session.expired", paymentStatus: "unpaid" },
            payment: { ...payment, status: "paid" }
        });
        expect(result).toMatchObject({ outcome: "expired", shouldUpdate: false, needsBookingUpdate: false });
    });
    test("retries booking update for already-paid payment", () => {
        const result = planVerifiedPaymentEvent({ event, payment: { ...payment, status: "paid" } });
        expect(result).toMatchObject({ shouldUpdate: false, needsBookingUpdate: true });
    });
    test("rejects mismatched payment details", () => {
        expect(() => planVerifiedPaymentEvent({ event, payment: { ...payment, amountCents: 3000 } }))
            .toThrow("does not match");
    });
    test("rejects invalid payment states from signed events", () => {
        expect(() => planVerifiedPaymentEvent({
            event: { ...event, eventType: "checkout.session.async_payment_succeeded", paymentStatus: "unpaid" }, payment
        })).toThrow("invalid");
    });
});
