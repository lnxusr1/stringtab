<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Immutable per-request value object (P2.2). The router's handler
 * contract is `handler(Request $request, array $params)` — everything
 * the serving layer knows about the HTTP request (method, path, query,
 * parsed JSON body, cookies, headers, client IP) rides in here instead
 * of handlers touching PHP superglobals. That keeps Router/Handlers
 * testable without booting a server and keeps the superglobal surface
 * confined to Request::fromGlobals() and the serving shell.
 *
 * Body handling mirrors docs/mock-server.md: empty body → empty array;
 * malformed JSON or an oversized body → 400 validation_error (the
 * ceiling is MAX_DOCUMENT_BYTES + 64 KiB headroom — auth payloads are
 * tiny, the headroom exists for the P2.3 song endpoints).
 */
final class Request
{
    /**
     * @param array<string, string>      $query   $_GET
     * @param array<string, mixed>       $body    parsed JSON object (empty array when no body)
     * @param array<string, string>      $cookies $_COOKIE
     * @param array<string, string>      $headers lowercased header name → value
     * @param bool                       $https   true when the request arrived over TLS
     *                                            ($_SERVER['HTTPS']). Scheme detection
     *                                            stays here so handlers never touch
     *                                            superglobals (2026-12-27 security
     *                                            review, SEC-003: the session cookie
     *                                            gains Secure on HTTPS requests even
     *                                            when SESSION_COOKIE_SECURE=0).
     */
    public function __construct(
        public readonly string $method,
        public readonly string $path,
        public readonly array $query,
        public readonly array $body,
        public readonly array $cookies,
        public readonly array $headers,
        public readonly string $clientIp,
        public readonly bool $https = false,
    ) {
    }

    /** Build from the PHP superglobals (serving shell only). */
    public static function fromGlobals(int $maxBodyBytes): self
    {
        $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
        $path = rawurldecode(
            (string) parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH),
        );

        $headers = [];
        foreach ($_SERVER as $key => $value) {
            if (str_starts_with((string) $key, 'HTTP_')) {
                $name = strtolower(str_replace('_', '-', substr((string) $key, 5)));
                $headers[$name] = (string) $value;
            }
        }
        if (isset($_SERVER['CONTENT_TYPE'])) {
            $headers['content-type'] = (string) $_SERVER['CONTENT_TYPE'];
        }

        return new self(
            method: $method,
            path: $path,
            query: $_GET ?? [],
            body: self::parseBody($maxBodyBytes, $_SERVER['CONTENT_LENGTH'] ?? null),
            cookies: $_COOKIE ?? [],
            headers: $headers,
            clientIp: (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown'),
            https: (($_SERVER['HTTPS'] ?? 'off') !== 'off' && $_SERVER['HTTPS'] !== ''),
        );
    }

    public function header(string $name): ?string
    {
        return $this->headers[strtolower($name)] ?? null;
    }

    /**
     * A required non-empty string body field (docs/mock-server.md
     * requireString shape): missing/blank/non-string → 400
     * validation_error. Trimming matches the mock.
     */
    public function requireString(string $field): string
    {
        $value = $this->body[$field] ?? null;
        if (!is_string($value) || trim($value) === '') {
            throw new ApiException('validation_error', "$field is required");
        }

        return trim($value);
    }

    /**
     * The CONTENT_LENGTH gate decision (P2.2 review item 7): true when
     * the DECLARED body size already exceeds the ceiling — checked
     * BEFORE a single byte is buffered. Non-numeric garbage casts to 0
     * and passes the gate; the strlen backstop in parseBody() catches
     * whatever actually arrives (chunked transfers carry no
     * CONTENT_LENGTH; lying clients declare less than they send).
     *
     * Public because the unit suite must pin the gate WITHOUT driving
     * php://input — in the CLI SAPI that reads STDIN and would block a
     * test run on a terminal.
     */
    public static function declaredBodyTooLarge(mixed $contentLength, int $maxBodyBytes): bool
    {
        return $contentLength !== null && (int) $contentLength > $maxBodyBytes;
    }

    /**
     * @throws ApiException validation_error on oversized/malformed/non-object JSON
     */
    private static function parseBody(int $maxBodyBytes, mixed $contentLength): array
    {
        // Gate first: an oversized DECLARED body bails without reading
        // php://input at all (P2.2 review item 7).
        if (self::declaredBodyTooLarge($contentLength, $maxBodyBytes)) {
            throw new ApiException('validation_error', 'request body too large');
        }

        $raw = (string) file_get_contents('php://input');
        if ($raw === '') {
            return [];
        }
        if (strlen($raw) > $maxBodyBytes) {
            throw new ApiException('validation_error', 'request body too large');
        }

        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            throw new ApiException('validation_error', 'request body is not valid JSON');
        }

        return $decoded;
    }
}