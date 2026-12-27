<?php

declare(strict_types=1);

use StringTab\Server\ApiException;
use StringTab\Server\Request;
use StringTab\Server\Response;
use StringTab\Server\Router;

function buildTestRouter(): Router
{
    $router = new Router();
    $router->add('GET', '/api/health', static fn (): array => ['status' => 'ok']);
    $router->add('GET', '/api/songs/{id}', static fn (Request $request, array $params): array => $params);
    $router->add('POST', '/api/songs/{id}', static fn (): array => ['created' => true]);
    $router->add('GET', '/api/boom', static function (): array {
        throw new ApiException('song_not_found', 'no such song');
    });
    // P3.5 TEF download shape: a raw string body (0002 review item 2).
    $router->add('GET', '/api/raw', static fn (): string => "raw-bytes\x00\x01-not-really");
    // Contract violation: handlers must return array|string|Response.
    $router->add('GET', '/api/bad-return', static fn (): int => 42);

    return $router;
}

test('test_router_dispatch_returns_handler_payload_as_json', static function (): void {
    // GIVEN a router with a health route,
    // WHEN GET /api/health is dispatched,
    // THEN the payload comes back as a 200:
    $response = buildTestRouter()->dispatch('GET', '/api/health');

    Assert::eq(200, $response->status, 'status 200');
    Assert::eq(['status' => 'ok'], $response->payload, 'payload passes through');
});

test('test_router_unknown_route_answers_404_not_found_envelope', static function (): void {
    // GIVEN a request for an unregistered /api path,
    // WHEN dispatched,
    // THEN the answer is the 02 404 envelope (never the SPA shell):
    $response = buildTestRouter()->dispatch('GET', '/api/nope');

    Assert::eq(404, $response->status, 'status 404');
    Assert::eq(
        ['error' => ['code' => 'not_found', 'message' => 'no such endpoint']],
        $response->payload,
        '404 envelope',
    );
});

test('test_router_known_path_wrong_method_answers_405_with_allow', static function (): void {
    // GIVEN POST against a GET-only path,
    // WHEN dispatched,
    // THEN the answer is 405 with an Allow header listing the real methods:
    $response = buildTestRouter()->dispatch('POST', '/api/health');

    Assert::eq(405, $response->status, 'status 405');
    Assert::eq('GET', $response->headers['Allow'] ?? '', 'Allow header');
    Assert::eq('method_not_allowed', $response->payload['error']['code'] ?? '', '405 code');
});

test('test_router_extracts_path_params', static function (): void {
    // GIVEN a route with {id},
    // WHEN dispatched with a concrete id,
    // THEN the handler receives it as a param:
    $response = buildTestRouter()->dispatch('GET', '/api/songs/abc-123');

    Assert::eq(['id' => 'abc-123'], $response->payload, 'path param extracted');
});

test('test_router_lets_api_exceptions_escape_to_the_serving_shell', static function (): void {
    // GIVEN a handler that throws ApiException (the shell maps it —
    // Router stays framework-free),
    // WHEN dispatched, THEN the exception propagates untouched:
    try {
        buildTestRouter()->dispatch('GET', '/api/boom');
        Assert::true(false, 'ApiException should propagate');
    } catch (ApiException $exception) {
        Assert::eq(404, $exception->getCode(), 'exception reaches the shell with its status');
    }
});

test('test_response_from_exception_builds_envelope', static function (): void {
    // GIVEN an ApiException,
    // WHEN the shell wraps it via Response::fromException,
    // THEN status + envelope match the 02 contract:
    $response = Response::fromException(new ApiException('invalid_credentials', 'nope'));

    Assert::eq(401, $response->status, 'status from code table');
    Assert::eq(['error' => ['code' => 'invalid_credentials', 'message' => 'nope']], $response->payload, 'envelope');
});

test('test_router_string_handler_result_passes_through_as_200_raw_body', static function (): void {
    // GIVEN a handler returning a raw string (the P3.5 TEF download shape
    // — the old code swallowed it into {"ok": true}),
    // WHEN dispatched,
    // THEN the string is the 200 response body, verbatim:
    $response = buildTestRouter()->dispatch('GET', '/api/raw');

    Assert::eq(200, $response->status, 'status 200');
    Assert::eq("raw-bytes\x00\x01-not-really", $response->payload, 'string body passes through untouched');
});

