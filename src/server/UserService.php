<?php

declare(strict_types=1);

namespace StringTab\Server;

use PDO;
use PDOException;

/**
 * User account operations (03 Account; 05 FR-1.1.x). All SQL is
 * prepared; timestamps are DATETIME(3) UTC via Time. Serialization to
 * the API's publicAccount shape (docs/mock-server.md) happens here so
 * no handler hand-rolls the wire format.
 */
final class UserService
{
    public function __construct(
        private readonly PDO $db,
    ) {
    }

    /**
     * Create an unverified account (FR-1.1.1: login stays blocked
     * until the verification link is consumed).
     *
     * @return array<string, mixed> the inserted users row
     *
     * @throws ApiException username_taken / email_taken — the UNIQUE
     *         indexes are the real arbiter under concurrent signups;
     *         the pre-checks in the handler are the fast path, this is
     *         the race path (key name from the duplicate-entry message
     *         decides which code to raise).
     */
    public function create(string $username, string $email, string $password, string $displayName): array
    {
        $id = Uuid::v4();
        try {
            $statement = $this->db->prepare(
                'INSERT INTO users (id, username, email, password_hash, email_verified_at,'
                . ' display_name, settings, created_at)'
                . ' VALUES (:id, :username, :email, :password_hash, NULL, :display_name,'
                . ' :settings, :created_at)',
            );
            $statement->execute([
                'id' => $id,
                'username' => $username,
                'email' => $email,
                // 03: passwordHash is PHP password_hash output — never
                // returned by the API, never logged.
                'password_hash' => password_hash($password, PASSWORD_DEFAULT),
                'display_name' => $displayName,
                'settings' => json_encode(['allowTefDownload' => true], JSON_UNESCAPED_SLASHES),
                'created_at' => Time::utcNow(),
            ]);
        } catch (PDOException $exception) {
            throw self::mapDuplicateKey($exception);
        }

        return self::findById($id) ?? [];
    }

    public function findById(string $id): ?array
    {
        $statement = $this->db->prepare('SELECT * FROM users WHERE id = :id');
        $statement->execute(['id' => $id]);
        $row = $statement->fetch();

        return $row === false ? null : $row;
    }

    /** Exact-email lookup (case-insensitive via the column collation). */
    public function findByEmail(string $email): ?array
    {
        $statement = $this->db->prepare('SELECT * FROM users WHERE email = :email');
        $statement->execute(['email' => $email]);
        $row = $statement->fetch();

        return $row === false ? null : $row;
    }

    /**
     * Exact-username lookup (P3.5 share-target resolution — 05
     * FR-10.1.2 "share by username": the target must be named BY
     * username, so this is deliberately NOT findByIdentifier — an
     * email must not resolve as a share target). Case-insensitive
     * via the 0001 collation; usernames are lowercase-validated at
     * registration, so a case-variant grant target resolves to the
     * same account (harmless leniency — reported).
     */
    public function findByUsername(string $username): ?array
    {
        $statement = $this->db->prepare('SELECT * FROM users WHERE username = :username');
        $statement->execute(['username' => $username]);
        $row = $statement->fetch();

        return $row === false ? null : $row;
    }

    /**
     * Login lookup: the wire field is `username` (docs/mock-server.md),
     * but the value may be a username OR an email address — one query,
     * one error code either way (no enumeration surface at login).
     */
    public function findByIdentifier(string $identifier): ?array
    {
        // Two DISTINCT placeholder names: PDO with emulation off rejects
        // a named parameter used twice (SQLSTATE[HY093]).
        $statement = $this->db->prepare(
            'SELECT * FROM users WHERE username = :identifier_one OR email = :identifier_two',
        );
        $statement->execute([
            'identifier_one' => $identifier,
            'identifier_two' => $identifier,
        ]);
        $row = $statement->fetch();

        return $row === false ? null : $row;
    }

    public function setPassword(string $userId, string $password): void
    {
        $statement = $this->db->prepare(
            'UPDATE users SET password_hash = :password_hash WHERE id = :id',
        );
        $statement->execute([
            'password_hash' => password_hash($password, PASSWORD_DEFAULT),
            'id' => $userId,
        ]);
    }

    public function markEmailVerified(string $userId): void
    {
        $statement = $this->db->prepare(
            'UPDATE users SET email_verified_at = :verified_at WHERE id = :id',
        );
        $statement->execute([
            'verified_at' => Time::utcNow(),
            'id' => $userId,
        ]);
    }

