export function isValidTicketPrice(priceCents) {
    return Number.isSafeInteger(priceCents) && priceCents > 0;
}

export function estimateCartPrice(seats, unitPriceCents) {
    if (!isValidTicketPrice(unitPriceCents)) {
        throw new Error("The screening ticket price is unavailable.");
    }

    return seats.reduce((total, seat) => {
        const ticketPrice = seat.ticketType === "child"
            ? Math.round(unitPriceCents / 2)
            : unitPriceCents;

        return total + ticketPrice;
    }, 0);
}