/**
 * P3.2 technique showcase document (phase-record material).
 *
 * One guitar track, four 4/4 measures — one FR-4.x glyph family per
 * measure:
 *
 *  m1 hammer-on + pull-off (arc + h/p over the joined notes,
 *     FR-12.6.1 — each link preceded by its origin note)
 *  m2 slides (cross-string diagonal + same-string horizontal,
 *     straight connector + arrow head + s, FR-12.6.2)
 *  m3 bends + release (bend 1/2, bend-release 1/4, bend 1, then a
 *     PLAIN note — a bend glyph never carries a return path, FR-4.1;
 *     §11 magnitudes printed as ratio labels, FR-12.6.3)
 *  m4 vibrato ∼ / natural harmonic <n> / palm-mute P.M. / tremolo bar
 *     (FR-12.6.4 + the tremolo-bar judgment call, techniques.ts)
 *
 * The JSON mirror under specs/fixtures/demos/p3/techniques/ feeds the
 * capture script (tools/demos/p3-techniques.mjs) through the real
 * hydration path; techniqueShowcase.test.ts pins the two to each
 * other (drift protection) and validates the document.
 */

import type { NoteDuration, NoteEffect } from '../../core/model/duration';
import type { Measure, Note, TabDocument, Track } from '../../core/model/types';

const QUARTER: NoteDuration = { base: 'quarter', dots: 0, triplet: false };

/** Guitar Standard E: internal low→high [E2 A2 D3 G3 B3 E4]; display
 *  order is highest-on-top (strings.ts), so string 5 = top line. */
const STANDARD_E_TUNING = {
  strings: [40, 45, 50, 55, 59, 64],
  names: ['E', 'A', 'D', 'G', 'B', 'E'],
};

function note(string: number, fret: number, effect?: NoteEffect): Note {
  return {
    string,
    fret,
    duration: QUARTER,
    ...(effect !== undefined ? { effect } : {}),
  };
}

function measure(notes: readonly Note[]): Measure {
  return { clef: 'tab', voices: [{ notes: [...notes] }] };
}

export function buildTechniqueShowcaseDocument(): TabDocument {
  const track: Track = {
    id: 'showcase-techniques-guitar',
    name: 'Techniques (Guitar Standard E)',
    instrument: {
      kind: 'fretted',
      instrumentId: 'guitar',
      tuning: STANDARD_E_TUNING,
    },
    connected: true,
    measures: [
      // m1: hammer-ons + pull-offs — each link joins the PREVIOUS note
      // (the TEF effect rides the target note).
      measure([
        note(2, 0),
        note(2, 2, { type: 'hammer-on' }),
        note(4, 3),
        note(4, 0, { type: 'pull-off' }),
      ]),
      // m2: slides — cross-string (diagonal) then same-string
      // (horizontal), both with the arrow head at the target.
      measure([
        note(0, 0),
        note(3, 5, { type: 'slide' }),
        note(5, 2),
        note(5, 0, { type: 'slide' }),
      ]),
      // m3: bends + a release + a plain note (no return path).
      measure([
        note(1, 2, { type: 'bend', value: 0.5 }),
        note(2, 2, { type: 'bend-release', value: 0.25 }),
        note(3, 5, { type: 'bend', value: 1 }),
        note(3, 5),
      ]),
      // m4: vibrato / natural harmonic / palm mute / tremolo bar.
      measure([
        note(4, 0, { type: 'vibrato' }),
        note(4, 5, { type: 'natural-harmonic' }),
        note(2, 2, { type: 'palm-mute' }),
        note(1, 2, { type: 'tremolo-bar' }),
      ]),
    ],
  };

  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    tracks: [track],
  };
}

/** The cache-record wrapper the capture script injects (same shape as
 *  the P1 showcase fixture). */
export const TECHNIQUE_SHOWCASE_RECORD = {
  id: 'p3-demo-showcase-0001',
  title: 'P3 Showcase — Techniques',
  document: buildTechniqueShowcaseDocument(),
};
