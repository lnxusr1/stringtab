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
     * @throws MailDeliveryException when the message could not be delivered
     */
    public function send(string $to, string $subject, string $body): void;
}