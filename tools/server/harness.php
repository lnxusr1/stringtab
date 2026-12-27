<?php

declare(strict_types=1);

/**
 * Test-only CLI harness (P2.1 gate support — NOT a production surface:
 * nothing under tools/ is routed, and no /api endpoint exposes any of
 * this). Exercises the schema + store groundwork against the real
 * configured database; every run creates uniquely-named throwaway rows
 * and removes them again (FK cascades clean up sessions/tokens/songs).
 *
 * Usage (repo root):
 *   php tools/server/harness.php schema-check       # tables/columns/indexes per 03
 *   php tools/server/harness.php slug-retake-check  # tombstoned slug re-take (0002)
 *   php tools/server/harness.php session-roundtrip  # create/read/extend/destroy
 *   php tools/server/harness.php token-purge-check  # purge expired+consumed
 *
 * Exit code 0 = all checks passed; 1 = at least one failure (each check
 * prints ok/FAIL so smoke.sh output stays readable).
 */

require_once dirname(__DIR__, 2) . '/src/server/bootstrap.php';

use StringTab\Server\Config;
use StringTab\Server\Db;
use StringTab\Server\SessionStore;
use StringTab\Server\Time;
use StringTab\Server\TokenStore;
use StringTab\Server\Uuid;

$command = $argv[1] ?? '';
$failures = 0;

function check(string $description, bool $passed): void
{
    global $failures;
    if ($passed) {
        printf("ok    %s\n", $description);
    } else {
        $failures++;
        printf("FAIL  %s\n", $description);
    }
}

/**
 * Create a throwaway user row; returns its id. The username satisfies
 * 05 FR-1.1.1a rules (letter-start, lowercase, 3–32) without touching
 * the reserved list; uniqueness is guaranteed by the random suffix.
 */
function createTempUser(PDO $db): string
{
    $userId = Uuid::v4();
    $suffix = bin2hex(random_bytes(4));
    $statement = $db->prepare(
        'INSERT INTO users (id, username, email, password_hash, email_verified_at, display_name, settings, created_at)'
        . ' VALUES (:id, :username, :email, :password_hash, :verified_at, :display_name, :settings, :created_at)',
    );
    $statement->execute([
        'id' => $userId,
        'username' => 'smoke' . $suffix,
        'email' => "smoke+$suffix@example.test",
        'password_hash' => password_hash('harness-tests-only', PASSWORD_DEFAULT),
        'verified_at' => Time::utcNow(),
        'display_name' => 'Smoke Harness',
        'settings' => json_encode(['allowTefDownload' => true]),
        'created_at' => Time::utcNow(),
    ]);

    return $userId;
}

