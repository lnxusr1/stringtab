/**
 * Banjo instrument definition + tuning presets (P1.2, 05 FR-8.1.2,
 * FR-8.2.2; drone index pinned in specs/tef-format-notes.md §8/§10/§13).
 *
 * OPEN G (gDGBD) — the corpus-standard tuning, mandatory preset:
 *   Physical string / open / internal index (0-based, low→high by open
 *   pitch — this preset happens to be monotonic, but the course-ordered
 *   storage convention does not guarantee that; see the `Tuning` doc in
 *   core/model/types.ts) / UI string no. / tab line (top→bottom):
 *     4th  D3  idx 0  UI 4  4th line
 *     3rd  G3  idx 1  UI 3  3rd line
 *     2nd  B3  idx 2  UI 2  2nd line
 *     1st  D4  idx 3  UI 1  top line
 *     5th  g4  idx 4  UI 5  bottom line  ← drone
 *   The drone sorts above the long strings by open pitch and is the LAST
 *   index in both the internal and TEF conventions (notes §8/§10 — the TEF
 *   file convention counts 0 = 1st string down, drone last; long strings
 *   reverse between conventions, the drone does not).
 *
 *   Drone equivalence (notes §8, unit-testable invariant): drone open
 *   (g4, fret 0) ≡ 1st string fret 5 (D4 + 5 semitones = G4) ≡ 3rd string
 *   fret 12 (G3 + octave). Owner-confirmed in TablEdit: "a 0 on the 5th
 *   string matches a 5 on the first string in tone."
 *
 *   Courses (FR-8.2.1/FR-8.2.2): the 4 long strings group into 2 courses
 *   for display/entry — [4th, 3rd] and [2nd, 1st]; the drone is excluded
 *   from course grouping (it is not a course member; course-scoped edits
 *   never touch it — owner decision, notes §14).
 *
 * GDAE VARIANT — second preset (owner decision, round 13/C4). AMBIGUITY
 * FLAG (see P1.2 report): FR-8.1.2 says the variant's pitches would be
 * pinned from the WhenTheRoll decode, but the decode shows that file's
 * banjo track carries Open G tuning bytes (`22 25 29 2e 1d`) with "in
 * GDAE" as a text annotation only — and the same file's *mandolin* track
 * is the one actually tuned GDAE. No corpus file has a GDAE banjo tuning.
 * Pinned here as the 4-string GDAE (G3 D4 A4 E5 — the documented tenor/
 * violin spacing, the only non-invented GDAE banjo tuning); a 5-string
 * GDAE would require inventing a drone pitch and would contradict the
 * drone-last pin unless the drone sorts above every long string. Owner
 * may re-pin from TablEdit documentation; swapping pitches is a one-line
 * change. The 4-string entry is not required for the P1 demo bar (the
 * GDAE-variant carve-out alone satisfies it — FR-8.1.2).
 */

import type { FrettedInstrumentDefinition } from './types';

export const banjoInstrument: FrettedInstrumentDefinition = {
  kind: 'fretted',
  id: 'banjo',
  name: 'Banjo',
  defaultPresetId: 'open-g',
  presets: [
    {
      id: 'open-g',
      name: 'Open G (gDGBD)',
      // D3 G3 B3 D4 g4 — drone (g4) last, internal index 4.
      tuning: {
        strings: [50, 55, 59, 62, 67],
        names: ['D', 'G', 'B', 'D', 'g'],
      },
      // Long strings only; drone excluded (FR-8.2.2).
      courses: [
        [0, 1], // 4th (D3) + 3rd (G3)
        [2, 3], // 2nd (B3) + 1st (D4)
      ],
      droneStringIndex: 4,
    },
    {
      id: 'gdae-4-string',
      name: 'GDAE (4-String)',
      // G3 D4 A4 E5 — tenor/violin spacing; no drone, no courses.
      tuning: { strings: [55, 62, 69, 76], names: ['G', 'D', 'A', 'E'] },
    },
  ],
};
