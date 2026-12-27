/**
 * P3.2 technique round-trip evidence (06 Phase 3 exit criterion:
 * "every FR-4.x technique renders correctly and survives an
 * import→export→import cycle on technique-bearing samples (corpus or
 * P0.2h synthetic fixtures); unknown effects preserved via extras bag
 * (IR-1/IR-2 evidence)").
 *
 * The rendering half is proven per technique in
 * src/core/layout/techniques.test.ts + the e2e suite; THIS file proves
 * the TEF half:
 *
 *  1. per-technique count preservation across import→export→import on
 *     every technique-bearing V3 corpus file + the v3 synthetic
 *     fixture (the §5 corpus populations + the §15a
 *     zero-corpus-instance list);
 *  2. unknown/unattributed effects preserved via the extras bag —
 *     v3 files keep them IN the file (merged v3-note-unmodeled
 *     records, re-decoded on re-import); v2 files carry them
 *     hex-exact in the serialize result (the §16b CARRY decision —
 *     no v3 slot without inventing semantics);
 *  3. the bend-magnitude divergence (notes §15f): an app-created §11
 *     magnitude exports direction-only + warns once in aggregate.
 *
 * §23 scope (owner reports 2026-12-26): the v2 (Family B) rows LEFT
 * the preservation loop in the retirement lane — but the owner's
 * cross-check ANSWER restored the data[4] GESTURE byte (0x01 hammer-on
 * / 0x02 pull-off / 0x03 slide / 0x05 brush; the data[5] retirement
 * STANDS). The v2 rows now pin BOTH sides: the restored gesture counts
 * survive import→export→import through the v3-native effect1 slots
 * (all four gestures exist in the v3 vocabulary — h/p/slide/brush are
 * effect1 codes 1/2/3/5), and the unattributed remainder (data[5],
 * non-gesture data[4], type-bit-5) rides carriedExtras hex-exact
 * through the migration (§16b CARRY). The v3 vocabulary is separate
 * and attested — its pins are untouched. (The §15c fret-offset
 * normalization guard went with the v2 rows: v2 frets are lower5−1 ≤
 * 24 by construction — no migration drops to normalize.)
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Note, TabDocument } from '../model/types';
import { parseTef, type TefImportResult } from './index';
import { serializeTefV3 } from './serializer';
import { hasCorpusFixture } from './testCorpus';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, file)));
}

/** Technique-bearing V3 samples: the §5 corpus populations + the v3
 *  synthetic fixture. The v2 files moved to the §23-amendment carry
 *  block below (the owner's answer restored the data[4] gesture byte;
 *  data[5] stays retired). */
const TECHNIQUE_BEARING: readonly {
  file: string;
  family: 'A';
}[] = [
  // Family A (v3) — hammer-ons/pull-offs/slides everywhere;
  // WhenTheRoll carries the corpus's only bend-release; the debt file
  // carries slides + pull-offs.
  { file: 'WhenTheRoll.tef', family: 'A' },
  { file: 'Desperado.tef', family: 'A' },
  { file: 'Glory To His Name - C Position .tef', family: 'A' },
  { file: 'leaning_on_the_everlasting_arms.tef', family: 'A' },
  { file: 'unclouded_day.tef', family: 'A' },
  { file: 'mountain_music.tef', family: 'A' }, // owner-verified pull-off minimal case
  { file: 'There Is Power In The Blood Beginner Banjo.tef', family: 'A' },
  { file: 'synthetic/synthetic-techniques-v3.tef', family: 'A' },
];

/** The §23-amendment v2 files: the data[4] GESTURE attributions are
 *  restored (the owner's answer names the four gesture families) and
 *  ride the v3-native effect1 slots through the migration; the
 *  unattributed remainder (data[5] + non-gesture data[4] + bit5) rides
 *  the carry. Per-file expected gesture counts = the §23-amendment
 *  census (corpus-sweep's V2_GESTURE_CENSUS, same bytes); per-file
 *  expected carry counts = the notes carrying at least one UNATTRIBUTED
 *  byte (data[5]≠0 OR data[4]≠0 outside {1,2,3,5} OR type-bit-5) on a
 *  fretted track — percussion-track notes ride v2-percussion-note
 *  extras instead (TWIW's 2803 excludes its percussion population). */
