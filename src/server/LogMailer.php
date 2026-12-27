<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * MAIL_TRANSPORT=log (02 §Backend, dev/test default): every message is
 * written to the application log instead of a relay — the automated
 * suite stays hermetic and parses the links back out (06 P2 email
 * criteria assert against the capture).
 *
 * The log line deliberately mirrors the mock server's capture format
 * (docs/mock-server.md "Where did the verification email go?") so test
 * tooling written against the mock keeps working:
 *
 *   [stringtab-mail] mail(to=x@y.z, subject=...): verify-link: http://.../#/verify?token=<64hex> (...)
 *
 * The link is the SPA landing route (VerifyLandingView) — a browser
 * click lands on the friendly page, which consumes the token via the
 * unchanged /api/auth/* endpoints.
 *
 * error_log() is the right sink under `php -S` (the server log) and
 * under Apache (the error log) — one sink, both deployments.
 */
final class LogMailer implements Mailer
{
    public function send(
        string $to,
        string $subject,
        string $body,
        string $logCapture,
    ): void
    {
        // Single line on purpose: the test suite greps the capture, and
        // a wrapped message would split the link across lines. What
        // lands here is the CAPTURE (the parsers' contract line), not
        // the user-facing body.
        error_log(sprintf(
            '[stringtab-mail] mail(to=%s, subject=%s): %s',
            $to,
            $subject,
            $logCapture,
        ));
    }
}