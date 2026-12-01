import { randomUUID, randomBytes, createHash } from "node:crypto";

import {
    findBookingById,
    findBookingByIdForUpdate,
    findScreeningForBookingForUpdate,
    listOccupiedSeatsForScreening,
    lockBookingCustomer,
    countCustomerCommittedTickets
} from "../dao/booking/bookingReadDao.js";

import {
    withBookingTransaction,
    expireHeldBookingsForScreening,
    insertHeldBooking,
    insertBookingSeats,
    startBookingCheckout
} from "../dao/booking/bookingWriteDao.js";

import {
    quoteBookingPrices
} from "./bookingRulesClient.js";

const HOLD_DURATION_MS = 15 * 60 * 1000;
const PAYMENT_DURATION_MS = 10 * 60 * 1000;

const RESERVATION_CUTOFF_MS = 2 * 60 * 60 * 1000;
const MAX_PAY_LATER_TICKETS = 6;

export class BookingPersistenceError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

function validateBookingInput({
    screeningId,
    email,
    seats,
    userId = null,
    mode = "checkout"
}) {
    if (!Number.isSafeInteger(screeningId) || screeningId < 1 || screeningId > 2147483647) {
        throw new BookingPersistenceError(400, "INVALID_SCREENING_ID", "A valid screening ID is required.");
    }

    if (typeof email !== "string" || !email.trim() || email.length > 255) {
        throw new BookingPersistenceError(400, "INVALID_EMAIL", "A valid customer email is required.");
    }

    if (!Array.isArray(seats) || seats.length === 0) {
        throw new BookingPersistenceError(400, "INVALID_SEATS", "At least one seat must be selected.");
    }

    if (!["checkout", "pay_later"].includes(mode)) {
        throw new BookingPersistenceError(400, "INVALID_BOOKING_MODE", "The requested booking mode is invalid.");
    }

    const selected = new Set();

    for (const seat of seats) {
        if (
            !Number.isSafeInteger(seat?.row) ||
            !Number.isSafeInteger(seat?.number) ||
            seat.row < 0 ||
            seat.number < 1
        ) {
            throw new BookingPersistenceError(
                400,
                "INVALID_SEATS",
                "Invalid seat coordinates."
            );
        }

        // Wheelchair spaces use row 0 and numbers 1-10.
        if (
            seat.row === 0 &&
            seat.number > 10
        ) {
            throw new BookingPersistenceError(
                400,
                "INVALID_WHEELCHAIR_SPACE",
                "The wheelchair space does not exist."
            );
        }

        const key = `${seat.row}:${seat.number}`;

        if (selected.has(key)) {
            throw new BookingPersistenceError(400, "DUPLICATE_SEAT", "The same seat cannot be selected twice.");
        }

        selected.add(key);
    }
}

