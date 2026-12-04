import {
    buildStripeCheckoutRequest,
    createStripeCheckoutService,
    StripeCheckoutError
} from "./stripeCheckoutService.js";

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

function validBooking(booking) {
    return Number.isSafeInteger(booking?.bookingId) &&
        booking.bookingId > 0 &&
        booking.bookingId <= 2147483647 &&
        UUID.test(booking.checkoutAttemptId ?? "") &&
        Number.isSafeInteger(booking.amountCents) &&
        booking.amountCents >= 50;
}

function validateDetails(details, now) {
    if (
        !Array.isArray(details?.bookings) ||
        details.bookings.length < 1 ||
        details.bookings.length > 20 ||
        details.bookings.some(booking => !validBooking(booking)) ||
        new Set(details.bookings.map(booking => booking.bookingId)).size !== details.bookings.length ||
        new Set(details.bookings.map(booking => booking.checkoutAttemptId)).size !== details.bookings.length ||
        !UUID.test(details.proposedPaymentGroupId ?? "") ||
        !["start", "reuse"].includes(details.action) ||
        typeof details.email !== "string" ||
        details.email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email) ||
        !Number.isSafeInteger(details.amountCents) ||
        details.amountCents < 50 ||
        details.amountCents > 99999999 ||
        details.bookings.reduce((sum, booking) => sum + booking.amountCents, 0) !== details.amountCents ||
        details.currency !== "eur" ||
        typeof details.paymentExpiresAt !== "string" ||
        !/(Z|[+-]\d{2}:\d{2})$/i.test(details.paymentExpiresAt) ||
        !Number.isFinite(Date.parse(details.paymentExpiresAt))
    ) {
        fail(400, "INVALID_PAYMENT_DETAILS", "The booking payment details are invalid.");
    }

    if (Date.parse(details.paymentExpiresAt) <= now) {
        fail(409, "PAYMENT_WINDOW_EXPIRED", "The payment window has expired.");
    }
}

function matchesGroup(payment, details) {
    if (
        !Array.isArray(payment?.bookings) ||
        payment.bookings.length !== details.bookings.length ||
        payment.amountCents !== details.amountCents ||
        payment.currency !== details.currency ||
        Date.parse(payment.expiresAt) !== Date.parse(details.paymentExpiresAt)
    ) {
        return false;
    }

    const stored = new Map(payment.bookings.map(booking => [booking.bookingId, booking]));

    return details.bookings.every(booking => {
        const existing = stored.get(booking.bookingId);

        return existing?.checkoutAttemptId === booking.checkoutAttemptId &&
            existing.amountCents === booking.amountCents;
    });
}

export function planPaymentAttempt({ details, attempts } = {}, {
    now = Date.now,
    buildRequest = buildStripeCheckoutRequest
} = {}) {
    validateDetails(details, now());

    if (!Array.isArray(attempts)) {
        fail(400, "INVALID_PAYMENT_ATTEMPTS", "Payment history is unavailable.");
    }

    if (attempts.some(payment => payment.status === "paid")) {
        fail(409, "BOOKING_ALREADY_PAID", "A booking has already been paid.");
    }

    const active = attempts.filter(payment => ACTIVE_STATUSES.has(payment.status));

    if (active.length) {
        if (
            active.length !== 1 ||
            !matchesGroup(active[0], details) ||
            details.action !== "reuse"
        ) {
            fail(409, "ACTIVE_PAYMENT_EXISTS", "One or more bookings belong to a different active payment.");
        }

        return {
            valid: true,
            action: "reuse",
            paymentGroupId: active[0].id,
            status: active[0].status
        };
    }

    if (details.action !== "start") {
        fail(409, "PAYMENT_ATTEMPT_FINISHED", "The original payment attempt is no longer available.");
    }

    return {
        valid: true,
        action: "create",
        stripeRequest: buildRequest(details)
    };
}

export async function executePaymentCheckout({ details, payment } = {}, {
    now = Date.now,
    createSession = group => createStripeCheckoutService().createCheckoutSession(group)
} = {}) {
    validateDetails(details, now());

    if (!UUID.test(payment?.id ?? "") || !matchesGroup(payment, details)) {
        fail(409, "PAYMENT_DETAILS_CHANGED", "The stored payment does not match the bookings.");
    }

    const reused = payment.status === "pending_payment";
    let session;

    if (reused) {
        session = {
            paymentGroupId: payment.id,
            stripeSessionId: payment.stripeSessionId,
            checkoutUrl: payment.stripeCheckoutUrl
        };
    } else {
        if (payment.status !== "creating" || payment.stripeSessionId) {
            fail(409, "PAYMENT_STATE_CHANGED", "The payment cannot proceed to Checkout.");
        }

        session = await createSession(payment);
    }

    if (
        session?.paymentGroupId !== payment.id ||
        typeof session.stripeSessionId !== "string" ||
        !session.stripeSessionId.startsWith("cs_test_") ||
        typeof session.checkoutUrl !== "string" ||
        !session.checkoutUrl.startsWith("https://")
    ) {
        fail(502, "INVALID_STRIPE_RESPONSE", "Stripe returned inconsistent Checkout information.");
    }

    validateDetails(details, now());

    return {
        valid: true,
        ...session,
        status: "pending_payment",
        paymentExpiresAt: details.paymentExpiresAt,
        reused
    };
}

export { StripeCheckoutError };
