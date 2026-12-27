<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Outbound HTTP response: status + JSON-encodable payload + headers.
 * The router builds these; the serving layer (src/server/public/router.php)
 * is the only place that touches PHP's header()/echo() primitives.
 */
final class Response
{
    /**
     * @param array<string, string> $headers
     */
    public function __construct(
        public readonly int $status,
        public readonly array|string $payload,
        public readonly array $headers = [],
    ) {
    }

    /**
     * 200 JSON response (the happy path — every success payload is JSON;
     * the static-file layer never comes through here).
     */
    public static function json(array $payload, int $status = 200): self
    {
        return new self($status, $payload);
    }

    /**
     * The 02 error envelope for any ApiException; the status was already
     * resolved from the code→status table (or an explicit override) in
     * the constructor and lives in the exception's int code.
     */
    public static function fromException(ApiException $exception): self
    {
        // The exception may carry response headers (Retry-After on 429 —
        // 02 error contract); they ride along with the envelope.
        return new self($exception->getCode(), $exception->toEnvelope(), $exception->headers);
    }
}