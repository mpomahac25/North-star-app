import express from "express";
import { resolveBookingCustomer, BookingPersistenceError } from "../services/bookingService.js";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { createTicketService, normalizeTicketRequest, TicketError } from "../services/ticket/ticketService.js";

export function createTicketRouter({ service = createTicketService(), resolveCustomer = resolveBookingCustomer, admin = requireAdmin } = {}) {
    const router = express.Router();

    function handle(operation) {
        return async (req, res) => {
            res.set("Cache-Control", "no-store");
            try {
                const input = normalizeTicketRequest(req.body);
                const customer = await resolveCustomer(req);
                return await operation(input, customer, res);
            } catch (error) {
                if (error instanceof TicketError || error instanceof BookingPersistenceError) {
                    return res.status(error.status).json({ error: { code: error.code, message: error.message } });
                }
                console.error("Ticket operation failed:", error.message);
                return res.status(503).json({ error: { code: "TICKET_OPERATION_FAILED", message: "Tickets are temporarily unavailable." } });
            }
        };
    }

    router.post("/api/tickets/status", handle(async (input, customer, res) => res.json(await service.status(input, customer))));
    router.post("/api/tickets/download", handle(async (input, customer, res) => {
        const { groupId, pdf } = await service.download(input, customer);
        return res.type("application/pdf").attachment(`rio-tickets-${groupId}.pdf`).send(pdf);
    }));
    router.post("/api/tickets/resend", handle(async (input, customer, res) => res.status(202).json(await service.resend(input, customer))));
    router.post("/api/admin/tickets/validate", admin, async (req, res) => {
        res.set("Cache-Control", "no-store");
        try {
            return res.json({ valid: await service.validate(req.body) });
        } catch (error) {
            console.error("Ticket validation failed:", error.message);
            return res.status(503).json({ error: { code: "TICKET_VALIDATION_FAILED", message: "Ticket validation is temporarily unavailable." } });
        }
    });
    return router;
}
