import { createHash } from "node:crypto";

import { pool } from "../db/pool.js";
import { createSessionReadDao } from "../dao/auth/sessionReadDao.js";
import { BookingPersistenceError } from "./bookingPersistenceService.js";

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