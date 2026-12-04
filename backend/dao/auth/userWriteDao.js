export function createUserWriteDao(db) {
    return {
        async createOAuthUser({ username, email, displayName, avatarUrl = null }) {
            const result = await db.query(
                `INSERT INTO users
           (username, email, password_hash, email_verified, display_name, avatar_url)
         VALUES ($1, $2, NULL, TRUE, $3, $4)
         RETURNING id, username, email,
                   display_name AS "displayName",
                   avatar_url AS "avatarUrl",
                   is_admin AS "isAdmin",
                   email_verified AS "emailVerified"`,
                [username, email, displayName, avatarUrl],
            );
            return result.rows[0];
        },

        async createPasswordUser({ username, email, passwordHash, avatarUrl = null }) {
            const result = await db.query(
                `INSERT INTO users (username, email, password_hash, avatar_url)
         VALUES ($1, $2, $3, $4)
         RETURNING id, username, email,
                   display_name AS "displayName",
                   avatar_url AS "avatarUrl",
                   is_admin AS "isAdmin",
                   email_verified AS "emailVerified"`,
                [username, email, passwordHash, avatarUrl],
            );
            return result.rows[0];
        },

        async updateOAuthProfile({ userId, displayName, avatarUrl }) {
            if (!displayName && !avatarUrl) return;
            await db.query(
                `UPDATE users
         SET display_name = COALESCE(
               CASE WHEN display_name_customized = FALSE THEN $1 END,
               display_name
             ),
             avatar_url = COALESCE($2, avatar_url)
         WHERE id = $3`,
                [displayName ?? null, avatarUrl ?? null, userId],
            );
        },

        async updateDisplayName({ userId, displayName }) {
            const result = await db.query(
                `UPDATE users
         SET display_name = $1,
             display_name_customized = TRUE
         WHERE id = $2
         RETURNING id, username, email,
                   display_name AS "displayName",
                   pending_email AS "pendingEmail",
                   is_admin AS "isAdmin",
                   email_verified AS "emailVerified"`,
                [displayName, userId],
            );
            return result.rows[0] ?? null;
        },

        async requestEmailChange({ userId, pendingEmail, tokenHash, expiresAt }) {
            const result = await db.query(
                `UPDATE users
         SET pending_email = $1,
             email_change_token_hash = $2,
             email_change_expires_at = $3,
             email_change_sent_at = NOW()
         WHERE id = $4
           AND email_verified = TRUE
           AND (
             email_change_sent_at IS NULL
             OR email_change_sent_at < NOW() - INTERVAL '1 minute'
           )
         RETURNING id, username, email,
                   display_name AS "displayName",
                   pending_email AS "pendingEmail",
                   is_admin AS "isAdmin",
                   email_verified AS "emailVerified"`,
                [pendingEmail, tokenHash, expiresAt, userId],
            );
            return result.rows[0] ?? null;
        },

        async cancelEmailChange({ userId, tokenHash }) {
            await db.query(
                `UPDATE users
         SET pending_email = NULL,
             email_change_token_hash = NULL,
             email_change_expires_at = NULL,
             email_change_sent_at = NULL
         WHERE id = $1
           AND email_change_token_hash = $2`,
                [userId, tokenHash],
            );
        },

        async confirmEmailChange(tokenHash) {
            const result = await db.query(
                `UPDATE users
         SET email = pending_email,
             pending_email = NULL,
             email_change_token_hash = NULL,
             email_change_expires_at = NULL,
             email_change_sent_at = NULL,
             email_verified = TRUE
         WHERE email_change_token_hash = $1
           AND email_change_expires_at > NOW()
         RETURNING id, username, email,
                   display_name AS "displayName",
                   is_admin AS "isAdmin",
                   email_verified AS "emailVerified"`,
                [tokenHash],
            );
            return result.rows[0] ?? null;
        },

        async linkOAuthAccount({ userId, provider, subject, email }) {
            await db.query(
                `INSERT INTO oauth_accounts (user_id, provider, provider_subject, email)
         VALUES ($1, $2, $3, $4)`,
                [userId, provider, subject, email],
            );
        },

        async saveEmailVerificationToken({ userId, tokenHash, expiresAt }) {
            const result = await db.query(
                `UPDATE users
         SET email_verification_token_hash = $1,
             email_verification_expires_at = $2,
             email_verification_sent_at = NOW()
         WHERE id = $3
           AND email_verified = FALSE
         RETURNING id, username, email`,
                [tokenHash, expiresAt, userId],
            );
            return result.rows[0] ?? null;
        },

        async issueEmailVerificationToken({ email, tokenHash, expiresAt }) {
            const result = await db.query(
                `UPDATE users
         SET email_verification_token_hash = $1,
             email_verification_expires_at = $2,
             email_verification_sent_at = NOW()
         WHERE lower(email) = lower($3)
           AND email_verified = FALSE
           AND (
             email_verification_sent_at IS NULL
             OR email_verification_sent_at < NOW() - INTERVAL '1 minute'
           )
         RETURNING id, username, email`,
                [tokenHash, expiresAt, email],
            );
            return result.rows[0] ?? null;
        },

        async verifyEmailToken(tokenHash) {
            const result = await db.query(
                `UPDATE users
         SET email_verified = TRUE,
             email_verification_token_hash = NULL,
             email_verification_expires_at = NULL,
             email_verification_sent_at = NULL
         WHERE email_verification_token_hash = $1
           AND email_verified = FALSE
           AND email_verification_expires_at > NOW()
         RETURNING id`,
                [tokenHash],
            );
            return result.rows[0] ?? null;
        },
    };
}
