import { getSeatKey } from "./seatMapLayout.js";
import { getPaymentResultUrl, isValidSessionId } from "./cartBookingStorage.js";

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

export function getBookingDeadline(booking) {
    if (booking.status === "held") {
        return Date.parse(booking.holdExpiresAt);
    }

    if (booking.status === "reserved") {
        return Date.parse(booking.screeningStartTime) - TWO_HOURS_MS;
    }

    if (booking.status === "pending_payment") {
        return Date.parse(booking.paymentGroup?.paymentExpiresAt ?? booking.paymentExpiresAt);
    }

    return NaN;
}

// These are display/interaction rules only. The booking service decides
// whether a requested mutation or payment is actually permitted.
export function getBookingActions(booking, now, prepared = null, allBookings = []) {
    const future = Date.parse(booking.screeningStartTime) > now;
    const unpaid = ["held", "reserved"].includes(booking.status);
    const deadlineOpen = getBookingDeadline(booking) > now;
    const pending = booking.status === "pending_payment";
    const paid = booking.status === "paid";
    const hasTickets = booking.tickets.length > 0 && booking.tickets.every(
        (ticket) => ticket.releasedAt == null,
    );
    const active = pending || (future && hasTickets && (paid || (unpaid && deadlineOpen)));
    const inCheckout = prepared?.bookings.some((item) => item.bookingId === booking.bookingId);
    const checkoutUrl = `/checkout?bookingId=${booking.bookingId}`;
    const group = booking.paymentGroup;
    const groupPending = ["creating", "pending_payment"].includes(group?.status);
    const allGroupBookingsAvailable = Array.isArray(group?.bookingIds) &&
        group.bookingIds.includes(booking.bookingId) &&
        group.bookingIds.every((id) => allBookings.some((item) =>
            item.bookingId === id && item.status === "pending_payment" &&
            item.paymentGroup?.paymentGroupId === group.paymentGroupId
        ));
    let paymentUrl = null;
    let paymentLabel = "Pay now";

    if (pending) {
        if ((!groupPending || !deadlineOpen) && isValidSessionId(group?.stripeSessionId)) {
            paymentUrl = getPaymentResultUrl(group.stripeSessionId);
            paymentLabel = "Check payment";
        } else if (inCheckout || (groupPending && deadlineOpen && allGroupBookingsAvailable)) {
            paymentUrl = checkoutUrl;
            paymentLabel = "Resume checkout";
        }
    } else if (active && unpaid) {
        paymentUrl = checkoutUrl;
        paymentLabel = inCheckout ? "Resume checkout" : "Pay now";
    }

    return {
        active,
        paymentUrl,
        paymentLabel,
        canCancel: active && unpaid && !inCheckout,
        canChangeSeats: active && !pending && !inCheckout,
    };
}

export function getSeatOptions(availability, tickets) {
    const owned = new Set(tickets.map((ticket) => getSeatKey(ticket.row, ticket.number)));
    const occupied = new Set(availability.occupiedSeats.map((seat) => getSeatKey(seat.row, seat.number)));
    const owner = new Set(availability.reservedSeats.map((seat) => getSeatKey(seat.row, seat.number)));

    return [
        ...availability.seatRows.flatMap((row) => row.displaySeats),
        ...availability.wheelchairSpaces,
    ].filter((seat) => {
        const key = getSeatKey(seat.row, seat.number);
        return seat.status !== "owner" && !owner.has(key) && (
            owned.has(key) || (seat.status !== "occupied" && !occupied.has(key))
        );
    });
}

export function buildSeatChange(tickets, selections, availableSeats) {
    if (tickets.length !== selections.length || new Set(selections).size !== selections.length) {
        return null;
    }

    const options = new Map(availableSeats.map((seat) => [getSeatKey(seat.row, seat.number), seat]));

    if (selections.some((key) => !options.has(key))) {
        return null;
    }

    return tickets.map((ticket, index) => {
        const seat = options.get(selections[index]);
        return {
            reservationId: ticket.reservationId,
            row: seat.row,
            number: seat.number,
        };
    });
}
