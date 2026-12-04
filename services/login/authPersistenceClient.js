function requiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value)
    throw new Error(`${name} is required to reach the auth persistence API.`);
  return value;
}

async function request(path, { method = "GET", body, sessionToken } = {}) {
  const backendUrl = requiredEnvironment("BACKEND_URL");
  const headers = {
    accept: "application/json",
  };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (sessionToken) headers["x-session-token"] = sessionToken;

  const response = await fetch(
    new URL(`/api/internal/auth${path}`, backendUrl),
    {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    },
  );
  if (response.status === 204) return null;

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof data?.error === "string"
        ? data.error
        : data?.error?.message || "Auth persistence backend request failed.";
    const error = new Error(message);
    error.status = response.status;
    error.publicCode = data?.code || data?.error?.code;
    throw error;
  }
  return data;
}

export function createAuthPersistenceClient() {
  return {
    async createPasswordUser({ username, email, password }) {
      const result = await request("/password-users", {
        method: "POST",
        body: { username, email, password },
      });
      return result.user;
    },

    async authenticatePasswordUser({ identifier, password }) {
      const result = await request("/password-authentication", {
        method: "POST",
        body: { identifier, password },
      });
      return result.user;
    },

    async updateDisplayName({ sessionToken, displayName }) {
      const result = await request("/profile", {
        method: "PATCH",
        body: { displayName },
        sessionToken,
      });
      return result.user;
    },

    async requestEmailChange({
      sessionToken,
      newEmail,
      tokenHash,
      expiresAt,
    }) {
      const result = await request("/email-change-requests", {
        method: "POST",
        body: { newEmail, tokenHash, expiresAt },
        sessionToken,
      });
      return result.user;
    },

    cancelEmailChange({ userId, tokenHash }) {
      return request("/email-change-requests/cancel", {
        method: "POST",
        body: { userId, tokenHash },
      });
    },

    confirmEmailChange(tokenHash) {
      return request("/email-change-confirmation", {
        method: "POST",
        body: { tokenHash },
      });
    },

    async findOrCreateGoogleUser({ subject, email, displayName, avatarUrl }) {
      const result = await request("/google-users", {
        method: "POST",
        body: { subject, email, displayName, avatarUrl },
      });
      return result.user;
    },

    async saveEmailVerificationToken({ userId, tokenHash, expiresAt }) {
      const result = await request("/email-verification-tokens", {
        method: "POST",
        body: { userId, tokenHash, expiresAt },
      });
      return result.user;
    },

    async issueEmailVerificationToken({ email, tokenHash, expiresAt }) {
      const result = await request("/email-verification-resend", {
        method: "POST",
        body: { email, tokenHash, expiresAt },
      });
      return result.user;
    },

    verifyEmailToken(tokenHash) {
      return request("/email-verification", {
        method: "POST",
        body: { tokenHash },
      });
    },

    createSession(userId, previousToken) {
      return request("/sessions", {
        method: "POST",
        body: { userId, previousToken },
      });
    },

    async findSession(token) {
      try {
        const result = await request("/sessions/current", {
          sessionToken: token,
        });
        return result.user;
      } catch (error) {
        if (error.status === 401) return null;
        throw error;
      }
    },

    revokeSession(token) {
      return request("/sessions/current", {
        method: "DELETE",
        sessionToken: token,
      });
    },
  };
}
