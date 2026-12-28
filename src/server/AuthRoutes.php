<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Auth endpoints (P2.2, 06 roadmap; 05 F1.1 rules; 02 §Backend session
 * design, token policy, rate limiting, error contract).
 *
 * Wire shapes mirror docs/mock-server.md exactly — the frontend was
 * built against the mock and swaps to this backend via VITE_API_BASE
 * alone, so statuses, codes, messages, and payloads are contract, not
 * suggestion. Notable pins:
 *   - register → 201 publicAccount; verification mail sent; relay
 *     failure persists the account unverified + 502 email_send_failed
 *     (no rollback — FR-1.1.1)
 *   - login blocked while email_verified_at is null (403
 *     email_unverified); accepts username OR email in the `username`
 *     field (superset of the mock — reported)
 *   - anti-enumeration: resend-verification and password-reset return
 *     IDENTICAL responses whether or not the email matches (02); the
 *     login path additionally spends equal bcrypt time on the
 *     no-user-matched branch (timing oracle, P2.2 review item 1)
 *   - session fixation hygiene (02 Q6): session id regenerated on
 *     login, on verification consumed, on password change — and a
 *     presented session is DESTROYED on login, not merely shadowed
 *     (P2.2 review item 6)
 *   - rate limiting (02 Q7): every state-changing /api/auth/* endpoint
 *     PLUS the token-consuming GET /api/auth/verify; GET /api/auth/me
 *     is exempt
 */
final class AuthRoutes
{
    /** Anti-enumeration bodies (02): identical for match/no-match. */
    private const RESEND_GENERIC_MESSAGE =
        'If that email belongs to an unverified account, a verification link has been sent.';
    private const RESET_GENERIC_MESSAGE =
        'If an account exists for that email, a password reset link has been sent.';

    /**
     * Fixed bcrypt hash for the timing equalizer (P2.2 review item 1).
     * Lazy + cached: password_hash costs ~50ms BY DESIGN, and php -S
     * keeps one process alive across requests — so this computes at
     * most once per server lifetime, never per request. The password
     * can never match a real account, and the hash never leaves this
     * module.
     */
    private static ?string $timingEqualizerHash = null;

    private static function timingEqualizerHash(): string
    {
        return self::$timingEqualizerHash ??= password_hash(
            'stringtab-timing-equalizer-no-account-matches-this',
            PASSWORD_DEFAULT,
        );
    }

