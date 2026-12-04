import express from "express";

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

export function createInternalAuthRouter(authService) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  router.post("/password-users", async (req, res, next) => {
    const { username, email, password } = req.body ?? {};
    if (
      typeof username !== "string" ||
      username.trim().length < 1 ||
      username.trim().length > 50 ||
      typeof email !== "string" ||
      email.trim().length > 255 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    ) {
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
      const user = await authService.createPasswordUser({
        username: username.trim(),
        email: email.trim(),
        password,
      });
      return res.status(201).json({ user });
    } catch (error) {
      if (error.status === 409) {
        return res.status(409).json({ error: error.message });
      }
      return next(error);
    }
  });

  router.post("/password-authentication", async (req, res, next) => {
    const { identifier, password } = req.body ?? {};
    if (
      typeof identifier !== "string" ||
      !identifier.trim() ||
      identifier.length > 255 ||
      typeof password !== "string" ||
      !password ||
      password.length > 128
    ) {
      return res.status(400).json({
        error: "A username or email and password are required.",
      });
    }

    try {
      const user = await authService.authenticatePasswordUser({
        identifier: identifier.trim(),
        password,
      });
      if (!user) {
        return res
          .status(401)
          .json({ error: "Invalid username/email or password." });
      }
      return res.json({ user });
    } catch (error) {
      return next(error);
    }
  });

  router.post("/google-users", async (req, res, next) => {
    const { subject, email, displayName, avatarUrl } = req.body ?? {};
    if (
      typeof subject !== "string" ||
      !subject.trim() ||
      subject.length > 255 ||
      typeof email !== "string" ||
      email.length > 255 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      (displayName !== undefined &&
        displayName !== null &&
        (typeof displayName !== "string" || displayName.trim().length > 255)) ||
      (avatarUrl !== undefined &&
        avatarUrl !== null &&
        (typeof avatarUrl !== "string" || avatarUrl.trim().length > 2048))
    ) {
      return res
        .status(400)
        .json({ error: "A valid Google subject and email are required." });
    }

    try {
      const user = await authService.findOrCreateGoogleUser({
        subject: subject.trim(),
        email: email.trim(),
        displayName:
          typeof displayName === "string" ? displayName.trim() || null : null,
        avatarUrl:
          typeof avatarUrl === "string" ? avatarUrl.trim() || null : null,
      });
      return res.json({ user });
    } catch (error) {
      if (error.status === 409) {
        return res.status(409).json({ error: error.message });
      }
      return next(error);
    }
  });

  router.post("/email-verification-tokens", async (req, res, next) => {
    const { userId, tokenHash, expiresAt } = req.body ?? {};
    if (
      !Number.isSafeInteger(userId) ||
      userId < 1 ||
      typeof tokenHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(tokenHash) ||
      typeof expiresAt !== "string" ||
      !Number.isFinite(Date.parse(expiresAt)) ||
      Date.parse(expiresAt) <= Date.now()
    ) {
      return res.status(400).json({
        error: "A valid user, token hash, and future expiry are required.",
      });
    }

    try {
      const user = await authService.saveEmailVerificationToken({
        userId,
        tokenHash,
        expiresAt,
      });
      return res.status(201).json({ user });
    } catch (error) {
      if (error.status === 404) {
        return res.status(404).json({ error: error.message });
      }
      return next(error);
    }
  });

  router.post("/email-verification-resend", async (req, res, next) => {
    const { email, tokenHash, expiresAt } = req.body ?? {};
    if (
      typeof email !== "string" ||
      email.trim().length > 255 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      typeof tokenHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(tokenHash) ||
      typeof expiresAt !== "string" ||
      !Number.isFinite(Date.parse(expiresAt)) ||
      Date.parse(expiresAt) <= Date.now()
    ) {
      return res.status(400).json({
        error: "A valid email, token hash, and future expiry are required.",
      });
    }

    try {
      const user = await authService.issueEmailVerificationToken({
        email: email.trim(),
        tokenHash,
        expiresAt,
      });
      return res.json({ user });
    } catch (error) {
      return next(error);
    }
  });

  router.post("/email-verification", async (req, res, next) => {
    const { tokenHash } = req.body ?? {};
    if (typeof tokenHash !== "string" || !/^[a-f0-9]{64}$/.test(tokenHash)) {
      return res
        .status(400)
        .json({ error: "A valid verification token is required." });
    }

    try {
      await authService.verifyEmailToken(tokenHash);
      return res.status(204).end();
    } catch (error) {
      if (error.status === 400) {
        return res.status(400).json({ error: error.message });
      }
      return next(error);
    }
  });

  router.patch("/profile", async (req, res, next) => {
    const sessionToken = req.get("x-session-token");
    const { displayName } = req.body ?? {};
    if (
      !sessionToken ||
      sessionToken.length > 256 ||
      typeof displayName !== "string" ||
      !displayName.trim() ||
      displayName.trim().length > 50
    ) {
      return res.status(400).json({
        error: "A valid session and display name are required.",
      });
    }

    try {
      const user = await authService.updateDisplayName({
        sessionToken,
        displayName: displayName.trim(),
      });
      return res.json({ user });
    } catch (error) {
      if (error.status === 401) {
        return res.status(401).json({ error: error.message });
      }
      return next(error);
    }
  });

  router.post("/email-change-requests", async (req, res, next) => {
    const sessionToken = req.get("x-session-token");
    const { newEmail, tokenHash, expiresAt } = req.body ?? {};
    if (
      !sessionToken ||
      sessionToken.length > 256 ||
      typeof newEmail !== "string" ||
      newEmail.trim().length > 255 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail.trim()) ||
      typeof tokenHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(tokenHash) ||
      typeof expiresAt !== "string" ||
      !Number.isFinite(Date.parse(expiresAt)) ||
      Date.parse(expiresAt) <= Date.now()
    ) {
      return res.status(400).json({
        error:
          "A valid new email, session, and future token expiry are required.",
      });
    }

    try {
      const user = await authService.requestEmailChange({
        sessionToken,
        newEmail: newEmail.trim(),
        tokenHash,
        expiresAt,
      });
      return res.status(202).json({ user });
    } catch (error) {
      if ([401, 409, 429].includes(error.status)) {
        return res.status(error.status).json({ error: error.message });
      }
      return next(error);
    }
  });

  router.post("/email-change-requests/cancel", async (req, res, next) => {
    const { userId, tokenHash } = req.body ?? {};
    if (
      !Number.isSafeInteger(userId) ||
      userId < 1 ||
      typeof tokenHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(tokenHash)
    ) {
      return res
        .status(400)
        .json({ error: "A valid user and request token are required." });
    }

    try {
      await authService.cancelEmailChange({ userId, tokenHash });
      return res.status(204).end();
    } catch (error) {
      return next(error);
    }
  });

  router.post("/email-change-confirmation", async (req, res, next) => {
    const { tokenHash } = req.body ?? {};
    if (typeof tokenHash !== "string" || !/^[a-f0-9]{64}$/.test(tokenHash)) {
      return res
        .status(400)
        .json({ error: "A valid email confirmation token is required." });
    }

    try {
      await authService.confirmEmailChange(tokenHash);
      return res.status(204).end();
    } catch (error) {
      if ([400, 409].includes(error.status)) {
        return res.status(error.status).json({ error: error.message });
      }
      return next(error);
    }
  });

  router.post("/sessions", async (req, res, next) => {
    const { userId, previousToken } = req.body ?? {};
    if (
      !Number.isSafeInteger(userId) ||
      userId < 1 ||
      (previousToken !== undefined &&
        (typeof previousToken !== "string" || previousToken.length > 256))
    ) {
      return res.status(400).json({ error: "A valid user ID is required." });
    }

    try {
      const session = await authService.createSession({
        userId,
        previousToken,
      });
      return res.json({
        sessionToken: session.token,
        expiresInSeconds: session.expiresInSeconds,
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get("/sessions/current", async (req, res, next) => {
    const token = req.get("x-session-token");
    if (!token || token.length > 256) {
      return res.status(401).json({ error: "Authentication required." });
    }
    try {
      const user = await authService.findSession(token);
      if (!user) {
        await authService.revokeSession(token);
        return res.status(401).json({ error: "Authentication required." });
      }
      return res.json({ user });
    } catch (error) {
      return next(error);
    }
  });

  router.delete("/sessions/current", async (req, res, next) => {
    const token = req.get("x-session-token");
    if (token && token.length <= 256) {
      try {
        await authService.revokeSession(token);
      } catch (error) {
        return next(error);
      }
    }
    return res.status(204).end();
  });

  return router;
}
