/**
 * Stress documents for the NFR-2 performance gates (P1.9 + P3.8).
 *
 * NFR-2 (02): keystroke-to-render < 50 ms for documents of up to 200
 * measures INCLUSIVE — both stress documents are exactly 200 measures
 * (the NFR-2 measure count is per song, not per track; a multi-track
 * song spans the same measure indices on every track, matching
 * addTrack's "spans the song measure count" semantics). Deterministic
 * fixtures: no randomness, no I/O; the same build produces the same
 * document every run so measurements are comparable across runs.
 *
 * Shape (single-track, P1.9): one guitar track, 4/4 at 120 BPM, every
 * measure carrying four quarter notes cycling strings/frets — a
 * realistic note density (~800 notes) without being pathological.
 * Measures wrap in systems like a real song, so the layout engine does
 * its full line-breaking work during measurement.
 *
 * Shape (multi-track, P3.8 re-check per 06 P3.8): the P3.4
 * mixed-instrument trio (guitar + mandolin + banjo — the
 * synthetic-multitrack-v3 fixture's shapes, scaled up from 8 measures
 * to the NFR-2 measure count), 200 measures per track, same note
 * density (~2400 notes total). The per-track tuning/courses/drone
 * fields mirror the registry presets exactly (guitar standard E;
 * mandolin standard GDAE 4 courses; banjo Open G 2 courses + drone
 * last, FR-8.2.2) so the layout engine sees realistic instrument
 * geometry, not a dressed-up guitar.
 *
 * DEV/STRESS-MODE ONLY: reached via the `#stress-test` route in
 * views/App.tsx — gated on the `__STRESS_ROUTE__` vite define (true
 * when mode !== 'production': dev serve and `vite build --mode
 * stress`); a production build tree-shakes the whole route (see
 * App.tsx).
 */

import type { NoteDuration } from '../../core/model/duration';
import type {
  FrettedInstrumentRef,
  Measure,
  Note,
  TabDocument,
  Track,
} from '../../core/model/types';

/** NFR-2 measure count — pinned by 02, do not "round up". */
export const STRESS_MEASURE_COUNT = 200;

const QUARTER: NoteDuration = { base: 'quarter', dots: 0, triplet: false };

/** Cycling fret pattern (deterministic, visually varied). */
const FRET_PATTERN = [0, 2, 3, 5, 7, 5, 3, 2] as const;
/** Cycling string pattern over the 6 guitar strings. */
const STRING_PATTERN = [5, 4, 3, 2, 1, 0] as const;

function buildStressMeasure(measureIndex: number): Measure {
  const notes: Note[] = [];
  for (let slot = 0; slot < 4; slot += 1) {
    notes.push({
      string: STRING_PATTERN[(measureIndex + slot) % STRING_PATTERN.length],
      fret: FRET_PATTERN[(measureIndex * 2 + slot) % FRET_PATTERN.length],
      duration: QUARTER,
    });
  }
  return { clef: 'tab', voices: [{ notes }] };
}

export function buildStressDocument(): TabDocument {
  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    tracks: [
      {
        id: 'stress-guitar',
        name: 'Stress (200 measures)',
        instrument: {
          kind: 'fretted',
          instrumentId: 'guitar',
          tuning: {
            strings: [40, 45, 50, 55, 59, 64],
            names: ['E', 'A', 'D', 'G', 'B', 'e'],
          },
        },
        connected: true,
        measures: Array.from(
          { length: STRESS_MEASURE_COUNT },
          (_unused, measureIndex) => buildStressMeasure(measureIndex),
        ),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// P3.8 multi-track variant — the NFR-2 re-check document (06 P3.8:
// "performance re-check on a large multi-track song").
// ---------------------------------------------------------------------------

/** The P3.4 mixed-instrument shapes, scaled to the NFR-2 measure count.
 *  Tuning/course/drone fields mirror the registry presets (guitar.ts,
 *  mandolin.ts, banjo.ts) — the layout engine must see the real
 *  instrument geometry (string counts, course grouping, drone). */
interface MultiTrackShape {
  readonly id: string;
  readonly name: string;
  readonly instrument: FrettedInstrumentRef;
  /** Phase offset so the tracks are not identical cycles. */
  readonly phase: number;
}

const MULTI_TRACK_SHAPES: readonly MultiTrackShape[] = [
  {
    id: 'stress-guitar',
    name: 'Stress guitar (200 measures)',
    instrument: {
      kind: 'fretted',
      instrumentId: 'guitar',
      tuning: {
        strings: [40, 45, 50, 55, 59, 64],
        names: ['E', 'A', 'D', 'G', 'B', 'e'],
      },
    },
    phase: 0,
  },
  {
    id: 'stress-mandolin',
    name: 'Stress mandolin (200 measures)',
    instrument: {
      kind: 'fretted',
      instrumentId: 'mandolin',
      tuning: {
        strings: [55, 55, 62, 62, 69, 69, 76, 76],
        names: ['G', 'G', 'D', 'D', 'A', 'A', 'E', 'E'],
      },
      courses: 4,
    },
    phase: 1,
  },
  {
    id: 'stress-banjo',
    name: 'Stress banjo (200 measures)',
    instrument: {
      kind: 'fretted',
      instrumentId: 'banjo',
      tuning: {
        strings: [50, 55, 59, 62, 67],
        names: ['D', 'G', 'B', 'D', 'g'],
      },
      courses: 2,
      // Drone = last index (FR-8.2.2; notes §8/§10 pin).
      droneString: 4,
    },
    phase: 2,
  },
];

function buildMultiTrackMeasure(
  shape: MultiTrackShape,
  measureIndex: number,
): Measure {
  // The shapes' tunings carry 5–8 strings by construction; no guard.
  const stringCount = shape.instrument.tuning.strings.length;
  const notes: Note[] = [];
  for (let slot = 0; slot < 4; slot += 1) {
    const phase = measureIndex + slot + shape.phase;
    notes.push({
      // Cycle the track's OWN string count (6/8/5), phase-offset per
      // track so the three lines are not identical patterns.
      string: phase % stringCount,
      fret: FRET_PATTERN[(phase * 2) % FRET_PATTERN.length],
      duration: QUARTER,
    });
  }
  return { clef: 'tab', voices: [{ notes }] };
}

export function buildMultiTrackStressDocument(): TabDocument {
  const tracks: Track[] = MULTI_TRACK_SHAPES.map((shape) => ({
    id: shape.id,
    name: shape.name,
    instrument: shape.instrument,
    connected: true,
    measures: Array.from(
      { length: STRESS_MEASURE_COUNT },
      (_unused, measureIndex) => buildMultiTrackMeasure(shape, measureIndex),
    ),
  }));
  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    tracks,
  };
}
