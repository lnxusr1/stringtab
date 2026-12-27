<?php

declare(strict_types=1);

/**
 * Unit-test runner (zero deps — 06: no Composer packages).
 *
 * Usage (repo root):
 *   php tools/server/tests/run.php
 *
 * Exits nonzero when any test fails. The smoke script (tools/server/
 * smoke.sh) runs this first, then the DB-backed gates.
 */

require_once dirname(__DIR__, 3) . '/src/server/bootstrap.php';
require_once __DIR__ . '/assert.php';

foreach (glob(__DIR__ . '/*.test.php') ?: [] as $testFile) {
    printf("--- %s ---\n", basename($testFile));
    require $testFile;
}

printf("\n%d passed, %d failed\n", Assert::$passed, Assert::$failed);
exit(Assert::$failed === 0 ? 0 : 1);