<?php

declare(strict_types=1);

namespace StringTab\Server;

use PDO;
use PDOException;

/**
 * Song library operations (P2.3, 06 roadmap; 02 §Sync model; 05 F1.2;
 * 03 Song + slug_history). All SQL prepared; timestamps DATETIME(3)
 * UTC via Time; wire shapes (publicSong / list items) serialized here
 * so no handler hand-rolls the contract.
 *
 * Sync-model semantics pinned here:
 *   - delta list (?since=) uses an INCLUSIVE updated_at >= boundary and
 *     INCLUDES tombstones (with deletedAt) so clients can evict them
 *     (02 §Backend, 03 SY-3/SY-4); normal list mode excludes them
 *   - every mutation (create/update/delete) bumps updated_at so
 *     evictions land inside delta windows; update/delete bump version
 *   - optimistic concurrency: the caller's known version is matched
 *     against the row, and the UPDATE itself is version-guarded
 *     (WHERE version = :expected) so two concurrent writers cannot
 *     both win — the loser gets a re-read and a stale_version/404
 *   - slug uniqueness spans ACTIVE songs only: migration 0002's
 *     generated-column unique index (uq_songs_active_slug) is the
 *     atomic arbiter; tombstoned slugs are simply free ("the new song
 *     wins", 03). The app-layer pre-checks are the fast path; the
 *     index catches races (mapped to slug_taken, UserService-style).
 *   - slug_history (05 Q10): renaming a song away from a slug records
 *     (user, old_slug, song) — latest rename wins on conflict (the
 *     UNIQUE(user_id, slug) row is upserted). A song TAKING a slug
 *     that sits in slug_history (create or edit) removes the entry:
 *     the redirect must not point at a song that no longer owns the
 *     slug (03: "the new song wins ... the conflicting slug_history
 *     redirect entry is removed"). Tombstoning leaves history rows
 *     alone — redirect resolution (P3.5) 404s a tombstoned target.
 *
 * Validation order and every error message mirror docs/mock-server.md
 * exactly (the frontend swaps to this backend via VITE_API_BASE
 * alone). Deviations from the mock are flagged in the chunk report:
 *   - column-width bounds (title/artist/album ≤ 200 chars) are
 *     backend-only hardening — the mock has no columns, this backend
 *     must not turn an over-long value into SQLSTATE 22001 → 500
 *     (P2.2 review item 2 precedent)
 *   - a JSON-array `document` (e.g. []) is accepted where the mock
 *     rejects arrays: PHP's associative decode cannot distinguish []
 *     from {} / [1,2] from {"0":1,"1":2}, so object-shape rejection is
 *     not implementable at this layer. Real clients send objects; the
 *     editor document model is object-shaped (04).
 */
final class SongService
{
    /** 03 SY-1: client-generated UUID (mock UUID_PATTERN). */
    private const UUID_PATTERN = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    /** docs/mock-server.md: songs.title/artist/album are VARCHAR(200). */
    public const MAX_TITLE_LENGTH = 200;
    public const MAX_ARTIST_ALBUM_LENGTH = 200;

    /** Comments/copyright lane (owner request: "and I think there
     *  should be comments and perhaps copyright as well.") bounds —
     *  judgment calls, reported: the TEF header's comments field is
     *  where real-world files keep the tuning/capo/key prose (the
     *  reference fixture: "Basic Banjo,Key of D, Drop C Tuning-
     *  Capo 2"), so the bound is generous but finite; copyright is
     *  a rights line, artist-width. The migration's VARCHAR widths
     *  MIRROR these caps (0005 — the artist/album pattern: a column
     *  that cannot hold an over-bound value is the
     *  defense-in-depth the width bounds already assume). The mock
     *  carries the same ceiling (docs/mock-server.md) so a
     *  dev-mode payload fails the same way production would.
     *  Validation::columnWidth enforces both with the honest
     *  validation_error (mb_strlen — code points, the 085e5a4
     *  Unicode-aware trim parity). */
    public const MAX_COMMENTS_LENGTH = 2000;
    public const MAX_COPYRIGHT_LENGTH = 200;

