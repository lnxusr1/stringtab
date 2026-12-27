#!/usr/bin/env node
/**
 * Malformed TEF fixture generator (P2.8; 04 IR-3 e2e material).
 *
 * The P2.6 error suite (src/core/tef/errors.test.ts) truncates corpus
 * bytes INLINE — fine for unit proofs, but the P2.8 import-error e2e
 * needs committed FILES to feed the UI (file picker / drag-drop). This
 * script authors them under specs/fixtures/tef-samples/malformed/:
 *
 *   malformed-empty.tef               — 0 bytes (boundary case).
 *   malformed-truncated-header.tef    — gt-guitar.tef cut at byte 100
 *                                       (preamble/header region).
 *   malformed-truncated-measures.tef  — gt-guitar.tef cut at byte 300
 *                                       (track/measures region).
 *   malformed-garbage.tef             — deterministic non-TEF bytes: a
 *                                       repeating pattern with NO NUL
 *                                       byte, so neither family's text
 *                                       fields can terminate and the
 *                                       decode must fail (Family B
 *                                       scan hits end-of-file).
 *
 * Every fixture MUST throw TefFormatError with a byte offset + region
 * (IR-3) — src/core/tef/errors.test.ts pins that contract, so a parser
 * change that turns a fixture into a silent pass fails the gate
 * instead of weakening the e2e proof.
 *
 * Deterministic: same corpus bytes + same cuts → same outputs. Commit
 * both the script and the outputs; regenerate with:
 *
 *   node tools/tef-fixtures/build-malformed.mjs
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const corpusDir = join(repoRoot, 'specs/fixtures/tef-samples');
const outDir = join(corpusDir, 'malformed');
mkdirSync(outDir, { recursive: true });

const SOURCE = 'gt-guitar.tef';
const source = readFileSync(join(corpusDir, SOURCE));

/** Cuts pinned by the P2.6 error suite's region table (errors.test.ts):
 *  100 → header/metadata region, 300 → measures region. */
const TRUNCATIONS = [
  ['malformed-truncated-header.tef', 100],
  ['malformed-truncated-measures.tef', 300],
];

writeFileSync(join(outDir, 'malformed-empty.tef'), Buffer.alloc(0));

for (const [name, cut] of TRUNCATIONS) {
  writeFileSync(join(outDir, name), source.subarray(0, cut));
}

// Deterministic garbage: no NUL byte anywhere, so no NUL-terminated
// text field can decode — the parser must fail with an offset (IR-3).
// ASCII-only on purpose: every byte stays in 0x20..0x7e.
const GARBAGE_LINE =
  'StringTab e2e malformed fixture - deliberately NOT a TEF file.\n';
const garbage = Buffer.from(GARBAGE_LINE.repeat(8)).subarray(0, 512);
writeFileSync(join(outDir, 'malformed-garbage.tef'), garbage);

process.stdout.write(
  `authored ${TRUNCATIONS.length + 2} malformed fixtures under ${outDir}\n`,
);
