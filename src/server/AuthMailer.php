<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * The two transactional emails (05 FR-1.1.1 verification, FR-1.1.6
 * password reset). Each mail carries TWO representations, built here so
 * they stay in lockstep:
 *
 *  1. the USER-FACING body — plain-text prose for a real recipient
 *     (greeting, the link on its own line, expiry, an ignore-this note,
 *     sign-off). No spec jargon, no marker prefixes.
 *  2. the LOG CAPTURE — the one-line 'verify-link: <APP_URL>/#/verify?token=<raw>
 *     (single use, TTL <n>h)' shape the LogMailer writes and the test
 *     tooling greps (docs/mock-server.md mirrors the same shapes):
 *       verify: "verify-link: <APP_URL>/#/verify?token=<raw> (single use, TTL <n>h)"
 *       reset:  "reset-link: <APP_URL>/#/reset?token=<raw> (single use, TTL <n>min)"
 *
 * BOTH links are SPA landing routes (#/verify?token= / #/reset?token=):
 * a browser opening the mailed link gets the friendly landing view
 * (VerifyLandingView / PasswordResetConfirmView), which consumes the
 * token through the UNCHANGED API endpoints (GET /api/auth/verify,
 * POST /api/auth/password-reset/confirm) — programmatic callers keep
 * working. The capture line stays pinned to the mock's format so the
 * parsers (grep 'verify-link'/'reset-link' + 'token=<hex>') keep working.
 */
final class AuthMailer
{
    public function __construct(
        private readonly Mailer $mailer,
        private readonly Config $config,
    ) {
    }

    public function sendVerification(string $to, string $rawToken): void
    {
        $link = sprintf(
            '%s/#/verify?token=%s',
            $this->config->appUrl,
            $rawToken,
        );
        $ttlHours = $this->config->verifyTokenTtlHours;
        $body = <<<TXT
        Hi,

        Welcome to StringTab! Please confirm your email address by opening the link below:

        {$link}

        The link works once and expires in {$ttlHours} hours.

        If you didn't create a StringTab account, you can safely ignore this email.

        — The StringTab team
        TXT;
        $this->mailer->send(
            $to,
            'Verify your StringTab account',
            $body,
            sprintf(
                'verify-link: %s (single use, TTL %dh)',
                $link,
                $ttlHours,
            ),
        );
    }

    public function sendPasswordReset(string $to, string $rawToken): void
    {
        $link = sprintf(
            '%s/#/reset?token=%s',
            $this->config->appUrl,
            $rawToken,
        );
        $ttlMinutes = $this->config->resetTokenTtlMinutes;
        $body = <<<TXT
        Hi,

        We received a request to reset your StringTab password. Open the link below to choose a new password:

        {$link}

        The link works once and expires in {$ttlMinutes} minutes.

        If you didn't request a password reset, you can safely ignore this email — your password will not change.

        — The StringTab team
        TXT;
        $this->mailer->send(
            $to,
            'Reset your StringTab password',
            $body,
            sprintf(
                'reset-link: %s (single use, TTL %dmin)',
                $link,
                $ttlMinutes,
            ),
        );
    }
}