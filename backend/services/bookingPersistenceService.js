import { createHash } from "node:crypto";
import {
    findBookingById, findBookingByIdForUpdate,
    findScreeningForBookingForUpdate, listOccupiedSeatsForScreening,
    lockBookingCustomer, countCustomerCommittedTickets,
    listCustomerBookings, listBookingSeats
} from "../dao/booking/bookingReadDao.js";
import {
    withBookingTransaction, expireHeldBookingsForScreening,
    insertHeldBooking, insertBookingSeats, startBookingCheckout,
    cancelUnpaidBooking, replaceBookingSeats, updateBookingPaymentResult
} from "../dao/booking/bookingWriteDao.js";
import {
    planBookingCreation, planBookingCheckout,
    validateBookingCancellation, planBookingSeatChange,
    validateBookingPaymentResult
} from "./bookingRulesClient.js";

export class BookingPersistenceError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

// Backend owns the DB transaction, locks and writes. The booking microservice makes all booking creation, pricing, seat and reservation decisions.
export async function createHeldBooking(booking, {
    transaction = withBookingTransaction,
    findScreening = findScreeningForBookingForUpdate,
    expireHolds = expireHeldBookingsForScreening,
    listOccupiedSeats = listOccupiedSeatsForScreening,
    lockCustomer = lockBookingCustomer,
    countCustomerTickets = countCustomerCommittedTickets,
    plan = planBookingCreation,
    createOrder = insertHeldBooking,
    createSeats = insertBookingSeats,
    now = Date.now
} = {}) {
    if (!Number.isSafeInteger(booking?.screeningId) || booking.screeningId < 1 || booking.screeningId > 2147483647) {
        throw new BookingPersistenceError(400, "INVALID_SCREENING_ID", "A valid screening ID is required.");
    }
    const currentTime = new Date(now());

    return transaction(async client => {
        const screening = await findScreening(booking.screeningId, client);
        if (!screening) {
            throw new BookingPersistenceError(404, "SCREENING_NOT_FOUND", "The screening was not found.");
        }
        await expireHolds(booking.screeningId, currentTime, client);
        const occupiedSeats = await listOccupiedSeats(booking.screeningId, client);

        let customerExists = true;
        let previousPaidTicketCount = 0;
        if (booking.userId != null) {
            customerExists = await lockCustomer(booking.userId, client);
            if (customerExists) {
                previousPaidTicketCount = await countCustomerTickets(booking.userId, currentTime, client);
            }
        }

        const decision = await plan({
            booking,
            screening,
            occupiedSeats,
            previousPaidTicketCount,
            customerExists,
            now: currentTime.toISOString()
        });
        const guestAccessTokenHash = decision.guestAccessToken
            ? createHash("sha256").update(decision.guestAccessToken).digest("hex")
            : null;
        const bookingId = await createOrder({
            screeningId: booking.screeningId,
            email: decision.email,
            userId: booking.userId ?? null,
            amountCents: decision.amountCents,
            currency: decision.currency,
            holdExpiresAt: decision.holdExpiresAt ? new Date(decision.holdExpiresAt) : null,
            status: decision.status,
            bookingMode: decision.mode,
            guestAccessTokenHash
        }, client);
        await createSeats({
            bookingId,
            screeningId: booking.screeningId,
            tickets: decision.tickets,
            status: decision.status
        }, client);
        return {
            bookingId,
            ...(decision.guestAccessToken && { bookingAccessToken: decision.guestAccessToken }),
            screeningId: booking.screeningId,
            email: decision.email,
            seats: booking.seats,
            tickets: decision.tickets,
            amountCents: decision.amountCents,
            currency: decision.currency,
            status: decision.status,
            holdExpiresAt: decision.holdExpiresAt,
            ...(decision.mode === "pay_later" && { reservationExpiresAt: decision.reservationExpiresAt })
        };
    });
}