function schemaCheck(PDO $db, string $dbName): void
{
    $expectedTables = [
        'users',
        'songs',
        'slug_history',
        'sessions',
        'tokens',
        'shares',
        'migrations',
    ];
    $tableStatement = $db->prepare(
        'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = :db',
    );
    $tableStatement->execute(['db' => $dbName]);
    $existing = array_map(
        static fn (array $row): string => (string) $row['TABLE_NAME'],
        $tableStatement->fetchAll(),
    );
    foreach ($expectedTables as $table) {
        check("table exists: $table", in_array($table, $existing, true));
    }

    $expectedColumns = [
        'users' => ['id', 'username', 'email', 'password_hash', 'email_verified_at', 'display_name', 'settings', 'created_at'],
        'songs' => ['id', 'user_id', 'title', 'slug', 'active_slug', 'artist', 'album', 'document', 'version', 'created_at', 'updated_at', 'deleted_at'],
        'slug_history' => ['id', 'user_id', 'slug', 'song_id', 'created_at'],
        'sessions' => ['id', 'user_id', 'remember_me', 'created_at', 'expires_at'],
        'tokens' => ['id', 'user_id', 'kind', 'token_hash', 'expires_at', 'consumed_at', 'created_at'],
        'shares' => ['id', 'song_id', 'grant_kind', 'grantee_user_id', 'allow_download', 'created_at'],
    ];
    $columnStatement = $db->prepare(
        'SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS'
        . ' WHERE TABLE_SCHEMA = :db',
    );
    $columnStatement->execute(['db' => $dbName]);
    $columnRows = $columnStatement->fetchAll();
    $columnsByTable = [];
    foreach ($columnRows as $row) {
        $columnsByTable[$row['TABLE_NAME']][] = $row['COLUMN_NAME'];
    }
    foreach ($expectedColumns as $table => $columns) {
        $missing = array_values(array_diff($columns, $columnsByTable[$table] ?? []));
        check(
            "$table has all 03-spec columns" . ($missing === [] ? '' : " (missing: " . implode(', ', $missing) . ')'),
            $missing === [],
        );
    }

    $indexStatement = $db->prepare(
        'SELECT TABLE_NAME, INDEX_NAME, COLUMN_NAME, NON_UNIQUE'
        . ' FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = :db'
        . ' ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX',
    );
    $indexStatement->execute(['db' => $dbName]);
    $indexRows = $indexStatement->fetchAll();
    $indexesByTable = [];
    foreach ($indexRows as $row) {
        $indexesByTable[$row['TABLE_NAME']][$row['INDEX_NAME']][] = $row;
    }

    // (table, index name, expected column list, unique?)
    $expectedIndexes = [
        ['users', 'uq_users_username', ['username'], true],
        ['users', 'uq_users_email', ['email'], true],
        // 0002: uniqueness spans ACTIVE songs only (tombstones have
        // active_slug NULL and drop out of the unique domain — SY-4
        // requires tombstones to survive for delta eviction).
        ['songs', 'uq_songs_active_slug', ['user_id', 'active_slug'], true],
        ['songs', 'idx_songs_user_slug', ['user_id', 'slug'], false],
        ['songs', 'idx_songs_user_updated', ['user_id', 'updated_at'], false],
        ['slug_history', 'uq_slug_history_user_slug', ['user_id', 'slug'], true],
        ['sessions', 'idx_sessions_expires', ['expires_at'], false],
        ['tokens', 'uq_tokens_hash', ['token_hash'], true],
        ['tokens', 'idx_tokens_kind_expires', ['kind', 'expires_at'], false],
        ['shares', 'idx_shares_song', ['song_id'], false],
    ];
    foreach ($expectedIndexes as [$table, $indexName, $columns, $unique]) {
        $parts = $indexesByTable[$table][$indexName] ?? [];
        $actualColumns = array_map(
            static fn (array $row): string => $row['COLUMN_NAME'],
            $parts,
        );
        $isUnique = $parts !== [] && (int) $parts[0]['NON_UNIQUE'] === 0;
        check(
            "$table.$indexName = (" . implode(', ', $columns) . ')' . ($unique ? ' UNIQUE' : ''),
            $actualColumns === $columns && $isUnique === $unique,
        );
    }

    // Foreign keys named in 03 SR-5 / the shares cascade rules:
    $fkStatement = $db->prepare(
        'SELECT TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME'
        . ' FROM information_schema.KEY_COLUMN_USAGE'
        . ' WHERE TABLE_SCHEMA = :db AND REFERENCED_TABLE_NAME IS NOT NULL',
    );
    $fkStatement->execute(['db' => $dbName]);
    $fkRows = $fkStatement->fetchAll();
    $fkPairs = array_map(
        static fn (array $row): string => $row['TABLE_NAME'] . '->' . $row['REFERENCED_TABLE_NAME'],
        $fkRows,
    );
    foreach (['songs->users', 'slug_history->users', 'slug_history->songs', 'sessions->users', 'tokens->users', 'shares->songs', 'shares->users'] as $pair) {
        check("foreign key $pair", in_array($pair, $fkPairs, true));
    }
}

/** Insert a throwaway song row for a user; returns its id. */
function createTempSong(PDO $db, string $userId, string $slug, ?string $deletedAt = null): string
{
    $songId = Uuid::v4();
    $db->prepare(
        'INSERT INTO songs (id, user_id, title, slug, document, version, created_at, updated_at, deleted_at)'
        . ' VALUES (:id, :user_id, :title, :slug, :document, 1, :created_at, :updated_at, :deleted_at)',
    )->execute([
        'id' => $songId,
        'user_id' => $userId,
        'title' => 'Retake probe ' . $slug,
        'slug' => $slug,
        'document' => '{"format":"stringtab-document","version":1}',
        'created_at' => Time::utcNow(),
        'updated_at' => Time::utcNow(),
        'deleted_at' => $deletedAt,
    ]);

    return $songId;
}

/**
 * Proof that 0002 solves the P2.1 review finding: a tombstoned song's
 * slug is re-takeable (old behaviour: errno 1062 from the plain
 * UNIQUE(user_id, slug)), while uniqueness among ACTIVE songs is still
 * enforced — and the tombstone survives untouched (SY-4 delta eviction
 * needs it).
 */
