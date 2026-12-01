import express from "express";
import {
    BookingRuleError,
    validateBookingCreation,
    validateCheckoutEligibility,
    validatePaymentTransition,
    analyzeSeatMap
} from "../services/bookingRules.js";

import {
    calculateTicketPrices
} from "../services/pricingRules.js";

export function createBookingRouter({
    validateCreation = validateBookingCreation,
    validateCheckout = validateCheckoutEligibility,
    validatePayment = validatePaymentTransition,
    analyzeSeating = analyzeSeatMap,
    calculatePricing = calculateTicketPrices
} = {}) {
    const router = express.Router();

    function handleError(res, error) {
        if (error instanceof BookingRuleError) {
            return res.status(error.status).json({
                error: { code: error.code, message: error.message }
            });
        }

        console.error("Booking validation failed:", error);

        return res.status(500).json({
            error: {
                code: "BOOKING_SERVICE_ERROR",
                message: "The booking request could not be validated."
            }
        });
    }

    router.post("/internal/bookings/validate", (req, res) => {
        try {
            return res.json(validateCreation(req.body));
        } catch (error) {
            return handleError(res, error);
        }
    });

    router.post("/internal/bookings/checkout/validate", (req, res) => {
        try {
            return res.json(validateCheckout(req.body));
        } catch (error) {
            return handleError(res, error);
        }
    });

    router.post("/internal/bookings/payment-result/validate", (req, res) => {
        try {
            return res.json(validatePayment(req.body));
        } catch (error) {
            return handleError(res, error);
        }
    });

    router.post("/internal/bookings/seating/analyze", (req, res) => {
        try {
            const result = analyzeSeating(req.body);

            return res.json(result);
        } catch (error) {
            return handleError(res, error);
        }
    });

    router.post("/internal/bookings/pricing/quote", (req, res) => {
        try {
            return res.json(calculatePricing(req.body));
        } catch (error) {
            return handleError(res, error);
        }
    });

    return router;
}
