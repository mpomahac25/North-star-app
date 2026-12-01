import {
    findBookingById,
    findBookingByIdForUpdate,
    findScreeningForBookingForUpdate,
    lockBookingCustomer,
    listCustomerBookings,
    listBookingSeats,
    listOccupiedSeatsForScreening
} from "../dao/booking/bookingReadDao.js";

import {
    withBookingTransaction,
    cancelUnpaidBooking,
    expireHeldBookingsForScreening,
    replaceBookingSeats
} from "../dao/booking/bookingWriteDao.js";

import {
    BookingPersistenceError
} from "./bookingPersistenceService.js";

import {
    assertBookingAccess
} from "./bookingAccessService.js";

import {
    validateBookingRequest
} from "./bookingRulesClient.js";

export async function cancelBooking(
    bookingId,
    {
        customer = null,
        guestToken = null
    } = {},
    {
        findBooking = findBookingById,
        lockBooking = findBookingByIdForUpdate,
        lockScreening = findScreeningForBookingForUpdate,
        lockCustomer = lockBookingCustomer,
        transaction = withBookingTransaction,
        cancel = cancelUnpaidBooking
    } = {}
) {
    if (
        !Number.isSafeInteger(bookingId) ||
        bookingId < 1 ||
        bookingId > 2147483647
    ) {
        throw new BookingPersistenceError(
            400,
            "INVALID_BOOKING_ID",
            "A valid booking ID is required."
        );
    }

    const existing = await findBooking(bookingId);

    if (!existing) {
        throw new BookingPersistenceError(
            404,
            "BOOKING_NOT_FOUND",
            "The booking was not found."
        );
    }

    assertBookingAccess(existing, {
        customer,
        guestToken
    });

    return transaction(async client => {
        const screening = await lockScreening(
            existing.screeningId,
            client
        );

        if (!screening) {
            throw new BookingPersistenceError(
                404,
                "SCREENING_NOT_FOUND",
                "The screening was not found."
            );
        }

        if (existing.userId != null) {
            await lockCustomer(existing.userId, client);
        }

        const booking = await lockBooking(
            bookingId,
            client
        );

        if (!booking) {
            throw new BookingPersistenceError(
                404,
                "BOOKING_NOT_FOUND",
                "The booking was not found."
            );
        }

        assertBookingAccess(booking, {
            customer,
            guestToken
        });

        if (booking.status === "paid") {
            throw new BookingPersistenceError(
                409,
                "PAID_BOOKING_CANNOT_BE_CANCELLED",
                "Paid bookings cannot be cancelled."
            );
        }

        if (!["held", "reserved"].includes(booking.status)) {
            throw new BookingPersistenceError(
                409,
                "BOOKING_CANNOT_BE_CANCELLED",
                "This booking can no longer be cancelled."
            );
        }

        const cancelled = await cancel(bookingId, client);

        if (!cancelled) {
            throw new BookingPersistenceError(
                409,
                "BOOKING_STATE_CHANGED",
                "The booking state changed during cancellation."
            );
        }

        return {
            bookingId,
            status: "cancelled"
        };
    });
}

export async function getCustomerBookings(
    customer,
    {
        list = listCustomerBookings
    } = {}
) {
    if (!customer?.id) {
        throw new BookingPersistenceError(
            401,
            "AUTHENTICATION_REQUIRED",
            "An authenticated account is required."
        );
    }

    return list(customer.id);
}

