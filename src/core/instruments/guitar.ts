/**
 * Guitar instrument definition + tuning presets (P1.2, 05 FR-8.1.2).
 *
 * Internal string order is 0-based low→high: internal 0 = 6th string
 * (low E) … 5 = 1st string (high E; tab top line; UI string 1) — 03
 * §Notes on fidelity. Preset pitches are pinned per FR-8.1.2.
 */

import type { FrettedInstrumentDefinition } from './types';

export const guitarInstrument: FrettedInstrumentDefinition = {
  kind: 'fretted',
  id: 'guitar',
  name: 'Guitar',
  defaultPresetId: 'standard-e',
  presets: [
    {
      id: 'standard-e',
      name: 'Standard E',
      // E2 A2 D3 G3 B3 E4
      tuning: {
        strings: [40, 45, 50, 55, 59, 64],
        // Review round 76dcb75: the high string rides the chord-book
        // convention (lowercase e) — the seed song and every other
        // names source agree; the uppercase E was the outlier.
        names: ['E', 'A', 'D', 'G', 'B', 'e'],
      },
    },
    {
      id: 'drop-d',
      name: 'Drop D',
      // D2 A2 D3 G3 B3 E4
      tuning: {
        strings: [38, 45, 50, 55, 59, 64],
        names: ['D', 'A', 'D', 'G', 'B', 'E'],
      },
    },
    {
      id: 'half-step-down',
      name: 'Half-Step Down (Eb)',
      // Eb2 Ab2 Db2 Gb2 Bb2 Eb3
      tuning: {
        strings: [39, 44, 49, 54, 58, 63],
        names: ['Eb', 'Ab', 'Db', 'Gb', 'Bb', 'Eb'],
      },
    },
    {
      id: 'dadgad',
      name: 'DADGAD',
      // D2 A2 D3 G3 A3 D4
      tuning: {
        strings: [38, 45, 50, 55, 57, 62],
        names: ['D', 'A', 'D', 'G', 'A', 'D'],
      },
    },
    {
      id: 'open-g',
      name: 'Open G',
      // D2 G2 D3 G3 B3 D4 — standard E with 6th E→D, 5th A→G, 1st E→D
      // (the canonical derivation; higher-octave Open G variants are not
      // pinned in FR-8.1.2).
      tuning: {
        strings: [38, 43, 50, 55, 59, 62],
        names: ['D', 'G', 'D', 'G', 'B', 'D'],
      },
    },
  ],
};
