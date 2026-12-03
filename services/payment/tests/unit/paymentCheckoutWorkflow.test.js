import { jest } from "@jest/globals";
import { planPaymentAttempt, executePaymentCheckout } from "../../services/paymentCheckoutWorkflow.js";
import { buildStripeCheckoutRequest } from "../../services/stripeCheckoutService.js";
import {
    NOW,
    GROUP_ID,
    DETAILS,
    SESSION,
    URLS,
    group
} from "../helpers/checkoutFixtures.js";

const time = { now: () => NOW };
const plan = (attempts, details = DETAILS, options = {}) => planPaymentAttempt({ details, attempts }, {
    ...time,
    buildRequest: input => buildStripeCheckoutRequest(input, URLS),
    ...options
});
const reuseDetails = { ...DETAILS, action: "reuse" };

describe("Payment microservice: group planning", () => {
    test("builds one immutable Stripe request with all authoritative booking amounts", () => {
        const result = plan([]);

        expect(result).toMatchObject({
            valid: true,
            action: "create",
            stripeRequest: { metadata: { paymentGroupId: GROUP_ID } }
        });
        expect(result.stripeRequest.line_items.map(item => item.price_data.unit_amount)).toEqual([1250, 650]);
    });

    test("reuses exactly the same group, irrespective of request ordering", () => {
        expect(plan([group({ status: "pending_payment" })], {
            ...reuseDetails,
            bookings: [...DETAILS.bookings].reverse()
        }))
            .toEqual({
                valid: true,
                action: "reuse",
                paymentGroupId: GROUP_ID,
                status: "pending_payment"
            });
    });

    test("rejects already paid bookings", () => {
        expect(() => plan([group({ status: "paid" })])).toThrow(
            expect.objectContaining({ code: "BOOKING_ALREADY_PAID" })
        );
    });

    test.each([
        { bookings: [DETAILS.bookings[0]], amountCents: 1250 },
        {
            bookings: [{ ...DETAILS.bookings[0], amountCents: 1350 }, DETAILS.bookings[1]],
            amountCents: 2000
        },
        {
            bookings: [{ ...DETAILS.bookings[0], checkoutAttemptId: GROUP_ID }, DETAILS.bookings[1]]
        }
    ])("rejects changed or overlapping active groups (%p)", changes => {
        expect(() => plan(
            [group()],
            { ...reuseDetails, ...changes }
        )).toThrow(
            expect.objectContaining({ code: "ACTIVE_PAYMENT_EXISTS" })
        );
    });

    test("rejects multiple overlapping groups", () => {
        expect(() => plan([group(), group({ id: DETAILS.bookings[0].checkoutAttemptId })], reuseDetails))
            .toThrow(expect.objectContaining({ code: "ACTIVE_PAYMENT_EXISTS" }));
    });

    test("does not start a new group when reusing an unavailable attempt", () => {
        expect(() => plan(
            [group({ status: "expired" })],
            reuseDetails
        )).toThrow(
            expect.objectContaining({ code: "PAYMENT_ATTEMPT_FINISHED" })
        );
    });

    test.each([
        { amountCents: -1 },
        { email: "invalid" },
        { currency: "usd" },
        { bookings: [] },
        {
            bookings: [DETAILS.bookings[0], DETAILS.bookings[0]],
            amountCents: 2500
        },
        { proposedPaymentGroupId: "invalid" }
    ])
        ("rejects malformed or forged payment details (%p)", changes => {
            expect(() => plan(
                [],
                { ...DETAILS, ...changes }
            )).toThrow(
                expect.objectContaining({ code: "INVALID_PAYMENT_DETAILS" })
            );
        });

    test("rejects expired windows", () => {
        expect(() => plan(
            [],
            DETAILS,
            { now: () => NOW + 600000 }
        )).toThrow(
            expect.objectContaining({ code: "PAYMENT_WINDOW_EXPIRED" })
        );
    });
});

describe("Payment microservice: checkout execution", () => {
    test("creates one Stripe Checkout from the stored group", async () => {
        const payment = group();
        const createSession = jest.fn(async () => SESSION);

        expect(await executePaymentCheckout({ details: DETAILS, payment }, { ...time, createSession }))
            .toMatchObject({
                valid: true,
                ...SESSION,
                status: "pending_payment",
                reused: false
            });
        expect(createSession).toHaveBeenCalledWith(payment);
    });

    test("reuses the stored URL without calling Stripe again", async () => {
        const createSession = jest.fn();
        const payment = group({
            status: "pending_payment",
            stripeSessionId: SESSION.stripeSessionId,
            stripeCheckoutUrl: SESSION.checkoutUrl
        });

        expect(
            await executePaymentCheckout(
                { details: reuseDetails, payment },
                { ...time, createSession }
            )
        ).toMatchObject({ reused: true });
        expect(createSession).not.toHaveBeenCalled();
    });

    test("rejects a mismatched persisted amount", async () => {
        await expect(executePaymentCheckout({ details: DETAILS, payment: group({ amountCents: 5000 }) }, time))
            .rejects.toMatchObject({ code: "PAYMENT_DETAILS_CHANGED" });
    });

    test("rejects a completed payment", async () => {
        await expect(executePaymentCheckout({ details: DETAILS, payment: group({ status: "paid" }) }, time))
            .rejects.toMatchObject({ code: "PAYMENT_STATE_CHANGED" });
    });

    test("does not publish an invalid or expired URL", async () => {
        await expect(executePaymentCheckout({ details: DETAILS, payment: group() }, {
            ...time,
            createSession: async () => ({ ...SESSION, checkoutUrl: null })
        }))
            .rejects.toMatchObject({ code: "INVALID_STRIPE_RESPONSE" });
        let current = NOW;
        await expect(executePaymentCheckout({ details: DETAILS, payment: group() }, {
            now: () => current,
            createSession: async () => {
                current += 660000;

                return SESSION;
            }
        }))
            .rejects.toMatchObject({ code: "PAYMENT_WINDOW_EXPIRED" });
    });
});
