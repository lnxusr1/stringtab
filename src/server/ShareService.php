<?php

declare(strict_types=1);

namespace StringTab\Server;

use PDO;

/**
 * Share grants + public access resolution (P3.5, 06 roadmap; 02
 * §Backend share/public contract; 05 F10; 03 Share + Song.slug).
 *
 * Two surfaces live here:
 *
 *  1. OWNER management (05 FR-10.1.x) — grant/revoke/update grants
 *     over the `shares` table (created empty in 0001, "used from
 *     P3.5"). Dedup is app-layer (0001 decision: the NULL grantee of
 *     public grants defeats a plain unique index on MariaDB) — a
 *     concurrent double-grant can leave two equivalent rows;
 *     resolution treats any match identically, so the race is
 *     harmless (accepted residual, same framing as the slug-index
 *     note in 0002).
 *
 *  2. PUBLIC resolution (05 FR-10.2.5; 02 §Backend) — the learn +
 *     viewer-tef endpoints resolve @username/slug through:
 *       a. the ACTIVE song holding the slug;
 *       b. else the slug_history redirect row (05 Q10 — "old slugs
 *          redirect"; the row records "song renamed AWAY from this
 *          slug", recorded by SongService on rename);
 *       c. else 404 song_not_found. A tombstoned redirect target
 *          404s too (SongService tombstone docblock: "redirect
 *          resolution (P3.5) 404s a tombstoned target").
 *     Grant rules: a public grant is open to anyone; a user grant
 *     requires the session of a granted account — everyone else
 *     (including anonymous) gets 404 song_not_found, ONE code for
 *     every non-accessible case, so a user-granted song's existence
 *     is not leaked (02 error contract; NFR-1).
 *
 * Effective download permission (05 FR-10.1.3; 03 Share): the
 * governing grant's `allowDownload` override when set, else the
 * OWNER's account `allowTefDownload` setting. The override is a
 * per-GRANT column — the per-song UI toggle of FR-10.1.3 sets/clears
 * it on all of the song's current grants through the share endpoints
 * (02 sub-decision); there is no bulk endpoint by contract.
 *
 * Governing-grant judgment call (reported): when a viewer holds a
 * user grant on a song that is ALSO public, the viewer's own grant
 * governs the response (most specific wins) — access.kind reports
 * 'user'. A non-grantee on the same song resolves through the public
 * grant as usual.
 *
 * All SQL prepared; timestamps DATETIME(3) UTC via Time; wire shapes
 * serialized here so no handler hand-rolls the contract.
 */
final class ShareService
{
    /** 05 FR-1.2.5 / 03: the slug shape (Validation::SLUG_PATTERN is
     *  private to Validation — the public endpoint needs the same
     *  bound as a fast-path 404 gate, not a validation_error: a
     *  shape-impossible slug names no song, and the public surface
     *  answers 404 song_not_found for everything non-accessible). */
    private const SLUG_PATTERN = '/^[a-z0-9_-]{3,64}$/';

    /** 05 FR-1.1.1a username shape — same fast-path reasoning: a
     *  shape-impossible username names no account (registration
     *  enforces the pattern), so the public surface 404s without a
     *  DB round-trip. Bounds the captured path segment too (the
     *  router's {param} matches any non-slash run, however long). */
    private const USERNAME_PATTERN = '/^[a-z][a-z0-9_-]{2,31}$/i';

    public function __construct(
        private readonly PDO $db,
    ) {
    }

    // ------------------------------------------------------------------
    // Serialization
    // ------------------------------------------------------------------

