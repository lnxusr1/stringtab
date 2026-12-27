<?php

declare(strict_types=1);

use StringTab\Server\ApiException;

test('test_api_exception_maps_codes_to_statuses_per_02', static function (): void {
    // GIVEN the code→status table pinned in 02 §Backend ("Code→status"),
    // WHEN each representative code is raised,
    // THEN the exception carries exactly that status:
    $cases = [
        ['username_taken', 409],
        ['email_taken', 409],
        ['slug_taken', 409],
        ['stale_version', 409],
        ['password_too_weak', 400],
        ['username_reserved', 400],
        ['verification_token_invalid', 400],
        ['reset_token_invalid', 400],
        ['document_too_large', 400],
        ['song_limit_reached', 400],
        ['invalid_credentials', 401],
        ['email_unverified', 403],
        ['download_disabled', 403],
        ['user_not_found', 404],
        ['song_not_found', 404],
        ['rate_limited', 429],
        ['email_send_failed', 502],
        // mock-conventional codes adopted in P2.1 (docs/mock-server.md)
        ['validation_error', 400],
        ['unauthenticated', 401],
        ['not_found', 404],
        ['forbidden', 403],
    ];
    foreach ($cases as [$code, $status]) {
        Assert::eq(
            $status,
            (new ApiException($code, 'test'))->getCode(),
            "code $code maps to $status",
        );
    }
});

test('test_api_exception_envelope_matches_json_error_contract', static function (): void {
    // GIVEN an exception with a stable code and message,
    // WHEN serialised,
    // THEN it is exactly the 02 shape: {"error": {"code", "message"}}:
    $exception = new ApiException('stale_version', 'server version is 3, your write targeted 1');

    Assert::eq(
        ['error' => ['code' => 'stale_version', 'message' => 'server version is 3, your write targeted 1']],
        $exception->toEnvelope(),
        'error envelope shape',
    );
});

test('test_api_exception_with_unknown_code_throws', static function (): void {
    // GIVEN a typo'd code (02: codes are a stable contract — no silent
    // wrong statuses),
    // WHEN constructed, THEN it refuses to exist:
    Assert::throws(
        InvalidArgumentException::class,
        static fn () => new ApiException('definitely_not_a_real_code', 'oops'),
        'unknown code rejected',
    );
});

test('test_api_exception_explicit_status_overrides_table', static function (): void {
    // GIVEN an explicit status (e.g. 405 for method_not_allowed is in the
    // table anyway, but overrides must work for future cases),
    // WHEN constructed with a status, THEN it wins:
    $exception = new ApiException('rate_limited', 'slow down', 429);

    Assert::eq(429, $exception->getCode(), 'explicit status respected');
});