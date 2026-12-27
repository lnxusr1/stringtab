<?php

declare(strict_types=1);

namespace StringTab\Ops;

use StringTab\Server\Config;
use StringTab\Server\Db;
use StringTab\Server\UserService;

/**
 * `ops.php account-delete` — admin-mediated permanent account deletion
 * (06 P4.2, FR-9.2 "account deletion support").
 *
 * Deletion semantics (03 SR-5 — the deletion contract: users row plus
 * cascade in both grant directions, username freed for reuse; 05
 * FR-1.1.3 — account management, whose user-facing route gates
 * deletion on the current password): the users-row delete cascades
 * songs, slug_history, sessions, tokens and shares in BOTH grant
 * directions (0001 FKs), and frees the username for reuse.
 * Implemented by reusing UserService::delete() — one transaction, so
 * a crash mid-cascade cannot leave a half-deleted account.
 *
 * Confirmation gate: --yes is REQUIRED (non-interactive by design —
 * ops cron/CI can pass it, a human typing the flag has read the blast
 * radius printed above). Asymmetry with the API route, reported for
 * honesty: DELETE /api/account additionally requires the user's
 * CURRENT password (user-facing flow, 05 FR-1.1.3); this CLI is the
 * admin-mediated fallback (02 §Backend) and its gate is --yes.
 */
final class AccountDeleteCommand
{
    /** @var list<string> */
    public const VALUE_FLAGS = ['username', 'email'];

    /** @var list<string> */
    public const BOOL_FLAGS = ['yes'];

    public const USAGE = <<<TXT
        Usage: php tools/ops/ops.php account-delete (--username <name> | --email <addr>) --yes

        PERMANENTLY deletes one account (03 SR-5): the users row plus
        every cascaded row — songs (incl. tombstones), slug history,
        sessions, tokens, and shares in BOTH grant directions. The
        username is freed for reuse afterwards. One transaction.

        Flags:
          --username <name>   exact username (case-insensitive, 03 rules)
          --email <addr>      exact email address
          --yes               REQUIRED — confirm the permanent deletion
          --help, -h          this text

        Exit codes: 0 deleted · 1 not found / DB failure · 2 usage error
        TXT;

    /** @param array<string, string|bool> $flags */
    public static function run(array $flags): int
    {
        [$field, $value] = OpsCli::requireOneIdentifier($flags);

        // Gate BEFORE any DB work: a missing --yes is a usage error
        // (exit 2), never a silent no-op deletion.
        if (($flags['yes'] ?? false) !== true) {
            throw new UsageException(
                '--yes is required — account deletion is permanent (05 FR-1.1.3, 03 SR-5)',
            );
        }

        $config = Config::fromEnvFile();
        $db = Db::connect($config);
        $users = new UserService($db);

        $row = $field === 'username'
            ? $users->findByUsername($value)
            : $users->findByEmail($value);

        if ($row === null) {
            fwrite(STDERR, sprintf("no account found for %s: %s\n", $field, $value) . PHP_EOL);

            return OpsCli::EXIT_FAIL;
        }

        $userId = (string) $row['id'];

        // Blast radius first — the operator sees exactly what --yes
        // just committed them to (counts only; no PII beyond the
        // masked identity block). Same queries as user-lookup:
        // OpsCli::countUserRows.
        $counts = OpsCli::countUserRows($db, $userId);

        printf("deleting account %s (%s)\n", $row['username'], $userId);
        printf("  email          %s  (masked — FR-9.2)\n", OpsCli::maskEmail((string) $row['email']));
        printf("  songs          %d\n", $counts['songs']);
        printf(
            "  shares         %d granted, %d received (cascade both ways)\n",
            $counts['shares_granted'],
            $counts['shares_received'],
        );
        printf("  sessions       %d\n", $counts['sessions']);
        printf("  tokens         %d\n", $counts['tokens']);

        $users->delete($userId);

        // Verify the cascade actually landed (the FKs say it must;
        // an ops tool verifies, it does not assume).
        if ($users->findById($userId) !== null) {
            fwrite(STDERR, "deletion failed — account row still present\n" . PHP_EOL);

            return OpsCli::EXIT_FAIL;
        }

        printf(
            "deleted %s — username freed for reuse (03 SR-5)\n",
            $row['username'],
        );

        return OpsCli::EXIT_OK;
    }
}
