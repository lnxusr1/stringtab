<?php

declare(strict_types=1);

namespace StringTab\Server;

/**
 * Server-side .tef export bridge (P3.5; 02 §Backend viewer download:
 * "server-serialized from the stored document (04 serializer) — never
 * client-side, so the download toggle is enforceable server-side").
 *
 * WHY A NODE BRIDGE: the canonical 04 serializer is TypeScript
 * (src/core/tef/serializer.ts — golden-suite territory, 1800+ lines).
 * A second PHP implementation would be a correctness fork waiting to
 * happen, so the endpoint shells out to tools/tef-export/cli.mjs — a
 * bundle of the ONE serializer (tools/tef-export/cli.ts +
 * `npm run build:tef-export`). One source of truth; the bridge owns
 * only the process plumbing.
 *
 * DEPLOYMENT NOTE (reported delta): the production target is a LAMP
 * host — this bridge requires the node binary (TEF_EXPORT_NODE_BIN,
 * default 'node') AND the built CLI bundle on the host. A missing
 * bundle is a deployment artifact gap, surfaced as 500 internal_error
 * with the fix named in the log (the response stays generic — 02:
 * request-derived detail never rides the envelope beyond the contract
 * message). P3.5 review item 2 (platform-proven): proc_open does NOT
 * fail on a missing binary — with the argv array (no shell) a failed
 * exec makes the child exit 127 with EMPTY stderr, so the start
 * failure branch never fires for the most common deployment gap;
 * cliFailureLogLine special-cases 127 (and any empty-stderr non-zero)
 * and names the fix. P3.5 review item 3: the bundle is a gitignored
 * build artifact — a deploy that skips `npm run build:tef-export`
 * after serializer sources changed serves STALE serialization
 * silently; sourceDrift re-hashes the build's recorded input closure
 * and logs (never blocks) a named staleness warning on mismatch.
 * The dev/e2e story builds the bundle as part of the test scripts;
 * docs/development-setup.md documents the deploy step.
 *
 * LIMITATION (reported): the import extras bag + header text (04
 * IR-1/ER-3) live client-side (IndexedDB import meta — 03 has no Song
 * home), so server-serialized files carry the canonical structures +
 * title/author only. The owner's own export (FR-2.2.1) keeps the full
 * bag — it never routes through this bridge.
 *
 * Failure posture: every failure mode (missing bundle, node missing,
 * timeout, serializer refusal) maps to 500 internal_error — the
 * detail goes to the log (sanitized), never to the wire. A download
 * that cannot be produced is a server fault, not a client one; the
 * 02 error set has no more specific code, and inventing one is a
 * contract change (codes are stable once shipped).
 */
final class TefExportBridge
{
    /** The serializer is pure computation — 10s is generous; a hit
     *  means a hung process, not a slow document. */
    private const TIMEOUT_SECONDS = 10;

    /** Log excerpts stay bounded (a hostile document must not flood
     *  the log through stderr). */
    private const STDERR_LOG_LIMIT = 500;

    public function __construct(
        private readonly Config $config,
    ) {
    }

