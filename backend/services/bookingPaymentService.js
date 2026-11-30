import {
    findBookingById,
    findBookingByIdForUpdate
} from "../dao/booking/bookingReadDao.js";

import {
    withBookingTransaction,
    updateBookingPaymentResult
} from "../dao/booking/bookingWriteDao.js";

import { validateBookingPaymentResult } from "./bookingRulesClient.js";

export async function synchronizeBookingPayment({ bookingId, checkoutAttemptId, status }, {
    findBooking = findBookingById,
    lockBooking = findBookingByIdForUpdate,
    transaction = withBookingTransaction,
    update = updateBookingPaymentResult,
    validate = validateBookingPaymentResult,
    request = fetch,
    bookingUrl = process.env.BOOKING_URL || "http://localhost:3002"
} = {}) {
    if (!Number.isSafeInteger(bookingId) || bookingId < 1 || bookingId > 2147483647 ||
        typeof checkoutAttemptId !== "string" || !["paid", "failed", "expired"].includes(status)) {
        throw new Error("Invalid booking synchronization details.");
    }

    const existing = await findBooking(bookingId);

    if (!existing) {
        throw new Error("The booking was not found.");
    }

    if (existing.checkoutAttemptId !== checkoutAttemptId) {
        throw new Error("The checkout attempt does not match the booking.");
    }

    await validate({ currentStatus: existing.status, status }, { request, bookingUrl });

    return transaction(async client => {
        const booking = await lockBooking(bookingId, client);

        if (!booking) {
            throw new Error("The booking was not found.");
        }

        if (booking.checkoutAttemptId !== checkoutAttemptId) {
            throw new Error("The checkout attempt does not match the booking.");
        }

        if (booking.status === status) {
            return { bookingId, status };
        }

        if (booking.status !== "pending_payment") {
            throw new Error("The booking cannot transition to the requested status.");
        }

        const updated = await update({
            bookingId,
            checkoutAttemptId,
            expectedStatus: "pending_payment",
            status
        }, client);

        if (!updated) {
            throw new Error("The booking state changed during payment synchronization.");
        }

        return { bookingId, status };
    });
}
