<?php

declare(strict_types=1);

namespace StringTab\Ops;

use PDO;
use StringTab\Server\Config;
use StringTab\Server\Db;
use StringTab\Server\Time;
use StringTab\Server\UserService;

/**
 * `ops.php user-lookup` — account lookup by username or email with
 * MASKED PII (06 P4.2, FR-9.2). Reuses UserService lookups and the
 * configured DB connection; read-only by construction (no writes).
 *
 * Masking policy (FR-9.2): the email is masked (first local char +
 * TLD survive — see OpsCli::maskEmail); the username and display name
 * stay visible because they are the account's public identity (03:
 * share URLs are /@username/slug). The password hash, session rows
 * and token values are NEVER printed — counts only.
 */
final class UserLookupCommand
{
    /** @var list<string> */
    public const VALUE_FLAGS = ['username', 'email'];

    /** @var list<string> */
    public const BOOL_FLAGS = [];

    public const USAGE = <<<TXT
        Usage: php tools/ops/ops.php user-lookup (--username <name> | --email <addr>)

        Looks up one account by username or email and prints its public
        identity plus usage counts. The email is MASKED in the output
        (FR-9.2 ops hygiene); the password hash is never printed.

        Flags:
          --username <name>   exact username (case-insensitive, 03 rules)
          --email <addr>      exact email address
          --help, -h          this text

        Exit codes: 0 found · 1 not found / DB failure · 2 usage error
        TXT;

    /** @param array<string, string|bool> $flags */
    public static function run(array $flags): int
    {
        [$field, $value] = OpsCli::requireOneIdentifier($flags);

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

        self::printAccount($db, $row);

        return OpsCli::EXIT_OK;
    }

    /**
     * Print the masked account block + the usage counts that make a
     * lookup actionable for support (how much data the account holds,
     * whether it can even log in).
     *
     * @param array<string, mixed> $row a users table row
     */
    private static function printAccount(PDO $db, array $row): void
    {
        $counts = OpsCli::countUserRows($db, (string) $row['id']);

        printf("account        %s\n", $row['username']);
        printf("id             %s\n", $row['id']);
        printf("email          %s  (masked — FR-9.2)\n", OpsCli::maskEmail((string) $row['email']));
        printf("display name   %s\n", (string) $row['display_name']);
        printf(
            "email verified %s\n",
            $row['email_verified_at'] === null
                ? 'no — login blocked (05 FR-1.1.1)'
                : 'yes, ' . Time::toIso8601((string) $row['email_verified_at']),
        );
        printf("created        %s\n", Time::toIso8601((string) $row['created_at']));
        printf(
            "songs          %d (%d active, %d tombstoned)\n",
            $counts['songs'],
            $counts['songs'] - $counts['tombstoned'],
            $counts['tombstoned'],
        );
        printf(
            "shares         %d granted, %d received\n",
            $counts['shares_granted'],
            $counts['shares_received'],
        );
        printf("sessions       %d\n", $counts['sessions']);
        printf("tokens         %d pending (verify/reset)\n", $counts['tokens_pending']);
    }
}