export async function changeBookingSeats(
    bookingId,
    selectedSeats,
    { customer = null } = {},
    {
        findBooking = findBookingById,
        lockBooking = findBookingByIdForUpdate,
        lockScreening = findScreeningForBookingForUpdate,
        expireHolds = expireHeldBookingsForScreening,
        listSeats = listBookingSeats,
        listOccupied = listOccupiedSeatsForScreening,
        validate = validateBookingRequest,
        replaceSeats = replaceBookingSeats,
        transaction = withBookingTransaction,
        now = Date.now
    } = {}
) {
    if (
        !Number.isSafeInteger(bookingId) ||
        bookingId < 1 ||
        bookingId > 2147483647
    ) {
        throw new BookingPersistenceError(
            400,
            "INVALID_BOOKING_ID",
            "A valid booking ID is required."
        );
    }

    if (!Number.isSafeInteger(customer?.id) || customer.id < 1) {
        throw new BookingPersistenceError(
            401,
            "AUTHENTICATION_REQUIRED",
            "An authenticated account is required."
        );
    }

    if (
        !Array.isArray(selectedSeats) ||
        selectedSeats.length === 0
    ) {
        throw new BookingPersistenceError(
            400,
            "INVALID_SEATS",
            "A nonempty seat selection is required."
        );
    }

    const existing = await findBooking(bookingId);

    if (!existing) {
        throw new BookingPersistenceError(
            404,
            "BOOKING_NOT_FOUND",
            "The booking was not found."
        );
    }

    if (existing.userId !== customer.id) {
        throw new BookingPersistenceError(
            403,
            "BOOKING_ACCESS_DENIED",
            "The customer cannot modify this booking."
        );
    }

    return transaction(async client => {
        const currentTime = new Date(now());

        const screening = await lockScreening(
            existing.screeningId,
            client
        );

        if (!screening) {
            throw new BookingPersistenceError(
                404,
                "SCREENING_NOT_FOUND",
                "The screening was not found."
            );
        }

        await expireHolds(
            existing.screeningId,
            currentTime,
            client
        );

        const booking = await lockBooking(
            bookingId,
            client
        );

        if (!booking) {
            throw new BookingPersistenceError(
                404,
                "BOOKING_NOT_FOUND",
                "The booking was not found."
            );
        }

        if (booking.userId !== customer.id) {
            throw new BookingPersistenceError(
                403,
                "BOOKING_ACCESS_DENIED",
                "The customer cannot modify this booking."
            );
        }

        if (!["held", "reserved"].includes(booking.status)) {
            throw new BookingPersistenceError(
                409,
                "BOOKING_NOT_MODIFIABLE",
                "The booking can no longer be modified."
            );
        }

        if (
            booking.status === "held" &&
            new Date(booking.holdExpiresAt).getTime() <= currentTime.getTime()
        ) {
            throw new BookingPersistenceError(
                409,
                "SELECTION_EXPIRED",
                "The seat selection has expired."
            );
        }

        if (
            booking.status === "reserved" &&
            new Date(screening.startTime).getTime() <=
            currentTime.getTime() + 2 * 60 * 60 * 1000
        ) {
            throw new BookingPersistenceError(
                409,
                "RESERVATION_DEADLINE_PASSED",
                "The reservation deadline has passed."
            );
        }

        const activeSeats = (
            await listSeats(bookingId, client)
        ).filter(seat => seat.releasedAt === null);

        if (selectedSeats.length !== activeSeats.length) {
            throw new BookingPersistenceError(
                400,
                "INVALID_SEAT_COUNT",
                "The number of selected seats cannot change."
            );
        }

        const existingById = new Map(
            activeSeats.map(seat => [seat.id, seat])
        );

        const seenReservations = new Set();

        for (const seat of selectedSeats) {
            if (
                !Number.isSafeInteger(seat?.reservationId) ||
                !existingById.has(seat.reservationId) ||
                seenReservations.has(seat.reservationId)
            ) {
                throw new BookingPersistenceError(
                    400,
                    "INVALID_RESERVATION",
                    "Every selected seat must reference an existing ticket."
                );
            }

            seenReservations.add(seat.reservationId);
        }

        const requestedPositions = selectedSeats.map(seat => ({
            row: seat.row,
            number: seat.number
        }));

        await validate({
            screeningId: booking.screeningId,
            email: booking.email,
            seats: requestedPositions,
            capacity: screening.capacity
        });

        const occupiedSeats = await listOccupied(
            booking.screeningId,
            client
        );

        const ownPositions = new Set(
            activeSeats.map(seat => `${seat.row}:${seat.number}`)
        );

        const occupiedPositions = new Set(
            occupiedSeats.map(seat => `${seat.row}:${seat.number}`)
        );

        for (const seat of requestedPositions) {
            const key = `${seat.row}:${seat.number}`;

            if (
                occupiedPositions.has(key) &&
                !ownPositions.has(key)
            ) {
                throw new BookingPersistenceError(
                    409,
                    "SEAT_UNAVAILABLE",
                    "One or more selected seats are unavailable."
                );
            }
        }

        const tickets = selectedSeats.map(seat => {
            const original = existingById.get(seat.reservationId);

            return {
                row: seat.row,
                number: seat.number,
                ticketType: original.ticketType,
                discountType: original.discountType,
                priceCents: original.priceCents
            };
        });

        const changed = selectedSeats.some(seat => {
            const original = existingById.get(seat.reservationId);

            return (
                original.row !== seat.row ||
                original.number !== seat.number
            );
        });

        if (changed) {
            await replaceSeats({
                bookingId,
                screeningId: booking.screeningId,
                tickets,
                status: booking.status
            }, client);
        }

        const updatedSeats = (
            await listSeats(bookingId, client)
        )
            .filter(seat => seat.releasedAt === null)
            .map(seat => ({
                reservationId: seat.id,
                row: seat.row,
                number: seat.number,
                ticketType: seat.ticketType,
                discountType: seat.discountType,
                priceCents: seat.priceCents
            }));

        return {
            bookingId,
            status: booking.status,
            amountCents: booking.amountCents,
            currency: booking.currency,
            seats: updatedSeats
        };
    });
}