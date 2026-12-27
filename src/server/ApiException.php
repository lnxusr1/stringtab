<?php

declare(strict_types=1);

namespace StringTab\Server;

use InvalidArgumentException;
use RuntimeException;

/**
 * API error carrying a stable 02-contract code (02 §Backend error
 * contract). Codes are stable strings — never renamed or removed once
 * shipped; the mapping table below pins code → HTTP status exactly as
 * 02 documents it, plus the conventional codes adopted from the mock
 * (docs/mock-server.md: Phase 2 should adopt or replace them — we adopt
 * so the UI stays swappable via VITE_API_BASE alone).
 */
final class ApiException extends RuntimeException
{
    /**
     * Code → HTTP status, per 02 §Backend ("Code→status"). The four
     * mock-conventional codes (validation_error, unauthenticated,
     * not_found, forbidden) are adopted as-is.
     */
    public const CODE_TO_STATUS = [
        // 409 conflict
        'username_taken' => 409,
        'slug_taken' => 409,
        'email_taken' => 409,
        'stale_version' => 409,
        // Mock contract (docs/mock-server.md POST /api/songs): a repeated
        // client-generated UUID. A conventional gap like the four codes
        // below — adopted so the UI stays swappable (P2.3, flagged in the
        // chunk report: 02's initial set does not name it).
        'song_exists' => 409,
        // 400 validation
        'password_too_weak' => 400,
        'username_reserved' => 400,
        'verification_token_invalid' => 400,
        'reset_token_invalid' => 400,
        'document_too_large' => 400,
        'song_limit_reached' => 400,
        'validation_error' => 400,
        // 401
        'invalid_credentials' => 401,
        'unauthenticated' => 401,
        // 403
        'email_unverified' => 403,
        'download_disabled' => 403,
        'forbidden' => 403,
        // 404
        'user_not_found' => 404,
        'song_not_found' => 404,
        'not_found' => 404,
        // 405 (conventional gap in the 02 initial set, like the four
        // adopted mock codes — reported in the P2.1 chunk report)
        'method_not_allowed' => 405,
        // 429 (the response must also carry Retry-After — caller's job)
        'rate_limited' => 429,
        // 502
        'email_send_failed' => 502,
    ];

    /** Codes outside the 02 initial set, with their statuses. */
    public const INTERNAL_ERROR = 'internal_error';
    public const DATABASE_UNAVAILABLE = 'database_unavailable';

    private const EXTRA_STATUSES = [
        self::INTERNAL_ERROR => 500,
        self::DATABASE_UNAVAILABLE => 503,
    ];

    public function __construct(
        string $code,
        string $message,
        int $status = 0,
        /** @var array<string, string> extra response headers (e.g. Retry-After on 429 — 02 error contract) */
        public readonly array $headers = [],
    ) {
        if (!isset(self::CODE_TO_STATUS[$code])
            && !isset(self::EXTRA_STATUSES[$code])
        ) {
            // A typo'd code would silently ship a wrong status — fail
            // loudly instead (02: codes are a stable contract).
            throw new InvalidArgumentException("unknown error code: $code");
        }
        // Exception::$code is an int — the contract code lives beside it.
        $this->errorCode = $code;
        parent::__construct(
            $message,
            $status ?: self::CODE_TO_STATUS[$code] ?? self::EXTRA_STATUSES[$code],
        );
    }

    /** The stable 02-contract error code (string; Exception::$code is the status). */
    public readonly string $errorCode;

    /**
     * The JSON error envelope documented in 02 / docs/mock-server.md:
     * `{"error": {"code": ..., "message": ...}}`.
     *
     * @return array{error: array{code: string, message: string}}
     */
    public function toEnvelope(): array
    {
        return [
            'error' => [
                'code' => $this->errorCode,
                'message' => $this->getMessage(),
            ],
        ];
    }
}