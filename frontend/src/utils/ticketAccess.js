import { paymentBookingReferences, paymentMatchesPreparation } from "./cartBookingStorage";

const STORAGE_PREFIX = "rio_ticket_access:";
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function preserveGuestTicketAccess(payment, prepared) {
    if (!paymentMatchesPreparation(payment, prepared) || prepared.customerKey !== "guest") return true;
    const bookings = paymentBookingReferences(prepared.bookings);
    if (!bookings.every(booking => TOKEN_PATTERN.test(booking.bookingAccessToken || ""))) return false;
    try {
        window.sessionStorage.setItem(STORAGE_PREFIX + payment.paymentGroupId, JSON.stringify(bookings));
        return true;
    } catch {
        return false;
    }
}

export function loadGuestTicketAccess(payment, prepared) {
    if (paymentMatchesPreparation(payment, prepared) && prepared.customerKey === "guest") {
        return paymentBookingReferences(prepared.bookings);
    }
    try {
        const stored = JSON.parse(window.sessionStorage.getItem(STORAGE_PREFIX + payment.paymentGroupId));
        if (Array.isArray(stored) && stored.length === payment.bookings.length &&
            stored.every(ref => TOKEN_PATTERN.test(ref?.bookingAccessToken || "") &&
                payment.bookings.some(booking => booking.bookingId === ref.bookingId))) {
            return stored;
        }
    } catch {
        // Missing or inaccessible storage is handled by the protected API.
    }
    return undefined;
}
