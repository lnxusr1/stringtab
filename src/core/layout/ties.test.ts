import { describe, expect, it } from 'vitest';
import { findTiePairs } from './ties';
import type { LaidOutNote } from './types';

function laidOut(
  string: number,
  fret: number,
  tie?: { starts: boolean; stops: boolean },
): LaidOutNote {
  return {
    note: {
      string,
      fret,
      duration: { base: 'quarter', dots: 0, triplet: false },
      ...(tie !== undefined ? { tie } : {}),
    },
    isRest: false,
    measureIndex: 0,
    stringLineIndex: 0,
    x: 0,
    width: 10,
    centerX: 5,
    y: 0,
    startSlot: 0,
    widthInSlots: 4,
  };
}

function restNote(): LaidOutNote {
  return { ...laidOut(0, -1), isRest: true };
}

describe('findTiePairs — FR-12.5.4 tie pairing', () => {
  it('pairs a starts note with the immediately following stops note', () => {
    // GIVEN a measure with a tied quarter pair:
    const notes = [
      laidOut(0, 0),
      laidOut(0, 0, { starts: true, stops: false }),
      laidOut(0, 0, { starts: false, stops: true }),
      laidOut(0, 0),
    ];
    // WHEN pairing,
    // THEN only the tied adjacent pair matches:
    expect(findTiePairs(notes)).toEqual([[1, 2]]);
  });

  it('supports multiple disjoint ties in one measure', () => {
    const notes = [
      laidOut(0, 0, { starts: true, stops: false }),
      laidOut(0, 0, { starts: false, stops: true }),
      laidOut(1, 2),
      laidOut(1, 2, { starts: true, stops: false }),
      laidOut(1, 2, { starts: false, stops: true }),
    ];
    expect(findTiePairs(notes)).toEqual([
      [0, 1],
      [3, 4],
    ]);
  });

  it('ignores non-adjacent starts/stops (v1: adjacent pairs only)', () => {
    const notes = [
      laidOut(0, 0, { starts: true, stops: false }),
      laidOut(0, 1),
      laidOut(0, 2, { starts: false, stops: true }),
    ];
    expect(findTiePairs(notes)).toEqual([]);
  });

  it('ignores ties involving rests', () => {
    const notes = [
      laidOut(0, 0, { starts: true, stops: false }),
      restNote(),
      laidOut(0, 0, { starts: false, stops: true }),
    ];
    expect(findTiePairs(notes)).toEqual([]);
  });

  // P5.9 (06 §P5.9): a tie joins SAME-PITCH SAME-STRING notes.
  it('refuses a pair on different strings (P5.9 same-string rule)', () => {
    const notes = [
      laidOut(0, 2, { starts: true, stops: false }),
      laidOut(1, 2, { starts: false, stops: true }),
    ];
    expect(findTiePairs(notes)).toEqual([]);
  });

  it('refuses a pair on different frets (P5.9 same-pitch rule)', () => {
    // Same string, different fret = different pitch — the arc would
    // claim a tie the model cannot mean.
    const notes = [
      laidOut(1, 2, { starts: true, stops: false }),
      laidOut(1, 3, { starts: false, stops: true }),
    ];
    expect(findTiePairs(notes)).toEqual([]);
  });

  it('pairs same-pitch same-string notes across the adjacency rule (P5.9)', () => {
    const notes = [
      laidOut(2, 1, { starts: true, stops: false }),
      laidOut(2, 1, { starts: false, stops: true }),
    ];
    expect(findTiePairs(notes)).toEqual([[0, 1]]);
  });

  it('returns nothing for empty or single-note input', () => {
    expect(findTiePairs([])).toEqual([]);
    expect(findTiePairs([laidOut(0, 0)])).toEqual([]);
  });
});
