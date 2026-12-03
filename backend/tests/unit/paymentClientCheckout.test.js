import { jest } from "@jest/globals";
import { planPaymentAttemptRequest, executePaymentCheckoutRequest } from "../../services/paymentClient.js";
import {
    DETAILS,
    SESSION,
    GROUP_ID,
    group
} from "../../../services/payment/tests/helpers/checkoutFixtures.js";
const ok = (payload, status = 200) => new Response(JSON.stringify(payload), { status });
const result = {
    valid: true,
    ...SESSION,
    paymentExpiresAt: DETAILS.paymentExpiresAt,
    status: "pending_payment",
    reused: false
};

describe("Backend-to-payment communication", () => {
    test("sends the entire booking collection and prior group history", async () => {
        const request = jest.fn(async () => ok({
            valid: true,
            action: "create",
            stripeRequest: { metadata: { paymentGroupId: GROUP_ID } }
        }));

        expect((await planPaymentAttemptRequest(DETAILS, [], { request })).action).toBe("create");
        expect(request.mock.calls[0][0].pathname).toBe("/internal/payments/checkout/plan");
        expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ details: DETAILS, attempts: [] });
    });

    test("preserves payment conflicts", async () => {
        const request = jest.fn(async () => ok({
            error: {
                code: "BOOKING_ALREADY_PAID",
                message: "Already paid"
            }
        }, 409));

        await expect(
            planPaymentAttemptRequest(
                DETAILS,
                [],
                { request }
            )
        ).rejects.toMatchObject({ status: 409, code: "BOOKING_ALREADY_PAID" });
    });

    test.each([
        {
            valid: true,
            action: "reuse",
            paymentGroupId: "invalid"
        },
        {
            valid: true,
            action: "create",
            stripeRequest: { metadata: { paymentGroupId: "wrong" } }
        }
    ])
        (
            "rejects malformed instructions (%p)",
            payload => expect(
                planPaymentAttemptRequest(
                    DETAILS,
                    [],
                    { request: async () => ok(payload) }
                )
            ).rejects.toMatchObject({ code: "INVALID_PAYMENT_SERVICE_RESPONSE" })
        );

    test("validates Stripe session against persisted group identity", async () => {
        const request = jest.fn(async () => ok(result));
        const payment = group();

        expect(await executePaymentCheckoutRequest(DETAILS, payment, { request })).toEqual(result);
        expect(request.mock.calls[0][0].pathname).toBe("/internal/payments/checkout/execute");
        expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ details: DETAILS, payment });
    });

    test.each([{ paymentGroupId: "wrong" }, { checkoutUrl: "http://wrong" }, { paymentExpiresAt: "invalid" }])
        ("rejects an inconsistent session (%p)", changes => expect(executePaymentCheckoutRequest(DETAILS, group(), {
            request: async () => ok({ ...result, ...changes })
        })).rejects.toMatchObject({ code: "INVALID_PAYMENT_SERVICE_RESPONSE" }));

    test("maps network failures", async () => {
        await expect(planPaymentAttemptRequest(DETAILS, [], {
            request: async () => {
                throw new Error("network");
            }
        })).rejects.toMatchObject({
            status: 502,
            code: "PAYMENT_SERVICE_UNAVAILABLE"
        });
    });
});
