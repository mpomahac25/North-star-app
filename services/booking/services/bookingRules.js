import {
    MAX_ROOM_CAPACITY,
    WHEELCHAIR_CAPACITY,
    getSeatKey,
    isValidSeatPosition,
    generateSeatRows,
    generateWheelchairSpaces,
    findNewIsolatedEmptySeats,
    suggestSeatBlock
} from "./seatingLayout.js";

export class BookingRuleError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

function fail(status, code, message) {
    throw new BookingRuleError(status, code, message);
}

export function validateBookingCreation({
    screeningId,
    email,
    seats,
    capacity
} = {}) {

    if (
        !Number.isSafeInteger(screeningId) ||
        screeningId < 1 ||
        screeningId > 2147483647
    ) {
        fail(
            400,
            "INVALID_SCREENING_ID",
            "A valid screening ID is required."
        );
    }

    if (
        typeof email !== "string" ||
        email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    ) {
        fail(
            400,
            "INVALID_EMAIL",
            "A valid email address is required."
        );
    }

    if (
        !Number.isSafeInteger(capacity) ||
        capacity < 1 ||
        capacity > MAX_ROOM_CAPACITY
    ) {
        fail(
            400,
            "INVALID_CAPACITY",
            "The screening capacity is invalid."
        );
    }

    const totalCapacity = capacity + WHEELCHAIR_CAPACITY;

    if (
        !Array.isArray(seats) ||
        seats.length === 0 ||
        seats.length > totalCapacity
    ) {
        fail(
            400,
            "INVALID_SEATS",
            "The selected seats are invalid."
        );
    }

    const selected = new Set();

    for (const seat of seats) {
        if (
            !Number.isSafeInteger(seat?.row) ||
            !Number.isSafeInteger(seat?.number) ||
            seat.row < 0 ||
            seat.number < 1
        ) {
            fail(
                400,
                "INVALID_SEATS",
                "The selected seats are invalid."
            );
        }

        // Preserve the existing wheelchair-specific error.
        if (
            seat.row === 0 &&
            seat.number > WHEELCHAIR_CAPACITY
        ) {
            fail(
                400,
                "INVALID_WHEELCHAIR_SPACE",
                "The wheelchair space does not exist."
            );
        }

        // Validate against the actual global numbering scheme.
        if (!isValidSeatPosition(seat, capacity)) {
            fail(
                400,
                "INVALID_SEATS",
                "The selected seat does not exist in this room."
            );
        }

        // Seat #1 belongs to the cinema owner.
        if (seat.row === 1 && seat.number === 1) {
            fail(
                409,
                "SEAT_RESERVED",
                "This seat is reserved by the cinema."
            );
        }

        const key = getSeatKey(seat.row, seat.number);

        if (selected.has(key)) {
            fail(
                400,
                "DUPLICATE_SEATS",
                "The same seat was selected more than once."
            );
        }

        selected.add(key);
    }

    return { valid: true };
}

export function validateCheckoutEligibility({ status, holdExpiresAt, paymentExpiresAt } = {}, now = Date.now()) {
    if (status === "held") {
        if (!Number.isFinite(Date.parse(holdExpiresAt)) || Date.parse(holdExpiresAt) <= now) {
            fail(409, "SELECTION_EXPIRED", "The seat selection hold has expired.");
        }
        return { valid: true };
    }

    if (status === "pending_payment") {
        if (!Number.isFinite(Date.parse(paymentExpiresAt)) || Date.parse(paymentExpiresAt) <= now) {
            fail(409, "PAYMENT_WINDOW_EXPIRED", "The payment window has expired.");
        }
        return { valid: true };
    }

    if (status === "reserved") {
        return { valid: true };
    }

    fail(409, "BOOKING_NOT_PAYABLE", "The booking cannot proceed to payment.");
}

export function validatePaymentTransition({ currentStatus, status } = {}) {
    if (!["paid", "failed", "expired"].includes(status)) {
        fail(400, "INVALID_PAYMENT_STATUS", "The payment status is invalid.");
    }

    if (currentStatus === status) return { valid: true };

    if (currentStatus !== "pending_payment") {
        fail(409, "INVALID_BOOKING_TRANSITION", "The booking cannot transition to this status.");
    }

    return { valid: true };
}

