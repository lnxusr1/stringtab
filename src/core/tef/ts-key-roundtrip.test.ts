/**
 * P3.4 song-structure TEF round-trips (FR-3.1.2 mid-song completion).
 *
 * Evidence inventory for the phase gate ("TEF round-trip of ts/key
 * change components both families"):
 *
 *  - Family A (v3): per-measure time signatures + key bytes decode
 *    into song-wide change events (runs collapse); the serializer
 *    expands events back per measure. These tests pin the DETERMINISTIC
 *    mid-song round-trip (the property suite covers it randomly):
 *    4/4→6/8, 4/4→9/8 (Ban-AmazingGrace's signature as a CHANGE —
 *    the corpus carries 9/8 only as a header signature) and key
 *    runs G→D.
 *  - Family B (v2): the type-27 time-signature-change component
 *    decodes via the reference formula (tef-format-notes §15f) — the
 *    corpus carries ZERO type-27 instances ("a mid-song signature
 *    change in the wild is uncharted territory"), so the decode path
 *    is pinned here with a HAND-AUTHORED minimal file (clean room:
 *    every byte from the documented encoding). Family B carries no
 *    key field (prose only — recorded).
 *  - The v2→v3 migration (§16b) carries the events into the v3
 *    measures block; the dropped v2 component rides the REPORTED
 *    drop warning (the model carries the data).
 */

import { describe, expect, it } from 'vitest';
import { parseTef } from './index';
import { serializeTefV3 } from './serializer';
import { layoutTrack } from '../layout/layoutTrack';
import type { TabDocument } from '../model/types';
import { EIGHTH, measure, note, track } from '../layout/layoutTestFixtures';

const METADATA = { title: 'P3.4 structure round-trip' };

function guitarTrack(measureCount: number) {
  return track(
    Array.from({ length: measureCount }, () => measure([note(0, 0)])),
  );
}

