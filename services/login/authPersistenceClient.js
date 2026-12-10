import { requestBackend } from "./backendClient.js";

function request(path, options) {
  return requestBackend(`/api/internal/auth${path}`, options);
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
