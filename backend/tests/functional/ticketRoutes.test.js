import express from "express";
import request from "supertest";
import { jest } from "@jest/globals";
import { createTicketRouter } from "../../routes/ticketRoutes.js";
import { TicketError } from "../../services/ticket/ticketService.js";

const paymentGroupId = "550e8400-e29b-41d4-a716-446655440000";
function setup() {
    const service = {
        status: jest.fn(async () => ({ status: "sent" })),
        download: jest.fn(async () => ({ groupId: paymentGroupId, pdf: Buffer.from("%PDF-1.4") })),
        resend: jest.fn(async () => ({ status: "pending" })),
        validate: jest.fn(async () => false)
    };
    const app = express();
    app.use(express.json());
    app.use(createTicketRouter({ service, resolveCustomer: async () => null,
        admin: (req, res, next) => req.get("x-test-admin") ? next() : res.sendStatus(401) }));
    return { app, service };
}

test("returns delivery status, PDF attachment and queued resend", async () => {
    const { app } = setup();
    const input = { paymentGroupId };
    await request(app).post("/api/tickets/status").send(input).expect(200, { status: "sent" });
    await request(app).post("/api/tickets/download").send(input).expect("Content-Type", /pdf/)
        .expect("Cache-Control", "no-store").expect("Content-Disposition", /attachment/).expect(200);
    await request(app).post("/api/tickets/resend").send(input).expect(202, { status: "pending" });
});

test("rejects malformed, unauthorized and unconfirmed requests", async () => {
    const { app, service } = setup();
    await request(app).post("/api/tickets/status").send({}).expect(400);
    expect(service.status).not.toHaveBeenCalled();
    service.download.mockRejectedValue(new TicketError(403, "TICKET_ACCESS_DENIED", "Forbidden"));
    await request(app).post("/api/tickets/download").send({ paymentGroupId }).expect(403);
    service.resend.mockRejectedValue(new TicketError(404, "TICKETS_NOT_FOUND", "Not found"));
    await request(app).post("/api/tickets/resend").send({ paymentGroupId }).expect(404);
    service.status.mockRejectedValue(new Error("database offline"));
    await request(app).post("/api/tickets/status").send({ paymentGroupId }).expect(503);
});

test("ticket validation is restricted to administrators", async () => {
    const { app, service } = setup();
    await request(app).post("/api/admin/tickets/validate").send({}).expect(401);
    expect(service.validate).not.toHaveBeenCalled();
    await request(app).post("/api/admin/tickets/validate").set("x-test-admin", "1").send({}).expect(200, { valid: false });
});
