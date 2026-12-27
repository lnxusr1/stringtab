/**
 * Seeded editor song (P1.10; chunk-3 task: "seed the editor with a
 * small built-in song so the app is usable immediately").
 *
 * A deterministic fixture — no I/O, no randomness. One guitar track in
 * Standard E, 4/4 at 120 BPM, five measures — four with deliberately
 * varied fill levels plus the empty m4 (the insert pins' target) — so
 * the MVP editing affordances are exercisable on first load:
 *
 *  - m0: four quarters — FULL (placement here must be refused),
 *  - m1: two quarters + half an empty measure (click-place target),
 *  - m2: half + half (duration-change target),
 *  - m3: four eighths + two quarters — full (beams/stems for the eye).
 *
 * Deliberately NOT the P1.5 dev sample (render/sampleDocument.ts):
 * that one is a 3-track renderer smoke fixture marked dev-only; this
 * is product seed data. It will be replaced by real library songs in
 * P2 (F1.2) and persisted in P1.8.
 *
 * The seed also carries the mockup's notation vocabulary on first
 * load — chord symbols over the measures and a few technique marks
 * (hammer-on, bend, palm mute) — so the editor opens showing what the
 * static mockup shows instead of a bare note stream.
 */

import type { NoteDuration } from '../../core/model/duration';
import type { Measure, Note, TabDocument } from '../../core/model/types';

const QUARTER: NoteDuration = { base: 'quarter', dots: 0, triplet: false };
const HALF: NoteDuration = { base: 'half', dots: 0, triplet: false };
const EIGHTH: NoteDuration = { base: 'eighth', dots: 0, triplet: false };

function n(
  string: number,
  fret: number,
  duration: NoteDuration = QUARTER,
): Note {
  return { string, fret, duration };
}

function m(notes: readonly Note[]): Measure {
  return { clef: 'tab', voices: [{ notes }] };
}

export interface SeedEditorSong {
  /** Stable id — keys the per-song undo stack (UR-2). */
  readonly id: string;
  readonly title: string;
  readonly document: TabDocument;
}

export const SEED_SONG_ID = 'seed-song-guitar-0001';

export function buildSeedEditorSong(): SeedEditorSong {
  return {
    id: SEED_SONG_ID,
    title: 'Seed Riff',
    document: {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      // Positions are sixteenth-grid units (beat 1 = 0, beat 3 = 8).
      chords: [
        { measureIndex: 0, position: 0, symbol: 'Am', trackId: 'seed-guitar' },
        { measureIndex: 0, position: 8, symbol: 'F', trackId: 'seed-guitar' },
        { measureIndex: 1, position: 0, symbol: 'C', trackId: 'seed-guitar' },
        { measureIndex: 2, position: 0, symbol: 'G', trackId: 'seed-guitar' },
      ],
      tracks: [
        {
          id: 'seed-guitar',
          name: 'Guitar (Standard E)',
          instrument: {
            kind: 'fretted',
            instrumentId: 'guitar',
            tuning: {
              strings: [40, 45, 50, 55, 59, 64],
              names: ['E', 'A', 'D', 'G', 'B', 'e'],
            },
          },
          connected: true,
          measures: [
            m([n(5, 0), n(4, 0), n(3, 0), n(2, 0)]),
            m([n(5, 2), n(4, 2)]),
            m([n(3, 0, HALF), n(2, 1, HALF)]),
            // NOTE: no technique marks here on purpose — the e2e
            // technique suite counts glyphs absolutely, and a seeded
            // mark would pollute every "apply → one glyph" assertion.
            // The technique vocabulary is demonstrable from the
            // context menu / toolbar on any note.
            m([
              n(5, 0, EIGHTH),
              n(4, 1, EIGHTH),
              n(3, 2, EIGHTH),
              n(2, 3, EIGHTH),
              n(1, 0),
              n(0, 2),
            ]),
            // An EMPTY measure (minimal span): content-driven widths
            // mean an empty span only exists where the rhythm says so,
            // so the seed carries one for the entry flows that need
            // true empty slots (placement, measure menu, chords).
            m([]),
          ],
        },
      ],
    },
  };
}
