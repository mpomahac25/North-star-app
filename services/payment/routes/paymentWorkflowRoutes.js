import express from "express";
import {
    PaymentWorkflowError,
    StripeCheckoutError,
    planPaymentAttempt,
    executePaymentCheckout
} from "../services/paymentCheckoutWorkflow.js";

export function createPaymentWorkflowRouter({ plan = planPaymentAttempt, execute = executePaymentCheckout } = {}) {
    const router = express.Router();

    async function respond(res, run) {
        try {
            return res.json(await run());
        } catch (error) {
            if (error instanceof PaymentWorkflowError || error instanceof StripeCheckoutError) {
                return res.status(error.status).json({
                    error: { code: error.code, message: error.message }
                });
            }
            console.error("Payment workflow failed:", error);
            return res.status(500).json({
                error: { code: "PAYMENT_SERVICE_ERROR", message: "The payment request could not be processed." }
            });
        }
    }

    router.post("/internal/payments/checkout/plan", (req, res) =>
        respond(res, () => plan(req.body)));
    router.post("/internal/payments/checkout/execute", (req, res) =>
        respond(res, () => execute(req.body)));
    return router;
}