export async function createHeldBooking(booking, {
    transaction = withBookingTransaction,
    findScreening = findScreeningForBookingForUpdate,
    expireHolds = expireHeldBookingsForScreening,
    listOccupiedSeats = listOccupiedSeatsForScreening,
    lockCustomer = lockBookingCustomer,
    countCustomerTickets = countCustomerCommittedTickets,
    quote = quoteBookingPrices,
    createOrder = insertHeldBooking,
    createSeats = insertBookingSeats,
    now = Date.now,
    createGuestToken = () => randomBytes(32).toString("base64url")
} = {}) {
    validateBookingInput(booking);
    const currentTime = new Date(now());

    return transaction(async client => {
        const screening = await findScreening(booking.screeningId, client);

        if (!screening) {
            throw new BookingPersistenceError(404, "SCREENING_NOT_FOUND", "The screening was not found.");
        }

        if (new Date(screening.startTime).getTime() <= currentTime.getTime()) {
            throw new BookingPersistenceError(409, "SCREENING_STARTED", "The screening is no longer available for booking.");
        }

        const bookingMode = booking.mode ?? "checkout";

        const reservationCutoff = new Date(
            new Date(screening.startTime).getTime() -
            RESERVATION_CUTOFF_MS
        );

        if (bookingMode === "pay_later") {
            if (booking.userId == null) {
                throw new BookingPersistenceError(
                    403,
                    "REGISTRATION_REQUIRED",
                    "An account is required to reserve seats and pay later."
                );
            }

            if (booking.seats.length > MAX_PAY_LATER_TICKETS) {
                throw new BookingPersistenceError(
                    409,
                    "IMMEDIATE_PAYMENT_REQUIRED",
                    "Reservations containing more than six tickets require immediate payment."
                );
            }

            if (currentTime >= reservationCutoff) {
                throw new BookingPersistenceError(
                    409,
                    "RESERVATION_DEADLINE_PASSED",
                    "Reservations must be paid at least two hours before the screening."
                );
            }
        }

        const totalCapacity = screening.capacity + 10;

        if (booking.seats.length > totalCapacity) {
            throw new BookingPersistenceError(400, "TOO_MANY_SEATS", "The selected seat count exceeds room capacity.");
        }

        for (const seat of booking.seats) {
            if (seat.row === 0) {
                continue;
            }

            const logicalRow =
                seat.row > 13
                    ? seat.row - 1
                    : seat.row;

            const ordinal =
                seat.number > 13
                    ? seat.number - 1
                    : seat.number;

            if (
                seat.row === 13 ||
                seat.number === 13 ||
                ordinal > screening.capacity ||
                Math.ceil(ordinal / 10) !== logicalRow
            ) {
                throw new BookingPersistenceError(
                    400,
                    "INVALID_SEATS",
                    "The selected seat does not exist in this room."
                );
            }

            if (seat.row === 1 && seat.number === 1) {
                throw new BookingPersistenceError(
                    409,
                    "SEAT_RESERVED",
                    "This seat is reserved by the cinema."
                );
            }
        }

        await expireHolds(booking.screeningId, currentTime, client);
        const occupiedSeats = await listOccupiedSeats(booking.screeningId, client);
        const occupied = new Set(occupiedSeats.map(seat => `${seat.row}:${seat.number}`));

        for (const seat of booking.seats) {
            if (occupied.has(`${seat.row}:${seat.number}`)) {
                throw new BookingPersistenceError(409, "SEAT_UNAVAILABLE", "One or more selected seats are unavailable.");
            }
        }

        if (!Number.isSafeInteger(screening.priceCents) || screening.priceCents <= 0) {
            throw new BookingPersistenceError(409, "INVALID_SCREENING_PRICE", "The screening does not have a valid ticket price.");
        }

        let previousTicketCount = 0;

        if (booking.userId != null) {
            const customerExists = await lockCustomer(
                booking.userId,
                client
            );

            if (!customerExists) {
                throw new BookingPersistenceError(
                    401,
                    "INVALID_CUSTOMER",
                    "The customer account is no longer available."
                );
            }

            previousTicketCount = await countCustomerTickets(
                booking.userId,
                currentTime,
                client
            );
        }

        const pricing = await quote({
            unitPriceCents: screening.priceCents,
            seats: booking.seats,
            isRegistered: booking.userId != null,
            previousPaidTicketCount: previousTicketCount
        });

        const amountCents = pricing.amountCents;

        if (
            !Number.isSafeInteger(amountCents) ||
            amountCents < 50
        ) {
            throw new BookingPersistenceError(
                409,
                "INVALID_BOOKING_AMOUNT",
                "The booking amount is not valid for Checkout."
            );
        }

        const holdExpiresAt = bookingMode === "checkout"
            ? new Date(currentTime.getTime() + HOLD_DURATION_MS)
            : null;

        const status = bookingMode === "pay_later"
            ? "reserved"
            : "held";

        const guestAccessToken = booking.userId == null
            ? createGuestToken()
            : null;

        const guestAccessTokenHash = guestAccessToken
            ? createHash("sha256")
                .update(guestAccessToken)
                .digest("hex")
            : null;

        const bookingId = await createOrder({
            screeningId: booking.screeningId,
            email: booking.email.trim(),
            userId: booking.userId ?? null,
            amountCents,
            currency: "eur",
            holdExpiresAt,
            status,
            bookingMode,
            guestAccessTokenHash
        }, client);

        await createSeats({
            bookingId,
            screeningId: booking.screeningId,
            tickets: pricing.tickets,
            status
        }, client);

        return {
            bookingId,
            ...(guestAccessToken && {
                bookingAccessToken: guestAccessToken
            }),
            screeningId: booking.screeningId,
            email: booking.email.trim(),
            seats: booking.seats,
            tickets: pricing.tickets,
            amountCents,
            currency: "eur",
            status,
            holdExpiresAt: holdExpiresAt?.toISOString() ?? null,
            ...(bookingMode === "pay_later" && {
                reservationExpiresAt: reservationCutoff.toISOString()
            })
        };
    });
}

