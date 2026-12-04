import { createAuthPersistenceClient } from "./authPersistenceClient.js";
import {
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  readAuthCookie,
} from "./authCookies.js";
import { createEmailChangeService } from "./email/emailChangeService.js";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DISPLAY_NAME_MAX_LENGTH = 50;

function respondWithError(error, res, next) {
  if (error.status === 401) {
    clearSessionCookie(res);
    return res.status(401).json({ error: "Authentication required." });
  }
  if ([400, 409, 429].includes(error.status)) {
    return res.status(error.status).json({ error: error.message });
  }
  return next(error);
}

export function createProfileAuthHandlers(
  persistence = createAuthPersistenceClient(),
  emailChange = createEmailChangeService(persistence),
) {
  return {
    async updateProfile(req, res, next) {
      const sessionToken = readAuthCookie(req, SESSION_COOKIE_NAME);
      const { displayName } = req.body ?? {};
      if (!sessionToken) {
        return res.status(401).json({ error: "Authentication required." });
      }
      if (
        typeof displayName !== "string" ||
        !displayName.trim() ||
        displayName.trim().length > DISPLAY_NAME_MAX_LENGTH
      ) {
        return res.status(400).json({
          error: `Display name must be between 1 and ${DISPLAY_NAME_MAX_LENGTH} characters.`,
        });
      }

      try {
        const user = await persistence.updateDisplayName({
          sessionToken,
          displayName: displayName.trim(),
        });
        return res.json({ user });
      } catch (error) {
        return respondWithError(error, res, next);
      }
    },

    async requestEmailChange(req, res, next) {
      const sessionToken = readAuthCookie(req, SESSION_COOKIE_NAME);
      const { newEmail } = req.body ?? {};
      if (!sessionToken) {
        return res.status(401).json({ error: "Authentication required." });
      }
      if (
        typeof newEmail !== "string" ||
        newEmail.trim().length > 255 ||
        !EMAIL_PATTERN.test(newEmail.trim())
      ) {
        return res
          .status(400)
          .json({ error: "Enter a valid email address." });
      }

      try {
        const user = await emailChange.requestEmailChange({
          sessionToken,
          newEmail: newEmail.trim(),
        });
        return res.status(202).json({
          message: "A confirmation email was sent to the new address.",
          pendingEmail: user.pendingEmail,
        });
      } catch (error) {
        return respondWithError(error, res, next);
      }
    },

    async confirmEmailChange(req, res, next) {
      const { token } = req.body ?? {};
      if (typeof token !== "string" || token.length > 128) {
        return res
          .status(400)
          .json({ error: "Email confirmation link is invalid or expired." });
      }

      try {
        await emailChange.confirmEmailChange(token);
        return res.status(204).end();
      } catch (error) {
        return respondWithError(error, res, next);
      }
    },
  };
}
