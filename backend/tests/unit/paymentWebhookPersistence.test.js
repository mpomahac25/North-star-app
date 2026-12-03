import { jest } from "@jest/globals";
import { stageVerifiedStripeEvent } from "../../services/paymentPersistenceService.js";
import { handleStripeWebhook } from "../../services/paymentService.js";
import { planVerifiedPaymentEvent } from "../../../services/payment/services/paymentWebhookWorkflow.js";
import {
    GROUP_ID,
    SESSION,
    BOOKINGS,
    group,
    event
} from "../../../services/payment/tests/helpers/checkoutFixtures.js";
const pending = () => group({ status: "pending_payment", stripeSessionId: SESSION.stripeSessionId });
const EVENT = event();

function deps(payment = pending(), overrides = {}) {
    return {
        transaction: jest.fn(async operation => operation({})),
        findPayment: jest.fn(async () => payment),
        findEvent: jest.fn(async () => ({
            eventId: EVENT.eventId,
            eventType: EVENT.eventType,
            paymentGroupId: GROUP_ID,
            processingStatus: "received"
        })),
        insertEvent: jest.fn(async () => true),
        changeStatus: jest.fn(async () => true),
        markProcessed: jest.fn(async () => true),
        queueSync: jest.fn(async () => true),
        plan: planVerifiedPaymentEvent,
        ...overrides
    };
}

describe("Stripe group webhook persistence", () => {
    test("records a paid group and queues every booking in the same transaction", async () => {
        const d = deps();
        const result = await stageVerifiedStripeEvent(EVENT, d);

        expect(d.changeStatus).toHaveBeenCalledWith(expect.objectContaining({
            paymentGroupId: GROUP_ID,
            status: "paid",
            stripePaymentIntentId: EVENT.stripePaymentIntentId
        }), expect.anything());
        expect(result.bookingUpdates).toEqual(BOOKINGS.map(({
            paymentId,
            bookingId,
            checkoutAttemptId
        }) => ({
            paymentId,
            bookingId,
            checkoutAttemptId,
            status: "paid"
        })));

        for (const booking of BOOKINGS) {
            expect(d.queueSync).toHaveBeenCalledWith(booking.paymentId, "paid", expect.anything());
        }

        expect(d.markProcessed).not.toHaveBeenCalled();
    });

    test("unpaid completion never confirms bookings", async () => {
        const d = deps();
        await stageVerifiedStripeEvent({ ...EVENT, paymentStatus: "unpaid" }, d);

        expect(d.changeStatus).not.toHaveBeenCalled();
        expect(d.queueSync).not.toHaveBeenCalled();
        expect(d.markProcessed).toHaveBeenCalled();
    });

    test("already processed events are idempotent", async () => {
        const d = deps(pending(), {
            findEvent: async () => ({
                eventId: EVENT.eventId,
                eventType: EVENT.eventType,
                paymentGroupId: GROUP_ID,
                processingStatus: "processed"
            })
        });

        expect(await stageVerifiedStripeEvent(EVENT, d)).toEqual({ alreadyProcessed: true });
        expect(d.changeStatus).not.toHaveBeenCalled();
    });

    test("does not expire an already paid group", async () => {
        const d = deps({ ...pending(), status: "paid" }, {
            findEvent: async () => ({
                eventType: "checkout.session.expired",
                paymentGroupId: GROUP_ID,
                processingStatus: "received"
            })
        });

        await stageVerifiedStripeEvent({
            ...EVENT,
            eventType: "checkout.session.expired",
            paymentStatus: "unpaid"
        }, d);

        expect(d.changeStatus).not.toHaveBeenCalled();
        expect(d.queueSync).not.toHaveBeenCalled();
    });

    test("rejects mismatching totals before queueing work", async () => {
        const d = deps();
        await expect(
            stageVerifiedStripeEvent(
                { ...EVENT, amountCents: 1 },
                d
            )
        ).rejects.toMatchObject({ code: "PAYMENT_DETAILS_MISMATCH" });

        expect(d.insertEvent).not.toHaveBeenCalled();
        expect(d.changeStatus).not.toHaveBeenCalled();
    });

    test("retries confirmation for an already paid group without rewriting payment", async () => {
        const d = deps({
            ...pending(),
            status: "paid",
            stripePaymentIntentId: EVENT.stripePaymentIntentId
        });

        await stageVerifiedStripeEvent(EVENT, d);

        expect(d.changeStatus).not.toHaveBeenCalled();
        expect(d.queueSync).toHaveBeenCalledTimes(2);
    });

    test("expires unpaid groups and queues every booking", async () => {
        const d = deps(pending(), {
            findEvent: async () => ({
                eventType: "checkout.session.expired",
                paymentGroupId: GROUP_ID,
                processingStatus: "received"
            })
        });

        await stageVerifiedStripeEvent({
            ...EVENT,
            eventType: "checkout.session.expired",
            paymentStatus: "unpaid"
        }, d);

        expect(d.changeStatus).toHaveBeenCalledWith(
            expect.objectContaining({ status: "expired" }),
            expect.anything()
        );
        expect(d.queueSync).toHaveBeenCalledTimes(2);
    });

    test("rejects conflicting webhook identifiers", async () => {
        const d = deps(pending(), {
            findEvent: async () => ({
                eventType: "different",
                paymentGroupId: GROUP_ID,
                processingStatus: "received"
            })
        });

        await expect(stageVerifiedStripeEvent(EVENT, d)).rejects.toMatchObject({ code: "WEBHOOK_EVENT_CONFLICT" });

        expect(d.changeStatus).not.toHaveBeenCalled();
    });

    test("rejects a lost status compare-and-set", async () => {
        const d = deps(pending(), { changeStatus: async () => false });
        await expect(stageVerifiedStripeEvent(EVENT, d)).rejects.toMatchObject({ code: "PAYMENT_STATE_CHANGED" });

        expect(d.queueSync).not.toHaveBeenCalled();
    });
});

