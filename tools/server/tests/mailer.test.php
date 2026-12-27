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
 * are built in AuthMailer: the USER-FACING body is plain-text prose for
 * a real recipient, and the LOG CAPTURE keeps the one-line marker shape
 * the test tooling greps. These tests pin both representations (and
 * subject), plus the LogMailer capture line.
 */

/** Capturing Mailer (the Mailer contract — test seam, no sockets). */
final class CapturingMailer implements Mailer
{
    /** @var list<array{to: string, subject: string, body: string, logCapture: string}> */
    public array $sent = [];

    public function send(
        string $to,
        string $subject,
        string $body,
        string $logCapture,
    ): void {
        $this->sent[] = [
            'to' => $to,
            'subject' => $subject,
            'body' => $body,
            'logCapture' => $logCapture,
        ];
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
    // THEN the USER-FACING body is plain-text prose carrying the
    // #/verify?token= landing link on its own line (the old shape was
    // the bare 'verify-link:' marker line — fine for the parsers, not
    // for a real recipient), and the LOG CAPTURE keeps the parsers'
    // 'verify-link' + 'token=<hex>' marker contract:
    $authMailer->sendVerification('someone@example.com', $rawToken);

    $expectedBody =
        "Hi,\n\n"
        . "Welcome to StringTab! Please confirm your email address by opening the link below:\n\n"
        . "http://localhost:8791/#/verify?token=$rawToken\n\n"
        . "The link works once and expires in 48 hours.\n\n"
        . "If you didn't create a StringTab account, you can safely ignore this email.\n\n"
        . "— The StringTab team";

    Assert::eq(1, count($mailer->sent), 'exactly one message sent');
    Assert::eq(
        $expectedBody,
        $mailer->sent[0]['body'],
        'verification body shape (user-facing prose, SPA landing route, derived APP_URL)',
    );
    Assert::eq(
        "verify-link: http://localhost:8791/#/verify?token=$rawToken (single use, TTL 48h)",
        $mailer->sent[0]['logCapture'],
        'log capture shape (the parsers\' contract line)',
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
    // THEN the USER-FACING body is plain-text prose carrying the
    // #/reset?token= landing link (the old shape had NO url at all —
    // just the bare token + a POST description the user was expected
    // to act on manually), and the LOG CAPTURE keeps the marker shape:
    $authMailer->sendPasswordReset('someone@example.com', $rawToken);

    $expectedBody =
        "Hi,\n\n"
        . "We received a request to reset your StringTab password. Open the link below to choose a new password:\n\n"
        . "https://tabs.example.com/#/reset?token=$rawToken\n\n"
        . "The link works once and expires in 60 minutes.\n\n"
        . "If you didn't request a password reset, you can safely ignore this email — your password will not change.\n\n"
        . "— The StringTab team";

    Assert::eq(1, count($mailer->sent), 'exactly one message sent');
    Assert::eq(
        $expectedBody,
        $mailer->sent[0]['body'],
        'reset body shape (user-facing prose, SPA landing route, explicit APP_URL)',
    );
    Assert::eq(
        "reset-link: https://tabs.example.com/#/reset?token=$rawToken (single use, TTL 60min)",
        $mailer->sent[0]['logCapture'],
        'log capture shape (the parsers\' contract line)',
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
