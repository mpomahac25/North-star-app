import { planVerifiedPaymentEvent } from "../../services/paymentWebhookWorkflow.js";
import {
    GROUP_ID,
    SESSION,
    BOOKINGS,
    group,
    event
} from "../helpers/checkoutFixtures.js";

const pending = () => group({ status: "pending_payment", stripeSessionId: SESSION.stripeSessionId });
const plan = (changes = {}, payment = pending()) => planVerifiedPaymentEvent({ event: event(changes), payment });

describe("Payment webhook decisions", () => {
    test("paid evidence updates the whole group", () => {
        expect(plan()).toEqual({
            valid: true,
            outcome: "paid",
            shouldUpdate: true,
            needsBookingUpdate: true,
            stripePaymentIntentId: "pi_test_example"
        });
    });

    test("a webhook arriving before the creation response can resolve the stored group", () => {
        expect(plan({}, group())).toMatchObject({
            shouldUpdate: true,
            needsBookingUpdate: true,
            outcome: "paid"
        });
    });

    test("unpaid completion does not confirm bookings", () => {
        expect(plan({ paymentStatus: "unpaid" })).toMatchObject({
            outcome: null,
            shouldUpdate: false,
            needsBookingUpdate: false
        });
    });

    test("late expiration cannot overwrite paid", () => {
        expect(plan({
            eventType: "checkout.session.expired",
            paymentStatus: "unpaid"
        }, { ...pending(), status: "paid" }))
            .toMatchObject({
                outcome: "expired",
                shouldUpdate: false,
                needsBookingUpdate: false
            });
    });

    test("duplicate paid event retries incomplete fulfillment", () => {
        expect(plan({}, {
            ...pending(),
            status: "paid",
            stripePaymentIntentId: "pi_test_example"
        })).toMatchObject({
            shouldUpdate: false,
            needsBookingUpdate: true
        });
    });

    test.each([
        { amountCents: 2500 },
        { stripeSessionId: "cs_test_wrong" },
        { paymentGroupId: BOOKINGS[0].paymentId },
        { currency: "usd" }
    ])
        ("rejects mismatched evidence (%p)", changes => {
            expect(() => plan(changes)).toThrow(expect.objectContaining({ code: "PAYMENT_DETAILS_MISMATCH" }));
        });

    test("rejects inconsistent success evidence and missing PaymentIntent", () => {
        expect(() => plan({
            eventType: "checkout.session.async_payment_succeeded",
            paymentStatus: "unpaid"
        })).toThrow(expect.objectContaining({ code: "INVALID_VERIFIED_EVENT" }));
        expect(() => plan({ stripePaymentIntentId: null })).toThrow(
            expect.objectContaining({ code: "INVALID_VERIFIED_EVENT" })
        );
    });

    test("does not resurrect released seats on a contradictory late payment", () => {
        expect(() => plan(
            {},
            { ...pending(), status: "expired" }
        )).toThrow(
            expect.objectContaining({ code: "LATE_PAID_EVENT" })
        );
    });

    test("accepts migrated singleton Stripe metadata only for the matching legacy attempt", () => {
        const payment = group({
            id: GROUP_ID,
            bookings: [BOOKINGS[0]],
            amountCents: 1250,
            status: "pending_payment",
            stripeSessionId: SESSION.stripeSessionId,
            stripeRequest: null
        });
        const legacy = {
            amountCents: 1250,
            legacyBookingId: "123",
            legacyCheckoutAttemptId: BOOKINGS[0].checkoutAttemptId
        };

        expect(plan(legacy, payment)).toMatchObject({ outcome: "paid" });
        expect(() => plan(
            { ...legacy, legacyBookingId: "124" },
            payment
        )).toThrow(
            expect.objectContaining({ code: "PAYMENT_DETAILS_MISMATCH" })
        );
    });
});
