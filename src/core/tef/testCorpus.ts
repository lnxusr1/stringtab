/**
 * Test-support: two-tier availability checks for the TEF fixture corpus.
 * NOT part of the app bundle — only *.test.ts files import this.
 *
 * specs/fixtures/tef-samples/ holds two tiers of fixtures:
 *
 *  - the PUBLISHED tier: owner-authored or tools-generated files
 *    (gt-*, synthetic/, malformed/, unclouded_day, …). Tracked by git,
 *    present on every clone including CI.
 *
 *  - the LOCAL-ONLY tier: third-party transcriptions/arrangements
 *    excluded by the .gitignore corpus policy. Present on the owner's
 *    dev machine, absent from a fresh clone.
 *
 * Suites that touch the local-only tier filter their fixture lists with
 * `availableCorpus()` and gate individual cases with `hasCorpusFixture()`
 * (or `describe.skipIf` / `it.skipIf`), so CI exercises the published
 * subset while the owner's machine exercises the full corpus. Both tiers
 * decode through the same parser — the gates only decide WHICH files a
 * given checkout can see.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'vitest';

/** Corpus root, relative to the repo root. */
export const CORPUS_DIR = join(
  process.cwd(),
  'specs/fixtures/tef-samples',
);

/** Resolve a corpus-relative path ('gt-guitar.tef', 'synthetic/x.tef'). */
export function corpusPath(relative: string): string {
  return join(CORPUS_DIR, relative);
}

/** True when the fixture is present on disk (either tier). */
export function hasCorpusFixture(relative: string): boolean {
  return existsSync(corpusPath(relative));
}

/** The subset of `files` present on disk, order preserved. */
export function availableCorpus(files: readonly string[]): string[] {
  return files.filter((f) => hasCorpusFixture(f));
}

/**
 * Gate a suite body on a local-only fixture: returns true when the
 * caller should skip its body. A visible placeholder test is registered
 * first — vitest errors on suites that collect zero tests, so an
 * early return alone would fail the file on a fresh clone.
 */
export function gateLocalOnlySuite(relative: string): boolean {
  if (hasCorpusFixture(relative)) return false;
  it.skip(
    `${relative}: local-only fixture absent — skipped on this checkout`,
    () => {},
  );
  return true;
}

/** Skip reason recorded for gated local-only cases. */
export const LOCAL_ONLY_FIXTURE =
  'local-only third-party corpus fixture — not published ' +
  '(see the .gitignore corpus policy)';