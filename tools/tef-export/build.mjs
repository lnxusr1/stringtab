#!/usr/bin/env node
/**
 * tef-export bundle builder (P3.5 review item 3 — bundle-staleness
 * drift guard).
 *
 * WHY NOT THE BARE ESBUILD ONE-LINER: the bundle is a gitignored build
 * artifact, and a deploy that skips `npm run build:tef-export` after
 * serializer sources changed serves STALE serialization silently (the
 * viewer .tef endpoint runs THIS bundle — one serializer, no PHP
 * fork). This script therefore records the bundle's provenance:
 *
 *   1. a sha256 over the bundle's EXACT esbuild input closure (the
 *      metafile — no hand-maintained file list to drift), embedded as
 *      a banner comment in the bundle itself (greppable provenance);
 *   2. a sidecar manifest (dist/source-manifest.json) listing those
 *      inputs + the hash — the PHP bridge (TefExportBridge::
 *      sourceDrift) re-hashes the listed sources per viewer-.tef
 *      request and logs (never blocks) a named staleness warning on
 *      mismatch.
 *
 * Hash algorithm (mirrored by TefExportBridge::sourceDrift — keep both
 * in sync): sha256 over, for each input in sorted repo-relative-path
 * order: `<path>\0<file contents>\0`.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const entryPoint = resolve(repoRoot, 'tools/tef-export/cli.ts');
const outDir = resolve(repoRoot, 'tools/tef-export/dist');
const outFile = resolve(outDir, 'cli.mjs');
const manifestPath = resolve(outDir, 'source-manifest.json');

const result = await build({
  absWorkingDir: repoRoot,
  entryPoints: [entryPoint],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  logLevel: 'warning',
  metafile: true,
});

// The drift guard's hash universe: the bundle's exact input closure.
// Metafile keys are absWorkingDir-relative — make them repo-relative
// (POSIX separators) so the manifest is portable.
const inputs = Object.keys(result.metafile.inputs)
  .map((input) =>
    relative(repoRoot, resolve(repoRoot, input)).split(sep).join('/'),
  )
  .sort();

const hash = createHash('sha256');
for (const relativePath of inputs) {
  hash.update(relativePath);
  hash.update('\0');
  hash.update(readFileSync(resolve(repoRoot, relativePath)));
  hash.update('\0');
}
const sourceHash = hash.digest('hex');

const bundle = result.outputFiles[0].text;
const banner =
  `// tef-export bundle — source hash ${sourceHash}\n` +
  '// (drift guard: dist/source-manifest.json + TefExportBridge::sourceDrift)\n';

mkdirSync(outDir, { recursive: true });
writeFileSync(outFile, banner + bundle);
writeFileSync(
  manifestPath,
  `${JSON.stringify({ sourceHash, inputs }, null, 2)}\n`,
);

console.log(
  `tef-export bundle built (${inputs.length} inputs, source hash ${sourceHash.slice(0, 12)}…)`,
);
