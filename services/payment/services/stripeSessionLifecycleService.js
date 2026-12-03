import { createStripeClient } from "./stripeClient.js";
import { normalizeStripeSession, StripeLifecycleError } from "./stripeSessionDetails.js";
import { assertStripePaymentIdentity } from "./paymentWebhookWorkflow.js";

export { StripeLifecycleError };

export function createStripeSessionLifecycleService({ stripe } = {}) {
    let client = stripe;

    function getClient() {
        if (!client) {
            try {
                client = createStripeClient(process.env.STRIPE_SECRET_KEY);
            } catch {
                throw new StripeLifecycleError(503, "STRIPE_CONFIGURATION_ERROR", "Stripe is not configured.");
            }
        }

        return client;
    }

    async function retrieveSession(id) {
        try {
            return await getClient().checkout.sessions.retrieve(id);
        } catch {
            throw new StripeLifecycleError(
                503,
                "STRIPE_SESSION_UNAVAILABLE",
                "Could not retrieve the Stripe Checkout Session."
            );
        }
    }

    return {
        async reconcileSession(sessionId, payment = null) {
            if (
                typeof sessionId !== "string" ||
                !/^cs_test_[A-Za-z0-9_]+$/.test(sessionId) ||
                sessionId.length > 255
            ) {
                throw new StripeLifecycleError(
                    400,
                    "INVALID_SESSION_ID",
                    "A valid test-mode Checkout Session ID is required."
                );
            }

            let session = await retrieveSession(sessionId);
            let evidence = normalizeStripeSession(session, sessionId);

            if (payment) {
                assertStripePaymentIdentity(evidence, payment);
            }

            if (session.status === "open") {
                try {
                    session = await getClient().checkout.sessions.expire(sessionId);
                } catch {
                    session = await retrieveSession(sessionId);

                    if (session.status === "open") {
                        throw new StripeLifecycleError(
                            503,
                            "STRIPE_EXPIRATION_FAILED",
                            "The Checkout Session could not be expired."
                        );
                    }
                }

                evidence = normalizeStripeSession(session, sessionId);

                if (payment) {
                    assertStripePaymentIdentity(evidence, payment);
                }
            }

            return evidence;
        }
    };
}