function slugRetakeCheck(PDO $db): void
{
    $userId = createTempUser($db);

    try {
        $tombstonedSlug = 'retaken-' . bin2hex(random_bytes(4));
        createTempSong($db, $userId, $tombstonedSlug);
        $db->prepare('UPDATE songs SET deleted_at = :deleted_at WHERE user_id = :user_id AND slug = :slug')
            ->execute(['deleted_at' => Time::utcNow(), 'user_id' => $userId, 'slug' => $tombstonedSlug]);

        // WHEN a new song claims the tombstoned slug,
        // THEN the insert must succeed (this was the errno 1062 case):
        $retakeThrew = null;
        try {
            createTempSong($db, $userId, $tombstonedSlug);
        } catch (Throwable $throwable) {
            $retakeThrew = $throwable;
        }
        check('re-taking a tombstoned slug succeeds (no 1062)', $retakeThrew === null);

        // AND the tombstone is still there, unmodified (SY-4): the new
        // song and the tombstone coexist on the same slug.
        $countStatement = $db->prepare(
            'SELECT COUNT(*) AS n FROM songs WHERE user_id = :user_id AND slug = :slug',
        );
        $countStatement->execute(['user_id' => $userId, 'slug' => $tombstonedSlug]);
        $row = $countStatement->fetch();
        $tombstoneStatement = $db->prepare(
            'SELECT deleted_at IS NOT NULL AS tombstoned FROM songs'
            . ' WHERE user_id = :user_id AND slug = :slug AND deleted_at IS NOT NULL',
        );
        $tombstoneStatement->execute(['user_id' => $userId, 'slug' => $tombstonedSlug]);
        check(
            'tombstone + retaking song coexist on the same slug',
            (int) $row['n'] === 2 && $tombstoneStatement->fetch()['tombstoned'] == 1,
        );

        // AND uniqueness among ACTIVE songs is still enforced:
        $duplicateThrew = null;
        try {
            createTempSong($db, $userId, $tombstonedSlug);
        } catch (Throwable $throwable) {
            $duplicateThrew = $throwable;
        }
        check(
            'a second ACTIVE song on the same slug still hits the unique index',
            $duplicateThrew !== null && $duplicateThrew->getCode() === '23000',
        );
    } finally {
        $db->prepare('DELETE FROM users WHERE id = :id')->execute(['id' => $userId]);
    }
}

function sessionRoundtrip(PDO $db, Config $config): void
{
    $userId = createTempUser($db);
    $store = new SessionStore($db, $config);

    try {
        $rawToken = $store->create($userId);
        check('session create returns a 64-hex raw id', preg_match('/^[0-9a-f]{64}$/', $rawToken) === 1);

        $session = $store->read($rawToken);
        check('session read resolves the session', $session !== null);
        check(
            'session read carries the user identity',
            $session !== null && $session['user']['id'] === $userId,
        );
        $countByHash = $db->prepare('SELECT COUNT(*) AS n FROM sessions WHERE id = :id');
        $countByHash->execute(['id' => hash('sha256', $rawToken)]);
        $countByRaw = $db->prepare('SELECT COUNT(*) AS n FROM sessions WHERE id = :id');
        $countByRaw->execute(['id' => $rawToken]);
        check(
            'session row stores the hash, not the raw id',
            (int) $countByHash->fetch()['n'] === 1 && (int) $countByRaw->fetch()['n'] === 0,
        );

        // Remember-me session slides forward on read (02 Session design):
        // extend past the remaining lifetime and confirm the row moved.
        $rememberRaw = $store->create($userId, rememberMe: true);
        $before = $store->read($rememberRaw);
        $store->extend($rememberRaw, 86400 * ($config->rememberMeDays + 1));
        $after = $store->read($rememberRaw);
        check(
            'remember-me extend pushes expires_at forward',
            $before !== null && $after !== null
            && $after['session']['expires_at'] > $before['session']['expires_at'],
        );

        $store->destroy($rawToken);
        check('destroyed session no longer reads', $store->read($rawToken) === null);

        // Idempotency, honestly checked: destroy() is documented as a
        // no-op for unknown ids — a second call must neither throw nor
        // disturb anything (the row is already gone; read stays null).
        $secondDestroyThrew = null;
        try {
            $store->destroy($rawToken);
        } catch (Throwable $throwable) {
            $secondDestroyThrew = $throwable;
        }
        check(
            'destroy is idempotent (second call is a silent no-op)',
            $secondDestroyThrew === null && $store->read($rawToken) === null,
        );

        $destroyedAll = $store->destroyAllForUser($userId);
        check('destroyAllForUser removes the remaining session', $destroyedAll >= 1);
    } finally {
        $db->prepare('DELETE FROM users WHERE id = :id')->execute(['id' => $userId]);
    }
}

