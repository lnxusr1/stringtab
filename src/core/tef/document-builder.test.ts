/**
 * Document-builder grid pins (review round for commit 105559a — the
 * onset-preserving import).
 *
 * The builder resolves TWO grids per measure: the wire position grid
 * (positionsPerMeasure — the v3 sixteenth grid) and the model's slot
 * grid (slotsPerMeasure — the layout/grid.ts resolution). These pins
 * cover the two guard decisions where the grids disagree, at the
 * builder boundary (buildDocument takes signature events directly —
 * no hand-authored wire needed):
 *
 * 1. THE CLAMP GUARD (finding #2): the guard excludes the last wire
 *    position's FLOORED onset, floor((ppm−1)·slots/ppm) — identical
 *    to slots−1 for den ≤ 16, but correct at den ≥ 32 too, where
 *    positionsPerMeasure TRUNCATES while slotsPerMeasure ROUNDS (the
 *    wire grid is COARSER than the slot grid: 4/32 has ppm 2 <
 *    slots 4, so the old "last slot" comparison misjudged the pile).
 * 2. THE FINE-GRID FALLBACK granularity (finding #6): a single
 *    sub-slot position condemns the WHOLE measure to legacy
 *    placement — forced by layoutTrack's hasOnsets-every contract (a
 *    measure is onset-driven only when EVERY note carries one);
 *    flooring the sub-slot positions instead would misgroup
 *    sequential sub-slot notes as chords. The v3 compound fallback
 *    (6/8 + an odd-position sixteenth) had no direct pin.
 */

import { describe, expect, it } from 'vitest';
import type { NoteDuration } from '../model/duration';
import type { Note, TimeSignature } from '../model/types';
import { buildDocument, type DecodedTrack } from './document-builder';

const QUARTER = { base: 'quarter', dots: 0, triplet: false } as const;
const SIXTEENTH = { base: 'sixteenth', dots: 0, triplet: false } as const;

const FOUR_FOUR: TimeSignature = {
  measureIndex: 0,
  numerator: 4,
  denominator: 4,
};
const SIX_EIGHT: TimeSignature = {
  measureIndex: 0,
  numerator: 6,
  denominator: 8,
};

function note(
  string: number,
  fret: number,
  duration: NoteDuration = QUARTER,
): Note {
  return { string, fret, duration };
}

function buildWith(
  positions: readonly (readonly [position: number, fileOrder: number])[],
  notes: readonly Note[],
  timeSignatures: readonly TimeSignature[] = [FOUR_FOUR],
) {
  const decoded: DecodedTrack = {
    id: 't1',
    name: 'Guitar',
    instrument: {
      kind: 'fretted',
      instrumentId: 'guitar',
      tuning: { strings: [40, 45, 50, 55, 59, 64] },
    },
    measureCount: 1,
    notes: positions.map(([position, fileOrder], index) => ({
      measure: 0,
      position,
      fileOrder,
      note: notes[index],
    })),
  };
  return buildDocument({
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures,
    tracks: [decoded],
  }).document;
}

describe('document builder: clamp guard — last-position piles stay sequential', () => {
  // §16e: the serializer clamps overflowing starts onto the LAST wire
  // position; on re-import those piles are sequential notes, not a
  // stack. The exclusion target is the last position's FLOORED onset.
  it.each([
    // [numerator, denominator, last wire position]
    [4, 4, 15], // ppm 16 = slots 16: floored onset 15 = slots−1 (the unchanged posture)
    [4, 32, 1], // ppm 2 < slots 4: floored onset 2, not 3
    [2, 32, 0], // ppm 1: the only position floors to onset 0, not 1
    [16, 64, 3], // ppm 4 < slots 16: floored onset 12, not 15
  ])(
    '%i/%i: the pile at position %i stays sequential',
    (numerator, denominator, position) => {
      // GIVEN a two-note same-position pile AT the measure's last
      // wire position (a §16e clamp pile — same duration, different
      // strings, ≥ a 16th wide):
      const document = buildWith(
        [
          [position, 0],
          [position, 1],
        ],
        [note(5, 0), note(4, 0)],
        [{ measureIndex: 0, numerator, denominator }],
      );

      // WHEN the builder groups,
      // THEN the pile stays SEQUENTIAL (no chordMember) — the
      // floored last-position onset is the exclusion target:
      const notes = document.tracks[0].measures[0].voices[0].notes;
      expect(notes.map((n) => n.chordMember ?? false)).toEqual([false, false]);
    },
  );

  it('still groups a same-position pair AWAY from the last position', () => {
    // GIVEN two quarters at 4/4 position 0 (not the last position):
    const document = buildWith(
      [
        [0, 0],
        [0, 1],
      ],
      [note(5, 0), note(4, 0)],
    );

    // WHEN the builder groups,
    // THEN the pair groups as a chord (the guard must not degenerate
    // into "never group"):
    const notes = document.tracks[0].measures[0].voices[0].notes;
    expect(notes.map((n) => n.chordMember ?? false)).toEqual([false, true]);
  });
});

describe('document builder: fine-grid fallback granularity (6/8 compound)', () => {
  it('an odd-position sixteenth condemns the WHOLE measure to legacy placement', () => {
    // GIVEN a 6/8 measure (slot = eighth = two wire positions) whose
    // second sixteenth sits at an ODD wire position (1 — sub-slot):
    const document = buildWith(
      [
        [0, 0],
        [1, 1],
        [2, 2],
      ],
      [note(5, 0, SIXTEENTH), note(4, 0, SIXTEENTH), note(3, 0, SIXTEENTH)],
      [SIX_EIGHT],
    );

    // THEN the measure keeps the legacy duration-driven placement —
    // NO onsets at all (layoutTrack treats a measure as onset-driven
    // only when EVERY note carries one; a single sub-slot position
    // dooms the whole measure), and nothing groups as a chord.
    // (Flooring the positions instead would mint onsets 0/0/1 — the
    // sequential sixteenths at 0/1 would misgroup as a chord stack.)
    const notes = document.tracks[0].measures[0].voices[0].notes;
    expect(notes.every((n) => n.onset === undefined)).toBe(true);
    expect(notes.every((n) => n.chordMember === undefined)).toBe(true);
  });

  it('an all-even-position 6/8 measure still mints onsets (not blanket)', () => {
    // GIVEN a 6/8 measure whose sixteenths all sit on EVEN wire
    // positions (every position lands on an eighth-note slot):
    const document = buildWith(
      [
        [0, 0],
        [2, 1],
        [4, 2],
      ],
      [note(5, 0, SIXTEENTH), note(4, 0, SIXTEENTH), note(3, 0, SIXTEENTH)],
      [SIX_EIGHT],
    );

    // WHEN the builder derives onsets,
    // THEN they mint (slot = eighth: wire 0/2/4 → slots 0/1/2) — the
    // fallback is scoped to measures that actually carry sub-slot
    // precision:
    const notes = document.tracks[0].measures[0].voices[0].notes;
    expect(notes.map((n) => n.onset)).toEqual([0, 1, 2]);
  });
});