    /**
     * Serialize one stored document to .tef bytes.
     *
     * @param array<string, mixed>|\stdClass $document the stored
     *        document (decoded JSON — the editor model shape, 03/04;
     *        stdClass for the empty-document case)
     *
     * @throws ApiException internal_error (500) on any bridge failure
     */
    public function export(array|\stdClass $document, string $title, ?string $artist): string
    {
        $cliPath = REPO_ROOT . '/tools/tef-export/dist/cli.mjs';
        if (!is_file($cliPath)) {
            $this->logFailure(sprintf(
                'tef-export CLI bundle missing at %s — run "npm run build:tef-export"',
                $cliPath,
            ));

            throw new ApiException(
                ApiException::INTERNAL_ERROR,
                'TEF export is unavailable (server export tooling is not built)',
            );
        }

        // Bundle-staleness drift guard (P3.5 review item 3): log-only —
        // a stale bundle still serializes (the drift is a deploy-hygiene
        // signal, not a request failure; the 02 error set has no code
        // for "your deployment is old", and inventing one is a contract
        // change).
        $drift = self::sourceDrift($cliPath);
        if ($drift !== null) {
            $this->logFailure("tef-export bundle staleness: $drift");
        }

        // PHP's associative decode collapses a stored {} document to
        // [] — re-wrap so the CLI receives the object shape the
        // serializer contract expects (the same []→{} fix
        // SongService::decodeDocument applies on the read side).
        $documentForWire = $document === [] ? new \stdClass() : $document;
        $metadata = ['title' => $title];
        if ($artist !== null && $artist !== '') {
            $metadata['author'] = $artist;
        }
        $payload = json_encode([
            'document' => $documentForWire,
            'metadata' => $metadata,
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if ($payload === false) {
            $this->logFailure('tef-export payload encoding failed (invalid UTF-8?)');

            throw new ApiException(
                ApiException::INTERNAL_ERROR,
                'TEF export failed',
            );
        }

        return $this->runCli($cliPath, $payload);
    }

    /**
     * Run the CLI: payload in on stdin, bytes out on stdout, stderr +
     * exit status checked. proc_open with an argv ARRAY (no shell —
     * no escaping surface; the node binary comes from config and the
     * path from the repo layout, but an array command means neither
     * ever touches a shell parser).
     *
     * Exit-code sourcing (platform-proven, P3.5): the code comes from
     * proc_get_status() AT the moment running flips false — on this
     * platform (PHP 8.2/Debian) proc_close()'s return value is NOT
     * reliable for already-reaped children (a clean `exit 0` child
     * reported 1/-1 there), while get_status's exitcode was exact in
     * every probe (exit 0/3/5/7 + the real CLI). proc_close is called
     * for resource cleanup only; its return value is ignored.
     *
     * @throws ApiException internal_error
     */
    private function runCli(string $cliPath, string $payload): string
    {
        $descriptors = [
            0 => ['pipe', 'r'],
            1 => ['pipe', 'w'],
            2 => ['pipe', 'w'],
        ];
        $pipes = [];
        $process = @proc_open(
            [$this->config->tefExportNodeBin, $cliPath],
            $descriptors,
            $pipes,
        );
        if (!is_resource($process)) {
            $this->logFailure(sprintf(
                'tef-export: could not start "%s" (node binary available?)',
                $this->config->tefExportNodeBin,
            ));

            throw new ApiException(
                ApiException::INTERNAL_ERROR,
                'TEF export is unavailable (server export runtime is missing)',
            );
        }

        stream_set_blocking($pipes[1], false);
        stream_set_blocking($pipes[2], false);

        // P3.5 review item 6: the return value used to be ignored — a
        // child that dies before draining stdin closes the pipe, and a
        // short/failed write means the CLI would parse a TRUNCATED
        // payload. Name it instead of feeding the child garbage.
        $written = @fwrite($pipes[0], $payload);
        fclose($pipes[0]);
        if ($written === false || $written !== strlen($payload)) {
            fclose($pipes[1]);
            fclose($pipes[2]);
            proc_terminate($process);
            proc_close($process);
            $this->logFailure(
                'tef-export: payload write to CLI stdin failed — the child '
                . 'closed it early (crashed on startup?); check '
                . sprintf('TEF_EXPORT_NODE_BIN ("%s")', $this->config->tefExportNodeBin),
            );

            throw new ApiException(
                ApiException::INTERNAL_ERROR,
                'TEF export failed',
            );
        }

        $deadline = time() + self::TIMEOUT_SECONDS;
        $stdout = '';
        $stderr = '';
        $exitCode = null;
        $timedOut = false;
        while (true) {
            $remaining = $deadline - time();
            if ($remaining <= 0) {
                $timedOut = true;
                break;
            }
            // 1s poll slices: a hung child must not pin the worker for
            // the full timeout without re-checking the clock. A pipe
            // at EOF counts as "readable" (reads return '') — the
            // terminal condition is the child's exit observed via
            // proc_get_status (buffered bytes drain after the loop).
            $reads = [$pipes[1], $pipes[2]];
            $writes = null;
            $excepts = null;
            $ready = @stream_select($reads, $writes, $excepts, 1);
            if ($ready === false) {
                // Interrupted system call or a dead pipe — one more
                // status probe decides; a still-running child keeps
                // the loop alive (the deadline still applies).
                $status = proc_get_status($process);
                if (!$status['running']) {
                    $exitCode = $status['exitcode'];
                }
                if ($exitCode === null && time() >= $deadline) {
                    $timedOut = true;
                }
                if ($exitCode !== null) {
                    break;
                }
                if ($timedOut) {
                    break;
                }
                continue;
            }
            foreach ($reads as $stream) {
                $chunk = fread($stream, 65536);
                if (!is_string($chunk) || $chunk === '') {
                    continue;
                }
                if ($stream === $pipes[1]) {
                    $stdout .= $chunk;
                } else {
                    $stderr .= $chunk;
                }
            }
            $status = proc_get_status($process);
            if (!$status['running']) {
                $exitCode = $status['exitcode'];
                break;
            }
        }

        if ($timedOut) {
            proc_terminate($process);
            proc_close($process);
            $this->logFailure(sprintf(
                'tef-export: child timed out after %ds',
                self::TIMEOUT_SECONDS,
            ));

            throw new ApiException(
                ApiException::INTERNAL_ERROR,
                'TEF export timed out',
            );
        }

        // Drain whatever the loop's last tick left buffered (the
        // child is dead — the pipes reach EOF, so this terminates).
        $stdout .= (string) stream_get_contents($pipes[1]);
        $stderr .= (string) stream_get_contents($pipes[2]);
        fclose($pipes[1]);
        fclose($pipes[2]);
        proc_close($process);

        if ($exitCode === null) {
            // The loop ended without observing the exit (only the
            // select-failure path can get here) — unattributable,
            // treat as failure.
            $this->logFailure('tef-export: CLI exit status unattributable');

            throw new ApiException(
                ApiException::INTERNAL_ERROR,
                'TEF export failed',
            );
        }
        if ($exitCode !== 0) {
            $this->logFailure(
                self::cliFailureLogLine(
                    $exitCode,
                    $stderr,
                    $this->config->tefExportNodeBin,
                    $cliPath,
                ),
            );

            throw new ApiException(
                ApiException::INTERNAL_ERROR,
                'TEF export failed',
            );
        }
        if ($stdout === '') {
            $this->logFailure('tef-export: CLI produced no bytes');

            throw new ApiException(
                ApiException::INTERNAL_ERROR,
                'TEF export failed',
            );
        }

        return $stdout;
    }

    private function logFailure(string $detail): void
    {
        error_log(sprintf(
            '[stringtab-api] %s',
            Log::sanitize($detail),
        ));
    }

    /**
     * The failure log line for a non-zero CLI exit (P3.5 review item
     * 2 — platform-proven on PHP 8.2/Debian): proc_open does NOT fail
     * on a missing binary — with the argv array (no shell) a failed
     * exec makes the child exit 127 with EMPTY stderr (no shell to
     * print "command not found"), so the start-failure branch never
     * fires for the most common deployment gap. 127 — or ANY non-zero
     * exit with empty stderr — gets the fix named instead of a blank
     * tail.
     */
    public static function cliFailureLogLine(
        int $exitCode,
        string $stderr,
        string $nodeBin,
        string $cliPath,
    ): string {
        $excerpt = substr(trim($stderr), 0, self::STDERR_LOG_LIMIT);
        if ($exitCode === 127) {
            return sprintf(
                'tef-export: CLI exited 127 — the node binary "%s" is missing or not executable (TEF_EXPORT_NODE_BIN); the bundle exists but the runtime does not',
                $nodeBin,
            );
        }
        if ($excerpt === '') {
            return sprintf(
                'tef-export: CLI exited %d with no stderr — the export runtime or bundle is likely missing/broken; check TEF_EXPORT_NODE_BIN ("%s") and run "npm run build:tef-export" (bundle: %s)',
                $exitCode,
                $nodeBin,
                $cliPath,
            );
        }

        return sprintf(
            'tef-export: CLI exited %d — %s',
            $exitCode,
            $excerpt,
        );
    }

    /**
     * Bundle-staleness drift check (P3.5 review item 3). The bundle is
     * a gitignored build artifact; a deploy that skips
     * `npm run build:tef-export` after serializer sources changed
     * serves STALE serialization silently. The build
     * (tools/tef-export/build.mjs) records a sha256 over the bundle's
     * exact esbuild input closure + a sidecar manifest listing those
     * inputs (dist/source-manifest.json); this re-hashes the listed
     * sources and compares. Hash algorithm (keep build.mjs in sync):
     * sha256 over, for each manifest input in order:
     * `<repo-relative-path>\0<file contents>\0`.
     *
     * @return string|null the drift reason naming the fix, or null
     *         when the bundle is fresh
     */
    public static function sourceDrift(string $cliPath): ?string
    {
        $manifestPath = dirname($cliPath) . '/source-manifest.json';
        if (!is_file($manifestPath)) {
            return sprintf(
                'no source manifest at %s — the bundle predates the drift guard (run "npm run build:tef-export")',
                $manifestPath,
            );
        }
        $contents = file_get_contents($manifestPath);
        $manifest = $contents === false
            ? null
            : json_decode($contents, true);
        if (
            !is_array($manifest)
            || !isset($manifest['sourceHash'])
            || !is_string($manifest['sourceHash'])
            || !isset($manifest['inputs'])
            || !is_array($manifest['inputs'])
        ) {
            return 'the source manifest is unreadable — run "npm run build:tef-export"';
        }

        $hashContext = hash_init('sha256');
        foreach ($manifest['inputs'] as $relativePath) {
            if (!is_string($relativePath)) {
                return 'the source manifest lists a non-string input path — run "npm run build:tef-export"';
            }
            $source = is_file(REPO_ROOT . '/' . $relativePath)
                ? file_get_contents(REPO_ROOT . '/' . $relativePath)
                : false;
            if ($source === false) {
                return sprintf(
                    'source file %s is missing since the bundle was built — run "npm run build:tef-export"',
                    $relativePath,
                );
            }
            hash_update($hashContext, $relativePath);
            hash_update($hashContext, "\0");
            hash_update($hashContext, $source);
            hash_update($hashContext, "\0");
        }
        if (hash_final($hashContext, false) !== $manifest['sourceHash']) {
            return 'serializer sources changed since the bundle was built — run "npm run build:tef-export"';
        }

        return null;
    }
}