<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Typed application configuration (02 §Backend: configuration via the
 * root `.env` file, gitignored; `.env.example` tracked and documented).
 *
 * Precedence: real process environment wins over the `.env` file, so
 * `env DB_USER=... php tools/server/migrate.php` can override without
 * editing files (useful in CI/smoke contexts).
 *
 * Required keys (fail loudly when missing): DB_HOST, DB_NAME, DB_USER,
 * DB_PASS — DB_PASS must additionally be non-empty: an accidentally
 * blank password is a misconfiguration, and letting it through turns a
 * clear startup error into a confusing PDO auth failure. Everything else
 * has a documented default matching `.env.example` / docs/mock-server.md.
 * MAIL_TRANSPORT=smtp additionally requires the SMTP_* block — the relay
 * configuration is only validated when it is actually going to be used
 * (mail sending lands in P2.2).
 *
 * No secret value may ever reach a log line, an exception message, or
 * redactedArray() output — only key names and non-secret values.
 */
final class Config
{
    /** Keys that must be present (from .env or the process environment). */
    public const REQUIRED_KEYS = ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASS'];

    /** Keys validated as "set when MAIL_TRANSPORT=smtp" (mail is P2.2). */
    public const SMTP_REQUIRED_KEYS = [
        'SMTP_HOST',
        'SMTP_USER',
        'SMTP_PASS',
        'MAIL_FROM',
    ];

    /** Keys whose values are secrets and must never be echoed. */
    public const SECRET_KEYS = ['DB_PASS', 'SMTP_PASS'];

    public function __construct(
        public readonly string $dbHost,
        public readonly int $dbPort,
        public readonly string $dbName,
        public readonly string $dbUser,
        public readonly string $dbPass,
        public readonly string $mailTransport,
        public readonly string $smtpHost,
        public readonly int $smtpPort,
        public readonly string $smtpUser,
        public readonly string $smtpPass,
        public readonly string $mailFrom,
        public readonly string $sessionName,
        public readonly int $sessionLifetimeMinutes,
        public readonly int $rememberMeDays,
        public readonly int $verifyTokenTtlHours,
        public readonly int $resetTokenTtlMinutes,
        public readonly int $maxSongsPerAccount,
        public readonly int $maxDocumentBytes,
        public readonly int $authRateLimitPerMin,
        /** P3.5 (02 Q7): per-IP limit on ALL /api/public/* requests,
         *  authenticated or not (the learn + viewer-tef endpoints). */
        public readonly int $publicRateLimitPerMin,
        /** P3.5 (02 Q7): per-IP limit on the share-target lookup step
         *  (username resolution inside POST /api/songs/{id}/share) —
         *  its own bucket, outside the auth and public scopes. */
        public readonly int $shareLookupRateLimitPerMin,
        /** P3.5: the node binary the viewer-.tef export bridge runs
         *  (the canonical 04 serializer is TypeScript — see
         *  TefExportBridge). Default 'node' — PATH lookup. */
        public readonly string $tefExportNodeBin,
        public readonly string $appUrl,
        public readonly int $serverPort,
        public readonly bool $sessionCookieSecure,
        /** @var list<string> */
        public readonly array $reservedUsernamesExtra,
        /** @var list<string> extra Origin values accepted by the CSRF check (ALLOWED_ORIGINS, e.g. a separately-served dev frontend) */
        public readonly array $allowedOrigins,
    ) {
    }

    /**
     * Build the config from the repo `.env` file (default) overlaid with
     * the real process environment.
     *
     * @throws ConfigException when a required key is missing or a value is
     *                         out of range. The message names keys only.
     */
    public static function fromEnvFile(?string $path = null): self
    {
        $path ??= REPO_ROOT . '/.env';
        $fileValues = is_file($path) ? self::parseEnvFile($path) : [];
        $values = array_merge($fileValues, self::processEnvironment());

        $missing = array_values(
            array_diff(self::REQUIRED_KEYS, array_keys($values)),
        );
        if ($missing !== []) {
            throw new ConfigException(
                'missing required configuration variable(s): '
                . implode(', ', $missing)
                . ' — copy .env.example to .env and fill in the values'
                . ' (file looked for: ' . $path . ')',
            );
        }

        return self::fromValues($values);
    }

