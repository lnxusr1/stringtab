<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Songs endpoints (P2.3, 06 roadmap; 02 §Backend + §Sync model; 05 F1.2;
 * 03 Song + slug_history).
 *
 * Wire shapes mirror docs/mock-server.md exactly — the frontend was
 * built against the mock and swaps to this backend via VITE_API_BASE
 * alone, so statuses, codes, messages, validation ORDER, and payloads
 * are contract, not suggestion. Notable pins:
 *   - every endpoint is session-gated (401 unauthenticated otherwise);
 *     per-account isolation: a song that exists but belongs to someone
 *     else (or is tombstoned) reads as 404 song_not_found — existence
 *     is not leaked (NFR-1)
 *   - list: {songs: [...]} envelope, metadata-only items; ?q= search,
 *     ?sort=, ?since= delta mode with the INCLUSIVE boundary and
 *     tombstones (02, 03 SY-3/SY-4)
 *   - create: client-generated UUID (03 SY-1), version 1, auto-derived
 *     slug (-2/-3 suffixes), FR-1.2.6 cap, MAX_DOCUMENT_BYTES gate
 *   - update: optimistic concurrency — version mismatch → 409
 *     stale_version; success bumps version + updatedAt
 *   - delete: tombstone (deleted_at + version/updatedAt bump) so the
 *     eviction lands inside delta windows; later GET/PUT/DELETE → 404
 *
 * No rate limiting here: 02 Q7 scopes the buckets to /api/auth/*,
 * /api/public/* and the share-lookup step — /api/songs* is outside all
 * three (the mock agrees: no limiter on the songs routes).
 */
