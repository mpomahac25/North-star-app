import express from "express";
import { expireInactiveBookings } from "../dao/booking/bookingWriteDao.js";
import { listDuePaymentAttempts, listPendingBookingPaymentSync } from "../dao/payment/paymentReadDao.js";
import { finalizeSyncedWebhookEvents } from "../dao/payment/paymentWriteDao.js";
import { applyPaymentReconciliation } from "../services/paymentPersistenceService.js";
import { synchronizePendingBookingPayment } from "../services/paymentService.js";

export function createInternalMaintenanceRouter({
    expire = expireInactiveBookings,
    listDue = listDuePaymentAttempts,
    listPending = listPendingBookingPaymentSync,
    apply = applyPaymentReconciliation,
    synchronize = synchronizePendingBookingPayment,
    finalizeEvents = finalizeSyncedWebhookEvents
} = {}) {
    const router = express.Router();
    // Private backend-to-service route. The public frontend proxy forwards only
    // /api paths, so /internal/maintenance is not reachable through it.

    function error(res, cause) {
        if (cause instanceof RangeError) {
            return res.status(400).json({ error: { code: "INVALID_MAINTENANCE_REQUEST", message: cause.message } });
        }
        console.error("Internal persistence request failed:", cause);
        return res.status(503).json({ error: { code: "PERSISTENCE_UNAVAILABLE", message: "The persistence operation could not be completed." } });
    }

    router.post("/internal/maintenance/bookings/expire", async (req, res) => {
        const limit = req.body?.limit ?? 50;
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
            return res.status(400).json({ error: { code: "INVALID_LIMIT", message: "Invalid expiration batch limit." } });
        }
        try {
            // Use authoritative database/backend clock, never caller-supplied time.
            return res.json(await expire({ limit, now: new Date() }));
        } catch (cause) { return error(res, cause); }
    });

    router.post("/internal/maintenance/payments/work", async (req, res) => {
        const limit = req.body?.limit ?? 25;
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
            return res.status(400).json({ error: { code: "INVALID_LIMIT", message: "Invalid reconciliation batch limit." } });
        }
        try {
            const [duePayments, pendingBookings] = await Promise.all([listDue(limit), listPending(limit)]);
            return res.json({ duePayments, pendingBookings });
        } catch (cause) { return error(res, cause); }
    });

    router.post("/internal/maintenance/payments/apply", async (req, res) => {
        try { return res.json({ applied: await apply(req.body) }); }
        catch (cause) { return error(res, cause); }
    });

    router.post("/internal/maintenance/payments/synchronize", async (req, res) => {
        try { return res.json({ synchronized: await synchronize(req.body) }); }
        catch (cause) { return error(res, cause); }
    });

    router.post("/internal/maintenance/payments/finalize", async (req, res) => {
        try { return res.json({ finalized: await finalizeEvents() }); }
        catch (cause) { return error(res, cause); }
    });

    return router;
}