    /**
     * The Share wire shape (pinned in docs/mock-server.md with the
     * P3.5 share endpoints):
     *   {id, grant: {kind: "public"} | {kind: "user", username,
     *    displayName}, allowDownload: bool|null, createdAt}
     *
     * $grantee carries the joined users row (username, display_name)
     * for user-kind grants; null for public grants (the LEFT JOIN
     * yields nulls there — grantee_user_id IS NULL).
     *
     * @param array<string, mixed>      $row    the shares row
     * @param array<string, mixed>|null $grantee the grantee users row
     */
    public static function serializeShare(array $row, ?array $grantee): array
    {
        if ($row['grant_kind'] === 'user' && $grantee !== null) {
            $grant = [
                'kind' => 'user',
                'username' => $grantee['username'],
                'displayName' => $grantee['display_name'],
            ];
        } else {
            $grant = ['kind' => 'public'];
        }

        return [
            'id' => $row['id'],
            'grant' => $grant,
            'allowDownload' => $row['allow_download'] === null
                ? null
                : (bool) $row['allow_download'],
            'createdAt' => Time::toIso8601((string) $row['created_at']),
        ];
    }

    // ------------------------------------------------------------------
    // Owner-side grant management (05 FR-10.1.x)
    // ------------------------------------------------------------------

    /**
     * All grants of one song, oldest first — the owner grants UI
     * (FR-10.1.4: public badge + user list). Grantee identity is
     * joined in (username + display name); the users row cascades
     * away with the grantee account (0001 FK = 03 SR-5), so a grant
     * whose grantee deleted their account never surfaces.
     *
     * @return list<array<string, mixed>> serialized shares
     */
    public function listForSong(string $songId): array
    {
        $statement = $this->db->prepare(
            'SELECT s.id, s.song_id, s.grant_kind, s.grantee_user_id,'
            . ' s.allow_download, s.created_at,'
            . ' u.username AS grantee_username, u.display_name AS grantee_display_name'
            . ' FROM shares s'
            . ' LEFT JOIN users u ON u.id = s.grantee_user_id'
            . ' WHERE s.song_id = :song_id'
            . ' ORDER BY s.created_at ASC',
        );
        $statement->execute(['song_id' => $songId]);
        $rows = $statement->fetchAll();

        return array_map(self::serializeJoined(...), $rows);
    }

    /**
     * One grant by id (share-id scoping happens in the route: the
     * share must belong to the owner's song — 404 not_found
     * otherwise; this lookup never guesses ownership).
     *
     * @return array<string, mixed>|false the shares row
     */
    public function findShare(string $shareId): array|false
    {
        $statement = $this->db->prepare(
            'SELECT s.id, s.song_id, s.grant_kind, s.grantee_user_id,'
            . ' s.allow_download, s.created_at,'
            . ' u.username AS grantee_username, u.display_name AS grantee_display_name'
            . ' FROM shares s'
            . ' LEFT JOIN users u ON u.id = s.grantee_user_id'
            . ' WHERE s.id = :id',
        );
        $statement->execute(['id' => $shareId]);
        $row = $statement->fetch();

        return $row === false ? false : $row;
    }

    /**
     * Create (or find) the PUBLIC grant of a song (FR-10.1.1).
     * Idempotent by design: an existing public grant is returned
     * unmodified (created=false) — re-granting changes nothing and
     * must not stack rows (the app-layer dedup 0001 assigns here).
     *
     * @return array{share: array<string, mixed>, created: bool}
     */
    public function grantPublic(string $songId, ?bool $allowDownload): array
    {
        $existing = $this->findGrant($songId, 'public', null);
        if ($existing !== false) {
            return ['share' => $existing, 'created' => false];
        }

        $id = Uuid::v4();
        $createdAt = Time::utcNow();
        $statement = $this->db->prepare(
            'INSERT INTO shares (id, song_id, grant_kind, grantee_user_id,'
            . ' allow_download, created_at)'
            . ' VALUES (:id, :song_id, \'public\', NULL, :allow_download, :created_at)',
        );
        $statement->execute([
            'id' => $id,
            'song_id' => $songId,
            'allow_download' => $allowDownload === null ? null : (int) $allowDownload,
            'created_at' => $createdAt,
        ]);

        // Built from known values — no re-read: a concurrent revoke
        // between INSERT and SELECT must not turn a successful grant
        // into a serialization crash.
        return [
            'share' => self::serializeShare(
                [
                    'id' => $id,
                    'song_id' => $songId,
                    'grant_kind' => 'public',
                    'grantee_user_id' => null,
                    'allow_download' => $allowDownload,
                    'created_at' => $createdAt,
                ],
                null,
            ),
            'created' => true,
        ];
    }

