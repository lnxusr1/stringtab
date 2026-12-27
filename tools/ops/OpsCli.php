<?php

declare(strict_types=1);

namespace StringTab\Ops;

use PDO;
use RuntimeException;

/**
 * Shared CLI plumbing for the StringTab ops tools (06 P4.2, FR-9.2).
 *
 * Deliberately NOT in the StringTab\Server namespace: the bootstrap
 * autoloader maps that prefix onto src/server/, and ops tooling lives
 * here under tools/ops/ (02 §repo layout — tooling outside the app).
 * ops.php require_once's this file explicitly; no autoloader magic.
 *
 * Exit-code contract (pinned by 06 P4.2 exit criteria and tested in
 * tools/server/tests/ops-cli.test.php):
 *   0 — success
 *   1 — operational failure (DB unreachable, file missing, dump error)
 *   2 — usage error (unknown flag, missing required flag) → usage text
 *
 * The repo convention (tools/server/migrate.php, purge-tokens.php) is
 * catch-Throwable-in-main + stderr + exit 1; this class adds the
 * usage-error half of that contract.
 */
final class OpsCli
{
    public const EXIT_OK = 0;
    public const EXIT_FAIL = 1;
    public const EXIT_USAGE = 2;

    /** Flags every command accepts (help short-circuits everything). */
    public const HELP_FLAGS = ['help', 'h'];

    private function __construct()
    {
    }

    /**
     * Parse CLI args against a flag spec.
     *
     * @param list<string> $args       raw args (argv slice, no program name)
     * @param list<string> $valueFlags flag names that consume the next arg
     *                                  (bare names — no leading dashes)
     * @param list<string> $boolFlags  flag names that stand alone
     *
     * @return array{flags: array<string, string|bool>, positional: list<string>}
     *
     * @throws UsageException on an unknown flag, a value flag missing its
     *         value, or a repeated flag (ambiguity is an ops hazard).
     */
    public static function parseArgs(array $args, array $valueFlags, array $boolFlags): array
    {
        $allowed = array_merge(
            array_map(static fn (string $f): string => '--' . $f, $valueFlags),
            array_map(static fn (string $f): string => '--' . $f, $boolFlags),
            array_map(static fn (string $f): string => '--' . $f, self::HELP_FLAGS),
            array_map(static fn (string $f): string => '-' . $f, self::HELP_FLAGS),
        );

        $flags = [];
        $positional = [];
        $count = count($args);

        for ($i = 0; $i < $count; $i++) {
            $arg = $args[$i];

            if (!str_starts_with($arg, '-')) {
                $positional[] = $arg;
                continue;
            }

            if (!in_array($arg, $allowed, true)) {
                // 06 P4.2 exit criterion: unknown flag → usage + exit 2.
                throw new UsageException('unknown flag: ' . $arg);
            }

            $name = ltrim($arg, '-');
            if (in_array($name, self::HELP_FLAGS, true)) {
                $flags['help'] = true;
                continue;
            }

            if (isset($flags[$name])) {
                throw new UsageException("flag {$arg} given more than once");
            }

            if (in_array($name, $valueFlags, true)) {
                if ($i + 1 >= $count || str_starts_with($args[$i + 1], '--')) {
                    throw new UsageException("flag {$arg} requires a value");
                }
                $flags[$name] = $args[++$i];
                continue;
            }

            $flags[$name] = true;
        }

        return ['flags' => $flags, 'positional' => $positional];
    }

    /**
     * Exactly one of --username / --email must be given (the two lookup
     * commands share this shape; 03: both columns are UNIQUE, so either
     * identifier resolves to at most one account).
     *
     * @param array<string, string|bool> $flags parsed flags
     *
     * @return array{0: string, 1: string} the field name ('username' or
     *         'email') and its value
     *
     * @throws UsageException when zero or both identifiers are given
     */
    public static function requireOneIdentifier(array $flags): array
    {
        $given = array_values(array_filter(
            ['username', 'email'],
            static fn (string $f): bool => isset($flags[$f]) && is_string($flags[$f]),
        ));

        if ($given === []) {
            throw new UsageException('one of --username / --email is required');
        }
        if (count($given) > 1) {
            throw new UsageException('--username and --email are mutually exclusive');
        }

        $field = $given[0];

        return [$field, (string) $flags[$field]];
    }

