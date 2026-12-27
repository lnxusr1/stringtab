<?php

declare(strict_types=1);

use StringTab\Server\AccountRoutes;
use StringTab\Server\AppContext;
use StringTab\Server\AuthRoutes;
use StringTab\Server\PublicRoutes;
use StringTab\Server\Router;
use StringTab\Server\ShareRoutes;
use StringTab\Server\SongsRoutes;

/**
 * Route table (02 §Backend endpoint namespace).
 *   P2.1 — health only.
 *   P2.2 — /api/auth/* (register, login, logout, me, verify,
 *          resend-verification, password-reset + confirm,
 *          password-change) — docs/mock-server.md is the contract.
 *   P2.3 — /api/songs* (list/get/create/update/delete, optimistic
 *          version concurrency, tombstone deletes, ?since= deltas).
 *   P2.5 — /api/account* (settings update, permanent deletion — the
 *          contract endpoints the mock always had and the real
 *          backend gained with the accounts UI).
 *   P3.5 — /api/songs/{id}/share* (grant/revoke/update/list — 05
 *          FR-10.1.x) and /api/public/@{username}/{songSlug}(+/tef)
 *          (learn view + viewer download — 05 F10). Wire shapes are
 *          pinned in docs/mock-server.md (P3.5 section).
 *
 * @param AppContext $context
 */
return static function (Router $router, AppContext $context): void {
    $router->add('GET', '/api/health', fn () => $context->healthCheck());

    AuthRoutes::register($router, $context);
    SongsRoutes::register($router, $context);
    ShareRoutes::register($router, $context);
    AccountRoutes::register($router, $context);
    PublicRoutes::register($router, $context);
};