    /**
     * Parse a KEY=VALUE env file: `#` comments and blank lines skipped,
     * one layer of matching single/double quotes stripped, `export `
     * prefix tolerated. Inline comments are NOT stripped (a `#` inside a
     * password is legitimate) — .env lines are whole-value or nothing.
     *
     * @return array<string, string>
     */
    private static function parseEnvFile(string $path): array
    {
        $contents = file_get_contents($path);
        if ($contents === false) {
            throw new ConfigException("cannot read env file: $path");
        }

        $values = [];
        $lines = preg_split('/\R/', $contents) ?: [];
        foreach ($lines as $line) {
            $trimmed = trim($line);
            if ($trimmed === '' || str_starts_with($trimmed, '#')) {
                continue;
            }
            if (str_starts_with($trimmed, 'export ')) {
                $trimmed = trim(substr($trimmed, strlen('export ')));
            }
            $separator = strpos($trimmed, '=');
            if ($separator === false) {
                continue; // not a KEY=VALUE line — ignore, not our business
            }
            $key = trim(substr($trimmed, 0, $separator));
            $value = trim(substr($trimmed, $separator + 1));
            if ($key === '') {
                continue;
            }
            if (strlen($value) >= 2
                && (($value[0] === '"' && str_ends_with($value, '"'))
                    || ($value[0] === "'" && str_ends_with($value, "'")))
            ) {
                $value = substr($value, 1, -1);
            }
            $values[$key] = $value;
        }

        return $values;
    }

    /**
     * The subset of the process environment we know about. getenv()
     * returning false (unset) must not overwrite a .env value with "".
     *
     * @return array<string, string>
     */
    private static function processEnvironment(): array
    {
        $knownKeys = [
            ...self::REQUIRED_KEYS,
            'DB_PORT',
            'MAIL_TRANSPORT',
            ...self::SMTP_REQUIRED_KEYS,
            'SMTP_PORT',
            'SESSION_NAME',
            'SESSION_LIFETIME_MINUTES',
            'REMEMBER_ME_DAYS',
            'VERIFY_TOKEN_TTL_HOURS',
            'RESET_TOKEN_TTL_MINUTES',
            'MAX_SONGS_PER_ACCOUNT',
            'MAX_DOCUMENT_BYTES',
            'AUTH_RATE_LIMIT_PER_MIN',
            'PUBLIC_RATE_LIMIT_PER_MIN',
            'SHARE_LOOKUP_RATE_LIMIT_PER_MIN',
            'TEF_EXPORT_NODE_BIN',
            'APP_URL',
            'SERVER_PORT',
            'SESSION_COOKIE_SECURE',
            'RESERVED_USERNAMES_EXTRA',
            'ALLOWED_ORIGINS',
        ];

        $values = [];
        foreach ($knownKeys as $key) {
            $raw = getenv($key);
            if ($raw !== false) {
                $values[$key] = $raw;
            }
        }

        return $values;
    }

