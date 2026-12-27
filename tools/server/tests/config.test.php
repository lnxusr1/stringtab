<?php

declare(strict_types=1);

use StringTab\Server\Config;
use StringTab\Server\ConfigException;

/** Write a throwaway .env file; returns its path. */
function writeTempEnv(string $contents): string
{
    $path = tempnam(sys_get_temp_dir(), 'st-env-');
    file_put_contents($path, $contents);

    return $path;
}

$baseEnv = <<<'ENV'
# comment line
DB_HOST=127.0.0.1
DB_NAME=music_creator_test
DB_USER=st_test
DB_PASS='secret-with-#-hash'
SMTP_PASS="ExamplePassword"
MAIL_FROM="Example <example@gmail.com>"
ENV;

test('test_config_parses_env_file_with_comments_and_quotes', static function () use ($baseEnv): void {
    // GIVEN an env file with comments, quoted values (including a '#'
    // inside a password — inline comments are NOT a thing here):
    $path = writeTempEnv($baseEnv);

    try {
        // WHEN the config is loaded from that file (process env cleared):
        $config = withEnv(
            ['DB_HOST' => false, 'DB_NAME' => false, 'DB_USER' => false, 'DB_PASS' => false,
                'MAIL_TRANSPORT' => false, 'SMTP_HOST' => false, 'SMTP_USER' => false,
                'SMTP_PASS' => false, 'MAIL_FROM' => false, 'SESSION_LIFETIME_MINUTES' => false,
                'VERIFY_TOKEN_TTL_HOURS' => false, 'RESET_TOKEN_TTL_MINUTES' => false,
                'MAX_SONGS_PER_ACCOUNT' => false, 'MAX_DOCUMENT_BYTES' => false,
                'SERVER_PORT' => false, 'SESSION_COOKIE_SECURE' => false],
            static fn (): Config => Config::fromEnvFile($path),
        );

        // THEN values are parsed correctly, quotes stripped, secrets intact:
        Assert::eq('127.0.0.1', $config->dbHost, 'dbHost parsed');
        Assert::eq('music_creator_test', $config->dbName, 'dbName parsed');
        Assert::eq('secret-with-#-hash', $config->dbPass, 'quoted password kept whole');
        Assert::eq('ExamplePassword', $config->smtpPass, 'double-quoted SMTP_PASS stripped');
    } finally {
        unlink($path);
    }
});

test('test_config_with_missing_required_var_fails_loudly', static function (): void {
    // GIVEN an env file missing DB_PASS (and no process-env fallback):
    $path = writeTempEnv("DB_HOST=127.0.0.1\nDB_NAME=music_creator_test\nDB_USER=st_test\n");

    try {
        // WHEN the config is loaded,
        // THEN it fails loudly, naming only the missing key (no secrets):
        Assert::throws(
            ConfigException::class,
            static fn () => withEnv(['DB_PASS' => false], static fn () => Config::fromEnvFile($path)),
            'missing DB_PASS throws ConfigException',
        );
    } finally {
        unlink($path);
    }
});

test('test_config_with_empty_db_pass_fails_loudly', static function (): void {
    // GIVEN an env file where DB_PASS is present but EMPTY (the key-passes
    // the required-key check, but the value is a misconfiguration):
    $path = writeTempEnv("DB_HOST=127.0.0.1\nDB_NAME=music_creator_test\nDB_USER=st_test\nDB_PASS=\n");

    try {
        // WHEN the config is loaded,
        // THEN it fails loudly, naming the key only (never a value):
        Assert::throws(
            ConfigException::class,
            static fn () => withEnv(['DB_PASS' => false], static fn () => Config::fromEnvFile($path)),
            'empty DB_PASS throws ConfigException',
        );
    } finally {
        unlink($path);
    }
});

test('test_config_defaults_match_env_example', static function (): void {
    // GIVEN only the required DB vars:
    $path = writeTempEnv("DB_HOST=127.0.0.1\nDB_NAME=music_creator_test\nDB_USER=st_test\nDB_PASS=x\n");

    try {
        // WHEN loaded,
        // THEN every documented default matches .env.example / docs/mock-server.md:
        $config = withEnv(
            ['MAIL_TRANSPORT' => false, 'SESSION_LIFETIME_MINUTES' => false,
                'VERIFY_TOKEN_TTL_HOURS' => false, 'RESET_TOKEN_TTL_MINUTES' => false,
                'MAX_SONGS_PER_ACCOUNT' => false, 'MAX_DOCUMENT_BYTES' => false,
                'SERVER_PORT' => false, 'APP_URL' => false],
            static fn (): Config => Config::fromEnvFile($path),
        );

        Assert::eq('log', $config->mailTransport, 'MAIL_TRANSPORT defaults to log');
        Assert::eq(120, $config->sessionLifetimeMinutes, 'session lifetime default');
        Assert::eq(30, $config->rememberMeDays, 'remember-me default');
        Assert::eq(48, $config->verifyTokenTtlHours, 'verify TTL default');
        Assert::eq(60, $config->resetTokenTtlMinutes, 'reset TTL default');
        Assert::eq(500, $config->maxSongsPerAccount, 'song cap default (02 Q7)');
        Assert::eq(2097152, $config->maxDocumentBytes, 'document cap default (02 Q7)');
        Assert::eq(8788, $config->serverPort, 'dev port does not collide with the mock (8787)');
        Assert::eq('http://localhost:8788', $config->appUrl, 'default APP_URL follows the default SERVER_PORT');
        Assert::eq(false, $config->sessionCookieSecure, 'Secure cookie off by default (plain-http dev)');
    } finally {
        unlink($path);
    }
});

