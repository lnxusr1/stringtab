/**
 * Fiddle instrument definition + tuning preset (P5.14, 05 FR-8.1.2
 * amendment).
 *
 * The violin family — called "fiddle" in the old-time/bluegrass idiom
 * this app's corpus lives in (the same instrument; the task line pins
 * "fiddle/violin (GDAE)"). Registry key `fiddle`, display name
 * "Fiddle".
 *
 * Standard GDAE: G3 D4 A4 E5 — the violin spacing, pitch-monotonic
 * low→high (non-course instrument; the Tuning contract holds).
 *
 * SINGLE-PRESET NOTE (recorded judgment): P5.14 pins ONE tuning for
 * the fiddle; no second fiddle scordatura is documented in the corpus
 * or the specs, and the repo's culture never invents preset values
 * (the banjo GDAE-variant precedent — a pitch would need owner
 * confirmation before it ships). The registry's "≥2 presets per
 * instrument" bar is the P1 exit bar for the v1 four; registry.test.ts
 * scopes it accordingly. A confirmed second tuning is a one-preset
 * addition.
 *
 * TEF resolution note (recorded limitation): the app-level import
 * resolver matches presets in REGISTRATION order, and the v1 four
 * register at module load — ahead of this app-boot-registered set.
 * A 4-string GDAE track's pitch multiset is identical to the banjo's
 * gdae-4-string preset, so GDAE 4-string imports resolve to BANJO
 * (the corpus's actual GDAE owner; "no corpus file has a GDAE banjo
 * tuning", but the preset is owner-pinned). core/tef is out of this
 * lane's scope — the FOLLOW-UP for that lane: disambiguate resolution
 * (or make the RT-2 property suite ambiguity-tolerant) so fiddle can
 * join the module-load registry set with identity-preserving
 * round-trips; the registration-posture reason is recorded in
 * registry.ts (BUILTIN_DEFINITIONS doc).
 */

import type { FrettedInstrumentDefinition } from './types';

export const fiddleInstrument: FrettedInstrumentDefinition = {
  kind: 'fretted',
  id: 'fiddle',
  name: 'Fiddle',
  defaultPresetId: 'standard-gdae',
  presets: [
    {
      id: 'standard-gdae',
      name: 'Standard GDAE',
      // G3 D4 A4 E5 — the violin spacing, monotonic low→high.
      tuning: { strings: [55, 62, 69, 76], names: ['G', 'D', 'A', 'E'] },
    },
  ],
};