export async function createHeldBookingBatch({
    items,
    email,
    userId = null,
    mode = "checkout"
} = {}, {
    transaction = withBookingTransaction,
    lockScreening = findScreeningForBookingForUpdate,
    createBooking = createHeldBooking,
    plan = planBookingCreation,
    now = Date.now
} = {}) {
    if (
        !Array.isArray(items) ||
        items.length === 0 ||
        items.length > 20
    ) {
        throw new BookingPersistenceError(
            400,
            "INVALID_BOOKING_BATCH",
            "A booking batch must contain between 1 and 20 screenings."
        );
    }

    const screeningIds = new Set();
    let cartTicketCount = 0;

    for (const item of items) {
        if (
            !Number.isSafeInteger(item?.screeningId) ||
            item.screeningId < 1 ||
            item.screeningId > 2147483647 ||
            !Array.isArray(item.seats) ||
            item.seats.length === 0
        ) {
            throw new BookingPersistenceError(
                400,
                "INVALID_BOOKING_BATCH",
                "One or more cart items are invalid."
            );
        }

        if (screeningIds.has(item.screeningId)) {
            throw new BookingPersistenceError(
                400,
                "DUPLICATE_SCREENING",
                "Each screening may appear only once in the cart."
            );
        }

        screeningIds.add(item.screeningId);
        cartTicketCount += item.seats.length;
    }

    return transaction(async client => {
        const screenings = new Map();

        // Acquire all screening locks in a consistent order.
        const orderedIds = [...screeningIds].sort((a, b) => a - b);

        for (const screeningId of orderedIds) {
            const screening = await lockScreening(screeningId, client);

            if (!screening) {
                throw new BookingPersistenceError(
                    404,
                    "SCREENING_NOT_FOUND",
                    `Screening ${screeningId} was not found.`
                );
            }

            screenings.set(screeningId, screening);
        }

        const currentTime = now();
        const bookings = [];

        for (const item of items) {
            const result = await createBooking({
                screeningId: item.screeningId,
                email,
                userId,
                seats: item.seats,
                mode,
                cartTicketCount
            }, {
                // Reuse the outer transaction rather than starting
                // a separate transaction for every booking.
                transaction: operation => operation(client),
                findScreening: async id => screenings.get(id),
                plan,
                now: () => currentTime
            });

            bookings.push(result);
        }

        return {
            mode,
            bookings,
            currency: "eur",
            amountCents: bookings.reduce(
                (total, booking) => total + booking.amountCents,
                0
            ),
            holdExpiresAt: mode === "checkout"
                ? bookings[0].holdExpiresAt
                : null
        };
    });
}

export async function preparePersistedBookingCheckout(requests, {
    customer = null, transaction = withBookingTransaction,
    findBooking = findBookingById, lockBooking = findBookingByIdForUpdate,
    lockScreening = findScreeningForBookingForUpdate, startCheckout = startBookingCheckout,
    plan = planBookingCheckout, now = Date.now, request = fetch,
    bookingUrl = process.env.BOOKING_URL || "http://localhost:3002"
} = {}) {
    if (!Array.isArray(requests) || !requests.length || requests.length > 20 ||
        requests.some(item => !Number.isSafeInteger(item?.bookingId) || item.bookingId < 1 || item.bookingId > 2147483647) ||
        new Set(requests.map(item => item.bookingId)).size !== requests.length) {
        throw new BookingPersistenceError(400, "INVALID_BOOKING_ID", "Provide one to twenty distinct valid booking IDs.");
    }
    const ordered = [...requests].sort((a, b) => a.bookingId - b.bookingId);
    return transaction(async client => {
        const existing = new Map();
        for (const item of ordered) {
            const booking = await findBooking(item.bookingId, client);
            if (!booking) throw new BookingPersistenceError(404, "BOOKING_NOT_FOUND", "A booking was not found.");
            existing.set(item.bookingId, booking);
        }
        const screenings = new Map();
        const ids = [...new Set([...existing.values()].map(booking => booking.screeningId))].sort((a, b) => a - b);
        for (const screeningId of ids) {
            const screening = await lockScreening(screeningId, client);
            if (!screening) throw new BookingPersistenceError(404, "SCREENING_NOT_FOUND", "A screening was not found.");
            screenings.set(screeningId, screening);
        }
        const bookings = [];
        for (const item of ordered) {
            const booking = await lockBooking(item.bookingId, client);
            if (!booking || booking.screeningId !== existing.get(item.bookingId).screeningId) {
                throw new BookingPersistenceError(409, "BOOKING_STATE_CHANGED", "A booking changed during Checkout preparation.");
            }
            bookings.push({ booking, guestToken: item.guestToken ?? null,
                screeningStartTime: screenings.get(booking.screeningId).startTime });
        }
        const decision = await plan({ bookings, customer, now: new Date(now()).toISOString() }, { request, bookingUrl });
        if (decision.action === "start") {
            for (const item of decision.bookings) {
                if (!await startCheckout({ bookingId: item.bookingId, checkoutAttemptId: item.checkoutAttemptId,
                    paymentExpiresAt: new Date(decision.paymentExpiresAt) }, client)) {
                    throw new BookingPersistenceError(409, "BOOKING_STATE_CHANGED", "A booking changed during Checkout preparation.");
                }
            }
        }
        return decision;
    });
}

