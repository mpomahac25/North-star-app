import express from "express";

import {
    createPublicBooking,
    getScreeningSeatAvailability
} from "../services/bookingPublicService.js";

import { BookingPersistenceError } from "../services/bookingPersistenceService.js";
import { BookingRulesClientError } from "../services/bookingRulesClient.js";

export function createBookingRouter({
    createBooking = createPublicBooking,
    getSeats = getScreeningSeatAvailability
} = {}) {
    const router = express.Router();

    function handleError(res, error) {
        if (error instanceof BookingPersistenceError || error instanceof BookingRulesClientError) {
            return res.status(error.status).json({
                error: { code: error.code, message: error.message }
            });
        }

        console.error("Booking API request failed:", error);

        return res.status(500).json({
            error: { code: "BOOKING_REQUEST_FAILED", message: "The booking request could not be completed." }
        });
    }

    router.post("/api/bookings", async (req, res) => {
        try {
            const result = await createBooking(req.body);
            return res.status(201).json(result);
        } catch (error) {
            return handleError(res, error);
        }
    });

    router.get("/api/screenings/:screeningId/seats", async (req, res) => {
        const rawId = req.params.screeningId;
        const screeningId = Number(rawId);

        if (!/^[1-9]\d*$/.test(rawId) || !Number.isSafeInteger(screeningId) || screeningId > 2147483647) {
            return res.status(400).json({
                error: { code: "INVALID_SCREENING_ID", message: "A valid screening ID is required." }
            });
        }

        try {
            const result = await getSeats(screeningId);
            return res.json(result);
        } catch (error) {
            return handleError(res, error);
        }
    });

    return router;
}
