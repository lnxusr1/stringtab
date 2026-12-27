/**
 * Position-decoding unit tests (P2.6; notes §6/§10/§12).
 *
 * Covers the pinned location arithmetic (16 sixteenth positions per 4/4
 * measure, 32 units per position per string, 8 per string), the
 * measure-boundary normalization (notes §10 edge case), the multi-track
 * string split the §12 residual asked to see unit-tested, and the v2
 * epoch accumulator (`mData`) behavior.
 */

import { describe, expect, it } from 'vitest';
import { computeSlotGrid } from '../layout/grid';
import {
  decodeV2Position,
  decodeV3Position,
  positionsPerMeasure,
  slotsPerMeasure,
  splitStringAcrossTracks,
  v2TsSize,
} from './position';

const FOUR_FOUR = { numerator: 4, denominator: 4 };

describe('positionsPerMeasure', () => {
  it.each([
    [4, 4, 16],
    [3, 4, 12],
    [2, 4, 8],
    [6, 8, 12],
    [9, 8, 18], // Ban-AmazingGrace's signature
    [7, 8, 14],
    [12, 8, 24],
  ])('%i/%i -> %i positions', (numerator, denominator, expected) => {
    expect(positionsPerMeasure(numerator, denominator)).toBe(expected);
  });

  it('floors at 1 for pathological time signatures', () => {
    // 1/32 would truncate to 0 and divide by zero downstream.
    expect(positionsPerMeasure(1, 32)).toBe(1);
  });
});

describe('decodeV3Position', () => {
  const guitar = [FOUR_FOUR, FOUR_FOUR]; // 2 measures, 6 strings
  const totalStrings = 6;

  it('decodes the gt-stringmap ground truth (notes §10)', () => {
    // rec0: location 40 -> measure 0, position 0, global string 5.
    expect(decodeV3Position(40, guitar, totalStrings)).toEqual({
      measure: 0,
      position: 0,
      stringGlobal: 5,
    });
    // rec1: location 3072 = exactly one 4/4 measure -> boundary
    // normalization: NEXT measure at position 0 (the old ported reader
    // kept measure 0 at position 16; the notes §10 edge case pins the
    // normalization, and the current reference reader agrees).
    expect(decodeV3Position(3072, guitar, totalStrings)).toEqual({
      measure: 1,
      position: 0,
      stringGlobal: 0,
    });
  });

  it('decodes the gt-guitar m2 run locations', () => {
    // Positions 0,4,8,10,12,13,14,15 with TEF strings 4,3,2,2,1,1,0,0
    // (notes §10 m2 run), measure 1.
    const run: [number, number][] = [
      [0, 4],
      [4, 3],
      [8, 2],
      [10, 2],
      [12, 1],
      [13, 1],
      [14, 0],
      [15, 0],
    ];
    for (const [position, stringGlobal] of run) {
      const location = 3072 + position * 192 + stringGlobal * 8;
      const decoded = decodeV3Position(location, guitar, totalStrings);
      expect(decoded).toEqual({
        measure: 1,
        position,
        stringGlobal,
      });
    }
  });

  it('honors the pinned delta-location formula (notes §10)', () => {
    // Quarter step (4 sixteenth positions) with one string change:
    // guitar (6 strings): 4*192 - 8 = 760; banjo (5): 4*160 - 8 = 632.
    // The decoder must agree on both endpoint locations.
    const guitarA = decodeV3Position(5 * 8, guitar, 6); // m0 pos0 str5
    const guitarB = decodeV3Position(4 * 192 + 4 * 8, guitar, 6); // m0 pos4 str4
    expect(guitarA).toEqual({ measure: 0, position: 0, stringGlobal: 5 });
    expect(guitarB).toEqual({ measure: 0, position: 4, stringGlobal: 4 });
    expect(4 * 192 + 4 * 8 - 5 * 8).toBe(760);

    const banjoA = decodeV3Position(4 * 8, [FOUR_FOUR], 5); // m0 pos0 str4 (drone)
    const banjoB = decodeV3Position(4 * 160 + 3 * 8, [FOUR_FOUR], 5); // m0 pos4 str3
    expect(banjoA).toEqual({ measure: 0, position: 0, stringGlobal: 4 });
    expect(banjoB).toEqual({ measure: 0, position: 4, stringGlobal: 3 });
    expect(4 * 160 + 3 * 8 - 4 * 8).toBe(632);
  });

  it('scales measures by time signature', () => {
    // 3/4 measure = 12 positions; 6-string whole measure = 12*192 = 2304.
    const threeFour = [{ numerator: 3, denominator: 4 }, FOUR_FOUR];
    expect(decodeV3Position(2304, threeFour, 6)).toEqual({
      measure: 1,
      position: 0,
      stringGlobal: 0,
    });
    // position 11, string 3: 11*192 + 3*8 = 2136.
    expect(decodeV3Position(2136, threeFour, 6)).toEqual({
      measure: 0,
      position: 11,
      stringGlobal: 3,
    });
  });

  it('returns null past the last measure (caller reports IR-3)', () => {
    expect(decodeV3Position(6144, guitar, totalStrings)).toBeNull();
    expect(decodeV3Position(1_000_000, guitar, totalStrings)).toBeNull();
  });
});

