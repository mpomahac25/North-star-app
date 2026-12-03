// All Stripe event interpretation and payment-state decisions live here.
// This module does not access the database; the backend persists decisions.
import { PaymentWorkflowError } from "./paymentCheckoutWorkflow.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUPPORTED_EVENTS = new Set([
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "checkout.session.async_payment_failed",
    "checkout.session.expired"
]);

function fail(status, code, message) {
    throw new PaymentWorkflowError(status, code, message);
}

export function planVerifiedPaymentEvent({ event, payment } = {}) {
    const bookingId = Number(event?.bookingId);
    if (
        typeof event?.eventId !== "string" || !event.eventId.startsWith("evt_") ||
        event.ignored !== false || !SUPPORTED_EVENTS.has(event.eventType) ||
        typeof event.stripeSessionId !== "string" || !event.stripeSessionId.startsWith("cs_") ||
        !UUID.test(event.paymentId ?? "") || !UUID.test(event.checkoutAttemptId ?? "") ||
        !/^[1-9]\d*$/.test(String(event.bookingId)) ||
        !Number.isSafeInteger(bookingId) || bookingId > 2147483647 ||
        !Number.isSafeInteger(event.amountCents) || event.amountCents < 1 ||
        event.currency !== "eur" ||
        !["paid", "unpaid", "no_payment_required"].includes(event.paymentStatus) ||
        (event.eventType === "checkout.session.async_payment_succeeded" && event.paymentStatus !== "paid")
    ) {
        fail(502, "INVALID_VERIFIED_EVENT", "The verified payment event is invalid.");
    }
    if (!payment || payment.id !== event.paymentId ||
        payment.bookingId !== bookingId || payment.checkoutAttemptId !== event.checkoutAttemptId ||
        payment.stripeSessionId !== event.stripeSessionId ||
        payment.amountCents !== event.amountCents || payment.currency !== event.currency) {
        fail(422, "PAYMENT_DETAILS_MISMATCH", "The Stripe event does not match the stored payment.");
    }

    let outcome = null;
    switch (event.eventType) {
        case "checkout.session.completed":
            outcome = event.paymentStatus === "paid" ? "paid" : null;
            break;
        case "checkout.session.async_payment_succeeded":
            outcome = "paid";
            break;
        case "checkout.session.async_payment_failed":
            outcome = "failed";
            break;
        case "checkout.session.expired":
            outcome = "expired";
            break;
    }

    const shouldUpdate = outcome === "paid"
        ? payment.status !== "paid"
        : (outcome === "failed" || outcome === "expired") &&
          ["creating", "pending_payment"].includes(payment.status);
    const needsBookingUpdate = outcome === "paid" ||
        ((outcome === "failed" || outcome === "expired") &&
            (payment.status === outcome || shouldUpdate));

    return {
        valid: true,
        outcome,
        shouldUpdate,
        needsBookingUpdate,
        stripePaymentIntentId: outcome === "paid" ? (event.stripePaymentIntentId ?? null) : null
    };
}
