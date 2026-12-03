import { createHash } from "node:crypto";
import { pool } from "../db/pool.js";
import { createSessionReadDao } from "../dao/auth/sessionReadDao.js";

import {
    BookingPersistenceError,
    createHeldBookingBatch,
    getScreeningSeatAvailability
} from "./bookingPersistenceService.js";

import { analyzeScreeningSeats } from "./bookingRulesClient.js";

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
    customer = null,
    create = createHeldBookingBatch
} = {}) {
    const isBatch = Object.hasOwn(input ?? {}, "items");

    const items = isBatch
        ? input.items
        : [{
            screeningId: input?.screeningId,
            seats: input?.seats
        }];

    const result = await create({
        items,
        email: customer?.email ?? input?.email,
        userId: customer?.id ?? null,
        mode: input?.mode ?? "checkout"
    });

    // Preserve compatibility with existing single-booking callers.
    if (!isBatch) {
        const booking = result.bookings[0];

        return {
            ...booking,
            selectionExpiresAt: booking.holdExpiresAt
        };
    }

    return result;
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
