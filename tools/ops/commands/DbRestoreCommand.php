<?php

declare(strict_types=1);

namespace StringTab\Ops;

use RuntimeException;
use StringTab\Server\Config;
use StringTab\Server\Db;

/**
 * `ops.php db-restore` — restore wrapper (06 P4.2, FR-9.2; NFR-1
 * backup/restore proof). Feeds a dump file into the mysql client,
 * honoring DB_HOST/DB_PORT/DB_USER/DB_PASS from .env. The drill
 * sequence (scratch database FIRST, production only in a maintenance
 * window) is pinned in docs/ops-runbook.md.
 *
 * Guards, in order:
 *   1. --file exists / readable / not a directory
 *   2. --yes required (restore OVERWRITES — a bare mistake must not
 *      be one typo away from clobbering the system of record)
 *   3. target database reachable (Db::connectTo pre-check — fails
 *      before touching the dump; 1044/1049 surface as clear messages)
 *   4. loud warning when the target IS the configured production DB
 *
 * Transport design (two hard-won lessons, P4.2):
 *   - The dump is normalized to a plain temp file — gzip decoded
 *     chunked here, plain .sql COPIED chunked (P4 review: the
 *     user-controlled filename must NEVER reach the SQL string — a
 *     newline in a filename splits the statement stream) — and handed
 *     to the client via `--execute=source <file>` instead of a stdin
 *     pipe: proc_open's stdin plumbing is broken in some PHP builds
 *     (EBADF on BOTH pipe ends, parent and child alike — reproduced
 *     with `cat`), and the source form needs neither stdin nor a
 *     shell.
 *   - `--abort-source-on-error` is mandatory: without it the mysql
 *     client keeps going after a SQL error and STILL exits 0 — a
 *     half-restored database reported as success. With it, any error
 *     exits nonzero and the client's stderr is surfaced verbatim.
 *
 * Security notes mirror DbBackupCommand: MYSQL_PWD (never argv),
 * proc_open array form (no shell, no quoting surface).
 */
final class DbRestoreCommand
{
    /** @var list<string> */
    public const VALUE_FLAGS = ['file', 'db'];

    /** @var list<string> */
    public const BOOL_FLAGS = ['yes'];

    public const USAGE = <<<TXT
        Usage: php tools/ops/ops.php db-restore --file <dump.sql[.gz]> --yes [--db <name>]

        Restores a dump file into a database via the mysql client.
        HONORS DB_HOST/DB_PORT/DB_USER/DB_PASS from .env (process env
        overrides). Restore OVERWRITES the target — --yes is required.
        Drill sequence (06 P4.2 / NFR-1, docs/ops-runbook.md):
        scratch database first, production only in a window.

        Flags:
          --file <path>   dump file (.sql.gz gzip or plain .sql) — required
          --yes           REQUIRED — confirm the overwrite
          --db <name>     target database (default: DB_NAME from .env;
                          use a scratch name for drill restores)
          --help, -h      this text

        Exit codes: 0 restored · 1 mysql/DB failure · 2 usage error
        TXT;

    /** @param array<string, string|bool> $flags */
    public static function run(array $flags): int
    {
        $file = $flags['file'] ?? null;
        if (!is_string($file) || $file === '') {
            throw new UsageException('--file <dump.sql[.gz]> is required');
        }
        if (($flags['yes'] ?? false) !== true) {
            throw new UsageException(
                '--yes is required — restore overwrites the target database',
            );
        }

        self::checkFile($file);

        $config = Config::fromEnvFile();
        $database = is_string($flags['db'] ?? null) && $flags['db'] !== ''
            ? $flags['db']
            : $config->dbName;

        // Guard 3: target reachable BEFORE any file work (also turns
        // "Unknown database" into an actionable message).
        Db::connectTo($config, $database);

        // Guard 4: the production target deserves a louder voice.
        if ($database === $config->dbName) {
            printf("WARNING: target is the configured production database '%s'\n", $database);
        }

        $normalized = self::normalizeDump($file);

        try {
            self::spawnRestore($config, $database, $normalized['path']);
        } finally {
            if ($normalized['tempCreated']) {
                @unlink($normalized['path']);
            }
        }

        printf(
            "restored %s → %s (%s bytes of SQL)\n",
            $file,
            $database,
            number_format((float) $normalized['bytes']),
        );

        return OpsCli::EXIT_OK;
    }

    private static function checkFile(string $file): void
    {
        if (is_dir($file)) {
            throw new RuntimeException("--file points at a directory: {$file}");
        }
        if (!is_file($file)) {
            throw new RuntimeException("dump file not found: {$file}");
        }
        if (!is_readable($file)) {
            throw new RuntimeException("dump file is not readable: {$file}");
        }
    }

