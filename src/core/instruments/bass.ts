/**
 * Bass guitar instrument definition + tuning presets (P1.2, 05 FR-8.1.2).
 *
 * Internal string order is 0-based low→high. Preset pitches pinned per
 * FR-8.1.2: 4-string Standard (E A D G), 5-string Standard (+low B),
 * 6-string Standard (+high C).
 */

import type { FrettedInstrumentDefinition } from './types';

export const bassInstrument: FrettedInstrumentDefinition = {
  kind: 'fretted',
  id: 'bass',
  name: 'Bass',
  defaultPresetId: '4-string-standard',
  presets: [
    {
      id: '4-string-standard',
      name: '4-String Standard',
      // E1 A1 D2 G2
      tuning: { strings: [28, 33, 38, 43], names: ['E', 'A', 'D', 'G'] },
    },
    {
      id: '5-string-standard',
      name: '5-String Standard',
      // B0 E1 A1 D2 G2
      tuning: {
        strings: [23, 28, 33, 38, 43],
        names: ['B', 'E', 'A', 'D', 'G'],
      },
    },
    {
      id: '6-string-standard',
      name: '6-String Standard',
      // B0 E1 A1 D2 G2 C3
      tuning: {
        strings: [23, 28, 33, 38, 43, 48],
        names: ['B', 'E', 'A', 'D', 'G', 'C'],
      },
    },
  ],
};
