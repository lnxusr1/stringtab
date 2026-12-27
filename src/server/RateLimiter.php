<?php

declare(strict_types=1);

namespace StringTab\Server;

use PDO;

/**
 * DB-backed fixed-window rate limiter (02 Q7: AUTH_RATE_LIMIT_PER_MIN
 * on all /api/auth/* state-changing endpoints + GET /api/auth/verify;
 * 429 rate_limited + Retry-After per the error contract).
 *
 * Why a database and not an in-process counter: the production target
 * is Apache (02 §Backend) where every request may land in a different
 * worker — a static array would enforce nothing. The mock's in-memory
 * stub is explicitly "not a security control" (docs/mock-server.md);
 * this is the real one.
 *
 * Scope: one bucket per (scope, client IP). The raw IP is hashed into
 * the bucket key — PII never sits in a table that the purge sweep
 * treats as disposable.
 */
final class RateLimiter
{
    private const WINDOW_SECONDS = 60;

    public function __construct(
        private readonly PDO $db,
    ) {
    }

    /**
     * Record one request against the bucket and throw when the limit
     * is exceeded. The count is incremented BEFORE the check, so the
     * (limit+1)-th request within the window is the first to be
     * rejected — same arithmetic as the mock's fixed-window stub.
     *
     * $message is the 429 envelope's human copy — the scope decides it
     * (P3.5: 'too many auth requests' would be a lie on the public
     * bucket). The default keeps the auth call sites untouched.
     *
     * @throws ApiException rate_limited (429) with a Retry-After header
     */
    public function enforce(
        string $scope,
        string $clientIp,
        int $limitPerMin,
        string $message = 'too many auth requests — slow down',
    ): void {
        $bucketKey = hash('sha256', $scope . '|' . $clientIp);
        $now = Time::utcNow();
        $windowCutoff = Time::utcPlus(-self::WINDOW_SECONDS);

        // Upsert with window reset. Assignment order matters: MySQL
        // evaluates ON DUPLICATE KEY UPDATE left-to-right and later
        // expressions see earlier assignments, so request_count must
        // be computed while window_started_at still holds the OLD
        // value.
        $statement = $this->db->prepare(
            'INSERT INTO rate_limits (bucket_key, window_started_at, request_count)'
            . ' VALUES (:bucket_key, :now_insert, 1)'
            . ' ON DUPLICATE KEY UPDATE'
            . ' request_count = IF(window_started_at < :cutoff_check, 1, request_count + 1),'
            . ' window_started_at = IF(window_started_at < :cutoff_reset, :now_reset, window_started_at)',
        );
        $statement->execute([
            'bucket_key' => $bucketKey,
            'now_insert' => $now,
            'cutoff_check' => $windowCutoff,
            'now_reset' => $now,
            'cutoff_reset' => $windowCutoff,
        ]);

        $select = $this->db->prepare(
            'SELECT window_started_at, request_count FROM rate_limits WHERE bucket_key = :bucket_key',
        );
        $select->execute(['bucket_key' => $bucketKey]);
        $row = $select->fetch();
        if ($row === false) {
            // The row was just upserted — a miss here means something
            // deleted it mid-request. Fail open (a rate limiter is a
            // control, not a source of truth) but do not crash.
            return;
        }

        if ((int) $row['request_count'] > $limitPerMin) {
            $elapsed = Time::epochSeconds((string) $row['window_started_at']);
            $retryAfter = max(1, self::WINDOW_SECONDS - (time() - $elapsed));

            throw new ApiException(
                'rate_limited',
                $message,
                429,
                ['Retry-After' => (string) $retryAfter],
            );
        }
    }

    /**
     * Housekeeping: drop buckets whose window has closed (dead weight
     * — a closed window can never be incremented again). Called by the
     * purge CLI alongside the token/session sweep.
     */
    public function purgeExpired(): int
    {
        $statement = $this->db->prepare(
            'DELETE FROM rate_limits WHERE window_started_at < :cutoff',
        );
        $statement->execute(['cutoff' => Time::utcPlus(-self::WINDOW_SECONDS)]);

        return $statement->rowCount();
    }
}