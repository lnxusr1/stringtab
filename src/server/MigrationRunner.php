<?php

declare(strict_types=1);

namespace StringTab\Server;

use PDO;

/**
 * Versioned SQL migration runner (02 §Backend: MySQL schema; 03 domain
 * model is authoritative for columns). Migrations live in
 * src/server/migrations/ as numbered .sql files (0001_*.sql, ...); the
 * `migrations` table records which versions were applied.
 *
 * Idempotency contract (the runner must be re-runnable — P2.1 gate):
 *   - the `migrations` bookkeeping table itself is created IF NOT EXISTS
 *   - a version is only run when absent from `migrations`
 *   - the DDL additionally uses CREATE TABLE IF NOT EXISTS so a crash
 *     mid-file (MariaDB DDL is not transactional) cannot brick the next
 *     run: the failed version is simply not recorded, and re-running
 *     skips the statements that already landed
 *
 * Statement splitting: files are split on semicolons at end-of-line.
 * Migration files must therefore avoid ';' inside string literals and
 * comments (no triggers/procedures in this schema — plain DDL only).
 */
final class MigrationRunner
{
    public function __construct(
        private readonly PDO $db,
        private readonly string $migrationsDirectory,
    ) {
    }

    /**
     * @return list<string> applied versions, ascending
     */
    public function appliedVersions(): array
    {
        $this->ensureBookkeepingTable();
        $rows = $this->db
            ->query('SELECT version FROM migrations ORDER BY version')
            ->fetchAll();

        return array_map(static fn (array $row): string => $row['version'], $rows);
    }

    /**
     * @return list<string> migration filenames not yet applied, ascending
     */
    public function pendingFiles(): array
    {
        $applied = $this->appliedVersions();
        $pending = [];
        foreach ($this->allMigrationFiles() as $file) {
            $version = self::versionOf($file);
            if (!in_array($version, $applied, true)) {
                $pending[] = $file;
            }
        }

        return $pending;
    }

    /**
     * Apply every pending migration in version order.
     *
     * @return list<string> the versions applied by THIS call (empty when
     *                      already up to date — the re-runnable case)
     */
    public function migrateAll(): array
    {
        $appliedNow = [];
        foreach ($this->pendingFiles() as $file) {
            $version = self::versionOf($file);
            $statements = self::splitStatements(
                (string) file_get_contents($this->migrationsDirectory . '/' . $file),
            );

            foreach ($statements as $statement) {
                $this->db->exec($statement);
            }

            $record = $this->db->prepare(
                'INSERT INTO migrations (version, filename, applied_at)'
                . ' VALUES (:version, :filename, :applied_at)',
            );
            $record->execute([
                'version' => $version,
                'filename' => $file,
                'applied_at' => Time::utcNow(),
            ]);
            $appliedNow[] = $version;
        }

        return $appliedNow;
    }

    /**
     * @return list<string> migration filenames on disk, ascending
     */
    private function allMigrationFiles(): array
    {
        if (!is_dir($this->migrationsDirectory)) {
            throw new \RuntimeException(
                'migrations directory not found: ' . $this->migrationsDirectory,
            );
        }
        $files = array_values(
            array_filter(
                scandir($this->migrationsDirectory) ?: [],
                static fn (string $file): bool => preg_match(
                    '/^\d{4}_[A-Za-z0-9_\-]+\.sql$/',
                    $file,
                ) === 1,
            ),
        );
        sort($files);

        return $files;
    }

    private function ensureBookkeepingTable(): void
    {
        $this->db->exec(
            'CREATE TABLE IF NOT EXISTS migrations ('
            . ' version VARCHAR(32) NOT NULL,'
            . ' filename VARCHAR(255) NOT NULL,'
            . ' applied_at DATETIME(3) NOT NULL,'
            . ' PRIMARY KEY (version)'
            . ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
        );
    }

    private static function versionOf(string $filename): string
    {
        if (preg_match('/^(\d{4})_/', $filename, $matches) !== 1) {
            throw new \RuntimeException("migration filename lacks a version: $filename");
        }

        return $matches[1];
    }

    /**
     * Split a migration file into statements on end-of-line semicolons.
     *
     * @return list<string>
     */
    private static function splitStatements(string $sql): array
    {
        $parts = preg_split('/;\s*\R/', $sql) ?: [];

        return array_values(
            array_filter(
                array_map('trim', $parts),
                static fn (string $statement): bool => $statement !== '',
            ),
        );
    }
}