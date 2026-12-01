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

export function validateBookingCheckout(details, options = {}) {
    return callBookingRule("/internal/bookings/checkout/validate", details, options);
}

export function validateBookingPaymentResult(details, options = {}) {
    return callBookingRule("/internal/bookings/payment-result/validate", details, options);
}

export async function analyzeScreeningSeats(details, options = {}) {
    const result = await callBookingRule(
        "/internal/bookings/seating/analyze",
        details,
        options
    );

    if (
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

export async function quoteBookingPrices(details, options = {}) {
    const result = await callBookingRule(
        "/internal/bookings/pricing/quote",
        details,
        options
    );

    if (
        result.currency !== "eur" ||
        !Array.isArray(result.tickets) ||
        result.tickets.length !== details.seats.length ||
        !Number.isSafeInteger(result.amountCents) ||
        result.amountCents < 1
    ) {
        throw new BookingRulesClientError(
            502,
            "INVALID_PRICING_RESPONSE",
            "The booking service returned invalid pricing."
        );
    }

    let total = 0;

    for (let index = 0; index < result.tickets.length; index++) {
        const ticket = result.tickets[index];
        const requested = details.seats[index];

        if (
            ticket.row !== requested.row ||
            ticket.number !== requested.number ||
            ticket.ticketType !== (requested.ticketType ?? "adult") ||
            !["adult", "child"].includes(ticket.ticketType) ||
            ![null, "child", "loyalty"].includes(ticket.discountType) ||
            (ticket.discountType === "child" && ticket.ticketType !== "child") ||
            (ticket.discountType === "loyalty" && ticket.ticketType !== "adult") ||
            !Number.isSafeInteger(ticket.priceCents) ||
            ticket.priceCents < 1
        ) {
            throw new BookingRulesClientError(
                502,
                "INVALID_PRICING_RESPONSE",
                "The booking service returned invalid ticket prices."
            );
        }

        total += ticket.priceCents;
    }

    if (total !== result.amountCents) {
        throw new BookingRulesClientError(
            502,
            "INVALID_PRICING_RESPONSE",
            "The booking total does not match the ticket prices."
        );
    }

    return result;
}