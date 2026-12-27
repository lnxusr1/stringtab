<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * The two transactional emails (05 FR-1.1.1 verification, FR-1.1.6
 * password reset). Subject + body live here so the LogMailer capture
 * format is defined in exactly one place — the test suite parses these
 * strings back out (docs/mock-server.md mirrors the same shapes).
 *
 * BOTH links are SPA landing routes (#/verify?token= / #/reset?token=):
 * a browser opening the mailed link gets the friendly landing view
 * (VerifyLandingView / PasswordResetConfirmView), which consumes the
 * token through the UNCHANGED API endpoints (GET /api/auth/verify,
 * POST /api/auth/password-reset/confirm) — programmatic callers keep
 * working. Link shapes stay pinned to the mock's capture format so the
 * test tooling's parsers (grep 'verify-link'/'reset-link' + 'token=<hex>')
 * keep working:
 *   verify: "verify-link: <APP_URL>/#/verify?token=<raw> (single use, TTL <n>h)"
 *   reset:  "reset-link: <APP_URL>/#/reset?token=<raw> (single use, TTL <n>min)"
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
        $this->mailer->send(
            $to,
            'Verify your StringTab account',
            sprintf(
                'verify-link: %s (single use, TTL %dh)',
                $link,
                $this->config->verifyTokenTtlHours,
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
        $this->mailer->send(
            $to,
            'Reset your StringTab password',
            sprintf(
                'reset-link: %s (single use, TTL %dmin)',
                $link,
                $this->config->resetTokenTtlMinutes,
            ),
        );
    }
}