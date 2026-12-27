<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * UTC timestamp helpers for DATETIME(3) columns (02 §Backend: updated_at
 * is DATETIME(3), server UTC clock). All storage times are UTC; nothing
 * in this codebase ever formats a local-time value into the DB.
 *
 * The millisecond field is derived with integer math only (microsecond
 * parsing + intdiv). The previous float route — (int) round(fraction *
 * 1000) — reaches 1000 whenever the fraction is ≥ 0.9995, emitting a
 * malformed 'HH:MM:SS.1000' that MariaDB silently stores as .100 (~900 ms
 * backwards skew). The sync model hangs off updated_at boundaries
 * (03 SY-3/SY-4 `?since=` deltas), so a malformed or skewed timestamp is
 * a data-integrity bug, not a cosmetic one.
 */
final class Time
{
    /** Current UTC time as MySQL DATETIME(3): 'YYYY-MM-DD HH:MM:SS.mmm'. */
    public static function utcNow(): string
    {
        return self::formatMicroseconds(self::nowMicroseconds());
    }

    /** UTC time $seconds from now, same DATETIME(3) format. */
    public static function utcPlus(int $seconds): string
    {
        return self::formatMicroseconds(self::nowMicroseconds() + $seconds * 1_000_000);
    }

    /** UTC time $days from now, same DATETIME(3) format. */
    public static function utcPlusDays(int $days): string
    {
        return self::utcPlus($days * 86400);
    }

    /**
     * UTC time stored in a DATETIME(3) column, rendered as ISO-8601
     * ('YYYY-MM-DDTHH:MM:SS.mmmZ') — the wire shape every API payload
     * uses (docs/mock-server.md serialization shapes). Pure string
     * surgery on the fixed-width storage format; no timezone parsing.
     */
    public static function toIso8601(string $utcDatetime): string
    {
        if (preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/', $utcDatetime) !== 1) {
            throw new \InvalidArgumentException("not a DATETIME(3) UTC string: $utcDatetime");
        }

        return str_replace(' ', 'T', $utcDatetime) . 'Z';
    }

    /**
     * Epoch seconds (floor) of a DATETIME(3) UTC string — for
     * window/elapsed math (the rate limiter's Retry-After). The
     * millisecond tail is deliberately dropped: second granularity is
     * all a 60-second window needs.
     */
    public static function epochSeconds(string $utcDatetime): int
    {
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})/', $utcDatetime, $parts) !== 1) {
            throw new \InvalidArgumentException("not a DATETIME(3) UTC string: $utcDatetime");
        }

        $epoch = gmmktime(
            (int) $parts[4],
            (int) $parts[5],
            (int) $parts[6],
            (int) $parts[2],
            (int) $parts[3],
            (int) $parts[1],
        );
        if ($epoch === false) {
            throw new \InvalidArgumentException("unparseable UTC datetime: $utcDatetime");
        }

        return $epoch;
    }

    /**
     * Epoch microseconds as a plain integer, parsed from the STRING form
     * of microtime() ("0.xxxxxxxx SECONDS") — 8 decimal digits, zero
     * float arithmetic. Truncated to microseconds (DATETIME(3) stores
     * milliseconds; sub-ms precision is irrelevant here).
     *
     * @return int microseconds since the Unix epoch
     */
    private static function nowMicroseconds(): int
    {
        [$fraction, $seconds] = explode(' ', microtime());

        return ((int) $seconds) * 1_000_000 + (int) substr($fraction, 2, 6);
    }

    /**
     * DATETIME(3) string from an epoch-microsecond integer.
     *
     * @internal Public only as a test seam: the rounding boundary (a
     *           fraction that used to round up to ms=1000) must be
     *           unit-testable without waiting for a clock reading of
     *           0.9995 s. Application code should use utcNow()/utcPlus().
     */
    public static function formatMicroseconds(int $microseconds): string
    {
        $seconds = intdiv($microseconds, 1_000_000);
        $milliseconds = intdiv($microseconds % 1_000_000, 1000);

        return sprintf('%s.%03d', gmdate('Y-m-d H:i:s', $seconds), $milliseconds);
    }
}