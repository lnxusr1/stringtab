<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Public share endpoints (P3.5, 06 roadmap; 02 §Backend public
 * contract; 05 F10 / FR-10.2.x).
 *
 *   GET /api/public/@{username}/{songSlug}      read-only song data
 *                                               for the learn view
 *   GET /api/public/@{username}/{songSlug}/tef  viewer .tef download
 *                                               (server-serialized)
 *
 * The URL pattern mirrors the share-URL pattern 05 FR-10.1.5 pins
 * (`/@<username>/<song-slug>`) — the SPA route and the API route
 * agree on the identifier pair.
 *
 * Rate limiting (02 Q7, pinned): PUBLIC_RATE_LIMIT_PER_MIN (default
 * 60) applies to ALL /api/public/* requests — authenticated or not —
 * one per-IP bucket shared by both endpoints.
 *
 * Access rules (05 FR-10.2.5; 02): resolution lives in
 * ShareService::resolvePublicAccess — public grant → open to anyone;
 * user grant → the session of a granted account, else 404
 * song_not_found (ONE code for every non-accessible case: unknown
 * username, unknown/tombstoned slug, tombstoned redirect target,
 * unshared song, non-grantee — existence is not leaked, NFR-1).
 *
 * Session posture: OPTIONAL. A live session cookie resolves to the
 * viewer's user id (grantee checks); an absent, unknown, or expired
 * cookie simply means "anonymous" — these endpoints never 401 (an
 * anonymous visitor with a stale cookie is still an anonymous
 * visitor; the grant rules decide, not the cookie's validity).
 *
 * TEF endpoint (05 FR-10.2.3): server-serialized via TefExportBridge
 * (the 04 serializer — one implementation, node bridge; see that
 * class's docblock for the deployment note). Grant resolution runs
 * BEFORE the permission gate, so a non-grantee on a user-granted
 * song hits 404 song_not_found even when downloads are disabled
 * (02: "403 not 404 — a public song's existence is already disclosed
 * by the learn endpoint; non-grantees on user-granted songs still
 * hit 404 at grant resolution"). The effective permission (grant
 * override else the OWNER's account allowTefDownload — 05 FR-10.1.3)
 * gates the response: disabled → 403 download_disabled. The owner's
 * own download (FR-2.2.1) is the app's client-side export and never
 * routes through here — it is never gated (02).
 *
 * Filename judgment call (reported): Content-Disposition carries the
 * SLUG stem (`<slug>.tef`) — the slug pattern ([a-z0-9_-]{3,64}) is
 * header-safe by construction; the song TITLE is arbitrary user text
 * and would need ER-4-style sanitization the server serializer does
 * not own (the client export path has it — sanitizeTefFilename).
 * Learners get a deterministic, injection-free filename; the title
 * rides inside the file (serializer metadata).
 */
final class PublicRoutes
{
    public static function register(Router $router, AppContext $context): void
    {
        $config = $context->config;
        $shares = new ShareService($context->db());
        $sessions = new SessionStore($context->db(), $config);
        $limiter = new RateLimiter($context->db());
        $tefBridge = new TefExportBridge($config);

        /**
         * The optional-session resolver: live cookie → user id,
         * anything else → null (anonymous). Never throws (see the
         * class doc's session posture).
         */
        $optionalViewerId = static function (Request $request) use (
            $sessions,
            $config,
        ): ?string {
            $rawId = SessionCookie::rawIdFromRequest($request, $config);

            return $rawId === null ? null : $sessions->read($rawId)['user']['id'] ?? null;
        };

        $router->add('GET', '/api/public/@{username}/{songSlug}', static function (
            Request $request,
            array $params,
        ) use ($shares, $limiter, $config, $optionalViewerId): Response {
            $limiter->enforce(
                'public',
                $request->clientIp,
                $config->publicRateLimitPerMin,
                'too many public requests — slow down',
            );

            $resolution = $shares->resolvePublicAccess(
                (string) $params['username'],
                (string) $params['songSlug'],
                $optionalViewerId($request),
            );
            $song = $resolution['song'];
            $owner = $resolution['owner'];

            return new Response(200, [
                'song' => [
                    'id' => $song['id'],
                    'title' => $song['title'],
                    'slug' => $song['slug'],
                    'artist' => $song['artist'],
                    'album' => $song['album'],
                    'version' => (int) $song['version'],
                    'document' => SongService::decodeStoredDocument(
                        (string) $song['document'],
                    ),
                    'updatedAt' => Time::toIso8601((string) $song['updated_at']),
                ],
                'owner' => [
                    'username' => $owner['username'],
                    'displayName' => $owner['display_name'],
                ],
                'access' => $resolution['access'],
            ]);
        });

        $router->add(
            'GET',
            '/api/public/@{username}/{songSlug}/tef',
            static function (
                Request $request,
                array $params,
            ) use ($shares, $limiter, $config, $tefBridge, $optionalViewerId): Response {
                $limiter->enforce(
                    'public',
                    $request->clientIp,
                    $config->publicRateLimitPerMin,
                    'too many public requests — slow down',
                );

                // Grant resolution FIRST — the 404-before-403 order
                // 02 pins (class doc).
                $resolution = $shares->resolvePublicAccess(
                    (string) $params['username'],
                    (string) $params['songSlug'],
                    $optionalViewerId($request),
                );

                if (!$resolution['access']['allowDownload']) {
                    throw new ApiException(
                        'download_disabled',
                        'downloads are disabled for this song',
                    );
                }

                $song = $resolution['song'];
                $bytes = $tefBridge->export(
                    SongService::decodeStoredDocument((string) $song['document']),
                    (string) $song['title'],
                    $song['artist'] === null ? null : (string) $song['artist'],
                );

                return new Response(200, $bytes, [
                    'Content-Type' => 'application/octet-stream',
                    'Content-Disposition' => sprintf(
                        'attachment; filename="%s.tef"',
                        $song['slug'],
                    ),
                ]);
            },
        );
    }
}