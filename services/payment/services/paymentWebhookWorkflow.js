import { PaymentWorkflowError } from "./paymentCheckoutWorkflow.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SUPPORTED_EVENTS = new Set([
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "checkout.session.async_payment_failed",
    "checkout.session.expired"
]);

// Shared by the verified event planner and the reconciliation worker.
export function assertStripePaymentIdentity(evidence, payment) {
    if (
        !payment ||
        !UUID.test(evidence?.paymentGroupId ?? "") ||
        payment.id !== evidence.paymentGroupId ||
        typeof evidence.stripeSessionId !== "string" ||
        !evidence.stripeSessionId.startsWith("cs_test_") ||
        (
            payment.stripeSessionId != null &&
            payment.stripeSessionId !== evidence.stripeSessionId
        ) ||
        (
            evidence.legacyBookingId != null &&
            (
                payment.stripeRequest != null ||
                payment.bookings?.length !== 1 ||
                String(payment.bookings[0].bookingId) !== evidence.legacyBookingId ||
                payment.bookings[0].checkoutAttemptId !== evidence.legacyCheckoutAttemptId
            )
        ) ||
        (
            evidence.legacyBookingId == null &&
            evidence.legacyCheckoutAttemptId != null
        ) ||
        !Number.isSafeInteger(evidence.amountCents) ||
        payment.amountCents !== evidence.amountCents ||
        payment.currency !== "eur" ||
        evidence.currency !== payment.currency ||
        !["paid", "unpaid", "no_payment_required"].includes(evidence.paymentStatus)
    ) {
        throw new PaymentWorkflowError(
            422,
            "PAYMENT_DETAILS_MISMATCH",
            "Stripe details do not match the stored payment group."
        );
    }
}

export function planVerifiedPaymentEvent({ event, payment } = {}) {
    if (
        typeof event?.eventId !== "string" ||
        !event.eventId.startsWith("evt_") ||
        event.ignored !== false ||
        !SUPPORTED_EVENTS.has(event.eventType)
    ) {
        throw new PaymentWorkflowError(422, "INVALID_VERIFIED_EVENT", "The verified payment event is invalid.");
    }

    let outcome = null;

    if (event.eventType === "checkout.session.completed") {
        if (event.paymentStatus === "paid") {
            outcome = "paid";
        }
    } else if (event.eventType === "checkout.session.async_payment_succeeded") {
        if (event.paymentStatus !== "paid") {
            throw new PaymentWorkflowError(422, "INVALID_VERIFIED_EVENT", "Stripe did not confirm payment.");
        }

        outcome = "paid";
    } else if (
        event.eventType === "checkout.session.expired" ||
        event.eventType === "checkout.session.async_payment_failed"
    ) {
        if (event.paymentStatus !== "unpaid") {
            throw new PaymentWorkflowError(
                422,
                "INVALID_VERIFIED_EVENT",
                "Stripe returned an inconsistent unsuccessful outcome."
            );
        }

        outcome = event.eventType.endsWith("expired") ? "expired" : "failed";
    }

    return planStripeOutcome(event, payment, outcome);
}

export function planStripeOutcome(event, payment, outcome) {
    assertStripePaymentIdentity(event, payment);

    if (
        outcome === "paid" &&
        payment.status === "paid" &&
        payment.stripePaymentIntentId &&
        payment.stripePaymentIntentId !== event.stripePaymentIntentId
    ) {
        throw new PaymentWorkflowError(
            409,
            "PAYMENT_DETAILS_CHANGED",
            "The PaymentIntent does not match the stored payment."
        );
    }

    if (
        outcome === "paid" &&
        !["creating", "pending_payment", "paid"].includes(payment.status)
    ) {
        // Never revive released seats. A contradictory paid event needs review.
        throw new PaymentWorkflowError(
            409,
            "LATE_PAID_EVENT",
            "Payment was reported after the group was closed; manual review is required."
        );
    }

    if (
        outcome === "paid" &&
        (
            typeof event.stripePaymentIntentId !== "string" ||
            !event.stripePaymentIntentId.startsWith("pi_")
        )
    ) {
        throw new PaymentWorkflowError(422, "INVALID_VERIFIED_EVENT", "Stripe did not return a PaymentIntent.");
    }

    const shouldUpdate = outcome !== null && ["creating", "pending_payment"].includes(payment.status);
    const needsBookingUpdate = outcome !== null && (shouldUpdate || payment.status === outcome);

    return {
        valid: true,
        outcome,
        shouldUpdate,
        needsBookingUpdate,
        stripePaymentIntentId: outcome === "paid" ? event.stripePaymentIntentId : null
    };
}
