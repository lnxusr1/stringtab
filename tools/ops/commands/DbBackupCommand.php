<?php

declare(strict_types=1);

namespace StringTab\Ops;

use RuntimeException;
use StringTab\Server\Config;
use StringTab\Server\Db;

/**
 * `ops.php db-backup` — logical backup wrapper (06 P4.2, FR-9.2;
 * NFR-1: song content lives in the DB, backups are the ops
 * responsibility). Shells out to mysqldump with the dump flags pinned
 * by docs/development-setup.md §DB backup routine:
 *   --single-transaction  consistent InnoDB snapshot, no table locks
 *   --routines --triggers completeness
 *   --default-character-set=utf8mb4  (03 unicode requirement)
 *
 * The stack is MySQL/MariaDB (02 §Backend; Db.php DSN) — the P4.2
 * mini-spec's "pg_dump" wording is a spec slip, recorded in
 * docs/ops-runbook.md §Known deviations.
 *
 * Security notes:
 *   - the password NEVER rides argv (visible in `ps` to every local
 *     user): it goes through the MYSQL_PWD environment variable.
 *     Honesty note: putenv() is PROCESS-WIDE, not child-scoped — any
 *     code running concurrently in this PHP process can see it, so it
 *     is set only around the mysqldump call and the cleanup ladder
 *     unsets it the moment the child exits. Children inherit it;
 *     argv never carries it.
 *   - proc_open array form: no shell involved, so no quoting/injection
 *     surface at all — config values are passed as discrete args.
 *   - the dump contains user data (emails, song content, password
 *     hashes): treat the output file like the database itself.
 */
final class DbBackupCommand
{
    /** @var list<string> */
    public const VALUE_FLAGS = ['out', 'db'];

    /** @var list<string> */
    public const BOOL_FLAGS = [];

    public const USAGE = <<<TXT
        Usage: php tools/ops/ops.php db-backup [--out <file.sql.gz>] [--db <name>]

        Dumps the configured database (DB_NAME in .env) to a gzip SQL
        file via mysqldump --single-transaction --routines --triggers.
        Honors DB_HOST/DB_PORT/DB_USER/DB_PASS from .env (process env
        overrides). The dump contains user data — protect it.

        Flags:
          --out <file>   output path (default: stringtab-<timestamp>.sql.gz
                         in the current directory)
          --db <name>    database to dump (default: DB_NAME from .env;
                         use a scratch name for drill restores)
          --help, -h     this text

        Exit codes: 0 dumped · 1 mysqldump/DB failure · 2 usage error
        TXT;

    /** @param array<string, string|bool> $flags */
    public static function run(array $flags): int
    {
        $config = Config::fromEnvFile();
        $database = self::flagString($flags, 'db', $config->dbName);
        $outPath = self::flagString($flags, 'out', self::defaultOutPath());

        if (is_dir($outPath)) {
            throw new RuntimeException("--out points at a directory: {$outPath}");
        }

        // Pre-check the target exists — a clearer failure than
        // "mysqldump: Unknown database" buried in a pipe.
        Db::connectTo($config, $database);

        self::spawnDump($config, $database, $outPath);

        printf(
            "dumped %s → %s (%s bytes)\n",
            $database,
            $outPath,
            number_format((float) filesize($outPath)),
        );

        return OpsCli::EXIT_OK;
    }

    /** Timestamped default so repeated runs never clobber each other. */
    private static function defaultOutPath(): string
    {
        return sprintf(
            '%s/stringtab-%s.sql.gz',
            (string) getcwd(),
            gmdate('Ymd-His'),
        );
    }

    /**
     * Run mysqldump, streaming stdout straight into a gzip writer
     * (chunked — song documents are LONGTEXT and a whole-DB dump must
     * never buffer in memory).
     *
     * Every exit path runs ONE cleanup ladder (catch + finally): the
     * read end closes first (mysqldump then dies on EPIPE instead of
     * blocking on a full pipe buffer), the child is reaped (no
     * zombies — proc_close() on a dead process is a TypeError, hence
     * the is_resource guards), MYSQL_PWD is unset, the stderr temp is
     * removed, and a failed run never leaves its partial --out
     * behind. gzclose's return is CHECKED: false means the final
     * flush never hit disk (disk-full at flush) — a truncated dump
     * must never be reported as success.
     *
     * @throws RuntimeException when mysqldump exits nonzero — the
     *         message carries its stderr verbatim (no credentials:
     *         MYSQL_PWD never reaches argv or the dump output).
     */
    private static function spawnDump(Config $config, string $database, string $outPath): void
    {
        $stderrPath = (string) tempnam(sys_get_temp_dir(), 'st-ops-dump-');

        $command = [
            'mysqldump',
            '--single-transaction',
            '--routines',
            '--triggers',
            '--default-character-set=utf8mb4',
            '--host=' . $config->dbHost,
            '--port=' . (string) $config->dbPort,
            '--user=' . $config->dbUser,
            $database,
        ];

        // MYSQL_PWD: the only sane channel for a CLI password — argv is
        // world-readable via /proc, the environment is not (same-user
        // only). NOT child-scoped (putenv is process-wide): the
        // cleanup ladder below unsets it as soon as the child exits.
        putenv('MYSQL_PWD=' . $config->dbPass);

        $process = proc_open(
            $command,
            [1 => ['pipe', 'w'], 2 => ['file', $stderrPath, 'w']],
            $pipes,
        );
        if (!is_resource($process)) {
            putenv('MYSQL_PWD');
            @unlink($stderrPath);

            throw new RuntimeException('failed to spawn mysqldump');
        }

        try {
            $gzip = gzopen($outPath, 'wb9');
            if ($gzip === false) {
                throw new RuntimeException("cannot write dump file: {$outPath}");
            }

            try {
                OpsCli::pumpStream($pipes[1], $gzip);
            } finally {
                // Close the read end even when pumpStream throws (disk
                // full): mysqldump must not block on a full pipe
                // buffer while the ladder below reaps it.
                fclose($pipes[1]);
            }

            if (!gzclose($gzip)) {
                // gzclose flushes the final buffers — false means the
                // tail never reached disk. The partial dump goes with
                // the catch below; never report success on it.
                throw new RuntimeException(
                    "dump file could not be finished (disk full?): {$outPath}",
                );
            }

            $exitCode = proc_close($process);

            if ($exitCode !== 0) {
                throw new RuntimeException(OpsCli::withStderr(
                    sprintf('mysqldump exited %d', $exitCode),
                    $stderrPath,
                ));
            }

            if (!is_file($outPath) || filesize($outPath) === false || filesize($outPath) === 0) {
                throw new RuntimeException("dump file is missing or empty: {$outPath}");
            }
        } catch (\Throwable $throwable) {
            // A failed dump is never a backup: the partial --out
            // cannot survive the failure (every throw above lands
            // here — including pumpStream's disk-full).
            @unlink($outPath);

            throw $throwable;
        } finally {
            if (is_resource($pipes[1])) {
                fclose($pipes[1]);
            }
            if (is_resource($process)) {
                proc_close($process);
            }
            putenv('MYSQL_PWD');
            @unlink($stderrPath);
        }
    }

    /** @param array<string, string|bool> $flags */
    private static function flagString(array $flags, string $name, string $default): string
    {
        $value = $flags[$name] ?? null;

        return is_string($value) && $value !== '' ? $value : $default;
    }
}
