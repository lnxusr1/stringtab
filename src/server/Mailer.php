<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Outbound mail contract (02 §Backend: MAIL_TRANSPORT — `log` for
 * dev/test, `smtp` for the production Gmail relay). Implementations
 * throw MailDeliveryException when delivery fails; callers decide what
 * that means (register/resend → 502 email_send_failed; reset request →
 * logged server-side, never returned — 02 token policy).
 */
interface Mailer
{
    /**
     * Deliver one transactional message.
     *
     * @param string $body       The USER-FACING body — sent verbatim on
     *                           the smtp transport. Multi-line plain
     *                           text is fine (SmtpMailer splits/CRLFs).
     * @param string $logCapture The log transport's capture — ONE line
     *                           the test tooling greps (the
     *                           'verify-link'/'reset-link' +
     *                           token=<hex> markers). Kept separate
     *                           from $body so the user-facing copy can
     *                           stay human without dragging the parsers
     *                           along.
     * @throws MailDeliveryException when the message could not be delivered
     */
    public function send(
        string $to,
        string $subject,
        string $body,
        string $logCapture,
    ): void;
}