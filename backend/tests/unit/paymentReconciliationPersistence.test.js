import { jest } from "@jest/globals";
import { applyPaymentReconciliation } from "../../services/paymentPersistenceService.js";
import { synchronizePendingBookingPayment } from "../../services/paymentService.js";

const PAYMENT_ID = "8f3b3e0b-8a1d-4b82-9fd6-2ef79a809a50";
const CHECKOUT_ID = "b37ed126-fd9a-430c-b9e1-0c82fc3a976e";
const payment = {
    id: PAYMENT_ID, bookingId: 123, checkoutAttemptId: CHECKOUT_ID,
    stripeSessionId: "cs_test_abc", status: "pending_payment",
    expiresAt: new Date("2026-11-26T10:00:00Z")
};
const decision = {
    paymentId: PAYMENT_ID, checkoutAttemptId: CHECKOUT_ID,
    expectedStatus: "pending_payment", stripeSessionId: "cs_test_abc",
    status: "expired", stripePaymentIntentId: null
};
function deps(overrides = {}) {
    return {
        transaction: jest.fn(async operation => operation({})),
        findPayment: jest.fn(async () => payment),
        changeStatus: jest.fn(async () => true),
        queueSync: jest.fn(async () => true),
        now: () => Date.parse("2026-11-26T10:01:00Z"),
        ...overrides
    };
}

describe("Backend payment persistence", () => {
    test("atomically writes microservice-confirmed reconciliation outcome", async () => {
        const d = deps();
        expect(await applyPaymentReconciliation(decision, d)).toBe(true);
        expect(d.changeStatus).toHaveBeenCalledWith({
            paymentId: PAYMENT_ID, expectedStatus: "pending_payment", status: "expired", stripePaymentIntentId: null
        }, expect.anything());
        expect(d.queueSync).toHaveBeenCalledWith(PAYMENT_ID, "expired", expect.anything());
    });
    test("rejects stale states, preserving concurrent payment updates", async () => {
        const d = deps({ findPayment: jest.fn(async () => ({ ...payment, status: "paid" })) });
        expect(await applyPaymentReconciliation(decision, d)).toBe(false);
        expect(d.changeStatus).not.toHaveBeenCalled();
    });
    test("rejects invalid persistence instructions", async () => {
        const d = deps();
        await expect(applyPaymentReconciliation({ ...decision, status: "refunded" }, d)).rejects.toThrow(RangeError);
        expect(d.transaction).not.toHaveBeenCalled();
    });
});

describe("Backend booking-payment coordination", () => {
    const entry = { paymentId: PAYMENT_ID, bookingId: 123, checkoutAttemptId: CHECKOUT_ID, status: "paid" };
    test("synchronizes only authoritative pending work", async () => {
        const synchronize = jest.fn(async () => ({ bookingId: 123, status: "paid" }));
        const markSynced = jest.fn(async () => true);
        expect(await synchronizePendingBookingPayment(entry, {
            listPending: jest.fn(async () => [entry]), synchronize, markSynced, markFailed: jest.fn()
        })).toBe(true);
        expect(synchronize).toHaveBeenCalledWith(entry);
        expect(markSynced).toHaveBeenCalledWith(PAYMENT_ID, "paid");
    });
    test("does not allow fabricated sync work", async () => {
        const synchronize = jest.fn();
        expect(await synchronizePendingBookingPayment(entry, {
            listPending: jest.fn(async () => []), synchronize
        })).toBe(false);
        expect(synchronize).not.toHaveBeenCalled();
    });
    test("records failed coordination for retry", async () => {
        const markFailed = jest.fn(async () => true);
        await expect(synchronizePendingBookingPayment(entry, {
            listPending: jest.fn(async () => [entry]),
            synchronize: async () => { throw new Error("Booking unavailable."); },
            markSynced: jest.fn(), markFailed
        })).rejects.toThrow("Booking unavailable.");
        expect(markFailed).toHaveBeenCalledWith(PAYMENT_ID, "paid", "Booking unavailable.");
    });
});
