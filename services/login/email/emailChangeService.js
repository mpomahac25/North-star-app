import { createHash, randomBytes } from "node:crypto";
import { createAuthPersistenceClient } from "../authPersistenceClient.js";
import {
  assertEmailConfigured,
  sendEmailChangeConfirmation,
} from "./emailService.js";

const EMAIL_CHANGE_TOKEN_BYTES = 32;
const EMAIL_CHANGE_TOKEN_EXPIRES_HOURS = 24;

function hashEmailChangeToken(token) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function buildEmailChangeUrl(token) {
  const url = new URL("/verify-email", process.env.FRONTEND_URL);
  url.searchParams.set("purpose", "email-change");
  url.searchParams.set("token", token);
  return url.href;
}

export function createEmailChangeService(
  persistence = createAuthPersistenceClient(),
  sendEmail = sendEmailChangeConfirmation,
  assertConfigured = assertEmailConfigured,
) {
  return {
    async requestEmailChange({ sessionToken, newEmail }) {
      await assertConfigured();
      const token = randomBytes(EMAIL_CHANGE_TOKEN_BYTES).toString("hex");
      const tokenHash = hashEmailChangeToken(token);
      const expiresAt = new Date(
        Date.now() + EMAIL_CHANGE_TOKEN_EXPIRES_HOURS * 60 * 60 * 1000,
      );
      const user = await persistence.requestEmailChange({
        sessionToken,
        newEmail,
        tokenHash,
        expiresAt,
      });

      try {
        await sendEmail({
          to: user.pendingEmail,
          username: user.displayName || user.username,
          verificationUrl: buildEmailChangeUrl(token),
        });
      } catch (error) {
        try {
          await persistence.cancelEmailChange({ userId: user.id, tokenHash });
        } catch {
          console.error("Could not clear an undelivered email change request.");
        }
        throw error;
      }

      return user;
    },

    async confirmEmailChange(token) {
      if (typeof token !== "string" || !/^[a-f0-9]{64}$/i.test(token)) {
        const error = new Error(
          "Email confirmation link is invalid or expired.",
        );
        error.status = 400;
        throw error;
      }
      return persistence.confirmEmailChange(hashEmailChangeToken(token));
    },
  };
}
