import { createStripeClient } from "./stripeClient.js";
import { SUPPORTED_EVENTS } from "./paymentWebhookWorkflow.js";
import { normalizeStripeSession, StripeLifecycleError } from "./stripeSessionDetails.js";

export class StripeWebhookError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export function createStripeWebhookService({ stripe, signingSecret = process.env.STRIPE_WEBHOOK_SECRET } = {}) {
    let stripeClient = stripe;

    return {
        verifyEvent(rawBody, signature) {
            if (
                !Buffer.isBuffer(rawBody) ||
                !rawBody.length ||
                typeof signature !== "string" ||
                !signature
            ) {
                throw new StripeWebhookError(
                    400,
                    "INVALID_WEBHOOK_REQUEST",
                    "A raw webhook payload and Stripe signature are required."
                );
            }

            if (typeof signingSecret !== "string" || !signingSecret.startsWith("whsec_")) {
                throw new StripeWebhookError(
                    503,
                    "STRIPE_CONFIGURATION_ERROR",
                    "Stripe webhook verification is not configured."
                );
            }

            if (!stripeClient) {
                try {
                    stripeClient = createStripeClient(process.env.STRIPE_SECRET_KEY);
                } catch {
                    throw new StripeWebhookError(
                        503,
                        "STRIPE_CONFIGURATION_ERROR",
                        "Stripe test credentials are not configured."
                    );
                }
            }

            let event;

            try {
                event = stripeClient.webhooks.constructEvent(rawBody, signature, signingSecret);
            } catch {
                throw new StripeWebhookError(
                    400,
                    "INVALID_STRIPE_SIGNATURE",
                    "Stripe webhook signature verification failed."
                );
            }

            if (event.livemode !== false) {
                throw new StripeWebhookError(
                    400,
                    "UNEXPECTED_STRIPE_MODE",
                    "Only Stripe test-mode events are accepted."
                );
            }

            if (typeof event.id !== "string" || !event.id.startsWith("evt_")) {
                throw new StripeWebhookError(422, "INVALID_STRIPE_EVENT", "Stripe returned unexpected event data.");
            }

            if (!SUPPORTED_EVENTS.has(event.type)) {
                return {
                    eventId: event.id,
                    eventType: event.type,
                    ignored: true
                };
            }

            try {
                return {
                    eventId: event.id,
                    eventType: event.type,
                    ignored: false,
                    ...normalizeStripeSession(event.data?.object)
                };
            } catch (error) {
                if (error instanceof StripeLifecycleError) {
                    throw new StripeWebhookError(422, error.code, error.message);
                }

                throw error;
            }
        }
    };
}
