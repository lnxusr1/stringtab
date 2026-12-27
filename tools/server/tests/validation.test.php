<?php

declare(strict_types=1);

use StringTab\Server\ApiException;
use StringTab\Server\Config;
use StringTab\Server\Request;
use StringTab\Server\ReservedUsernames;
use StringTab\Server\Time;
use StringTab\Server\Validation;

/** Minimal Config for unit tests: required DB keys + the field under test. */
function testConfig(array $extraEnv = []): Config
{
    $lines = [
        'DB_HOST=localhost',
        'DB_NAME=test',
        'DB_USER=test',
        'DB_PASS=test',
    ];
    foreach ($extraEnv as $key => $value) {
        $lines[] = "$key=$value";
    }
    $path = tempnam(sys_get_temp_dir(), 'st-config-');
    file_put_contents($path, implode("\n", $lines) . "\n");
    try {
        return Config::fromEnvFile($path);
    } finally {
        unlink($path);
    }
}

function testRequest(array $body = []): Request
{
    return new Request('POST', '/api/test', [], $body, [], [], '127.0.0.1');
}

// --- 05 FR-1.1.1a username rules -----------------------------------------

test('test_validation_username_accepts_the_fr_1_1_1a_boundary_values', static function (): void {
    // GIVEN usernames exactly at the FR-1.1.1a boundaries,
    // WHEN validated, THEN 3 chars (letter-start) and 32 chars pass,
    // and digits/underscore/hyphen bodies are fine:
    foreach (['abc', 'a1-', 'a_b-c', str_repeat('a', 32)] as $username) {
        Validation::username($username); // must not throw
        Assert::true(true, "'$username' accepted");
    }
});

test('test_validation_username_rejects_every_fr_1_1_1a_violation', static function (): void {
    // GIVEN usernames violating the rules (too short, too long, digit
    // start, uppercase, foreign characters),
    // WHEN validated, THEN each throws validation_error (400):
    $cases = [
        'ab', // too short
        str_repeat('a', 33), // too long
        '1abc', // must start with a letter
        '-abc',
        '_abc',
        'Abc', // lowercase only
        'ab c',
        'ab.c',
        'äbc',
    ];
    foreach ($cases as $username) {
        Assert::throws(
            ApiException::class,
            static fn () => Validation::username($username),
            "'$username' rejected",
        );
    }
});

// --- 03 reserved usernames -------------------------------------------------

test('test_reserved_usernames_blocks_the_canonical_list_and_extras', static function (): void {
    // GIVEN the canonical 03 list plus a config extension:
    $config = testConfig(['RESERVED_USERNAMES_EXTRA' => 'myinternal, Other']);

    // WHEN canonical + extra names are checked (any casing),
    // THEN all are reserved:
    foreach (['api', 'admin', 'abuse', 'myinternal', 'other'] as $username) {
        Assert::true(
            ReservedUsernames::isReserved($username, $config),
            "'$username' is reserved",
        );
    }

    // WHEN an ordinary name is checked, THEN it is not:
    Assert::true(
        !ReservedUsernames::isReserved('jane-q', $config),
        "'jane-q' is not reserved",
    );
});

// --- 05 FR-1.1.7 password policy -------------------------------------------

test('test_validation_password_enforces_the_12_character_minimum', static function (): void {
    // GIVEN passwords around the FR-1.1.7 boundary (length-only policy):
    $strong = str_repeat('x', 12);
    Validation::password($strong);
    Assert::true(true, '12 chars accepted');

    // WHEN 11 chars, THEN password_too_weak (400):
    try {
        Validation::password(str_repeat('x', 11));
        Assert::true(false, '11 chars should be rejected');
    } catch (ApiException $exception) {
        Assert::eq('password_too_weak', $exception->errorCode, 'code');
        Assert::eq(400, $exception->getCode(), 'status');
    }
});

// --- email shape -------------------------------------------------------------

test('test_validation_email_rejects_malformed_addresses', static function (): void {
    // GIVEN plausible addresses,
    // WHEN validated, THEN only well-formed ones pass:
    Validation::email('jane@example.com');
    Validation::email('jane.q+tag@sub.example.co.uk');
    Assert::true(true, 'valid addresses accepted');

    foreach (['', 'no-at-sign', 'a@b', 'a b@example.com', '@example.com'] as $email) {
        Assert::throws(
            ApiException::class,
            static fn () => Validation::email($email),
            "'$email' rejected",
        );
    }
});

// --- P2.2 review item 2: column-width bounds (VARCHAR overflow → 500) --------

