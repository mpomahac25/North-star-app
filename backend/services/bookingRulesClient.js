export class BookingRulesClientError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

async function callBookingRule(path, payload, {
    request = fetch,
    bookingUrl = process.env.BOOKING_URL || "http://localhost:3002"
} = {}) {
    let response;

    try {
        response = await request(new URL(path, bookingUrl), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(5000)
        });
    } catch {
        throw new BookingRulesClientError(502, "BOOKING_SERVICE_UNAVAILABLE", "The booking service could not be reached.");
    }

    let result;

    try {
        result = await response.json();
    } catch {
        throw new BookingRulesClientError(502, "INVALID_BOOKING_RESPONSE", "The booking service returned an invalid response.");
    }

    if (!response.ok) {
        if (response.status >= 400 && response.status < 500 && typeof result?.error?.code === "string") {
            throw new BookingRulesClientError(response.status, result.error.code, result.error.message || "Booking validation failed.");
        }

        throw new BookingRulesClientError(502, "BOOKING_SERVICE_ERROR", "The booking service could not validate the request.");
    }

    if (result?.valid !== true) {
        throw new BookingRulesClientError(502, "INVALID_BOOKING_RESPONSE", "The booking service returned an invalid validation result.");
    }

    return result;
}

export function validateBookingRequest(details, options = {}) {
    return callBookingRule("/internal/bookings/validate", details, options);
}

export function validateBookingPaymentResult(details, options = {}) {
    return callBookingRule("/internal/bookings/payment-result/validate", details, options);
}

export function validateBookingAccess(details, options = {}) {
    return callBookingRule("/internal/bookings/access/validate", details, options);
}

export async function analyzeScreeningSeats(details, options = {}) {
    const result = await callBookingRule(
        "/internal/bookings/seating/analyze",
        details,
        options
    );

    if (
        !Number.isSafeInteger(result.wheelchairCapacity) ||
        result.wheelchairCapacity < 0 ||
        result.totalCapacity !== details.capacity + result.wheelchairCapacity ||
        !Array.isArray(result.reservedSeats) ||
        !Array.isArray(result.seatRows) ||
        !Array.isArray(result.wheelchairSpaces) ||
        !Array.isArray(result.suggestedSeats) ||
        !Array.isArray(result.newIsolatedSeats) ||
        typeof result.hasIsolatedSeatWarning !== "boolean"
    ) {
        throw new BookingRulesClientError(
            502,
            "INVALID_BOOKING_RESPONSE",
            "The booking service returned invalid seating analysis."
        );
    }

    return result;
}

function invalidPlan(message = "The booking service returned an invalid operation.") {
    throw new BookingRulesClientError(502, "INVALID_BOOKING_RESPONSE", message);
}

export async function planBookingCreation(details, options = {}) {
    const result = await callBookingRule("/internal/bookings/create/plan", details, options);
    const source = details.booking;
    if (
        !source || !["checkout", "pay_later"].includes(result.mode) ||
        result.mode !== (source.mode ?? "checkout") ||
        result.status !== (result.mode === "checkout" ? "held" : "reserved") ||
        typeof result.email !== "string" || result.email !== source.email.trim() ||
        result.currency !== "eur" ||
        !Number.isSafeInteger(result.amountCents) || result.amountCents < 50 ||
        !Array.isArray(result.tickets) || result.tickets.length !== source.seats.length ||
        (result.mode === "checkout" && (!Number.isFinite(Date.parse(result.holdExpiresAt)) || result.reservationExpiresAt !== null)) ||
        (result.mode === "pay_later" && (result.holdExpiresAt !== null || !Number.isFinite(Date.parse(result.reservationExpiresAt)))) ||
        (source.userId == null && (typeof result.guestAccessToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(result.guestAccessToken))) ||
        (source.userId != null && result.guestAccessToken !== null)
    ) invalidPlan();
    let total = 0;
    for (let index = 0; index < result.tickets.length; index++) {
        const ticket = result.tickets[index];
        const requested = source.seats[index];
        if (
            ticket.row !== requested.row || ticket.number !== requested.number ||
            ticket.ticketType !== (requested.ticketType ?? "adult") ||
            !["adult", "child"].includes(ticket.ticketType) ||
            ![null, "child", "loyalty"].includes(ticket.discountType) ||
            !Number.isSafeInteger(ticket.priceCents) || ticket.priceCents < 1
        ) invalidPlan();
        total += ticket.priceCents;
    }
    if (total !== result.amountCents) invalidPlan();
    return result;
}

export async function planBookingCheckout(details, options = {}) {
    const result = await callBookingRule("/internal/bookings/checkout/plan", details, options);
    const source = details.bookings.map(item => item.booking);
    const expiration = Date.parse(result.paymentExpiresAt);
    const expectedAction = source.every(booking => booking.status === "pending_payment") ? "reuse" : "start";
    if (result.action !== expectedAction || !Array.isArray(result.bookings) || result.bookings.length !== source.length ||
        result.email !== source[0].email || result.currency !== "eur" ||
        !Number.isFinite(expiration) || expiration <= Date.parse(details.now) ||
        (result.action === "start" && expiration > Date.parse(details.now) + 10 * 60 * 1000) ||
        new Set(result.bookings.map(item => item.checkoutAttemptId)).size !== source.length) invalidPlan();
    let total = 0;
    for (let index = 0; index < source.length; index++) {
        const item = result.bookings[index];
        const booking = source[index];
        if (item.bookingId !== booking.id || item.amountCents !== booking.amountCents || booking.currency !== result.currency ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.checkoutAttemptId ?? "") ||
            (result.action === "reuse" && (item.checkoutAttemptId !== booking.checkoutAttemptId || expiration !== new Date(booking.paymentExpiresAt).getTime())) ||
            (result.action === "start" && !["held", "reserved"].includes(booking.status))) invalidPlan();
        total += item.amountCents;
    }
    if (total !== result.amountCents || !Number.isSafeInteger(total) || total < 50) invalidPlan();
    return result;
}

export function validateBookingCancellation(details, options = {}) {
    return callBookingRule("/internal/bookings/cancellation/validate", details, options);
}

export async function planBookingSeatChange(details, options = {}) {
    const result = await callBookingRule("/internal/bookings/seats/change/plan", details, options);
    if (
        typeof result.changed !== "boolean" ||
        !Array.isArray(result.tickets) ||
        result.tickets.length !== details.selectedSeats.length
    ) invalidPlan();
    const previous = new Map(details.activeSeats.map(seat => [seat.id, seat]));
    for (let index = 0; index < result.tickets.length; index++) {
        const expected = details.selectedSeats[index];
        const old = previous.get(expected.reservationId);
        const ticket = result.tickets[index];
        if (
            !old || ticket.row !== expected.row || ticket.number !== expected.number ||
            ticket.priceCents !== old.priceCents ||
            ticket.ticketType !== old.ticketType ||
            ticket.discountType !== old.discountType
        ) invalidPlan();
    }
    return result;
}
