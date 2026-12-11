import { timingSafeEqual } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

// Group seats by row and type to keep the JSON compact for large bookings.
export function createTicketPayload(booking) {
    if (!/^[a-f0-9]{64}$/.test(booking.validationToken || "") || !booking.tickets.length) {
        throw new Error("The booking's tickets have not been issued.");
    }
    const rows = new Map();
    for (const ticket of booking.tickets) {
        if (!rows.has(ticket.row)) rows.set(ticket.row, { row: ticket.row, adult: [], child: [] });
        rows.get(ticket.row)[ticket.type === "child" ? "child" : "adult"].push(ticket.number);
    }
    return {
        version: 1,
        bookingId: booking.bookingId,
        screeningId: booking.screeningId,
        movie: booking.movie,
        theatre: booking.theatre,
        room: booking.room,
        screeningTime: new Date(booking.screeningTime).toISOString(),
        seats: [...rows.values()],
        validationToken: booking.validationToken
    };
}

export function tokensEqual(left, right) {
    if (typeof left !== "string" || typeof right !== "string" ||
        !/^[a-f0-9]{64}$/.test(left) || !/^[a-f0-9]{64}$/.test(right)) {
        return false;
    }
    return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}

export function isValidTicketPayload(payload, booking) {
    if (!payload || !booking || !tokensEqual(payload.validationToken, booking.validationToken)) {
        return false;
    }
    return isDeepStrictEqual(payload, createTicketPayload(booking));
}
