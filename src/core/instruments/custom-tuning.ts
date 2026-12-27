/**
 * Custom tuning editor data model (P1.2, 05 FR-8.1.3): per-string
 * semitone values for any fretted instrument.
 *
 * The editor UI (F12.3.2 "Custom…") collects one row per string; this
 * module is the data contract between that UI and the document model —
 * validation lives here so the UI never hand-rolls range checks.
 */

import { MAX_MIDI, MIN_MIDI } from '../model/pitch';
import type { Tuning } from '../model/types';

/** Practical upper bound on strings per instrument (extended-range
 *  instruments stay far below; the cap keeps the tuning editor sane). */
export const MAX_TUNING_STRINGS = 16;

/** Raw input shape collected by the custom-tuning editor. */
export interface CustomTuningInput {
  /** Per-string MIDI pitch values — low→high for non-course
   *  instruments, course-ordered (lower string of each course first)
   *  for course instruments; NOT guaranteed monotonic by pitch (see
   *  model `Tuning`). */
  readonly strings: readonly number[];
  /** Optional per-string display names ("E", "A", ...). */
  readonly names?: readonly string[];
}

/**
 * Validate a custom-tuning input; returns one message per violation
 * (empty list = valid). Checks: 1..{@link MAX_TUNING_STRINGS} strings,
 * integer MIDI values in {@link MIN_MIDI}..{@link MAX_MIDI}, and names
 * length/emptiness when provided.
 */
export function validateCustomTuning(input: CustomTuningInput): string[] {
  const errors: string[] = [];
  if (input.strings.length === 0) {
    errors.push('custom tuning needs at least one string');
  }
  if (input.strings.length > MAX_TUNING_STRINGS) {
    errors.push(
      `custom tuning has at most ${MAX_TUNING_STRINGS} strings (got ${input.strings.length})`,
    );
  }
  input.strings.forEach((semitone, index) => {
    if (!Number.isInteger(semitone)) {
      errors.push(`string ${index}: semitone ${semitone} is not an integer`);
    } else if (semitone < MIN_MIDI || semitone > MAX_MIDI) {
      errors.push(
        `string ${index}: semitone ${semitone} outside MIDI range ${MIN_MIDI}..${MAX_MIDI}`,
      );
    }
  });
  if (input.names !== undefined) {
    if (input.names.length !== input.strings.length) {
      errors.push(
        `names length ${input.names.length} does not match strings length ${input.strings.length}`,
      );
    }
    input.names.forEach((name, index) => {
      if (name.trim() === '') {
        errors.push(`string ${index}: name must not be empty`);
      }
    });
  }
  return errors;
}

/**
 * Build a {@link Tuning} from validated custom-tuning input.
 *
 * @throws RangeError when the input fails validation (message lists every
 *   violation).
 */
export function createCustomTuning(input: CustomTuningInput): Tuning {
  const errors = validateCustomTuning(input);
  if (errors.length > 0) {
    throw new RangeError(`invalid custom tuning: ${errors.join('; ')}`);
  }
  return {
    strings: [...input.strings],
    ...(input.names !== undefined ? { names: [...input.names] } : {}),
  };
}