    /** v4 UUID for the seeded demo song (server-minted, not client). */
    private static function demoSongId(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($bytes), 4));
    }

    public static function register(Router $router, AppContext $context): void
    {
        $config = $context->config;
        $users = new UserService($context->db());
        $sessions = new SessionStore($context->db(), $config);
        $tokens = new TokenStore($context->db(), $config);
        $limiter = new RateLimiter($context->db());
        $authMailer = new AuthMailer(MailerFactory::fromConfig($config), $config);
        // Demo-song seed lane (owner decision 2026-12-28): built beside
        // the other services — the register closure captures services,
        // not $context.
        $songs = new SongService($context->db(), $config);

        // 02 Q7: AUTH_RATE_LIMIT_PER_MIN wraps every state-changing
        // /api/auth/* endpoint (per-IP fixed window).
        $guarded = static fn (callable $handler): callable => static function (
            Request $request,
            array $params,
        ) use ($handler, $limiter, $config) {
            $limiter->enforce('auth', $request->clientIp, $config->authRateLimitPerMin);

            return $handler($request, $params);
        };

        // Shared session gate (P2.3 extraction — the songs routes use
        // the identical primitive via SessionGuard).
        $guard = new SessionGuard($sessions, $config);

        $router->add('POST', '/api/auth/register', $guarded(
            static function (Request $request) use (
                $users,
                $tokens,
                $authMailer,
                $config,
                $songs,
            ): Response {
                // Validation order pinned by the mock (docs/mock-server.md).
                $username = $request->requireString('username');
                $email = $request->requireString('email');
                $password = $request->requireString('password');
                $displayName = is_string($request->body['displayName'] ?? null)
                    ? trim((string) $request->body['displayName'])
                    : '';

                Validation::username($username);
                if (ReservedUsernames::isReserved($username, $config)) {
                    throw new ApiException('username_reserved', 'that username is reserved');
                }
                Validation::password($password);
                Validation::email($email);
                // Column-width bound (P2.2 review item 2): users.
                // display_name is VARCHAR(64) — an oversized value used
                // to reach the INSERT as SQLSTATE 22001 → 500.
                Validation::displayName($displayName);

                // Disclosure pinned in 02: registration is a commitment
                // flow — the registering user gets actionable collision
                // feedback (the reserved list is public; the endpoint is
                // rate-limited like the rest of /api/auth/*).
                if ($users->findByIdentifier($username) !== null) {
                    throw new ApiException('username_taken', 'that username is already taken');
                }
                if ($users->findByEmail($email) !== null) {
                    throw new ApiException('email_taken', 'that email is already registered');
                }

                $user = $users->create(
                    $username,
                    $email,
                    $password,
                    $displayName !== '' ? $displayName : $username,
                );

                // Demo-song seed (owner decision 2026-12-28): every new
                // account's first library song is the owner-authored
                // demo (DemoSong.php, generated from the owner's TEF) —
                // an empty library was the first-run cold start. Opt-out:
                // body `seed_demo: false` skips the seed (the e2e
                // suite's row-count lanes register without it; the
                // dedicated e2e pin exercises the default-on path). A
                // seed failure must not fail registration: the account
                // exists and the demo is a courtesy, not user data.
                if (($request->body['seed_demo'] ?? true) !== false) {
                    try {
                        $songs->create(
                            $user['id'],
                            self::demoSongId(),
                            DemoSong::TITLE,
                            DemoSong::ARTIST,
                            null,
                            json_decode(
                                DemoSong::DOCUMENT,
                                true,
                                512,
                                JSON_THROW_ON_ERROR,
                            ),
                            DemoSong::SLUG,
                            [],
                            null,
                            DemoSong::COPYRIGHT,
                        );
                    } catch (\Throwable $seedError) {
                        error_log(
                            '[stringtab-demo-seed] registration seed failed '
                            . 'for ' . Log::sanitize($user['id']) . ': '
                            . Log::sanitize($seedError->getMessage()),
                        );
                    }
                }

                $rawToken = $tokens->issue($user['id'], TokenStore::KIND_VERIFY);
                try {
                    $authMailer->sendVerification($user['email'], $rawToken);
                } catch (MailDeliveryException) {
                    // FR-1.1.1: the account persists unverified — no
                    // rollback — and the re-send path is the recovery.
                    throw new ApiException(
                        'email_send_failed',
                        'verification email could not be delivered — re-send it from the app',
                    );
                }

                return new Response(201, UserService::serialize($user));
            },
        ));

        $router->add('POST', '/api/auth/login', $guarded(
            static function (Request $request) use (
                $users,
                $sessions,
                $config,
            ): Response {
                $identifier = $request->requireString('username');
                $password = $request->requireString('password');
                $rememberMe = ($request->body['rememberMe'] ?? null) === true;

                $user = $users->findByIdentifier($identifier);
                // Timing-oracle guard (P2.2 review item 1): the old code
                // skipped password_verify entirely when no user matched
                // — a ~20x timing gap leaking username AND email
                // existence. The null path now verifies against a fixed
                // dummy hash, so both branches cost the same bcrypt
                // computation.
                $hash = $user !== null
                    ? (string) $user['password_hash']
                    : self::timingEqualizerHash();
                if ($user === null || !password_verify($password, $hash)) {
                    // One code for both failure modes — no enumeration.
                    throw new ApiException('invalid_credentials', 'wrong username or password');
                }
                if ($user['email_verified_at'] === null) {
                    // FR-1.1.1: login blocked until the email is verified.
                    throw new ApiException(
                        'email_unverified',
                        'verify your email address before logging in',
                    );
                }

                // Session-fixation hygiene (02 Q6): login ALWAYS creates
                // a fresh session id — and the presented one is
                // DESTROYED, not merely shadowed (P2.2 review item 6):
                // a leaked pre-login cookie must not stay valid after
                // re-login. The mock's handleLogin only creates a fresh
                // session (flagged theatrical in review); the wire shape
                // is identical either way (200 publicAccount +
                // Set-Cookie), so this is server-state hygiene only —
                // no response-shape divergence.
                $presentedId = SessionCookie::rawIdFromRequest($request, $config);
                if ($presentedId !== null) {
                    $sessions->destroy($presentedId);
                }
                $rawSessionId = $sessions->create(
                    (string) $user['id'],
                    $rememberMe,
                );
                $maxAge = $rememberMe
                    ? $config->rememberMeDays * 86400
                    : $config->sessionLifetimeMinutes * 60;

                return new Response(
                    200,
                    UserService::serialize($user),
                    ['Set-Cookie' => SessionCookie::build($config, $rawSessionId, $maxAge, $request->https)],
                );
            },
        ));

        $router->add('POST', '/api/auth/logout', $guarded(
            static function (Request $request) use ($sessions, $guard, $config): Response {
                // Resolves (or 401s) the session purely to enforce
                // authentication; the id comes from the cookie.
                $guard->requireSession($request);
                $rawId = SessionCookie::rawIdFromRequest($request, $config);
                if ($rawId !== null) {
                    $sessions->destroy($rawId);
                }

                return new Response(
                    200,
                    ['ok' => true],
                    ['Set-Cookie' => SessionCookie::cleared($config, $request->https)],
                );
            },
        ));

        $router->add('GET', '/api/auth/me', static function (Request $request) use (
            $users,
            $guard,
        ): Response {
            // Deliberately NOT rate-limited (02 Q7 scope: state-changing
            // endpoints + verify only).
            $session = $guard->requireSession($request);
            // Re-read the full row: the session store's user projection
            // omits createdAt/settings, and the wire contract is the
            // full publicAccount shape (docs/mock-server.md).
            $user = $users->findById((string) $session['user']['id']);
            if ($user === null) {
                throw new ApiException('unauthenticated', 'login required');
            }

            return new Response(200, UserService::serialize($user));
        });

        $router->add('GET', '/api/auth/verify', $guarded(
            static function (Request $request) use (
                $users,
                $tokens,
                $sessions,
                $config,
            ): Response {
                $rawToken = $request->query['token'] ?? null;
                $row = is_string($rawToken) && $rawToken !== ''
                    ? $tokens->consume(TokenStore::KIND_VERIFY, $rawToken)
                    : null;
                if ($row === null) {
                    // Expired / already used / unknown — one code (02).
                    throw new ApiException(
                        'verification_token_invalid',
                        'verification link is invalid, expired or already used',
                    );
                }

                $users->markEmailVerified((string) $row['user_id']);

                $headers = [];
                // Privilege change → session regeneration (02 Q6), when
                // this browser happens to hold a session.
                $rawSessionId = SessionCookie::rawIdFromRequest($request, $config);
                if ($rawSessionId !== null) {
                    $session = $sessions->read($rawSessionId);
                    if ($session !== null) {
                        $sessions->destroy($rawSessionId);
                        $nextId = $sessions->create(
                            (string) $session['session']['user_id'],
                            (int) $session['session']['remember_me'] === 1,
                        );
                        $maxAge = (int) $session['session']['remember_me'] === 1
                            ? $config->rememberMeDays * 86400
                            : $config->sessionLifetimeMinutes * 60;
                        $headers['Set-Cookie'] = SessionCookie::build(
                            $config,
                            $nextId,
                            $maxAge,
                            $request->https,
                        );
                    }
                }

                return new Response(
                    200,
                    ['ok' => true, 'message' => 'Email verified. You can log in now.'],
                    $headers,
                );
            },
        ));

        $router->add('POST', '/api/auth/resend-verification', $guarded(
            static function (Request $request) use (
                $users,
                $tokens,
                $authMailer,
            ): Response {
                $email = $request->requireString('email');
                $user = $users->findByEmail($email);

                // Anti-enumeration (02/FR-1.1.1): only pending-verification
                // accounts trigger a send; everyone else gets the identical
                // response with no send.
                if ($user !== null && $user['email_verified_at'] === null) {
                    $rawToken = $tokens->issue((string) $user['id'], TokenStore::KIND_VERIFY);
                    try {
                        $authMailer->sendVerification((string) $user['email'], $rawToken);
                    } catch (MailDeliveryException) {
                        throw new ApiException(
                            'email_send_failed',
                            'verification email could not be delivered — try again later',
                        );
                    }
                }

                return new Response(200, ['ok' => true, 'message' => self::RESEND_GENERIC_MESSAGE]);
            },
        ));

        $router->add('POST', '/api/auth/password-reset', $guarded(
            static function (Request $request) use ($users, $tokens, $authMailer): Response {
                $email = $request->requireString('email');
                $user = $users->findByEmail($email);

                if ($user !== null) {
                    $rawToken = $tokens->issue(
                        (string) $user['id'],
                        TokenStore::KIND_PASSWORD_RESET,
                    );
                    try {
                        $authMailer->sendPasswordReset((string) $user['email'], $rawToken);
                    } catch (MailDeliveryException $exception) {
                        // 02 token policy: a reset-send failure is logged
                        // server-side (admin-mediated fallback, FR-1.1.6)
                        // and NEVER returned — the anti-enumeration
                        // response must not flicker on relay health.
                        // The exception message can carry server
                        // responses — sanitize before the log (P2.2
                        // review item 4: no control chars in logs).
                        error_log(
                            '[stringtab-mail] password-reset send failed for'
                            . ' the matched account: ' . Log::sanitize($exception->getMessage()),
                        );
                    }
                }

                return new Response(200, ['ok' => true, 'message' => self::RESET_GENERIC_MESSAGE]);
            },
        ));

        $router->add('POST', '/api/auth/password-reset/confirm', $guarded(
            static function (Request $request) use (
                $users,
                $tokens,
                $sessions,
            ): Response {
                $token = $request->requireString('token');
                $newPassword = $request->requireString('newPassword');

                // Peek before consuming so a too-weak replacement does
                // not burn a perfectly good token (mock order: token
                // validity, then password strength).
                if ($tokens->findLive(TokenStore::KIND_PASSWORD_RESET, $token) === null) {
                    throw new ApiException(
                        'reset_token_invalid',
                        'reset link is invalid, expired or already used',
                    );
                }
                Validation::password($newPassword);

                // consume() re-checks validity atomically — a concurrent
                // consume loses here instead of double-applying.
                $row = $tokens->consume(TokenStore::KIND_PASSWORD_RESET, $token);
                if ($row === null) {
                    throw new ApiException(
                        'reset_token_invalid',
                        'reset link is invalid, expired or already used',
                    );
                }
                if ($users->findById((string) $row['user_id']) === null) {
                    // Account vanished between issue and confirm — same
                    // code; the UI offers "request a new link" (FR-1.1.6).
                    throw new ApiException(
                        'reset_token_invalid',
                        'reset link is invalid, expired or already used',
                    );
                }

                $users->setPassword((string) $row['user_id'], $newPassword);
                // Hygiene beyond the mock: a completed reset revokes
                // EVERY session of the account (02 Q6 privilege-change
                // framing; the response shape is unchanged).
                $sessions->destroyAllForUser((string) $row['user_id']);

                return new Response(200, ['ok' => true]);
            },
        ));

        $router->add('POST', '/api/auth/password-change', $guarded(
            static function (Request $request) use (
                $users,
                $sessions,
                $guard,
                $config,
            ): Response {
                $session = $guard->requireSession($request);
                $currentPassword = $request->requireString('currentPassword');
                $newPassword = $request->requireString('newPassword');

                $user = $users->findById((string) $session['user']['id']);
                if ($user === null
                    || !password_verify($currentPassword, (string) $user['password_hash'])
                ) {
                    // invalid_credentials is pinned to 401 in 02's
                    // code→status map (mock pins this mapping too).
                    throw new ApiException('invalid_credentials', 'current password is incorrect');
                }
                Validation::password($newPassword);

                $users->setPassword((string) $user['id'], $newPassword);

                // Privilege change → session regeneration (02 Q6):
                // destroy the presented session, issue a fresh id.
                $rawId = SessionCookie::rawIdFromRequest($request, $config);
                if ($rawId !== null) {
                    $sessions->destroy($rawId);
                }
                $nextId = $sessions->create(
                    (string) $user['id'],
                    (int) $session['session']['remember_me'] === 1,
                );
                $maxAge = (int) $session['session']['remember_me'] === 1
                    ? $config->rememberMeDays * 86400
                    : $config->sessionLifetimeMinutes * 60;

                return new Response(
                    200,
                    UserService::serialize($user),
                    ['Set-Cookie' => SessionCookie::build($config, $nextId, $maxAge, $request->https)],
                );
            },
        ));
    }
}