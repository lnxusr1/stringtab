<?php

declare(strict_types=1);

use StringTab\Server\AuthMailer;
use StringTab\Server\Config;
use StringTab\Server\LogMailer;
use StringTab\Server\Mailer;

/**
 * Mail link shapes (post-v0.3.0 owner fix): BOTH transactional links
 * are SPA landing routes (#/verify?token= / #/reset?token=) so a browser
 * click lands on the friendly view instead of raw API JSON. The bodies
 * are built in AuthMailer and delivered unchanged by BOTH transports
 * (LogMailer / SmtpMailer) — these tests pin the shapes both transports
 * produce, plus the LogMailer capture line the test tooling greps.
 */

/** Capturing Mailer (the Mailer contract — test seam, no sockets). */
final class CapturingMailer implements Mailer
{
    /** @var list<array{to: string, subject: string, body: string}> */
    public array $sent = [];

    public function send(string $to, string $subject, string $body): void
    {
        $this->sent[] = ['to' => $to, 'subject' => $subject, 'body' => $body];
    }
}

/** Config from a throwaway env file (process env cleared for the keys
 *  under test — the config.test.php pattern; file-local on purpose:
 *  run.php loads test files alphabetically, so a later file must not
 *  depend on an earlier file's helpers). */
function mailerTestConfig(string $extraEnv): Config
{
    $path = tempnam(sys_get_temp_dir(), 'st-mailer-env-');
    file_put_contents(
        $path,
        "DB_HOST=127.0.0.1\nDB_NAME=music_creator_test\nDB_USER=st_test\nDB_PASS=x\n"
        . $extraEnv,
    );

    try {
        return withEnv(
            ['APP_URL' => false, 'SERVER_PORT' => false, 'MAIL_TRANSPORT' => false],
            static fn (): Config => Config::fromEnvFile($path),
        );
    } finally {
        unlink($path);
    }
}

test('test_auth_mailer_verification_link_is_the_spa_landing_route', static function (): void {
    // GIVEN the mailer chain with a config whose APP_URL is DERIVED
    // from SERVER_PORT (no explicit APP_URL — the port-follows default):
    $config = mailerTestConfig("SERVER_PORT=8791\n");
    $mailer = new CapturingMailer();
    $authMailer = new AuthMailer($mailer, $config);
    $rawToken = str_repeat('ab', 32);

    // WHEN a verification mail goes out,
    // THEN the body carries the #/verify?token= landing link (the old
    // shape pointed at the raw API endpoint — a browser click showed
    // bare JSON) and the parsers' 'verify-link' + 'token=<hex>' markers
    // still hold:
    $authMailer->sendVerification('someone@example.com', $rawToken);

    Assert::eq(1, count($mailer->sent), 'exactly one message sent');
    Assert::eq(
        "verify-link: http://localhost:8791/#/verify?token=$rawToken (single use, TTL 48h)",
        $mailer->sent[0]['body'],
        'verification body shape (SPA landing route, derived APP_URL)',
    );
    Assert::eq(
        'Verify your StringTab account',
        $mailer->sent[0]['subject'],
        'subject unchanged',
    );
});

test('test_auth_mailer_reset_link_is_the_spa_landing_route', static function (): void {
    // GIVEN a config with an EXPLICIT APP_URL (production-style origin —
    // the explicit value still wins over the derived default):
    $config = mailerTestConfig("APP_URL=https://tabs.example.com\n");
    $mailer = new CapturingMailer();
    $authMailer = new AuthMailer($mailer, $config);
    $rawToken = str_repeat('cd', 32);

    // WHEN a password-reset mail goes out,
    // THEN the body carries the #/reset?token= landing link (the old
    // shape had NO url at all — just the bare token + a POST
    // description the user was expected to act on manually):
    $authMailer->sendPasswordReset('someone@example.com', $rawToken);

    Assert::eq(1, count($mailer->sent), 'exactly one message sent');
    Assert::eq(
        "reset-link: https://tabs.example.com/#/reset?token=$rawToken (single use, TTL 60min)",
        $mailer->sent[0]['body'],
        'reset body shape (SPA landing route, explicit APP_URL)',
    );
    Assert::eq(
        'Reset your StringTab password',
        $mailer->sent[0]['subject'],
        'subject unchanged',
    );
});

test('test_log_mailer_capture_line_carries_the_landing_link_single_line', static function (): void {
    // GIVEN the REAL LogMailer transport writing to a redirected
    // error_log sink, with a SERVER_PORT-derived APP_URL:
    $config = mailerTestConfig("SERVER_PORT=8791\n");
    $authMailer = new AuthMailer(new LogMailer(), $config);
    $rawToken = str_repeat('ef', 32);

    // WHEN both mails go through it,
    $contents = withCapturedErrorLog(static function () use ($authMailer, $rawToken): void {
        $authMailer->sendVerification('cap@example.com', $rawToken);
        $authMailer->sendPasswordReset('cap@example.com', $rawToken);
    });

    // THEN each capture is ONE line (a wrapped message would split the
    // link — the suite greps single lines) carrying the landing route,
    // and the parsers' token pattern extracts the raw token:
    $lines = array_values(
        array_filter(
            explode("\n", $contents),
            static fn (string $line): bool => str_contains($line, '[stringtab-mail]'),
        ),
    );
    Assert::eq(2, count($lines), 'both captures landed, one line each');

    Assert::true(
        preg_match(
            '~verify-link: http://localhost:8791/#/verify\?token=([0-9a-f]+) \(~',
            $lines[0],
            $verifyMatches,
        ) === 1 && $verifyMatches[1] === $rawToken,
        'verify capture: landing link + parser-extractable token',
    );
    Assert::true(
        str_contains(
            $lines[1],
            "reset-link: http://localhost:8791/#/reset?token=$rawToken (single use, TTL 60min)",
        ),
        'reset capture: landing link',
    );
});
