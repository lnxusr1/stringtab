/**
 * Instrument resolution + tuning decode for TEF import (P2.6).
 *
 * Tuning bytes (both families): open pitch = 96 − byte − capo. The
 * reference reader refines the v3 formula exactly this way (notes §10/
 * §12, validated against 18 strings across 3 real tracks), and the same
 * capo-inflated encoding shows up in Family B (Man-NoPower's capo-3
 * guitar track decodes to standard E only with the capo term; see
 * tef-format-notes.md §15 for the evidence trail). The model stores
 * TRUE open pitches; capo stays a separate annotation (FR-8.1.4, notes
 * §11 as-written convention).
 *
 * String-index conventions (notes §8/§10): the FILE counts 0 = 1st
 * string (top tab line) counting down, drone last. The MODEL is
 * low→high by open pitch for non-course instruments and course-ordered
 * for course instruments, drone last. Long strings reverse between the
 * two conventions; the drone does not.
 *
 * Instrument identity: 05 FR-8.1.2 — "the registry keys on pitch-strings,
 * not labels". Resolution is a preset multiset match first; anything
 * else falls back to documented string-count/pitch-range heuristics
 * (with a warning — the corpus has custom tunings like Ban-
 * AngelineBaker's "Drop C" banjo and 4-string single-line mandolin
 * tracks that match no preset). Instrument NAMES are free text
 * (ANALYSIS.md) and are never used for resolution.
 */

import { listInstrumentDefinitions } from '../instruments/registry';
import type {
  FrettedInstrumentDefinition,
  TuningPreset,
} from '../instruments/types';
import { MAX_MIDI, MIN_MIDI } from '../model/pitch';
import type { FrettedInstrumentRef, Tuning } from '../model/types';
import { tefToInternalMapper } from './string-index';
import { TefFormatError } from './types';

/** Structure knowledge needed to map file string indices to model ones. */
export interface StringStructure {
  /** Drone string present (banjo): file index = last, model = last. */
  readonly drone: boolean;
  /** Course pairing count (mandolin/banjo); 0 = no courses. */
  readonly courseCount: number;
}

export interface ResolvedInstrument {
  readonly ref: FrettedInstrumentRef;
  /** Map a file-convention string index (0 = top line) to the model
   *  internal index for this track. */
  readonly tefToInternal: (tefIndex: number) => number;
  /** True when the tuning matched a registry preset exactly. */
  readonly presetMatched: boolean;
  /** Diagnostic text when resolution used fallback heuristics. */
  readonly warning?: string;
}

function sortedPitches(pitches: readonly number[]): number[] {
  return [...pitches].sort((a, b) => a - b);
}

function findPresetMatch(
  openPitchesTefOrder: readonly number[],
  stringCount: number,
): { definition: FrettedInstrumentDefinition; preset: TuningPreset } | null {
  const target = sortedPitches(openPitchesTefOrder);
  for (const definition of listInstrumentDefinitions()) {
    if (definition.kind !== 'fretted') {
      continue;
    }
    for (const preset of definition.presets) {
      if (
        preset.tuning.strings.length === stringCount &&
        sortedPitches(preset.tuning.strings).join(',') === target.join(',')
      ) {
        return { definition, preset };
      }
    }
  }
  return null;
}

/**
 * Documented fallback heuristics (warnings always accompany them):
 * string count first, pitch range to separate the high mandolin/banjo
 * registers from the low bass ones. The corpus pins every outcome
 * (golden tests); a file outside these shapes still imports — with a
 * warning — instead of failing, per IR-1 tolerance.
 */
function fallbackStructure(
  stringCount: number,
  openPitchesTefOrder: readonly number[],
): { instrumentId: string; structure: StringStructure; warning: string } {
  const highest = Math.max(...openPitchesTefOrder);
  const highRegister = highest >= 50; // D3 and up: mandolin/banjo territory
  if (stringCount === 5) {
    return highRegister
      ? {
          instrumentId: 'banjo',
          structure: { drone: true, courseCount: 2 },
          warning:
            'tuning matches no registry preset; resolved structurally as a 5-string banjo (drone last) — verify in the UI',
        }
      : {
          instrumentId: 'bass',
          structure: { drone: false, courseCount: 0 },
          warning:
            'tuning matches no registry preset; resolved structurally as a 5-string bass — verify in the UI',
        };
  }
  if (stringCount === 6) {
    return {
      instrumentId: 'guitar',
      structure: { drone: false, courseCount: 0 },
      warning:
        'tuning matches no registry preset; resolved structurally as a 6-string guitar — verify in the UI',
    };
  }
  if (stringCount === 8) {
    return {
      instrumentId: 'mandolin',
      structure: { drone: false, courseCount: 4 },
      warning:
        'tuning matches no registry preset; resolved structurally as an 8-string mandolin — verify in the UI',
    };
  }
  if (stringCount === 4) {
    return highRegister
      ? {
          instrumentId: 'mandolin',
          structure: { drone: false, courseCount: 0 },
          warning:
            'tuning matches no registry preset; resolved structurally as a 4-string mandolin (single strings) — verify in the UI',
        }
      : {
          instrumentId: 'bass',
          structure: { drone: false, courseCount: 0 },
          warning:
            'tuning matches no registry preset; resolved structurally as a 4-string bass — verify in the UI',
        };
  }
  return {
    instrumentId: 'guitar',
    structure: { drone: false, courseCount: 0 },
    warning: `tuning matches no registry preset and ${stringCount} strings is outside the structural heuristics; defaulted to guitar — verify in the UI`,
  };
}