// The booking microservice authorizes cancellation and decides whether it is allowed. The backend performs only locking and the atomic database update.
export async function cancelBooking(bookingId, {
    customer = null,
    guestToken = null
} = {}, {
    findBooking = findBookingById,
    lockBooking = findBookingByIdForUpdate,
    lockScreening = findScreeningForBookingForUpdate,
    lockCustomer = lockBookingCustomer,
    transaction = withBookingTransaction,
    validate = validateBookingCancellation,
    cancel = cancelUnpaidBooking
} = {}) {
    if (!Number.isSafeInteger(bookingId) || bookingId < 1 || bookingId > 2147483647) {
        throw new BookingPersistenceError(400, "INVALID_BOOKING_ID", "A valid booking ID is required.");
    }
    const existing = await findBooking(bookingId);
    if (!existing) {
        throw new BookingPersistenceError(404, "BOOKING_NOT_FOUND", "The booking was not found.");
    }
    return transaction(async client => {
        const screening = await lockScreening(existing.screeningId, client);
        if (!screening) {
            throw new BookingPersistenceError(404, "SCREENING_NOT_FOUND", "The screening was not found.");
        }
        if (existing.userId != null) {
            await lockCustomer(existing.userId, client);
        }
        const booking = await lockBooking(bookingId, client);
        if (!booking) {
            throw new BookingPersistenceError(404, "BOOKING_NOT_FOUND", "The booking was not found.");
        }
        await validate({ booking, customer, guestToken });
        const cancelled = await cancel(bookingId, client);
        if (!cancelled) {
            throw new BookingPersistenceError(409, "BOOKING_STATE_CHANGED", "The booking state changed during cancellation.");
        }
        return { bookingId, status: "cancelled" };
    });
}

// This is an authenticated database read. No booking rule is evaluated here.
export async function getCustomerBookings(customer, { list = listCustomerBookings } = {}) {
    if (!customer?.id) {
        throw new BookingPersistenceError(401, "AUTHENTICATION_REQUIRED", "An authenticated account is required.");
    }
    return list(customer.id);
}