function tokenPurgeCheck(PDO $db, Config $config): void
{
    $userId = createTempUser($db);
    $store = new TokenStore($db, $config);

    try {
        // Live token: issue → findLive → consume → second consume fails
        // (single-use, 02 token policy).
        $liveRaw = $store->issue($userId, TokenStore::KIND_VERIFY);
        check('issued verify token is findable', $store->findLive(TokenStore::KIND_VERIFY, $liveRaw) !== null);
        check('consume accepts the live token', $store->consume(TokenStore::KIND_VERIFY, $liveRaw) !== null);
        check('consumed token cannot be consumed twice', $store->consume(TokenStore::KIND_VERIFY, $liveRaw) === null);

        $survivorRaw = $store->issue($userId, TokenStore::KIND_PASSWORD_RESET);

        // One manually-consumed + one already-expired row, both direct
        // inserts so the purge has work to do beyond the consumed above.
        $db->prepare(
            'INSERT INTO tokens (id, user_id, kind, token_hash, expires_at, consumed_at, created_at)'
            . ' VALUES (:id, :user_id, :kind, :token_hash, :expires_at, :consumed_at, :created_at)',
        )->execute([
            'id' => Uuid::v4(),
            'user_id' => $userId,
            'kind' => TokenStore::KIND_VERIFY,
            'token_hash' => hash('sha256', 'manually-consumed-' . bin2hex(random_bytes(8))),
            'expires_at' => Time::utcPlus(3600),
            'consumed_at' => Time::utcNow(),
            'created_at' => Time::utcNow(),
        ]);
        $db->prepare(
            'INSERT INTO tokens (id, user_id, kind, token_hash, expires_at, consumed_at, created_at)'
            . ' VALUES (:id, :user_id, :kind, :token_hash, :expires_at, :consumed_at, :created_at)',
        )->execute([
            'id' => Uuid::v4(),
            'user_id' => $userId,
            'kind' => TokenStore::KIND_PASSWORD_RESET,
            'token_hash' => hash('sha256', 'already-expired-' . bin2hex(random_bytes(8))),
            'expires_at' => Time::utcPlus(-3600),
            'consumed_at' => null,
            'created_at' => Time::utcNow(),
        ]);

        $purged = $store->purgeExpiredAndConsumed();
        check('purge removed >= 3 dead token rows (consumed + expired)', $purged >= 3);
        check('purge spares the live token', $store->findLive(TokenStore::KIND_PASSWORD_RESET, $survivorRaw) !== null);
        $remainingStatement = $db->prepare(
            'SELECT COUNT(*) AS n FROM tokens WHERE user_id = :user_id'
            . ' AND (expires_at < :now OR consumed_at IS NOT NULL)',
        );
        $remainingStatement->execute(['user_id' => $userId, 'now' => Time::utcNow()]);
        check(
            'no expired/consumed rows survive the purge',
            (int) $remainingStatement->fetch()['n'] === 0,
        );
    } finally {
        $db->prepare('DELETE FROM users WHERE id = :id')->execute(['id' => $userId]);
    }
}

$knownCommands = ['schema-check', 'slug-retake-check', 'session-roundtrip', 'token-purge-check'];
if (!in_array($command, $knownCommands, true)) {
    fwrite(STDERR, 'usage: php tools/server/harness.php <' . implode('|', $knownCommands) . ">\n");
    exit(1);
}

try {
    $config = Config::fromEnvFile();
    $pdo = Db::connect($config);

    match ($command) {
        'schema-check' => schemaCheck($pdo, $config->dbName),
        'slug-retake-check' => slugRetakeCheck($pdo),
        'session-roundtrip' => sessionRoundtrip($pdo, $config),
        'token-purge-check' => tokenPurgeCheck($pdo, $config),
    };

    printf("%d check(s) failed\n", $failures);
    exit($failures === 0 ? 0 : 1);
} catch (Throwable $throwable) {
    fwrite(STDERR, 'harness failed: ' . $throwable->getMessage() . PHP_EOL);
    exit(1);
}