describe('v3 mid-song time-signature/key round-trip (deterministic)', () => {
  it('round-trips a 4/4 → 6/8 change with key runs G → D', () => {
    // GIVEN a 4-measure song: 4/4 opening, 6/8 from measure 2;
    // key G from the start, D from measure 2:
    const document: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [
        { measureIndex: 0, numerator: 4, denominator: 4 },
        { measureIndex: 2, numerator: 6, denominator: 8 },
      ],
      keySignatures: [
        { measureIndex: 0, key: 'G' },
        { measureIndex: 2, key: 'D' },
      ],
      tracks: [
        {
          ...guitarTrack(4),
          measures: [
            measure([note(0, 0), note(1, 0), note(2, 0), note(3, 0)]),
            measure([note(0, 0), note(1, 0), note(2, 0), note(3, 0)]),
            // 6/8: slot = eighth → 6 slots; three quarters = 6.
            measure([note(0, 0), note(1, 0), note(2, 0)]),
            measure([note(0, 0), note(1, 0), note(2, 0)]),
          ],
        },
      ],
    };

    // WHEN serialized and re-imported,
    const result = serializeTefV3({ document, metadata: METADATA });
    const reimported = parseTef(result.bytes);

    // THEN the change events survive exactly (runs collapse back to
    // the same anchors; the serializer expands them per measure).
    expect(result.warnings).toEqual([]);
    expect(reimported.document.timeSignatures).toEqual(document.timeSignatures);
    expect(reimported.document.keySignatures).toEqual(document.keySignatures);
    // The notes survive too (the measures block expansion is
    // signature-aware — placement must not drift across the change).
    expect(reimported.document.tracks[0].measures).toHaveLength(4);
  });

  it('round-trips 9/8 as a mid-song change (the AmazingGrace signature)', () => {
    // Ban-AmazingGrace carries 9/8 as its HEADER signature; here the
    // same signature arrives as a CHANGE at measure 1 — the compound
    // grid (slot = eighth, 9 slots) must survive the round-trip.
    const document: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 90 }],
      timeSignatures: [
        { measureIndex: 0, numerator: 4, denominator: 4 },
        { measureIndex: 1, numerator: 9, denominator: 8 },
      ],
      tracks: [
        {
          ...guitarTrack(3),
          measures: [
            measure([note(0, 0), note(1, 0), note(2, 0), note(3, 0)]),
            // 9/8: three dotted quarters = 9 slots (dotted quarter =
            // 3 eighths in the compound grid).
            measure([
              note(0, 0, { base: 'quarter', dots: 1, triplet: false }),
              note(1, 0, { base: 'quarter', dots: 1, triplet: false }),
              note(2, 0, { base: 'quarter', dots: 1, triplet: false }),
            ]),
            measure([note(0, 0, EIGHTH)]),
          ],
        },
      ],
    };

    const result = serializeTefV3({ document, metadata: METADATA });
    const reimported = parseTef(result.bytes);

    expect(reimported.document.timeSignatures).toEqual(document.timeSignatures);
  });

  it('a "C" key event warns and does not survive (the codec pin)', () => {
    // The serializer's recorded behavior: TEF 0 = no signature, so a
    // "C" event exports as no-key WITH a warning (never silent).
    const document: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      keySignatures: [{ measureIndex: 0, key: 'C' }],
      tracks: [guitarTrack(2)],
    };
    const result = serializeTefV3({ document, metadata: METADATA });
    expect(result.warnings.some((warning) => warning.includes('key'))).toBe(
      true,
    );
    const reimported = parseTef(result.bytes);
    expect(reimported.document.keySignatures).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Family B (v2): the type-27 time-signature-change decode (hand-authored)
// ---------------------------------------------------------------------------

/**
 * A minimal hand-authored v2 file: 2 measures, 4/4 header, one guitar
 * track (standard E), two quarter notes at m0, and a type-27
 * time-signature-change component at m1 yielding 6/8.
 *
 * Byte layout (tef-format-notes §3/§12/§15; clean room — the same
 * construction build-synthetic.mjs uses):
 *  - info block (0..199): NUL-terminated title/author/comments;
 *  - header (200..255): measureCount LE16 @200, numerator @202,
 *    denominator @204, bpm LE16 @220, texts @228, percussions @234,
 *    rhythms @235, chords @236, hasNotes @238, songStrings @240,
 *    trackCount @241;
 *  - components @256: LE16 count + 6-byte records
 *    (posLow, unit = string + S*measure, type, durDyn, effect1,
 *    effect2);
 *  - track blocks (50 bytes) LAST: stringCount @0, type @6, midi @8,
 *    capo @12, pan @17, tuning @20 (96 − pitch, tab order), name @32.
 */
function buildV2TsChangeFile(): Uint8Array {
  const info = new Array(200).fill(0);
  const put = (offset: number, text: string): void => {
    const bytes = [...Buffer.from(text, 'utf-8'), 0];
    bytes.forEach((b, i) => {
      info[offset + i] = b;
    });
  };
  put(0, 'synthetic-tschange-v2');
  put(24, 'P3.4 hand-authored');
  put(60, 'type-27 decode material');

  const header = new Array(56).fill(0);
  header[0] = 2; // measureCount LE16 @200
  header[1] = 0;
  header[2] = 4; // numerator @202 (4/4 header)
  header[4] = 4; // denominator @204
  header[20] = 120; // bpm LE16 @220
  header[21] = 0;
  header[28] = 0; // texts: none
  header[34] = 0; // percussions: none
  header[35] = 0; // rhythms: none
  header[36] = 0; // chords: none
  header[38] = 0; // hasNotes: no blob
  header[40] = 6; // songStrings @240 (one 6-string guitar)
  header[41] = 0; // trackCount byte @241 (0 -> 1 track)

  // Guitar standard E tuning bytes (96 − pitch, tab order e B G D A E).
  const tuning = [0x20, 0x25, 0x29, 0x2e, 0x33, 0x38];

  // Components: two quarters at m0, then the type-27 change at m1.
  // Note record: type = fret + 1 (bit 5 clear), durDyn = dyn<<5 | class
  // (class 6 = quarter). Location: posLow, unit = string + 6*measure.
  const note0 = [0, 0, 1, 6, 0, 0]; // m0 pos 0, string 0, fret 0
  const note64 = [64, 1, 3, 6, 0, 0]; // m0 pos 64, string 1, fret 2
  // Type-27 (0x9b: lower5 = 27, bits 5-7 = 4 → denominator 2^4/2 = 8;
  // data[3] = 16 → numerator (256/4 − 16) × 8 / 64 = 6 → 6/8). The
  // change is the LAST component — its tsMove (4×16 = 64) would shift
  // same-measure successors, and there are none.
  const tsChange = [0, 6, 0x9b, 16, 0, 0]; // m1, string 0, pos 0

  const trackBlock = new Array(50).fill(0);
  trackBlock[0] = 6; // stringCount
  trackBlock[6] = 0; // type: fretted
  trackBlock[8] = 25; // GM electric guitar (diagnostic only)
  trackBlock[12] = 0; // capo
  trackBlock[17] = 7; // pan
  tuning.forEach((b, i) => {
    trackBlock[20 + i] = b;
  });
  const name = Buffer.from('Synthetic Guitar', 'utf-8');
  name.forEach((b, i) => {
    trackBlock[32 + i] = b;
  });

  const componentCount = [3 & 0xff, (3 >> 8) & 0xff];
  return new Uint8Array([
    ...info,
    ...header,
    ...componentCount,
    ...note0,
    ...note64,
    ...tsChange,
    ...trackBlock,
  ]);
}

describe('v2 type-27 time-signature-change decode (hand-authored)', () => {
  it('decodes the header signature + the change component into events', () => {
    // GIVEN the hand-authored file (4/4 header, type-27 at m1 → 6/8):
    const bytes = buildV2TsChangeFile();

    // WHEN parsed,
    const result = parseTef(bytes);

    // THEN the events carry both signatures (initial + change), the
    // component rides the extras bag (§16b carry), and the track
    // resolves to the guitar preset (96 − byte − capo = standard E).
    expect(result.document.timeSignatures).toEqual([
      { measureIndex: 0, numerator: 4, denominator: 4 },
      { measureIndex: 1, numerator: 6, denominator: 8 },
    ]);
    expect(
      result.extras.filter((e) => e.kind === 'v2-time-signature-change'),
    ).toHaveLength(1);
    expect(result.document.tracks).toHaveLength(1);
    expect(result.document.tracks[0].instrument.instrumentId).toBe('guitar');
    expect(result.document.tracks[0].measures).toHaveLength(2);
    // The two m0 notes survive (the tsMove shift only affects
    // same-measure successors of the change — there are none).
    const notes = result.document.tracks[0].measures[0].voices[0].notes;
    expect(notes.map((n) => n.fret)).toEqual([0, 2]);
  });

  it('migrates into v3 with the change events preserved (and the drop reported)', () => {
    const parsed = parseTef(buildV2TsChangeFile());

    // Export WITHOUT the extras bag: the model's timeSignatures carry
    // the data into the v3 measures block (§16b — the v2 component is
    // redundant, not lost).
    const migrated = serializeTefV3({
      document: parsed.document,
      metadata: { title: parsed.metadata.title },
    });
    const reimported = parseTef(migrated.bytes);
    expect(reimported.document.timeSignatures).toEqual([
      { measureIndex: 0, numerator: 4, denominator: 4 },
      { measureIndex: 1, numerator: 6, denominator: 8 },
    ]);

    // WITH the extras bag: the v2-time-signature-change drop is
    // REPORTED (the §16b "drops are now reported" pin) — never
    // silent, and the events still survive via the model.
    const withExtras = serializeTefV3({
      document: parsed.document,
      metadata: { title: parsed.metadata.title },
      extras: parsed.extras,
    });
    expect(
      withExtras.warnings.some((warning) =>
        warning.includes('time-signature-change'),
      ),
    ).toBe(true);
    expect(parseTef(withExtras.bytes).document.timeSignatures).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// Family B (v2): the tsMove-shift edge (review round for the onset import)
// ---------------------------------------------------------------------------

/**
 * The tsMove-shift edge: a hand-authored 4/4 v2 file whose m1 carries a
 * type-27 change with data[3] = 64. The reference numerator formula
 * ((256/4 − 64) × 8 / 64) yields 0, so NO signature event lands (the
 * decoder's documented skip) — but tsMove = 4 × 64 = 256 is STILL set
 * (reference behavior) and shifts same-measure successors. The m1
 * successor at position 240 therefore decodes to native position −16:
 * a NEGATIVE multiple of the slot unit (16 in 4/4). JS negative modulo
 * would call that "slot-aligned" ((-16 × 16) % 256 === -0) and mint
 * onset −1, which layoutTrack refuses ("out-of-range onset") — the
 * builder must reject negative positions instead: the measure lands
 * in LEGACY placement.
 *
 * Same byte layout as {@link buildV2TsChangeFile} above.
 */
function buildV2TsMoveShiftFile(): Uint8Array {
  const info = new Array(200).fill(0);
  const put = (offset: number, text: string): void => {
    const bytes = [...Buffer.from(text, 'utf-8'), 0];
    bytes.forEach((b, i) => {
      info[offset + i] = b;
    });
  };
  put(0, 'synthetic-tsmove-shift-v2');
  put(24, 'tsMove-shift edge material');

  const header = new Array(56).fill(0);
  header[0] = 2; // measureCount LE16 @200
  header[1] = 0;
  header[2] = 4; // numerator @202 (4/4 header)
  header[4] = 4; // denominator @204
  header[20] = 120; // bpm LE16 @220
  header[21] = 0;
  header[40] = 6; // songStrings @240 (one 6-string guitar)
  header[41] = 0; // trackCount byte @241 (0 -> 1 track)

  // Guitar standard E tuning bytes (96 − pitch, tab order e B G D A E).
  const tuning = [0x20, 0x25, 0x29, 0x2e, 0x33, 0x38];

  // Components: two quarters at m0, the type-27 change at m1, and the
  // tsMove-shifted successor ALSO at m1 (after the change — the
  // reference keeps tsMove alive within the measure).
  const note0 = [0, 0, 1, 6, 0, 0]; // m0 pos 0, string 0, fret 0
  const note64 = [64, 1, 3, 6, 0, 0]; // m0 pos 64, string 1, fret 2
  // Type-27 (0x9b: lower5 = 27, bits 5-7 = 4 → denominator 8; data[3]
  // = 64 → numerator (256/4 − 64) × 8 / 64 = 0 → NO event (the
  // documented skip), tsMove = 4 × 64 = 256.
  const tsChange = [0, 6, 0x9b, 64, 0, 0]; // m1, string 0, pos 0
  // The successor at m1 position 240 (location 1536 + 240 = 1776 =
  // 240 + 256 × 6): nativePosition = 240 − 256 = −16.
  const shifted = [240, 6, 1, 6, 0, 0]; // m1 pos 240, string 0, fret 0

  const trackBlock = new Array(50).fill(0);
  trackBlock[0] = 6; // stringCount
  trackBlock[6] = 0; // type: fretted
  trackBlock[8] = 25; // GM electric guitar (diagnostic only)
  trackBlock[12] = 0; // capo
  trackBlock[17] = 7; // pan
  tuning.forEach((b, i) => {
    trackBlock[20 + i] = b;
  });
  const name = Buffer.from('Synthetic Guitar', 'utf-8');
  name.forEach((b, i) => {
    trackBlock[32 + i] = b;
  });

  const componentCount = [4 & 0xff, (4 >> 8) & 0xff];
  return new Uint8Array([
    ...info,
    ...header,
    ...componentCount,
    ...note0,
    ...note64,
    ...tsChange,
    ...shifted,
    ...trackBlock,
  ]);
}

describe('v2 tsMove-shifted successor (hand-authored edge)', () => {
  it('lands the shifted measure in legacy placement — never a negative onset', () => {
    // GIVEN the hand-authored file (4/4 header; type-27 at m1 sets
    // tsMove = 256 without a signature event; the m1 successor at
    // position 240 shifts to native position −16 — a negative
    // multiple of the 4/4 slot unit):
    const bytes = buildV2TsMoveShiftFile();

    // WHEN parsed,
    const result = parseTef(bytes);
    const measures = result.document.tracks[0].measures;

    // THEN the extras entry carries the mechanism (numerator 0 → no
    // event; tsMove 256):
    const change = result.extras.find(
      (extra) => extra.kind === 'v2-time-signature-change',
    );
    expect(change?.detail).toMatchObject({ numerator: 0, tsMove: 256 });

    // THEN the untouched m0 still mints its onsets (native 0/64 →
    // slots 0/4 — the legacy fallback is not blanket):
    expect(measures[0].voices[0].notes.map((n) => n.onset)).toEqual([0, 4]);

    // THEN the tsMove-shifted m1 lands in LEGACY placement (no
    // onsets): the negative position fails the slot-aligned check
    // instead of riding JS negative modulo into onset −1.
    expect(measures[1].voices[0].notes.map((n) => n.onset)).toEqual([
      undefined,
    ]);

    // THEN no negative onset exists anywhere, and layoutTrack accepts
    // the document (the pre-fix failure mode: "out-of-range onset").
    const everyOnset = measures.flatMap((m) =>
      m.voices[0].notes.map((n) => n.onset),
    );
    expect(
      everyOnset.filter((onset) => onset !== undefined && onset < 0),
    ).toEqual([]);
    expect(() =>
      layoutTrack(result.document.tracks[0], result.document.timeSignatures),
    ).not.toThrow();
  });
});
