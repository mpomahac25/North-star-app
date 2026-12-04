import { createHash, randomBytes, randomInt } from "node:crypto";
import { createSessionReadDao } from "../dao/auth/sessionReadDao.js";
import { createSessionWriteDao } from "../dao/auth/sessionWriteDao.js";
import { createUserReadDao } from "../dao/auth/userReadDao.js";
import { createUserWriteDao } from "../dao/auth/userWriteDao.js";
import { hashPassword, verifyPassword } from "../security/passwordHasher.js";

const GOOGLE_PROVIDER = "google";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 14;
const DEFAULT_AVATAR_BASE_URL = (
  process.env.DEFAULT_AVATAR_BASE_URL ||
  "https://a3s.fi/swift/v1/rio-theaters-avatars"
).replace(/\/+$/, "");
const DEFAULT_AVATARS = Array.from(
  { length: 8 },
  (_, i) => `${DEFAULT_AVATAR_BASE_URL}/avatar-${i + 1}.svg`,
);

function pickRandomAvatar() {
  return DEFAULT_AVATARS[randomInt(DEFAULT_AVATARS.length)];
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function makeUsername(subject) {
  return `google_${hash(subject).slice(0, 40)}`;
}

function persistenceError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function createAuthPersistenceService(pool) {
  const sessionReads = createSessionReadDao(pool);
  const sessionWrites = createSessionWriteDao(pool);
  const userWrites = createUserWriteDao(pool);

  async function createPasswordUser({ username, email, password }) {
    const normalizedUsername = username.trim().toLowerCase();
    const normalizedEmail = email.trim().toLowerCase();
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      const reads = createUserReadDao(client);
      const writes = createUserWriteDao(client);

      if (
        (await reads.findByEmail(normalizedEmail)) ||
        (await reads.findByUsername(normalizedUsername))
      ) {
        const error = new Error(
          "An account with that username or email already exists.",
        );
        error.status = 409;
        throw error;
      }

      const passwordHash = await hashPassword(password);
      const user = await writes.createPasswordUser({
        username: normalizedUsername,
        email: normalizedEmail,
        passwordHash,
        avatarUrl: pickRandomAvatar(),
      });
      await client.query("COMMIT");
      return user;
    } catch (error) {
      await client.query("ROLLBACK");
      if (error.code === "23505") {
        error.status = 409;
        error.message =
          "An account with that username or email already exists.";
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async function authenticatePasswordUser({ identifier, password }) {
    const user = await createUserReadDao(pool).findForPasswordAuthentication(
      identifier.trim(),
    );
    if (!user?.password_hash) return null;

    const isValid = await verifyPassword(password, user.password_hash);
    if (!isValid) return null;

    return {
      id: user.id,
      username: user.username,
      email: user.email,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl ?? null,
      isAdmin: user.isAdmin,
      emailVerified: user.emailVerified,
    };
  }

  return {
    createPasswordUser,
    authenticatePasswordUser,

    async updateDisplayName({ sessionToken, displayName }) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const user = await createSessionReadDao(
          client,
        ).findUserByTokenHashForUpdate(hash(sessionToken));
        if (!user) {
          throw persistenceError(401, "Authentication required.");
        }

        const updatedUser = await createUserWriteDao(client).updateDisplayName({
          userId: user.id,
          displayName,
        });
        if (!updatedUser) {
          throw persistenceError(401, "Authentication required.");
        }

        await client.query("COMMIT");
        return updatedUser;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async requestEmailChange({ sessionToken, newEmail, tokenHash, expiresAt }) {
      const normalizedEmail = newEmail.trim().toLowerCase();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const sessionReads = createSessionReadDao(client);
        const userReads = createUserReadDao(client);
        const userWrites = createUserWriteDao(client);
        const user = await sessionReads.findUserByTokenHashForUpdate(
          hash(sessionToken),
        );
        if (!user) {
          throw persistenceError(401, "Authentication required.");
        }
        if (user.email.toLowerCase() === normalizedEmail) {
          throw persistenceError(409, "This is already your current email.");
        }

        const existingEmail = await userReads.findByEmail(normalizedEmail);
        if (existingEmail && existingEmail.id !== user.id) {
          throw persistenceError(409, "An account already uses this email.");
        }
        const existingPendingEmail =
          await userReads.findByPendingEmail(normalizedEmail);
        if (existingPendingEmail && existingPendingEmail.id !== user.id) {
          throw persistenceError(
            409,
            "An email change is already pending for this address.",
          );
        }

        const updatedUser = await userWrites.requestEmailChange({
          userId: user.id,
          pendingEmail: normalizedEmail,
          tokenHash,
          expiresAt,
        });
        if (!updatedUser) {
          throw persistenceError(
            429,
            "Please wait before requesting another confirmation email.",
          );
        }

        await client.query("COMMIT");
        return updatedUser;
      } catch (error) {
        await client.query("ROLLBACK");
        if (error.code === "23505") {
          throw persistenceError(409, "An account already uses this email.");
        }
        throw error;
      } finally {
        client.release();
      }
    },

    cancelEmailChange({ userId, tokenHash }) {
      return userWrites.cancelEmailChange({ userId, tokenHash });
    },

    async confirmEmailChange(tokenHash) {
      try {
        const user = await userWrites.confirmEmailChange(tokenHash);
        if (!user) {
          throw persistenceError(
            400,
            "Email confirmation link is invalid or expired.",
          );
        }
        return user;
      } catch (error) {
        if (error.code === "23505") {
          throw persistenceError(409, "An account already uses this email.");
        }
        throw error;
      }
    },

    async findOrCreateGoogleUser({ subject, email, displayName, avatarUrl }) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const reads = createUserReadDao(client);
        const writes = createUserWriteDao(client);
        const linkedUser = await reads.findByProviderSubject(
          GOOGLE_PROVIDER,
          subject,
        );
        if (linkedUser) {
          let updatedUser = linkedUser;
          const nextAvatarUrl =
            avatarUrl || (!linkedUser.avatarUrl ? pickRandomAvatar() : null);
          if (displayName || nextAvatarUrl) {
            await writes.updateOAuthProfile({
              userId: linkedUser.id,
              displayName,
              ...(nextAvatarUrl ? { avatarUrl: nextAvatarUrl } : {}),
            });
            updatedUser = await reads.findByProviderSubject(
              GOOGLE_PROVIDER,
              subject,
            );
          }
          await client.query("COMMIT");
          return updatedUser;
        }

        const existingUser = await reads.findByEmail(email);
        if (existingUser) {
          const error = new Error(
            "An account already uses this email. Sign in to that account first.",
          );
          error.status = 409;
          throw error;
        }

        const user = await writes.createOAuthUser({
          username: makeUsername(subject),
          email,
          displayName,
          avatarUrl: avatarUrl || pickRandomAvatar(),
        });
        await writes.linkOAuthAccount({
          userId: user.id,
          provider: GOOGLE_PROVIDER,
          subject,
          email,
        });
        await client.query("COMMIT");
        return user;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async createSession({ userId, previousToken }) {
      const token = randomBytes(32).toString("base64url");
      await sessionWrites.create({
        tokenHash: hash(token),
        previousTokenHash: previousToken ? hash(previousToken) : null,
        userId,
        expiresInSeconds: SESSION_MAX_AGE_SECONDS,
      });
      return { token, expiresInSeconds: SESSION_MAX_AGE_SECONDS };
    },

    findSession(token) {
      return sessionReads.findUserByTokenHash(hash(token));
    },

    revokeSession(token) {
      return sessionWrites.deleteByTokenHash(hash(token));
    },

    async saveEmailVerificationToken({ userId, tokenHash, expiresAt }) {
      const user = await userWrites.saveEmailVerificationToken({
        userId,
        tokenHash,
        expiresAt,
      });
      if (!user) {
        const error = new Error("Unverified account was not found.");
        error.status = 404;
        throw error;
      }
      return user;
    },

    issueEmailVerificationToken({ email, tokenHash, expiresAt }) {
      return userWrites.issueEmailVerificationToken({
        email,
        tokenHash,
        expiresAt,
      });
    },

    async verifyEmailToken(tokenHash) {
      const user = await userWrites.verifyEmailToken(tokenHash);
      if (!user) {
        const error = new Error("Verification link is invalid or expired.");
        error.status = 400;
        throw error;
      }
      return user;
    },
  };
}
