export class StripeLifecycleError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

// Stripe identity is normalized once for both signed events and retrieval.
// A migrated singleton keeps its original metadata and group ID.
export function normalizeStripeSession(session, expectedSessionId = session?.id) {
    const metadata = session?.metadata;
    const paymentGroupId = metadata?.paymentGroupId ?? metadata?.paymentId;

    if (
        session?.object !== "checkout.session" ||
        session.id !== expectedSessionId ||
        typeof session.id !== "string" ||
        !session.id.startsWith("cs_test_") ||
        session.livemode !== false ||
        session.mode !== "payment" ||
        !["open", "complete", "expired"].includes(session.status) ||
        !["paid", "unpaid", "no_payment_required"].includes(session.payment_status) ||
        !Number.isSafeInteger(session.amount_total) ||
        session.amount_total < 1 ||
        session.currency !== "eur" ||
        typeof paymentGroupId !== "string" ||
        (
            metadata.paymentGroupId != null &&
            (
                metadata.paymentId != null ||
                metadata.bookingId != null ||
                metadata.checkoutAttemptId != null
            )
        ) ||
        (
            metadata.paymentGroupId == null &&
            (
                typeof metadata.bookingId !== "string" ||
                typeof metadata.checkoutAttemptId !== "string"
            )
        )
    ) {
        throw new StripeLifecycleError(
            502,
            "INVALID_STRIPE_SESSION",
            "Stripe returned unexpected Checkout Session information."
        );
    }

    return {
        paymentGroupId,
        stripeSessionId: session.id,
        sessionStatus: session.status,
        paymentStatus: session.payment_status,
        stripePaymentIntentId: typeof session.payment_intent === "string"
            ? session.payment_intent
            : session.payment_intent?.id ?? null,
        amountCents: session.amount_total,
        currency: session.currency,
        ...(metadata.paymentGroupId == null ? {
            legacyBookingId: metadata.bookingId,
            legacyCheckoutAttemptId: metadata.checkoutAttemptId
        } : {})
    };
}
