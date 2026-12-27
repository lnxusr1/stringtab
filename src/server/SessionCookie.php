<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Session cookie plumbing (02 §Backend Session design / Q6):
 * httpOnly, SameSite=Lax, Secure only when SESSION_COOKIE_SECURE=1
 * (dev serves plain http — a Secure cookie there would simply not be
 * sent back, which reads as "login does nothing" and wastes an
 * afternoon).
 *
 * The cookie value is the RAW session id; the DB only ever sees its
 * SHA-256 hash (SessionStore). Max-Age mirrors the server-side session
 * lifetime: SESSION_LIFETIME_MINUTES, or REMEMBER_ME_DAYS*86400 for
 * remember-me logins (02: "~30 days sliding").
 */
final class SessionCookie
{
    public static function build(Config $config, string $rawSessionId, int $maxAgeSeconds): string
    {
        $parts = [
            $config->sessionName . '=' . $rawSessionId,
            'Path=/',
            'HttpOnly',
            'SameSite=Lax',
            'Max-Age=' . $maxAgeSeconds,
        ];
        if ($config->sessionCookieSecure) {
            $parts[] = 'Secure';
        }

        return implode('; ', $parts);
    }

    /** Clear-the-cookie variant for logout (Max-Age=0, empty value). */
    public static function cleared(Config $config): string
    {
        $parts = [
            $config->sessionName . '=',
            'Path=/',
            'HttpOnly',
            'SameSite=Lax',
            'Max-Age=0',
        ];
        if ($config->sessionCookieSecure) {
            $parts[] = 'Secure';
        }

        return implode('; ', $parts);
    }

    /** The raw session id presented by this request, or null. */
    public static function rawIdFromRequest(Request $request, Config $config): ?string
    {
        $value = $request->cookies[$config->sessionName] ?? null;

        return is_string($value) && $value !== '' ? $value : null;
    }
}