/**
 * Build the file→model string-index mapper for a resolved structure.
 * Delegates to the shared mapping module (string-index.ts) so the
 * import direction and the P2.7 serializer's export direction are exact
 * inverses by construction — the mapper semantics (reversal, drone
 * fixed point, course-granularity caveat) are documented there.
 */
function buildMapper(
  stringCount: number,
  structure: StringStructure,
): (tefIndex: number) => number {
  return tefToInternalMapper(stringCount, structure);
}

/**
 * Resolve a track's tuning bytes + capo into a model InstrumentRef.
 *
 * @param tuningBytes file-convention tuning bytes (tab-line order,
 *   string 1 first; banjo drone last).
 * @param capo capo fret from the track block (0 = none).
 * @param trackLabel diagnostic label (track name/index) for warnings.
 * @param trackName the track name as written — used ONLY for the
 *   name-vs-resolution mismatch diagnostic (FR-8.1.2 keys on
 *   pitch-strings, never on labels; the name never changes the
 *   resolution, it just warns when it disagrees).
 *
 * @throws TefFormatError when a tuning byte yields an out-of-MIDI-range
 *   open pitch (corrupt tuning — IR-3).
 */
export function resolveTrackInstrument(
  tuningBytes: readonly number[],
  capo: number,
  trackLabel: string,
  trackName = '',
): ResolvedInstrument {
  const stringCount = tuningBytes.length;
  if (stringCount === 0) {
    throw new TefFormatError(
      `track "${trackLabel}" declares 0 strings`,
      0,
      `track "${trackLabel}"`,
    );
  }
  const openPitches = tuningBytes.map((byte, index) => {
    const pitch = 96 - byte - capo;
    if (pitch < MIN_MIDI || pitch > MAX_MIDI) {
      throw new TefFormatError(
        `track "${trackLabel}" string ${index}: tuning byte ${byte} with capo ${capo} yields open pitch ${pitch}, outside MIDI range ${MIN_MIDI}..${MAX_MIDI}`,
        0,
        `track "${trackLabel}", string ${index}`,
      );
    }
    return pitch;
  });

  const match = findPresetMatch(openPitches, stringCount);
  let instrumentId: string;
  let structure: StringStructure;
  let presetMatched = false;
  let warning: string | undefined;
  let tuning: Tuning;
  let preset: TuningPreset | undefined;

  if (match) {
    presetMatched = true;
    instrumentId = match.definition.id;
    preset = match.preset;
    structure = {
      drone: preset.droneStringIndex !== undefined,
      courseCount: preset.courses?.length ?? 0,
    };
  } else {
    const fallback = fallbackStructure(stringCount, openPitches);
    instrumentId = fallback.instrumentId;
    structure = fallback.structure;
    warning = `${trackLabel}: ${fallback.warning}`;
  }

  const tefToInternal = buildMapper(stringCount, structure);
  // Reorder file-convention pitches into model internal order.
  const ordered = new Array<number>(stringCount);
  for (let tefIndex = 0; tefIndex < stringCount; tefIndex++) {
    ordered[tefToInternal(tefIndex)] = openPitches[tefIndex];
  }

  if (preset) {
    const exact = preset.tuning.strings.every(
      (pitch, index) => pitch === ordered[index],
    );
    tuning = exact ? preset.tuning : { strings: ordered };
    if (!exact) {
      warning =
        `${trackLabel}: preset "${preset.id}" pitch multiset matched but the ` +
        `file→model string mapping disagrees with the preset ordering — ` +
        `imported with the decoded mapping; verify in the UI`;
    }
  } else {
    tuning = { strings: ordered };
  }

  const ref: FrettedInstrumentRef = {
    kind: 'fretted',
    instrumentId,
    tuning,
    ...(capo > 0 ? { capo } : {}),
    ...(structure.courseCount > 0 ? { courses: structure.courseCount } : {}),
    ...(structure.drone ? { droneString: stringCount - 1 } : {}),
  };

  // Name-vs-resolution diagnostic: the name is never used to resolve
  // (FR-8.1.2 keys on pitch-strings), but when it names a DIFFERENT
  // registered instrument, say so — the corpus has "Mandolin Solo"
  // tracks whose GDAE 4-string tuning matches the banjo preset exactly
  // (tef-format-notes.md §15 residual).
  let mismatchWarning = warning;
  const lowered = trackName.toLowerCase();
  for (const definition of listInstrumentDefinitions()) {
    const mentions =
      lowered.includes(definition.id) ||
      lowered.includes(definition.name.toLowerCase());
    if (mentions && definition.id !== instrumentId) {
      const note =
        `track name suggests "${definition.id}" but the tuning matched ` +
        `"${instrumentId}" — registry keys on pitch-strings (FR-8.1.2); ` +
        `verify in the UI`;
      mismatchWarning = mismatchWarning ? `${mismatchWarning}; ${note}` : note;
    }
  }

  return { ref, tefToInternal, presetMatched, warning: mismatchWarning };
}