    /**
     * Account settings update (P2.5; PUT /api/account/settings — 02
     * §Backend). Read-modify-write on the settings JSON: only the
     * fields present in the request change (null = "not provided").
     * display_name and settings are written together — the row is
     * single-user, so no concurrency story beyond the caller's own
     * session.
     *
     * @param string|null $displayName      new display name, or null to keep
     * @param bool|null   $allowTefDownload new viewer-download default, or null to keep
     * @param string|null $theme            new theme ('dark'|'light'), or null to keep
     *
     * @return array<string, mixed> the updated users row
     *
     * @throws ApiException unauthenticated when the account vanished
     *         between the session check and this write (the session
     *         row cascades with the user, so the window is narrow).
     */
    public function updateSettings(
        string $userId,
        ?string $displayName,
        ?bool $allowTefDownload,
        ?string $theme = null,
    ): array {
        $row = $this->findById($userId);
        if ($row === null) {
            throw new ApiException('unauthenticated', 'login required');
        }

        $settings = is_array($row['settings'])
            ? $row['settings']
            : json_decode((string) $row['settings'], true);
        $settings = is_array($settings) ? $settings : [];
        if ($allowTefDownload !== null) {
            $settings['allowTefDownload'] = $allowTefDownload;
        }
        // FR-7.3 (P3.6): the value domain ('dark'|'light') is the
        // ROUTE's validation job (AccountRoutes) — this write stays
        // a plain field assignment like the others.
        if ($theme !== null) {
            $settings['theme'] = $theme;
        }

        $statement = $this->db->prepare(
            'UPDATE users SET display_name = :display_name, settings = :settings'
            . ' WHERE id = :id',
        );
        $statement->execute([
            'display_name' => $displayName ?? (string) $row['display_name'],
            'settings' => json_encode($settings, JSON_UNESCAPED_SLASHES),
            'id' => $userId,
        ]);

        return $this->findById($userId) ?? [];
    }

    /**
     * Permanent account deletion (P2.5; DELETE /api/account — 03 SR-5):
     * the users-row delete cascades songs, slug_history, sessions,
     * tokens and shares in BOTH grant directions (0001 FKs) and frees
     * the username for reuse. One transaction: a crash mid-cascade
     * must not leave a half-deleted account.
     */
    public function delete(string $userId): void
    {
        $this->db->beginTransaction();
        try {
            $statement = $this->db->prepare('DELETE FROM users WHERE id = :id');
            $statement->execute(['id' => $userId]);
            $this->db->commit();
        } catch (PDOException $exception) {
            $this->rollBackIfActive();
            throw $exception;
        }
    }

    /**
     * Roll back when a transaction is still open. Guarded like
     * SongService's copy: a dead connection can make
     * inTransaction()/rollBack() throw, and a rollback failure must
     * never mask the exception that brought us here.
     */
    private function rollBackIfActive(): void
    {
        try {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
        } catch (PDOException) {
            // Connection gone — nothing left to roll back.
        }
    }

    /**
     * The API's publicAccount shape (docs/mock-server.md): timestamps
     * as ISO-8601, settings narrowed to the documented field set.
     *
     * @param array<string, mixed> $row a users table row
     *
     * @return array<string, mixed>
     */
    public static function serialize(array $row): array
    {
        $settings = is_array($row['settings'])
            ? $row['settings']
            : json_decode((string) $row['settings'], true);

        return [
            'id' => $row['id'],
            'username' => $row['username'],
            'email' => $row['email'],
            'emailVerifiedAt' => $row['email_verified_at'] === null
                ? null
                : Time::toIso8601((string) $row['email_verified_at']),
            'displayName' => $row['display_name'],
            'createdAt' => Time::toIso8601((string) $row['created_at']),
            'settings' => [
                'allowTefDownload' => (bool) ($settings['allowTefDownload'] ?? true),
                // FR-7.3 (P3.6): theme joins the wire shape (02
                // §Backend). Absent/unknown degrades to 'dark' — the
                // app's historic look (the client parses the same
                // way; authApi.toPublicAccount).
                'theme' => ($settings['theme'] ?? 'dark') === 'light' ? 'light' : 'dark',
            ],
        ];
    }

    private static function mapDuplicateKey(PDOException $exception): ApiException
    {
        if (($exception->errorInfo[1] ?? null) !== 1062) {
            throw $exception;
        }
        $message = (string) ($exception->errorInfo[2] ?? '');

        // Best-effort: the duplicate-entry message names the violated
        // index, which decides which collision code the user sees.
        if (str_contains($message, 'uq_users_username')) {
            return new ApiException('username_taken', 'that username is already taken');
        }
        if (str_contains($message, 'uq_users_email')) {
            return new ApiException('email_taken', 'that email is already registered');
        }

        return new ApiException('email_taken', 'that email is already registered');
    }
}