    /**
     * Per-account usage counts — the shared "blast radius" between
     * user-lookup (what the account holds) and account-delete (what
     * --yes commits to cascade; 03 SR-5). ONE definition of every
     * query so the two commands can never drift apart.
     *
     * Prepared statements only (02 Q5 house rule); every count is a
     * plain integer — safe to print and to paste into a support
     * ticket.
     *
     * @return array{songs: int, tombstoned: int, shares_granted: int, shares_received: int, sessions: int, tokens: int, tokens_pending: int}
     */
    public static function countUserRows(PDO $db, string $userId): array
    {
        $count = static function (string $sql) use ($db, $userId): int {
            $statement = $db->prepare($sql);
            $statement->execute(['id' => $userId]);

            return (int) $statement->fetchColumn();
        };

        return [
            'songs' => $count('SELECT COUNT(*) FROM songs WHERE user_id = :id'),
            'tombstoned' => $count(
                'SELECT COUNT(*) FROM songs WHERE user_id = :id AND deleted_at IS NOT NULL',
            ),
            // 03 SR-5: shares cascade BOTH ways on deletion — the
            // counts mirror the blast radius account-delete reports.
            'shares_granted' => $count(
                'SELECT COUNT(*) FROM shares s JOIN songs g ON g.id = s.song_id'
                . ' WHERE g.user_id = :id',
            ),
            'shares_received' => $count('SELECT COUNT(*) FROM shares WHERE grantee_user_id = :id'),
            'sessions' => $count('SELECT COUNT(*) FROM sessions WHERE user_id = :id'),
            'tokens' => $count('SELECT COUNT(*) FROM tokens WHERE user_id = :id'),
            'tokens_pending' => $count(
                'SELECT COUNT(*) FROM tokens WHERE user_id = :id'
                . ' AND consumed_at IS NULL AND expires_at > UTC_TIMESTAMP(3)',
            ),
        ];
    }

    /**
     * Mask an email address for terminal/log output (FR-9.2 "masked
     * PII"): keep the first local-part character and the TLD, mask
     * everything between. 'john.smith@corp.example.com' → 'j***@c***.com'.
     *
     * The username stays visible on purpose — it is the account's
     * public identifier (03: share URLs are /@username/slug), while
     * the email is the secret half (password-reset path, 05 FR-1.1.6).
     * Defensive on malformed input: anything without a single '@'
     * collapses to '***' rather than leaking a guess at the shape.
     */
    public static function maskEmail(string $email): string
    {
        $parts = explode('@', $email);
        if (count($parts) !== 2 || $parts[0] === '' || $parts[1] === '') {
            return '***';
        }

        [$local, $domain] = $parts;
        $domainLabels = explode('.', $domain);
        $tld = (string) array_pop($domainLabels);
        $firstLabel = $domainLabels === [] ? '' : (string) $domainLabels[0];

        $domainMask = $firstLabel === ''
            ? '***'
            : mb_substr($firstLabel, 0, 1) . '***.' . $tld;

        return mb_substr($local, 0, 1) . '***@' . $domainMask;
    }

    /**
     * Compose "command failed" + the child's stderr (trimmed). Shared
     * by both DB wrappers — mysqldump/mysql error text is the
     * actionable part (e.g. "Unknown database", auth failures).
     * Removes the temp file either way.
     */
    public static function withStderr(string $prefix, string $stderrPath): string
    {
        $stderr = trim((string) @file_get_contents($stderrPath));
        @unlink($stderrPath);

        return $stderr === '' ? $prefix : $prefix . ': ' . $stderr;
    }

    /**
     * Stream one resource into another in fixed-size chunks (dump
     * pipes carry LONGTEXT song documents — never buffer whole dumps
     * in memory). Works for gz* and plain file/pipe streams alike.
     *
     * @param resource $source readable stream (gzopen/fopen/pipe)
     * @param resource $sink   writable stream
     *
     * @return int total bytes written
     *
     * @throws RuntimeException when the sink refuses data (disk full,
     *         reader gone) — a silent short write would corrupt a dump.
     */
    public static function pumpStream($source, $sink): int
    {
        $total = 0;
        $chunkSize = 262_144;

        while (!feof($source)) {
            $chunk = fread($source, $chunkSize);
            if ($chunk === false || $chunk === '') {
                break;
            }

            $written = fwrite($sink, $chunk);
            if ($written === false || $written < strlen($chunk)) {
                throw new RuntimeException('stream write failed (disk full?)');
            }
            $total += $written;
        }

        return $total;
    }
}

/**
 * Usage-class failure (bad flag, missing required flag): the dispatcher
 * renders the usage text and exits 2. Distinct from operational
 * failures (exit 1), which surface the throwable's message verbatim.
 */
final class UsageException extends RuntimeException
{
}
