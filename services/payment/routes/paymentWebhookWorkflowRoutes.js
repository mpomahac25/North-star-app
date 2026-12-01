import express from "express";
import { PaymentWorkflowError } from "../services/paymentCheckoutWorkflow.js";
import { planVerifiedPaymentEvent } from "../services/paymentWebhookWorkflow.js";

export function createPaymentWebhookWorkflowRouter({ plan = planVerifiedPaymentEvent } = {}) {
    const router = express.Router();
    router.post("/internal/payments/webhooks/plan", (req, res) => {
        try {
            return res.json(plan(req.body));
        } catch (error) {
            if (error instanceof PaymentWorkflowError) {
                return res.status(error.status).json({ error: { code: error.code, message: error.message } });
            }
            console.error("Payment webhook planning failed:", error);
            return res.status(500).json({ error: { code: "PAYMENT_PLAN_FAILED", message: "Could not process the payment event." } });
        }
    });
    return router;
}
