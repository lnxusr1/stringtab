<?php

declare(strict_types=1);

/**
 * Migration runner CLI (P2.1, 06): applies pending SQL migrations from
 * src/server/migrations/ to the configured database. Idempotent and
 * re-runnable — applied versions are tracked in the `migrations` table.
 *
 * Usage (repo root):
 *   php tools/server/migrate.php            apply everything pending
 *   php tools/server/migrate.php --status   report applied/pending, no writes
 *
 * Reads configuration from the repo .env (DB_HOST/DB_NAME/DB_USER/DB_PASS
 * required; process env overrides — see src/server/Config.php).
 */

require_once dirname(__DIR__, 2) . '/src/server/bootstrap.php';

use StringTab\Server\Config;
use StringTab\Server\Db;
use StringTab\Server\MigrationRunner;

$statusOnly = in_array('--status', $argv ?? [], true);

try {
    $config = Config::fromEnvFile();
    $pdo = Db::connect($config);
    $runner = new MigrationRunner(
        $pdo,
        dirname(__DIR__, 2) . '/src/server/migrations',
    );

    if ($statusOnly) {
        $applied = $runner->appliedVersions();
        $pending = $runner->pendingFiles();
        printf("applied: %s\n", $applied === [] ? '(none)' : implode(', ', $applied));
        printf("pending: %s\n", $pending === [] ? '(none)' : implode(', ', $pending));
        exit($pending === [] ? 0 : 1);
    }

    $appliedNow = $runner->migrateAll();
    if ($appliedNow === []) {
        printf("database %s already up to date\n", $config->dbName);
    } else {
        printf("applied %d migration(s): %s\n", count($appliedNow), implode(', ', $appliedNow));
    }
    exit(0);
} catch (Throwable $throwable) {
    // Config/DB failures are operational — message to stderr, loud exit.
    // Never print credentials: Config exception messages name keys only.
    fwrite(STDERR, 'migrate failed: ' . $throwable->getMessage() . PHP_EOL);
    exit(1);
}