    /**
     * Normalize the dump to a plain SQL file so the mysql client's
     * `--execute=source <path>` never sees a user-controlled filename:
     * gzip (.sql.gz — what db-backup writes) is decoded chunked into a
     * temp file, plain .sql is copied chunked into one. Format is
     * detected by MAGIC BYTES, never by extension — trust bytes, not
     * names.
     *
     * A corrupt gzip must fail LOUDLY here: a truncated-but-parseable
     * stream would let mysql exit 0 on half the data (see the
     * --abort-source-on-error note in the class docblock).
     *
     * @return array{path: string, bytes: int, tempCreated: bool}
     */
    private static function normalizeDump(string $file): array
    {
        return self::startsMagic($file, "\x1f\x8b")
            ? self::decodeGzipToTemp($file)
            : self::copyPlainToTemp($file);
    }

    /**
     * Decode a gzip dump chunked into a temp file, then verify it
     * against the gzip trailer (CRC32 + ISIZE): gzread/gzclose do NOT
     * catch truncation on this PHP build (verified: truncated input
     * reads as clean EOF, gzclose returns true), so without the
     * trailer check a truncated dump would restore silently short.
     *
     * @return array{path: string, bytes: int, tempCreated: bool}
     */
    private static function decodeGzipToTemp(string $file): array
    {
        $tempPath = (string) tempnam(sys_get_temp_dir(), 'st-ops-restore-');

        // One cleanup funnel: any failure below removes the temp file
        // before the exception travels (a corrupt dump must not leave
        // half-decoded SQL lying around).
        try {
            self::assertSourceSafePath($tempPath);

            $source = @gzopen($file, 'rb');
            if ($source === false) {
                throw new RuntimeException("cannot open dump file: {$file}");
            }
            $sink = @fopen($tempPath, 'wb');
            if ($sink === false) {
                gzclose($source);

                throw new RuntimeException("cannot write temp file: {$tempPath}");
            }

            try {
                $bytes = self::pumpDecoded($source, $sink, $file);
            } finally {
                fclose($sink);
                gzclose($source);
            }

            self::assertGzipIntegrity($file, $tempPath);
        } catch (\Throwable $throwable) {
            @unlink($tempPath);

            throw $throwable;
        }

        return ['path' => $tempPath, 'bytes' => $bytes, 'tempCreated' => true];
    }

    /**
     * Plain .sql dump: copied chunked into a tempnam path like gzip
     * input — the path is interpolated into `--execute=source <path>`,
     * so a user-controlled filename (space, quote, or NEWLINE — a
     * newline splits the statement stream) must NEVER reach that
     * string (P4 review #4: assertSourceSafePath alone stopped one
     * char short; normalizing both formats is the root fix).
     *
     * @return array{path: string, bytes: int, tempCreated: bool}
     */
    private static function copyPlainToTemp(string $file): array
    {
        $tempPath = (string) tempnam(sys_get_temp_dir(), 'st-ops-restore-');

        // Same cleanup funnel as decodeGzipToTemp.
        try {
            self::assertSourceSafePath($tempPath);

            $source = @fopen($file, 'rb');
            if ($source === false) {
                throw new RuntimeException("cannot open dump file: {$file}");
            }
            $sink = @fopen($tempPath, 'wb');
            if ($sink === false) {
                fclose($source);

                throw new RuntimeException("cannot write temp file: {$tempPath}");
            }

            try {
                $bytes = OpsCli::pumpStream($source, $sink);
            } finally {
                fclose($source);
                fclose($sink);
            }
        } catch (\Throwable $throwable) {
            @unlink($tempPath);

            throw $throwable;
        }

        return ['path' => $tempPath, 'bytes' => $bytes, 'tempCreated' => true];
    }

    /**
     * Chunked decode-and-copy. Distinguishes gzread's false (ERROR —
     * corrupt gzip; fail loudly) from '' (clean EOF).
     *
     * @param resource $source gzopen handle
     * @param resource $sink   plain writable file handle
     */
    private static function pumpDecoded($source, $sink, string $file): int
    {
        $total = 0;
        $chunkSize = 262_144;

        while (true) {
            $chunk = gzread($source, $chunkSize);
            if ($chunk === false) {
                // gzread returns false ONLY on a read/decode error
                // (clean EOF is '') — a corrupt gzip must never pass
                // as a short-but-valid dump.
                throw new RuntimeException("gzip decode failed (corrupt dump?): {$file}");
            }
            if ($chunk === '') {
                break;
            }

            $written = fwrite($sink, $chunk);
            if ($written === false || $written < strlen($chunk)) {
                throw new RuntimeException('temp file write failed (disk full?)');
            }
            $total += $written;
        }

        return $total;
    }