test('test_config_with_invalid_mail_transport_throws', static function () use ($baseEnv): void {
    // GIVEN MAIL_TRANSPORT=carrier-pigeon:
    $path = writeTempEnv($baseEnv . "\nMAIL_TRANSPORT=carrier-pigeon\n");

    try {
        // WHEN loaded, THEN it refuses (02: transport is log|smtp only):
        Assert::throws(
            ConfigException::class,
            static fn () => Config::fromEnvFile($path),
            'invalid MAIL_TRANSPORT throws',
        );
    } finally {
        unlink($path);
    }
});

test('test_config_process_env_overrides_file_values', static function () use ($baseEnv): void {
    // GIVEN a .env value AND a real environment variable for the same key:
    $path = writeTempEnv($baseEnv);

    try {
        // WHEN loaded, THEN the process environment wins (CI/smoke story):
        $config = withEnv(['DB_HOST' => 'env-override.example'], static fn (): Config => Config::fromEnvFile($path));

        Assert::eq('env-override.example', $config->dbHost, 'process env overrides .env');
    } finally {
        unlink($path);
    }
});

test('test_config_redacted_array_masks_secrets', static function () use ($baseEnv): void {
    // GIVEN a fully configured config:
    $path = writeTempEnv($baseEnv);

    try {
        $config = withEnv(
            ['DB_HOST' => false, 'DB_NAME' => false, 'DB_USER' => false, 'DB_PASS' => false,
                'SMTP_PASS' => false, 'MAIL_TRANSPORT' => false],
            static fn (): Config => Config::fromEnvFile($path),
        );

        // THEN redactedArray() (log-safe by 02 §Backend) masks both secrets
        // and keeps everything else visible:
        $redacted = $config->redactedArray();

        Assert::eq('***', $redacted['DB_PASS'], 'DB_PASS masked');
        Assert::eq('***', $redacted['SMTP_PASS'], 'SMTP_PASS masked');
        Assert::eq('music_creator_test', $redacted['DB_NAME'], 'non-secret values stay visible');
    } finally {
        unlink($path);
    }
});

test('test_config_default_app_url_follows_server_port_override', static function (): void {
    // GIVEN a server configured to run on a NON-default port and no
    // explicit APP_URL (the owner-reported confusion: the old hardcoded
    // default mailed links pointing at 8788 regardless of the port):
    $path = writeTempEnv("DB_HOST=127.0.0.1\nDB_NAME=music_creator_test\nDB_USER=st_test\nDB_PASS=x\nSERVER_PORT=8791\n");

    try {
        // WHEN loaded,
        // THEN the default APP_URL derives from SERVER_PORT:
        $config = withEnv(
            ['APP_URL' => false, 'SERVER_PORT' => false],
            static fn (): Config => Config::fromEnvFile($path),
        );

        Assert::eq(8791, $config->serverPort, 'SERVER_PORT override parsed');
        Assert::eq(
            'http://localhost:8791',
            $config->appUrl,
            'default APP_URL follows the SERVER_PORT override',
        );
    } finally {
        unlink($path);
    }
});

test('test_config_explicit_app_url_wins_over_server_port_derivation', static function () use ($baseEnv): void {
    // GIVEN BOTH an explicit APP_URL (production public origin, trailing
    // slash included) AND a SERVER_PORT that differs from it:
    $path = writeTempEnv(
        $baseEnv . "\nAPP_URL=https://tabs.example.com/\nSERVER_PORT=8791\n",
    );

    try {
        // WHEN loaded,
        // THEN the explicit APP_URL wins (trailing slash still trimmed):
        $config = withEnv(
            ['APP_URL' => false, 'SERVER_PORT' => false],
            static fn (): Config => Config::fromEnvFile($path),
        );

        Assert::eq(
            'https://tabs.example.com',
            $config->appUrl,
            'explicit APP_URL beats the SERVER_PORT-derived default',
        );
        Assert::eq(8791, $config->serverPort, 'SERVER_PORT still parsed alongside');
    } finally {
        unlink($path);
    }
});