    /**
     * Create (or find) a USER grant (FR-10.1.2 — share by username;
     * the route resolves the username to the account row first, else
     * 404 user_not_found). Same idempotent shape as grantPublic.
     *
     * @param array{id: string, username: string, display_name: string} $grantee
     *        the resolved account (the wire shape needs username +
     *        display name; passing the row avoids a re-read)
     *
     * @return array{share: array<string, mixed>, created: bool}
     */
    public function grantUser(string $songId, array $grantee, ?bool $allowDownload): array
    {
        $granteeUserId = (string) $grantee['id'];
        $existing = $this->findGrant($songId, 'user', $granteeUserId);
        if ($existing !== false) {
            return ['share' => $existing, 'created' => false];
        }

        $id = Uuid::v4();
        $createdAt = Time::utcNow();
        $statement = $this->db->prepare(
            'INSERT INTO shares (id, song_id, grant_kind, grantee_user_id,'
            . ' allow_download, created_at)'
            . ' VALUES (:id, :song_id, \'user\', :grantee_user_id,'
            . ' :allow_download, :created_at)',
        );
        $statement->execute([
            'id' => $id,
            'song_id' => $songId,
            'grantee_user_id' => $granteeUserId,
            'allow_download' => $allowDownload === null ? null : (int) $allowDownload,
            'created_at' => $createdAt,
        ]);

        return [
            'share' => self::serializeShare(
                [
                    'id' => $id,
                    'song_id' => $songId,
                    'grant_kind' => 'user',
                    'grantee_user_id' => $granteeUserId,
                    'allow_download' => $allowDownload,
                    'created_at' => $createdAt,
                ],
                [
                    'username' => $grantee['username'],
                    'display_name' => $grantee['display_name'],
                ],
            ),
            'created' => true,
        ];
    }

    /**
     * Set or CLEAR one grant's download override (PUT
     * /api/songs/{id}/share/{shareId} — 02 contract:
     * {allowDownload: boolean | null}; null clears, falling back to
     * the account default — 03 Share). Returns the updated share.
     *
     * @throws ApiException not_found when the share id is unknown
     */
    public function setOverride(string $shareId, ?bool $allowDownload): array
    {
        $statement = $this->db->prepare(
            'UPDATE shares SET allow_download = :allow_download WHERE id = :id',
        );
        $statement->execute([
            'allow_download' => $allowDownload === null ? null : (int) $allowDownload,
            'id' => $shareId,
        ]);
        // rowCount() === 0 covers BOTH "value unchanged" (MySQL
        // reports CHANGED rows) and "row gone" — the re-read decides;
        // the route pre-checked song ownership, so a miss here means a
        // concurrent revoke won the race.
        $row = $this->findShare($shareId);
        if ($row === false) {
            throw new ApiException('not_found', 'no such share');
        }

        return self::serializeJoined($row);
    }

    /**
     * Revoke one grant (FR-10.1.2 "revoke any grant"). Returns the
     * revoked share id (the {ok, id} shape the songs delete path
     * established).
     *
     * @throws ApiException not_found when the share id is unknown
     */
    public function revoke(string $shareId): string
    {
        $statement = $this->db->prepare('DELETE FROM shares WHERE id = :id');
        $statement->execute(['id' => $shareId]);
        if ($statement->rowCount() === 0) {
            throw new ApiException('not_found', 'no such share');
        }

        return $shareId;
    }

