<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Session gate shared by every authenticated endpoint family (P2.3
 * extraction: AuthRoutes grew this as a local closure; the songs routes
 * need the identical check, so the primitive lives here instead of
 * being copy-pasted per route family).
 *
 * Resolves the presented session cookie against the server-side store
 * and throws the 02-contract unauthenticated error when there is no
 * live session. Remember-me sliding extension happens inside
 * SessionStore::read() — nothing extra here.
 */
final class SessionGuard
{
    public function __construct(
        private readonly SessionStore $sessions,
        private readonly Config $config,
    ) {
    }

    /**
     * @return array{user: array<string, mixed>, session: array<string, mixed>}
     *
     * @throws ApiException unauthenticated (401) when no live session
     */
    public function requireSession(Request $request): array
    {
        $rawId = SessionCookie::rawIdFromRequest($request, $this->config);
        $session = $rawId !== null ? $this->sessions->read($rawId) : null;
        if ($session === null) {
            throw new ApiException('unauthenticated', 'login required');
        }

        return $session;
    }
}