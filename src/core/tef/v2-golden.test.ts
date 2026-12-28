/**
 * Family B (TEF v2) golden decode tests (P2.6).
 *
 * Ground truth: the corpus Family B files decoded by the reference v2
 * reader (notes §12: all 12 parse; track counts match the ANALYSIS.md
 * inventory) + the v2 caveat decisions recorded in tef-format-notes.md
 * §15/§23/§23-amendment (type-bit-5 -> UNATTRIBUTED flag, frets as
 * written — §15c AMENDED 2026-12-24 on the owner's TablEdit reading of
 * Ban-AngelineBaker-Bas; data[5] -> UNATTRIBUTED note bytes, the §23
 * retirement STANDS on the owner's answer; data[4] -> the GESTURE byte,
 * §23 AMENDMENT 2026-12-26 on the owner's cross-check answer; percussion
 * tracks -> IR-2 extras).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTef } from './index';
import { layoutTrack } from '../layout/layoutTrack';
import type { Note } from '../model/types';
import { gateLocalOnlySuite } from './testCorpus';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, file)));
}

function flattenNotes(track: {
  measures: readonly { voices: readonly { notes: readonly Note[] }[] }[];
}): Note[] {
  return track.measures.flatMap((measure) => measure.voices[0].notes);
}

describe('Man-NoPowerInTheWater golden decode', () => {
  // Local-only tier (testCorpus.ts): describe.skipIf still runs the body
  // during collection, so guard before any fixture load.
  if (gateLocalOnlySuite('Man-NoPowerInTheWater.tef')) return;
  const result = parseTef(load('Man-NoPowerInTheWater.tef'));

  it('decodes header + tracks', () => {
    expect(result.metadata.title).toBe("There's No Power In The Water");
    expect(result.metadata.initialBpm).toBe(200);
    expect(result.document.tracks).toHaveLength(2);
    expect(result.document.tracks[0].measures).toHaveLength(10);
    expect(flattenNotes(result.document.tracks[0])).toHaveLength(73);
    expect(flattenNotes(result.document.tracks[1])).toHaveLength(72);
  });

  it('resolves the capo-3 guitar track to standard E (96 - byte - capo)', () => {
    const guitar = result.document.tracks[1];
    expect(guitar.name).toBe('Guitar Rhythm');
    expect(guitar.instrument.instrumentId).toBe('guitar');
    expect(guitar.instrument.capo).toBe(3);
    // Tuning bytes are capo-inflated; true open pitches = standard E.
    expect(guitar.instrument.tuning.strings).toEqual([40, 45, 50, 55, 59, 64]);
  });

  it('resolves the 4-string GDAE mandolin track to the banjo preset + warns', () => {
    // GDAE 4-string matches the banjo gdae-4-string preset exactly —
    // pitch-strings key the registry (FR-8.1.2); the name only warns.
    const mandolin = result.document.tracks[0];
    expect(mandolin.name).toBe('Mandolin Solo');
    expect(mandolin.instrument.instrumentId).toBe('banjo');
    expect(mandolin.instrument.tuning.strings).toEqual([55, 62, 69, 76]);
    expect(
      result.warnings.some((w) =>
        w.includes('name suggests "mandolin" but the tuning matched "banjo"'),
      ),
    ).toBe(true);
  });

  it('warns about the type-bit-5 flag population and carries the raw bytes (§15c amendment + §23 amendment)', () => {
    expect(
      result.warnings.some((w) =>
        w.includes('60 notes carry the v2 type-bit-5 flag'),
      ),
    ).toBe(true);
    // The flagged notes ride the extras bag with their raw bytes. The
    // old 61st entry (a data[4]-only note the bit-5 flag did not cover)
    // is now an ATTRIBUTED gesture under the §23 amendment: it was the
    // fret-3 brush at m9 (data[4]=0x05, data[5]=0, no bit5) — the
    // gesture rides the model, nothing unattributed is left to carry,
    // so the entry is gone: 60 entries, every one type-bit-5.
    const flagEntries = result.extras.filter((e) => e.kind === 'v2-note-flags');
    expect(flagEntries).toHaveLength(60);
    expect(
      flagEntries.filter((entry) => entry.detail?.typeBit5 === true),
    ).toHaveLength(60);
    for (const entry of flagEntries) {
      expect(
        String(entry.detail?.unattributedNoteBytes ?? '').length,
      ).toBeGreaterThan(0);
    }
    // The §23 amendment: the brush gesture IS attributed on the model
    // (the owner's answer confirms brush exists as a gesture). The
    // fret-3 brush at m9 sits on track 1 (Guitar Rhythm — global
    // string 9), the data[4]-only note the old 61-entry count carried.
    const brushNotes = result.document.tracks
      .flatMap((track) => flattenNotes(track))
      .filter((note) => note.effect?.type === 'brush');
    expect(brushNotes).toHaveLength(1);
    expect(brushNotes[0].fret).toBe(3);
  });
});

describe('tab-dooley golden decode (4 instruments)', () => {
  // Local-only tier (testCorpus.ts): guard before any fixture load.
  if (gateLocalOnlySuite('tab-dooley-17278-3949181452012.tef')) return;
  const result = parseTef(load('tab-dooley-17278-3949181452012.tef'));

  it('decodes 4 tracks incl. the empty-name fallback', () => {
    const tracks = result.document.tracks;
    expect(tracks).toHaveLength(4);
    // Track 0 has an empty name in the file -> deterministic fallback.
    expect(tracks[0].name).toBe('Track 1');
    expect(tracks[0].instrument.instrumentId).toBe('banjo');
    expect(tracks[1].name).toBe('bass');
    expect(tracks[2].name).toBe('guitar');
    expect(tracks[3].name).toBe('mandolin');
    expect(result.warnings.some((w) => w.includes('empty name'))).toBe(true);
  });

  it('decodes 967 notes across the four instruments', () => {
    const perTrack = result.document.tracks.map((t) => flattenNotes(t).length);
    expect(perTrack).toEqual([299, 68, 328, 272]);
    expect(result.document.tracks[0].measures).toHaveLength(38);
    expect(result.metadata.initialBpm).toBe(260);
  });
});

describe('Arkansas Traveler golden decode (repeats/endings + unknown types)', () => {
  // Local-only tier (testCorpus.ts): guard before any fixture load.
  if (gateLocalOnlySuite('Arkansas Traveler.tef')) return;
  const result = parseTef(load('Arkansas Traveler.tef'));

  it('decodes 3 tracks (banjo/guitar/bass)', () => {
    expect(result.document.tracks.map((t) => t.name)).toEqual([
      'Banjo open G',
      'Guitar',
      'Bass',
    ]);
    expect(result.document.tracks.map((t) => flattenNotes(t).length)).toEqual([
      180, 174, 47,
    ]);
  });

  it('preserves repeats, endings and the unknown-type populations', () => {
    const kinds = result.extras.map((e) => e.kind);
    expect(kinds.filter((k) => k === 'v2-repeat')).toHaveLength(3);
    expect(kinds.filter((k) => k === 'v2-repeat-ending')).toHaveLength(4);
    // Two unknown-component populations (§22 review round): the
    // type-0x00 component (outside every known v2 set — IR-1) AND
    // the lower5-29 NON-0x1d variant 0x9d (the exact-byte text gate
    // no longer captures it — §22a.4 census).
    const unknown = result.extras.filter(
      (e) => e.kind === 'v2-unknown-component',
    );
    expect(unknown).toHaveLength(2);
    expect(unknown.map((e) => e.detail?.type).sort()).toEqual(['0x0', '0x9d']);
  });
});

describe('Nobody Knows You golden decode (percussion + chords + notes blob)', () => {
  // Local-only tier (testCorpus.ts): guard before any fixture load.
  if (gateLocalOnlySuite('Nobody Knows You.tef')) return;
  const result = parseTef(load('Nobody Knows You.tef'));

  it('keeps percussion tracks OUT of the model (IR-2) but preserves them', () => {
    // 4 oracle tracks: Acoustic Guitar, Chords/Timing, Acoustic Bass,
    // Percussion (type 98). The percussion track is not a fretted
    // instrument -> extras only.
    expect(result.document.tracks).toHaveLength(3);
    expect(result.document.tracks.map((t) => t.name)).toEqual([
      'Acoustic Guitar',
      'Chords/Timing',
      'Acoustic Bass',
    ]);
    const percTrack = result.extras.filter(
      (e) => e.kind === 'v2-percussion-track',
    );
    expect(percTrack).toHaveLength(1);
    const percNotes = result.extras.filter(
      (e) => e.kind === 'v2-percussion-note',
    );
    // The oracle counts 3010 notes total; 1157 of them are the
    // percussion track's — preserved losslessly as extras.
    expect(percNotes).toHaveLength(1157);
    expect(
      flattenNotes(result.document.tracks[0]).length +
        flattenNotes(result.document.tracks[1]).length +
        flattenNotes(result.document.tracks[2]).length +
        percNotes.length,
    ).toBe(3010);
  });

  it('preserves chord components, chord definitions and the notes blob', () => {
    const kinds = result.extras.map((e) => e.kind);
    expect(kinds.filter((k) => k === 'v2-chord')).toHaveLength(87);
    expect(kinds.filter((k) => k === 'v2-chord-definition')).toHaveLength(68);
    expect(kinds.filter((k) => k === 'v2-notes-blob')).toHaveLength(1);
    // The multi-KB arranger notes field decodes into metadata.
    expect(result.metadata.notes.length).toBeGreaterThan(100);
  });

  it('the data[4]/data[5] population rides the extras bag unattributed (§23 retirement — every NKY data[4] value is outside the confirmed gesture set)', () => {
    // 1840 notes carry data[4] bytes (the §15b "high-bit" population —
    // every data[4] value in this file is ≥ 16, i.e. OUTSIDE the
    // §23-amendment gesture set {1,2,3,5}) and ALL of NKY's 165
    // data[5]≠0 notes overlap that population: 1840 v2-note-flags
    // entries, none attributed. The §12 effect-slot reading (effect1 =
    // data[4], effect2/3 = data[5] nibbles) was a v3 projection —
    // retracted by the owner's TablEdit reading (tef-format-notes §23);
    // the owner's cross-check answer restored ONLY the four gesture
    // values — NKY carries none of them, so the whole population stays
    // unattributed and the raw bytes ride hex-exact.
    const flagEntries = result.extras.filter((e) => e.kind === 'v2-note-flags');
    expect(flagEntries).toHaveLength(1840);
    for (const entry of flagEntries) {
      expect(String(entry.detail?.unattributedNoteBytes ?? '')).toContain(
        'data4=',
      );
    }
  });
});

describe('The World Is Waiting golden decode (largest file)', () => {
  // Local-only tier (testCorpus.ts): guard before any fixture load.
  if (gateLocalOnlySuite('The World Is Waiting.tef')) return;
  const result = parseTef(load('The World Is Waiting.tef'));

  it('decodes 6 model tracks + the percussion track, 206 measures', () => {
    expect(result.document.tracks).toHaveLength(6);
    expect(result.document.tracks.map((t) => t.name)).toEqual([
      'Electric Guitar',
      'Timing/Chords',
      '5-String Banjo',
      'Banjo Chords',
      'Acoustic Guitar',
      'Bass',
    ]);
    expect(result.document.tracks[0].measures).toHaveLength(206);
    const modelNotes = result.document.tracks.reduce(
      (sum, t) => sum + flattenNotes(t).length,
      0,
    );
    const percNotes = result.extras.filter(
      (e) => e.kind === 'v2-percussion-note',
    ).length;
    // Oracle total: 4282 notes (model + percussion).
    expect(modelNotes + percNotes).toBe(4282);
    expect(percNotes).toBe(1467);
  });

  it('decodes the 5-String Banjo track to Open G', () => {
    const banjo = result.document.tracks[2];
    expect(banjo.instrument.instrumentId).toBe('banjo');
    expect(banjo.instrument.tuning.strings).toEqual([50, 55, 59, 62, 67]);
    expect(banjo.instrument.droneString).toBe(4);
  });
});

describe('Ban-AmazingGrace golden decode (9/8 time signature)', () => {
  // Local-only tier (testCorpus.ts): guard before any fixture load.
  if (gateLocalOnlySuite('Ban-AmazingGrace.tef')) return;
  const result = parseTef(load('Ban-AmazingGrace.tef'));

  it('decodes the 9/8 header signature', () => {
    expect(result.document.timeSignatures).toEqual([
      { measureIndex: 0, numerator: 9, denominator: 8 },
    ]);
    expect(result.document.tracks[0].measures).toHaveLength(17);
  });

  it('measure 4 (0-based 3) fails loud today — legacy placement cannot represent the polyphonic run (KNOWN LIMITATION, fix pending)', () => {
    // Owner-verified ground truth (TablEdit + byte dump, 2026-12-27):
    // beat 1 is a 3-note strum stack on strings 0/1/2 (MIXED durations
    // — dotted quarter / dotted quarter / sixteenth) with the brush on
    // string 1, plus a 0x1d special-symbol marker (string 4) that is
    // NOT a note. String 2 then runs a hammer-on sixteenth + ghost
    // quarter UNDER the stack's sustain.
    //
    // KNOWN LIMITATION (owner-reported 2026-12-27, OPEN): this
    // measure's wire positions land on HALF-slot offsets in 9/8 (a
    // sixteenth = 0.5 of an eighth slot), so it takes LEGACY
    // cumulative placement (the slotAlignedOf gate) — and the legacy
    // walk cannot represent the polyphonic run under the stack: the
    // run is placed sequentially, the measure overflows its 9/8 grid,
    // and layoutTrack fails loud. The fix needs fractional-onset
    // placement PLUS export-position consistency (RT-2 byte
    // stability: the legacy cumulative walk and onset-derived
    // positions diverge); tracked as the follow-up work item. This
    // pin records today's loud failure so the fix flips it deliberately.
    const track = result.document.tracks[0];
    const notes = track.measures[3].voices[0].notes;
    // Components decode: the 3-note strum (model strings 3/2/1 — the
    // file-string→model-string remap, cf. the m37 pin), the brush byte
    // on the middle note, the 0x1d marker excluded from notes.
    expect(notes.slice(0, 3).map((n) => n.string)).toEqual([3, 2, 1]);
    expect(notes[1].effect?.type).toBe('brush');
    // The loud fail itself (the owner-reported error):
    expect(() => layoutTrack(track, result.document.timeSignatures)).toThrow(
      /measure 3 overflows/,
    );
  });
});

describe('Ban-AngelineBaker-Bas golden decode (custom tunings + capo)', () => {
  // Local-only tier (testCorpus.ts): guard before any fixture load.
  if (gateLocalOnlySuite('Ban-AngelineBaker-Bas.tef')) return;
  const result = parseTef(load('Ban-AngelineBaker-Bas.tef'));

  it('resolves the Drop C banjo structurally with a warning', () => {
    const banjo = result.document.tracks[0];
    expect(banjo.name).toBe('Banjo Solo');
    expect(banjo.instrument.capo).toBe(2);
    expect(banjo.instrument.instrumentId).toBe('banjo');
    // "Drop C Tuning" per the file prose — custom, no preset match.
    expect(banjo.instrument.tuning.strings).toEqual([48, 55, 59, 62, 67]);
    expect(banjo.instrument.droneString).toBe(4);
    expect(
      result.warnings.some(
        (w) =>
          w.includes('Drop C'.toLowerCase()) || w.includes('5-string banjo'),
      ),
    ).toBe(true);
  });

  it('resolves the Drop D guitar track to its preset', () => {
    const guitar = result.document.tracks[1];
    expect(guitar.instrument.instrumentId).toBe('guitar');
    expect(guitar.instrument.tuning.strings).toEqual([38, 45, 50, 55, 59, 64]);
    expect(guitar.instrument.capo).toBeUndefined();
  });

  it('decodes measure 1 note-for-note per the owner TablEdit reading — the hammer-on restored (§23 amendment)', () => {
    // OWNER GROUND TRUTH (TablEdit, authoritative) — measure 1 reads:
    // 2nd-string hammer-on 0→1, then open 5th string, then a 2 on the
    // 1st string, then a QUARTER at fret 1 on the 2nd string, and the
    // measure ends with an open 5th string and a 2 on the 1st string.
    //
    // STRING MAPPING (owner's TablEdit numbering -> our model indices).
    // TablEdit numbers strings 1..5 with 5 = drone, 1 = top tab line.
    // The file convention counts 0 = 1st string (top line) down, drone
    // last (notes §8/§10); the model reverses the long strings and
    // keeps the drone fixed (string-index.ts), so:
    //   owner "2nd string" -> file index 1 -> MODEL index 2 (B3)
    //   owner "1st string" -> file index 0 -> MODEL index 3 (D4)
    //   owner "5th string" (drone) -> file index 4 -> MODEL index 4
    //
    // The byte truth (components at offsets 258-305, see the §15c
    // amendment): c2 `00 01 21 49 01 01` (pos 0, 2nd string, lower5=1
    // -> fret 0, DATA[4]=0x01), c3 `20 01 02 49 00 00` (pos 32, fret
    // 1), c6 `40 04 21 49 00 01` (pos 64, drone, fret 0), c0 `60 00
    // 23 49 00 03` (pos 96, 1st string, fret 2), c4 `80 01 22 46 00
    // 01` (pos 128, 2nd string, fret 1, duration code 6 = QUARTER),
    // c7/c1 close the measure (pos 192/224, eighths). The old decode
    // added data[5] to the fret on the bit5 notes (c2/c0/c4/c6/c7/c1)
    // — refuted by this reading; frets are lower5-1.
    //
    // EFFECTS (§23 AMENDMENT, owner answer 2026-12-26): the owner's
    // original measure-1 reading NAMED the hammer-on ("2nd-string
    // hammer-on 0→1") — c2's data[4]=0x01 is exactly that gesture
    // (target: the following same-string note c3 at fret 1, a +1
    // interval). The §23 retirement retracted it along with the
    // data[5] derivations; the owner's cross-check answer ("in that
    // song in Tabledit I see hammer-ons and pull-offs but I don't see
    // any ghost notes, let rings, or slaps…") restored the data[4]
    // GESTURE reading: c2 carries the hammer-on, the data[5] bytes
    // (c2/c0/c4/c6/c7/c1 all carry data[5]≠0 + bit5) stay
    // unattributed, and no let-ring/slap/rasgueado glyph exists on
    // this file (tef-format-notes §23 + §23 amendment).
    const notes = result.document.tracks[0].measures[0].voices[0].notes;
    expect(
      notes.map((note) => ({
        string: note.string,
        fret: note.fret,
        base: note.duration.base,
        dynamics: note.dynamics,
        effect: note.effect?.type,
        onset: note.onset,
      })),
    ).toEqual([
      {
        string: 2,
        fret: 0,
        base: 'eighth',
        dynamics: 2,
        effect: 'hammer-on',
        onset: 0,
      },
      {
        string: 2,
        fret: 1,
        base: 'eighth',
        dynamics: 2,
        effect: undefined,
        onset: 2,
      },
      {
        string: 4,
        fret: 0,
        base: 'eighth',
        dynamics: 2,
        effect: undefined,
        onset: 4,
      },
      {
        string: 3,
        fret: 2,
        base: 'eighth',
        dynamics: 2,
        effect: undefined,
        onset: 6,
      },
      {
        string: 2,
        fret: 1,
        base: 'quarter',
        dynamics: 2,
        effect: undefined,
        onset: 8,
      },
      {
        string: 4,
        fret: 0,
        base: 'eighth',
        dynamics: 2,
        effect: undefined,
        onset: 12,
      },
      {
        string: 3,
        fret: 2,
        base: 'eighth',
        dynamics: 2,
        effect: undefined,
        onset: 14,
      },
    ]);
  });

  it('the spot-check measure (m37, the last measure of the "Banjo Solo" track) decodes the owner\'s slide + brush + top-string hammer-on byte-for-byte (§23 amendment)', () => {
    // OWNER QUOTE (the cross-check answer, verbatim): "On the last
    // measure of the Banjo Solo there is a slide from 4 to 2 and then
    // a brush across the strings with the top string also hammering-on
    // with that brush stroke."
    //
    // THE MEASURE: track 0 IS the "Banjo Solo" track (its name, the
    // track block); m37 (0-based) is its LAST measure — and the file's
    // last (38 measures; the "Ending" text section heads m34 per the
    // §22c mapping). The bytes carry the owner's three gestures:
    //
    //   #529 pos32  t0s3 fret4 d4=0x03  -> SLIDE carrier: file string 3
    //            (model string 0), fret 4 — data[4]=0x03 = slide
    //   #530 pos64  t0s3 fret2 d4=0x00  -> slide TARGET: the following
    //            same-string note at fret 2 — "a slide from 4 to 2" ✓
    //   #531 pos128 t0s3 fret0 d4=0x05  -> BRUSH: data[4]=0x05 on the
    //            stack member (the slot-8 stack #526/#528/#531 — the
    //            strum reads as the chord stack, P5.9 disposition) ✓
    //   #524 pos128 t0s0 fret0 d4=0x01  -> HAMMER-ON on the TOP string
    //            (file string 0 = 1st string = the top tab line; model
    //            string 3 = D4), at the SAME onset as the brush stroke
    //            — "the top string also hammering-on with that brush
    //            stroke" ✓
    //   #525 pos160 t0s0 fret2 d4=0x00  -> the hammer-on TARGET: the
    //            following same-string note at fret 2 (a +2 interval —
    //            the reviewer's "fret+1 target" test is refuted BY THE
    //            OWNER'S OWN INSTANCE)
    //
    // THE ONE-EFFECT-PER-NOTE EDGE: the owner's gesture PAIR (brush +
    // top-string hammer-on) decomposes across TWO notes at the shared
    // onset — the brush byte rides the stack member (#531), the hammer-
    // on byte rides the top-string note (#524). No note carries both
    // (data[4] is one byte — one gesture per note, structurally), so
    // the model's existing Note.effect field is sufficient; no gesture-
    // pair field was needed (recorded, §23 amendment).
    const notes = result.document.tracks[0].measures[37].voices[0].notes;
    expect(
      notes.map((note) => ({
        string: note.string,
        fret: note.fret,
        base: note.duration.base,
        dots: note.duration.dots,
        onset: note.onset,
        chordMember: note.chordMember ?? false,
        effect: note.effect?.type,
      })),
    ).toEqual([
      // n0: file s2 (model 1), fret 0, eighth, onset 0 — the data[5]=0x02
      // note (bit5): retirement stands, no effect.
      {
        string: 1,
        fret: 0,
        base: 'eighth',
        dots: 0,
        onset: 0,
        chordMember: false,
        effect: undefined,
      },
      // n1: THE SLIDE CARRIER — file s3 (model 0), fret 4, eighth, onset 2.
      {
        string: 0,
        fret: 4,
        base: 'eighth',
        dots: 0,
        onset: 2,
        chordMember: false,
        effect: 'slide',
      },
      // n2: the slide TARGET — same string, fret 2 ("4 to 2" ✓).
      {
        string: 0,
        fret: 2,
        base: 'quarter',
        dots: 0,
        onset: 4,
        chordMember: false,
        effect: undefined,
      },
      // n3: THE TOP-STRING HAMMER-ON — file s0 (model 3 = the top tab
      // line), fret 0, eighth, onset 8 (the brush stroke's onset).
      {
        string: 3,
        fret: 0,
        base: 'eighth',
        dots: 0,
        onset: 8,
        chordMember: false,
        effect: 'hammer-on',
      },
      // n4/n5/n6: the slot-8 chord stack (file s1/s2/s3 — the strum the
      // brush reads across). n6 carries the BRUSH byte (data[4]=0x05).
      // The stack is HEADED by n3 (the hammer-on eighth at the same
      // onset): owner-verified 2026-12-27 that mixed-duration
      // same-position stacks are real, so all three strum strings are
      // members (the old duration-equality guard orphaned n4).
      {
        string: 2,
        fret: 1,
        base: 'half',
        dots: 0,
        onset: 8,
        chordMember: true,
        effect: undefined,
      },
      {
        string: 1,
        fret: 0,
        base: 'half',
        dots: 0,
        onset: 8,
        chordMember: true,
        effect: undefined,
      },
      {
        string: 0,
        fret: 0,
        base: 'half',
        dots: 0,
        onset: 8,
        chordMember: true,
        effect: 'brush',
      },
      // n7: the hammer-on TARGET — same string as n3, fret 2, onset 10
      // (a +2 interval: the owner's own instance refutes fret+1).
      {
        string: 3,
        fret: 2,
        base: 'quarter',
        dots: 1,
        onset: 10,
        chordMember: false,
        effect: undefined,
      },
    ]);
    // The gesture pair rides TWO notes (brush on the stack member,
    // hammer-on on the top-string note) — the one-effect-per-note model
    // needs no gesture-pair field (§23 amendment, recorded).
    expect(
      notes
        .filter((note) => note.effect !== undefined)
        .map((note) => note.effect?.type),
    ).toEqual(['slide', 'hammer-on', 'brush']);
  });

  it('repeats measure 1 exactly — the file really repeats, and m0 carries one extra marker component', () => {
    // The probe flagged "m1 decodes IDENTICAL to m0" as suspicious.
    // The bytes settle it: the NOTE payload really does repeat —
    // components c8-c14 mirror c0-c4/c6/c7 byte-for-byte (same type/
    // duration/effect bytes; only the position high byte differs,
    // 0x0b/0x0c/0x0f vs 0x00 — the m1 location epoch). Measure 0
    // additionally carries ONE non-note component measure 1 lacks:
    // c5 @288 (`00 04 1d 04 03 00`, type 0x1d, lower5 = 29) at
    // position 0 on the drone string. §22 re-kinds the in-range 0x1d
    // population: data[3] = 4 indexes the texts section ("Kickoff"),
    // so c5 is a v2-text-position reference, not a syncopation extra.
    // So: identical note payloads (pinned below, onsets included) and
    // different component counts (8 vs 7 — the m0-only reference shows
    // up as the text-position extra's region).
    const track = result.document.tracks[0];
    expect(track.measures[0].voices[0].notes).toEqual(
      track.measures[1].voices[0].notes,
    );
    const textPositions = result.extras.filter(
      (e) => e.kind === 'v2-text-position',
    );
    expect(textPositions.map((e) => e.region)).toContain(
      'component 5, measure 0, position 0',
    );
    expect(textPositions[0].detail?.referenceIndex).toBe(4);
    expect(
      textPositions.some((e) => (e.region ?? '').includes('measure 1,')),
    ).toBe(false);
  });

  it('carries the capo as an annotation; frets stay as-written (FR-8.1.4)', () => {
    // The file carries the capo twice: the track-block byte
    // (block[12] = 2, decoded into instrument.capo) and the prose
    // ("Basic Banjo,Key of D, Drop C Tuning- Capo 2" in the header's
    // COMMENTS field — the owner-reference field-mapping ruling, the
    // comments/copyright lane: the reference fixture carries the
    // performance prose in info-block field 2 and the artist name
    // in field 3; the pre-lane reading had field 2
    // as author — superseded by the owner reference, 04 §header
    // mapping). The probe's "capo decodes as null" claim looked at
    // the wrong layer — DecodedTrack has no capo field; it rides
    // instrument.capo on the model ref (already pinned above).
    // Posture (§11 as-written convention / FR-8.1.4): capo =
    // annotation, no pitch shift — the tuning formula (96 − byte −
    // capo) stores TRUE open pitches, and the measure-1 frets above
    // are the as-written numbers.
    const banjo = result.document.tracks[0];
    expect(banjo.instrument.capo).toBe(2);
    expect(result.metadata.comments).toContain('Capo 2');
    // THE OWNER-REFERENCE SHAPE (the lane's fixture pin at the core
    // layer): the artist rides field 3 — the fixture's artist value is
    // local-only third-party attribution, so pin the mapping, not the name.
    expect(result.metadata.author).not.toBe('');
  });
});
