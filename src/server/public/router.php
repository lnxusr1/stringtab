<?php

declare(strict_types=1);

/**
 * Serving shell for `php -S` (02 Q4: same-origin deployment preferred —
 * this script serves BOTH the built frontend (dist/) and /api from one
 * origin, so dev and e2e can exercise the real httpOnly/SameSite=Lax
 * cookie behaviour without a Vite proxy or CORS anywhere).
 *
 * Run (repo root):
 *   php -S localhost:8788 src/server/public/router.php
 *
 * Port 8788 is the real-backend dev port; the P0.6 mock owns 8787
 * (docs/mock-server.md) — they must not collide. Override with the
 * SERVER_PORT env var when scripting (docs: development-setup.md
 * §Addendum).
 *
 * Routing rules:
 *   /api/*    → the tiny router (JSON only; 404/405/500 in the 02 error
 *               envelope). Unknown /api routes answer 404, never the SPA.
 *   anything  → static file under dist/ (STATIC_DIR env override);
 *               missing files fall back to dist/index.html (SPA routing).
 *
 * Static handling is deliberately minimal: dev-grade MIME map, no
 * cache headers, path-traversal guarded via realpath(). Production
 * serving is Apache (02 Q4) — this file is the dev/e2e story only.
 */

require_once __DIR__ . '/../bootstrap.php';

use StringTab\Server\ApiException;
use StringTab\Server\AppContext;
use StringTab\Server\Config;
use StringTab\Server\Log;
use StringTab\Server\Request;
use StringTab\Server\Response;
use StringTab\Server\Router;

$repoRoot = dirname(__DIR__, 3);
$staticDir = realpath(getenv('STATIC_DIR') ?: $repoRoot . '/dist') ?: false;

/**
 * Security response headers (2026-12-27 security review, SEC-002 /
 * SEC-005). Applied ONCE per request, up front — the php -S router
 * script runs for every request, so every response this shell emits
 * (API envelopes, static files, SPA fallback, error paths) carries
 * them.
 *
 *   - CSP: strict script-src 'self' (the pre-paint theme script lives
 *     in public/theme-init.js precisely so no 'unsafe-inline' is
 *     needed for scripts). style-src keeps 'unsafe-inline' for the
 *     index.html <style> block. frame-ancestors 'none' kills
 *     clickjacking (X-Frame-Options is the legacy belt-and-braces).
 *   - X-Content-Type-Options: nosniff stops MIME sniffing.
 *   - Referrer-Policy: no-referrer — verification/reset tokens ride
 *     URL fragments; never leak anything in Referer.
 *   - X-Powered-By stripped (SEC-005): production hosts additionally
 *     set expose_php=Off (docs/ops-runbook.md §8).
 *
 * HSTS is deliberately NOT set here: this shell serves plain http in
 * dev; the production vhost directives (TLS + HSTS) are documented in
 * docs/ops-runbook.md §8.
 */
function sendSecurityHeaders(): void
{
    header_remove('X-Powered-By');
    header(
        "Content-Security-Policy: "
        . "default-src 'self'; "
        . "script-src 'self'; "
        . "style-src 'self' 'unsafe-inline'; "
        . "img-src 'self' data:; "
        . "font-src 'self'; "
        . "connect-src 'self'; "
        . "worker-src 'self'; "
        . "manifest-src 'self'; "
        . "frame-ancestors 'none'; "
        . "base-uri 'none'; "
        . "form-action 'self'"
    );
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: DENY');
    header('Referrer-Policy: no-referrer');
}

sendSecurityHeadersIfNotApache();

/**
 * Under Apache (mod_php) the vhost sets these via mod_headers
 * (stringtab-app.inc). Emitting them here too would DUPLICATE every
 * header on /api responses — and the vhost cannot dedupe them:
 * mod_headers processes response headers in the fixup phase, which
 * runs BEFORE mod_php's handler, so `Header always unset` never sees
 * what PHP adds afterwards (verified live 2026-12-27: CSP/nosniff/
 * X-Frame-Options/Referrer-Policy each arrived twice on /api).
 * php -S (dev/e2e, SAPI 'cli') has no vhost, so the shell emits them
 * itself — same policy string either way; keep the two in sync.
 */
function sendSecurityHeadersIfNotApache(): void
{
    if (PHP_SAPI !== 'apache2handler' && PHP_SAPI !== 'apache2filter') {
        sendSecurityHeaders();
    }
}

/** Emit a Response and finish. */
function sendResponse(Response $response): void
{
    http_response_code($response->status);

    // Default content type by payload shape: JSON for array payloads,
    // octet-stream for raw string bodies (P3.5 TEF downloads). A handler
    // that sets its own Content-Type (e.g. text/tab-export) wins.
    $hasContentType = in_array('content-type', array_map('strtolower', array_keys($response->headers)), true);
    if (!$hasContentType) {
        header('Content-Type: ' . (is_array($response->payload)
            ? 'application/json; charset=utf-8'
            : 'application/octet-stream'));
    }
    foreach ($response->headers as $name => $value) {
        header("$name: $value");
    }
    echo is_array($response->payload)
        ? json_encode($response->payload, JSON_UNESCAPED_SLASHES)
        : $response->payload;
}

