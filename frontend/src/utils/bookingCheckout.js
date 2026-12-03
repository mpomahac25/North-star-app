import { getCartSelectionKey, isValidBookingId } from "./cartBookingStorage.js";

function validateTickets(booking) {
    if (
        !isValidBookingId(booking?.bookingId) ||
        !isValidBookingId(booking.screeningId) ||
        booking.currency !== "eur" ||
        !Number.isSafeInteger(booking.amountCents) ||
        booking.amountCents < 50 ||
        !Array.isArray(booking.tickets) ||
        booking.tickets.length === 0 ||
        booking.tickets.some((ticket) =>
            !Number.isSafeInteger(ticket?.row) ||
            ticket.row < 0 ||
            !Number.isSafeInteger(ticket.number) ||
            ticket.number < 1 ||
            !["adult", "child"].includes(ticket.ticketType) ||
            !Number.isSafeInteger(ticket.priceCents) ||
            ticket.priceCents < 1
        ) ||
        new Set(booking.tickets.map((ticket) => `${ticket.row}:${ticket.number}`)).size !== booking.tickets.length ||
        booking.tickets.reduce((total, ticket) => total + ticket.priceCents, 0) !== booking.amountCents
    ) {
        throw new Error("The booking service returned invalid booking details.");
    }
}

export function validateBookingResponse(result, items, mode, isGuest) {
    const expectedStatus = mode === "checkout" ? "held" : "reserved";

    if (
        result?.mode !== mode ||
        result.currency !== "eur" ||
        !Number.isSafeInteger(result.amountCents) ||
        result.amountCents < 50 ||
        !Array.isArray(result.bookings) ||
        result.bookings.length !== items.length ||
        result.bookings.length === 0
    ) {
        throw new Error("The booking service returned an invalid response.");
    }

    const bookingIds = new Set();
    let total = 0;

    for (const booking of result.bookings) {
        validateTickets(booking);

        if (
            bookingIds.has(booking.bookingId) ||
            booking.status !== expectedStatus ||
            (isGuest && !/^[A-Za-z0-9_-]{43}$/.test(booking.bookingAccessToken ?? ""))
        ) {
            throw new Error("The booking service returned invalid booking references.");
        }

        if (mode === "checkout" && (
            !Number.isFinite(Date.parse(result.holdExpiresAt)) ||
            Date.parse(result.holdExpiresAt) <= Date.now() ||
            booking.holdExpiresAt !== result.holdExpiresAt
        )) {
            throw new Error("The booking service returned an invalid seat hold.");
        }

        if (mode === "pay_later" && (
            !Number.isFinite(Date.parse(booking.reservationExpiresAt)) ||
            Date.parse(booking.reservationExpiresAt) <= Date.now()
        )) {
            throw new Error("The booking service returned an invalid reservation deadline.");
        }

        bookingIds.add(booking.bookingId);
        total += booking.amountCents;
    }

    const returnedItems = result.bookings.map((booking) => ({
        screeningId: booking.screeningId,
        seats: booking.tickets,
    }));

    if (
        total !== result.amountCents ||
        getCartSelectionKey(returnedItems) !== getCartSelectionKey(items)
    ) {
        throw new Error("The returned bookings do not match your cart selection.");
    }
}

export function prepareExistingReservation(booking, user) {
    validateTickets(booking);

    if (!user || !["held", "reserved", "pending_payment"].includes(booking.status)) {
        throw new Error("This reservation is no longer available for payment.");
    }

    if (booking.tickets.some((ticket) => ticket.releasedAt != null)) {
        throw new Error("This reservation contains seats that are no longer held.");
    }

    const item = {
        id: `booking-${booking.bookingId}`,
        screeningId: String(booking.screeningId),
        movieTitle: booking.movieTitle,
        theatre: [booking.theatreName, booking.roomName].filter(Boolean).join(" \u00b7 "),
        showtime: new Date(booking.screeningStartTime).toLocaleString("fi-FI"),
        seats: booking.tickets,
        priceCents: booking.amountCents,
    };

    return {
        origin: "reservation",
        mode: "checkout",
        customerKey: `user:${user.id ?? user.email}`,
        email: user.email,
        selectionKey: getCartSelectionKey([item]),
        items: [item],
        bookings: [booking],
        amountCents: booking.amountCents,
        currency: booking.currency,
        holdExpiresAt: booking.holdExpiresAt,
        paymentStarted: booking.status === "pending_payment",
    };
}
