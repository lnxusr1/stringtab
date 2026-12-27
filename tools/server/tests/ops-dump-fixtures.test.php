<?php

declare(strict_types=1);

/**
 * DB-free gzip fixture tests for the restore wrapper's integrity
 * guards (P4 review #7 — the "crown jewels"): DbRestoreCommand's
 * assertGzipIntegrity / normalizeDump / pumpDecoded /
 * assertSourceSafePath exercised against crafted dumps — valid,
 * truncated, corrupt, concatenated-member, and user-hostile
 * filenames.
 *
 * Same hermetic contract as ops-cli.test.php: no database, no
 * mysqldump/mysql subprocess — the guards under test are pure file
 * logic. They are private statics, reached here through
 * ReflectionMethod (a test-only door; the production API surface
 * stays run()/USAGE).
 *
 * Truncation behavior pinned by these fixtures (and §7 of the
 * runbook): PHP 8.2's gzread reads a truncated member as clean EOF
 * (no error), so pumpDecoded alone CANNOT catch truncation —
 * assertGzipIntegrity's trailer check is the real gate. Concatenated
 * members decode (gzread spans them) but trip the trailer check —
 * the documented single-member failure; decompress such files
 * separately.
 */

use StringTab\Ops\DbRestoreCommand;

require_once dirname(__DIR__, 2) . '/ops/OpsCli.php';
require_once dirname(__DIR__, 2) . '/ops/commands/DbRestoreCommand.php';

/** Invoke one of DbRestoreCommand's private statics (test-only door). */
function callRestorePrivate(string $method, mixed ...$args): mixed
{
    return (new ReflectionMethod(DbRestoreCommand::class, $method))->invoke(null, ...$args);
}

/** Every fixture this file creates is tracked, then swept at the end. */
$trackedFixturePaths = [];

/** Create a tracked fixture file (exact name — some ARE the test). */
function trackFixture(string $name, string $contents): string
{
    global $trackedFixturePaths;

    $path = sys_get_temp_dir() . '/' . $name;
    file_put_contents($path, $contents);
    $trackedFixturePaths[] = $path;

    return $path;
}

// Multi-chunk payload (> one 262144-byte pumpDecoded chunk) so the
// chunking loop is exercised, not just a single fread.
$fixturePayload = str_repeat("INSERT INTO songs (id, title) VALUES (1, 'a');\n", 10_000);
$fixtureSecondMember = str_repeat("INSERT INTO songs (id, title) VALUES (2, 'b');\n", 5_000);

$payloadPath = trackFixture('st-fixture-payload.sql', $fixturePayload);
$validGzPath = trackFixture('st-fixture-valid.sql.gz', gzencode($fixturePayload));
$truncatedGzPath = trackFixture(
    'st-fixture-truncated.sql.gz',
    substr(gzencode($fixturePayload), 0, -10),
);
$shortDecodedPath = trackFixture('st-fixture-short-decoded.sql', substr($fixturePayload, 0, -5));
$concatGzPath = trackFixture(
    'st-fixture-concat.sql.gz',
    gzencode($fixturePayload) . gzencode($fixtureSecondMember),
);
// Valid magic + invalid deflate data: gzread returns false ONLY on a
// decode error (clean EOF is '') — pumpDecoded must fail loudly.
$corruptGzPath = trackFixture(
    'st-fixture-corrupt.sql.gz',
    "\x1f\x8b\x08\x00\x00\x00\x00\x00" . str_repeat("\xff", 200),
);
// The P4 review #4 fixtures: user-controlled filenames that used to
// ride straight into `--execute=source <path>` — a newline splits the
// statement stream, a space/quote ends the source argument.
$weirdNewlinePath = trackFixture("st-fixture\nnewline.sql", $fixturePayload);
$weirdSpacePath = trackFixture("st-fixture space 'and' quote.sql", $fixturePayload);

// ---------------------------------------------------------------- normalizeDump

test('test_normalizeDump_with_valid_gzip_returns_the_full_decoded_payload', static function () use (
    $validGzPath,
    $payloadPath,
    $fixturePayload,
): void {
    // GIVEN a valid single-member gzip dump:
    $normalized = callRestorePrivate('normalizeDump', $validGzPath);

    // THEN it decodes into a temp file, byte-for-byte, and the source
    // file is left untouched:
    Assert::eq(true, $normalized['tempCreated'], 'normalizeDump marks the temp file for cleanup');
    Assert::eq(strlen($fixturePayload), $normalized['bytes'], 'normalizeDump counts every decoded byte');
    Assert::true(
        $normalized['path'] !== $validGzPath,
        'normalizeDump decodes into a temp file, not the source',
    );
    Assert::eq($fixturePayload, file_get_contents($normalized['path']), 'normalizeDump output matches the payload');
    Assert::eq($fixturePayload, file_get_contents($payloadPath), 'the source fixture is untouched');

    @unlink($normalized['path']);
});

