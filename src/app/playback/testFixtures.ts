/**
 * Playback test fixtures (P4.1) — deterministic documents for the
 * unit pins. NOT a product module (the vitest include pattern only
 * picks up *.test.ts).
 *
 * The fixture song is deliberately tiny and hand-checkable:
 *  - 4/4 at 120 BPM → beat = 0.5 s, slot = 0.125 s, measure = 2 s;
 *  - track g1 (guitar standard E): onsets, a chord stack, a tie
 *    pair, rests, dynamics;
 *  - track b1 (bass): a second voice for the mute/solo pins;
 *  - exact second-valued expectations everywhere (no fuzz).
 */

import type { NoteDuration } from '../../core/model/duration';
import type { Measure, Note, TabDocument, Track } from '../../core/model/types';

const QUARTER: NoteDuration = { base: 'quarter', dots: 0, triplet: false };
const EIGHTH: NoteDuration = { base: 'eighth', dots: 0, triplet: false };
const HALF: NoteDuration = { base: 'half', dots: 0, triplet: false };
const WHOLE: NoteDuration = { base: 'whole', dots: 0, triplet: false };
const SIXTEENTH: NoteDuration = { base: 'sixteenth', dots: 0, triplet: false };

function note(
  string: number,
  fret: number,
  duration: NoteDuration,
  extra: Partial<Note> = {},
): Note {
  return { string, fret, duration, ...extra };
}

function measure(notes: readonly Note[]): Measure {
  return { clef: 'tab', voices: [{ notes }] };
}

const GUITAR_TUNING = {
  strings: [40, 45, 50, 55, 59, 64],
  names: ['E', 'A', 'D', 'G', 'B', 'e'],
};

const BASS_TUNING = { strings: [28, 33, 38, 43], names: ['E', 'A', 'D', 'G'] };

function guitarTrack(): Track {
  return {
    id: 'g1',
    name: 'Guitar',
    instrument: {
      kind: 'fretted',
      instrumentId: 'guitar',
      tuning: GUITAR_TUNING,
    },
    connected: true,
    measures: [
      // m0: four quarters at onsets 0/4/8/12 (0.5 s apart).
      measure([
        note(5, 0, QUARTER, { onset: 0 }),
        note(4, 2, QUARTER, { onset: 4 }),
        note(3, 1, QUARTER, { onset: 8 }),
        note(2, 2, QUARTER, { onset: 12 }),
      ]),
      // m1: a chord stack (two strings, ONE onset) + one quarter.
      measure([
        note(5, 0, QUARTER, { onset: 0 }),
        note(4, 0, QUARTER, { onset: 0, chordMember: true }),
        note(3, 2, QUARTER, { onset: 4 }),
      ]),
      // m2: a tie pair (eighth + eighth) then a quarter with fff.
      measure([
        note(4, 2, EIGHTH, {
          onset: 0,
          tie: { starts: true, stops: false },
        }),
        note(4, 2, EIGHTH, {
          onset: 2,
          tie: { starts: false, stops: true },
        }),
        note(2, 0, QUARTER, { onset: 4, dynamics: 0 }),
      ]),
      // m3: rests + a sixteenth (the ring-window floor pin).
      measure([
        note(0, -1, EIGHTH, { onset: 0 }),
        note(1, 1, SIXTEENTH, { onset: 2 }),
        note(5, 2, HALF, { onset: 4 }),
      ]),
    ],
  };
}

function bassTrack(): Track {
  return {
    id: 'b1',
    name: 'Bass',
    instrument: {
      kind: 'fretted',
      instrumentId: 'bass',
      tuning: BASS_TUNING,
    },
    connected: true,
    measures: [
      measure([note(0, 0, WHOLE, { onset: 0 })]),
      measure([note(0, 3, HALF, { onset: 0 }), note(1, 1, HALF, { onset: 8 })]),
      measure([note(2, 2, WHOLE, { onset: 0 })]),
      measure([note(3, 0, WHOLE, { onset: 0 })]),
    ],
  };
}

