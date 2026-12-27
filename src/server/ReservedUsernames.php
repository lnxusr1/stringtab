<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Reserved usernames (03 Account.username — the canonical initial list
 * lives there; the list is public, so blocking a name leaks no account
 * existence). Extendable via RESERVED_USERNAMES_EXTRA (.env), which
 * Config folds into reservedUsernamesExtra.
 */
final class ReservedUsernames
{
    public const CANONICAL = [
        'api',
        'admin',
        'root',
        'www',
        'static',
        'assets',
        'mail',
        'support',
        'help',
        'login',
        'signup',
        'register',
        'settings',
        'account',
        'user',
        'users',
        'search',
        'share',
        'public',
        'docs',
        'cdn',
        'status',
        'test',
        'dev',
        'postmaster',
        'webmaster',
        'hostmaster',
        'abuse',
    ];

    public static function isReserved(string $username, Config $config): bool
    {
        // Usernames are lowercase-only by rule (FR-1.1.1a), but the
        // comparison is hardened anyway — a reserved name must never
        // slip through on casing.
        $username = strtolower($username);

        return in_array($username, self::CANONICAL, true)
            || in_array($username, array_map('strtolower', $config->reservedUsernamesExtra), true);
    }
}