import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { BookingRuleError, validateBookingCreation } from "./bookingRules.js";
import { calculateTicketPrices } from "./pricingRules.js";

const HOLD_DURATION_MS = 15 * 60 * 1000;
const PAYMENT_DURATION_MS = 10 * 60 * 1000;
const RESERVATION_CUTOFF_MS = 2 * 60 * 60 * 1000;
const MAX_PAY_LATER_TICKETS = 6;

function fail(status, code, message) {
    throw new BookingRuleError(status, code, message);
}

function timestamp(value) {
    const parsed = new Date(value).getTime();
    if (!Number.isFinite(parsed)) {
        fail(503, "INVALID_BOOKING_DATA", "The booking information is invalid.");
    }
    return parsed;
}

export function assertBookingAccess(booking, { customer = null, guestToken = null } = {}) {
    if (booking?.userId != null) {
        if (booking.userId !== customer?.id) {
            fail(403, "BOOKING_ACCESS_DENIED", "The customer cannot access this booking.");
        }
        return;
    }

    if (
        typeof guestToken !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(guestToken) ||
        typeof booking?.guestAccessTokenHash !== "string" ||
        !/^[0-9a-f]{64}$/.test(booking.guestAccessTokenHash)
    ) {
        fail(403, "BOOKING_ACCESS_DENIED", "A valid booking access token is required.");
    }

    const actual = createHash("sha256").update(guestToken).digest();
    const expected = Buffer.from(booking.guestAccessTokenHash, "hex");
    if (!timingSafeEqual(actual, expected)) {
        fail(403, "BOOKING_ACCESS_DENIED", "The customer cannot access this booking.");
    }
}

// Booking service owns the entire decision. Backend supplies a transactionally consistent snapshot and persists the resulting order/reservations.
export function planBookingCreation({
    booking = {}, screening = {}, occupiedSeats = [],
    previousPaidTicketCount = 0, customerExists = true,
    now = new Date().toISOString()
} = {}, {
    calculatePricing = calculateTicketPrices,
    createGuestToken = () => randomBytes(32).toString("base64url")
} = {}) {
    const currentTime = timestamp(now);
    const screeningStart = timestamp(screening.startTime);
    const { screeningId, email, seats, userId = null } = booking;
    const mode = booking.mode ?? "checkout";

    if (!["checkout", "pay_later"].includes(mode)) {
        fail(400, "INVALID_BOOKING_MODE", "The requested booking mode is invalid.");
    }
    try {
        validateBookingCreation({ screeningId, email, seats, capacity: screening.capacity });
    } catch (error) {
        if (error instanceof BookingRuleError && error.code === "DUPLICATE_SEATS") {
            fail(400, "DUPLICATE_SEAT", "The same seat cannot be selected twice.");
        }
        throw error;
    }
    if (screeningStart <= currentTime) {
        fail(409, "SCREENING_STARTED", "The screening is no longer available for booking.");
    }
    if (userId != null && !customerExists) {
        fail(401, "INVALID_CUSTOMER", "The customer account is no longer available.");
    }

    const reservationCutoff = screeningStart - RESERVATION_CUTOFF_MS;
    if (mode === "pay_later") {
        if (userId == null) {
            fail(403, "REGISTRATION_REQUIRED", "An account is required to reserve seats and pay later.");
        }

        const cartTicketCount = booking.cartTicketCount ?? seats.length;

        if (
            !Number.isSafeInteger(cartTicketCount) ||
            cartTicketCount < seats.length
        ) {
            fail(
                400,
                "INVALID_TICKET_COUNT",
                "The reservation ticket count is invalid."
            );
        }

        if (cartTicketCount > MAX_PAY_LATER_TICKETS) {
            fail(
                409,
                "IMMEDIATE_PAYMENT_REQUIRED",
                "Reservations containing more than six tickets require immediate payment."
            );
        }

        if (currentTime >= reservationCutoff) {
            fail(409, "RESERVATION_DEADLINE_PASSED", "Reservations must be paid at least two hours before the screening.");
        }
    }
    if (!Array.isArray(occupiedSeats)) {
        fail(503, "INVALID_OCCUPANCY_DATA", "The stored seating data is invalid.");
    }
    const occupied = new Set(occupiedSeats.map(seat => `${seat.row}:${seat.number}`));
    for (const seat of seats) {
        if (occupied.has(`${seat.row}:${seat.number}`)) {
            fail(409, "SEAT_UNAVAILABLE", "One or more selected seats are unavailable.");
        }
    }
    if (!Number.isSafeInteger(screening.priceCents) || screening.priceCents < 1) {
        fail(409, "INVALID_SCREENING_PRICE", "The screening does not have a valid ticket price.");
    }

    const pricing = calculatePricing({
        unitPriceCents: screening.priceCents,
        seats,
        isRegistered: userId != null,
        previousPaidTicketCount
    });
    if (pricing.amountCents < 50) {
        fail(409, "INVALID_BOOKING_AMOUNT", "The booking amount is not valid for Checkout.");
    }
    const guestAccessToken = userId == null ? createGuestToken() : null;
    return {
        valid: true,
        email: email.trim(),
        mode,
        status: mode === "pay_later" ? "reserved" : "held",
        holdExpiresAt: mode === "checkout" ? new Date(currentTime + HOLD_DURATION_MS).toISOString() : null,
        reservationExpiresAt: mode === "pay_later" ? new Date(reservationCutoff).toISOString() : null,
        guestAccessToken,
        tickets: pricing.tickets,
        amountCents: pricing.amountCents,
        currency: pricing.currency
    };
}