    /** Library-tags lane (05 FR-1.2 amendment) structural bounds —
     *  judgment calls, reported: the JSON column carries no width of
     *  its own, and the document-size gate does NOT cover tags, so a
     *  hostile payload needs its own ceiling. 64 chars per tag (the
     *  slug bound's vocabulary — a tag is a word, not a sentence) and
     *  100 tags per song (generous headroom for a music library; the
     *  UI never comes close). normalizeTags() enforces both with the
     *  honest validation_error. */
    public const MAX_TAG_LENGTH = 64;
    public const MAX_TAGS_PER_SONG = 100;

    public function __construct(
        private readonly PDO $db,
        private readonly Config $config,
    ) {
    }

    // ------------------------------------------------------------------
    // Reads
    // ------------------------------------------------------------------

    /**
     * List items for the {songs: [...]} envelope (docs/mock-server.md).
     *
     * @param string      $userId owner account — per-account isolation
     *                           is enforced on every query (NFR-1)
     * @param string|null $query  ?q= — case-insensitive substring over
     *                           "title artist" (mock semantics)
     * @param string      $sort   'updatedAt' (default, newest first) or
     *                           'title' (ascending)
     * @param string|null $since  delta mode when set: inclusive
     *                           updated_at >= marker, tombstones
     *                           included; null = normal mode
     *                           (tombstones excluded)
     *
     * @return list<array<string, mixed>>
     */
    public function list(string $userId, ?string $query, string $sort, ?string $since): array
    {
        $sql = 'SELECT id, title, artist, version, updated_at, deleted_at'
            . ' FROM songs WHERE user_id = :user_id';
        $params = ['user_id' => $userId];

        if ($since !== null) {
            $sql .= ' AND updated_at >= :since';
            $params['since'] = self::normalizeSinceMarker($since);
        } else {
            $sql .= ' AND deleted_at IS NULL';
        }

        if ($query !== null && $query !== '') {
            // Mock: `${title} ${artist ?? ''} ${tags}`.toLowerCase().includes(q)
            // — LIKE wildcards in the user's query stay literal. The
            // tags leg is the library-tags lane (owner ruling: "a
            // search should include searching tags"). Caveat (recorded,
            // same family as the collation footnote in songList.ts):
            // the JSON column's text form is searched, so a needle
            // spanning the array's quoting (`","`) can match where the
            // in-memory mock would not — cosmetic, the client library
            // search is the cache-first projection and matches clean
            // tag names.
            $sql .= " AND LOWER(CONCAT(title, ' ', COALESCE(artist, ''), ' ', COALESCE(tags, ''))) LIKE :needle";
            $params['needle'] = '%' . self::escapeLike(strtolower($query)) . '%';
        }

        // Fixed whitelist — never interpolate user input into ORDER BY.
        $sql .= $sort === 'title'
            ? ' ORDER BY title ASC, updated_at DESC'
            : ' ORDER BY updated_at DESC';

        $statement = $this->db->prepare($sql);
        $statement->execute($params);
        $rows = $statement->fetchAll();

        return array_map(self::serializeListItem(...), $rows);
    }

    /**
     * One owned, non-tombstoned song — the single 404 gate for
     * GET/PUT/DELETE (02: unknown, tombstoned, AND non-owner ids all
     * read as 404 song_not_found so existence is not leaked, NFR-1).
     *
     * @return array<string, mixed> the songs row
     *
     * @throws ApiException song_not_found
     */
    public function findOwnedActive(string $songId, string $userId): array
    {
        $statement = $this->db->prepare(
            'SELECT * FROM songs WHERE id = :id AND user_id = :user_id AND deleted_at IS NULL',
        );
        $statement->execute(['id' => $songId, 'user_id' => $userId]);
        $row = $statement->fetch();
        if ($row === false) {
            throw new ApiException('song_not_found', 'no such song');
        }

        return $row;
    }

    public function existsById(string $songId): bool
    {
        $statement = $this->db->prepare('SELECT 1 FROM songs WHERE id = :id');
        $statement->execute(['id' => $songId]);

        return $statement->fetch() !== false;
    }

    /** Active (non-tombstoned) song count for the FR-1.2.6 cap. */
    public function countActive(string $userId): int
    {
        $statement = $this->db->prepare(
            'SELECT COUNT(*) AS n FROM songs WHERE user_id = :user_id AND deleted_at IS NULL',
        );
        $statement->execute(['user_id' => $userId]);

        return (int) $statement->fetch()['n'];
    }

