import { loadCartItems, saveCartItems } from "./cartStorage.js";

const STORAGE_KEY = "rio_prepared_cart";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAYMENT_STATUSES = new Set([
    "creating",
    "pending_payment",
    "paid",
    "failed",
    "expired",
    "cancelled",
]);

export function isValidBookingId(id) {
    return Number.isSafeInteger(id) && id > 0 && id <= 2147483647;
}

export function isValidPaymentGroupId(id) {
    return typeof id === "string" && UUID_PATTERN.test(id);
}

export function isValidSessionId(id) {
    return typeof id === "string" && id.length <= 255 && /^cs_test_[A-Za-z0-9_]+$/.test(id);
}

function normalizeSeats(seats) {
    return seats
        .map((seat) => ({
            row: seat.row,
            number: seat.number,
            ticketType: seat.ticketType ?? "adult",
        }))
        .sort((a, b) => a.row - b.row || a.number - b.number);
}

export function buildBookingItems(items) {
    return items
        .map((item) => ({
            screeningId: Number(item.screeningId),
            seats: normalizeSeats(item.seats),
        }))
        .sort((a, b) => a.screeningId - b.screeningId);
}

export function getCartSelectionKey(items) {
    return JSON.stringify(buildBookingItems(items));
}

export function loadPreparedCart() {
    try {
        const value = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY));

        if (
            !value ||
            !Array.isArray(value.bookings) ||
            value.bookings.length === 0 ||
            value.bookings.length > 20 ||
            !Array.isArray(value.items) ||
            value.items.some((item) => !Array.isArray(item?.seats)) ||
            value.bookings.some((booking) =>
                !isValidBookingId(booking?.bookingId) ||
                !Array.isArray(booking.tickets) ||
                booking.tickets.length === 0
            )
        ) {
            return null;
        }

        // A payment may outlive the original seat hold. Never discard an
        // attempted payment solely because the original deadline has elapsed.
        if (value.paymentStarted || value.payment || value.origin === "reservation") {
            return value;
        }

        const deadline = Date.parse(value.holdExpiresAt);

        if (!Number.isFinite(deadline) || deadline <= Date.now()) {
            return null;
        }

        return value;
    } catch {
        return null;
    }
}

export function savePreparedCart(value) {
    try {
        if (value) {
            window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value));
        } else {
            window.sessionStorage.removeItem(STORAGE_KEY);
        }

        return true;
    } catch {
        return false;
    }
}

export function removeBookedCartItems(bookings) {
    const bookedSelections = new Map(
        bookings.map((booking) => [
            String(booking.screeningId),
            JSON.stringify(normalizeSeats(booking.tickets ?? booking.seats)),
        ]),
    );
    const cart = loadCartItems();

    if (cart.storageUnavailable) {
        return false;
    }

    const remaining = cart.items.filter((item) =>
        bookedSelections.get(item.screeningId) !== JSON.stringify(normalizeSeats(item.seats)),
    );

    return saveCartItems(remaining);
}

export function paymentBookingReferences(bookings) {
    return bookings.map(({ bookingId, bookingAccessToken }) => ({
        bookingId,
        ...(bookingAccessToken && { bookingAccessToken }),
    }));
}

function bookingAmountsMatch(first, second) {
    if (first.length !== second.length) {
        return false;
    }

    const expected = new Map(first.map(({ bookingId, amountCents }) => [bookingId, amountCents]));

    return second.every(({ bookingId, amountCents }) => expected.get(bookingId) === amountCents);
}

export function validatePaymentResponse(payment, { prepared, sessionId, checkout = false } = {}) {
    if (
        !payment ||
        !isValidPaymentGroupId(payment.paymentGroupId) ||
        !isValidSessionId(payment.stripeSessionId) ||
        (sessionId && payment.stripeSessionId !== sessionId) ||
        !PAYMENT_STATUSES.has(payment.status) ||
        payment.currency !== "eur" ||
        !Number.isSafeInteger(payment.amountCents) ||
        payment.amountCents < 50 ||
        !Number.isFinite(Date.parse(payment.paymentExpiresAt)) ||
        !Array.isArray(payment.bookings) ||
        payment.bookings.length === 0 ||
        payment.bookings.length > 20 ||
        payment.bookings.some((booking) =>
            !isValidBookingId(booking?.bookingId) ||
            !Number.isSafeInteger(booking.amountCents) ||
            booking.amountCents < 50
        ) ||
        new Set(payment.bookings.map((booking) => booking.bookingId)).size !== payment.bookings.length ||
        payment.bookings.reduce((total, booking) => total + booking.amountCents, 0) !== payment.amountCents
    ) {
        throw new Error("The payment service returned invalid payment details.");
    }

    if (
        prepared && (
            prepared.amountCents !== payment.amountCents ||
            prepared.currency !== payment.currency ||
            !bookingAmountsMatch(prepared.bookings, payment.bookings) ||
            (prepared.payment && (
                prepared.payment.paymentGroupId !== payment.paymentGroupId ||
                prepared.payment.stripeSessionId !== payment.stripeSessionId ||
                prepared.payment.paymentExpiresAt !== payment.paymentExpiresAt
            ))
        )
    ) {
        throw new Error("The returned payment does not match your reserved bookings.");
    }

    if (checkout) {
        let url;

        try {
            url = new URL(payment.checkoutUrl);
        } catch {
            throw new Error("The payment service returned an invalid Stripe URL.");
        }

        if (
            payment.status !== "pending_payment" ||
            url.protocol !== "https:" ||
            url.hostname !== "checkout.stripe.com" ||
            url.username ||
            url.password ||
            url.port ||
            Date.parse(payment.paymentExpiresAt) <= Date.now()
        ) {
            throw new Error("The returned Stripe Checkout Session is not available.");
        }
    } else if (
        typeof payment.bookingConfirmed !== "boolean" ||
        (payment.bookingConfirmed && payment.status !== "paid")
    ) {
        throw new Error("The payment service returned an invalid confirmation status.");
    }

    return payment;
}

export function isPaymentConfirmed(payment) {
    return payment?.status === "paid" && payment.bookingConfirmed === true;
}

export function isPaymentUnsuccessful(payment) {
    return ["failed", "expired", "cancelled"].includes(payment?.status);
}

export function paymentMatchesPreparation(payment, prepared) {
    if (
        !prepared?.payment ||
        prepared.payment.paymentGroupId !== payment?.paymentGroupId ||
        prepared.payment.stripeSessionId !== payment.stripeSessionId
    ) {
        return false;
    }

    try {
        validatePaymentResponse(payment, { prepared });
        return true;
    } catch {
        return false;
    }
}

// Only the authoritative outcome of this exact payment can change its cart.
export function finalizePreparedPayment(payment) {
    const prepared = loadPreparedCart();

    if (!paymentMatchesPreparation(payment, prepared)) {
        return true;
    }

    if (isPaymentConfirmed(payment)) {
        if (prepared.origin !== "reservation" && !removeBookedCartItems(prepared.bookings)) {
            return false;
        }
    } else if (!isPaymentUnsuccessful(payment)) {
        return true;
    }

    return savePreparedCart(null);
}

export function getPaymentResultUrl(sessionId) {
    return `/checkout/success?session_id=${encodeURIComponent(sessionId)}`;
}
