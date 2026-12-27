<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Tiny router (02 Q5: plain PHP, no framework). Routes are registered as
 * METHOD + path pattern with `{param}` segments; dispatch returns a
 * Response. This router knows nothing about PDO, static files, or PHP
 * superglobals — src/server/public/router.php is the serving shell.
 *
 * Behaviour pinned by 02 / docs/mock-server.md:
 *   - unknown /api path            → 404 not_found (JSON error envelope)
 *   - known path, wrong method     → 405 with an Allow header
 *   - handler throws ApiException  → its mapped status + error envelope
 *
 * Handler return contract (see add()): Response passes through, arrays
 * are wrapped as 200 JSON, strings are sent verbatim as the 200 body
 * (P3.5 TEF download endpoint), anything else is a handler bug and
 * fails loudly.
 *
 * Route patterns are compiled with the /D modifier: PHP's '$' anchor
 * otherwise matches BEFORE a trailing newline, so
 * 'POST /api/auth/register%0a' reached the register handler (P2.2
 * review item 4 — demonstrated live). With /D the anchor means end of
 * string, full stop.
 *
 * Handler argument contract (P2.2): `handler(Request $request, array
 * $params)` — the Request value object carries method/path/query/body/
 * cookies/headers/client IP so handlers never touch superglobals.
 * dispatch() accepts an optional pre-built Request; when omitted (unit
 * tests, CLI probes) a synthetic one is built from the dispatch
 * arguments with an empty body/cookies/headers.
 *
 * Any other Throwable propagates to the serving shell, which turns it
 * into a 500 internal_error envelope and logs it (never the request
 * body, never config values — 02 §Backend: no secrets in logs).
 */
final class Router
{
    /** @var array<string, array{methods: array<string, callable>, regex: string, paramNames: list<string>}> */
    private array $routes = [];

    /**
     * Register a route. $handler is a callable(Request $request, array
     * $params): array|string|Response — arrays are wrapped as 200 JSON,
     * strings are sent verbatim as the 200 response body (the P3.5 TEF
     * download endpoint relies on this), Response passes through.
     * Literal pattern segments are regex-quoted, so characters like '.'
     * in a version segment match themselves only. The compiled regex
     * carries /D so '$' cannot match before a trailing newline.
     */
    public function add(string $method, string $pattern, callable $handler): void
    {
        $method = strtoupper($method);
        $paramNames = [];
        $regex = self::patternToRegex($pattern, $paramNames);
        // Re-adding the same pattern (e.g. GET + POST on one path) must
        // MERGE methods, not replace the route entry.
        if (!isset($this->routes[$pattern])) {
            $this->routes[$pattern] = [
                'methods' => [],
                // /D: '$' anchors at the absolute end — without it a
                // trailing newline (register%0a) still "matched" (P2.2
                // review item 4).
                'regex' => '#^' . $regex . '$#D',
                'paramNames' => $paramNames,
            ];
        }
        $this->routes[$pattern]['methods'][$method] = $handler;
    }

    /**
     * @param array<string, string> $query
     */
    public function dispatch(
        string $method,
        string $path,
        array $query = [],
        ?Request $request = null,
    ): Response {
        $method = strtoupper($method);
        $request ??= new Request($method, $path, $query, [], [], [], 'unknown');
        $pathMatchedAnyMethod = false;

        foreach ($this->routes as $route) {
            if (!preg_match($route['regex'], $path, $matches)) {
                continue;
            }
            $pathMatchedAnyMethod = true;
            if (!isset($route['methods'][$method])) {
                continue;
            }
            array_shift($matches); // full-match entry
            $params = array_combine(
                $route['paramNames'],
                array_map('rawurldecode', $matches),
            ) ?: [];
            $result = ($route['methods'][$method])($request, $params);

            if ($result instanceof Response) {
                return $result;
            }
            if (is_array($result)) {
                return Response::json($result);
            }
            if (is_string($result)) {
                // Raw body passthrough (e.g. a .tef file payload, P3.5).
                // sendResponse() echoes string payloads and defaults the
                // content type to octet-stream unless the Response sets one.
                return new Response(200, $result);
            }

            // Anything else contradicts the documented handler contract —
            // better a loud 500 (with the offending type in the log) than
            // a silently fabricated '{"ok": true}'.
            throw new \LogicException(sprintf(
                'route handler for %s %s returned %s — contract is array|string|Response',
                $method,
                $path,
                get_debug_type($result),
            ));
        }

        if ($pathMatchedAnyMethod) {
            $error = new ApiException(
                'method_not_allowed',
                'method not allowed for this endpoint',
                405,
            );

            return new Response(
                $error->getCode(),
                $error->toEnvelope(),
                ['Allow' => $this->allowedMethodsFor($path)],
            );
        }

        return new Response(404, [
            'error' => [
                'code' => 'not_found',
                'message' => 'no such endpoint',
            ],
        ]);
    }

    private function allowedMethodsFor(string $path): string
    {
        $methods = [];
        foreach ($this->routes as $route) {
            if (preg_match($route['regex'], $path)) {
                $methods = array_keys($route['methods']);
                break;
            }
        }

        return implode(', ', $methods);
    }

    /**
     * Compile a route pattern into a regex: {param} segments become
     * capture groups (names collected into $paramNames), every literal
     * character is preg_quote'd — without that, '/api/v1.0/x' would also
     * match '/api/v1x0/x' because '.' is a regex metacharacter.
     *
     * @param list<string> $paramNames
     */
    private static function patternToRegex(string $pattern, array &$paramNames): string
    {
        $segments = preg_split(
            '/(\{[A-Za-z_][A-Za-z0-9_]*\})/',
            $pattern,
            -1,
            PREG_SPLIT_DELIM_CAPTURE,
        ) ?: [];

        $regex = '';
        foreach ($segments as $segment) {
            if (preg_match('/^\{([A-Za-z_][A-Za-z0-9_]*)\}$/', $segment, $matches) === 1) {
                $paramNames[] = $matches[1];
                $regex .= '([^/]+)';

                continue;
            }
            $regex .= preg_quote($segment, '#');
        }

        return $regex;
    }
}