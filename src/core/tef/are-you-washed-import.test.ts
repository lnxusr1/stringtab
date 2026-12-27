/**
 * are_you_washed.tef — the owner-report regression pins.
 *
 * The owner's file (accidentally deleted in d0dd5a4 as a stray
 * un-pinned corpus artifact, restored from git history — corpus-sweep
 * pins it; it must STAY). The owner's report, decoded to root causes:
 *
 * 1. PICKUP MISPLACEMENT (the 'melody' tracks): the import dropped
 *    every decoded wire position (the P1-era position-free posture —
 *    document-builder sorted by position but the model carried no
 *    placement), so layout re-derived placement from durations and the
 *    beat-3 pickup landed on beat 1. Fix: import mints absolute
 *    onsets from the decoded positions (onset units == slot units;
 *    v2 native positions rescale by the grid ratio).
 * 2. "MALFORMED" ON THE OTHER TRACKS: layoutTrack's overfull guard
 *    fired on Banjo (Lead)/Banjo (alt)/Guitar (Rhythm) — the builder's
 *    width guard summed SEQUENTIAL durations, counting every string of
 *    a chord stack as its own span (Lead m1: nine eighths, two sharing
 *    position 2 = 18 sequential slots in a 16-grid measure). Fix:
 *    onset-grouped width accounting — ONE span per distinct onset (the
 *    widest note in the stack), clamped to the gap until the next
 *    onset (the owner onset model: a run sustains until the next
 *    onset; overlong spans clamp at render).
 *
 * The Rhythm m1 DECODE TRUTH (byte-level evidence, why NO v3.ts
 * decode change was needed — the owner's "our decode is the suspect"
 * hypothesis tested FALSE):
 *
 *   rec@2237  loc=20944  m1 p8 s26  type=0x04  payload=[43 00 00 00 00 00 00]
 *   rec@2297  loc=24360  m1 p12 s21 type=0x04  payload=[46 00 00 00 00 00 00]
 *   rec@2309  loc=24368  m1 p12 s22 type=0x01  payload=[46 00 00 00 00 00 00]
 *   rec@2321  loc=24376  m1 p12 s23 type=0x01  payload=[46 00 00 00 00 00 00]
 *
 * b0=0x43 → duration class 3 = HALF (notes §10 enum; dynamics 2),
 * b0=0x46 → class 6 = QUARTER; every chord-component tail byte is
 * zero (no hidden duration/position bits). Location 20944 = 13824
 * (measure-1 base: 32 × 27 strings × 16 positions) + 8 × 864
 * (position 8) + 26 × 8 (string 26) — the position decode is exact.
 * TablEdit's measure genuinely contains a beat-3 HALF on the bass
 * string overlapping the beat-4 chord on the upper strings —
 * per-string polyphony, valid in TablEdit, and the onset model's span
 * clamping (a note sustains until the next onset) is the faithful
 * single-voice representation. The grouped width of m1 is therefore
 * 4+4+4+4 = 16 (the half's grid span is cut at the beat-4 onset),
 * not the naive 4+4+8+4 = 20.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Note, TabDocument } from '../model/types';
import { layoutTrack } from '../layout/layoutTrack';
import { parseTef } from './index';
import { serializeTefV3 } from './serializer';
import { gateLocalOnlySuite } from './testCorpus';

const FIXTURE = join(
  process.cwd(),
  'specs/fixtures/tef-samples/are_you_washed.tef',
);

function onsetsOf(notes: readonly Note[]): (number | undefined)[] {
  return notes.map((note) => note.onset);
}

describe('are_you_washed.tef import (owner report regression)', () => {
  // Local-only tier (testCorpus.ts): the fixture is absent from a fresh
  // clone — guard before decoding so module collection never touches it.
  if (gateLocalOnlySuite('are_you_washed.tef')) return;

  const result = parseTef(new Uint8Array(readFileSync(FIXTURE)));
  const document = result.document;

  function notesOf(
    trackIndex: number,
    measureIndex: number,
  ): readonly Note[] {
    return document.tracks[trackIndex].measures[measureIndex].voices[0].notes;
  }
  it('(a) imports all five tracks with the full song measure list', () => {
    expect(document.tracks.map((track) => track.name)).toEqual([
      'Banjo (Melody)',
      'Banjo (Lead)',
      'Banjo (alt)',
      'Guitar (Melody)',
      'Guitar (Rhythm)',
    ]);
    for (const track of document.tracks) {
      expect(track.measures).toHaveLength(65);
    }
    // The file parses clean — no TefFormatError, no warnings, and the
    // implicit leading rests are HOLES: no rest entries are minted
    // anywhere in the file (the file carries zero 0x33 components).
    expect(result.warnings).toEqual([]);
    for (const track of document.tracks) {
      for (const measure of track.measures) {
        for (const note of measure.voices[0].notes) {
          expect(note.fret).not.toBe(-1);
        }
      }
    }
  });

  it('(b) keeps the melody pickup on beats 3/4 (onsets 8/12, not 0/4)', () => {
    // Banjo (Melody) m0 + Guitar (Melody) m0: two quarter notes at
    // sixteenth positions 8/12 — the pickup TablEdit shows on beats
    // 3/4. The P1-era import flattened them onto beats 1/2.
    expect(onsetsOf(notesOf(0, 0))).toEqual([8, 12]);
    expect(onsetsOf(notesOf(3, 0))).toEqual([8, 12]);
    // The pickup notes keep their wire durations (quarters)...
    for (const trackIndex of [0, 3]) {
      for (const note of notesOf(trackIndex, 0)) {
        expect(note.duration).toEqual({
          base: 'quarter',
          dots: 0,
          triplet: false,
        });
      }
    }
    // ...and Guitar (Rhythm) m0 stays EMPTY (the implicit rest is the
    // hole before the first onset — never a rest entry).
    expect(notesOf(4, 0)).toHaveLength(0);
  });

  it('(c) lays out every track — the overfull guard never fires', () => {
    // The owner's "malformed" error was layoutTrack's overfull guard
    // (18/36 sequential slots vs the 16-grid) on the chord-stacked /
    // polyphonic measures. With onset-grouped accounting every track
    // lays out (the overlapping Rhythm spans clamp at render — §20).
    for (const track of document.tracks) {
      expect(() => layoutTrack(track, document.timeSignatures)).not.toThrow();
    }
  });

  it('(d) groups chord stacks: members share one onset', () => {
    // Banjo (Lead) m1: nine eighths at 0,2,2,4,6,8,10,12,14 — the two
    // notes at position 2 are ONE stack (one span), the second a
    // chordMember sharing onset 2.
    const leadM1 = notesOf(1, 1);
    expect(onsetsOf(leadM1)).toEqual([0, 2, 2, 4, 6, 8, 10, 12, 14]);
    expect(leadM1.map((note) => note.chordMember ?? false)).toEqual([
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    // Banjo (alt) m1 mirrors the Lead m1 stack.
    expect(onsetsOf(notesOf(2, 1))).toEqual([0, 2, 2, 4, 6, 8, 10, 12, 14]);
    // Guitar (Rhythm) m1: the strum stacks at onsets 4 and 12 (three
    // quarters each), the single quarter at 0, and the HALF at onset 8
    // — the decode truth pinned in the module doc (0x43 = class 3).
    const rhythmM1 = notesOf(4, 1);
    expect(onsetsOf(rhythmM1)).toEqual([0, 4, 4, 4, 8, 12, 12, 12]);
    expect(rhythmM1.map((note) => note.chordMember ?? false)).toEqual([
      false,
      false,
      true,
      true,
      false,
      false,
      true,
      true,
    ]);
    expect(rhythmM1[4].duration).toEqual({
      base: 'half',
      dots: 0,
      triplet: false,
    });
    expect(rhythmM1[4].onset).toBe(8);
  });

  it('round-trips: export → re-import keeps the document (onsets included)', () => {
    // The onset-preserving import must also be onset-preserving on
    // export: the serializer places notes at their onsets (slot → v3
    // grid conversion), so the re-import mints the SAME onsets — the
    // fixture survives export → import byte-stably at the document
    // level (RT discipline, fixture-pinned).
    const exported = serializeTefV3({
      document,
      metadata: { title: result.metadata.title },
      extras: result.extras,
    });
    const reimported: TabDocument = parseTef(exported.bytes).document;
    expect(reimported).toEqual(document);
    // Onsets survive at the wire positions too: the exported melody
    // pickup sits at sixteenth positions 8/12 (the file TablEdit
    // would show the pickup on — the old export crammed it to 0/4).
    const reexportMelody = reimported.tracks[0].measures[0].voices[0].notes;
    expect(onsetsOf(reexportMelody)).toEqual([8, 12]);
  });
});
