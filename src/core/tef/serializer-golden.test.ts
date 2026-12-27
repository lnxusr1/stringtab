/**
 * Golden byte fixtures + ER-1 manual-check artifacts (P2.7).
 *
 * House rule: golden files are COMMITTED bytes; the serializer is the
 * only source. If a layout change makes a golden mismatch, this suite
 * fails with a regenerate hint — regenerate with:
 *
 *   TEF_REGENERATE=1 npx vitest run src/core/tef/serializer-golden.test.ts
 *
 * and commit the new bytes in the same change (the diff IS the layout
 * change review). Goldens pin ER-2 determinism at the byte level: the
 * same input document always produces these exact bytes.
 *
 * The ER-1 artifacts under serializer/er1/ are the files the OWNER
 * opens in TablEdit at the phase gate (the manual checklist lives in
 * ER1-CHECKLIST.md next to them — the agent cannot run TablEdit).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildNewSong, NEW_SONG_TITLE } from '../../app/state/newSong';
import { parseTef } from './index';
import { serializeTefV3, type TefExportMetadata } from './serializer';
import { hasCorpusFixture } from './testCorpus';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');
const GOLDEN_DIR = join(CORPUS, 'serializer', 'golden');
const ER1_DIR = join(CORPUS, 'serializer', 'er1');
const REGENERATE = process.env.TEF_REGENERATE === '1';

function load(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, file)));
}

function metadataFromImport(
  metadata: ReturnType<typeof parseTef>['metadata'],
): TefExportMetadata {
  return {
    title: metadata.title,
    ...(metadata.author !== undefined ? { author: metadata.author } : {}),
    ...(metadata.comments !== undefined ? { comments: metadata.comments } : {}),
    ...(metadata.notes !== undefined ? { notes: metadata.notes } : {}),
    ...(metadata.url !== undefined ? { url: metadata.url } : {}),
    ...(metadata.copyright !== undefined
      ? { copyright: metadata.copyright }
      : {}),
    ...(metadata.lyrics !== undefined ? { lyrics: metadata.lyrics } : {}),
  };
}

interface GoldenCase {
  readonly name: string;
  readonly source: string | null; // null = built in-app (ER-3 path)
}

const GOLDEN_CASES: readonly GoldenCase[] = [
  { name: 'golden-gt-guitar', source: 'gt-guitar.tef' },
  { name: 'golden-mountain_music', source: 'mountain_music.tef' },
  { name: 'golden-WhenTheRoll', source: 'WhenTheRoll.tef' },
  {
    name: 'golden-ThereIsPower-debt',
    source: 'There Is Power In The Blood Beginner Banjo.tef',
  },
  {
    name: 'golden-tab-dooley-familyB',
    source: 'tab-dooley-17278-3949181452012.tef',
  },
  {
    name: 'golden-synthetic-techniques-v2',
    source: 'synthetic/synthetic-techniques-v2.tef',
  },
  { name: 'golden-new-song', source: null },
];

/** ER-1 inventory: one export per family origin + the new-song export. */
const ER1_CASES: readonly { name: string; source: string | null }[] = [
  { name: 'er1-family-a-WhenTheRoll', source: 'WhenTheRoll.tef' },
  {
    name: 'er1-family-a-debt-ThereIsPower',
    source: 'There Is Power In The Blood Beginner Banjo.tef',
  },
  {
    name: 'er1-family-b-tab-dooley',
    source: 'tab-dooley-17278-3949181452012.tef',
  },
  { name: 'er1-new-song', source: null },
];

function serializeCase(source: string | null): Uint8Array {
  if (source === null) {
    // ER-3 path: a fresh in-app song (buildNewSong) exports clean.
    const song = buildNewSong();
    const result = serializeTefV3({
      document: song.document,
      metadata: { title: NEW_SONG_TITLE },
    });
    return result.bytes;
  }
  const imported = parseTef(load(source));
  const result = serializeTefV3({
    document: imported.document,
    metadata: metadataFromImport(imported.metadata),
    extras: imported.extras,
  });
  return result.bytes;
}

function assertOrRegenerate(
  dir: string,
  name: string,
  bytes: Uint8Array,
): void {
  const path = join(dir, `${name}.tef`);
  if (REGENERATE) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    return;
  }
  if (!existsSync(path)) {
    throw new Error(
      `${path} is missing — regenerate with TEF_REGENERATE=1 ` +
        `npx vitest run src/core/tef/serializer-golden.test.ts`,
    );
  }
  const committed = new Uint8Array(readFileSync(path));
  if (
    committed.length !== bytes.length ||
    committed.some((byte, index) => byte !== bytes[index])
  ) {
    throw new Error(
      `${name}.tef drifted from the serializer output — if the layout ` +
        `change is intended, regenerate with TEF_REGENERATE=1 and commit ` +
        `the new bytes (the diff IS the review).`,
    );
  }
  // A golden is only meaningful if it re-imports cleanly.
  parseTef(bytes);
}

describe('golden byte fixtures (ER-2 pin)', () => {
  // Local-only sources skip on a fresh clone (two-tier corpus —
  // testCorpus.ts); in-app cases always run.
  for (const testCase of GOLDEN_CASES.filter(
    (c) => c.source === null || hasCorpusFixture(c.source),
  )) {
    it(`${testCase.name} matches the committed bytes`, () => {
      const bytes = serializeCase(testCase.source);
      assertOrRegenerate(GOLDEN_DIR, testCase.name, bytes);
      expect(bytes.byteLength).toBeGreaterThan(256);
    });
  }

  it.skipIf(
    !hasCorpusFixture('There Is Power In The Blood Beginner Banjo.tef'),
  )('the debt-origin golden exports with tbed magic (the §6 pin)', () => {
    const bytes = serializeCase(
      'There Is Power In The Blood Beginner Banjo.tef',
    );
    const reimported = parseTef(bytes);
    expect(reimported.metadata.magic).toBe('tbed');
    expect(reimported.metadata.family).toBe('A');
  });

  it('the new-song golden is a clean export (no warnings, no carries)', () => {
    const song = buildNewSong();
    const result = serializeTefV3({
      document: song.document,
      metadata: { title: NEW_SONG_TITLE },
    });
    expect(result.warnings).toEqual([]);
    expect(result.carriedExtras).toEqual([]);
  });
});

describe('ER-1 artifact inventory (owner opens these in TablEdit)', () => {
  for (const artifact of ER1_CASES.filter(
    (a) => a.source === null || hasCorpusFixture(a.source),
  )) {
    it(`${artifact.name} matches the committed bytes`, () => {
      const bytes = serializeCase(artifact.source);
      assertOrRegenerate(ER1_DIR, artifact.name, bytes);
      expect(bytes.byteLength).toBeGreaterThan(256);
    });
  }

  it.skipIf(
    !hasCorpusFixture('WhenTheRoll.tef') ||
      !hasCorpusFixture('tab-dooley-17278-3949181452012.tef'),
  )('the family-A and family-B artifacts differ in origin but share the tbed magic', () => {
    const familyA = parseTef(serializeCase('WhenTheRoll.tef'));
    const familyB = parseTef(
      serializeCase('tab-dooley-17278-3949181452012.tef'),
    );
    expect(familyA.metadata.magic).toBe('tbed');
    expect(familyB.metadata.magic).toBe('tbed');
    // Both are Family A on re-import — the export target is one format.
    expect(familyB.metadata.family).toBe('A');
  });
});
