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
    const WHEELCHAIR_CAPACITY = 10;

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
        capacity < 1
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

    const totalRows = Math.ceil(capacity / 10);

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

        // Wheelchair spaces W1-W10.
        if (seat.row === 0) {
            if (seat.number > WHEELCHAIR_CAPACITY) {
                fail(
                    400,
                    "INVALID_WHEELCHAIR_SPACE",
                    "The wheelchair space does not exist."
                );
            }
        } else {
            // Existing validation for regular seating.
            if (
                seat.number > 10 ||
                seat.row === 13
            ) {
                fail(
                    400,
                    "INVALID_SEATS",
                    "The selected seats are invalid."
                );
            }

            const rowIndex =
                seat.row > 13
                    ? seat.row - 1
                    : seat.row;

            if (rowIndex > totalRows) {
                fail(
                    400,
                    "INVALID_SEATS",
                    "The selected seats are invalid."
                );
            }

            const remainingSeats =
                capacity - (rowIndex - 1) * 10;

            if (
                seat.number >
                Math.min(10, remainingSeats)
            ) {
                fail(
                    400,
                    "INVALID_SEATS",
                    "The selected seats are invalid."
                );
            }

            // Seat #1 belongs to the cinema owner.
            if (
                seat.row === 1 &&
                seat.number === 1
            ) {
                fail(
                    409,
                    "SEAT_RESERVED",
                    "This seat is reserved by the cinema."
                );
            }
        }

        const key = `${seat.row}:${seat.number}`;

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