/** Serve a static file from dist/ (dev-grade MIME map). */
function sendStaticFile(string $absolutePath): void
{
    $mimeTypes = [
        'html' => 'text/html; charset=utf-8',
        'js' => 'text/javascript; charset=utf-8',
        'mjs' => 'text/javascript; charset=utf-8',
        'css' => 'text/css; charset=utf-8',
        'json' => 'application/json; charset=utf-8',
        'webmanifest' => 'application/manifest+json; charset=utf-8',
        'svg' => 'image/svg+xml',
        'png' => 'image/png',
        'jpg' => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'webp' => 'image/webp',
        'gif' => 'image/gif',
        'ico' => 'image/x-icon',
        'woff' => 'font/woff',
        'woff2' => 'font/woff2',
        'ttf' => 'font/ttf',
        'map' => 'application/json; charset=utf-8',
        'txt' => 'text/plain; charset=utf-8',
        'xml' => 'application/xml; charset=utf-8',
    ];
    $extension = strtolower(pathinfo($absolutePath, PATHINFO_EXTENSION));

    header('Content-Type: ' . ($mimeTypes[$extension] ?? 'application/octet-stream'));
    readfile($absolutePath);
}

$path = rawurldecode((string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH));

// A decoded path containing NUL would make realpath() — and every other
// filesystem probe below — throw ValueError (PHP 8+), which the php -S
// shell turns into an HTML error page + stack trace in the log. Reject
// it with the 404 JSON envelope before anything touches the filesystem.
if (str_contains($path, "\0")) {
    http_response_code(404);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode([
        'error' => ['code' => 'not_found', 'message' => 'invalid request path'],
    ]);

    return;
}

// --- API namespace: JSON only, tiny router, 02 error contract ---------
if (str_starts_with($path, '/api')) {
    try {
        $config = Config::fromEnvFile();
        $context = new AppContext($config);

        // Body ceiling mirrors docs/mock-server.md: the largest legal
        // song document plus headroom for the rest of the payload.
        $request = Request::fromGlobals($config->maxDocumentBytes + 64 * 1024);

        // CSRF posture (02 §Backend): SameSite=Lax + Origin check on
        // non-GET state-changing endpoints. A missing Origin header is
        // allowed (non-browser clients: curl, smoke tests); GET is
        // exempt by definition — including GET /api/auth/verify, the
        // top-level email-link navigation (02). Same-origin always
        // passes; ALLOWED_ORIGINS adds dev-server origins.
        if ($request->method !== 'GET') {
            $origin = $request->header('origin');
            if ($origin !== null && $origin !== '') {
                // Scheme detection lives in Request::fromGlobals (the
                // superglobal stays confined there — Request docblock).
                $scheme = $request->https ? 'https' : 'http';
                $sameOrigin = $scheme . '://' . (string) ($_SERVER['HTTP_HOST'] ?? '');
                if ($origin !== $sameOrigin
                    && !in_array($origin, $config->allowedOrigins, true)
                ) {
                    throw new ApiException('forbidden', 'origin not allowed (CSRF protection)');
                }
            }
        }

        $router = new Router();
        (require dirname(__DIR__) . '/routes.php')($router, $context);

        $response = $router->dispatch($request->method, $path, $request->query, $request);
        sendResponse($response);
    } catch (ApiException $exception) {
        sendResponse(Response::fromException($exception));
    } catch (Throwable $throwable) {
        // 500 envelope (02: 5xx server error). Log the class+message only:
        // request bodies and config values must never reach the log. The
        // path and the message are request-derived (exception messages
        // echo them — the router's contract violation names the path),
        // so control characters are stripped first: '/api/x%0a' must not
        // be able to forge log lines (P2.2 review item 4).
        error_log(sprintf(
            '[stringtab-api] unhandled %s %s: %s: %s',
            Log::sanitize((string) ($_SERVER['REQUEST_METHOD'] ?? '?')),
            Log::sanitize($path),
            $throwable::class,
            Log::sanitize($throwable->getMessage()),
        ));
        sendResponse(new Response(
            500,
            ['error' => ['code' => ApiException::INTERNAL_ERROR, 'message' => 'internal server error']],
        ));
    }
    return;
}

// --- Static layer: dist/ + SPA fallback -------------------------------
if ($staticDir === false || !is_dir($staticDir)) {
    http_response_code(503);
    header('Content-Type: application/json; charset=utf-8');
    // Deliberately NOT internal_error: this is a missing deployment
    // artifact, not a server fault — the code tells the operator exactly
    // what to do about it.
    echo json_encode([
        'error' => [
            'code' => 'frontend_build_missing',
            'message' => 'frontend build not found — run npm run build first',
        ],
    ]);

    return;
}

$requested = realpath($staticDir . $path);
if ($requested !== false
    && str_starts_with($requested, $staticDir . DIRECTORY_SEPARATOR)
    && is_file($requested)
) {
    sendStaticFile($requested);

    return;
}

// SPA fallback: unknown non-API paths render the app shell (client-side
// routing owns everything below /).
$indexFile = $staticDir . '/index.html';
if (is_file($indexFile)) {
    http_response_code(200);
    sendStaticFile($indexFile);

    return;
}

http_response_code(404);
header('Content-Type: application/json; charset=utf-8');
echo json_encode([
    'error' => ['code' => 'not_found', 'message' => 'no such page'],
]);