<?php

declare(strict_types=1);

/**
 * TefExportBridge unit tests (P3.5 review items 2 + 3 + the fwrite
 * one-liner).
 *
 * Scope: the failure-classification vocabulary (pure), the drift
 * guard's branches (pure — temp manifests), and — when the bundle is
 * built — the process-level proofs against a FAKE node script (the
 * real node binary is a platform dependency; the deep end-to-end
 * proofs live in tools/server/share-tests.sh, which builds the real
 * bundle and boots the real server).
 */

use StringTab\Server\ApiException;
use StringTab\Server\Config;
use StringTab\Server\TefExportBridge;

/** A throwaway .env for Config (DB keys only — MAIL_TRANSPORT defaults
 *  to 'log'; TEF_EXPORT_NODE_BIN points at the test's fake binary). */
function bridgeTestConfig(string $nodeBin): Config
{
    $path = tempnam(sys_get_temp_dir(), 'st-bridge-env-');
    file_put_contents(
        $path,
        "DB_HOST=127.0.0.1\nDB_NAME=st\nDB_USER=st\nDB_PASS=st\n"
        . "TEF_EXPORT_NODE_BIN=$nodeBin\n",
    );

    return withEnv(
        ['TEF_EXPORT_NODE_BIN' => false],
        static fn (): Config => Config::fromEnvFile($path),
    );
}

/** A fake "node": drains stdin (so the payload write never races a
 *  dead reader), optionally writes stderr, exits $code. */
function fakeNodeScript(int $code, string $stderrText): string
{
    $path = tempnam(sys_get_temp_dir(), 'st-fake-node-');
    $quote = static fn (string $s): string => "'" . str_replace("'", "'\\''", $s) . "'";
    file_put_contents(
        $path,
        "#!/bin/sh\ncat > /dev/null\n"
        . ($stderrText !== '' ? 'echo ' . $quote($stderrText) . " 1>&2\n" : '')
        . "exit $code\n",
    );
    chmod($path, 0755);

    return $path;
}

// ---------------------------------------------------------------------------
// Item 2 — the failure-classification vocabulary (pure).
// ---------------------------------------------------------------------------

test('test_cli_failure_log_line_with_exit_127_names_the_node_binary', static function (): void {
    // GIVEN a CLI that exited 127 (the platform-proven shape of a
    // MISSING node binary: proc_open succeeds, the child exits 127
    // with empty stderr — no shell to print "command not found"):
    $line = TefExportBridge::cliFailureLogLine(
        127,
        '',
        '/usr/bin/node',
        '/repo/tools/tef-export/dist/cli.mjs',
    );

    // THEN the log names the runtime fix (the pre-fix log line was
    // 'CLI exited 127 — ' with a blank tail):
    Assert::true(
        str_contains($line, 'exited 127')
            && str_contains($line, '/usr/bin/node')
            && str_contains($line, 'TEF_EXPORT_NODE_BIN'),
        "127 exit names the node binary fix — got: $line",
    );
});

test('test_cli_failure_log_line_with_empty_stderr_names_both_fixes', static function (): void {
    // GIVEN any other non-zero exit with EMPTY stderr (the child died
    // without saying why — runtime or bundle likely broken):
    $line = TefExportBridge::cliFailureLogLine(1, '', 'node', '/repo/cli.mjs');

    // THEN both deployment fixes are named:
    Assert::true(
        str_contains($line, 'no stderr')
            && str_contains($line, 'TEF_EXPORT_NODE_BIN')
            && str_contains($line, 'npm run build:tef-export'),
        "empty-stderr exit names both fixes — got: $line",
    );
});

test('test_cli_failure_log_line_with_stderr_keeps_the_generic_shape', static function (): void {
    // GIVEN a CLI that exited non-zero WITH a stderr message (the
    // serializer's own refusal vocabulary):
    $line = TefExportBridge::cliFailureLogLine(
        1,
        'tef-export: track 0, measure 0: duration is not representable',
        'node',
        '/repo/cli.mjs',
    );

    // THEN the generic shape carries the message verbatim (bounded):
    Assert::eq(
        'tef-export: CLI exited 1 — tef-export: track 0, measure 0: duration is not representable',
        $line,
        'non-empty stderr keeps the generic log shape',
    );
});

// ---------------------------------------------------------------------------
// Item 3 — the drift guard's branches (pure — temp manifests).
// ---------------------------------------------------------------------------

test('test_source_drift_with_missing_manifest_reports_the_build_fix', static function (): void {
    // GIVEN a CLI path whose dist/ has no source manifest:
    $dir = tempnam(sys_get_temp_dir(), 'st-drift-');
    unlink($dir);
    mkdir($dir);

    // WHEN the drift check runs:
    $reason = TefExportBridge::sourceDrift("$dir/cli.mjs");

    // THEN it names the build fix (an old bundle predates the guard):
    Assert::true(
        $reason !== null
            && str_contains($reason, 'no source manifest')
            && str_contains($reason, 'npm run build:tef-export'),
        "missing manifest names the fix — got: " . var_export($reason, true),
    );
    rmdir($dir);
});

test('test_source_drift_with_tampered_hash_reports_sources_changed', static function (): void {
    // GIVEN a manifest whose recorded hash does not match the sources
    // (the stale-bundle scenario — sources changed, bundle not rebuilt):
    $dir = tempnam(sys_get_temp_dir(), 'st-drift-');
    unlink($dir);
    mkdir($dir);
    file_put_contents(
        "$dir/source-manifest.json",
        json_encode([
            'sourceHash' => str_repeat('0', 64),
            'inputs' => ['src/core/model/duration.ts'],
        ]),
    );

    // WHEN the drift check runs:
    $reason = TefExportBridge::sourceDrift("$dir/cli.mjs");

    // THEN staleness is named:
    Assert::true(
        $reason !== null && str_contains($reason, 'sources changed'),
        "tampered hash reports staleness — got: " . var_export($reason, true),
    );
    unlink("$dir/source-manifest.json");
    rmdir($dir);
});

