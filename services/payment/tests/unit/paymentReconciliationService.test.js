import { jest } from "@jest/globals";
import {
    reconcileDuePaymentAttempt,
    runPaymentReconciliationCycle,
    startPaymentReconciliationWorker
} from "../../services/paymentReconciliationService.js";

const PAYMENT_ID = "8f3b3e0b-8a1d-4b82-9fd6-2ef79a809a50";
const CHECKOUT_ID = "b37ed126-fd9a-430c-b9e1-0c82fc3a976e";
const PAYMENT = {
    id: PAYMENT_ID, bookingId: 123, checkoutAttemptId: CHECKOUT_ID,
    stripeSessionId: "cs_test_example", amountCents: 2500, currency: "eur",
    status: "pending_payment", expiresAt: "2026-11-26T10:00:00Z"
};
const NOW = Date.parse("2026-11-26T10:01:00Z");
function stripe(overrides = {}) {
    return {
        stripeSessionId: PAYMENT.stripeSessionId, paymentId: PAYMENT.id,
        checkoutAttemptId: CHECKOUT_ID, bookingId: "123", amountCents: 2500,
        currency: "eur", sessionStatus: "expired", paymentStatus: "unpaid",
        stripePaymentIntentId: null, ...overrides
    };
}
function deps(overrides = {}) {
    return {
        now: () => NOW,
        reconcileSession: jest.fn(async () => stripe()),
        apply: jest.fn(async () => ({ applied: true })),
        ...overrides
    };
}

describe("Payment microservice reconciliation decisions", () => {
    test("expires unpaid checkout and sends persistence instruction", async () => {
        const d = deps();
        expect(await reconcileDuePaymentAttempt(PAYMENT, d)).toBe(true);
        expect(d.apply).toHaveBeenCalledWith({
            paymentId: PAYMENT_ID, checkoutAttemptId: CHECKOUT_ID,
            expectedStatus: "pending_payment", stripeSessionId: PAYMENT.stripeSessionId,
            status: "expired", stripePaymentIntentId: null
        });
    });
    test("preserves successful paid payment even after deadline", async () => {
        const d = deps({ reconcileSession: jest.fn(async () => stripe({ sessionStatus: "complete", paymentStatus: "paid", stripePaymentIntentId: "pi_test_123" })) });
        expect(await reconcileDuePaymentAttempt(PAYMENT, d)).toBe(true);
        expect(d.apply.mock.calls[0][0]).toMatchObject({ status: "paid", stripePaymentIntentId: "pi_test_123" });
    });
    test("does not trust mismatching Stripe information", async () => {
        const d = deps({ reconcileSession: jest.fn(async () => stripe({ amountCents: 9999 })) });
        await expect(reconcileDuePaymentAttempt(PAYMENT, d)).rejects.toThrow("do not match");
        expect(d.apply).not.toHaveBeenCalled();
    });
    test("expires abandoned creating attempts without asking Stripe", async () => {
        const d = deps();
        const p = { ...PAYMENT, status: "creating", stripeSessionId: null };
        expect(await reconcileDuePaymentAttempt(p, d)).toBe(true);
        expect(d.reconcileSession).not.toHaveBeenCalled();
        expect(d.apply.mock.calls[0][0]).toMatchObject({ status: "expired", expectedStatus: "creating", stripeSessionId: null });
    });
    test("does not reconcile before deadline", async () => {
        const d = deps({ now: () => Date.parse("2026-11-26T09:59:00Z") });
        expect(await reconcileDuePaymentAttempt(PAYMENT, d)).toBe(false);
        expect(d.apply).not.toHaveBeenCalled();
    });
    test("worker retrieves work, retries sync, and finalizes", async () => {
        const reconcile = jest.fn(async () => true);
        const synchronize = jest.fn(async () => ({ synchronized: true }));
        const finalize = jest.fn(async () => ({ finalized: 1 }));
        const entry = { paymentId: PAYMENT_ID, bookingId: 123, checkoutAttemptId: CHECKOUT_ID, status: "expired" };
        const result = await runPaymentReconciliationCycle({
            fetchWork: async () => ({ duePayments: [PAYMENT], pendingBookings: [entry] }),
            reconcile, synchronize, finalize, logger: { error: jest.fn() }
        });
        expect(result).toEqual({ paymentsExamined: 1, bookingUpdatesExamined: 1 });
        expect(reconcile).toHaveBeenCalledWith(PAYMENT);
        expect(synchronize).toHaveBeenCalledWith(entry);
        expect(finalize).toHaveBeenCalledTimes(1);
    });
    test("starts immediately and stops", async () => {
        const run = jest.fn(async () => ({}));
        const stop = startPaymentReconciliationWorker({ run, intervalMs: 600000 });
        await stop();
        expect(run).toHaveBeenCalledTimes(1);
    });
});