    /**
     * @param array<string, string> $values
     *
     * @throws ConfigException
     */
    private static function fromValues(array $values): self
    {
        $mailTransport = strtolower(
            trim($values['MAIL_TRANSPORT'] ?? 'log'),
        );
        if (!in_array($mailTransport, ['log', 'smtp'], true)) {
            throw new ConfigException(
                "MAIL_TRANSPORT must be 'log' or 'smtp', got '$mailTransport'",
            );
        }
        if ($mailTransport === 'smtp') {
            $missingSmtp = array_values(
                array_diff(self::SMTP_REQUIRED_KEYS, array_keys($values)),
            );
            if ($missingSmtp !== []) {
                throw new ConfigException(
                    'MAIL_TRANSPORT=smtp requires variable(s): '
                    . implode(', ', $missingSmtp),
                );
            }
        }

        $dbName = (string) $values['DB_NAME'];
        if (!preg_match('/^[A-Za-z0-9_\-]+$/', $dbName)) {
            throw new ConfigException(
                'DB_NAME contains unsupported characters (expected'
                . ' [A-Za-z0-9_-] — it goes into the DSN verbatim)',
            );
        }

        // The required-key check only proves DB_PASS is PRESENT; an empty
        // value ("DB_PASS=") sails through it and fails later as an
        // opaque PDO auth error. Name the key, never the (empty) value.
        if ((string) $values['DB_PASS'] === '') {
            throw new ConfigException(
                'DB_PASS must not be empty — set it to your database'
                . ' password in .env (or the process environment)',
            );
        }

        $cookieSecureRaw = $values['SESSION_COOKIE_SECURE'] ?? '0';
        if (!in_array($cookieSecureRaw, ['0', '1'], true)) {
            throw new ConfigException(
                "SESSION_COOKIE_SECURE must be 0 or 1, got '$cookieSecureRaw'",
            );
        }

        $splitList = static fn (string $raw): array => array_values(
            array_filter(
                array_map('trim', explode(',', $raw)),
                static fn (string $entry): bool => $entry !== '',
            ),
        );
        $reservedExtra = $splitList($values['RESERVED_USERNAMES_EXTRA'] ?? '');
        $allowedOrigins = $splitList($values['ALLOWED_ORIGINS'] ?? '');

        // Resolved BEFORE appUrl on purpose: the default APP_URL derives
        // from the port the server ACTUALLY runs on (owner-reported
        // confusion — a server on 8791 mailed links pointing at a
        // hardcoded 8788). Range-bounded like any TCP port: appUrl
        // derives from it, and an out-of-range port would otherwise
        // fail opaquely at bind time.
        $serverPort = self::tcpPort($values, 'SERVER_PORT', 8788);
        // An explicit APP_URL still wins — production hosts set the real
        // public origin there; the derived default is the dev convenience.
        // `??` does NOT coalesce an explicitly EMPTY value ("APP_URL="
        // in the file or the process env), and rtrim() collapses
        // APP_URL=/ to the same blank — either way the mailed link
        // becomes a hostless "/#/verify?token=..." that no mail client
        // can resolve. A blank falls back to the derived default — the
        // same treatment every other optional key gets (positiveInt()
        // and nonEmptyString() read an empty value as unset).
        $appUrlRaw = rtrim(trim($values['APP_URL'] ?? ''), '/');
        $appUrl = $appUrlRaw !== ''
            ? $appUrlRaw
            : "http://localhost:$serverPort";

        return new self(
            dbHost: (string) $values['DB_HOST'],
            dbPort: self::positiveInt($values, 'DB_PORT', 3306),
            dbName: $dbName,
            dbUser: (string) $values['DB_USER'],
            dbPass: (string) $values['DB_PASS'],
            mailTransport: $mailTransport,
            smtpHost: (string) ($values['SMTP_HOST'] ?? 'smtp.gmail.com'),
            smtpPort: self::tcpPort($values, 'SMTP_PORT', 587),
            smtpUser: (string) ($values['SMTP_USER'] ?? ''),
            smtpPass: (string) ($values['SMTP_PASS'] ?? ''),
            mailFrom: (string) ($values['MAIL_FROM'] ?? ''),
            sessionName: (string) ($values['SESSION_NAME'] ?? 'stringtab_session'),
            sessionLifetimeMinutes: self::positiveInt(
                $values,
                'SESSION_LIFETIME_MINUTES',
                120,
            ),
            rememberMeDays: self::positiveInt($values, 'REMEMBER_ME_DAYS', 30),
            verifyTokenTtlHours: self::positiveInt(
                $values,
                'VERIFY_TOKEN_TTL_HOURS',
                48,
            ),
            resetTokenTtlMinutes: self::positiveInt(
                $values,
                'RESET_TOKEN_TTL_MINUTES',
                60,
            ),
            maxSongsPerAccount: self::positiveInt(
                $values,
                'MAX_SONGS_PER_ACCOUNT',
                500,
            ),
            maxDocumentBytes: self::positiveInt(
                $values,
                'MAX_DOCUMENT_BYTES',
                2097152,
            ),
            authRateLimitPerMin: self::positiveInt(
                $values,
                'AUTH_RATE_LIMIT_PER_MIN',
                10,
            ),
            // 02 Q7 defaults: public-endpoint bucket 60/min/IP, the
            // share-lookup step 30/min/IP (its own bucket — an
            // authenticated owner probing usernames via user_not_found
            // stays rate-limited; accepted residual, same framing as
            // the registration probe).
            publicRateLimitPerMin: self::positiveInt(
                $values,
                'PUBLIC_RATE_LIMIT_PER_MIN',
                60,
            ),
            shareLookupRateLimitPerMin: self::positiveInt(
                $values,
                'SHARE_LOOKUP_RATE_LIMIT_PER_MIN',
                30,
            ),
            tefExportNodeBin: self::nonEmptyString(
                $values,
                'TEF_EXPORT_NODE_BIN',
                'node',
            ),
            appUrl: $appUrl,
            serverPort: $serverPort,
            sessionCookieSecure: $cookieSecureRaw === '1',
            reservedUsernamesExtra: $reservedExtra,
            allowedOrigins: $allowedOrigins,
        );
    }

