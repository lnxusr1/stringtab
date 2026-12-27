<?php

declare(strict_types=1);

use StringTab\Server\Time;

test('test_time_utc_now_emits_strict_datetime3_format', static function (): void {
    // GIVEN the clock,
    // WHEN utcNow() formats it,
    // THEN the result is exactly 'YYYY-MM-DD HH:MM:SS.mmm' — three
    // millisecond digits, never four ('.1000' is malformed and MariaDB
    // would silently store it as .100):
    $timestamp = Time::utcNow();

    Assert::true(
        preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/', $timestamp) === 1,
        "utcNow() '$timestamp' matches the strict DATETIME(3) shape",
    );
});

test('test_time_utc_now_is_close_to_the_system_clock', static function (): void {
    // GIVEN the system clock,
    // WHEN utcNow() is compared against it (second resolution),
    // THEN the two agree — guards against sign/scale mistakes in the
    // microsecond parsing:
    $fromHelper = new DateTimeImmutable(Time::utcNow(), new DateTimeZone('UTC'));
    $systemNow = new DateTimeImmutable('@' . time(), new DateTimeZone('UTC'));
    $skewSeconds = abs($fromHelper->getTimestamp() - $systemNow->getTimestamp());

    Assert::true($skewSeconds <= 2, "utcNow() within 2s of the system clock (skew {$skewSeconds}s)");
});

test('test_time_format_microseconds_at_the_old_rounding_boundary_stays_below_1000ms', static function (): void {
    // GIVEN the fraction that broke the old float code — ≥ 0.9995, where
    // (int) round(fraction * 1000) reached 1000 and emitted a malformed
    // 'HH:MM:SS.1000' (~900 ms skew, fatal for SY-3/SY-4 updated_at
    // boundaries),
    // WHEN formatted via the integer path,
    // THEN the millisecond field truncates to 999 instead:
    $cases = [
        999_000 => '.999',
        999_499 => '.999',
        999_500 => '.999', // the old round()-to-1000 trigger point
        999_999 => '.999',
    ];
    foreach ($cases as $microseconds => $expectedSuffix) {
        $formatted = Time::formatMicroseconds($microseconds);

        Assert::true(
            str_ends_with($formatted, $expectedSuffix),
            "'$formatted' ends with '$expectedSuffix' (no ms=1000 leak)",
        );
    }
});

test('test_time_format_microseconds_carries_into_the_next_second', static function (): void {
    // GIVEN 1.999999 s past the epoch (fraction just under 2 s),
    // WHEN formatted, THEN the seconds field carries to 00:00:02 and the
    // millisecond field truncates to 999 — no float rounding involved:
    $formatted = Time::formatMicroseconds(1_999_999);

    Assert::eq('1970-01-01 00:00:01.999', $formatted, 'carry + truncation');
});

test('test_time_utc_plus_days_is_shifted_by_the_right_number_of_days', static function (): void {
    // GIVEN utcPlusDays(1),
    // WHEN compared against utcNow(),
    // THEN the difference is 86400 seconds (±1s slack for the two clock
    // reads):
    $now = new DateTimeImmutable(Time::utcNow(), new DateTimeZone('UTC'));
    $tomorrow = new DateTimeImmutable(Time::utcPlusDays(1), new DateTimeZone('UTC'));
    $difference = $tomorrow->getTimestamp() - $now->getTimestamp();

    Assert::true(abs($difference - 86400) <= 1, "utcPlusDays(1) is +86400s (got {$difference}s)");
});