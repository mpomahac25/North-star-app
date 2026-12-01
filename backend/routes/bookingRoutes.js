import express from "express";

import {
    createPublicBooking,
    getScreeningSeatAnalysis
} from "../services/bookingPublicService.js";

import {
    BookingPersistenceError
} from "../services/bookingPersistenceService.js";

import {
    BookingRulesClientError
} from "../services/bookingRulesClient.js";

import {
    resolveBookingCustomer
} from "../services/bookingCustomerService.js";

import {
    cancelBooking,
    getCustomerBookings,
    changeBookingSeats
} from "../services/bookingManagementService.js";

const MAX_TICKET_COUNT = 5010;

function parseScreeningId(rawId) {
    const screeningId = Number(rawId);

    if (
        !/^[1-9]\d*$/.test(rawId) ||
        !Number.isSafeInteger(screeningId) ||
        screeningId > 2147483647
    ) {
        return null;
    }

    return screeningId;
}

function parseTicketCount(rawCount) {
    if (rawCount === undefined) {
        return 1;
    }

    if (
        typeof rawCount !== "string" ||
        !/^[1-9]\d*$/.test(rawCount)
    ) {
        return null;
    }

    const count = Number(rawCount);

    if (
        !Number.isSafeInteger(count) ||
        count > MAX_TICKET_COUNT
    ) {
        return null;
    }

    return count;
}

export function createBookingRouter({
    createBooking = createPublicBooking,
    getSeats = getScreeningSeatAnalysis,
    resolveCustomer = resolveBookingCustomer,
    cancel = cancelBooking,
    getBookings = getCustomerBookings,
    changeSeats = changeBookingSeats
} = {}) {
    const router = express.Router();

    function handleError(res, error) {
        if (
            error instanceof BookingPersistenceError ||
            error instanceof BookingRulesClientError
        ) {
            return res.status(error.status).json({
                error: {
                    code: error.code,
                    message: error.message
                }
            });
        }

        console.error("Booking API request failed:", error);

        return res.status(500).json({
            error: {
                code: "BOOKING_REQUEST_FAILED",
                message: "The booking request could not be completed."
            }
        });
    }

    // Create a persistent booking.
    router.post("/api/bookings", async (req, res) => {
        try {
            const customer = await resolveCustomer(req);

            const result = await createBooking(req.body, {
                customer
            });

            return res.status(201).json(result);
        } catch (error) {
            return handleError(res, error);
        }
    });

    // Retrieve seat availability, layout and suggestions.
    router.get("/api/screenings/:screeningId/seats", async (req, res) => {
        const screeningId = parseScreeningId(
            req.params.screeningId
        );

        if (screeningId === null) {
            return res.status(400).json({
                error: {
                    code: "INVALID_SCREENING_ID",
                    message: "A valid screening ID is required."
                }
            });
        }

        const ticketCount = parseTicketCount(
            req.query.ticketCount
        );

        if (ticketCount === null) {
            return res.status(400).json({
                error: {
                    code: "INVALID_TICKET_COUNT",
                    message: "A valid ticket count is required."
                }
            });
        }

        try {
            const result = await getSeats(screeningId, {
                ticketCount
            });

            return res.json(result);
        } catch (error) {
            return handleError(res, error);
        }
    });

    // Analyze a proposed selection without creating a booking.
    router.post(
        "/api/screenings/:screeningId/seats/analyze",
        async (req, res) => {
            const screeningId = parseScreeningId(
                req.params.screeningId
            );

            if (screeningId === null) {
                return res.status(400).json({
                    error: {
                        code: "INVALID_SCREENING_ID",
                        message: "A valid screening ID is required."
                    }
                });
            }

            if (!Array.isArray(req.body?.selectedSeats)) {
                return res.status(400).json({
                    error: {
                        code: "INVALID_SEATS",
                        message: "selectedSeats must be an array."
                    }
                });
            }

            const ticketCount =
                req.body.ticketCount === undefined
                    ? 1
                    : req.body.ticketCount;

            try {
                const result = await getSeats(screeningId, {
                    selectedSeats: req.body.selectedSeats,
                    ticketCount
                });

                return res.json(result);
            } catch (error) {
                return handleError(res, error);
            }
        }
    );

    router.post("/api/bookings/:bookingId/cancel", async (req, res) => {
        const bookingId = parseScreeningId(req.params.bookingId);

        if (bookingId === null) {
            return res.status(400).json({
                error: {
                    code: "INVALID_BOOKING_ID",
                    message: "A valid booking ID is required."
                }
            });
        }

        try {
            const customer = await resolveCustomer(req);

            const result = await cancel(
                bookingId,
                {
                    customer,
                    guestToken: req.get("x-booking-token") ?? null
                }
            );

            return res.json(result);
        } catch (error) {
            return handleError(res, error);
        }
    });

    router.get("/api/bookings/mine", async (req, res) => {
        try {
            const customer = await resolveCustomer(req);

            const bookings = await getBookings(customer);

            return res.json({
                bookings
            });
        } catch (error) {
            return handleError(res, error);
        }
    });

    router.put("/api/bookings/:bookingId/seats", async (req, res) => {
        const bookingId = parseScreeningId(req.params.bookingId);

        if (bookingId === null) {
            return res.status(400).json({
                error: {
                    code: "INVALID_BOOKING_ID",
                    message: "A valid booking ID is required."
                }
            });
        }

        try {
            const customer = await resolveCustomer(req);

            const result = await changeSeats(
                bookingId,
                req.body?.seats,
                { customer }
            );

            return res.json(result);
        } catch (error) {
            return handleError(res, error);
        }
    });

    return router;
}