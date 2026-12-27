<?php

declare(strict_types=1);

/**
 * Ops CLI tests (06 P4.2, FR-9.2 — exit criterion: "CLI validation
 * gates (unknown flag → usage text + exit 2)").
 *
 * DB-free by design: every case here exercises the parse/mask/dispatch
 * layer BEFORE any Config/DB work, so the unit gate stays hermetic
 * (tools/server/smoke.sh runs this file without a database story).
 * The DB-dependent commands get their proof in docs/ops-runbook.md
 * (backup/restore drill) — not here.
 */

use StringTab\Ops\OpsCli;
use StringTab\Ops\UsageException;

require_once dirname(__DIR__, 2) . '/ops/OpsCli.php';

$opsPhp = dirname(__DIR__, 2) . '/ops/ops.php';

/**
 * Run the dispatcher as a subprocess and capture code + output.
 *
 * @return array{code: int, output: string}
 */
$runOps = static function (string $args) use ($opsPhp): array {
    // Escape EACH word — quoting the whole string would hand the
    // dispatcher one lump argument ('db-backup -h' as a single argv
    // entry = unknown command).
    $argParts = $args === '' ? [] : explode(' ', $args);
    $command = sprintf(
        '%s %s %s 2>&1',
        escapeshellarg(PHP_BINARY),
        escapeshellarg($opsPhp),
        implode(' ', array_map('escapeshellarg', $argParts)),
    );
    $lines = [];
    $code = 1;
    exec($command, $lines, $code);

    return ['code' => $code, 'output' => implode("\n", $lines)];
};

// ---------------------------------------------------------------- parse

Assert::eq('j***@c***.com', OpsCli::maskEmail('john.smith@corp.example.com'), 'maskEmail keeps first local char and TLD');
Assert::eq('a***@g***.com', OpsCli::maskEmail('alice@gmail.com'), 'maskEmail on a simple gmail address');
Assert::eq('x***@***', OpsCli::maskEmail('x@localhost'), 'maskEmail on a single-label domain');
Assert::eq('***', OpsCli::maskEmail('not-an-email'), 'maskEmail collapses malformed input');
Assert::eq('***', OpsCli::maskEmail('two@parts@leak.com'), 'maskEmail refuses multiple @ signs');
Assert::eq('ü***@d***.io', OpsCli::maskEmail('üncode@domain.io'), 'maskEmail is character-aware (mb_)');

$parsed = OpsCli::parseArgs(
    ['--username', 'ada', '--yes', 'extra-positional'],
    ['username'],
    ['yes'],
);
Assert::eq(['username' => 'ada', 'yes' => true], $parsed['flags'], 'parseArgs collects value + bool flags');
Assert::eq(['extra-positional'], $parsed['positional'], 'parseArgs collects positionals');

$helpParsed = OpsCli::parseArgs(['-h'], [], []);
Assert::eq(true, $helpParsed['flags']['help'] ?? null, 'parseArgs maps -h to the help flag');

$throwsUsage = static function (callable $callback, string $what): void {
    try {
        $callback();
    } catch (UsageException) {
        Assert::true(true, $what);

        return;
    }
    Assert::true(false, $what . ' — no UsageException thrown');
};

$throwsUsage(
    static fn (): array => OpsCli::parseArgs(['--bogus'], ['username'], []),
    'parseArgs rejects an unknown flag',
);
$throwsUsage(
    static fn (): array => OpsCli::parseArgs(['-x'], [], []),
    'parseArgs rejects a single-dash unknown flag',
);
$throwsUsage(
    static fn (): array => OpsCli::parseArgs(['--username'], ['username'], []),
    'parseArgs rejects a value flag missing its value',
);
$throwsUsage(
    static fn (): array => OpsCli::parseArgs(['--username', '--yes'], ['username'], ['yes']),
    'parseArgs rejects a value flag whose next arg is another flag',
);
$throwsUsage(
    static fn (): array => OpsCli::parseArgs(['--yes', '--yes'], [], ['yes']),
    'parseArgs rejects a repeated flag',
);

$identifier = OpsCli::requireOneIdentifier(['username' => 'ada']);
Assert::eq(['username', 'ada'], $identifier, 'requireOneIdentifier accepts a lone username');
$throwsUsage(
    static fn (): array => OpsCli::requireOneIdentifier([]),
    'requireOneIdentifier rejects zero identifiers',
);
$throwsUsage(
    static fn (): array => OpsCli::requireOneIdentifier(['username' => 'a', 'email' => 'b@c.d']),
    'requireOneIdentifier rejects both identifiers',
);

// ------------------------------------------------------------- pumpStream

$source = fopen('php://memory', 'r+');
$sink = fopen('php://memory', 'r+');
fwrite($source, str_repeat('tab', 100_000));
rewind($source);
$written = OpsCli::pumpStream($source, $sink);
rewind($sink);
Assert::eq(300_000, $written, 'pumpStream counts every byte');
Assert::eq(300_000, strlen((string) stream_get_contents($sink)), 'pumpStream moves every byte');
fclose($source);
fclose($sink);

// ------------------------------------------------- dispatcher exit codes

$cases = [
    ['(no args)', '', 2, 'Usage:'],
    ['--help', '--help', 0, 'Usage:'],
    ['help subcommand word', 'help', 0, 'Usage:'],
    ['unknown command', 'frobnicate --username ada', 2, 'unknown command'],
    ['user-lookup unknown flag', 'user-lookup --nope ada', 2, 'unknown flag: --nope'],
    ['user-lookup missing identifier', 'user-lookup', 2, '--username / --email'],
    ['user-lookup both identifiers', 'user-lookup --username ada --email a@b.co', 2, 'mutually exclusive'],
    ['user-lookup stray positional', 'user-lookup --username ada extra', 2, 'unexpected argument'],
    ['account-delete without --yes', 'account-delete --username ada', 2, '--yes is required'],
    ['account-delete unknown flag', 'account-delete --username ada --yes-please', 2, 'unknown flag'],
    ['db-backup unknown flag', 'db-backup --dry-run', 2, 'unknown flag: --dry-run'],
    ['db-restore missing --file', 'db-restore --yes', 2, '--file'],
    ['db-restore missing --yes', 'db-restore --file /tmp/whatever.sql.gz', 2, '--yes is required'],
    ['user-lookup --help', 'user-lookup --help', 0, 'Usage: php tools/ops/ops.php user-lookup'],
    ['db-backup --help', 'db-backup -h', 0, 'Usage:'],
];

foreach ($cases as [$what, $args, $expectedCode, $expectedSubstring]) {
    $result = $runOps($args);
    Assert::eq($expectedCode, $result['code'], "exit code — {$what}");
    Assert::true(
        str_contains($result['output'], $expectedSubstring),
        "output mentions '{$expectedSubstring}' — {$what}",
    );
}