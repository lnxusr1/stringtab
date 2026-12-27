<?php

declare(strict_types=1);

/**
 * Token housekeeping CLI (03 Token; 02 §Backend token policy): purges
 * expired AND consumed rows from `tokens`, and expired rows from
 * `sessions` (same lifecycle, same CLI — one cron line covers both).
 *
 * Usage (repo root):
 *   php tools/server/purge-tokens.php
 *
 * P2.2 wires the schedule (06 P2.2: "scheduled purge of expired/
 * consumed tokens rows"); until then this is the manual/cron entry.
 * Prints the number of rows removed — safe to log (counts only).
 */

require_once dirname(__DIR__, 2) . '/src/server/bootstrap.php';

use StringTab\Server\Config;
use StringTab\Server\Db;
use StringTab\Server\RateLimiter;
use StringTab\Server\SessionStore;
use StringTab\Server\TokenStore;

try {
    $config = Config::fromEnvFile();
    $pdo = Db::connect($config);

    $purgedTokens = (new TokenStore($pdo, $config))->purgeExpiredAndConsumed();
    $purgedSessions = (new SessionStore($pdo, $config))->purgeExpired();
    $purgedBuckets = (new RateLimiter($pdo))->purgeExpired();

    printf(
        "purged %d token row(s), %d expired session row(s), %d rate-limit bucket(s)\n",
        $purgedTokens,
        $purgedSessions,
        $purgedBuckets,
    );
    exit(0);
} catch (Throwable $throwable) {
    fwrite(STDERR, 'purge failed: ' . $throwable->getMessage() . PHP_EOL);
    exit(1);
}