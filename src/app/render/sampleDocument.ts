/**
 * Dev-only seeded sample document (P1.5 browser validation).
 *
 * Clearly separated from product code: this module exists so the SVG
 * renderer can be eyeballed in a browser (`npm run dev` → `#render-demo`)
 * before the real editor chrome lands in chunk 3 / P1.10. Deterministic
 * literal data — no randomness, no I/O. The full chrome (toolbar,
 * sidebar, status bar) is out of scope here; this is a debug view only.
 */

import type { NoteDuration } from '../../core/model/duration';
import type {
  Measure,
  Note,
  NoteTie,
  TabDocument,
  Track,
} from '../../core/model/types';

const QUARTER: NoteDuration = { base: 'quarter', dots: 0, triplet: false };
const EIGHTH: NoteDuration = { base: 'eighth', dots: 0, triplet: false };
const HALF: NoteDuration = { base: 'half', dots: 0, triplet: false };
const WHOLE: NoteDuration = { base: 'whole', dots: 0, triplet: false };
const DOTTED_QUARTER: NoteDuration = {
  base: 'quarter',
  dots: 1,
  triplet: false,
};
const TRIPLET_QUARTER: NoteDuration = {
  base: 'quarter',
  dots: 0,
  triplet: true,
};

function n(
  string: number,
  fret: number,
  duration: NoteDuration = QUARTER,
  tie?: NoteTie,
): Note {
  return {
    string,
    fret,
    duration,
    ...(tie !== undefined ? { tie } : {}),
  };
}

function rest(duration: NoteDuration = QUARTER): Note {
  return { string: 0, fret: -1, duration };
}

function m(notes: readonly Note[]): Measure {
  return { clef: 'tab', voices: [{ notes }] };
}

/** Guitar: 16 measures — forces system breaks at the default width. */
function guitarTrack(): Track {
  const measures: Measure[] = [];
  for (let i = 0; i < 16; i += 1) {
    switch (i % 4) {
      case 0:
        // Whole note: no stem (FR-12.5.1).
        measures.push(m([n(5, 0, WHOLE)]));
        break;
      case 1:
        // Four eighths + two quarters: beams + stems (FR-12.5).
        measures.push(
          m([
            n(5, 2, EIGHTH),
            n(4, 0, EIGHTH),
            n(3, 1, EIGHTH),
            n(2, 2, EIGHTH),
            n(1, 0, QUARTER),
            n(0, 3, QUARTER),
          ]),
        );
        break;
      case 2:
        // In-measure tie (FR-12.5.4) + rest.
        measures.push(
          m([
            n(4, 2, EIGHTH, { starts: true, stops: false }),
            n(4, 2, EIGHTH, { starts: false, stops: true }),
            n(3, 1, QUARTER),
            rest(QUARTER),
          ]),
        );
        break;
      case 3:
        // Triplet run + half note. (A tie across the measure boundary
        // would violate the voice-starts-stops validation and is not
        // drawn in v1 anyway — ties.ts documents the limitation.)
        measures.push(
          m([
            n(3, 2, TRIPLET_QUARTER),
            n(3, 4, TRIPLET_QUARTER),
            n(3, 5, TRIPLET_QUARTER),
            n(2, 1, HALF),
          ]),
        );
        break;
    }
  }
  return {
    id: 'dev-guitar',
    name: 'Guitar (Standard E)',
    instrument: {
      kind: 'fretted',
      instrumentId: 'guitar',
      tuning: {
        strings: [40, 45, 50, 55, 59, 64],
        names: ['E', 'A', 'D', 'G', 'B', 'E'],
      },
    },
    connected: true,
    measures,
  };
}

/** Banjo Open G: courses + drone on the bottom line. */
function banjoTrack(): Track {
  return {
    id: 'dev-banjo',
    name: 'Banjo (Open G)',
    instrument: {
      kind: 'fretted',
      instrumentId: 'banjo',
      tuning: {
        strings: [50, 55, 59, 62, 67],
        names: ['D', 'G', 'B', 'D', 'g'],
      },
      courses: 2,
      droneString: 4,
    },
    connected: true,
    measures: [
      m([
        n(3, 0, EIGHTH),
        n(2, 1, EIGHTH),
        n(1, 2, EIGHTH),
        n(0, 3, EIGHTH),
        n(4, 0, QUARTER),
        n(3, 2, QUARTER),
      ]),
      m([n(4, 0, QUARTER), n(3, 0, QUARTER), n(2, 1, QUARTER), rest(QUARTER)]),
      m([n(1, 0, HALF), n(4, 0, HALF)]),
      // Four quarters = exactly full (16 slots in 4/4). This used to
      // be four quarters PLUS a half (24 slots) — silently overfull,
      // straddling the bar line; the grid-overflow guard (P1 review
      // item 2) now rejects it, so the sample is fixed, not tolerated.
      m([n(0, 0), n(1, 1), n(2, 2), n(4, 0)]),
    ],
  };
}

/** Mandolin octave courses: non-monotonic tuning, course grouping. */
function mandolinTrack(): Track {
  return {
    id: 'dev-mandolin',
    name: 'Mandolin (Octave GDAE)',
    instrument: {
      kind: 'fretted',
      instrumentId: 'mandolin',
      tuning: {
        strings: [55, 67, 62, 74, 69, 81, 76, 88],
        names: ['G', 'G', 'D', 'D', 'A', 'A', 'E', 'E'],
      },
      courses: 4,
    },
    connected: true,
    measures: [
      m([
        n(6, 0, EIGHTH),
        n(7, 0, EIGHTH),
        n(4, 2, EIGHTH),
        n(5, 2, EIGHTH),
        n(2, 0, QUARTER),
        n(3, 0, QUARTER),
      ]),
      m([n(0, 0, HALF), n(1, 0, HALF)]),
      m([
        n(4, 0, TRIPLET_QUARTER),
        n(5, 0, TRIPLET_QUARTER),
        n(6, 0, TRIPLET_QUARTER),
        n(7, 2, QUARTER),
        n(6, 2, QUARTER),
      ]),
      m([
        n(5, 0, DOTTED_QUARTER),
        n(4, 0, EIGHTH),
        n(3, 2, QUARTER),
        n(2, 0, QUARTER),
      ]),
    ],
  };
}

/** The seeded sample document (deterministic; 4/4, 120 BPM). */
export function buildSampleDocument(): TabDocument {
  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    tracks: [guitarTrack(), banjoTrack(), mandolinTrack()],
  };
}
