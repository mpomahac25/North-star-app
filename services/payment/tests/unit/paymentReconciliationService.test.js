import { jest } from "@jest/globals";
import {
    reconcileDuePaymentAttempt,
    runPaymentReconciliationCycle,
    startPaymentReconciliationWorker
} from "../../services/paymentReconciliationService.js";
import {
    NOW,
    GROUP_ID,
    BOOKINGS,
    SESSION,
    group,
    evidence
} from "../helpers/checkoutFixtures.js";

const payment = group({
    status: "pending_payment",
    stripeSessionId: SESSION.stripeSessionId,
    expiresAt: new Date(NOW).toISOString()
});
const expired = evidence({
    sessionStatus: "expired",
    paymentStatus: "unpaid",
    stripePaymentIntentId: null
});

function deps(overrides = {}) {
    return {
        now: () => NOW + 1000,
        recoverSession: jest.fn(async () => SESSION),
        reconcileSession: jest.fn(async () => expired),
        apply: jest.fn(async () => ({ applied: true })),
        ...overrides
    };
}

describe("Payment group reconciliation", () => {
    test("expires a group only after Stripe confirms expiry", async () => {
        const d = deps();

        expect(await reconcileDuePaymentAttempt(payment, d)).toBe(true);
        expect(d.apply).toHaveBeenCalledWith({
            paymentGroupId: GROUP_ID,
            expectedStatus: "pending_payment",
            expectedStripeSessionId: SESSION.stripeSessionId,
            stripeSessionId: SESSION.stripeSessionId,
            status: "expired",
            stripePaymentIntentId: null
        });
    });

    test("preserves successful paid payment even after deadline", async () => {
        const d = deps({ reconcileSession: jest.fn(async () => evidence()) });

        expect(await reconcileDuePaymentAttempt(payment, d)).toBe(true);
        expect(d.apply.mock.calls[0][0]).toMatchObject({
            status: "paid",
            stripePaymentIntentId: "pi_test_example"
        });
    });

    test("does not trust mismatching Stripe information", async () => {
        const d = deps({ reconcileSession: jest.fn(async () => ({ ...expired, amountCents: 9999 })) });
        await expect(reconcileDuePaymentAttempt(
            payment,
            d
        )).rejects.toThrow(
            expect.objectContaining({ code: "PAYMENT_DETAILS_MISMATCH" })
        );

        expect(d.apply).not.toHaveBeenCalled();
    });

    test("recovers an ambiguous creation before deciding whether to release bookings", async () => {
        const p = {
            ...payment,
            status: "creating",
            stripeSessionId: null,
            stripeRequest: {}
        };
        const d = deps();

        expect(await reconcileDuePaymentAttempt(p, d)).toBe(true);
        expect(d.recoverSession).toHaveBeenCalledWith(p);
        expect(d.reconcileSession).toHaveBeenCalledWith(SESSION.stripeSessionId, p);
        expect(d.apply.mock.calls[0][0]).toMatchObject({
            expectedStatus: "creating",
            expectedStripeSessionId: null,
            status: "expired"
        });
    });

    test("does not release seats if Stripe recovery fails", async () => {
        const d = deps({
            recoverSession: jest.fn(async () => {
                throw new Error("Unavailable");
            })
        });

        await expect(reconcileDuePaymentAttempt({
            ...payment,
            status: "creating",
            stripeSessionId: null,
            stripeRequest: {}
        }, d)).rejects.toThrow("Unavailable");

        expect(d.apply).not.toHaveBeenCalled();
    });

    test("never replays a creation outside the safe idempotency window", async () => {
        const d = deps();
        await expect(reconcileDuePaymentAttempt({
            ...payment,
            status: "creating",
            stripeSessionId: null,
            stripeRequest: {},
            createdAt: new Date(NOW - 24 * 3600000).toISOString()
        }, d)).rejects.toThrow("manual recovery");

        expect(d.recoverSession).not.toHaveBeenCalled();
        expect(d.apply).not.toHaveBeenCalled();
    });

    test("does not reconcile before deadline", async () => {
        const d = deps({ now: () => NOW - 1 });

        expect(await reconcileDuePaymentAttempt(payment, d)).toBe(false);
        expect(d.apply).not.toHaveBeenCalled();
    });

    test("worker retrieves work, retries sync, and finalizes", async () => {
        const reconcile = jest.fn(async () => true),
            synchronize = jest.fn(async () => ({ synchronized: true })),
            finalize = jest.fn();
        const entry = { ...BOOKINGS[0], status: "expired" };

        expect(await runPaymentReconciliationCycle({
            fetchWork: async () => ({
                duePayments: [payment],
                pendingBookings: [entry]
            }),
            reconcile,
            synchronize,
            finalize,
            logger: { error: jest.fn() }
        }))
            .toEqual({ paymentsExamined: 1, bookingUpdatesExamined: 1 });
        expect(reconcile).toHaveBeenCalledWith(payment);
        expect(synchronize).toHaveBeenCalledWith(entry);
        expect(finalize).toHaveBeenCalledTimes(1);
    });

    test("worker starts immediately and stops", async () => {
        const run = jest.fn(async () => ({}));
        const stop = startPaymentReconciliationWorker({ run, intervalMs: 600000 });
        await stop();

        expect(run).toHaveBeenCalledTimes(1);
    });
});
