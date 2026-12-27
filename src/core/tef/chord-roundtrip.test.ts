/**
 * Chord round-trip evidence (P3.3; 05 FR-11.4, 04 IR-1/IR-2,
 * tef-format-notes §18).
 *
 * The P3.3 decode inventory, pinned:
 *  1. DECODE — every corpus chord-bearing file decodes its defs +
 *     events exactly as §18a's catalog records (the musical verification
 *     of the fret-string layout lives in §18a; the pins here are the
 *     counts/symbols/positions/anchors the serializer depends on).
 *  2. ROUND-TRIP — import → export → import keeps chords + the
 *     definition catalog deep-equal on every chord-bearing sample
 *     (both families), and the export is byte-idempotent.
 *  3. UNKNOWN CONSTRUCTS — unnamed-def references and non-zero tail
 *     bytes never become events; they ride the carry path hex-exact
 *     (IR-1: preserve, never lose silently).
 *  4. MIGRATION — v2 chord sections migrate to the v3 chord-defs
 *     section (§16b superseded by §18c): the v2 record pads normalize
 *     to the corpus-attested v3 value with a warning when they differ.
 *
 * Count basis (honest record): 15 `it(` blocks in this file expand to
 * 27 RUNTIME tests — the round-trip describe generates one `it` per
 * CHORD_FILES entry (13) in the loop below. Chunk-level summaries have
 * quoted other numbers (23/25); this header is the record.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTef } from './index';
import { serializeTefV3, type TefExportMetadata } from './serializer';
import { hasCorpusFixture } from './testCorpus';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, file)));
}

function metadataForExport(
  metadata: ReturnType<typeof parseTef>['metadata'],
): TefExportMetadata {
  return {
    title: metadata.title,
    ...(metadata.author !== undefined ? { author: metadata.author } : {}),
    ...(metadata.comments !== undefined ? { comments: metadata.comments } : {}),
    ...(metadata.notes !== undefined ? { notes: metadata.notes } : {}),
    ...(metadata.lyrics !== undefined ? { lyrics: metadata.lyrics } : {}),
  };
}

const CHORD_FILES = [
  'Blackberry Blossom-1.tef',
  'leaning_on_the_everlasting_arms.tef',
  'unclouded_day.tef',
  'There Is Power In The Blood Beginner Banjo.tef',
  'Glory To His Name - C Position .tef',
  'Are You Washed In The Blood Beginner Banjo.tef',
  'The World Is Waiting.tef',
  'Nobody Knows You.tef',
  'Out Of Nowhere.tef',
  'synthetic/synthetic-techniques-v3.tef',
  'synthetic/synthetic-techniques-v2.tef',
  'synthetic/synthetic-chords-v3.tef',
  'synthetic/synthetic-chords-v2.tef',
] as const;

describe('P3.3 chord decode pins (tef-format-notes §18a)', () => {
  it.skipIf(!hasCorpusFixture('Blackberry Blossom-1.tef'))(
    'Blackberry Blossom decodes 7 defs + 7 events (banjo Open G voicings)',
    () => {
    const result = parseTef(load('Blackberry Blossom-1.tef'));
    expect(result.document.chordDefinitions?.map((d) => d.name)).toEqual([
      'C',
      'C',
      'D7',
      'Em',
      'Em',
      'C',
      'D7',
    ]);
    // The verified Am/C/D7 voicings: fret strings ride the catalog.
    expect(result.document.chordDefinitions?.[0]?.frets?.slice(0, 4)).toEqual([
      2, 1, 0, 2,
    ]); // C = E-C-G-E on the D B G D strings (§18a)
    expect(result.document.chords).toHaveLength(7);
    expect(
      result.document.chords?.every((c) => c.trackId === 'tef-track-0'),
    ).toBe(true);
    expect(result.extras.filter((e) => e.kind === 'v3-chord')).toHaveLength(0);
  });

  it.skipIf(!hasCorpusFixture('leaning_on_the_everlasting_arms.tef'))(
    'leaning decodes 34 events across BOTH tracks (two chord lines)',
    () => {
    const result = parseTef(load('leaning_on_the_everlasting_arms.tef'));
    expect(result.document.chordDefinitions?.map((d) => d.name)).toEqual([
      'G',
      'C',
      'D',
      'Em',
      'Am',
      'A',
      'A7',
    ]);
    const chords = result.document.chords ?? [];
    expect(chords).toHaveLength(34);
    const trackIds = new Set(chords.map((c) => c.trackId));
    expect(trackIds).toEqual(new Set(['tef-track-0', 'tef-track-1']));
    // The A7 voicing: G-C#-A-E (§18a musical verification).
    const a7 = result.document.chordDefinitions?.find((d) => d.name === 'A7');
    expect(a7?.frets?.slice(0, 4)).toEqual([5, 2, 2, 2]);
  });

  it('unclouded_day decodes its full event population', () => {
    const unclouded = parseTef(load('unclouded_day.tef'));
    expect(unclouded.document.chords).toHaveLength(55);
    expect(unclouded.document.chordDefinitions?.map((d) => d.name)).toEqual([
      'G',
      'C',
      'D',
      'A',
    ]);
  });

  it.skipIf(
    !hasCorpusFixture('There Is Power In The Blood Beginner Banjo.tef'),
  )('There Is Power decodes its full event population', () => {
    const power = parseTef(
      load('There Is Power In The Blood Beginner Banjo.tef'),
    );
    expect(power.document.chords).toHaveLength(16);
    expect(power.document.chordDefinitions?.map((d) => d.name)).toEqual([
      'G',
      'C',
      'D',
    ]);
    // Name-only defs: the writer emitted no shape data (all 0xff).
    expect(
      power.document.chordDefinitions?.[0]?.frets?.every((f) => f === null),
    ).toBe(true);
  });

  it.skipIf(!hasCorpusFixture('Glory To His Name - C Position .tef'))(
    'Glory keeps its unnamed def in the catalog but decodes no events',
    () => {
    const result = parseTef(load('Glory To His Name - C Position .tef'));
    expect(result.document.chordDefinitions).toHaveLength(1);
    expect(result.document.chordDefinitions?.[0]?.name).toBe('');
    expect(result.document.chords ?? []).toHaveLength(0);
  });

  it.skipIf(
    !hasCorpusFixture('Are You Washed In The Blood Beginner Banjo.tef'),
  )('Are You Washed migrates 17 v2 events (all beat 1, one track)', () => {
    const result = parseTef(
      load('Are You Washed In The Blood Beginner Banjo.tef'),
    );
    expect(result.document.chordDefinitions?.map((d) => d.name)).toEqual([
      'G',
      'C',
      'D',
    ]);
    const chords = result.document.chords ?? [];
    expect(chords).toHaveLength(17);
    expect(chords.every((c) => c.position === 0)).toBe(true);
    expect(chords.every((c) => c.trackId === 'tef-track-0')).toBe(true);
    expect(result.extras.filter((e) => e.kind === 'v2-chord')).toHaveLength(0);
  });

  it.skipIf(!hasCorpusFixture('The World Is Waiting.tef'))(
    'TWIW decodes its single A9 event; the unnamed population carries',
    () => {
    const result = parseTef(load('The World Is Waiting.tef'));
    expect(result.document.chords).toEqual([
      {
        measureIndex: 82,
        position: 0,
        symbol: 'A9',
        trackId: 'tef-track-1', // the "Timing/Chords" track
      },
    ]);
    expect(result.document.chordDefinitions).toHaveLength(138);
    expect(result.extras.filter((e) => e.kind === 'v2-chord')).toHaveLength(
      271,
    ); // 272 components − the 1 decoded A9
  });

  it.skipIf(
    !hasCorpusFixture('Nobody Knows You.tef') ||
      !hasCorpusFixture('Out Of Nowhere.tef'),
  )('NKY/OON: unnamed-def populations never become events', () => {
    for (const [file, defCount, compCount] of [
      ['Nobody Knows You.tef', 68, 87],
      ['Out Of Nowhere.tef', 89, 140],
    ] as const) {
      const result = parseTef(load(file));
      expect(result.document.chordDefinitions).toHaveLength(defCount);
      expect(result.document.chords ?? []).toHaveLength(0);
      expect(result.extras.filter((e) => e.kind === 'v2-chord')).toHaveLength(
        compCount,
      );
    }
  });

  it.skipIf(!hasCorpusFixture('Ban-AngelineBaker-Bas.tef'))(
    'Ban-AngelineBaker-Bas decodes ZERO chord events — the file carries no chord objects; its chord names are TEXT entries (§18f)',
    () => {
    // OWNER REPORT (2026-12-24, cross-checked in TablEdit): importing
    // Ban-AngelineBaker-Bas brings in no chords while Are You Washed
    // brings in 17 events / 3 defs — "AngelineBaker HAS chords".
    // The byte investigation (§18f) settles it: the file carries NO
    // chord objects at all, and the import is faithful:
    //   - chordsCount @236 = 0x00 (AYWB: 0x03) — no chord-defs section
    //     exists; a whole-file 32-byte record-shape scan finds no
    //     genuine catalog (only false positives in the component/text/
    //     print-metadata regions);
    //   - the 544-component stream @258..3522 accounts exactly as
    //     518 notes + 25 type-0x1d (scale/special/syncopation) +
    //     1 type-0x00 — ZERO components with record[2] & 0x1f == 28
    //     (the chord set; the 4 raw 0x1c bytes in the file are payload
    //     bytes @403/409/2437/2443, never type bytes);
    //   - the chord names live in the TEXT section @3522..3619:
    //     "A", "G", "D", "D/F#" + 7 section labels — unpositioned
    //     [len][flag][text][00] records that ride the v2-text extras
    //     (§4 catalog). tab-dooley is the corpus precedent: also
    //     chordsCount=0 with "G chord"/bare-name text entries, also
    //     zero events.
    // The §18a posture (events come ONLY from chord components
    // referencing NAMED defs) is unchanged by design — a future
    // "fix" minting chord events from AB's text entries must confront
    // these bytes first.
    const result = parseTef(load('Ban-AngelineBaker-Bas.tef'));
    expect(result.document.chords).toBeUndefined();
    expect(result.document.chordDefinitions).toBeUndefined();
    expect(result.extras.filter((e) => e.kind === 'v2-chord')).toHaveLength(0);
    expect(
      result.extras.filter((e) => e.kind === 'v2-chord-definition'),
    ).toHaveLength(0);
    // The chord names are preserved — as TEXT, losslessly (§18f).
    const texts = result.extras
      .filter((e) => e.kind === 'v2-text')
      .map((e) => e.detail?.text);
    expect(texts).toContain('A');
    expect(texts).toContain('G');
    expect(texts).toContain('D');
    expect(texts).toContain('D/F#');
  });

  it('the synthetic v3 fixture exercises the unknown-construct paths', () => {
    const result = parseTef(load('synthetic/synthetic-techniques-v3.tef'));
    expect(result.document.chordDefinitions?.map((d) => d.name)).toEqual([
      'Am',
      '',
    ]);
    expect(result.document.chords).toEqual([
      {
        measureIndex: 1,
        position: 0,
        symbol: 'Am',
        trackId: 'tef-track-0',
      },
    ]);
    // The unnamed-def ref + the non-zero-tail component ride extras.
    const unknowns = result.extras.filter((e) => e.kind === 'v3-chord');
    expect(unknowns).toHaveLength(2);
  });

  // P3.3 purpose-built chord fixtures: the full construct matrix on
  // grid-legal material (the technique fixtures' dense voices overflow
  // the 4/4 grid — parse material only; the chord fixtures RENDER).
  it('synthetic-chords-v3 decodes the multi-position + unknown matrix', () => {
    const result = parseTef(load('synthetic/synthetic-chords-v3.tef'));
    expect(result.document.chordDefinitions?.map((d) => d.name)).toEqual([
      'Am',
      'G',
      '',
    ]);
    // The verified Open G voicings ride the catalog (§18a).
    expect(result.document.chordDefinitions?.[0]?.frets?.slice(0, 4)).toEqual([
      2, 1, 2, 2,
    ]);
    expect(result.document.chords).toEqual([
      { measureIndex: 0, position: 0, symbol: 'Am', trackId: 'tef-track-0' },
      { measureIndex: 0, position: 8, symbol: 'G', trackId: 'tef-track-0' },
      { measureIndex: 1, position: 4, symbol: 'Am', trackId: 'tef-track-0' },
      { measureIndex: 2, position: 0, symbol: 'Am', trackId: 'tef-track-0' },
    ]);
    // Unnamed ref + non-zero tail: unknown constructs, extras only.
    expect(result.extras.filter((e) => e.kind === 'v3-chord')).toHaveLength(2);
  });

  it('synthetic-chords-v2 decodes the snap matrix (exact + rounding)', () => {
    const result = parseTef(load('synthetic/synthetic-chords-v2.tef'));
    expect(result.document.chordDefinitions?.map((d) => d.name)).toEqual([
      'C',
      '',
    ]);
    // pos 0 -> grid 0 (exact); pos 48 -> grid 3 (exact);
    // pos 24 -> grid 2 (ROUNDING: 24 × 16/256 = 1.5 -> 2; §18b).
    expect(result.document.chords).toEqual([
      { measureIndex: 0, position: 0, symbol: 'C', trackId: 'tef-track-0' },
      { measureIndex: 0, position: 3, symbol: 'C', trackId: 'tef-track-0' },
      { measureIndex: 0, position: 2, symbol: 'C', trackId: 'tef-track-0' },
    ]);
    // Unnamed ref + non-zero tail: the carry path.
    expect(result.extras.filter((e) => e.kind === 'v2-chord')).toHaveLength(2);
  });
});

describe('P3.3 chord round-trip (FR-11.4 / RT-1)', () => {
  for (const file of CHORD_FILES.filter((f) => hasCorpusFixture(f))) {
    it(`${file}: chords + defs survive import → export → import`, () => {
      const first = parseTef(load(file));
      const exported = serializeTefV3({
        document: first.document,
        metadata: metadataForExport(first.metadata),
        extras: first.extras,
      });
      const second = parseTef(exported.bytes);
      expect(second.document.chords ?? []).toEqual(first.document.chords ?? []);
      expect(second.document.chordDefinitions ?? []).toEqual(
        first.document.chordDefinitions ?? [],
      );
      // Byte-idempotence: the second export equals the first.
      const reexport = serializeTefV3({
        document: second.document,
        metadata: metadataForExport(second.metadata),
        extras: second.extras,
      });
      expect(Buffer.from(reexport.bytes)).toEqual(Buffer.from(exported.bytes));
    });
  }

  it.skipIf(!hasCorpusFixture('Blackberry Blossom-1.tef'))(
    'the v3 chord-defs section re-exports byte-identically (trailing merge, §18c)',
    () => {
    // Blackberry's defs carry name-field residue (writer buffer
    // residue, §18d) — the regenerated section must merge it back so
    // the section is byte-stable against the source.
    const source = load('Blackberry Blossom-1.tef');
    const first = parseTef(source);
    const exported = serializeTefV3({
      document: first.document,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    const readU32 = (bytes: Uint8Array, offset: number): number =>
      bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24);
    const srcDefsOffset = readU32(source, 88);
    const expDefsOffset = readU32(exported.bytes, 88);
    const structSize = (bytes: Uint8Array, offset: number): number =>
      bytes[offset] | (bytes[offset + 1] << 8);
    const count = (bytes: Uint8Array, offset: number): number =>
      bytes[offset + 2] | (bytes[offset + 3] << 8);
    const srcSpan = source.subarray(
      srcDefsOffset,
      srcDefsOffset +
        4 +
        structSize(source, srcDefsOffset) * count(source, srcDefsOffset),
    );
    const expSpan = exported.bytes.subarray(
      expDefsOffset,
      expDefsOffset +
        4 +
        structSize(exported.bytes, expDefsOffset) *
          count(exported.bytes, expDefsOffset),
    );
    expect(Buffer.from(expSpan)).toEqual(Buffer.from(srcSpan));
  });

  it.skipIf(!hasCorpusFixture('The World Is Waiting.tef'))(
    'v2 pads normalize to the corpus-attested v3 value with a warning',
    () => {
    // TWIW's defs carry variable v2 pads (99 07, 00 06, … — §18d);
    // the migrated section writes the attested `00 01` + reports.
    const first = parseTef(load('The World Is Waiting.tef'));
    const exported = serializeTefV3({
      document: first.document,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    expect(
      exported.warnings.some((warning) =>
        warning.includes('non-canonical pad bytes'),
      ),
    ).toBe(true);
  });
});

describe('P3.3 unknown chord constructs (IR-1)', () => {
  it.skipIf(!hasCorpusFixture('Nobody Knows You.tef'))(
    'v2 unnamed-def + tail components carry hex-exact with warnings',
    () => {
    const first = parseTef(load('Nobody Knows You.tef'));
    const exported = serializeTefV3({
      document: first.document,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    const carriedChords = exported.carriedExtras.filter(
      (entry) => entry.kind === 'v2-chord',
    );
    expect(carriedChords).toHaveLength(87);
    // Every carried component matches its source span hex-exact.
    const sourceSpans = new Set(
      first.extras
        .filter((entry) => entry.kind === 'v2-chord')
        .map((entry) => entry.bytes),
    );
    for (const carried of carriedChords) {
      expect(sourceSpans.has(carried.bytes)).toBe(true);
    }
    expect(
      exported.warnings.some((warning) => warning.includes('v2-chord')),
    ).toBe(true);
  });

  it('the v3 unknown-component spans splice through unchanged', () => {
    // synthetic-v3: the unnamed-ref + non-zero-tail 0x35 components
    // stay as spliced component records (the §16a splice path).
    const first = parseTef(load('synthetic/synthetic-techniques-v3.tef'));
    const exported = serializeTefV3({
      document: first.document,
      metadata: metadataForExport(first.metadata),
      extras: first.extras,
    });
    const second = parseTef(exported.bytes);
    // The spliced records re-decode as the same unknown constructs.
    const unknowns = second.extras.filter((e) => e.kind === 'v3-chord');
    expect(unknowns).toHaveLength(2);
    expect(second.document.chords).toEqual(first.document.chords);
  });
});
