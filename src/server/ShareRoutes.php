<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Share management endpoints (P3.5, 06 roadmap; 02 §Backend share
 * contract; 05 FR-10.1.x; 03 Share).
 *
 *   POST   /api/songs/{id}/share          grant read-only access
 *   PUT    /api/songs/{id}/share/{shareId} update a grant's
 *                                         allowDownload override
 *   DELETE /api/songs/{id}/share/{shareId} revoke a grant
 *   GET    /api/songs/{id}/shares         the owner's grants view
 *                                         (FR-10.1.4)
 *
 * All owner-authenticated (401 unauthenticated otherwise) and scoped
 * through findOwnedActive FIRST: a song that is unknown, tombstoned,
 * or belongs to someone else reads as 404 song_not_found on every
 * route — existence is not leaked (NFR-1; the songs-route precedent).
 * An unknown shareId under an OWNED song is 404 not_found (the share
 * is not a top-level resource; the conventional code covers it).
 *
 * Rate limiting (02 Q7, pinned): ONLY the share-target lookup — the
 * username-resolution step inside POST (grant by username) — is
 * rate-limited per IP (SHARE_LOOKUP_RATE_LIMIT_PER_MIN, default 30;
 * its own bucket: authenticated share requests fall outside both the
 * /api/auth/* and /api/public/* scopes). An authenticated owner
 * probing usernames via user_not_found remains possible but
 * rate-limited — accepted residual, same framing as the registration
 * probe. The other three endpoints ride no bucket (owner-authenticated,
 * per-account scoped).
 *
 * Wire shapes are pinned in docs/mock-server.md (P3.5 section):
 *   - POST body {grant: {kind: "public"} | {kind: "user", username},
 *     allowDownload?}; 201 on a new grant, 200 on an existing
 *     identical grant (idempotent — the app-layer dedup 0001 assigns
 *     here; re-granting must not stack rows).
 *   - PUT body {allowDownload: boolean | null} — the key MUST be
 *     present; null clears the override (falls back to the account
 *     allowTefDownload default — 03 Share). The per-song UI toggle of
 *     FR-10.1.3 sets/clears the override on ALL of the song's current
 *     grants through this endpoint (02 sub-decision — there is no
 *     bulk endpoint by contract; the UI iterates the grants list).
 *   - DELETE → 200 {ok: true, id} (the songs-delete shape).
 *   - GET → {shares: [...]} oldest first.
 *
 * Judgment calls (reported):
 *   - Self-grant (sharing a song with its own owner) is rejected with
 *     400 validation_error — the owner's access never depends on a
 *     grant, and the row would be noise in the grants UI.
 *   - A POST re-grant of an EXISTING grant returns it unmodified — a
 *     differing body allowDownload is a SILENT NO-OP (the idempotent
 *     path; override changes belong to PUT). Documented in
 *     docs/mock-server.md; proven no-mutation by
 *     tools/server/share-tests.sh section 2.
 *   - The username lookup is the DB's case-insensitive match (0001's
 *     utf8mb4_unicode_ci): usernames are lowercase-validated at
 *     registration, so a case-variant grant target resolves to the
 *     same account — harmless leniency, no enumeration surface
 *     (user_not_found for everything else).
 *   - A shape-impossible username ( Validation::username pattern)
 *     still goes through the lookup → user_not_found: 02 pins
 *     "share target does not exist" as THE code for a non-existent
 *     recipient, and a malformed name names no account.
 */
final class ShareRoutes
{
    public static function register(Router $router, AppContext $context): void
    {
        $config = $context->config;
        $songs = new SongService($context->db(), $config);
        $shares = new ShareService($context->db());
        $users = new UserService($context->db());
        $guard = new SessionGuard(new SessionStore($context->db(), $config), $config);
        $limiter = new RateLimiter($context->db());

        $router->add('POST', '/api/songs/{id}/share', static function (
            Request $request,
            array $params,
        ) use ($songs, $shares, $users, $guard, $limiter, $config): Response {
            $userId = (string) $guard->requireSession($request)['user']['id'];
            $songId = (string) $params['id'];

            // Ownership gate first (404 before any body validation —
            // the songs-route posture: a foreign/tombstoned id never
            // leaks through later checks).
            $song = $songs->findOwnedActive($songId, $userId);

            $grant = $request->body['grant'] ?? null;
            if (!is_array($grant) || !isset($grant['kind']) || !is_string($grant['kind'])) {
                throw new ApiException(
                    'validation_error',
                    'grant must be {kind: "public"} or {kind: "user", username}',
                );
            }
            $allowDownload = self::optionalAllowDownload($request->body);

            if ($grant['kind'] === 'public') {
                $result = $shares->grantPublic($songId, $allowDownload);

                return new Response(
                    $result['created'] ? 201 : 200,
                    $result['share'],
                );
            }
            if ($grant['kind'] !== 'user') {
                throw new ApiException(
                    'validation_error',
                    'grant.kind must be "public" or "user"',
                );
            }

            // --- the share-target lookup (02 Q7 rate-limit bucket) ---
            // The bucket covers the username-RESOLUTION step: field
            // validation stays ahead of it (a malformed grant is a
            // 400, not a lookup), and the enforce sits immediately
            // before the DB hit it meters.
            $username = $grant['username'] ?? null;
            if (!is_string($username) || trim($username) === '') {
                throw new ApiException(
                    'validation_error',
                    'grant.username is required for kind "user"',
                );
            }
            $username = trim($username);

            $limiter->enforce(
                'share-lookup',
                $request->clientIp,
                $config->shareLookupRateLimitPerMin,
                'too many share lookups — slow down',
            );

            $grantee = $users->findByUsername($username);
            if ($grantee === null) {
                // 02 error contract: the share target does not exist.
                throw new ApiException('user_not_found', 'no account with that username');
            }
            if ((string) $grantee['id'] === $song['user_id']) {
                // Judgment call (class doc): sharing with yourself is
                // noise — the owner's access never depends on a grant.
                throw new ApiException(
                    'validation_error',
                    'cannot share a song with its owner',
                );
            }

            $result = $shares->grantUser($songId, $grantee, $allowDownload);

            return new Response(
                $result['created'] ? 201 : 200,
                $result['share'],
            );
        });

        $router->add(
            'PUT',
            '/api/songs/{id}/share/{shareId}',
            static function (
                Request $request,
                array $params,
            ) use ($songs, $shares, $guard): Response {
                $userId = (string) $guard->requireSession($request)['user']['id'];
                $songId = (string) $params['id'];
                $shareId = (string) $params['shareId'];

                $songs->findOwnedActive($songId, $userId);
                $share = $shares->findShare($shareId);
                if ($share === false || $share['song_id'] !== $songId) {
                    throw new ApiException('not_found', 'no such share');
                }

                if (!array_key_exists('allowDownload', $request->body)) {
                    throw new ApiException(
                        'validation_error',
                        'allowDownload is required (boolean, or null to clear)',
                    );
                }
                $allowDownload = $request->body['allowDownload'];
                if ($allowDownload !== null && !is_bool($allowDownload)) {
                    throw new ApiException(
                        'validation_error',
                        'allowDownload must be a boolean or null',
                    );
                }

                return new Response(200, $shares->setOverride($shareId, $allowDownload));
            },
        );

        $router->add(
            'DELETE',
            '/api/songs/{id}/share/{shareId}',
            static function (
                Request $request,
                array $params,
            ) use ($songs, $shares, $guard): Response {
                $userId = (string) $guard->requireSession($request)['user']['id'];
                $songId = (string) $params['id'];
                $shareId = (string) $params['shareId'];

                $songs->findOwnedActive($songId, $userId);
                $share = $shares->findShare($shareId);
                if ($share === false || $share['song_id'] !== $songId) {
                    throw new ApiException('not_found', 'no such share');
                }

                // The {ok, id} shape the songs delete path established.
                return new Response(200, ['ok' => true, 'id' => $shares->revoke($shareId)]);
            },
        );

        $router->add('GET', '/api/songs/{id}/shares', static function (
            Request $request,
            array $params,
        ) use ($songs, $shares, $guard): Response {
            $userId = (string) $guard->requireSession($request)['user']['id'];
            $songId = (string) $params['id'];

            $songs->findOwnedActive($songId, $userId);

            return new Response(200, ['shares' => $shares->listForSong($songId)]);
        });
    }

    /**
     * The optional POST-body allowDownload: absent (or explicit null)
     * → null (no override — the account default decides); boolean →
     * the override; anything else → 400 (the AccountRoutes message
     * family).
     *
     * @throws ApiException validation_error
     */
    private static function optionalAllowDownload(array $body): ?bool
    {
        $value = $body['allowDownload'] ?? null;
        if ($value === null) {
            return null;
        }
        if (!is_bool($value)) {
            throw new ApiException(
                'validation_error',
                'allowDownload must be a boolean',
            );
        }

        return $value;
    }
}