    /**
     * An integer bound to the valid TCP port range (1-65535).
     * positiveInt() alone accepts 99999 — an out-of-range port fails
     * opaquely later (SMTP: first send — P2.2 review item 3; SERVER_PORT:
     * bind/boot, and appUrl derives from it), so bound it here instead.
     * Note: ports OTHER than 465/587 are allowed for SMTP —
     * SmtpMailer::secureTransport() refuses cleartext AUTH on them
     * unless the server advertises STARTTLS — so legitimate relays on
     * 2525 &c. keep working.
     *
     * @param array<string, string> $values
     *
     * @throws ConfigException
     */
    private static function tcpPort(
        array $values,
        string $key,
        int $fallback,
    ): int {
        $port = self::positiveInt($values, $key, $fallback);
        if ($port > 65535) {
            throw new ConfigException(
                "$key must be between 1 and 65535, got '$port'",
            );
        }

        return $port;
    }

    /**
     * @param array<string, string> $values
     *
     * @throws ConfigException
     */
    private static function positiveInt(
        array $values,
        string $key,
        int $fallback,
    ): int {
        $raw = trim($values[$key] ?? '');
        if ($raw === '') {
            return $fallback;
        }
        if (!preg_match('/^\d+$/', $raw) || (int) $raw === 0) {
            throw new ConfigException(
                "$key must be a positive integer, got '$raw'",
            );
        }

        return (int) $raw;
    }

    /**
     * A trimmed, non-empty string value (or the fallback). Used for
     * the node-binary path, where an empty/whitespace value would be
     * a meaningless program name.
     */
    private static function nonEmptyString(
        array $values,
        string $key,
        string $fallback,
    ): string {
        $raw = trim($values[$key] ?? '');

        return $raw === '' ? $fallback : $raw;
    }

    /**
     * Config as an array safe for logs and diagnostics: secret values are
     * replaced by a fixed mask (02 §Backend: no secrets in repo or logs).
     *
     * @return array<string, mixed>
     */
    public function redactedArray(): array
    {
        $raw = [
            'DB_HOST' => $this->dbHost,
            'DB_PORT' => $this->dbPort,
            'DB_NAME' => $this->dbName,
            'DB_USER' => $this->dbUser,
            'DB_PASS' => $this->dbPass,
            'MAIL_TRANSPORT' => $this->mailTransport,
            'SMTP_HOST' => $this->smtpHost,
            'SMTP_PORT' => $this->smtpPort,
            'SMTP_USER' => $this->smtpUser,
            'SMTP_PASS' => $this->smtpPass,
            'MAIL_FROM' => $this->mailFrom,
            'SESSION_NAME' => $this->sessionName,
            'SESSION_LIFETIME_MINUTES' => $this->sessionLifetimeMinutes,
            'REMEMBER_ME_DAYS' => $this->rememberMeDays,
            'VERIFY_TOKEN_TTL_HOURS' => $this->verifyTokenTtlHours,
            'RESET_TOKEN_TTL_MINUTES' => $this->resetTokenTtlMinutes,
            'MAX_SONGS_PER_ACCOUNT' => $this->maxSongsPerAccount,
            'MAX_DOCUMENT_BYTES' => $this->maxDocumentBytes,
            'AUTH_RATE_LIMIT_PER_MIN' => $this->authRateLimitPerMin,
            'PUBLIC_RATE_LIMIT_PER_MIN' => $this->publicRateLimitPerMin,
            'SHARE_LOOKUP_RATE_LIMIT_PER_MIN' =>
                $this->shareLookupRateLimitPerMin,
            'TEF_EXPORT_NODE_BIN' => $this->tefExportNodeBin,
            'APP_URL' => $this->appUrl,
            'SERVER_PORT' => $this->serverPort,
            'SESSION_COOKIE_SECURE' => $this->sessionCookieSecure ? '1' : '0',
            'RESERVED_USERNAMES_EXTRA' => $this->reservedUsernamesExtra,
            'ALLOWED_ORIGINS' => $this->allowedOrigins,
        ];
        foreach (self::SECRET_KEYS as $key) {
            if ($raw[$key] !== '') {
                $raw[$key] = '***';
            }
        }

        return $raw;
    }
}