<?php

declare(strict_types=1);

namespace StringTab\Server;

use InvalidArgumentException;
use PDO;

/**
 * PDO connection factory (02 Q5: plain PHP + PDO, prepared statements
 * only). Sane defaults pinned here once:
 *   - ERRMODE_EXCEPTION — every failure throws; no silent false returns
 *   - FETCH_ASSOC default fetch mode
 *   - emulation off — real server-side prepares, real typed params
 *   - utf8mb4 (03: full unicode; the DSN charset sets connection collation)
 *
 * All queries in this codebase go through prepared statements — there is
 * intentionally no string-interpolating helper anywhere.
 */
final class Db
{
    /** Connection options pinned once (02 Q5) — every DSN gets them. */
    private const PDO_OPTIONS = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ];

    public static function connect(Config $config): PDO
    {
        return self::connectTo($config, $config->dbName);
    }

    /**
     * Connect to a SPECIFIC database on the server/credentials from
     * $config (additive, P4.2 FR-9.2): the ops backup/restore wrappers
     * address scratch databases (`--db stringtab_restore_test`) without
     * mutating the readonly Config — the DSN pinning above stays in
     * exactly one place.
     *
     * The database name is validated BEFORE it touches the DSN (P4
     * review, additive): the name is interpolated into the DSN string,
     * so a crafted value (`music_creator;charset=...`, or a trailing
     * newline) could inject DSN attributes — and the ops CLI feeds
     * user-supplied --db values straight in here. MySQL database
     * identifiers are [A-Za-z0-9_$-]; the D modifier pins the anchors
     * (without it, `$` also matches before a trailing newline).
     *
     * @throws InvalidArgumentException when the name falls outside
     *         that character set
     * @throws PDOException when the database is unreachable or does
     *         not exist (1049/1044) — callers surface the message.
     */
    public static function connectTo(Config $config, string $database): PDO
    {
        if (preg_match('/^[A-Za-z0-9_$-]+$/D', $database) !== 1) {
            // Control characters are escaped so the message stays one
            // line — a newline in a bad --db value must not split the
            // dispatcher's stderr output.
            throw new InvalidArgumentException(
                'invalid database name (allowed: A-Z a-z 0-9 _ $ -): '
                . str_replace(["\n", "\r", "\t"], ['\n', '\r', '\t'], $database),
            );
        }

        $dsn = sprintf(
            'mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4',
            $config->dbHost,
            $config->dbPort,
            $database,
        );

        return new PDO($dsn, $config->dbUser, $config->dbPass, self::PDO_OPTIONS);
    }
}