describe('splitStringAcrossTracks (notes §12 residual — explicit test)', () => {
  const tracks = [{ stringCount: 3 }, { stringCount: 4 }];

  it('splits the global string index by track string counts', () => {
    expect(splitStringAcrossTracks(0, tracks)).toEqual({
      trackIndex: 0,
      stringLocal: 0,
    });
    expect(splitStringAcrossTracks(2, tracks)).toEqual({
      trackIndex: 0,
      stringLocal: 2,
    });
    // Global 3 = first string of track 1.
    expect(splitStringAcrossTracks(3, tracks)).toEqual({
      trackIndex: 1,
      stringLocal: 0,
    });
    expect(splitStringAcrossTracks(6, tracks)).toEqual({
      trackIndex: 1,
      stringLocal: 3,
    });
  });

  it('returns null past the last track', () => {
    expect(splitStringAcrossTracks(7, tracks)).toBeNull();
  });
});

describe('v2 position decoding', () => {
  it('v2TsSize scales by the time signature', () => {
    expect(v2TsSize(4, 4)).toBe(256);
    expect(v2TsSize(3, 4)).toBe(192);
    expect(v2TsSize(6, 8)).toBe(192);
    expect(v2TsSize(9, 8)).toBe(288);
  });

  it('decodes the combined string-measure unit', () => {
    // 5 strings, 4/4: location = measure*1280 + string*256 + position.
    const state = { mData: 0, previousMeasure: 0 };
    // m0 string 2 position 96: unit = 2.
    expect(decodeV2Position(96, 2, state, 256, 5, 10)).toEqual({
      measure: 0,
      position: 96,
      stringGlobal: 2,
    });
    // m3 string 4 position 0: unit = 4 + 5*3 = 19.
    expect(decodeV2Position(0, 19, state, 256, 5, 10)).toEqual({
      measure: 3,
      position: 0,
      stringGlobal: 4,
    });
  });

  it('advances the epoch accumulator when the unit byte wraps', () => {
    // The writer's unit byte overflows past 255: after a component at
    // measure 51 (unit 255), a component at measure 52 string 0 (unit
    // 260) carries data[1] = 4 — the backwards-measure check bumps
    // mData by 256 and the location lands correctly.
    const state = { mData: 0, previousMeasure: 0 };
    const first = decodeV2Position(0, 255, state, 256, 5, 60);
    expect(first).toEqual({ measure: 51, position: 0, stringGlobal: 0 });
    const second = decodeV2Position(0, 4, state, 256, 5, 60);
    // Without the epoch bump this would decode to measure 0.
    expect(second).toEqual({ measure: 52, position: 0, stringGlobal: 0 });
  });

  it('returns null past the measure count (caller reports IR-3)', () => {
    const state = { mData: 0, previousMeasure: 0 };
    // Unit 200 -> measure 40 with 5 strings; song has 10 measures.
    expect(decodeV2Position(0, 200, state, 256, 5, 10)).toBeNull();
  });
});

describe('slotsPerMeasure mirrors computeSlotGrid (the duplication pin)', () => {
  // position.ts DUPLICATES the one-line slot formula from layout/grid.ts
  // (the house convention for the tef/layout boundary — see slotsPerMeasure
  // doc). The duplication drifted once already: at den ≥ 32 positionsPerMeasure
  // truncates while slotsPerMeasure rounds, so the two grids diverge (4/32:
  // ppm 2 < slots 4). This pin asserts the tef-boundary formula agrees with the
  // layout's computeSlotGrid for EVERY valid signature, so any future drift is
  // a test failure rather than a silent clamp-guard bug.
  it('agrees with computeSlotGrid for every valid power-of-two denominator 2..64', () => {
    const denominators = [2, 4, 8, 16, 32, 64];
    for (const denominator of denominators) {
      for (let numerator = 1; numerator <= 16; numerator++) {
        const grid = computeSlotGrid({
          measureIndex: 0,
          numerator,
          denominator,
        });
        expect(slotsPerMeasure(numerator, denominator)).toBe(
          grid.slotsPerMeasure,
        );
      }
    }
  });
});
