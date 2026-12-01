import {
    createHash,
    timingSafeEqual
} from "node:crypto";

import {
    BookingPersistenceError
} from "./bookingPersistenceService.js";

export function assertBookingAccess(
    booking,
    {
        customer = null,
        guestToken = null
    } = {}
) {
    if (booking.userId != null) {
        if (booking.userId !== customer?.id) {
            throw new BookingPersistenceError(
                403,
                "BOOKING_ACCESS_DENIED",
                "The customer cannot access this booking."
            );
        }

        return;
    }

    if (
        typeof guestToken !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(guestToken) ||
        typeof booking.guestAccessTokenHash !== "string" ||
        !/^[0-9a-f]{64}$/.test(booking.guestAccessTokenHash)
    ) {
        throw new BookingPersistenceError(
            403,
            "BOOKING_ACCESS_DENIED",
            "A valid booking access token is required."
        );
    }

    const suppliedHash = createHash("sha256")
        .update(guestToken)
        .digest();

    const expectedHash = Buffer.from(
        booking.guestAccessTokenHash,
        "hex"
    );

    if (!timingSafeEqual(suppliedHash, expectedHash)) {
        throw new BookingPersistenceError(
            403,
            "BOOKING_ACCESS_DENIED",
            "The customer cannot access this booking."
        );
    }
}