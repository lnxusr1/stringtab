<?php

declare(strict_types=1);

namespace StringTab\Server;

use PDO;

/**
 * Server-side session store (02 §Backend Session design / Q6): sessions
 * live in MySQL so they are revocable, behind an httpOnly SameSite=Lax
 * cookie (the cookie plumbing is the auth layer's job — P2.2; this store
 * is deliberately cookie-agnostic).
 *
 * Security shape:
 *   - the raw session id (64 hex chars, 256 bits of CSPRNG) exists only
 *     in the cookie; the DB row is keyed by its SHA-256 hash, so a DB
 *     leak does not leak usable session ids (same reasoning as 03
 *     Token.tokenHash)
 *   - default lifetime SESSION_LIFETIME_MINUTES (120); "remember me"
 *     sessions last REMEMBER_ME_DAYS (~30) and slide on every read
 *   - session-fixation hygiene (regenerate on login / privilege change,
 *     02) is P2.2 auth territory; destroy()+create() is the primitive
 *     it will compose
 *
 * Groundwork only for P2.2 — no endpoint calls this yet.
 */
final class SessionStore
{
    private const RAW_TOKEN_BYTES = 32; // 64 hex chars — same as the mock

    public function __construct(
        private readonly PDO $db,
        private readonly Config $config,
    ) {
    }

    /**
     * Create a session for $userId.
     *
     * @return string the RAW session id — hand it to the cookie layer,
     *                never store or log it
     */
    public function create(string $userId, bool $rememberMe = false): string
    {
        $rawToken = bin2hex(random_bytes(self::RAW_TOKEN_BYTES));
        $lifetimeSeconds = $rememberMe
            ? $this->config->rememberMeDays * 86400
            : $this->config->sessionLifetimeMinutes * 60;

        $statement = $this->db->prepare(
            'INSERT INTO sessions (id, user_id, remember_me, created_at, expires_at)'
            . ' VALUES (:id, :user_id, :remember_me, :created_at, :expires_at)',
        );
        $statement->execute([
            'id' => self::hashToken($rawToken),
            'user_id' => $userId,
            'remember_me' => $rememberMe ? 1 : 0,
            'created_at' => Time::utcNow(),
            'expires_at' => Time::utcPlus($lifetimeSeconds),
        ]);

        return $rawToken;
    }

    /**
     * Read a session by raw id. Returns null for unknown/expired
     * sessions. Remember-me sessions slide forward on every successful
     * read (02: "~30 days sliding"); fixed-lifetime sessions do not.
     *
     * @return array{user: array<string, mixed>, session: array<string, mixed>}|null
     */
    public function read(string $rawToken): ?array
    {
        $statement = $this->db->prepare(
            'SELECT s.id, s.user_id, s.remember_me, s.created_at, s.expires_at,'
            . ' u.username, u.email, u.display_name, u.email_verified_at'
            . ' FROM sessions s JOIN users u ON u.id = s.user_id'
            . ' WHERE s.id = :id',
        );
        $statement->execute(['id' => self::hashToken($rawToken)]);
        $row = $statement->fetch();
        if ($row === false) {
            return null;
        }

        if (self::isExpired((string) $row['expires_at'])) {
            $this->destroy($rawToken);

            return null;
        }

        if ((int) $row['remember_me'] === 1) {
            $this->extend($rawToken, $this->config->rememberMeDays * 86400);
        }

        $user = [
            'id' => $row['user_id'],
            'username' => $row['username'],
            'email' => $row['email'],
            'displayName' => $row['display_name'],
            'emailVerifiedAt' => $row['email_verified_at'],
        ];
        unset($row['username'], $row['email'], $row['display_name'], $row['email_verified_at']);

        return ['user' => $user, 'session' => $row];
    }

    /**
     * Sliding extension (remember-me reads); no-op for unknown ids.
     */
    public function extend(string $rawToken, int $lifetimeSeconds): void
    {
        $statement = $this->db->prepare(
            'UPDATE sessions SET expires_at = :expires_at WHERE id = :id',
        );
        $statement->execute([
            'expires_at' => Time::utcPlus($lifetimeSeconds),
            'id' => self::hashToken($rawToken),
        ]);
    }

    /** Destroy one session (logout / privilege change). Idempotent. */
    public function destroy(string $rawToken): void
    {
        $statement = $this->db->prepare('DELETE FROM sessions WHERE id = :id');
        $statement->execute(['id' => self::hashToken($rawToken)]);
    }

    /**
     * Destroy every session of a user (password change, account
     * deletion — 02 Session design / 03 SR-5).
     */
    public function destroyAllForUser(string $userId): int
    {
        $statement = $this->db->prepare(
            'DELETE FROM sessions WHERE user_id = :user_id',
        );
        $statement->execute(['user_id' => $userId]);

        return $statement->rowCount();
    }

    /**
     * Housekeeping: drop expired sessions. Called by the purge CLI;
     * P2.2 may schedule it alongside the token purge.
     */
    public function purgeExpired(): int
    {
        $statement = $this->db->prepare(
            'DELETE FROM sessions WHERE expires_at < :now',
        );
        $statement->execute(['now' => Time::utcNow()]);

        return $statement->rowCount();
    }

    private static function hashToken(string $rawToken): string
    {
        return hash('sha256', $rawToken);
    }

    private static function isExpired(string $expiresAt): bool
    {
        // Fixed-width 'YYYY-MM-DD HH:MM:SS.mmm' UTC strings compare
        // correctly lexicographically — no timezone parsing involved.
        return $expiresAt <= Time::utcNow();
    }
}