/** The default fixture document: 4 measures, two tracks, 120 BPM. */
export function buildFixtureDocument(
  overrides: Partial<TabDocument> = {},
): TabDocument {
  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    tracks: [guitarTrack(), bassTrack()],
    ...overrides,
  };
}

/** A document with a tempo change at measure 2 (120 → 90). */
export function buildTempoChangeDocument(): TabDocument {
  return buildFixtureDocument({
    tempo: [
      { measureIndex: 0, bpm: 120 },
      { measureIndex: 2, bpm: 90 },
    ],
  });
}

/** A 6/8 document at 120 BPM (the compound-meter trap: beat = eighth
 *  = 0.25 s, measure = 1.5 s — NOT numerator × 60/bpm). */
export function buildCompoundMeterDocument(): TabDocument {
  return buildFixtureDocument({
    timeSignatures: [{ measureIndex: 0, numerator: 6, denominator: 8 }],
    tracks: [
      {
        ...guitarTrack(),
        measures: [
          measure([
            note(5, 0, EIGHTH, { onset: 0 }),
            note(4, 2, EIGHTH, { onset: 1 }),
            note(3, 1, EIGHTH, { onset: 2 }),
            note(2, 2, EIGHTH, { onset: 3 }),
            note(1, 0, EIGHTH, { onset: 4 }),
            note(0, 3, EIGHTH, { onset: 5 }),
          ]),
        ],
      },
    ],
  });
}

/** P5.13 course-instrument fixtures: the mandolin (4 unison courses,
 *  consecutive pairing) and the banjo (Open G: 2 courses + the drone
 *  at index 4). Each carries one measure that exercises the profile
 *  wiring: course pairs, the drone, and a long string at the drone's
 *  pitch (the A/B the drone variant is judged against). */

const MANDOLIN_TUNING = {
  strings: [55, 55, 62, 62, 69, 69, 76, 76],
  names: ['G', 'G', 'D', 'D', 'A', 'A', 'E', 'E'],
};

const BANJO_TUNING = {
  strings: [50, 55, 59, 62, 67],
  names: ['D', 'G', 'B', 'D', 'g'],
};

export function mandolinTrack(): Track {
  return {
    id: 'm1',
    name: 'Mandolin',
    instrument: {
      kind: 'fretted',
      instrumentId: 'mandolin',
      tuning: MANDOLIN_TUNING,
      courses: 4,
    },
    connected: true,
    measures: [
      measure([
        // The low G course as a chord stack: lower + upper string at
        // ONE onset (the shimmer pair).
        note(0, 0, QUARTER, { onset: 0 }),
        note(1, 0, QUARTER, { onset: 0, chordMember: true }),
        // The next course's lower string (solo).
        note(2, 0, QUARTER, { onset: 4 }),
      ]),
    ],
  };
}

export function banjoTrack(): Track {
  return {
    id: 'ban1',
    name: 'Banjo',
    instrument: {
      kind: 'fretted',
      instrumentId: 'banjo',
      tuning: BANJO_TUNING,
      courses: 2,
      droneString: 4,
    },
    connected: true,
    measures: [
      measure([
        note(0, 0, QUARTER, { onset: 0 }), // 4th course lower (D3)
        note(4, 0, QUARTER, { onset: 4 }), // the drone (g4 = 67)
        note(1, 0, QUARTER, { onset: 8 }), // 3rd string — course UPPER (G3)
        // The 1st string at fret 5 sounds the SAME pitch as the open
        // drone (D4 + 5 = G4 — the notes §8 drone equivalence): the
        // drone-variant A/B at identical MIDI.
        note(3, 5, QUARTER, { onset: 12 }),
      ]),
    ],
  };
}

/** A one-track document wrapping a fixture track (the P5.13 pins
 *  isolate one instrument at a time). */
export function buildSingleTrackDocument(track: Track): TabDocument {
  return buildFixtureDocument({ tracks: [track] });
}

export { QUARTER, EIGHTH, HALF, WHOLE, SIXTEENTH };