export async function changeBookingSeats(bookingId, selectedSeats, { customer = null } = {}, {
    findBooking = findBookingById,
    lockBooking = findBookingByIdForUpdate,
    lockScreening = findScreeningForBookingForUpdate,
    expireHolds = expireHeldBookingsForScreening,
    listSeats = listBookingSeats,
    listOccupied = listOccupiedSeatsForScreening,
    plan = planBookingSeatChange,
    replaceSeats = replaceBookingSeats,
    transaction = withBookingTransaction,
    now = Date.now
} = {}) {
    if (!Number.isSafeInteger(bookingId) || bookingId < 1 || bookingId > 2147483647) {
        throw new BookingPersistenceError(400, "INVALID_BOOKING_ID", "A valid booking ID is required.");
    }
    if (!Number.isSafeInteger(customer?.id) || customer.id < 1) {
        throw new BookingPersistenceError(401, "AUTHENTICATION_REQUIRED", "An authenticated account is required.");
    }
    const existing = await findBooking(bookingId);
    if (!existing) {
        throw new BookingPersistenceError(404, "BOOKING_NOT_FOUND", "The booking was not found.");
    }
    // The gateway can reject an authenticated non-owner before acquiring DB locks.
    // The booking microservice also checks ownership against the locked booking.
    if (existing.userId !== customer.id) {
        throw new BookingPersistenceError(403, "BOOKING_ACCESS_DENIED", "The customer cannot modify this booking.");
    }

    return transaction(async client => {
        const currentTime = new Date(now());
        const screening = await lockScreening(existing.screeningId, client);
        if (!screening) {
            throw new BookingPersistenceError(404, "SCREENING_NOT_FOUND", "The screening was not found.");
        }
        await expireHolds(existing.screeningId, currentTime, client);
        const booking = await lockBooking(bookingId, client);
        if (!booking) {
            throw new BookingPersistenceError(404, "BOOKING_NOT_FOUND", "The booking was not found.");
        }
        const activeSeats = (await listSeats(bookingId, client)).filter(seat => seat.releasedAt === null);
        const occupiedSeats = await listOccupied(booking.screeningId, client);
        const decision = await plan({
            booking,
            customer,
            selectedSeats,
            activeSeats,
            occupiedSeats,
            capacity: screening.capacity,
            screeningStartTime: screening.startTime,
            now: currentTime.toISOString()
        });
        if (decision.changed) {
            await replaceSeats({
                bookingId,
                screeningId: booking.screeningId,
                tickets: decision.tickets,
                status: booking.status
            }, client);
        }
        const updatedSeats = (await listSeats(bookingId, client))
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

export async function synchronizeBookingPayment({ bookingId, checkoutAttemptId, status }, {
    lockBooking = findBookingByIdForUpdate, transaction = withBookingTransaction,
    update = updateBookingPaymentResult, validate = validateBookingPaymentResult,
    request = fetch, bookingUrl = process.env.BOOKING_URL || "http://localhost:3002"
} = {}) {
    if (!Number.isSafeInteger(bookingId) || bookingId < 1 || bookingId > 2147483647 ||
        typeof checkoutAttemptId !== "string" || !["paid", "failed", "expired"].includes(status)) {
        throw new Error("Invalid booking synchronization details.");
    }
    return transaction(async client => {
        const booking = await lockBooking(bookingId, client);
        if (!booking) throw new Error("The booking was not found.");
        if (booking.checkoutAttemptId !== checkoutAttemptId) throw new Error("The checkout attempt does not match the booking.");
        await validate({ currentStatus: booking.status, status }, { request, bookingUrl });
        if (booking.status === status) return { bookingId, status };
        if (!await update({ bookingId, checkoutAttemptId, expectedStatus: booking.status, status }, client)) {
            throw new Error("The booking state changed during payment synchronization.");
        }
        return { bookingId, status };
    });
}

export async function getScreeningSeatAvailability(screeningId, {
    transaction = withBookingTransaction,
    findScreening = findScreeningForBookingForUpdate,
    expireHolds = expireHeldBookingsForScreening,
    listOccupied = listOccupiedSeatsForScreening,
    now = Date.now
} = {}) {
    if (!Number.isSafeInteger(screeningId) || screeningId < 1 || screeningId > 2147483647) {
        throw new BookingPersistenceError(400, "INVALID_SCREENING_ID", "A valid screening ID is required.");
    }

    return transaction(async client => {
        const screening = await findScreening(screeningId, client);

        if (!screening) {
            throw new BookingPersistenceError(404, "SCREENING_NOT_FOUND", "The screening was not found.");
        }

        await expireHolds(screeningId, new Date(now()), client);

        const occupiedSeats = await listOccupied(screeningId, client);

        return {
            screeningId,
            capacity: screening.capacity,
            occupiedSeats
        };
    });
}
