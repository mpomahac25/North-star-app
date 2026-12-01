import { createHash } from "node:crypto";
import { pool } from "../db/pool.js";
import { createSessionReadDao } from "../dao/auth/sessionReadDao.js";
import { findScreeningForBooking } from "../dao/booking/bookingReadDao.js";
import {
    BookingPersistenceError, createHeldBooking,
    getScreeningSeatAvailability
} from "./bookingPersistenceService.js";
import { validateBookingRequest, analyzeScreeningSeats } from "./bookingRulesClient.js";

// Public gateway routes depend on one booking-service interface.
// Persistence and transport remain separate implementation modules.
export {
    BookingPersistenceError, cancelBooking, getCustomerBookings,
    changeBookingSeats
} from "./bookingPersistenceService.js";
export { BookingRulesClientError } from "./bookingRulesClient.js";

export async function resolveBookingCustomer(req, {
    database = pool
} = {}) {
    const cookie = req.headers.cookie
        ?.split(";")
        .map(part => part.trim())
        .find(part => part.startsWith("rio_session="));

    if (!cookie) {
        return null;
    }

    let token;

    try {
        token = decodeURIComponent(
            cookie.slice("rio_session=".length)
        );
    } catch {
        token = null;
    }

    if (!token || token.length > 256) {
        throw new BookingPersistenceError(
            401,
            "UNAUTHENTICATED",
            "The customer session is invalid."
        );
    }

    const tokenHash = createHash("sha256")
        .update(token)
        .digest("hex");

    const user = await createSessionReadDao(database)
        .findUserByTokenHash(tokenHash);

    if (!user) {
        throw new BookingPersistenceError(
            401,
            "UNAUTHENTICATED",
            "The customer session is invalid or expired."
        );
    }

    return {
        id: user.id,
        email: user.email
    };
}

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
        wheelchairCapacity: analysis.wheelchairCapacity,
        totalCapacity: analysis.totalCapacity,
        reservedSeats: analysis.reservedSeats,
        seatRows: analysis.seatRows,
        wheelchairSpaces: analysis.wheelchairSpaces,
        suggestedSeats: analysis.suggestedSeats,
        newIsolatedSeats: analysis.newIsolatedSeats,
        hasIsolatedSeatWarning: analysis.hasIsolatedSeatWarning
    };
}
