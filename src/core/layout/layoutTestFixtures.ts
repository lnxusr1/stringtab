/**
 * Shared fixtures for layout tests (not a test file itself — Vitest
 * only discovers `*.test.ts`). Builders keep the golden-snapshot and
 * unit tests terse; everything is deterministic literal data (no
 * Math.random — seeded by construction).
 */

import type { NoteDuration } from '../model/duration';
import type {
  FrettedInstrumentRef,
  Measure,
  Note,
  Track,
} from '../model/types';

export const QUARTER: NoteDuration = {
  base: 'quarter',
  dots: 0,
  triplet: false,
};
export const EIGHTH: NoteDuration = { base: 'eighth', dots: 0, triplet: false };
export const SIXTEENTH: NoteDuration = {
  base: 'sixteenth',
  dots: 0,
  triplet: false,
};
export const HALF: NoteDuration = { base: 'half', dots: 0, triplet: false };
export const WHOLE: NoteDuration = { base: 'whole', dots: 0, triplet: false };
export const THIRTY_SECOND: NoteDuration = {
  base: 'thirty-second',
  dots: 0,
  triplet: false,
};
export const DOTTED_QUARTER: NoteDuration = {
  base: 'quarter',
  dots: 1,
  triplet: false,
};
export const TRIPLET_QUARTER: NoteDuration = {
  base: 'quarter',
  dots: 0,
  triplet: true,
};

export function note(
  string: number,
  fret: number,
  duration: NoteDuration = QUARTER,
  tie?: Note['tie'],
): Note {
  return {
    string,
    fret,
    duration,
    ...(tie !== undefined ? { tie } : {}),
  };
}

export function rest(duration: NoteDuration = QUARTER): Note {
  return { string: 0, fret: -1, duration };
}

export function measure(notes: readonly Note[], count = 1): Measure {
  return {
    clef: 'tab',
    voices: [{ notes: Array.from({ length: count }, () => notes).flat() }],
  };
}

/** Fretted ref helper: tuning strings + optional courses/drone. */
export function instrumentRef(
  overrides: Partial<FrettedInstrumentRef> = {},
): FrettedInstrumentRef {
  return {
    kind: 'fretted',
    instrumentId: 'guitar',
    tuning: {
      strings: [40, 45, 50, 55, 59, 64],
      names: ['E', 'A', 'D', 'G', 'B', 'E'],
    },
    ...overrides,
  };
}

export function track(
  measures: readonly Measure[],
  instrument?: Partial<FrettedInstrumentRef>,
): Track {
  return {
    id: 'track-1',
    name: 'Test Track',
    instrument: instrumentRef(instrument),
    connected: true,
    measures,
  };
}
