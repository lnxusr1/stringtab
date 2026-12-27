<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Account endpoints (P2.5, 06 roadmap; 02 §Backend account contract;
 * 05 FR-1.1.3; 03 SR-5).
 *
 * These two endpoints were contract-pinned in 02 and implemented by
 * the P0.6 mock (docs/mock-server.md §Account) but missing from the
 * real backend until P2.5 — the accounts UI ships against the
 * contract, so the gap had to close here (reported as a backend
 * delta in the P2.5 chunk report). Wire shapes mirror the mock
 * exactly:
 *   - PUT /api/account/settings — body {displayName?, allowTefDownload?, theme?}
 *     (at least one field); 200 publicAccount. theme (FR-7.3, P3.6):
 *     "dark"|"light" (02 §Backend — theme joins Account.settings when
 *     themes land). displayName: non-empty
 *     string after trim (mock pin) + the VARCHAR(64) width bound (the
 *     P2.2 review item 2 hardening family — wire-compatible: legal
 *     values pass identically; the mock has no bound because it has
 *     no columns); allowTefDownload: boolean (mock pin).
 *   - DELETE /api/account — body {password} (the CURRENT password;
 *     the typed confirmation is the UI layer, FR-1.1.3 — the server
 *     only ever sees the password). Wrong password → 401
 *     invalid_credentials (the pinned 02 mapping — the same code the
 *     password-change path uses). Success → 200 {ok: true} + cleared
 *     session cookie (mock parity); the users-row delete cascades
 *     songs, slug_history, sessions, tokens and shares in BOTH
 *     grant directions (0001 FKs) and frees the username for reuse
 *     (03 SR-5 — "permanent" covers ACTIVE accounts only).
 *     TRIM divergence from the mock (P2.5 review item 2): the
 *     password is trimmed here, matching register/login/password-
 *     change (all trim via requireString, so no stored hash can end
 *     in whitespace); the mock verifies raw. Reported.
 *
 * No rate limiting here: 02 Q7 scopes the buckets to /api/auth/*,
 * /api/public/* and the share-lookup step — /api/account* is outside
 * all three (the mock agrees: requireUser, no limiter). Accepted
 * asymmetry, reported (P2.5 review item 6): DELETE /api/account is a
 * password ORACLE — it verifies the presented password once per call
 * with NO throttle, while the identical verification inside
 * password-change sits behind the /api/auth/* limiter. Defense in
 * depth: an attacker reaching this endpoint already holds a live
 * session cookie (deleting with a KNOWN password needs no oracle —
 * the endpoint adds guess-verification, not new access), every guess
 * still costs a full bcrypt verify, and the blast radius is the
 * session-holder's own account. Throttling would need a 02 Q7
 * bucket-scope change (contract-level), not a local patch.
 */
final class AccountRoutes
{
    public static function register(Router $router, AppContext $context): void
    {
        $config = $context->config;
        $users = new UserService($context->db());
        $guard = new SessionGuard(new SessionStore($context->db(), $config), $config);

        $router->add('PUT', '/api/account/settings', static function (
            Request $request,
        ) use ($users, $guard): Response {
            $userId = (string) $guard->requireSession($request)['user']['id'];

            $body = $request->body;
            $displayName = null;
            $allowTefDownload = null;
            $theme = null;
            $hasField = false;

            if (array_key_exists('displayName', $body)) {
                $hasField = true;
                if (!is_string($body['displayName']) || trim($body['displayName']) === '') {
                    throw new ApiException(
                        'validation_error',
                        'displayName must be a non-empty string',
                    );
                }
                $displayName = trim($body['displayName']);
                // Width bound: users.display_name is VARCHAR(64)
                // (0001) — an oversized value must surface as 400
                // validation_error, never SQLSTATE 22001 → 500.
                Validation::columnWidth(
                    'display name',
                    $displayName,
                    Validation::MAX_DISPLAY_NAME_LENGTH,
                );
            }
            if (array_key_exists('allowTefDownload', $body)) {
                $hasField = true;
                if (!is_bool($body['allowTefDownload'])) {
                    throw new ApiException(
                        'validation_error',
                        'allowTefDownload must be a boolean',
                    );
                }
                $allowTefDownload = $body['allowTefDownload'];
            }
            // FR-7.3 (P3.6): theme joins the settings field set (02
            // §Backend: "theme joins when themes land"). The value
            // domain is the FR's dark/light pair — anything else is a
            // 400 validation_error, never a stored oddity.
            if (array_key_exists('theme', $body)) {
                $hasField = true;
                if (
                    !is_string($body['theme']) ||
                    ($body['theme'] !== 'dark' && $body['theme'] !== 'light')
                ) {
                    throw new ApiException(
                        'validation_error',
                        'theme must be "dark" or "light"',
                    );
                }
                $theme = $body['theme'];
            }
            if (!$hasField) {
                throw new ApiException(
                    'validation_error',
                    'provide displayName, allowTefDownload and/or theme'
                    . ' (defaultInstrument is post-v1)',
                );
            }

            $row = $users->updateSettings($userId, $displayName, $allowTefDownload, $theme);

            return new Response(200, UserService::serialize($row));
        });

        $router->add('DELETE', '/api/account', static function (
            Request $request,
        ) use ($users, $guard, $config): Response {
            $userId = (string) $guard->requireSession($request)['user']['id'];

            // Trim-everywhere contract (P2.5 review item 2): register,
            // login and password-change ALL trim via requireString, so
            // NO stored hash can correspond to a password with
            // leading/trailing whitespace — a raw read here would let
            // a user who registered WITH a trailing space log in but
            // never delete (the mock's raw-read justification —
            // "trimming would verify the wrong value" — is vacuous:
            // nothing trimmed at write time can end in whitespace).
            // Trimmed here to match; the mock still verifies raw
            // (wire divergence reported — reachable only for that
            // same trailing-space registrant, since the mock trims at
            // register too).
            $password = $request->body['password'] ?? null;
            if (!is_string($password) || trim($password) === '') {
                throw new ApiException(
                    'validation_error',
                    'the current password is required (05 FR-1.1.3)',
                );
            }
            $password = trim($password);

            $user = $users->findById($userId);
            if ($user === null || !password_verify($password, (string) $user['password_hash'])) {
                // Pinned mapping (02 code→status + mock): the wrong
                // current password is an auth failure, not a
                // validation one — same code as password-change.
                throw new ApiException('invalid_credentials', 'current password is incorrect');
            }

            $users->delete($userId);

            // Mock parity: the session row cascades away with the
            // user, so the presented cookie is cleared — it must not
            // linger as a stale-looking artifact.
            return new Response(
                200,
                ['ok' => true],
                ['Set-Cookie' => SessionCookie::cleared($config, $request->https)],
            );
        });
    }
}