test('test_normalizeDump_with_truncated_gz_throws_and_leaves_no_temp_file_behind', static function () use (
    $truncatedGzPath,
): void {
    // GIVEN the temp directory before the attempt (the funnel's own
    // prefix — count-diffed, so pre-existing files cannot skew it):
    $tempPattern = sys_get_temp_dir() . '/st-ops-restore-*';
    $before = count(glob($tempPattern) ?: []);

    // WHEN normalizeDump runs on the truncated dump,
    // THEN it throws loudly — gzread reads truncation as clean EOF on
    // this build, so the trailer check is the only gate:
    Assert::throws(
        RuntimeException::class,
        static fn () => callRestorePrivate('normalizeDump', $truncatedGzPath),
        'normalizeDump rejects a truncated gzip dump',
    );

    // AND the cleanup funnel removed the half-decoded temp file:
    $after = count(glob($tempPattern) ?: []);
    Assert::eq($before, $after, 'normalizeDump funnel unlinks its temp file on failure');
});

test('test_normalizeDump_with_concatenated_gzip_members_throws_the_documented_single_member_failure', static function () use (
    $concatGzPath,
): void {
    // GIVEN a `cat a.sql.gz b.sql.gz`-style backup (two members):
    // PHP's gzread spans members, so BOTH payloads decode into the
    // temp file — but the trailer check reads the LAST member's
    // CRC32/ISIZE and compares it against the whole decoded blob:
    // mismatch. This is the DOCUMENTED failure (§7 "Known
    // deviations"): decompress concatenated dumps separately.
    Assert::throws(
        RuntimeException::class,
        static fn () => callRestorePrivate('normalizeDump', $concatGzPath),
        'normalizeDump refuses concatenated gzip members (documented)',
    );
});

test('test_normalizeDump_with_plain_sql_and_a_newline_in_the_filename_normalizes_via_tempnam', static function () use (
    $weirdNewlinePath,
    $fixturePayload,
): void {
    // GIVEN a plain .sql dump whose FILENAME contains a newline —
    // the old code interpolated it straight into
    // `--execute=source <path>`, where a newline splits the statement
    // stream (P4 review #4):
    $normalized = callRestorePrivate('normalizeDump', $weirdNewlinePath);

    // THEN the content lands in a tempnam path instead — the
    // user-controlled filename never reaches the SQL string:
    Assert::eq(true, $normalized['tempCreated'], 'plain .sql is temp-normalized too');
    Assert::eq($fixturePayload, file_get_contents($normalized['path']), 'the SQL content survives the copy');
    Assert::eq($fixturePayload, file_get_contents($weirdNewlinePath), 'the source file is untouched');

    @unlink($normalized['path']);
});

test('test_normalizeDump_with_plain_sql_and_spaces_and_quotes_in_the_filename_normalizes_via_tempnam', static function () use (
    $weirdSpacePath,
    $fixturePayload,
): void {
    // GIVEN a plain .sql dump with spaces and quotes in the filename
    // (the old assertSourceSafePath refused these outright — the fix
    // copies them to a safe tempnam path instead of rejecting them):
    $normalized = callRestorePrivate('normalizeDump', $weirdSpacePath);

    // THEN the copy succeeds and the content survives:
    Assert::eq(true, $normalized['tempCreated'], 'the hostile filename no longer blocks the restore');
    Assert::eq($fixturePayload, file_get_contents($normalized['path']), 'the SQL content survives the copy');

    @unlink($normalized['path']);
});

// ---------------------------------------------------------- assertGzipIntegrity

test('test_assertGzipIntegrity_with_matching_payload_does_not_throw', static function () use (
    $validGzPath,
    $payloadPath,
): void {
    // GIVEN a valid gzip and its exact decoded payload:
    $threw = false;
    try {
        callRestorePrivate('assertGzipIntegrity', $validGzPath, $payloadPath);
    } catch (RuntimeException) {
        $threw = true;
    }

    // THEN the trailer check passes:
    Assert::true(!$threw, 'assertGzipIntegrity accepts a valid gzip + payload');
});

