import express from "express";
import request from "supertest";
import { jest } from "@jest/globals";
import { createInternalEmailRouter } from "../../routes/internalEmailRoutes.js";
import { createRawEmail } from "../../services/email/emailService.js";

test("the private email API accepts only the expected authentication purpose and URL", async () => {
    const previous = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = "http://frontend.test";
    const verify = jest.fn(async () => {});
    const app = express();
    app.use(express.json());
    app.use(createInternalEmailRouter({ assertConfigured: () => {}, verify }));
    const body = { to: "guest@example.test", username: "guest", verificationUrl: `http://frontend.test/verify-email?token=${"a".repeat(64)}` };
    try {
        await request(app).get("/internal/email/configuration").expect(204);
        await request(app).post("/internal/email/verification").send(body).expect(204);
        await request(app).post("/internal/email/verification").send({ ...body, verificationUrl: body.verificationUrl.replace("frontend.test", "other.test") }).expect(400);
        expect(verify).toHaveBeenCalledTimes(1);
        verify.mockRejectedValue(new Error("provider error"));
        await request(app).post("/internal/email/verification").send(body).expect(503);
    } finally {
        if (previous === undefined) delete process.env.FRONTEND_URL;
        else process.env.FRONTEND_URL = previous;
    }
});

test("MIME preserves authentication emails and attaches binary PDFs", () => {
    const message = { to: "guest@example.test", fromName: "Rio", fromEmail: "rio@example.test", subject: "Tickets", text: "Text", html: "<p>Text</p>" };
    const ordinary = Buffer.from(createRawEmail(message), "base64url").toString();
    expect(ordinary).toContain("multipart/alternative");
    expect(ordinary).not.toContain("multipart/mixed");
    const pdf = Buffer.from("%PDF-1.4\n");
    const attachment = Buffer.from(createRawEmail({ ...message, attachments: [{ filename: "tickets.pdf", content: pdf }] }), "base64url").toString();
    expect(attachment).toContain("multipart/mixed");
    expect(attachment).toContain('filename="tickets.pdf"');
    expect(attachment).toContain(pdf.toString("base64"));
    expect(() => createRawEmail({ ...message, to: "guest@example.test\r\nBcc: other@example.test" })).toThrow();
});
