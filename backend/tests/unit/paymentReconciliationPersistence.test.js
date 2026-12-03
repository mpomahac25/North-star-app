import { jest } from "@jest/globals";
import { applyPaymentReconciliation } from "../../services/paymentPersistenceService.js";
import { synchronizePendingBookingPayment } from "../../services/paymentService.js";
import {
    BOOKINGS,
    NOW,
    GROUP_ID,
    SESSION,
    group
} from "../../../services/payment/tests/helpers/checkoutFixtures.js";
const payment = group({
    status: "pending_payment",
    stripeSessionId: SESSION.stripeSessionId,
    expiresAt: new Date(NOW).toISOString()
});
const decision = {
    paymentGroupId: GROUP_ID,
    expectedStatus: "pending_payment",
    expectedStripeSessionId: SESSION.stripeSessionId,
    stripeSessionId: SESSION.stripeSessionId,
    status: "expired",
    stripePaymentIntentId: null
};

function deps(overrides = {}) {
    return {
        transaction: jest.fn(async operation => operation({})),
        findPayment: jest.fn(async () => payment),
        changeStatus: jest.fn(async () => true),
        queueSync: jest.fn(async () => true),
        now: () => NOW + 1000,
        ...overrides
    };
}

describe("Group reconciliation persistence", () => {
    test("atomically records the outcome and queues every booking", async () => {
        const d = deps();

        expect(await applyPaymentReconciliation(decision, d)).toBe(true);
        expect(d.changeStatus).toHaveBeenCalledWith(expect.objectContaining({
            paymentGroupId: GROUP_ID,
            status: "expired"
        }), expect.anything());

        for (const booking of BOOKINGS) {
            expect(d.queueSync).toHaveBeenCalledWith(booking.paymentId, "expired", expect.anything());
        }

        expect(d.queueSync).toHaveBeenCalledTimes(2);
    });

    test("rejects stale states, preserving concurrent payment updates", async () => {
        const d = deps({ findPayment: jest.fn(async () => ({ ...payment, status: "paid" })) });

        expect(await applyPaymentReconciliation(decision, d)).toBe(false);
        expect(d.changeStatus).not.toHaveBeenCalled();
    });

    test("rejects invalid instructions", async () => {
        const d = deps();
        await expect(
            applyPaymentReconciliation(
                { ...decision, status: "refunded" },
                d
            )
        ).rejects.toThrow(RangeError);

        expect(d.transaction).not.toHaveBeenCalled();
    });

    test("recovered session can close a creating group", async () => {
        const d = deps({
            findPayment: async () => ({
                ...payment,
                status: "creating",
                stripeSessionId: null
            })
        });

        expect(await applyPaymentReconciliation({
            ...decision,
            expectedStatus: "creating",
            expectedStripeSessionId: null
        }, d)).toBe(true);
    });
});

describe("Booking payment synchronization", () => {
    const {
        paymentId,
        bookingId,
        checkoutAttemptId
    } = BOOKINGS[0];
    const entry = {
        paymentId,
        bookingId,
        checkoutAttemptId,
        status: "paid"
    };

    test("synchronizes only authoritative pending work by its exact ID", async () => {
        const findPending = jest.fn(async () => entry),
            synchronize = jest.fn(),
            markSynced = jest.fn(async () => true);

        expect(await synchronizePendingBookingPayment(entry, {
            findPending,
            synchronize,
            markSynced
        })).toBe(true);
        expect(findPending).toHaveBeenCalledWith(paymentId);
        expect(synchronize).toHaveBeenCalledWith(entry);
        expect(markSynced).toHaveBeenCalledWith(paymentId, "paid");
    });

    test("rejects fabricated work", async () => {
        const synchronize = jest.fn();

        expect(await synchronizePendingBookingPayment(entry, {
            findPending: async () => null,
            synchronize
        })).toBe(false);
        expect(await synchronizePendingBookingPayment(entry, {
            findPending: async () => ({ ...entry, bookingId: 999 }),
            synchronize
        })).toBe(false);
        expect(synchronize).not.toHaveBeenCalled();
    });

    test("records failed coordination for retry", async () => {
        const markFailed = jest.fn(async () => true);
        await expect(synchronizePendingBookingPayment(entry, {
            findPending: async () => entry,
            synchronize: async () => {
                throw new Error("Booking unavailable.");
            },
            markFailed
        })).rejects.toThrow("Booking unavailable.");

        expect(markFailed).toHaveBeenCalledWith(paymentId, "paid", "Booking unavailable.");
    });
});