export function planBookingCheckout({ booking = {}, screeningStartTime, now = new Date().toISOString() } = {}, {
    createId = randomUUID
} = {}) {
    const currentTime = timestamp(now);
    const cutoff = timestamp(screeningStartTime) - RESERVATION_CUTOFF_MS;
    if (
        booking.bookingMode === "pay_later" &&
        booking.status === "reserved" && currentTime >= cutoff
    ) {
        fail(409, "RESERVATION_DEADLINE_PASSED", "The reservation payment deadline has passed.");
    }
    if (
        booking.status === "pending_payment" &&
        booking.checkoutAttemptId &&
        timestamp(booking.paymentExpiresAt) > currentTime
    ) {
        return {
            valid: true,
            action: "reuse",
            checkoutAttemptId: booking.checkoutAttemptId,
            paymentExpiresAt: new Date(booking.paymentExpiresAt).toISOString()
        };
    }
    if (
        !["held", "reserved"].includes(booking.status) ||
        (booking.status === "held" && timestamp(booking.holdExpiresAt) <= currentTime)
    ) {
        fail(409, "BOOKING_NOT_AVAILABLE", "The booking is no longer available for Checkout.");
    }
    return {
        valid: true,
        action: "start",
        checkoutAttemptId: createId(),
        paymentExpiresAt: new Date(currentTime + PAYMENT_DURATION_MS).toISOString()
    };
}

export function validateBookingCancellation({ booking = {}, customer = null, guestToken = null } = {}) {
    assertBookingAccess(booking, { customer, guestToken });
    if (booking.status === "paid") {
        fail(409, "PAID_BOOKING_CANNOT_BE_CANCELLED", "Paid bookings cannot be cancelled.");
    }
    if (!["held", "reserved"].includes(booking.status)) {
        fail(409, "BOOKING_CANNOT_BE_CANCELLED", "This booking can no longer be cancelled.");
    }
    return { valid: true };
}

export function planSeatChange({
    booking = {}, customer = null, selectedSeats, activeSeats = [], occupiedSeats = [],
    capacity, screeningStartTime, now = new Date().toISOString()
} = {}) {
    if (!Number.isSafeInteger(customer?.id) || customer.id < 1) {
        fail(401, "AUTHENTICATION_REQUIRED", "An authenticated account is required.");
    }
    if (!Array.isArray(selectedSeats) || selectedSeats.length === 0) {
        fail(400, "INVALID_SEATS", "A nonempty seat selection is required.");
    }
    if (booking.userId !== customer.id) {
        fail(403, "BOOKING_ACCESS_DENIED", "The customer cannot modify this booking.");
    }
    if (!["held", "reserved", "paid"].includes(booking.status)) {
        fail(409, "BOOKING_NOT_MODIFIABLE", "The booking can no longer be modified.");
    }
    const currentTime = timestamp(now);
    if (booking.status === "held" && timestamp(booking.holdExpiresAt) <= currentTime) {
        fail(409, "SELECTION_EXPIRED", "The seat selection has expired.");
    }
    if (booking.status === "reserved" && timestamp(screeningStartTime) <= currentTime + RESERVATION_CUTOFF_MS) {
        fail(409, "RESERVATION_DEADLINE_PASSED", "The reservation deadline has passed.");
    }
    // Paid bookings have no outstanding payment deadline, but completed screenings cannot be modified.
    if (booking.status === "paid" && timestamp(screeningStartTime) <= currentTime) {
        fail(409, "SCREENING_STARTED", "The screening is no longer available for seat changes.");
    }
    if (!Array.isArray(activeSeats) || selectedSeats.length !== activeSeats.length) {
        fail(400, "INVALID_SEAT_COUNT", "The number of selected seats cannot change.");
    }
    const existing = new Map(activeSeats.map(seat => [seat.id, seat]));
    const seen = new Set();
    for (const seat of selectedSeats) {
        if (
            !Number.isSafeInteger(seat?.reservationId) ||
            !existing.has(seat.reservationId) || seen.has(seat.reservationId)
        ) {
            fail(400, "INVALID_RESERVATION", "Every selected seat must reference an existing ticket.");
        }
        seen.add(seat.reservationId);
    }
    const positions = selectedSeats.map(seat => ({ row: seat.row, number: seat.number }));
    validateBookingCreation({
        screeningId: booking.screeningId,
        email: booking.email,
        seats: positions,
        capacity
    });
    if (!Array.isArray(occupiedSeats)) {
        fail(503, "INVALID_OCCUPANCY_DATA", "The stored seating data is invalid.");
    }
    const ownPositions = new Set(activeSeats.map(seat => `${seat.row}:${seat.number}`));
    const occupied = new Set(occupiedSeats.map(seat => `${seat.row}:${seat.number}`));
    for (const seat of positions) {
        const key = `${seat.row}:${seat.number}`;
        if (occupied.has(key) && !ownPositions.has(key)) {
            fail(409, "SEAT_UNAVAILABLE", "One or more selected seats are unavailable.");
        }
    }
    return {
        valid: true,
        changed: selectedSeats.some(seat => {
            const previous = existing.get(seat.reservationId);
            return previous.row !== seat.row || previous.number !== seat.number;
        }),
        tickets: selectedSeats.map(seat => {
            const previous = existing.get(seat.reservationId);
            return {
                row: seat.row,
                number: seat.number,
                ticketType: previous.ticketType,
                discountType: previous.discountType,
                priceCents: previous.priceCents
            };
        })
    };
}