export function analyzeSeatMap({
    capacity,
    occupiedSeats = [],
    selectedSeats = [],
    ticketCount = 1
} = {}) {
    if (
        !Number.isSafeInteger(capacity) ||
        capacity < 1 ||
        capacity > MAX_ROOM_CAPACITY
    ) {
        fail(
            400,
            "INVALID_CAPACITY",
            "The room capacity is invalid."
        );
    }

    const totalCapacity = capacity + WHEELCHAIR_CAPACITY;

    if (
        !Number.isSafeInteger(ticketCount) ||
        ticketCount < 1 ||
        ticketCount > totalCapacity
    ) {
        fail(
            400,
            "INVALID_TICKET_COUNT",
            "The requested ticket count is invalid."
        );
    }

    if (
        !Array.isArray(occupiedSeats) ||
        !Array.isArray(selectedSeats) ||
        occupiedSeats.length > totalCapacity ||
        selectedSeats.length > totalCapacity
    ) {
        fail(
            400,
            "INVALID_SEATS",
            "The seating data is invalid."
        );
    }

    const occupied = new Set();

    for (const seat of occupiedSeats) {
        if (!isValidSeatPosition(seat, capacity)) {
            fail(
                503,
                "INVALID_OCCUPANCY_DATA",
                "The stored seating data is inconsistent with the room layout."
            );
        }

        occupied.add(getSeatKey(seat.row, seat.number));
    }

    const selected = new Set();

    for (const seat of selectedSeats) {
        if (!isValidSeatPosition(seat, capacity)) {
            fail(
                400,
                "INVALID_SEATS",
                "The selected seat does not exist in this room."
            );
        }

        if (seat.row === 1 && seat.number === 1) {
            fail(
                409,
                "SEAT_RESERVED",
                "Seat #1 is reserved by the cinema."
            );
        }

        const key = getSeatKey(seat.row, seat.number);

        if (selected.has(key)) {
            fail(
                400,
                "DUPLICATE_SEATS",
                "The same seat was selected more than once."
            );
        }

        if (occupied.has(key)) {
            fail(
                409,
                "SEAT_UNAVAILABLE",
                "One or more selected seats are no longer available."
            );
        }

        selected.add(key);
    }

    // Occupied, selected, and owner-reserved seats are unavailable.
    const unavailable = new Set([
        ...occupied,
        ...selected,
        getSeatKey(1, 1)
    ]);

    const seatRows = generateSeatRows(capacity).map(row => {
        const seats = row.displaySeats;

        const isAvailable = index => {
            if (index < 0 || index >= seats.length) {
                return false;
            }

            const seat = seats[index];

            return !unavailable.has(
                getSeatKey(seat.row, seat.number)
            );
        };

        // Would choosing this seat isolate one of its neighbors?
        const wouldCreateGap = index => {
            const isolatesLeft =
                isAvailable(index - 1) &&
                !isAvailable(index - 2);

            const isolatesRight =
                isAvailable(index + 1) &&
                !isAvailable(index + 2);

            return isolatesLeft || isolatesRight;
        };

        return {
            rowNumber: row.rowNumber,

            displaySeats: seats.map((seat, index) => {
                const key = getSeatKey(
                    seat.row,
                    seat.number
                );

                let status;

                if (seat.isOwner) {
                    status = "owner";
                } else if (occupied.has(key)) {
                    status = "occupied";
                } else if (selected.has(key)) {
                    status = "selected";
                } else if (wouldCreateGap(index)) {
                    status = "isolated-warning";
                } else {
                    status = "available";
                }

                return {
                    ...seat,
                    status
                };
            })
        };
    });

    const wheelchairSpaces = generateWheelchairSpaces().map(
        space => {
            const key = getSeatKey(
                space.row,
                space.number
            );

            return {
                ...space,
                status: occupied.has(key)
                    ? "occupied"
                    : selected.has(key)
                        ? "selected"
                        : "available"
            };
        }
    );

    const newIsolatedSeats = findNewIsolatedEmptySeats(
        capacity,
        occupiedSeats,
        selectedSeats
    );

    const suggestedSeats = suggestSeatBlock(
        capacity,
        occupiedSeats,
        ticketCount
    );

    return {
        valid: true,
        wheelchairCapacity: WHEELCHAIR_CAPACITY,
        totalCapacity,
        reservedSeats: [{ row: 1, number: 1 }],
        seatRows,
        wheelchairSpaces,
        suggestedSeats,
        newIsolatedSeats,
        hasIsolatedSeatWarning: newIsolatedSeats.length > 0
    };
}
