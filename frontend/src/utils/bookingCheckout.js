import {
    getCartSelectionKey,
    isValidBookingId,
    isValidPaymentGroupId,
    isValidSessionId,
} from "./cartBookingStorage.js";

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

export function prepareExistingReservation(booking, user, availableBookings = [booking]) {
    validateTickets(booking);

    if (!user || !["held", "reserved", "pending_payment"].includes(booking.status)) {
        throw new Error("This reservation is no longer available for payment.");
    }

    let bookings = [booking];
    let payment = null;

    if (booking.status === "pending_payment") {
        const group = booking.paymentGroup;
        const ids = group?.bookingIds;

        if (
            !Array.isArray(ids) ||
            !ids.includes(booking.bookingId) ||
            !ids.every(isValidBookingId) ||
            !isValidPaymentGroupId(group.paymentGroupId) ||
            new Set(ids).size !== ids.length ||
            ids.length > 20 ||
            !["creating", "pending_payment"].includes(group.status) ||
            (group.status === "pending_payment" && !isValidSessionId(group.stripeSessionId)) ||
            (group.status === "creating" && group.stripeSessionId != null) ||
            !(Date.parse(group.paymentExpiresAt) > Date.now())
        ) {
            throw new Error("This payment must be recovered using its original checkout or payment reference.");
        }

        bookings = ids.map((id) => availableBookings.find((item) => item.bookingId === id));

        if (bookings.some((item) =>
            !item ||
            item.status !== "pending_payment" ||
            item.paymentGroup?.paymentGroupId !== group.paymentGroupId ||
            item.paymentGroup.status !== group.status ||
            item.paymentGroup.stripeSessionId !== group.stripeSessionId ||
            item.paymentGroup.paymentExpiresAt !== group.paymentExpiresAt
        )) {
            throw new Error("Not all bookings in this payment are available. No new payment was started.");
        }

        // The server already knows the session. Preserve its identity before
        // any further checkout request, so a concurrent confirmation can be
        // recovered through the normal payment-status flow.
        if (group.status === "pending_payment") {
            payment = {
                paymentGroupId: group.paymentGroupId,
                stripeSessionId: group.stripeSessionId,
                paymentExpiresAt: group.paymentExpiresAt,
            };
        }
    }

    for (const item of bookings) {
        validateTickets(item);

        if (item.tickets.some((ticket) => ticket.releasedAt != null)) {
            throw new Error("This reservation contains seats that are no longer held.");
        }
    }

    const items = bookings.map((item) => ({
        id: `booking-${item.bookingId}`,
        screeningId: String(item.screeningId),
        movieTitle: item.movieTitle,
        theatre: [item.theatreName, item.roomName].filter(Boolean).join(" \u00b7 "),
        showtime: new Date(item.screeningStartTime).toLocaleString("fi-FI"),
        seats: item.tickets,
        priceCents: item.amountCents,
    }));

    return {
        origin: "reservation",
        mode: "checkout",
        customerKey: `user:${user.id ?? user.email}`,
        email: user.email,
        selectionKey: getCartSelectionKey(items),
        items,
        bookings,
        amountCents: bookings.reduce((total, item) => total + item.amountCents, 0),
        currency: booking.currency,
        holdExpiresAt: booking.holdExpiresAt,
        paymentStarted: booking.status === "pending_payment",
        ...(payment && { payment }),
    };
}
