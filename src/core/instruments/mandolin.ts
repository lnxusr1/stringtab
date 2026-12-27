/**
 * Mandolin instrument definition + tuning presets (P1.2, 05 FR-8.1.2,
 * FR-8.2.1).
 *
 * Standard GDAE: 4 courses of 2 strings each. The internal model stores
 * individual strings (03 §Notes on fidelity — "the model stores individual
 * strings but the renderer/entry UI groups them into courses"); the course
 * pairing is pinned here and in `courses` below.
 *
 * COURSE PAIRING PIN (03 §Notes on fidelity; internal index 0-based and
 * COURSE-ORDERED — lower string of each course first — NOT monotonic by
 * open pitch; see the `Tuning` doc in core/model/types.ts):
 *   - internal 0 = 4th course (G): strings [0, 1]
 *   - internal 2 = 3rd course (D): strings [2, 3]
 *   - internal 4 = 2nd course (A): strings [4, 5]
 *   - internal 6 = 1st course (E): strings [6, 7] — top string, tab top
 *     line, UI course 1.
 * Course order in `courses` is low→high (course index 0 = 4th course),
 * matching 03's "internal 0 = 4th course (G) … 3 = 1st course (E)".
 *
 * Codec note: WhenTheRoll/Man-NoPower/tab-dooley store mandolin tracks as
 * 4 tuning bytes (one per course — e.g. WhenTheRoll `14 1b 22 29` =
 * E5 A4 D4 G3 in tab-line order), so the P2.6 importer must expand
 * course→string pairs using this pairing; the exporter contracts them.
 */

import type { FrettedInstrumentDefinition } from './types';

const STANDARD_GDAE_COURSES: readonly (readonly number[])[] = [
  [0, 1], // 4th course — lower string G3 (standard course pitch)
  [2, 3], // 3rd course — D4
  [4, 5], // 2nd course — A4
  [6, 7], // 1st course — E5 (top; UI course 1)
];

export const mandolinInstrument: FrettedInstrumentDefinition = {
  kind: 'fretted',
  id: 'mandolin',
  name: 'Mandolin',
  defaultPresetId: 'standard-gdae',
  presets: [
    {
      id: 'standard-gdae',
      name: 'Standard GDAE',
      // G3 G3 D4 D4 A4 A4 E5 E5 — unison course pairs (FR-8.1.2:
      // "each course pairs two strings, unison or octave").
      tuning: {
        strings: [55, 55, 62, 62, 69, 69, 76, 76],
        names: ['G', 'G', 'D', 'D', 'A', 'A', 'E', 'E'],
      },
      courses: STANDARD_GDAE_COURSES,
    },
    {
      id: 'octave-gdae',
      name: 'GDAE (Octave Courses)',
      // "Octave variants = octave-paired courses" (FR-8.1.2). Pin: each
      // course's lower string carries the standard course pitch and the
      // upper string an octave above (G3/G4, D4/D5, A4/A5, E5/E6), so the
      // standard pitches remain the floor of every course.
      tuning: {
        strings: [55, 67, 62, 74, 69, 81, 76, 88],
        names: ['G', 'G', 'D', 'D', 'A', 'A', 'E', 'E'],
      },
      courses: STANDARD_GDAE_COURSES,
    },
  ],
};