test('test_assertGzipIntegrity_with_truncated_gz_file_throws_runtime_exception', static function () use (
    $truncatedGzPath,
    $payloadPath,
): void {
    // GIVEN a gzip file truncated at the tail (the last 8 bytes are
    // payload + partial trailer — the real CRC32/ISIZE is gone):
    // WHEN the trailer check runs against the full payload,
    // THEN it must throw — a truncated dump never restores short:
    Assert::throws(
        RuntimeException::class,
        static fn () => callRestorePrivate('assertGzipIntegrity', $truncatedGzPath, $payloadPath),
        'assertGzipIntegrity rejects a truncated gzip file',
    );
});

test('test_assertGzipIntegrity_with_payload_shorter_than_the_trailer_throws_runtime_exception', static function () use (
    $validGzPath,
    $shortDecodedPath,
): void {
    // GIVEN a valid gzip but a decoded payload 5 bytes short (CRC32
    // AND ISIZE both disagree):
    Assert::throws(
        RuntimeException::class,
        static fn () => callRestorePrivate('assertGzipIntegrity', $validGzPath, $shortDecodedPath),
        'assertGzipIntegrity rejects a short decoded payload',
    );
});

// ----------------------------------------------------------------- pumpDecoded

$fixtureSinkPath = trackFixture('st-fixture-pump-sink.sql', '');

test('test_pumpDecoded_with_valid_gzip_moves_every_byte_in_chunks', static function () use (
    $validGzPath,
    $fixtureSinkPath,
    $fixturePayload,
): void {
    // GIVEN a gzopen'd valid dump (> one 262144-byte chunk) and a
    // plain sink:
    $source = gzopen($validGzPath, 'rb');
    $sink = fopen($fixtureSinkPath, 'wb');

    try {
        // WHEN pumpDecoded drains it,
        // THEN every byte is counted (chunked — never buffered whole):
        $bytes = callRestorePrivate('pumpDecoded', $source, $sink, $validGzPath);
        Assert::eq(strlen($fixturePayload), $bytes, 'pumpDecoded counts every byte');
    } finally {
        fclose($sink);
        gzclose($source);
    }

    Assert::eq($fixturePayload, file_get_contents($fixtureSinkPath), 'pumpDecoded moves every byte');
});

test('test_pumpDecoded_with_corrupt_deflate_stream_throws_runtime_exception', static function () use (
    $corruptGzPath,
): void {
    // GIVEN a gzip header followed by invalid deflate data (gzread
    // returns false ONLY on a decode error — clean EOF is ''):
    $source = gzopen($corruptGzPath, 'rb');
    $sink = fopen('php://memory', 'r+b');

    try {
        // WHEN pumpDecoded reads it,
        // THEN it fails loudly — a corrupt stream never passes as a
        // short-but-valid dump:
        Assert::throws(
            RuntimeException::class,
            static function () use ($source, $sink, $corruptGzPath): void {
                callRestorePrivate('pumpDecoded', $source, $sink, $corruptGzPath);
            },
            'pumpDecoded fails loudly on a corrupt gzip stream',
        );
    } finally {
        fclose($sink);
        gzclose($source);
    }
});

// --------------------------------------------------------- assertSourceSafePath

test('test_assertSourceSafePath_refuses_whitespace_and_quotes_but_accepts_tempnam_shapes', static function (): void {
    // GIVEN a tempnam-shaped path (what every dump reaches now):
    $accepted = true;
    try {
        callRestorePrivate('assertSourceSafePath', '/tmp/st-ops-restore-abc123');
    } catch (RuntimeException) {
        $accepted = false;
    }

    // THEN it is accepted:
    Assert::true($accepted, 'assertSourceSafePath accepts a tempnam-shaped path');

    // GIVEN every character that could break `--execute=source <path>`
    // (a NEWLINE splits the statement stream — the old check stopped
    // one char short; P4 review #4):
    $hostile = [
        'space' => '/tmp/a b.sql',
        'single quote' => "/tmp/a'b.sql",
        'double quote' => '/tmp/a"b.sql',
        'newline' => "/tmp/a\nb.sql",
        'tab' => "/tmp/a\tb.sql",
    ];

    // THEN the tripwire refuses all of them (it now only ever sees
    // tempnam paths — this is the exotic-TMPDIR guard):
    foreach ($hostile as $what => $path) {
        Assert::throws(
            RuntimeException::class,
            static fn () => callRestorePrivate('assertSourceSafePath', $path),
            "assertSourceSafePath refuses a {$what} in the path",
        );
    }
});

// --------------------------------------------------------------------- cleanup

foreach ($trackedFixturePaths as $trackedPath) {
    @unlink($trackedPath);
}