final class SongsRoutes
{
    public static function register(Router $router, AppContext $context): void
    {
        $config = $context->config;
        $songs = new SongService($context->db(), $config);
        $guard = new SessionGuard(new SessionStore($context->db(), $config), $config);

        $router->add('GET', '/api/songs', static function (Request $request) use (
            $songs,
            $guard,
        ): Response {
            $userId = (string) $guard->requireSession($request)['user']['id'];

            $query = isset($request->query['q']) && is_string($request->query['q'])
                ? $request->query['q']
                : null;
            $sort = isset($request->query['sort']) && is_string($request->query['sort'])
                ? $request->query['sort']
                : 'updatedAt';
            $since = isset($request->query['since']) && is_string($request->query['since'])
                ? $request->query['since']
                : null;

            if (!in_array($sort, ['updatedAt', 'title'], true)) {
                throw new ApiException(
                    'validation_error',
                    "sort must be 'updatedAt' or 'title'",
                );
            }

            return Response::json([
                'songs' => $songs->list($userId, $query, $sort, $since),
            ]);
        });

        $router->add('GET', '/api/songs/{id}', static function (Request $request, array $params) use (
            $songs,
            $guard,
        ): Response {
            $userId = (string) $guard->requireSession($request)['user']['id'];
            $song = $songs->findOwnedActive((string) $params['id'], $userId);

            return new Response(200, SongService::serializeSong($song));
        });

        $router->add('POST', '/api/songs', static function (Request $request) use (
            $songs,
            $guard,
        ): Response {
            $userId = (string) $guard->requireSession($request)['user']['id'];

            // Validation order pinned by the mock (docs/mock-server.md
            // handleSongCreate): id → title → document → artist/album;
            // the collision/cap/size/slug gates follow inside create().
            // Library-tags lane: tags ride AFTER the mock's pinned
            // order (a new field appends — the mock's order is untouched).
            // Comments/copyright lane: the header text appends after
            // tags (same append rule — the mock's order is untouched).
            $songId = SongService::validateSongId($request->body['id'] ?? null);
            $title = $request->requireString('title');
            Validation::columnWidth('title', $title, SongService::MAX_TITLE_LENGTH);
            $document = self::requireDocumentObject($request->body);
            $artist = self::optionalStringOrNull($request->body, 'artist');
            $album = self::optionalStringOrNull($request->body, 'album');
            $tags = self::optionalStringArray($request->body, 'tags');
            // Comments/copyright lane: string-or-null (the artist/album
            // gate's vocabulary) + the width caps (the honest 400 —
            // mb_strlen code points, the 085e5a4 parity).
            $comments = self::optionalStringOrNull($request->body, 'comments');
            Validation::columnWidth(
                'comments',
                (string) $comments,
                SongService::MAX_COMMENTS_LENGTH,
            );
            $copyright = self::optionalStringOrNull($request->body, 'copyright');
            Validation::columnWidth(
                'copyright',
                (string) $copyright,
                SongService::MAX_COPYRIGHT_LENGTH,
            );

            $song = $songs->create(
                $userId,
                $songId,
                $title,
                $artist,
                $album,
                $document,
                self::optionalSlug($request->body),
                $tags === null ? [] : SongService::normalizeTags($tags),
                $comments,
                $copyright,
            );

            return new Response(201, $song);
        });

        $router->add('PUT', '/api/songs/{id}', static function (Request $request, array $params) use (
            $songs,
            $guard,
            $config,
        ): Response {
            $userId = (string) $guard->requireSession($request)['user']['id'];
            $songId = (string) $params['id'];

            // 404 before the version gates (mock: findOwnedSong first) —
            // a tombstoned/unknown/foreign id never leaks through the
            // concurrency checks.
            $song = $songs->findOwnedActive($songId, $userId);

            // Optimistic concurrency (02 §Sync model): the client's
            // known version must match, else 409 stale_version.
            $clientVersion = $request->body['version'] ?? null;
            if (!is_int($clientVersion) && !is_float($clientVersion)) {
                throw new ApiException(
                    'validation_error',
                    'version is required (optimistic concurrency)',
                );
            }
            if ((float) $clientVersion !== (float) $song['version']) {
                throw new ApiException(
                    'stale_version',
                    sprintf(
                        'server version is %d, your write targeted %s',
                        (int) $song['version'],
                        self::formatNumber($clientVersion),
                    ),
                );
            }

            // Field validation, mock order: title → artist/album →
            // document (object + size) → slug (pattern; the taken
            // check lives in persistUpdate, race-free).
            $fields = [];
            if (array_key_exists('title', $request->body)) {
                $title = $request->body['title'];
                if (!is_string($title) || trim($title) === '') {
                    throw new ApiException(
                        'validation_error',
                        'title must be a non-empty string',
                    );
                }
                Validation::columnWidth('title', $title, SongService::MAX_TITLE_LENGTH);
                $fields['title'] = trim($title);
            }
            foreach (['artist', 'album'] as $field) {
                if (array_key_exists($field, $request->body)) {
                    $value = self::optionalStringOrNull($request->body, $field);
                    Validation::columnWidth($field, (string) $value, SongService::MAX_ARTIST_ALBUM_LENGTH);
                    $fields[$field] = $value;
                }
            }
            // Library-tags lane: explicit [] CLEARS, an absent field
            // keeps the row's tags (the array_key_exists posture, same
            // as artist/album — null reads as "clear" like the artist
            // null does). normalizeTags owns trim/dedupe/bounds.
            if (array_key_exists('tags', $request->body)) {
                $tags = self::optionalStringArray($request->body, 'tags');
                $fields['tags'] =
                    $tags === null ? [] : SongService::normalizeTags($tags);
            }
            // Comments/copyright lane: the same array_key_exists
            // posture (an explicit null CLEARS — the wire's absent
            // rule is null, never ''); appended AFTER tags (the mock's
            // pinned update order is untouched — a new field appends).
            // The store keeps the value verbatim (the CLIENT owns the
            // trim rule — library/tags.ts; the server's job here is the
            // type gate + the width caps, the honest 400).
            foreach (['comments', 'copyright'] as $field) {
                if (array_key_exists($field, $request->body)) {
                    $value = self::optionalStringOrNull($request->body, $field);
                    Validation::columnWidth(
                        $field,
                        (string) $value,
                        $field === 'comments'
                            ? SongService::MAX_COMMENTS_LENGTH
                            : SongService::MAX_COPYRIGHT_LENGTH,
                    );
                    $fields[$field] = $value;
                }
            }
            if (array_key_exists('document', $request->body)) {
                $document = self::requireDocumentObject($request->body);
                SongService::checkDocumentSize($document, $config->maxDocumentBytes);
                $fields['document'] = $document;
            }
            if (isset($request->body['slug']) && is_string($request->body['slug'])) {
                Validation::slug($request->body['slug']);
                $fields['slug'] = $request->body['slug'];
            }

            $updated = $songs->persistUpdate($songId, (int) $song['version'], $fields);

            return new Response(200, $updated);
        });

        $router->add('DELETE', '/api/songs/{id}', static function (Request $request, array $params) use (
            $songs,
            $guard,
        ): Response {
            $userId = (string) $guard->requireSession($request)['user']['id'];

            return new Response(200, $songs->tombstone((string) $params['id'], $userId));
        });
    }

