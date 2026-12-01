import { createAuthPersistenceClient } from "./authPersistenceClient.js";
import {
  SESSION_COOKIE_NAME,
  readAuthCookie,
  setSessionCookie,
} from "./authCookies.js";
import { createEmailVerificationService } from "./email/emailVerificationService.js";

const PASSWORD_MIN_LENGTH = 12;
const WEAK_PASSWORDS = new Set([
  "password123",
  "password1234",
  "password12345",
  "password123456",
  "qwerty123",
  "qwerty123456",
  "qwertyuiop12",
  "letmein123",
  "letmein12345",
  "welcome123",
  "welcome12345",
  "admin123",
  "admin123456",
  "iloveyou123",
  "iloveyou1234",
  "monkey123456",
  "dragon123456",
  "sunshine1234",
  "football1234",
  "baseball1234",
  "changeme12345",
  "abc123abc123",
]);

function meetsPasswordRequirements(password) {
  if (
    typeof password !== "string" ||
    password.length < PASSWORD_MIN_LENGTH ||
    password.length > 128 ||
    !password.trim()
  ) {
    return false;
  }

  const normalizedPassword = password.normalize("NFKC");
  const compactPassword = normalizedPassword
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  return (
    /\p{Lu}/u.test(normalizedPassword) &&
    /\p{Ll}/u.test(normalizedPassword) &&
    /\p{Nd}/u.test(normalizedPassword) &&
    /[\p{P}\p{S}]/u.test(normalizedPassword) &&
    !WEAK_PASSWORDS.has(compactPassword) &&
    !/(.)\1{7,}/u.test(normalizedPassword) &&
    !/(?:012345|123456|234567|345678|456789|987654|876543|765432|654321|543210|abcdef|fedcba|qwerty|asdfgh|zxcvbn)/.test(
      compactPassword,
    )
  );
}

function validCredentials(identifier, password) {
  return (
    typeof identifier === "string" &&
    identifier.trim().length > 0 &&
    identifier.length <= 255 &&
    typeof password === "string" &&
    password.length > 0 &&
    password.length <= 128
  );
}

function validRegistrationDetails({ username, email }) {
  return (
    typeof username === "string" &&
    username.trim().length > 0 &&
    username.trim().length <= 50 &&
    typeof email === "string" &&
    email.trim().length <= 255 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  );
}

export function createPasswordAuthHandlers(
  persistence = createAuthPersistenceClient(),
  emailVerification = createEmailVerificationService(persistence),
) {
  return {
    async register(req, res, next) {
      const { username, email, password } = req.body ?? {};
      if (!validRegistrationDetails({ username, email })) {
        return res.status(400).json({
          error: "A username and valid email are required.",
        });
      }
      if (!meetsPasswordRequirements(password)) {
        return res.status(400).json({
          code: "PASSWORD_REQUIREMENTS_NOT_MET",
          error:
            "Password must be 12 to 128 characters and include an uppercase letter, a lowercase letter, a number, and a symbol. Avoid common or predictable passwords.",
        });
      }

      try {
        emailVerification.assertConfigured();
        const user = await persistence.createPasswordUser({
          username: username.trim(),
          email: email.trim(),
          password,
        });
        await emailVerification.sendAccountVerificationEmail(user);
        return res.status(202).json({
          message: "Check your email for a link to verify your account.",
        });
      } catch (error) {
        if (error.status === 409) {
          return res.status(409).json({
            error: "An account with that username or email already exists.",
          });
        }
        return next(error);
      }
    },

    async login(req, res, next) {
      const { identifier, password } = req.body ?? {};
      if (!validCredentials(identifier, password)) {
        return res.status(400).json({
          error: "A username or email and password are required.",
        });
      }

      try {
        const user = await persistence.authenticatePasswordUser({
          identifier: identifier.trim(),
          password,
        });
        if (!user) {
          return res.status(401).json({
            error: "Invalid username/email or password.",
          });
        }
        if (!user.emailVerified) {
          return res.status(403).json({
            code: "EMAIL_VERIFICATION_REQUIRED",
            error: "Verify your email address before signing in.",
            email: user.email,
          });
        }
        const session = await persistence.createSession(
          user.id,
          readAuthCookie(req, SESSION_COOKIE_NAME),
        );
        setSessionCookie(res, session);
        return res.json({ user });
      } catch (error) {
        if (error.status === 401) {
          return res.status(401).json({
            error: "Invalid username/email or password.",
          });
        }
        return next(error);
      }
    },

    async verifyEmail(req, res, next) {
      const { token } = req.body ?? {};
      if (typeof token !== "string" || token.length > 128) {
        return res.status(400).json({
          error: "Verification link is invalid or expired.",
        });
      }

      try {
        await emailVerification.verifyEmailToken(token);
        return res.status(204).end();
      } catch (error) {
        if (error.status === 400) {
          return res.status(400).json({ error: error.message });
        }
        return next(error);
      }
    },

    async resendVerification(req, res, next) {
      const { email } = req.body ?? {};
      if (
        typeof email !== "string" ||
        email.trim().length > 255 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ) {
        return res.status(400).json({ error: "A valid email is required." });
      }

      try {
        await emailVerification.resendAccountVerificationEmail(email.trim());
        return res.status(202).json({
          message:
            "If the address belongs to an unverified account, a verification email will be sent.",
        });
      } catch (error) {
        return next(error);
      }
    },
  };
}
