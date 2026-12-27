<?php

declare(strict_types=1);

namespace StringTab\Server;

use PDO;

/**
 * Verification / password-reset token store (03 Token entity; 02 §Backend
 * token policy). Groundwork for P2.2 — no endpoint issues or consumes
 * tokens yet.
 *
 * Token shape (03): single-use, expiring (verify: VERIFY_TOKEN_TTL_HOURS,
 * reset: RESET_TOKEN_TTL_MINUTES), stored hashed. Decision (reported as
 * a P2.1 gap-fill): "hashed like passwords" is implemented as SHA-256,
 * not password_hash() — lookup by hash must be indexable (consumption
 * finds the row BY its hash), and bcrypt's per-row salt makes that
 * impossible without a second lookup column. The raw tokens are 256-bit
 * CSPRNG values, so SHA-256 offers no practical offline-cracking surface
 * (nothing guessable to rainbow-table); the mock server uses the same
 * scheme (docs/mock-server.md). Passwords keep password_hash() — that
 * is what 03 means by "like passwords" where lookup is not required.
 *
 * Housekeeping: expired + consumed rows are purged by the CLI
 * (tools/server/purge-tokens.php); P2.2 wires the schedule (06 P2.2).
 */
final class TokenStore
{
    public const KIND_VERIFY = 'verify';
    public const KIND_PASSWORD_RESET = 'password-reset';

    private const RAW_TOKEN_BYTES = 32; // 64 hex chars — same as the mock

    public function __construct(
        private readonly PDO $db,
        private readonly Config $config,
    ) {
    }

    /**
     * Issue a fresh token for $userId.
     *
     * @param string $kind self::KIND_VERIFY or self::KIND_PASSWORD_RESET
     *
     * @return string the RAW token — it exists only in the emailed link
     *                (03 Token); never log it, never return it from an API
     */
    public function issue(string $userId, string $kind): string
    {
        $rawToken = bin2hex(random_bytes(self::RAW_TOKEN_BYTES));
        $ttlSeconds = match ($kind) {
            self::KIND_VERIFY => $this->config->verifyTokenTtlHours * 3600,
            self::KIND_PASSWORD_RESET => $this->config->resetTokenTtlMinutes * 60,
            default => throw new \InvalidArgumentException("unknown token kind: $kind"),
        };

        $statement = $this->db->prepare(
            'INSERT INTO tokens (id, user_id, kind, token_hash, expires_at, created_at)'
            . ' VALUES (:id, :user_id, :kind, :token_hash, :expires_at, :created_at)',
        );
        $statement->execute([
            'id' => Uuid::v4(),
            'user_id' => $userId,
            'kind' => $kind,
            'token_hash' => self::hashToken($rawToken),
            'expires_at' => Time::utcPlus($ttlSeconds),
            'created_at' => Time::utcNow(),
        ]);

        return $rawToken;
    }

    /**
     * Look up a live (unconsumed, unexpired) token of the given kind.
     * Does NOT consume — the caller decides (verify consumes; a failed
     * send must not burn the token).
     *
     * @return array<string, mixed>|null the token row
     */
    public function findLive(string $kind, string $rawToken): ?array
    {
        $statement = $this->db->prepare(
            'SELECT * FROM tokens'
            . ' WHERE kind = :kind AND token_hash = :token_hash'
            . ' AND consumed_at IS NULL AND expires_at >= :now',
        );
        $statement->execute([
            'kind' => $kind,
            'token_hash' => self::hashToken($rawToken),
            'now' => Time::utcNow(),
        ]);
        $row = $statement->fetch();

        return $row === false ? null : $row;
    }

    /**
     * Atomically consume a live token (single-use, 02 token policy):
     * the UPDATE's WHERE clause re-checks validity so two concurrent
     * consumes cannot both win. Returns the row when this call was the
     * consuming one, null when the token is unknown/expired/already
     * used (the caller maps that to verification_token_invalid /
     * reset_token_invalid — 02 error contract).
     *
     * @return array<string, mixed>|null
     */
    public function consume(string $kind, string $rawToken): ?array
    {
        $row = $this->findLive($kind, $rawToken);
        if ($row === null) {
            return null;
        }

        $statement = $this->db->prepare(
            'UPDATE tokens SET consumed_at = :consumed_at'
            . ' WHERE id = :id AND consumed_at IS NULL AND expires_at >= :now',
        );
        $statement->execute([
            'consumed_at' => Time::utcNow(),
            'id' => $row['id'],
            'now' => Time::utcNow(),
        ]);

        return $statement->rowCount() === 1 ? $row : null;
    }

    /**
     * Housekeeping (03 Token): purge expired AND consumed rows.
     * Consumed rows carry no future value (single-use) — keeping them
     * only grows the table; the audit value of "was this token used"
     * is not a v1 requirement.
     */
    public function purgeExpiredAndConsumed(): int
    {
        $statement = $this->db->prepare(
            'DELETE FROM tokens WHERE expires_at < :now OR consumed_at IS NOT NULL',
        );
        $statement->execute(['now' => Time::utcNow()]);

        return $statement->rowCount();
    }

    private static function hashToken(string $rawToken): string
    {
        return hash('sha256', $rawToken);
    }
}