export async function preparePersistedBookingCheckout(bookingId, {
    transaction = withBookingTransaction,
    findBooking = findBookingById,
    lockBooking = findBookingByIdForUpdate,
    lockScreening = findScreeningForBookingForUpdate,
    expireHolds = expireHeldBookingsForScreening,
    startCheckout = startBookingCheckout,
    now = Date.now,
    createId = randomUUID
} = {}) {
    if (!Number.isSafeInteger(bookingId) || bookingId < 1 || bookingId > 2147483647) {
        throw new BookingPersistenceError(400, "INVALID_BOOKING_ID", "A valid booking ID is required.");
    }

    const currentTime = new Date(now());
    const existing = await findBooking(bookingId);

    if (!existing) {
        throw new BookingPersistenceError(404, "BOOKING_NOT_FOUND", "The booking was not found.");
    }

    return transaction(async client => {
        const screening = await lockScreening(existing.screeningId, client);

        if (!screening) {
            throw new BookingPersistenceError(404, "SCREENING_NOT_FOUND", "The screening was not found.");
        }

        await expireHolds(existing.screeningId, currentTime, client);
        const booking = await lockBooking(bookingId, client);

        if (!booking) {
            throw new BookingPersistenceError(404, "BOOKING_NOT_FOUND", "The booking was not found.");
        }

        const reservationCutoff =
            new Date(screening.startTime).getTime() -
            RESERVATION_CUTOFF_MS;

        if (
            booking.bookingMode === "pay_later" &&
            booking.status === "reserved" &&
            currentTime.getTime() >= reservationCutoff
        ) {
            throw new BookingPersistenceError(
                409,
                "RESERVATION_DEADLINE_PASSED",
                "The reservation payment deadline has passed."
            );
        }

        if (booking.status === "pending_payment" && booking.checkoutAttemptId &&
            new Date(booking.paymentExpiresAt).getTime() > currentTime.getTime()) {
            return {
                bookingId,
                checkoutAttemptId: booking.checkoutAttemptId,
                email: booking.email,
                amountCents: booking.amountCents,
                currency: booking.currency,
                paymentExpiresAt: new Date(booking.paymentExpiresAt).toISOString()
            };
        }

        if (
            !["held", "reserved"].includes(booking.status) ||
            (
                booking.status === "held" &&
                new Date(booking.holdExpiresAt).getTime() <= currentTime.getTime()
            )
        ) {
            throw new BookingPersistenceError(
                409,
                "BOOKING_NOT_AVAILABLE",
                "The booking is no longer available for Checkout."
            );
        }

        const checkoutAttemptId = createId();
        const paymentExpiresAt = new Date(currentTime.getTime() + PAYMENT_DURATION_MS);
        const updated = await startCheckout({ bookingId, checkoutAttemptId, paymentExpiresAt }, client);

        if (!updated) {
            throw new BookingPersistenceError(409, "BOOKING_STATE_CHANGED", "The booking state changed during Checkout preparation.");
        }

        return {
            bookingId,
            checkoutAttemptId,
            email: booking.email,
            amountCents: booking.amountCents,
            currency: booking.currency,
            paymentExpiresAt: paymentExpiresAt.toISOString()
        };
    });
}