    // ------------------------------------------------------------------
    // Writes
    // ------------------------------------------------------------------

    /**
     * Create a song (FR-1.2.2/FR-1.2.6; 03 SY-1 client-generated id).
     * Caller has already validated id/title/document/artist/album/tags
     * and the slug PATTERN (when supplied); this method enforces the
     * collision/cap/size gates and persists.
     *
     * @param array<string, mixed> $document decoded JSON object
     * @param list<string>         $tags     normalized tag list (may be
     *                                       empty — create-on-use)
     *
     * @return array<string, mixed> the serialized (publicSong) row
     *
     * @throws ApiException song_exists / song_limit_reached /
     *         document_too_large / slug_taken
     */
    public function create(
        string $userId,
        string $songId,
        string $title,
        ?string $artist,
        ?string $album,
        array $document,
        ?string $slug,
        array $tags = [],
        ?string $comments = null,
        ?string $copyright = null,
    ): array {
        if ($this->existsById($songId)) {
            // Client-generated UUID collision — no realistic path per
            // 03 SY-1, but the mock stays deterministic about it.
            throw new ApiException('song_exists', 'a song with that id already exists');
        }
        if ($this->countActive($userId) >= $this->config->maxSongsPerAccount) {
            throw new ApiException(
                'song_limit_reached',
                sprintf('song limit is %d per account', $this->config->maxSongsPerAccount),
            );
        }
        self::checkDocumentSize($document, $this->config->maxDocumentBytes);

        if ($slug !== null) {
            // Pattern check lives HERE, not in the route: the mock pins
            // size-before-slug order, so moving it earlier would be an
            // observable deviation when a payload fails both gates.
            Validation::slug($slug);
            // Fast path: tombstoned slugs are NOT taken (0002) — the
            // unique index on active_slug remains the atomic arbiter.
            if ($this->isSlugTaken($userId, $slug, null)) {
                throw new ApiException('slug_taken', 'that slug is already in use');
            }
        } else {
            $slug = $this->deriveUniqueSlug($title, $userId);
        }

        // Encode BEFORE the transaction opens: a JSON_THROW_ON_ERROR
        // failure (invalid UTF-8) must not leave a transaction dangling.
        $encodedDocument = self::encodeDocument($document);

        $now = Time::utcNow();
        // INSERT + history cleanup are ONE unit (P2.3 review item 6):
        // a crash between them would leave the song owning a slug whose
        // redirect still points at the previous holder.
        $this->db->beginTransaction();
        try {
            $statement = $this->db->prepare(
                'INSERT INTO songs (id, user_id, title, slug, artist, album,'
                . ' comments, copyright, tags, document,'
                . ' version, created_at, updated_at, deleted_at)'
                . ' VALUES (:id, :user_id, :title, :slug, :artist, :album,'
                . ' :comments, :copyright, :tags, :document,'
                . ' 1, :created_at, :updated_at, NULL)',
            );
            $statement->execute([
                'id' => $songId,
                'user_id' => $userId,
                'title' => $title,
                'slug' => $slug,
                'artist' => $artist,
                'album' => $album,
                // Comments/copyright lane: the header text rides the
                // INSERT like every other song field (NULL = the
                // record carries no value — the absent rule; the
                // route validated type + width bounds before here).
                'comments' => $comments,
                'copyright' => $copyright,
                // Library-tags lane: the normalized list, JSON-encoded
                // ALWAYS (empty list as [] — never NULL on a write;
                // NULL is the pre-migration legacy shape only).
                'tags' => self::encodeTags($tags),
                'document' => $encodedDocument,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
            // Retake (0002 plan step 3 / 03 "the new song wins"): the
            // slug this song took — explicit OR auto-derived — must not
            // leave a slug_history redirect pointing elsewhere: a
            // redirect must never resolve to a song that no longer owns
            // the slug. Auto-derived takes participate too — a title
            // can derive a slug that sits in someone's history.
            $this->forgetSlugHistory($userId, $slug);
            $this->db->commit();
        } catch (PDOException $exception) {
            $this->rollBackIfActive();
            if (($exception->errorInfo[1] ?? null) === 1062) {
                // Slug race: a concurrent create won the active_slug index.
                if (str_contains((string) ($exception->errorInfo[2] ?? ''), 'uq_songs_active_slug')) {
                    throw new ApiException('slug_taken', 'that slug is already in use');
                }
                // Any OTHER 1062 on this INSERT is the PRIMARY key: a
                // concurrent create won the SAME client UUID between the
                // existsById() pre-check and this INSERT (reviewer-
                // proven with two PDO connections; the pre-check cannot
                // see an uncommitted row). The row exists — the contract
                // is song_exists, not a generic 500 (P2.3 review item 2).
                if ($this->existsById($songId)) {
                    throw new ApiException('song_exists', 'a song with that id already exists');
                }
            }
            throw $exception;
        }

        return self::serializeSong($this->findRowById($songId));
    }

    /**
     * Persist an update with optimistic concurrency (02 §Sync model,
     * 03 SY-1/SY-2). The caller has validated the wire fields and the
     * version match; the UPDATE is version-guarded so a concurrent
     * writer cannot be silently overwritten.
     *
     * @param array{title?: string, artist?: string|null, album?: string|null,
     *              comments?: string|null, copyright?: string|null,
     *              tags?: list<string>,
     *              document?: array<string, mixed>, slug?: string} $fields
     *              only the keys present in the request body
     *
     * @return array<string, mixed> the serialized (publicSong) row
     *
     * @throws ApiException stale_version (concurrent write won the race)
     *         / song_not_found (song vanished/tombstoned concurrently)
     *         / slug_taken
     */
    public function persistUpdate(string $songId, int $expectedVersion, array $fields): array
    {
        $row = $this->findRowById($songId);
        if ($row === false) {
            throw new ApiException('song_not_found', 'no such song');
        }

        $newSlug = $fields['slug'] ?? (string) $row['slug'];
        if (isset($fields['slug']) && $fields['slug'] !== $row['slug']
            && $this->isSlugTaken((string) $row['user_id'], (string) $fields['slug'], $songId)
        ) {
            throw new ApiException('slug_taken', 'that slug is already in use');
        }

        // Encode BEFORE the transaction opens: a JSON_THROW_ON_ERROR
        // failure (invalid UTF-8) must not leave a transaction dangling.
        $encodedDocument = isset($fields['document'])
            ? self::encodeDocument($fields['document'])
            : (string) $row['document'];

        $now = Time::utcNow();
        // UPDATE + slug-history writes are ONE unit (P2.3 review item
        // 6): a crash between them would leave the song renamed but the
        // old slug's redirect missing — or vice versa.
        $updated = false;
        $this->db->beginTransaction();
        try {
            $statement = $this->db->prepare(
                'UPDATE songs SET title = :title, artist = :artist, album = :album,'
                . ' comments = :comments, copyright = :copyright,'
                . ' tags = :tags, document = :document, slug = :slug, version = version + 1,'
                . ' updated_at = :updated_at'
                . ' WHERE id = :id AND version = :expected AND deleted_at IS NULL',
            );
            $statement->execute([
                // array_key_exists, NOT ??: an explicit null ("clear
                // this field") must stay null — ?? would silently
                // resurrect the previous value.
                'title' => array_key_exists('title', $fields) ? $fields['title'] : $row['title'],
                'artist' => array_key_exists('artist', $fields) ? $fields['artist'] : $row['artist'],
                'album' => array_key_exists('album', $fields) ? $fields['album'] : $row['album'],
                // Comments/copyright lane: the same array_key_exists
                // posture — an explicit null CLEARS (the wire sends
                // null for "no value"); absent keeps the row's
                // CURRENT stored value verbatim (a legacy NULL stays
                // NULL until a write touches it).
                'comments' => array_key_exists('comments', $fields)
                    ? $fields['comments']
                    : $row['comments'],
                'copyright' => array_key_exists('copyright', $fields)
                    ? $fields['copyright']
                    : $row['copyright'],
                // Library-tags lane: an explicit [] CLEARS (the wire
                // sends [] for "untagged"); absent keeps the row's
                // CURRENT stored text verbatim (no re-encode drift —
                // a legacy NULL stays NULL until a write touches it).
                'tags' => array_key_exists('tags', $fields)
                    ? self::encodeTags($fields['tags'])
                    : $row['tags'],
                'document' => $encodedDocument,
                'slug' => $newSlug,
                'updated_at' => $now,
                'id' => $songId,
                'expected' => $expectedVersion,
            ]);
            $updated = $statement->rowCount() > 0;
            if ($updated && isset($fields['slug']) && $fields['slug'] !== $row['slug']) {
                // Q10 slug history: the old slug now redirects; the new
                // slug's history entry (if any) is removed — the song
                // taking the slug wins (03, same rule as retake).
                $this->recordSlugHistory((string) $row['user_id'], (string) $row['slug'], $songId);
                $this->forgetSlugHistory((string) $row['user_id'], (string) $newSlug);
            }
            $this->db->commit();
        } catch (PDOException $exception) {
            $this->rollBackIfActive();
            if (($exception->errorInfo[1] ?? null) === 1062
                && str_contains((string) ($exception->errorInfo[2] ?? ''), 'uq_songs_active_slug')
            ) {
                throw new ApiException('slug_taken', 'that slug is already in use');
            }
            throw $exception;
        }

        if (!$updated) {
            // Someone else moved first: distinguish "gone" (404) from
            // "moved" (409) with a re-read.
            $current = $this->findRowById($songId);
            if ($current === false || $current['deleted_at'] !== null) {
                throw new ApiException('song_not_found', 'no such song');
            }
            throw new ApiException(
                'stale_version',
                sprintf(
                    'server version is %d, your write targeted %d',
                    (int) $current['version'],
                    $expectedVersion,
                ),
            );
        }

        return self::serializeSong($this->findRowById($songId));
    }

    /**
     * Tombstone a song (02 §Sync model, 03 SY-4): deleted_at set,
     * version + updated_at bumped so the eviction lands inside delta
     * windows. slug_history rows are deliberately untouched —
     * redirect resolution (P3.5) 404s a tombstoned target, and the
     * tombstone itself must survive for stale-cache eviction.
     *
     * @return array{ok: bool, id: string}
     *
     * @throws ApiException song_not_found / stale-free 404 on a
     *         concurrent tombstone (the conditional UPDATE loses)
     */
    public function tombstone(string $songId, string $userId): array
    {
        $song = $this->findOwnedActive($songId, $userId);
        $now = Time::utcNow();

        $statement = $this->db->prepare(
            'UPDATE songs SET deleted_at = :deleted_at, version = version + 1,'
            . ' updated_at = :updated_at WHERE id = :id AND deleted_at IS NULL',
        );
        $statement->execute([
            'deleted_at' => $now,
            'updated_at' => $now,
            'id' => $songId,
        ]);
        if ($statement->rowCount() === 0) {
            // Concurrent tombstone — same wire result as "never existed".
            throw new ApiException('song_not_found', 'no such song');
        }

        return ['ok' => true, 'id' => (string) $song['id']];
    }

    // ------------------------------------------------------------------
    // Slugs (05 FR-1.2.5, 05 Q10, 03 Song.slug + slug_history)
    // ------------------------------------------------------------------

    /**
     * Mock's slugify (docs/mock-server.md): lowercase, every run of
     * non-[a-z0-9] collapses to '-', trimmed, capped at 64. Non-ASCII
     * titles degenerate to '-' runs in both languages, so the outputs
     * agree.
     */
    public static function slugify(string $title): string
    {
        $slug = preg_replace('/[^a-z0-9]+/', '-', strtolower($title)) ?? '';
        $slug = preg_replace('/^-+|-+$/', '', $slug) ?? '';

        return substr($slug, 0, 64);
    }

    /**
     * Auto-derived slug for a new song (05 FR-1.2.2): the slugified
     * title ('song' when nothing survives slugification) capped at 60
     * chars, then -2, -3, … on collision — leaving room for the suffix
     * inside the 64-char slug bound.
     */
    public function deriveUniqueSlug(string $title, string $userId): string
    {
        $slugified = self::slugify($title);
        $stem = substr($slugified !== '' ? $slugified : 'song', 0, 60);
        $candidate = $stem;
        $suffix = 2;
        while ($this->isSlugTaken($userId, $candidate, null)) {
            $candidate = $stem . '-' . $suffix;
            $suffix += 1;
        }

        return $candidate;
    }

    /**
     * Slug uniqueness spans ACTIVE songs of the account only — a
     * tombstoned song's slug is free to retake (0002 decision). The
     * unique index is the real arbiter; this is the fast-path check.
     */
    public function isSlugTaken(string $userId, string $slug, ?string $excludeSongId): bool
    {
        $sql = 'SELECT 1 FROM songs WHERE user_id = :user_id AND slug = :slug'
            . ' AND deleted_at IS NULL';
        $params = ['user_id' => $userId, 'slug' => $slug];
        if ($excludeSongId !== null) {
            $sql .= ' AND id != :exclude_id';
            $params['exclude_id'] = $excludeSongId;
        }
        $statement = $this->db->prepare($sql);
        $statement->execute($params);

        return $statement->fetch() !== false;
    }

    /**
     * Roll back when a transaction is still open (a failed INSERT/
     * UPDATE inside create()/persistUpdate()'s transaction). Guarded:
     * a dead connection can make inTransaction()/rollBack() throw, and
     * a rollback failure must never mask the exception that brought us
     * here.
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
     * Record "song renamed away from $slug" for the Q10 redirect.
     * Latest rename wins: UNIQUE(user_id, slug) conflicts upsert
     * (documented decision — 03 pins the retake direction, not this
     * one; the most recent holder is the most useful redirect target).
     */
    private function recordSlugHistory(string $userId, string $slug, string $songId): void
    {
        $statement = $this->db->prepare(
            'INSERT INTO slug_history (id, user_id, slug, song_id, created_at)'
            . ' VALUES (:id, :user_id, :slug, :song_id, :created_at)'
            . ' ON DUPLICATE KEY UPDATE song_id = VALUES(song_id),'
            . ' created_at = VALUES(created_at)',
        );
        $statement->execute([
            'id' => Uuid::v4(),
            'user_id' => $userId,
            'slug' => $slug,
            'song_id' => $songId,
            'created_at' => Time::utcNow(),
        ]);
    }

    /**
     * Remove a slug's history entry: a song taking the slug (create or
     * edit) beats any redirect that pointed elsewhere (03 "the new
     * song wins").
     */
    private function forgetSlugHistory(string $userId, string $slug): void
    {
        $statement = $this->db->prepare(
            'DELETE FROM slug_history WHERE user_id = :user_id AND slug = :slug',
        );
        $statement->execute(['user_id' => $userId, 'slug' => $slug]);
    }

    // ------------------------------------------------------------------
    // Validation helpers + serialization
    // ------------------------------------------------------------------

    /** @throws ApiException validation_error / document_too_large */
    public static function checkDocumentSize(array $document, int $maxBytes): void
    {
        // Mock: Buffer.byteLength(JSON.stringify(document), 'utf8').
        // encodeDocument() carries the JSON_THROW_ON_ERROR hardening —
        // without it, invalid UTF-8 made json_encode() return false and
        // strlen(false) measured 0 bytes, silently passing the gate.
        $bytes = strlen(self::encodeDocument($document));
        if ($bytes > $maxBytes) {
            throw new ApiException(
                'document_too_large',
                sprintf('document exceeds the %d-byte limit', $maxBytes),
            );
        }
    }

    /**
     * Normalize a ?since= marker to DATETIME(3) UTC for the inclusive
     * >= comparison. Accepts the ISO-8601 shapes JS Date.parse accepts
     * for this contract (date, date+time, fractional seconds, Z or
     * ±HH:MM offsets); anything else is the mock's 400.
     *
     * @throws ApiException validation_error
     */
    public static function normalizeSinceMarker(string $marker): string
    {
        if (preg_match(
            '/^\d{4}-\d{2}-\d{2}([Tt ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?[ ]?([Zz]|[+-]\d{2}:?\d{2})?)?$/',
            $marker,
        ) !== 1) {
            throw new ApiException('validation_error', 'since must be an ISO-8601 timestamp');
        }
        try {
            $parsed = new \DateTimeImmutable($marker);
        } catch (\Exception) {
            // Shape passed but the calendar values are garbage
            // (2026-13-45) — same 400 as an unparseable marker.
            throw new ApiException('validation_error', 'since must be an ISO-8601 timestamp');
        }

        // Year floor (P2.3 review item 5): the regex pins four digits,
        // but PHP's calendar rollover turns 0000-00-00 into year -1
        // (month/day 0 roll BACKWARDS) — a "successful" parse of
        // garbage the mock 400s. Day/month overflow like 2026-02-30
        // stays a FORWARD rollover to March (matching the mock's
        // Date.parse), so only sub-millennium years are rejected.
        if ((int) $parsed->format('Y') < 1000) {
            throw new ApiException('validation_error', 'since must be an ISO-8601 timestamp');
        }

        return $parsed->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s.v');
    }

    /** @throws ApiException validation_error */
    public static function validateSongId(mixed $songId): string
    {
        if (!is_string($songId) || preg_match(self::UUID_PATTERN, $songId) !== 1) {
            throw new ApiException(
                'validation_error',
                'id must be a client-generated UUID (03 SY-1)',
            );
        }

        return $songId;
    }

    /**
     * Library-tags lane: normalize a wire tag list for WRITE — trim
     * each entry, drop empties, dedupe (exact string, case-sensitive,
     * first-occurrence order: the client's normalizeSongTags rule,
     * verbatim — the server is authoritative but the two must agree).
     * Structural bounds: MAX_TAG_LENGTH per tag, MAX_TAGS_PER_SONG
     * entries (judgment calls — see the constants; an over-bound
     * payload is the honest 400, never a silent truncation).
     *
     * @param list<mixed> $tags decoded JSON array (route-validated
     *                           to strings before this call)
     *
     * @return list<string>
     *
     * @throws ApiException validation_error
     */
    public static function normalizeTags(array $tags): array
    {
        if (count($tags) > self::MAX_TAGS_PER_SONG) {
            throw new ApiException(
                'validation_error',
                sprintf('a song carries at most %d tags', self::MAX_TAGS_PER_SONG),
            );
        }

        $seen = [];
        $normalized = [];
        foreach ($tags as $tag) {
            if (!is_string($tag)) {
                // Defensive: the route's array gate already rejected
                // non-strings; a programming slip must not store one.
                throw new ApiException(
                    'validation_error',
                    'tags must be an array of strings',
                );
            }
            // Review round 085e5a4: the trim is UNICODE-aware — PHP's
            // trim() is ASCII-only and would disagree with the JS
            // client's trim() (which strips all Unicode whitespace),
            // falsifying the parity comment below. \p{Z}\s covers the
            // separator + whitespace families on both sides.
            $trimmed = preg_replace('/^[\p{Z}\s]+|[\p{Z}\s]+$/u', '', $tag);
            if ($trimmed === '') {
                continue;
            }
            if (mb_strlen($trimmed) > self::MAX_TAG_LENGTH) {
                throw new ApiException(
                    'validation_error',
                    sprintf('a tag must be %d characters or fewer', self::MAX_TAG_LENGTH),
                );
            }
            if (isset($seen[$trimmed])) {
                continue;
            }
            $seen[$trimmed] = true;
            $normalized[] = $trimmed;
        }

        return $normalized;
    }

    /** Decode a stored tags column for the wire shape — the mirror of
     *  encodeTags(): NULL (pre-migration rows) or anything unusable
     *  reads as the empty list ("existing rows read empty"). */
    public static function decodeTags(?string $encoded): array
    {
        if ($encoded === null || $encoded === '') {
            return [];
        }
        $decoded = json_decode($encoded, true);
        if (!is_array($decoded)) {
            return [];
        }

        return array_values(
            array_filter($decoded, 'is_string'),
        );
    }

    /** Encode a normalized tag list for storage (the [] shape always;
     *  JSON_THROW_ON_ERROR — invalid UTF-8 fails loudly like the
     *  document path). */
    private static function encodeTags(array $tags): string
    {
        $encoded = json_encode(
            array_values($tags),
            JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR,
        );

        return $encoded === false ? '[]' : $encoded;
    }

    /** The API's publicSong shape (docs/mock-server.md serialization). */
    public static function serializeSong(array $row): array
    {
        $song = [
            'id' => $row['id'],
            'accountId' => $row['user_id'],
            'title' => $row['title'],
            'slug' => $row['slug'],
            'artist' => $row['artist'],
            'album' => $row['album'],
            // Comments/copyright lane: ALWAYS present on the wire
            // (NULL = the record carries no value — the absent rule;
            // legacy rows serialize as null like every other field).
            // ?? null: the tags lane's defensive posture for partial
            // rows (a pre-migration row shape reads absent, never
            // emits a PHP undefined-key warning).
            'comments' => $row['comments'] ?? null,
            'copyright' => $row['copyright'] ?? null,
            // Library-tags lane: ALWAYS an array on the wire —
            // legacy NULL rows serialize as [] ("existing rows read
            // empty"). The list item shape stays metadata-only.
            'tags' => self::decodeTags($row['tags'] ?? null),
            'version' => (int) $row['version'],
            'document' => self::decodeDocument((string) $row['document']),
            'createdAt' => Time::toIso8601((string) $row['created_at']),
            'updatedAt' => Time::toIso8601((string) $row['updated_at']),
        ];
        if ($row['deleted_at'] !== null) {
            $song['deletedAt'] = Time::toIso8601((string) $row['deleted_at']);
        }

        return $song;
    }

    /** List-item shape: metadata only — no document, no slug (mock). */
    private static function serializeListItem(array $row): array
    {
        $item = [
            'id' => $row['id'],
            'title' => $row['title'],
            'artist' => $row['artist'],
            'updatedAt' => Time::toIso8601((string) $row['updated_at']),
            'version' => (int) $row['version'],
        ];
        if ($row['deleted_at'] !== null) {
            $item['deletedAt'] = Time::toIso8601((string) $row['deleted_at']);
        }

        return $item;
    }

    private function findRowById(string $songId): array|false
    {
        $statement = $this->db->prepare('SELECT * FROM songs WHERE id = :id');
        $statement->execute(['id' => $songId]);

        return $statement->fetch();
    }

    /**
     * Encode a document for storage AND size measurement. Two
     * hardenings (P2.3 review item 1):
     *   - JSON_THROW_ON_ERROR: invalid UTF-8 must fail loudly — the
     *     old false return made checkDocumentSize() measure
     *     strlen(false) = 0 bytes and pass the gate silently.
     *   - PHP cannot distinguish an empty array from an empty object:
     *     a `document: {}` payload decodes to [], and json_encode()
     *     writes that back out as the JSON ARRAY []. The mock returns
     *     {} for an empty document and the frontend is built against
     *     that, so the `[]` result is re-encoded as `{}` — stable
     *     round-trip. (decodeDocument() is the mirror-image half.)
     *
     * @throws \JsonException on unencodable input (e.g. invalid UTF-8)
     */
    private static function encodeDocument(array $document): string
    {
        $encoded = json_encode(
            $document,
            JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR,
        );

        return $encoded === '[]' ? '{}' : $encoded;
    }

    /**
     * Decode a stored document for the wire shape — the mirror of
     * encodeDocument()'s [] → {} fix: '{}' decodes (associatively)
     * to [], and a bare [] would re-serialize as a JSON ARRAY. The
     * mock returns {} for an empty document, so an empty decode is
     * re-wrapped as stdClass (json_encode → {}). Non-empty arrays
     * pass through — the documented array-document deviation is
     * unaffected.
     *
     * PUBLIC since P3.5: the public learn endpoint serializes a
     * stored document outside serializeSong()'s full publicSong
     * shape (the learn payload is a leaner subset).
     */
    public static function decodeStoredDocument(string $encoded): array|\stdClass
    {
        return self::decodeDocument($encoded);
    }

    /**
     * Decode a stored document for the wire shape — the mirror of
     * encodeDocument()'s [] → {} fix: '{}' decodes (associatively)
     * to [], and a bare [] would re-serialize as a JSON ARRAY. The
     * mock returns {} for an empty document, so an empty decode is
     * re-wrapped as stdClass (json_encode → {}). Non-empty arrays
     * pass through — the documented array-document deviation is
     * unaffected.
     */
    private static function decodeDocument(string $encoded): array|\stdClass
    {
        $decoded = json_decode($encoded, true);
        if ($decoded === []) {
            return new \stdClass();
        }

        return is_array($decoded) ? $decoded : [];
    }

    private static function escapeLike(string $value): string
    {
        return str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $value);
    }
}