    // ------------------------------------------------------------------
    // Body-field helpers (mock validation shapes)
    // ------------------------------------------------------------------

    /**
     * document must be a JSON object. Known deviation from the mock
     * (SongService docblock): PHP's associative decode cannot tell []
     * from {}, so a JSON array passes where the mock would reject it —
     * real clients send objects; the editor document model is
     * object-shaped (04).
     *
     * @throws ApiException validation_error
     */
    private static function requireDocumentObject(array $body): array
    {
        $document = $body['document'] ?? null;
        if (!is_array($document)) {
            throw new ApiException('validation_error', 'document must be a JSON object');
        }

        return $document;
    }

    /**
     * Optional string-or-null field (artist/album): absent or null is
     * fine; anything else is 400. The create and update flows share the
     * mock's message verbatim.
     *
     * @throws ApiException validation_error
     */
    private static function optionalStringOrNull(array $body, string $field): ?string
    {
        $value = $body[$field] ?? null;
        if ($value === null) {
            return null;
        }
        if (!is_string($value)) {
            throw new ApiException(
                'validation_error',
                sprintf('%s must be a string or null', $field),
            );
        }

        return $value;
    }

    /**
     * Library-tags lane: optional string-array field (tags): absent or
     * null is fine (null reads as the empty list — "clear"); anything
     * else — a non-array, or an array with a non-string member — is a
     * 400. The mock's artist/album gate vocabulary, extended to the
     * array shape.
     *
     * @throws ApiException validation_error
     */
    private static function optionalStringArray(array $body, string $field): ?array
    {
        $value = $body[$field] ?? null;
        if ($value === null) {
            return null;
        }
        if (!is_array($value) || array_is_list($value) === false) {
            throw new ApiException(
                'validation_error',
                sprintf('%s must be an array of strings', $field),
            );
        }
        foreach ($value as $entry) {
            if (!is_string($entry)) {
                throw new ApiException(
                    'validation_error',
                    sprintf('%s must be an array of strings', $field),
                );
            }
        }

        return $value;
    }

    /**
     * Slug field for create: absent/null → null (auto-derive); a
     * present non-string is a type error the mock surfaces through its
     * pattern gate ("slug must be 3-64 chars …").
     *
     * @throws ApiException validation_error
     */
    private static function optionalSlug(array $body): ?string
    {
        $slug = $body['slug'] ?? null;
        if ($slug === null) {
            return null;
        }
        if (!is_string($slug)) {
            throw new ApiException(
                'validation_error',
                "slug must be 3-64 chars of lowercase a-z, digits, '-' or '_'",
            );
        }

        return $slug;
    }

    /** Numeric wire rendering for the stale_version message (JS prints 1.0 as "1"). */
    private static function formatNumber(int|float $value): string
    {
        // is_finite guard (P2.3 review item 3): a JSON body like
        // {"version": 1e400} decodes to INF — casting a non-finite
        // float to int is precision-loss garbage (0 on this platform)
        // and a deprecation risk. Non-finite values render as-is.
        return is_float($value) && is_finite($value) && $value === floor($value)
            ? (string) (int) $value
            : (string) $value;
    }
}