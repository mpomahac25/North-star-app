import express from "express";
import {
    createCheckoutSessionForBookings,
    normalizeCheckoutRequest,
    PaymentPreparationError,
    getCheckoutSessionStatus,
    PaymentStatusError
} from "../services/paymentService.js";
import { resolveBookingCustomer, BookingPersistenceError } from "../services/bookingService.js";

export function createPaymentRouter({
    checkout = createCheckoutSessionForBookings,
    statusLookup = getCheckoutSessionStatus,
    resolveCustomer = resolveBookingCustomer
} = {}) {
    const router = express.Router();
    router.post("/api/payments/checkout-sessions", async (req, res) => {
        try {
            const bookings = normalizeCheckoutRequest(req.body, req.get("x-booking-token") ?? null);
            const customer = await resolveCustomer(req);
            const { reused, ...session } = await checkout(bookings, { customer });

            return res.status(reused ? 200 : 201).json(session);
        } catch (error) {
            if (
                error instanceof PaymentPreparationError ||
                error instanceof BookingPersistenceError
            ) {
                return res.status(error.status).json({ error: { code: error.code, message: error.message } });
            }

            console.error("Could not create Checkout Session:", error);

            return res.status(500).json({
                error: {
                    code: "CHECKOUT_CREATION_FAILED",
                    message: "Could not create the Checkout Session."
                }
            });
        }
    });
    router.get("/api/payments/checkout-sessions/:sessionId/status", async (req, res) => {
        try {
            return res.json(await statusLookup(req.params.sessionId));
        } catch (error) {
            if (error instanceof PaymentStatusError) {
                return res.status(error.status).json({ error: { code: error.code, message: error.message } });
            }

            console.error("Could not retrieve payment status:", error);

            return res.status(503).json({
                error: {
                    code: "PAYMENT_STATUS_UNAVAILABLE",
                    message: "Payment status is temporarily unavailable."
                }
            });
        }
    });

    return router;
}
