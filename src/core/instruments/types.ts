/**
 * Instrument registry types (P1.2; 02 §Instrument abstraction, 05 FR-8.1.x).
 *
 * Registry-driven: each instrument provides tuning presets, string/course
 * layout and rendering/encoding rules. Adding a new instrument MUST NOT
 * require changes to the editor core — only a new registry entry.
 */

import type { FrettedInstrumentRef, Tuning } from '../model/types';

/**
 * Instrument kinds (02). Only `fretted` is in scope for v1; `keyboard` is
 * the reserved extension point (piano removed in v0.11 — 05 F8.3). The
 * union exists so consumers can dispatch on kind today and grow the set
 * without a type migration.
 */
export type InstrumentKind = 'fretted' | 'keyboard';

/**
 * A tuning preset (05 FR-8.1.2): pinned strings + course/drone layout.
 *
 * `courses` groups string indices for display and entry (FR-8.2.1);
 * courses are ordered low→high, and each course lists its member string
 * indices with the LOWER string of the course first. The drone string of
 * a course-grouped instrument is never a course member (FR-8.2.2).
 *
 * ⚠ CONSEQUENCE (P1 review item 1): `tuning.strings` of a course
 * instrument is COURSE-ORDERED, not globally low→high by pitch — e.g.
 * the mandolin octave preset stores [55, 67, 62, 74, 69, 81, 76, 88]
 * (G3 G4 D4 D5 A4 A5 E5 E6): index 1 (G4) sits above index 2 (D4).
 * P1.4 layout and P2.6 course expansion MUST NOT assume monotonic pitch
 * for course instruments; use `courses`, never raw index order.
 */
export interface TuningPreset {
  /** Unique within the instrument, e.g. "standard-e". */
  readonly id: string;
  /** Display name, e.g. "Standard E". */
  readonly name: string;
  /** Pinned semitone (MIDI) values. Low→high for non-course
   *  instruments (the documented reentrant exception: standard
   *  ukulele gCEA — see the `Tuning` doc in core/model/types.ts);
   *  course-ordered (lower string of each course first) —
   *  NOT guaranteed monotonic by pitch — for course instruments (see
   *  the interface doc and model `Tuning`). */
  readonly tuning: Tuning;
  /** Course grouping (mandolin/banjo); absent = every string is its own line. */
  readonly courses?: readonly (readonly number[])[];
  /** 0-based internal index of the drone string (banjo Open G). Pinned:
   *  the drone sorts above the long strings by open pitch and is the last
   *  index in both the internal and TEF conventions (notes §8/§10). */
  readonly droneStringIndex?: number;
}

/** Fretted instrument definition (02 `InstrumentDefinition`, fretted kind). */
export interface FrettedInstrumentDefinition {
  readonly kind: 'fretted';
  /** Registry key, e.g. "guitar", "banjo". */
  readonly id: string;
  /** Display name, e.g. "Banjo". */
  readonly name: string;
  /** Tuning presets; the phase-exit bar is ≥2 per instrument (06 P1). */
  readonly presets: readonly TuningPreset[];
  /** Preset applied when creating a song without an explicit choice
   *  (FR-3.1.1); must be one of `presets`. */
  readonly defaultPresetId: string;
}

export type InstrumentDefinition = FrettedInstrumentDefinition;

export function isFrettedInstrument(
  definition: InstrumentDefinition,
): definition is FrettedInstrumentDefinition {
  return definition.kind === 'fretted';
}

/**
 * Build a 03-shaped `InstrumentRef` from a registry definition + preset.
 * Derives the ref's `courses` count and `droneString` index from the
 * preset so tracks never carry hand-mixed registry data.
 *
 * The tuning is a STRUCTURAL COPY of the preset's — never an alias
 * (review round: the "buildInstrumentRef copies it" record — the
 * customInstrumentsStore / InstrumentInventoryDialog module docs, the
 * store test, the 05 F8.2 amendment — is only TRUE then): a live
 * track mutating its captured tuning in place must never reach
 * through to the registry object.
 *
 * @throws Error when `presetId` is not a preset of `definition`.
 */
export function buildInstrumentRef(
  definition: FrettedInstrumentDefinition,
  presetId: string,
  options: { capo?: number } = {},
): FrettedInstrumentRef {
  const preset = definition.presets.find(
    (candidate) => candidate.id === presetId,
  );
  if (!preset) {
    throw new Error(
      `buildInstrumentRef: instrument "${definition.id}" has no preset "${presetId}"`,
    );
  }
  const ref: FrettedInstrumentRef = {
    kind: 'fretted',
    instrumentId: definition.id,
    // Copy, don't alias: `Tuning` is two levels deep (strings +
    // optional names) and nothing below it is an object — these two
    // array copies sever every mutation path to the (deep-frozen)
    // registry object. An alias would pass the structural `toEqual`
    // pins but let a live track's in-place tuning edits poison the
    // preset for every future consumer.
    tuning: {
      strings: [...preset.tuning.strings],
      ...(preset.tuning.names !== undefined
        ? { names: [...preset.tuning.names] }
        : {}),
    },
    ...(preset.courses !== undefined ? { courses: preset.courses.length } : {}),
    ...(preset.droneStringIndex !== undefined
      ? { droneString: preset.droneStringIndex }
      : {}),
    ...(options.capo !== undefined ? { capo: options.capo } : {}),
  };
  return ref;
}
