<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Mailer selection from config (02 §Backend: MAIL_TRANSPORT — `log`
 * dev/test default, `smtp` production Gmail relay).
 */
final class MailerFactory
{
    public static function fromConfig(Config $config): Mailer
    {
        return match ($config->mailTransport) {
            'log' => new LogMailer(),
            'smtp' => new SmtpMailer($config),
            // Config already rejects anything else at boot — this arm is
            // unreachable by construction, and says so loudly anyway.
            default => throw new \LogicException("unknown mail transport: {$config->mailTransport}"),
        };
    }
}