test('test_validation_email_boundary_255_characters_accepted_and_256_rejected', static function (): void {
    // GIVEN emails at the users.email VARCHAR(255) boundary — the wire
    // must never hand MySQL a value it rejects with SQLSTATE 22001:
    $atLimit = str_repeat('a', 243) . '@example.com'; // 243 + 12 = 255
    Assert::eq(255, mb_strlen($atLimit), 'test fixture is exactly 255 chars');

    // WHEN exactly 255 characters,
    // THEN it passes (boundary-exact):
    Validation::email($atLimit);
    Assert::true(true, '255-char email accepted');

    // WHEN one character over,
    // THEN 400 validation_error (not 500):
    $over = str_repeat('a', 244) . '@example.com'; // 256
    Assert::throws(
        ApiException::class,
        static fn () => Validation::email($over),
        '256-char email rejected',
    );
    try {
        Validation::email($over);
    } catch (ApiException $exception) {
        Assert::eq('validation_error', $exception->errorCode, 'code');
        Assert::eq(400, $exception->getCode(), 'status');
    }
});

test('test_validation_email_width_bound_counts_characters_not_bytes', static function (): void {
    // GIVEN a multibyte email: MySQL VARCHAR(255) utf8mb4 counts
    // CHARACTERS, so 128 'ä' + domain is 139 characters (267+ bytes)
    // and must pass — a byte-count check would wrongly reject it:
    $multibyte = str_repeat('ä', 128) . '@example.com';
    Assert::true(strlen($multibyte) > 255, 'fixture exceeds 255 BYTES');
    Validation::email($multibyte);
    Assert::true(true, 'character-count semantics: multibyte under 255 chars accepted');

    // WHEN the CHARACTER count exceeds 255 (even though... well, it
    // exceeds both), THEN it is rejected:
    $tooManyChars = str_repeat('ä', 244) . '@example.com'; // 256 chars
    Assert::throws(
        ApiException::class,
        static fn () => Validation::email($tooManyChars),
        '256-character multibyte email rejected',
    );
});

test('test_validation_display_name_boundary_64_characters_accepted_and_65_rejected', static function (): void {
    // GIVEN the users.display_name VARCHAR(64) boundary:
    Validation::displayName(str_repeat('d', 64));
    Assert::true(true, '64-char display name accepted (boundary-exact)');

    // AND the optional-field contract: empty is legal — the register
    // handler defaults it to the username:
    Validation::displayName('');
    Assert::true(true, 'empty display name accepted (defaults to username)');

    // WHEN 65 characters,
    // THEN 400 validation_error (not 500):
    try {
        Validation::displayName(str_repeat('d', 65));
        Assert::true(false, '65-char display name should be rejected');
    } catch (ApiException $exception) {
        Assert::eq('validation_error', $exception->errorCode, 'code');
        Assert::eq(400, $exception->getCode(), 'status');
    }
});

// --- P2.2 review item 5: password counts CHARACTERS, not bytes ---------------

test('test_validation_password_counts_utf16_units_not_bytes_like_the_mock', static function (): void {
    // GIVEN 11 multibyte characters ('ä' × 11 = 22 bytes): the old
    // strlen byte check let this through (22 ≥ 12); FR-1.1.7 counts
    // characters, so it must be rejected:
    Assert::throws(
        ApiException::class,
        static fn () => Validation::password(str_repeat('ä', 11)),
        '11 multibyte chars (22 bytes) rejected',
    );

    // WHEN 12 multibyte characters (24 bytes, 12 UTF-16 units),
    // THEN it passes:
    Validation::password(str_repeat('ä', 12));
    Assert::true(true, '12 multibyte chars accepted');

    // GIVEN 6 emoji: ONE code point each, TWO UTF-16 units each — the
    // mock's JS .length sees 12 and accepts. Counting code points
    // (plain mb_strlen) would see 6 and wrongly reject, diverging from
    // the mock the frontend was built against:
    Validation::password(str_repeat('😀', 6));
    Assert::true(true, '6 emoji = 12 UTF-16 units accepted (mock parity)');

    // WHEN 5 emoji (10 units),
    // THEN rejected:
    Assert::throws(
        ApiException::class,
        static fn () => Validation::password(str_repeat('😀', 5)),
        '5 emoji (10 UTF-16 units) rejected',
    );
});

test('test_validation_password_bcrypt_truncation_bound_is_pinned_for_the_ui', static function (): void {
    // The 72-byte bcrypt truncation is a UI warning, not a wire rule
    // (the mock accepts any length) — pin the constant so the warning
    // and the rule cannot drift apart silently:
    Assert::eq(72, Validation::MAX_PASSWORD_BYTES, 'bcrypt truncation bound');
    Assert::eq(12, Validation::MIN_PASSWORD_LENGTH, 'FR-1.1.7 minimum');
});

