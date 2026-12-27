<?php

declare(strict_types=1);

/**
 * SmtpMailer conversation harness driver (P2.2 review item 3 support
 * tooling — dev only). Usage:
 *
 *   php tools/server/smtp-harness/run-scenario.php <env-file>
 *
 * The env file needs the DB_* keys (Config::fromEnvFile insists on
 * them) plus MAIL_TRANSPORT=smtp / SMTP_HOST / SMTP_PORT / SMTP_USER /
 * SMTP_PASS / MAIL_FROM pointing at the fake server. See README.md in
 * this directory for the three scenarios and their expected evidence.
 */

require_once dirname(__DIR__, 3) . '/src/server/bootstrap.php';

use StringTab\Server\Config;
use StringTab\Server\MailDeliveryException;
use StringTab\Server\SmtpMailer;

$config = Config::fromEnvFile($argv[1]);
$mailer = new SmtpMailer($config);

try {
    // Body deliberately contains a line starting with '.' — the old
    // whole-blob-only stuffing would truncate the message there; the
    // per-line stuffing must carry it through.
    $mailer->send(
        'recipient@example.com',
        'P2.2 review harness',
        "verified TLS body\n.leading-dot line must survive stuffing\n",
    );
    echo "SEND_OK\n";
} catch (MailDeliveryException $exception) {
    echo 'REFUSED: ', $exception->getMessage(), "\n";
}