test('test_config_with_empty_app_url_falls_back_to_derived_default', static function (): void {
    // GIVEN an env file where APP_URL is present but EMPTY (an
    // uncommented placeholder line): `??` does NOT coalesce an
    // explicitly empty value, and the old rtrim() would hand the
    // mailer a hostless appUrl — mailed links like
    // "/#/verify?token=..." that no mail client can resolve:
    $path = writeTempEnv("DB_HOST=127.0.0.1\nDB_NAME=music_creator_test\nDB_USER=st_test\nDB_PASS=x\nAPP_URL=\nSERVER_PORT=8791\n");

    try {
        // WHEN loaded,
        // THEN the blank falls back to the SERVER_PORT-derived default
        // (the optional-key convention: empty value = unset):
        $config = withEnv(
            ['APP_URL' => false, 'SERVER_PORT' => false],
            static fn (): Config => Config::fromEnvFile($path),
        );

        Assert::eq('http://localhost:8791', $config->appUrl, 'empty APP_URL falls back to the derived default');
    } finally {
        unlink($path);
    }
});

test('test_config_with_empty_app_url_in_process_env_falls_back_to_derived_default', static function (): void {
    // GIVEN APP_URL as an EMPTY PROCESS-ENV value (the second blank
    // channel — getenv() returning '' is not "unset", it wins over
    // the file with an empty string):
    $path = writeTempEnv("DB_HOST=127.0.0.1\nDB_NAME=music_creator_test\nDB_USER=st_test\nDB_PASS=x\nSERVER_PORT=8791\n");

    try {
        // WHEN loaded,
        // THEN the blank still falls back to the derived default:
        $config = withEnv(
            ['APP_URL' => '', 'SERVER_PORT' => false],
            static fn (): Config => Config::fromEnvFile($path),
        );

        Assert::eq('http://localhost:8791', $config->appUrl, 'process-env empty APP_URL falls back too');
    } finally {
        unlink($path);
    }
});

test('test_config_with_slash_only_app_url_falls_back_to_derived_default', static function (): void {
    // GIVEN APP_URL=/ — rtrim() collapses it to the same blank, so
    // the hostless-link failure has TWO entrances (empty value AND
    // slash-only value):
    $path = writeTempEnv("DB_HOST=127.0.0.1\nDB_NAME=music_creator_test\nDB_USER=st_test\nDB_PASS=x\nAPP_URL=/\nSERVER_PORT=8791\n");

    try {
        // WHEN loaded,
        // THEN the collapsed blank falls back to the derived default:
        $config = withEnv(
            ['APP_URL' => false, 'SERVER_PORT' => false],
            static fn (): Config => Config::fromEnvFile($path),
        );

        Assert::eq('http://localhost:8791', $config->appUrl, 'slash-only APP_URL falls back to the derived default');
    } finally {
        unlink($path);
    }
});

test('test_config_with_out_of_range_server_port_throws', static function (): void {
    // GIVEN SERVER_PORT=99999 — positiveInt() alone accepts it, and
    // appUrl now derives from the port, so an out-of-range value
    // would fail opaquely at bind time instead of at boot:
    $path = writeTempEnv("DB_HOST=127.0.0.1\nDB_NAME=music_creator_test\nDB_USER=st_test\nDB_PASS=x\nSERVER_PORT=99999\n");

    try {
        // WHEN loaded,
        // THEN it fails loudly, naming the key (never the value —
        // same hygiene as every other ConfigException):
        Assert::throws(
            ConfigException::class,
            static fn () => withEnv(['SERVER_PORT' => false], static fn () => Config::fromEnvFile($path)),
            'out-of-range SERVER_PORT throws ConfigException',
        );
    } finally {
        unlink($path);
    }
});

test('test_config_with_max_tcp_port_accepted', static function (): void {
    // GIVEN SERVER_PORT=65535 (the exact upper bound of the TCP
    // range — the bound is exclusive of nothing; 65535 is valid):
    $path = writeTempEnv("DB_HOST=127.0.0.1\nDB_NAME=music_creator_test\nDB_USER=st_test\nDB_PASS=x\nSERVER_PORT=65535\n");

    try {
        // WHEN loaded,
        // THEN the boundary value passes and the derived default
        // follows it:
        $config = withEnv(
            ['SERVER_PORT' => false, 'APP_URL' => false],
            static fn (): Config => Config::fromEnvFile($path),
        );

        Assert::eq(65535, $config->serverPort, 'TCP upper bound accepted');
        Assert::eq('http://localhost:65535', $config->appUrl, 'derived APP_URL follows the boundary port');
    } finally {
        unlink($path);
    }
});
