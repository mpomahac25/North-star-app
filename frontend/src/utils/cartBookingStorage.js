import {
    loadCartItems,
    saveCartItems,
} from "./cartStorage.js";

const STORAGE_KEY = "rio_prepared_cart";

function normalizeSeats(seats) {
    return seats
        .map((seat) => ({
            row: seat.row,
            number: seat.number,
            ticketType: seat.ticketType ?? "adult",
        }))
        .sort(
            (a, b) => a.row - b.row || a.number - b.number,
        );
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
        const value = JSON.parse(
            sessionStorage.getItem(STORAGE_KEY),
        );

        if (
            !value ||
            !Array.isArray(value.bookings) ||
            value.bookings.length === 0 ||
            !Number.isFinite(Date.parse(value.holdExpiresAt)) ||
            Date.parse(value.holdExpiresAt) <= Date.now()
        ) {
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
            sessionStorage.setItem(
                STORAGE_KEY,
                JSON.stringify(value),
            );
        } else {
            sessionStorage.removeItem(STORAGE_KEY);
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
            JSON.stringify(
                normalizeSeats(booking.tickets ?? booking.seats),
            ),
        ]),
    );

    const cart = loadCartItems();

    if (cart.storageUnavailable) return false;

    const remaining = cart.items.filter((item) =>
        bookedSelections.get(item.screeningId) !==
        JSON.stringify(normalizeSeats(item.seats)),
    );

    return saveCartItems(remaining);
}