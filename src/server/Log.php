<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Log-line hygiene (P2.2 review item 4): request-derived strings that
 * reach error_log() — the request path, exception messages echoing it —
 * can carry CR/LF and other control characters. An attacker-controlled
 * '/api/auth/register%0a' would otherwise forge additional log lines
 * (log injection, CWE-117): the reviewer demonstrated the decoded path
 * landing in the log with its newline intact.
 *
 * Strip C0 (0x00-0x1F) and DEL (0x7F) before anything is written. Note
 * that NUL (0x00) additionally gets its own 404 guard in the serving
 * shell (realpath() throws on NUL since PHP 8) — this class is the
 * general backstop for every other control character.
 */
final class Log
{
    private function __construct()
    {
    }

    /** Remove 0x00-0x1F and 0x7F; every other byte passes through untouched. */
    public static function sanitize(string $value): string
    {
        $sanitized = preg_replace('/[\x00-\x1F\x7F]/', '', $value);

        // preg_replace only fails on a bad subject (PCRE error) — fall
        // back to the raw value rather than swallow the log line.
        return $sanitized ?? $value;
    }
}