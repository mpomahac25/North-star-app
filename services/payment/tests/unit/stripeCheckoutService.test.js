import { jest } from "@jest/globals";
import {
    buildStripeCheckoutRequest,
    createStripeCheckoutService
} from "../../services/stripeCheckoutService.js";
import {
    DETAILS,
    GROUP_ID,
    URLS,
    SESSION,
    group
} from "../helpers/checkoutFixtures.js";

function setup() {
    const stripe = {
        checkout: {
            sessions: {
                create: jest.fn(async () => ({
                    id: SESSION.stripeSessionId,
                    url: SESSION.checkoutUrl
                }))
            }
        }
    };

    return {
        stripe,
        service: createStripeCheckoutService({ stripe }),
        payment: group({
            stripeRequest: buildStripeCheckoutRequest(DETAILS, URLS)
        })
    };
}

describe("Stripe Checkout group requests", () => {
    test("creates one card payment with separate line items for both bookings", async () => {
        const {
            stripe,
            service,
            payment
        } = setup();

        expect(await service.createCheckoutSession(payment)).toEqual(SESSION);
        const [params, options] = stripe.checkout.sessions.create.mock.calls[0];

        expect(params).toMatchObject({
            mode: "payment",
            allowed_payment_method_types: ["card"],
            customer_email: DETAILS.email,
            client_reference_id: GROUP_ID,
            metadata: { paymentGroupId: GROUP_ID }
        });
        expect(params.line_items.map(line => line.price_data.unit_amount)).toEqual([1250, 650]);
        expect(params.line_items.every(line => line.quantity === 1)).toBe(true);
        expect(params.payment_method_types).toBeUndefined();
        expect(params.expires_at).toBeUndefined();
        expect(options.idempotencyKey).toBe(`rio-payment-${GROUP_ID}`);
    });

    test("recovery reuses exactly the persisted payload and idempotency key", async () => {
        const {
            stripe,
            service,
            payment
        } = setup();

        await service.createCheckoutSession(payment);
        await service.createCheckoutSession(JSON.parse(JSON.stringify(payment)));

        expect(stripe.checkout.sessions.create.mock.calls[0]).toEqual(stripe.checkout.sessions.create.mock.calls[1]);
    });

    test.each([
        { id: "invalid" },
        { amountCents: 123 },
        { currency: "usd" },
        { bookings: [] },
        { stripeRequest: null }
    ])
        ("rejects inconsistent stored data (%p)", async changes => {
            const {
                stripe,
                service,
                payment
            } = setup();

            await expect(
                service.createCheckoutSession({ ...payment, ...changes })
            ).rejects.toMatchObject({ code: "INVALID_STRIPE_REQUEST" });

            expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
        });

    test("rejects a modified Stripe line item", async () => {
        const {
            stripe,
            service,
            payment
        } = setup();

        payment.stripeRequest.line_items[0].price_data.unit_amount = 1;
        await expect(service.createCheckoutSession(payment)).rejects.toMatchObject({ code: "INVALID_STRIPE_REQUEST" });

        expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    test("reports Stripe API failures without disclosing internal errors", async () => {
        const {
            stripe,
            service,
            payment
        } = setup();

        stripe.checkout.sessions.create.mockRejectedValue(new Error("Stripe unavailable"));
        await expect(service.createCheckoutSession(payment)).rejects.toMatchObject({
            status: 502,
            code: "STRIPE_CHECKOUT_FAILED"
        });
    });

    test("rejects missing session identity but allows a closed session ID for recovery", async () => {
        const {
            stripe,
            service,
            payment
        } = setup();

        stripe.checkout.sessions.create.mockResolvedValueOnce({ url: null });
        await expect(service.createCheckoutSession(payment)).rejects.toMatchObject({ code: "INVALID_STRIPE_RESPONSE" });
        stripe.checkout.sessions.create.mockResolvedValueOnce({ id: SESSION.stripeSessionId, url: null });

        expect(await service.createCheckoutSession(payment)).toEqual({ ...SESSION, checkoutUrl: null });
    });

    test("rejects missing or invalid redirect configuration", () => {
        expect(() => buildStripeCheckoutRequest(
            DETAILS,
            { successUrl: "", cancelUrl: "" }
        )).toThrow(
            expect.objectContaining({ code: "STRIPE_CONFIGURATION_ERROR" })
        );
        expect(() => buildStripeCheckoutRequest(DETAILS, {
            ...URLS,
            successUrl: "http://localhost:3000/success"
        })).toThrow(expect.objectContaining({ code: "STRIPE_CONFIGURATION_ERROR" }));
    });
});