    /**
     * Run the mysql client against the normalized dump.
     *
     * @throws RuntimeException when mysql exits nonzero — the message
     *         carries its stderr verbatim (the actionable part: SQL
     *         error + line number, auth failure, ...).
     */
    private static function spawnRestore(Config $config, string $database, string $sqlPath): void
    {
        $stderrPath = (string) tempnam(sys_get_temp_dir(), 'st-ops-restore-err-');

        $command = [
            'mysql',
            '--host=' . $config->dbHost,
            '--port=' . (string) $config->dbPort,
            '--user=' . $config->dbUser,
            '--database=' . $database,
            // Without this the client continues past SQL errors and
            // exits 0 anyway (verified on MariaDB 10.11) — a
            // half-restored database reported as success.
            '--abort-source-on-error',
            '--execute=source ' . $sqlPath,
        ];

        putenv('MYSQL_PWD=' . $config->dbPass);

        $process = proc_open(
            // stdout is informational only (a plain dump emits no
            // query results) — /dev/null keeps the pipe table simple;
            // errors travel on stderr.
            $command,
            [1 => ['file', '/dev/null', 'w'], 2 => ['file', $stderrPath, 'w']],
            $pipes,
        );
        if (!is_resource($process)) {
            putenv('MYSQL_PWD');
            @unlink($stderrPath);

            throw new RuntimeException('failed to spawn mysql client');
        }

        $exitCode = proc_close($process);
        putenv('MYSQL_PWD');

        if ($exitCode !== 0) {
            throw new RuntimeException(OpsCli::withStderr(
                sprintf('mysql exited %d', $exitCode),
                $stderrPath,
            ));
        }

        @unlink($stderrPath);
    }

    /**
     * Last-resort tripwire: every path that reaches
     * `--execute=source <path>` is now a tempnam path (BOTH dump
     * formats are normalized before spawnRestore — the user-supplied
     * filename never gets here), so this only ever catches an exotic
     * TMPDIR. It refuses everything that could break the source line:
     * any whitespace (a NEWLINE splits the statement stream — the old
     * space-or-quote check stopped one char short) and both quote
     * characters.
     */
    private static function assertSourceSafePath(string $path): void
    {
        if (preg_match('/[\s\'"]/', $path) === 1) {
            throw new RuntimeException(
                "path is not source-safe (whitespace or quote): {$path}",
            );
        }
    }

    /**
     * Verify a decoded gzip file against its trailer: CRC32 of the
     * payload + ISIZE (uncompressed size mod 2^32), both little-
     * endian uint32 at the end of the member. hash_file() streams in
     * chunks — the dump never lands in memory. Single-member assumption
     * (what db-backup writes); concatenated .gz members would trip the
     * check — decompress them separately instead (reported).
     */
    private static function assertGzipIntegrity(string $gzipPath, string $decodedPath): void
    {
        $handle = @fopen($gzipPath, 'rb');
        if ($handle === false || fseek($handle, -8, SEEK_END) !== 0) {
            if (is_resource($handle)) {
                fclose($handle);
            }

            throw new RuntimeException("cannot read gzip trailer: {$gzipPath}");
        }
        $trailer = fread($handle, 8);
        fclose($handle);

        $packed = is_string($trailer) ? unpack('Vcrc/Vsize', $trailer) : false;
        if ($packed === false || $trailer === false || strlen($trailer) !== 8) {
            throw new RuntimeException("gzip trailer unreadable (truncated file?): {$gzipPath}");
        }

        $actualCrc = hash_file('crc32b', $decodedPath);
        $expectedCrc = sprintf('%08x', $packed['crc']);
        if ($actualCrc !== $expectedCrc) {
            throw new RuntimeException(
                "gzip CRC mismatch (corrupt or truncated dump?): {$gzipPath}",
            );
        }

        $decodedSize = (int) filesize($decodedPath);
        if (($decodedSize & 0xFFFFFFFF) !== $packed['size']) {
            throw new RuntimeException(
                "gzip ISIZE mismatch (truncated dump?): {$gzipPath} — "
                . sprintf('expected %d bytes, decoded %d', $packed['size'], $decodedSize),
            );
        }
    }

    private static function startsMagic(string $file, string $magic): bool
    {
        $handle = @fopen($file, 'rb');
        if ($handle === false) {
            return false;
        }
        $head = fread($handle, strlen($magic));
        fclose($handle);

        return $head === $magic;
    }
}
