export function createSessionReadDao(db) {
  const sessionUserQuery = `SELECT u.id, u.username, u.email,
                                   u.display_name AS "displayName",
                                   u.avatar_url AS "avatarUrl",
                                   u.pending_email AS "pendingEmail",
                                   u.is_admin AS "isAdmin",
                                   u.email_verified AS "emailVerified"
                            FROM auth_sessions s
                            JOIN users u ON u.id = s.user_id
                            WHERE s.token_hash = $1
                              AND s.expires_at > NOW()
                              AND u.email_verified = TRUE`;

  return {
    async findUserByTokenHash(tokenHash) {
      const result = await db.query(sessionUserQuery, [tokenHash]);
      return result.rows[0] ?? null;
    },

    async findUserByTokenHashForUpdate(tokenHash) {
      const result = await db.query(`${sessionUserQuery} FOR UPDATE OF u`, [
        tokenHash,
      ]);
      return result.rows[0] ?? null;
    },
  };
}
