import { createStripeClient } from './stripeClient.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class StripeCheckoutError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

function validateRedirectUrl(value, variableName) {
    try {
        const url = new URL(value);
        const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);

        if ((url.protocol !== 'https:' && !local) || url.username || url.password) {
            throw new Error();
        }
    } catch {
        throw new StripeCheckoutError(503, 'STRIPE_CONFIGURATION_ERROR', `${variableName} is missing or invalid.`);
    }
}

// Persist this exact payload before contacting Stripe. Both normal execution
// and recovery use the same request, even if environment URLs later change.
export function buildStripeCheckoutRequest(details, {
    successUrl = process.env.STRIPE_SUCCESS_URL,
    cancelUrl = process.env.STRIPE_CANCEL_URL
} = {}) {
    validateRedirectUrl(successUrl, 'STRIPE_SUCCESS_URL');
    validateRedirectUrl(cancelUrl, 'STRIPE_CANCEL_URL');

    if (!successUrl.includes('{CHECKOUT_SESSION_ID}')) {
        throw new StripeCheckoutError(
            503,
            'STRIPE_CONFIGURATION_ERROR',
            'The success URL must include {CHECKOUT_SESSION_ID}.'
        );
    }

    return {
        mode: 'payment',
        allowed_payment_method_types: ['card'],
        customer_email: details.email,
        client_reference_id: details.proposedPaymentGroupId,
        line_items: details.bookings.map(booking => ({
            price_data: {
                currency: details.currency,
                unit_amount: booking.amountCents,
                product_data: { name: `Rio Theaters booking ${booking.bookingId}` }
            },
            quantity: 1
        })),
        metadata: { paymentGroupId: details.proposedPaymentGroupId },
        success_url: successUrl,
        cancel_url: cancelUrl
    };
}

export function createStripeCheckoutService({ stripe } = {}) {
    let stripeClient = stripe;

    return {
        // No deadline check here: the recovery worker must be able to replay
        // a lost create response after expiry, without publishing its URL.
        async createCheckoutSession(payment) {
            const payload = payment?.stripeRequest;
            const bookings = payment?.bookings;

            if (
                !UUID.test(payment?.id ?? '') ||
                !Array.isArray(bookings) ||
                !bookings.length ||
                payload?.mode !== 'payment' ||
                payload.metadata?.paymentGroupId !== payment.id ||
                payload.client_reference_id !== payment.id ||
                !Array.isArray(payload.line_items) ||
                payload.line_items.length !== bookings.length ||
                !Array.isArray(payload.allowed_payment_method_types) ||
                payload.allowed_payment_method_types.length !== 1 ||
                payload.allowed_payment_method_types[0] !== 'card' ||
                payload.line_items.some((line, index) =>
                    line.quantity !== 1 ||
                    line.price_data?.currency !== payment.currency ||
                    line.price_data?.unit_amount !== bookings[index].amountCents ||
                    line.price_data?.product_data?.name !== `Rio Theaters booking ${bookings[index].bookingId}`
                ) ||
                bookings.reduce((total, item) => total + item.amountCents, 0) !== payment.amountCents
            ) {
                throw new StripeCheckoutError(
                    502,
                    'INVALID_STRIPE_REQUEST',
                    'The stored Stripe request is inconsistent.'
                );
            }

            validateRedirectUrl(payload.success_url, 'STRIPE_SUCCESS_URL');
            validateRedirectUrl(payload.cancel_url, 'STRIPE_CANCEL_URL');

            if (!stripeClient) {
                try {
                    stripeClient = createStripeClient(process.env.STRIPE_SECRET_KEY);
                } catch {
                    throw new StripeCheckoutError(
                        503,
                        'STRIPE_CONFIGURATION_ERROR',
                        'Stripe test credentials are not configured.'
                    );
                }
            }

            let session;

            try {
                session = await stripeClient.checkout.sessions.create(payload, {
                    idempotencyKey: `rio-payment-${payment.id}`
                });
            } catch (error) {
                console.error('Stripe Checkout Session creation failed:', {
                    type: error.type,
                    code: error.code,
                    param: error.param,
                    statusCode: error.statusCode,
                    requestId: error.requestId
                });
                throw new StripeCheckoutError(
                    502,
                    'STRIPE_CHECKOUT_FAILED',
                    'Stripe could not create the Checkout Session.'
                );
            }

            if (typeof session?.id !== 'string' || !session.id.startsWith('cs_test_')) {
                throw new StripeCheckoutError(
                    502,
                    'INVALID_STRIPE_RESPONSE',
                    'Stripe returned invalid Checkout Session details.'
                );
            }
            // A replay of an already completed or expired session may have a
            // null URL. Reconciliation only needs the ID; interactive checkout
            // independently requires a usable URL before returning it.
            return {
                paymentGroupId: payment.id,
                stripeSessionId: session.id,
                checkoutUrl: session.url ?? null
            };
        }
    };
}
