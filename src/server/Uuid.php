<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * RFC 4122 version-4 UUID generator (no framework, no ramsey/uuid —
 * 02: zero Composer dependencies). Song ids are client-generated
 * (03 SY-1); server-assigned ids (users, shares, tokens, slug_history)
 * come from here.
 */
final class Uuid
{
    public static function v4(): string
    {
        $bytes = random_bytes(16);
        // Version 4 + RFC 4122 variant bits (shorts 3 and 4 cover the
        // clock_seq field where those nibbles live).
        $parts = array_values(unpack('n8', $bytes));
        $parts[3] = ($parts[3] & 0x0fff) | 0x4000;
        $parts[4] = ($parts[4] & 0x3fff) | 0x8000;

        return sprintf(
            '%04x%04x-%04x-%04x-%04x-%04x%04x%04x',
            ...$parts,
        );
    }
}