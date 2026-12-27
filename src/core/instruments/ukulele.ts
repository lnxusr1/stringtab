/**
 * Ukulele instrument definition + tuning presets (P5.14, 05 FR-8.1.2
 * amendment).
 *
 * Internal string order is 0-based and follows the PHYSICAL string
 * order (4th → 1st), which is also the tab bottom→top order — the same
 * convention the guitar carries (internal 0 = bottom tab line).
 *
 * REENTRANT EXCEPTION (documented judgment, P5.14): the model's
 * `Tuning` doc pins non-course instruments low→high by open pitch.
 * Standard ukulele tuning gCEA is REENTRANT — the G course is tuned an
 * octave ABOVE the C course (G4 C4 E4 A4) — so the standard preset
 * deliberately breaks pitch monotonicity: [67, 60, 64, 69]. The model
 * stores what the instrument IS (fidelity over the monotonicity
 * convention, the course-instrument precedent); no consumer sorts by
 * pitch (layout/playback/TEF are index-driven), and the Tuning doc
 * amendment records the exception. The Low-G preset below is linear
 * (G3 C4 E4 A4) for players who want the ascending order.
 */

import type { FrettedInstrumentDefinition } from './types';

export const ukuleleInstrument: FrettedInstrumentDefinition = {
  kind: 'fretted',
  id: 'ukulele',
  name: 'Ukulele',
  defaultPresetId: 'standard-gcea',
  presets: [
    {
      id: 'standard-gcea',
      name: 'Standard GCEA (Reentrant)',
      // g4 C4 E4 A4 — the standard reentrant tuning: the G string is
      // tuned an octave above C (NOT pitch-monotonic; see module doc).
      // String order = physical/tab order: g C E A (bottom→top line).
      tuning: {
        strings: [67, 60, 64, 69],
        names: ['G', 'C', 'E', 'A'],
      },
    },
    {
      id: 'low-g',
      name: 'Low G (Linear)',
      // G3 C4 E4 A4 — the common linear variant: the G drops an octave
      // below C, so the strings ARE pitch-monotonic low→high.
      tuning: {
        strings: [55, 60, 64, 69],
        names: ['G', 'C', 'E', 'A'],
      },
    },
  ],
};