    /**
     * Fast-path dedup probe: the existing grant of one kind/target,
     * serialized (false when none).
     *
     * @return array<string, mixed>|false
     */
    private function findGrant(string $songId, string $kind, ?string $granteeUserId): array|false
    {
        $sql = 'SELECT s.id, s.song_id, s.grant_kind, s.grantee_user_id,'
            . ' s.allow_download, s.created_at,'
            . ' u.username AS grantee_username, u.display_name AS grantee_display_name'
            . ' FROM shares s'
            . ' LEFT JOIN users u ON u.id = s.grantee_user_id'
            . ' WHERE s.song_id = :song_id AND s.grant_kind = :kind';
        $params = ['song_id' => $songId, 'kind' => $kind];
        if ($granteeUserId === null) {
            $sql .= ' AND s.grantee_user_id IS NULL';
        } else {
            $sql .= ' AND s.grantee_user_id = :grantee_user_id';
            $params['grantee_user_id'] = $granteeUserId;
        }
        // Deterministic pick when a raced double-grant left duplicates
        // (0001: dedup is app-layer): oldest row wins.
        $sql .= ' ORDER BY s.created_at ASC LIMIT 1';

        $statement = $this->db->prepare($sql);
        $statement->execute($params);
        $row = $statement->fetch();
        if ($row === false) {
            return false;
        }

        return self::serializeJoined($row);
    }

    /**
     * serializeShare() for the rows the joined queries produce
     * (grantee_username / grantee_display_name columns present, null
     * for public grants) — one place knows the join's column names.
     *
     * @param array<string, mixed> $row
     */
    private static function serializeJoined(array $row): array
    {
        $grantee = $row['grant_kind'] === 'user'
            ? [
                'username' => $row['grantee_username'],
                'display_name' => $row['grantee_display_name'],
            ]
            : null;

        return self::serializeShare($row, $grantee);
    }

    // ------------------------------------------------------------------
    // Public access resolution (05 FR-10.2.5; 02 §Backend)
    // ------------------------------------------------------------------

    /**
     * Resolve @username/slug to an accessible song + the viewer's
     * effective download permission. THE single gate for both public
     * endpoints (learn + viewer .tef) — one code (song_not_found)
     * for every non-accessible case so existence is not leaked.
     *
     * Resolution order (0002 plan step 4): active song holding the
     * slug wins; else the slug_history redirect target (05 Q10 —
     * the song renamed away from this slug); a tombstoned/unknown
     * target 404s. Shape-impossible username/slug 404 without a DB
     * round-trip (see the pattern constants).
     *
     * Grant rules: public grant → open to anyone; user grant → the
     * session user must be a granted account, else 404. A song with
     * no grants at all is NOT accessible through this surface (the
     * owner reaches their songs through the app, not the share URL
     * — the endpoint is the viewer surface).
     *
     * @param string      $username     the URL's owner component
     * @param string      $slug         the URL's song component
     * @param string|null $viewerUserId the session user id, when the
     *                                  request carries a live session
     *                                  (null = anonymous)
     *
     * @return array{
     *   song: array<string, mixed>,
     *   owner: array<string, mixed>,
     *   access: array{kind: 'public'|'user', allowDownload: bool},
     * }
     *
     * @throws ApiException song_not_found (404) — unknown username,
     *         unknown/tombstoned slug, tombstoned redirect target,
     *         no grants, or a non-grantee on a user-granted song
     */
    public function resolvePublicAccess(
        string $username,
        string $slug,
        ?string $viewerUserId,
    ): array {
        if (preg_match(self::USERNAME_PATTERN, $username) !== 1
            || preg_match(self::SLUG_PATTERN, $slug) !== 1
        ) {
            throw new ApiException('song_not_found', 'no such song');
        }

        $owner = $this->findUserByUsername($username);
        if ($owner === null) {
            throw new ApiException('song_not_found', 'no such song');
        }

        $song = $this->findActiveSongBySlug((string) $owner['id'], $slug);
        if ($song === null) {
            $song = $this->findSlugHistoryTarget((string) $owner['id'], $slug);
        }
        if ($song === null) {
            throw new ApiException('song_not_found', 'no such song');
        }

        $songId = (string) $song['id'];
        $publicGrant = $this->findGrant($songId, 'public', null);
        $viewerGrant = $viewerUserId === null
            ? false
            : $this->findUserGrantForViewer($songId, $viewerUserId);

        if ($publicGrant === false && $viewerGrant === false) {
            throw new ApiException('song_not_found', 'no such song');
        }

        // Governing grant: the viewer's own user grant when they hold
        // one (most specific — judgment call, see the class doc);
        // else the public grant. The serialized share carries the
        // flattened override (null | bool) — no re-read needed.
        $governing = $viewerGrant !== false ? $viewerGrant : $publicGrant;
        $kind = $viewerGrant !== false ? 'user' : 'public';
        /** @var array{allowDownload: bool|null} $governing */
        $override = $governing['allowDownload'];

        return [
            'song' => $song,
            'owner' => $owner,
            'access' => [
                'kind' => $kind,
                'allowDownload' => self::effectiveAllowDownload($owner, $override),
            ],
        ];
    }

