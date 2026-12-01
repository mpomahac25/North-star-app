import { createStripeCheckoutService, StripeCheckoutError } from "./stripeCheckoutService.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIVE_STATUSES = new Set(["creating", "pending_payment"]);

export class PaymentWorkflowError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

function fail(status, code, message) {
    throw new PaymentWorkflowError(status, code, message);
}

function validateDetails(details, now) {
    if (!Number.isSafeInteger(details?.bookingId) || details.bookingId < 1 || details.bookingId > 2147483647 ||
        typeof details.checkoutAttemptId !== "string" || !UUID.test(details.checkoutAttemptId) ||
        typeof details.email !== "string" || details.email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email) ||
        !Number.isSafeInteger(details.amountCents) || details.amountCents < 50 || details.amountCents > 99999999 ||
        details.currency !== "eur" || typeof details.paymentExpiresAt !== "string" ||
        !/(Z|[+-]\d{2}:\d{2})$/i.test(details.paymentExpiresAt) ||
        !Number.isFinite(Date.parse(details.paymentExpiresAt))) {
        fail(400, "INVALID_PAYMENT_DETAILS", "The booking payment details are invalid.");
    }
    if (Date.parse(details.paymentExpiresAt) <= now) {
        fail(409, "PAYMENT_WINDOW_EXPIRED", "The payment window has expired.");
    }
}

function matchesAttempt(payment, details) {
    return payment?.bookingId === details.bookingId &&
        payment.checkoutAttemptId === details.checkoutAttemptId &&
        payment.amountCents === details.amountCents &&
        payment.currency === details.currency &&
        Date.parse(payment.expiresAt) === Date.parse(details.paymentExpiresAt);
}

// Pure payment decisions: the backend supplies database records and follows
// the returned persistence instruction. No payment rules run in the backend.
export function planPaymentAttempt({ details, attempts } = {}, { now = Date.now } = {}) {
    validateDetails(details, now());
    if (!Array.isArray(attempts)) {
        fail(400, "INVALID_PAYMENT_ATTEMPTS", "Payment history is unavailable.");
    }
    if (attempts.some(payment => payment.status === "paid")) {
        fail(409, "BOOKING_ALREADY_PAID", "The booking has already been paid.");
    }

    const matching = attempts.find(payment => payment.checkoutAttemptId === details.checkoutAttemptId);
    if (matching) {
        if (!matchesAttempt(matching, details)) {
            fail(409, "PAYMENT_DETAILS_CHANGED", "The checkout attempt has different payment details.");
        }
        if (!ACTIVE_STATUSES.has(matching.status)) {
            fail(409, "PAYMENT_ATTEMPT_FINISHED", "The checkout attempt is no longer active.");
        }
        return {
            valid: true,
            action: "reuse",
            paymentId: matching.id,
            status: matching.status
        };
    }
    if (attempts.some(payment => ACTIVE_STATUSES.has(payment.status))) {
        fail(409, "ACTIVE_PAYMENT_EXISTS", "The booking already has an active payment attempt.");
    }
    return { valid: true, action: "create" };
}

// The payment service is the authority on whether to create Stripe Checkout
// or reuse a stored session. The backend persists the returned result.
export async function executePaymentCheckout({ details, payment } = {}, {
    now = Date.now,
    createSession = details => createStripeCheckoutService().createCheckoutSession(details)
} = {}) {
    validateDetails(details, now());
    if (typeof payment?.id !== "string" || !UUID.test(payment.id) || !matchesAttempt(payment, details)) {
        fail(409, "PAYMENT_DETAILS_CHANGED", "The stored payment does not match the booking.");
    }
    if (payment.status === "pending_payment") {
        if (typeof payment.stripeSessionId !== "string" || !payment.stripeSessionId.startsWith("cs_") ||
            typeof payment.stripeCheckoutUrl !== "string" || !payment.stripeCheckoutUrl.startsWith("https://")) {
            fail(409, "PAYMENT_STATE_CHANGED", "The payment is no longer available for Checkout.");
        }
        return {
            valid: true,
            bookingId: details.bookingId,
            paymentId: payment.id,
            checkoutAttemptId: details.checkoutAttemptId,
            stripeSessionId: payment.stripeSessionId,
            checkoutUrl: payment.stripeCheckoutUrl,
            status: "pending_payment",
            paymentExpiresAt: details.paymentExpiresAt,
            reused: true
        };
    }
    if (payment.status !== "creating" || payment.stripeSessionId) {
        fail(409, "PAYMENT_STATE_CHANGED", "The payment cannot proceed to Checkout.");
    }
    const result = await createSession({
        ...details,
        paymentId: payment.id
    });
    if (result?.bookingId !== details.bookingId || result.paymentId !== payment.id ||
        result.checkoutAttemptId !== details.checkoutAttemptId ||
        typeof result.stripeSessionId !== "string" || !result.stripeSessionId.startsWith("cs_") ||
        typeof result.checkoutUrl !== "string" || !result.checkoutUrl.startsWith("https://")) {
        fail(502, "INVALID_STRIPE_RESPONSE", "Stripe returned inconsistent Checkout information.");
    }
    // Do not hand out Checkout URLs which expired during the Stripe request.
    validateDetails(details, now());
    return {
        valid: true,
        bookingId: details.bookingId,
        paymentId: payment.id,
        checkoutAttemptId: details.checkoutAttemptId,
        stripeSessionId: result.stripeSessionId,
        checkoutUrl: result.checkoutUrl,
        status: "pending_payment",
        paymentExpiresAt: details.paymentExpiresAt,
        reused: false
    };
}

export { StripeCheckoutError };