// --- P2.2 review item 7: CONTENT_LENGTH gate ---------------------------------

test('test_request_declared_body_gate_pins_the_content_length_decision', static function (): void {
    // GIVEN a 1024-byte ceiling and declarations around the boundary:
    // WHEN the declared size is over it, THEN the gate fires — before
    // a single byte is buffered (P2.2 review item 7):
    Assert::true(
        Request::declaredBodyTooLarge('99999999', 1024),
        'oversized declaration trips the gate',
    );
    Assert::true(
        Request::declaredBodyTooLarge('1025', 1024),
        'boundary+1 trips the gate',
    );

    // WHEN the declaration is at the ceiling, under it, missing
    // (chunked transfers), or garbage (casts to 0 → the strlen
    // backstop decides), THEN the gate stays quiet:
    Assert::true(!Request::declaredBodyTooLarge('1024', 1024), 'boundary-exact passes');
    Assert::true(!Request::declaredBodyTooLarge('16', 1024), 'within limit passes');
    Assert::true(!Request::declaredBodyTooLarge(null, 1024), 'missing declaration passes');
    Assert::true(!Request::declaredBodyTooLarge('not-a-number', 1024), 'garbage declaration passes to backstop');
});

test('test_request_from_globals_bails_on_oversized_declared_content_length', static function (): void {
    // GIVEN a request declaring a body far beyond the ceiling:
    $_SERVER['REQUEST_METHOD'] = 'POST';
    $_SERVER['CONTENT_LENGTH'] = '99999999';

    // WHEN parsed with a small ceiling,
    // THEN it throws BEFORE reading php://input (the declared size is
    // the gate; the strlen check is only the backstop). This test must
    // stay read-free — php://input in the CLI SAPI reads STDIN:
    Assert::throws(
        ApiException::class,
        static fn () => Request::fromGlobals(1024),
        'oversized CONTENT_LENGTH rejected',
    );
    try {
        Request::fromGlobals(1024);
    } catch (ApiException $exception) {
        Assert::eq('validation_error', $exception->errorCode, 'code');
        Assert::eq('request body too large', $exception->getMessage(), 'message');
    }

    unset($_SERVER['CONTENT_LENGTH']);
});

// --- Request.requireString ----------------------------------------------------

test('test_request_require_string_rejects_missing_blank_and_non_string', static function (): void {
    // GIVEN a request body with one good field and one of each bad kind:
    $request = testRequest(['good' => 'value', 'blank' => '   ', 'num' => 42]);

    // WHEN the good field is read, THEN it is trimmed and returned:
    Assert::eq('value', $request->requireString('good'), 'good field');

    // WHEN a missing/blank/non-string field is read, THEN 400 validation_error:
    foreach (['missing', 'blank', 'num'] as $field) {
        Assert::throws(
            ApiException::class,
            static fn () => $request->requireString($field),
            "'$field' rejected",
        );
    }
});

// --- P2.2 Time helpers ----------------------------------------------------------

test('test_time_to_iso8601_renders_datetime3_as_wire_format', static function (): void {
    // GIVEN a DATETIME(3) UTC storage string,
    // WHEN converted, THEN it is the ISO-8601 wire shape (mock parity):
    Assert::eq(
        '2026-12-21T06:28:00.123Z',
        Time::toIso8601('2026-12-21 06:28:00.123'),
        'ISO-8601 conversion',
    );

    // WHEN the input is not DATETIME(3), THEN it fails loudly:
    Assert::throws(
        InvalidArgumentException::class,
        static fn () => Time::toIso8601('2026-12-21 06:28:00'),
        'non-DATETIME(3) input rejected',
    );
});

test('test_time_epoch_seconds_matches_gmtime_of_the_same_instant', static function (): void {
    // GIVEN a DATETIME(3) string,
    // WHEN converted to epoch seconds, THEN it agrees with gmmktime on
    // the same components (the rate limiter's Retry-After math hangs off
    // this — a sign or scale error there ships wrong 429 headers):
    $storage = Time::utcNow();
    $epoch = Time::epochSeconds($storage);

    Assert::true(abs($epoch - time()) <= 2, "epochSeconds('$storage') ≈ now (got $epoch)");
    Assert::eq(
        gmmktime(12, 30, 45, 3, 9, 2026),
        Time::epochSeconds('2026-03-09 12:30:45.000'),
        'known instant',
    );
});