/**
 * Dobro (resonator guitar) instrument definition + tuning presets
 * (owner decision — roster lane; 05 FR-8.1.2 amendment, 06 ledger).
 *
 * Owner report (verbatim): "Should we add the dobro as a standard
 * instrument and drop the 12-string guitar from that list?" — YES to
 * both (agent analysis endorsed); the 12-string's knowledge is
 * PRESERVED as custom-reproduction recipes in the 06 ledger (its
 * module + registry entry + profile are gone — the tunings are not).
 *
 * SIX SINGLE STRINGS, NO COURSES: a dobro is played as six individual
 * strings (slide/tone-bar or finger style) — unlike the mandolin/banjo
 * course instruments, there is no course pairing to store (the
 * `courses` field stays absent; every string is its own tab line).
 *
 * OCTAVE CONVENTION (guitar.ts/banjo.ts read): the D-centric
 * tunings take the guitar's octave placements — the 6th string at D2
 * (MIDI 38) and the 1st at D4 (MIDI 62), the same register guitar's
 * DADGAD/Open G occupy. Non-course instruments store low→high by open
 * pitch (the `Tuning` doc in core/model/types.ts) — both presets are
 * monotonic.
 *
 * PRESETS (the two resonator standards):
 *  - "Open G (DGDGBD)" — DEFAULT: D2 G2 D3 G3 B3 D4. The same pitch
 *    family as guitar's Open G preset (identical MIDI multiset — the
 *    registry keys on pitch-strings, not labels, 05 FR-8.1.2). TEF
 *    import consequence (recorded, core/tef posture): the resolver
 *    matches the FIRST registered preset, and guitar registers at
 *    module load (before this boot-time set) — an Open G 6-string TEF
 *    track resolves to guitar exactly as it did before this lane.
 *    Same first-match posture as the documented fiddle ↔ banjo
 *    GDAE collision (registry.ts BUILTIN_DEFINITIONS doc).
 *  - "Open D (DADF#AD)": D2 A2 D3 F#3 A3 D4 — the open-D resonator
 *    tuning on the guitar's DADGAD octave placements (the F#3 sits
 *    between D3 and A3, the one pitch that differs from DADGAD's G3).
 */

import type { FrettedInstrumentDefinition } from './types';

export const dobroInstrument: FrettedInstrumentDefinition = {
  kind: 'fretted',
  id: 'dobro',
  name: 'Dobro',
  defaultPresetId: 'open-g',
  presets: [
    {
      id: 'open-g',
      name: 'Open G (DGDGBD)',
      // D2 G2 D3 G3 B3 D4 — the resonator-standard Open G; identical
      // pitch multiset to guitar's Open G (see the module doc).
      tuning: {
        strings: [38, 43, 50, 55, 59, 62],
        names: ['D', 'G', 'D', 'G', 'B', 'D'],
      },
    },
    {
      id: 'open-d',
      name: 'Open D (DADF#AD)',
      // D2 A2 D3 F#3 A3 D4 — the guitar DADGAD octave placements
      // with G3 → F#3.
      tuning: {
        strings: [38, 45, 50, 54, 57, 62],
        names: ['D', 'A', 'D', 'F#', 'A', 'D'],
      },
    },
  ],
};
