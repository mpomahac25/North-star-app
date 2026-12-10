import express from "express";
import { assertEmailConfigured, isValidEmail } from "../services/email/emailService.js";
import { sendVerificationEmail, sendEmailChangeConfirmation } from "../services/email/emailTemplates.js";

export function createInternalEmailRouter({
  assertConfigured = assertEmailConfigured,
  verify = sendVerificationEmail,
  change = sendEmailChangeConfirmation,
} = {}) {
  const router = express.Router();

  // Like /internal/maintenance, these routes are not forwarded by the public
  // frontend proxy. The backend must remain an internal service in deployment.
  function respondError(res, error) {
    return res.status(error.status || 503).json({
      error: error.publicMessage || "The email could not be sent.",
      code: error.publicCode || "EMAIL_DELIVERY_FAILED",
    });
  }

  router.get("/internal/email/configuration", (req, res) => {
    try {
      assertConfigured();
      try {
        const url = new URL(process.env.FRONTEND_URL);
        if (!["http:", "https:"].includes(url.protocol)) throw new Error();
      } catch {
        return res.status(503).json({ error: "FRONTEND_URL is not configured.", code: "EMAIL_NOT_CONFIGURED" });
      }
      return res.status(204).end();
    } catch (error) {
      return respondError(res, error);
    }
  });

  function sendEmail(send, purpose) {
    return async (req, res) => {
      const { to, username, verificationUrl } = req.body ?? {};
      try {
        const url = new URL(verificationUrl);
        if (!isValidEmail(to) || (username != null && (typeof username !== "string" || username.length > 255)) ||
            url.origin !== new URL(process.env.FRONTEND_URL).origin ||
            url.pathname !== "/verify-email" || !/^[a-f0-9]{64}$/i.test(url.searchParams.get("token") || "") ||
            (url.searchParams.get("purpose") ?? null) !== purpose) {
          return res.status(400).json({ error: "Invalid email request." });
        }
      } catch {
        return res.status(400).json({ error: "Invalid email request." });
      }
      try {
        await send({ to, username, verificationUrl });
        return res.status(204).end();
      } catch (error) {
        return respondError(res, error);
      }
    };
  }

  router.post("/internal/email/verification", sendEmail(verify, null));
  router.post("/internal/email/change", sendEmail(change, "email-change"));
  return router;
}