const V2_CARRY_FILES: readonly {
  file: string;
  gestures: Readonly<Record<string, number>>;
  expectedCarry: number;
}[] = [
  {
    file: 'Are You Washed In The Blood Beginner Banjo.tef',
    gestures: { 'hammer-on': 6, 'pull-off': 3, slide: 14 },
    expectedCarry: 65,
  },
  { file: 'Arkansas Traveler.tef', gestures: {}, expectedCarry: 11 },
  {
    file: 'Ban-AmazingGrace.tef',
    gestures: { brush: 13, 'hammer-on': 9, 'pull-off': 2, slide: 4 },
    expectedCarry: 125,
  },
  {
    file: 'Ban-AngelineBaker-Bas.tef',
    gestures: { brush: 1, 'hammer-on': 21, 'pull-off': 4, slide: 2 },
    expectedCarry: 204,
  },
  {
    file: 'Ban-BattleHymnRepublic-Mel.tef',
    gestures: { brush: 1 },
    expectedCarry: 202,
  },
  {
    file: 'Ban-LeaningEverlastingArmsBU.tef',
    gestures: { 'hammer-on': 5, 'pull-off': 1, slide: 9 },
    expectedCarry: 222,
  },
  {
    file: 'Man-NoPowerInTheWater.tef',
    gestures: { brush: 1, 'hammer-on': 2, 'pull-off': 2, slide: 9 },
    expectedCarry: 60,
  },
  { file: 'Nobody Knows You.tef', gestures: {}, expectedCarry: 1840 },
  { file: 'Out Of Nowhere.tef', gestures: {}, expectedCarry: 1819 },
  {
    file: 'The World Is Waiting.tef',
    gestures: { brush: 1 },
    expectedCarry: 2803,
  },
  {
    file: 'tab-dooley-17278-3949181452012.tef',
    gestures: { 'hammer-on': 3, 'pull-off': 12, slide: 14 },
    expectedCarry: 276,
  },
  {
    file: 'wildwoodflower.tef',
    gestures: { brush: 2, 'hammer-on': 6, 'pull-off': 3, slide: 11 },
    expectedCarry: 412,
  },
  {
    file: 'synthetic/synthetic-techniques-v2.tef',
    gestures: { slide: 1 },
    expectedCarry: 12,
  },
];

function allNotes(document: TabDocument): Note[] {
  return document.tracks.flatMap((track) =>
    track.measures.flatMap((measure) =>
      measure.voices.flatMap((voice) => voice.notes),
    ),
  );
}

/** Per-effect-type counts (the report's verification table material). */
function techniqueCounts(notes: readonly Note[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const note of notes) {
    if (note.effect !== undefined) {
      counts.set(note.effect.type, (counts.get(note.effect.type) ?? 0) + 1);
    }
  }
  return counts;
}

function exportMetadata(metadata: TefImportResult['metadata']): {
  title: string;
  author?: string;
} {
  return {
    title: metadata.title,
    ...(metadata.author !== undefined ? { author: metadata.author } : {}),
  };
}

describe('P3.2 technique round-trip: per-technique count preservation (v3)', () => {
  for (const { file, family } of TECHNIQUE_BEARING.filter((t) =>
    hasCorpusFixture(t.file),
  )) {
    it(`${file} (${family}) keeps every technique across import→export→import`, () => {
      // GIVEN an imported technique-bearing sample:
      const first = parseTef(load(file));
      const expected = techniqueCounts(allNotes(first.document));
      expect(expected.size, `${file} carries no techniques`).toBeGreaterThan(0);

      // WHEN it exports and re-imports:
      const exported = serializeTefV3({
        document: first.document,
        metadata: exportMetadata(first.metadata),
        extras: first.extras,
      });
      const second = parseTef(exported.bytes);

      // THEN every technique type survives with its exact count.
      expect(techniqueCounts(allNotes(second.document))).toEqual(expected);
    });
  }
});

describe('§23 amendment v2 carry: restored gestures ride the v3-native slots + the unattributed remainder rides hex-exact', () => {
  for (const { file, gestures, expectedCarry } of V2_CARRY_FILES.filter(
    (t) => hasCorpusFixture(t.file),
  )) {
    it(`${file} (B) keeps the restored gesture census across the migration and carries the unattributed remainder`, () => {
      // GIVEN the imported v2 file (the §23-amendment decode):
      const first = parseTef(load(file));

      // THEN the restored gesture census holds exactly (the owner's
      // answer named the four gesture families; data[5] stays retired).
      expect(techniqueCounts(allNotes(first.document))).toEqual(
        new Map(Object.entries(gestures)),
      );

      // WHEN it exports (v2→v3 migration, §16b):
      const exported = serializeTefV3({
        document: first.document,
        metadata: exportMetadata(first.metadata),
        extras: first.extras,
      });

      // THEN the unattributed remainder rides the carry hex-exact (the
      // §16b CARRY posture — nothing lost), and the re-imported v3
      // stream carries the SAME gesture counts: h/p/slide/brush all
      // exist in the v3 effect1 vocabulary (codes 1/2/3/5), so the
      // gestures re-encode NATIVELY — they are not lost with the carry
      // (the data[5]/bit5 remainder is what rides out of the file).
      const carried = exported.carriedExtras.filter(
        (entry) => entry.kind === 'v2-note-flags',
      );
      expect(carried).toHaveLength(expectedCarry);
      const second = parseTef(exported.bytes);
      expect(techniqueCounts(allNotes(second.document))).toEqual(
        new Map(Object.entries(gestures)),
      );
    });
  }
});