test('test_router_handler_violating_the_return_contract_fails_loudly', static function (): void {
    // GIVEN a handler returning something outside array|string|Response,
    // WHEN dispatched, THEN it fails loudly instead of being silently
    // wrapped into a fabricated '{"ok": true}':
    Assert::throws(
        LogicException::class,
        static fn () => buildTestRouter()->dispatch('GET', '/api/bad-return'),
        'contract violation throws LogicException',
    );
});

test('test_router_literal_pattern_segments_are_not_regex_metacharacters', static function (): void {
    // GIVEN a route whose literal segment contains a '.' (e.g. an API
    // version — '/api/v1.0/x' must not also match '/api/v1x0/x'):
    $router = new Router();
    $router->add('GET', '/api/v1.0/x', static fn (): array => ['matched' => true]);

    // WHEN the literal path is dispatched,
    // THEN it matches:
    Assert::eq(200, $router->dispatch('GET', '/api/v1.0/x')->status, 'literal path matches');

    // WHEN a path where '.' was treated as a wildcard character is
    // dispatched, THEN it 404s instead:
    $response = $router->dispatch('GET', '/api/v1x0/x');
    Assert::eq(404, $response->status, 'wildcard lookalike does NOT match');
});

test('test_router_dollar_anchor_rejects_paths_ending_in_a_trailing_newline', static function (): void {
    // GIVEN routes compiled WITHOUT the /D modifier (P2.2 review item 4):
    // PHP's '$' matches before a trailing newline, so
    // 'POST /api/auth/register%0a' reached the register handler. With
    // /D the anchor means absolute end of string:
    $router = buildTestRouter();

    // WHEN a GET-only path is dispatched with a trailing newline,
    // THEN no route matches (404 — not the pre-fix 200):
    Assert::eq(
        404,
        $router->dispatch('GET', '/api/health' . "\n")->status,
        'GET + trailing newline does not match',
    );

    // WHEN a wrong-method request carries the trailing newline,
    // THEN it 404s instead of the pre-fix 405 (which proved the match):
    Assert::eq(
        404,
        $router->dispatch('POST', '/api/health' . "\n")->status,
        'POST + trailing newline does not match',
    );

    // WHEN the same path is dispatched WITHOUT the newline,
    // THEN it still matches (the anchor change breaks nothing):
    Assert::eq(
        200,
        $router->dispatch('GET', '/api/health')->status,
        'clean path still matches',
    );
});

test('test_router_synthesizes_a_request_when_none_is_supplied', static function (): void {
    // GIVEN a route that echoes what the Request carries, and a dispatch
    // WITHOUT a pre-built Request (the unit-test/CLI path — P2.2
    // contract: handlers receive Request, never superglobals):
    $router = new Router();
    $router->add('GET', '/api/echo', static fn (Request $request, array $params): array => [
        'method' => $request->method,
        'path' => $request->path,
        'query' => $request->query,
        'body' => $request->body,
        'cookies' => $request->cookies,
    ]);

    // WHEN dispatched with a query string but no Request object,
    // THEN a synthetic request carrying method/path/query is built:
    $response = $router->dispatch('GET', '/api/echo', ['q' => 'x']);

    Assert::eq([
        'method' => 'GET',
        'path' => '/api/echo',
        'query' => ['q' => 'x'],
        'body' => [],
        'cookies' => [],
    ], $response->payload, 'synthetic request carries the dispatch arguments');
});

test('test_router_passes_a_prebuilt_request_through_to_handlers', static function (): void {
    // GIVEN a dispatch with an explicit Request (the serving shell path):
    $request = new Request('POST', '/api/echo', [], ['field' => 'value'], ['sid' => 'abc'], [], '127.0.0.1');
    $router = new Router();
    $router->add('POST', '/api/echo', static fn (Request $req, array $params): array => [
        'method' => $req->method,
        'body' => $req->body,
        'cookies' => $req->cookies,
        'clientIp' => $req->clientIp,
    ]);

    // WHEN dispatched, THEN the handler sees exactly that request:
    $response = $router->dispatch('POST', '/api/echo', [], $request);

    Assert::eq([
        'method' => 'POST',
        'body' => ['field' => 'value'],
        'cookies' => ['sid' => 'abc'],
        'clientIp' => '127.0.0.1',
    ], $response->payload, 'prebuilt request passes through untouched');
});