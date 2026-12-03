import express from "express";
import {
    BookingRuleError,
    validateBookingCreation,
    validateCheckoutEligibility,
    validatePaymentTransition,
    analyzeSeatMap
} from "../services/bookingRules.js";
import {
    planBookingCreation,
    planBookingCheckout,
    validateBookingCancellation,
    planSeatChange,
    assertBookingAccess
} from "../services/bookingLifecycleService.js";

export function createBookingRouter({
    validateCreation = validateBookingCreation,
    validateCheckout = validateCheckoutEligibility,
    validatePayment = validatePaymentTransition,
    analyzeSeating = analyzeSeatMap,
    planCreation = planBookingCreation,
    planCheckout = planBookingCheckout,
    validateCancellation = validateBookingCancellation,
    planSeatChanges = planSeatChange,
    validateAccess = ({ booking, customer = null, guestToken = null } = {}) => {
        assertBookingAccess(booking, { customer, guestToken });
        return { valid: true };
    }
} = {}) {
    const router = express.Router();

    function handleError(res, error) {
        if (error instanceof BookingRuleError) {
            return res.status(error.status).json({
                error: { code: error.code, message: error.message }
            });
        }
        console.error("Booking processing failed:", error);
        return res.status(500).json({
            error: {
                code: "BOOKING_SERVICE_ERROR",
                message: "The booking request could not be processed."
            }
        });
    }

    function post(path, handler) {
        router.post(path, (req, res) => {
            try {
                return res.json(handler(req.body));
            } catch (error) {
                return handleError(res, error);
            }
        });
    }

    // Internal endpoints used by backend coordination.
    post("/internal/bookings/validate", validateCreation);
    post("/internal/bookings/checkout/validate", validateCheckout);
    post("/internal/bookings/payment-result/validate", validatePayment);
    post("/internal/bookings/seating/analyze", analyzeSeating);

    // Complete booking decisions. Backend owns reads, locks and atomic writes.
    post("/internal/bookings/create/plan", planCreation);
    post("/internal/bookings/checkout/plan", planCheckout);
    post("/internal/bookings/cancellation/validate", validateCancellation);
    post("/internal/bookings/seats/change/plan", planSeatChanges);
    post("/internal/bookings/access/validate", validateAccess);

    return router;
}