test('test_source_drift_with_missing_source_file_names_it', static function (): void {
    // GIVEN a manifest listing a source file that no longer exists:
    $dir = tempnam(sys_get_temp_dir(), 'st-drift-');
    unlink($dir);
    mkdir($dir);
    file_put_contents(
        "$dir/source-manifest.json",
        json_encode([
            'sourceHash' => str_repeat('0', 64),
            'inputs' => ['src/core/no-such-file.ts'],
        ]),
    );

    // WHEN the drift check runs:
    $reason = TefExportBridge::sourceDrift("$dir/cli.mjs");

    // THEN the missing file is named:
    Assert::true(
        $reason !== null && str_contains($reason, 'src/core/no-such-file.ts'),
        "missing source file is named — got: " . var_export($reason, true),
    );
    unlink("$dir/source-manifest.json");
    rmdir($dir);
});

test('test_source_drift_on_a_fresh_bundle_agrees_with_the_build_hash', static function (): void {
    // GIVEN the real bundle built by tools/tef-export/build.mjs (the
    // node-side hash) — skipped when the bundle is not built (the
    // integration suites build it; share-tests.sh proves parity there):
    $cliPath = REPO_ROOT . '/tools/tef-export/dist/cli.mjs';
    if (!is_file($cliPath)) {
        printf(
            "skip  fresh-bundle parity (bundle not built — npm run build:tef-export)\n",
        );

        return;
    }

    // WHEN the PHP-side re-hash runs:
    $reason = TefExportBridge::sourceDrift($cliPath);

    // THEN it agrees with the build-time hash (node/PHP parity — the
    // whole drift guard rests on the two hashes matching):
    Assert::eq(
        null,
        $reason,
        'fresh bundle passes the drift guard (node/PHP hash parity)',
    );
});

// ---------------------------------------------------------------------------
// Item 2 — the process-level proofs (fake node; need the real bundle).
// ---------------------------------------------------------------------------

$bridgeBundleBuilt = is_file(REPO_ROOT . '/tools/tef-export/dist/cli.mjs');

test('test_export_with_missing_node_binary_throws_and_names_the_fix', static function (): void {
    global $bridgeBundleBuilt;
    if (!$bridgeBundleBuilt) {
        printf("skip  missing-binary proof (bundle not built)\n");

        return;
    }

    // GIVEN a config whose node binary does not exist (the reviewer's
    // exact scenario — platform-proven: proc_open succeeds, the child
    // exits 127 with empty stderr):
    $config = bridgeTestConfig('/definitely/not/a/node-binary');
    $bridge = new TefExportBridge($config);

    // WHEN export runs, THEN the request fails as internal_error AND
    // the log names the deployment fix (either the 127 classification
    // or the early-stdin-close branch — both name the binary):
    $log = withCapturedErrorLog(static function () use ($bridge): void {
        Assert::throws(
            ApiException::class,
            static fn () => $bridge->export(['tracks' => []], 'Test', null),
            'missing node binary throws ApiException',
        );
    });
    Assert::true(
        str_contains($log, 'TEF_EXPORT_NODE_BIN'),
        "the failure log names the node-binary fix — got: " . trim($log),
    );
});

test('test_export_with_exit_127_child_names_the_node_binary', static function (): void {
    global $bridgeBundleBuilt;
    if (!$bridgeBundleBuilt) {
        printf("skip  exit-127 proof (bundle not built)\n");

        return;
    }

    // GIVEN a fake "node" that drains stdin and exits 127 silently:
    $fakeNode = fakeNodeScript(127, '');
    $config = bridgeTestConfig($fakeNode);
    $bridge = new TefExportBridge($config);

    // WHEN export runs, THEN the failure log carries the 127
    // classification (the pre-fix line ended in a blank tail):
    $log = withCapturedErrorLog(static function () use ($bridge): void {
        Assert::throws(
            ApiException::class,
            static fn () => $bridge->export(['tracks' => []], 'Test', null),
            'exit-127 child throws ApiException',
        );
    });
    Assert::true(
        str_contains($log, 'exited 127'),
        "exit-127 classification in the log — got: " . trim($log),
    );
    @unlink($fakeNode);
});

test('test_export_with_stderr_exit_keeps_the_cli_message', static function (): void {
    global $bridgeBundleBuilt;
    if (!$bridgeBundleBuilt) {
        printf("skip  stderr-exit proof (bundle not built)\n");

        return;
    }

    // GIVEN a fake "node" that exits 1 with a serializer-style
    // refusal on stderr:
    $fakeNode = fakeNodeScript(1, 'tef-export: track 0, measure 0: duration is not representable');
    $config = bridgeTestConfig($fakeNode);
    $bridge = new TefExportBridge($config);

    // WHEN export runs, THEN the log carries the CLI's own message
    // (the M1 clean-refusal vocabulary reaches the operator log):
    $log = withCapturedErrorLog(static function () use ($bridge): void {
        Assert::throws(
            ApiException::class,
            static fn () => $bridge->export(['tracks' => []], 'Test', null),
            'serializer refusal throws ApiException',
        );
    });
    Assert::true(
        str_contains($log, 'CLI exited 1')
            && str_contains($log, 'duration is not representable'),
        "CLI stderr reaches the log — got: " . trim($log),
    );
    @unlink($fakeNode);
});