    /**
     * The effective viewer download permission (05 FR-10.1.3): the
     * grant override when set, else the OWNER's account-wide
     * allowTefDownload default (users.settings JSON — the same
     * default-false-to-TRUE reading UserService::serialize uses).
     *
     * The OWNER's own download (FR-2.2.1) is a different flow — the
     * app's client-side export — and is never gated by this method
     * or the viewer endpoint (02: "The owner's own downloads are
     * never gated").
     */
    public static function effectiveAllowDownload(array $owner, ?bool $override): bool
    {
        if ($override !== null) {
            return $override;
        }

        return self::accountAllowTefDownload($owner);
    }

    /** The owner's account-wide viewer-download default. */
    public static function accountAllowTefDownload(array $owner): bool
    {
        $settings = json_decode((string) $owner['settings'], true);

        return (bool) ($settings['allowTefDownload'] ?? true);
    }

    private function findUserByUsername(string $username): ?array
    {
        $statement = $this->db->prepare(
            'SELECT id, username, display_name, settings FROM users WHERE username = :username',
        );
        $statement->execute(['username' => $username]);
        $row = $statement->fetch();

        return $row === false ? null : $row;
    }

    /** The ACTIVE song holding the slug (tombstoned rows never win —
     *  0002: the unique index spans active slugs only; a tombstoned
     *  song's URL 404s unless a redirect row points elsewhere). */
    private function findActiveSongBySlug(string $userId, string $slug): ?array
    {
        $statement = $this->db->prepare(
            'SELECT * FROM songs WHERE user_id = :user_id AND slug = :slug'
            . ' AND deleted_at IS NULL LIMIT 1',
        );
        $statement->execute(['user_id' => $userId, 'slug' => $slug]);
        $row = $statement->fetch();

        return $row === false ? null : $row;
    }

    /**
     * The slug_history redirect target (05 Q10): the song that renamed
     * AWAY from this slug. Tombstoned/unknown target → null (404) —
     * the redirect must never resurrect a deleted song.
     */
    private function findSlugHistoryTarget(string $userId, string $slug): ?array
    {
        $statement = $this->db->prepare(
            'SELECT s.* FROM slug_history h'
            . ' JOIN songs s ON s.id = h.song_id'
            . ' WHERE h.user_id = :user_id AND h.slug = :slug'
            . ' AND s.deleted_at IS NULL LIMIT 1',
        );
        $statement->execute(['user_id' => $userId, 'slug' => $slug]);
        $row = $statement->fetch();

        return $row === false ? null : $row;
    }

    /**
     * The viewer's user grant on the song (serialized share or false)
     * — any matching row grants (a raced duplicate is harmless: same
     * kind/target, resolution identical).
     */
    private function findUserGrantForViewer(string $songId, string $viewerUserId): array|false
    {
        return $this->findGrant($songId, 'user', $viewerUserId);
    }
}