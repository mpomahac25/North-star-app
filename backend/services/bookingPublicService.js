import {
    findScreeningForBooking,
    findScreeningForBookingForUpdate,
    listOccupiedSeatsForScreening
} from "../dao/booking/bookingReadDao.js";

import {
    withBookingTransaction,
    expireHeldBookingsForScreening
} from "../dao/booking/bookingWriteDao.js";

import {
    BookingPersistenceError,
    createHeldBooking
} from "./bookingPersistenceService.js";

import {
    validateBookingRequest,
    analyzeScreeningSeats
} from "./bookingRulesClient.js";

export async function createPublicBooking(input, {
    findScreening = findScreeningForBooking,
    validate = validateBookingRequest,
    create = createHeldBooking,
    customer = null
} = {}) {
    const screeningId = input?.screeningId;

    const email = customer?.email ?? input?.email;
    const userId = customer?.id ?? null;

    if (!Number.isSafeInteger(screeningId) || screeningId < 1 || screeningId > 2147483647) {
        throw new BookingPersistenceError(400, "INVALID_SCREENING_ID", "A valid screening ID is required.");
    }

    const screening = await findScreening(screeningId);

    if (!screening) {
        throw new BookingPersistenceError(404, "SCREENING_NOT_FOUND", "The screening was not found.");
    }

    await validate({
        screeningId,
        email,
        seats: input.seats,
        capacity: screening.capacity
    });

    const result = await create({
        screeningId,
        email,
        userId,
        seats: input.seats,
        mode: input.mode ?? "checkout"
    });

    return {
        ...result,
        selectionExpiresAt: result.holdExpiresAt
    };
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
            wheelchairCapacity: 10,
            totalCapacity: screening.capacity + 10,

            wheelchairSpaces: Array.from(
                { length: 10 },
                (_, index) => ({
                    id: `W${index + 1}`,
                    row: 0,
                    number: index + 1
                })
            ),

            occupiedSeats,

            reservedSeats: [
                { row: 1, number: 1 }
            ]
        };
    });
}

export async function getScreeningSeatAnalysis(
    screeningId,
    {
        ticketCount = 1,
        selectedSeats = [],
        getAvailability = getScreeningSeatAvailability,
        analyze = analyzeScreeningSeats
    } = {}
) {
    const availability = await getAvailability(screeningId);

    const analysis = await analyze({
        capacity: availability.capacity,
        occupiedSeats: availability.occupiedSeats,
        selectedSeats,
        ticketCount
    });

    return {
        ...availability,
        seatRows: analysis.seatRows,
        wheelchairSpaces: analysis.wheelchairSpaces,
        suggestedSeats: analysis.suggestedSeats,
        newIsolatedSeats: analysis.newIsolatedSeats,
        hasIsolatedSeatWarning: analysis.hasIsolatedSeatWarning
    };
}
