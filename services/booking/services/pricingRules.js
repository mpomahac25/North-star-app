import { BookingRuleError } from "./bookingRules.js";

function fail(code, message) {
    throw new BookingRuleError(400, code, message);
}

export function calculateTicketPrices({
    unitPriceCents,
    seats,
    isRegistered = false,
    previousPaidTicketCount = 0
} = {}) {
    if (
        !Number.isSafeInteger(unitPriceCents) ||
        unitPriceCents < 1
    ) {
        fail(
            "INVALID_TICKET_PRICE",
            "The ticket price is invalid."
        );
    }

    if (!Array.isArray(seats) || seats.length === 0) {
        fail(
            "INVALID_SEATS",
            "At least one ticket is required."
        );
    }

    if (typeof isRegistered !== "boolean") {
        fail(
            "INVALID_CUSTOMER",
            "The customer registration status is invalid."
        );
    }

    if (
        !Number.isSafeInteger(previousPaidTicketCount) ||
        previousPaidTicketCount < 0
    ) {
        fail(
            "INVALID_PURCHASE_HISTORY",
            "The previous ticket count is invalid."
        );
    }

    const tickets = seats.map((seat, index) => {
        if (
            !Number.isSafeInteger(seat?.row) ||
            !Number.isSafeInteger(seat?.number) ||
            seat.row < 0 ||
            seat.number < 1
        ) {
            fail(
                "INVALID_SEATS",
                "The seat coordinates are invalid."
            );
        }

        const ticketType = seat.ticketType ?? "adult";

        if (!["adult", "child"].includes(ticketType)) {
            fail(
                "INVALID_TICKET_TYPE",
                "The ticket type is invalid."
            );
        }

        const purchaseNumber =
            previousPaidTicketCount + index + 1;

        const loyaltyEligible =
            isRegistered &&
            purchaseNumber % 10 === 0;

        let discountType = null;

        if (ticketType === "child") {
            discountType = "child";
        } else if (loyaltyEligible) {
            discountType = "loyalty";
        }

        const priceCents = discountType
            ? Math.round(unitPriceCents / 2)
            : unitPriceCents;

        return {
            row: seat.row,
            number: seat.number,
            ticketType,
            discountType,
            priceCents
        };
    });

    const amountCents = tickets.reduce(
        (total, ticket) => total + ticket.priceCents,
        0
    );

    if (
        !Number.isSafeInteger(amountCents) ||
        amountCents < 1
    ) {
        fail(
            "INVALID_BOOKING_AMOUNT",
            "The calculated booking amount is invalid."
        );
    }

    return {
        valid: true,
        unitPriceCents,
        tickets,
        amountCents,
        currency: "eur"
    };
}