describe('P3.2 unknown-effect preservation (IR-1/IR-2 evidence)', () => {
  it('v3: unattributed effect codes survive IN the file (merged records)', () => {
    // synthetic v3: the bend note's effect3=6 overflow + the slide
    // note's effect3 overflow ride v3-note-unmodeled spans; the merged
    // record re-emits them and the re-import re-decodes them.
    const first = parseTef(load('synthetic/synthetic-techniques-v3.tef'));
    const before = unattributedEffectCodes(first);
    expect(before.length).toBeGreaterThan(0);

    const exported = serializeTefV3({
      document: first.document,
      metadata: exportMetadata(first.metadata),
      extras: first.extras,
    });
    const second = parseTef(exported.bytes);

    expect(unattributedEffectCodes(second)).toEqual(before);
  });

  it('v2: unknown note bytes carry hex-exact in the serialize result', () => {
    // The §16b CARRY decision + §23 amendment: the v2 data[5] bytes,
    // the non-gesture data[4] bytes and the bit5 flag have no v3 slot
    // without inventing semantics — the raw spans ride carriedExtras,
    // hex-exact, + warn. The gesture values (1/2/3/5) attribute on the
    // model instead. Under the amendment EVERY note with an
    // UNATTRIBUTED byte rides (12 fixture notes — the 13th, the
    // data[4]=0x03 slide note, attributes and leaves the carry).
    const first = parseTef(load('synthetic/synthetic-techniques-v2.tef'));
    const unknownSpans = first.extras.filter(
      (entry) =>
        entry.kind === 'v2-note-flags' &&
        String(entry.detail?.unattributedNoteBytes ?? '').length > 0,
    );
    expect(unknownSpans.length).toBe(12);

    const exported = serializeTefV3({
      document: first.document,
      metadata: exportMetadata(first.metadata),
      extras: first.extras,
    });

    const carriedHex = exported.carriedExtras
      .filter((entry) => entry.kind === 'v2-note-flags')
      .map((entry) => entry.bytes);
    for (const span of unknownSpans) {
      expect(carriedHex).toContain(span.bytes);
    }
    // And the loss is REPORTED (never silent):
    expect(
      exported.warnings.some((warning) => warning.includes('v2-note-flags')),
    ).toBe(true);
  });

  it.skipIf(!hasCorpusFixture('Nobody Knows You.tef'))(
    'v2: the corpus high-bit population carries too (Nobody Knows You)',
    () => {
    const first = parseTef(load('Nobody Knows You.tef'));
    const unknownCount = first.extras.filter(
      (entry) =>
        entry.kind === 'v2-note-flags' &&
        String(entry.detail?.unattributedNoteBytes ?? '').includes('data4='),
    ).length;
    // §15b/§23: 1840 notes carry data[4] bytes (component space).
    expect(unknownCount).toBe(1840);

    const exported = serializeTefV3({
      document: first.document,
      metadata: exportMetadata(first.metadata),
      extras: first.extras,
    });
    const carried = exported.carriedExtras.filter(
      (entry) =>
        entry.kind === 'v2-note-flags' &&
        String(entry.detail?.unattributedNoteBytes ?? '').includes('data4='),
    ).length;
    expect(carried).toBe(unknownCount);
  });
});

describe('P3.2 bend magnitude: TEF divergence is reported, not silent', () => {
  it('an app-created magnitude exports direction-only + warns (notes §15f)', () => {
    // GIVEN an imported fixture whose bend note gains a §11 magnitude
    // (app-created data — TEF records carry none):
    const first = parseTef(load('synthetic/synthetic-techniques-v3.tef'));
    const withMagnitude = (note: Note): Note =>
      note.effect?.type === 'bend'
        ? { ...note, effect: { type: 'bend', value: 0.5 } }
        : note;
    const document: TabDocument = {
      ...first.document,
      tracks: first.document.tracks.map((track, trackIndex) => {
        if (trackIndex !== 0) {
          return track;
        }
        return {
          ...track,
          measures: track.measures.map((measure) => ({
            ...measure,
            voices: measure.voices.map((voice) => ({
              notes: voice.notes.map(withMagnitude),
            })),
          })),
        };
      }),
    };

    // WHEN it exports:
    const exported = serializeTefV3({
      document,
      metadata: exportMetadata(first.metadata),
      extras: first.extras,
    });

    // THEN the loss is reported once in aggregate:
    expect(
      exported.warnings.filter((warning) => warning.includes('direction-only')),
    ).toHaveLength(1);

    // AND the re-import keeps the technique, direction-only:
    const second = parseTef(exported.bytes);
    const bends = allNotes(second.document).filter(
      (note) => note.effect?.type === 'bend',
    );
    expect(bends).toHaveLength(1);
    expect(bends[0].effect?.value).toBeUndefined();
  });
});

/** All unattributed effect code strings across the extras bag, sorted
 *  (order-insensitive comparison). */
function unattributedEffectCodes(result: TefImportResult): string[] {
  const codes: string[] = [];
  for (const entry of result.extras) {
    const detail = String(entry.detail?.unattributedEffects ?? '');
    if (detail.length > 0) {
      codes.push(...detail.split(' '));
    }
  }
  return codes.sort();
}
