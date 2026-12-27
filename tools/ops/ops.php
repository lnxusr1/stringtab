<?php

declare(strict_types=1);

/**
 * StringTab ops CLI — dispatcher (06 P4.2, FR-9.2: "Admin/ops tooling").
 * Runbook: docs/ops-runbook.md.
 *
 * Usage (repo root):
 *   php tools/ops/ops.php <command> [flags]
 *   php tools/ops/ops.php --help
 *
 * Commands (each command class carries its own flag spec + usage text):
 *   user-lookup     account lookup by username/email — PII masked
 *   account-delete  permanent account deletion (03 SR-5; --yes required)
 *   db-backup       mysqldump wrapper honoring the .env DB_* settings
 *   db-restore      mysql wrapper honoring the .env DB_* settings
 *
 * Exit codes (06 P4.2 exit criterion — unknown flag must exit 2):
 *   0 ok · 1 operational failure · 2 usage error (usage text printed)
 *
 * The stack is MySQL/MariaDB (02 §Backend; Db.php DSN) — the mini-spec's
 * "pg_dump/psql" wording is a spec slip, recorded in the runbook; the
 * wrappers shell out to mysqldump/mysql.
 */

require_once dirname(__DIR__, 2) . '/src/server/bootstrap.php';
require_once __DIR__ . '/OpsCli.php';
require_once __DIR__ . '/commands/UserLookupCommand.php';
require_once __DIR__ . '/commands/AccountDeleteCommand.php';
require_once __DIR__ . '/commands/DbBackupCommand.php';
require_once __DIR__ . '/commands/DbRestoreCommand.php';

use StringTab\Ops\AccountDeleteCommand;
use StringTab\Ops\DbBackupCommand;
use StringTab\Ops\DbRestoreCommand;
use StringTab\Ops\OpsCli;
use StringTab\Ops\UsageException;
use StringTab\Ops\UserLookupCommand;

/** @var array<string, array{class: class-string, usage: string}> */
$commands = [
    'user-lookup' => ['class' => UserLookupCommand::class, 'usage' => UserLookupCommand::USAGE],
    'account-delete' => ['class' => AccountDeleteCommand::class, 'usage' => AccountDeleteCommand::USAGE],
    'db-backup' => ['class' => DbBackupCommand::class, 'usage' => DbBackupCommand::USAGE],
    'db-restore' => ['class' => DbRestoreCommand::class, 'usage' => DbRestoreCommand::USAGE],
];

$globalUsage = <<<TXT
    StringTab ops CLI (06 P4.2 / FR-9.2 — runbook: docs/ops-runbook.md)

    Usage:
      php tools/ops/ops.php <command> [flags]

    Commands:
      user-lookup     look up an account by username or email (masked PII)
      account-delete  delete an account for good (03 SR-5; requires --yes)
      db-backup       dump the configured database to a gzip SQL file
      db-restore      restore a dump file into a database

    Per-command flags: php tools/ops/ops.php <command> --help
    Exit codes: 0 ok · 1 operational failure · 2 usage error
    TXT;

$printGlobalUsage = static function (int $exitCode) use ($globalUsage): never {
    // Usage errors print to stderr (the failure channel); --help prints
    // to stdout (the success channel).
    $text = $globalUsage . PHP_EOL;
    $exitCode === OpsCli::EXIT_OK ? print($text) : fwrite(STDERR, $text);
    exit($exitCode);
};

$args = array_slice($argv, 1);

if ($args === []) {
    // No command at all: usage is the only useful output (exit 2 —
    // this is a failed invocation, not a help request).
    $printGlobalUsage(OpsCli::EXIT_USAGE);
}

$first = $args[0];

if ($first === '--help' || $first === '-h' || $first === 'help') {
    $printGlobalUsage(OpsCli::EXIT_OK);
}

if (!isset($commands[$first])) {
    fwrite(STDERR, sprintf("unknown command: %s\n\n", $first));
    $printGlobalUsage(OpsCli::EXIT_USAGE);
}

$command = $commands[$first];
/** @var array{class: class-string, usage: string} $command */

try {
    $parsed = OpsCli::parseArgs(
        array_slice($args, 1),
        $command['class']::VALUE_FLAGS,
        $command['class']::BOOL_FLAGS,
    );

    if (($parsed['flags']['help'] ?? false) === true) {
        print($command['usage'] . PHP_EOL);
        exit(OpsCli::EXIT_OK);
    }

    if ($parsed['positional'] !== []) {
        throw new UsageException(
            'unexpected argument: ' . $parsed['positional'][0] . ' (commands take flags only)',
        );
    }

    /** @var class-string<UserLookupCommand|AccountDeleteCommand|DbBackupCommand|DbRestoreCommand> $handler */
    $handler = $command['class'];
    exit($handler::run($parsed['flags']));
} catch (UsageException $exception) {
    fwrite(STDERR, $exception->getMessage() . PHP_EOL . PHP_EOL);
    fwrite(STDERR, $command['usage'] . PHP_EOL);
    exit(OpsCli::EXIT_USAGE);
} catch (Throwable $throwable) {
    // Repo convention (tools/server/migrate.php): operational failures
    // go to stderr with a loud exit. Config exception messages name
    // keys only — no secret value can ride along.
    fwrite(STDERR, $first . ' failed: ' . $throwable->getMessage() . PHP_EOL);
    exit(OpsCli::EXIT_FAIL);
}