describe("Webhook orchestration", () => {
    const updates = BOOKINGS.map(({
        paymentId,
        bookingId,
        checkoutAttemptId
    }) => ({
        paymentId,
        bookingId,
        checkoutAttemptId,
        status: "paid"
    }));
    const raw = Buffer.from("{}");

    function setup(overrides = {}) {
        return {
            request: jest.fn(async () => new Response(JSON.stringify(EVENT), { status: 200 })),
            stage: jest.fn(async () => ({
                alreadyProcessed: false,
                bookingUpdates: updates
            })),
            synchronize: jest.fn(async () => true),
            finalize: jest.fn(),
            ...overrides
        };
    }

    test("verifies raw webhook, synchronizes all bookings and finalizes", async () => {
        const d = setup();

        expect(await handleStripeWebhook(raw, "signature", d)).toEqual({ received: true, duplicate: false });
        expect(d.request.mock.calls[0][0].pathname).toBe("/internal/stripe/webhooks/verify");
        expect(d.request.mock.calls[0][1].body).toBe(raw);
        expect(d.synchronize).toHaveBeenCalledTimes(2);
        expect(d.finalize).toHaveBeenCalledTimes(1);
    });

    test("does not repeat processing for a completed event", async () => {
        const d = setup({
            stage: async () => ({ alreadyProcessed: true })
        });

        expect((await handleStripeWebhook(raw, "signature", d)).duplicate).toBe(true);
        expect(d.synchronize).not.toHaveBeenCalled();
    });

    test("partial fulfillment remains retryable and never finalizes", async () => {
        const d = setup({
            synchronize: jest.fn().mockRejectedValueOnce(new Error("booking down")).mockResolvedValueOnce(true)
        });

        await expect(handleStripeWebhook(raw, "signature", d)).rejects.toMatchObject({
            status: 503,
            code: "BOOKING_SYNCHRONIZATION_FAILED"
        });

        expect(d.synchronize).toHaveBeenCalledTimes(2);
        expect(d.finalize).not.toHaveBeenCalled();
    });

    test("rejects invalid signatures", async () => {
        const d = setup({ request: async () => new Response("{}", { status: 400 }) });
        await expect(handleStripeWebhook(raw, "signature", d)).rejects.toMatchObject({
            status: 400,
            code: "INVALID_STRIPE_WEBHOOK"
        });

        expect(d.stage).not.toHaveBeenCalled();
    });
});
