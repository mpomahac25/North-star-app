import {
    findBookingById,
    findBookingByIdForUpdate,
    findScreeningForBookingForUpdate,
    lockBookingCustomer,
    listCustomerBookings
} from "../dao/booking/bookingReadDao.js";

import {
    withBookingTransaction,
    cancelUnpaidBooking
} from "../dao/booking/bookingWriteDao.js";

import {
    BookingPersistenceError
} from "./bookingPersistenceService.js";

import {
    assertBookingAccess
} from "./bookingAccessService.js";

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