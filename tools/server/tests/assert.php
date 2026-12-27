<?php

declare(strict_types=1);

/**
 * Zero-dependency PHP test harness (P2.1 gate support — 06: no Composer
 * packages; this file is the whole testing framework). Test files call
 * test(); run.php collects them and exits nonzero on any failure.
 */

final class Assert
{
    public static int $passed = 0;
    public static int $failed = 0;

    public static function eq(mixed $expected, mixed $actual, string $what): void
    {
        if ($expected === $actual) {
            self::pass($what);
        } else {
            self::fail(
                $what . ' — expected ' . var_export($expected, true)
                . ', got ' . var_export($actual, true),
            );
        }
    }

    public static function true(bool $condition, string $what): void
    {
        $condition ? self::pass($what) : self::fail($what);
    }

    /**
     * Assert that $callback throws $exceptionClass (subclass matches).
     */
    public static function throws(string $exceptionClass, callable $callback, string $what): void
    {
        try {
            $callback();
        } catch (Throwable $throwable) {
            self::true(
                $throwable instanceof $exceptionClass,
                $what . " — threw " . $throwable::class . ', expected ' . $exceptionClass,
            );

            return;
        }
        self::fail($what . ' — nothing thrown, expected ' . $exceptionClass);
    }

    public static function pass(string $what): void
    {
        self::$passed++;
        printf("ok    %s\n", $what);
    }

    public static function fail(string $what): void
    {
        self::$failed++;
        printf("FAIL  %s\n", $what);
    }
}

/**
 * Register and immediately run one test. A throwing test is a failure,
 * not a crash — the runner always reaches its summary.
 */
function test(string $name, callable $body): void
{
    try {
        $body();
    } catch (Throwable $throwable) {
        Assert::fail($name . ' — unexpected ' . $throwable::class . ': ' . $throwable->getMessage());
    }
}

/**
 * Run $body with the process error_log sink redirected to a throwaway
 * file; returns the captured contents (the sink is removed afterwards).
 * Shared by every suite that asserts on log output (LogMailer captures,
 * the TEF export bridge's failure lines).
 */
function withCapturedErrorLog(callable $body): string
{
    $logPath = tempnam(sys_get_temp_dir(), 'st-test-log-');
    $previous = ini_set('error_log', $logPath);
    try {
        $body();
    } finally {
        ini_set('error_log', $previous === false ? '' : $previous);
    }
    $contents = (string) file_get_contents($logPath);
    @unlink($logPath);

    return $contents;
}

/**
 * Run $body with the given process-environment overrides (getenv wins
 * over the .env file — Config precedence), restoring the previous
 * environment afterwards so tests never leak into each other.
 *
 * @param array<string, string|false> $overrides value false = unset
 */
function withEnv(array $overrides, callable $body): mixed
{
    $backup = [];
    foreach ($overrides as $key => $value) {
        $backup[$key] = getenv($key);
        $value === false ? putenv($key) : putenv("$key=$value");
    }
    try {
        return $body();
    } finally {
        foreach ($backup as $key => $value) {
            $value === false ? putenv($key) : putenv("$key=$value");
        }
    }
}