/**
 * Per-string tuning editor rows (P5.15 extraction).
 *
 * The FR-8.1.3 custom-tuning editor UI, lifted out of the sidebar's
 * tuning dialog so BOTH surfaces share it (owner review: reuse the
 * existing editor — no second per-string picker): the sidebar's
 * "Custom… (edit tuning)" flow and the Manage Instruments
 * add/edit-custom-instrument form.
 *
 * Controlled component: the caller owns the strings state (the
 * sidebar dialog seeds from the track's tuning + carries the
 * migration gate; the inventory form seeds a sane default and carries
 * the instrument name). Validation rides the core contract
 * (custom-tuning.ts) — errors render inline here and the caller
 * re-computes them for its submit gating.
 */

import { MAX_MIDI, MIN_MIDI, midiToNoteName } from '../../core/model/pitch';
import {
  MAX_TUNING_STRINGS,
  validateCustomTuning,
} from '../../core/instruments/custom-tuning';

/** Display names for a strings list ("E", "A", …) — the octave digits
 *  dropped (the shared convention both editor callers use). */
export function deriveTuningNames(strings: readonly number[]): string[] {
  return strings.map((midi) => midiToNoteName(midi).replace(/\d/g, ''));
}

/** The MIDI picker vocabulary (constant — MIN..MAX is a fixed range). */
const MIDI_OPTIONS: number[] = [];
for (let midi = MIN_MIDI; midi <= MAX_MIDI; midi += 1) {
  MIDI_OPTIONS.push(midi);
}

export function TuningStringsEditor({
  strings,
  order,
  onStringsChange,
}: {
  readonly strings: readonly number[];
  /** Internal index per DISPLAY row (top→bottom = String 1..N).
   *  Owner ruling (2026-12-28): rows read in the canvas string order,
   *  so "String N" always means the Nth tab line (String 1 = top
   *  line). Existing tracks pass layoutStringOrder(...); a new custom
   *  instrument (no instrument yet) passes the reversed internal
   *  order. */
  readonly order?: readonly number[];
  readonly onStringsChange: (next: number[]) => void;
}) {
  const errors = validateCustomTuning({ strings });
  const rowOrder = order ?? strings.map((_unused, index) => index);

  const setString = (index: number, midi: number): void => {
    onStringsChange(strings.map((value, i) => (i === index ? midi : value)));
  };
  const changeCount = (delta: number): void => {
    const next = strings.length + delta;
    if (next < 1 || next > MAX_TUNING_STRINGS) {
      return;
    }
    if (delta < 0) {
      onStringsChange(strings.slice(0, next));
      return;
    }
    // Appending a string seeds it an octave under the highest current
    // string (a sane first guess the owner corrects) — the extraction
    // keeps the sidebar editor's original seeding behavior.
    const highest = Math.max(...strings);
    onStringsChange([...strings, Math.max(MIN_MIDI, highest - 12)]);
  };

  return (
    <>
      <div class="tuning-editor-strings">
        {rowOrder.map((stringIndex, row) => (
          <label class="auth-field" key={stringIndex}>
            <span class="auth-field-label">String {row + 1}</span>
            <select
              data-testid={`tuning-string-${row}`}
              aria-label={`String ${row + 1} open string`}
              value={strings[stringIndex]}
              onChange={(event) =>
                setString(
                  stringIndex,
                  Number((event.target as HTMLSelectElement).value),
                )
              }
            >
              {MIDI_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {midiToNoteName(option)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div class="prop-row">
        <span class="prop-key">Strings</span>
        <span class="track-row-actions">
          <button
            type="button"
            data-testid="tuning-strings-minus"
            title="Remove the last string"
            disabled={strings.length <= 1}
            onClick={() => changeCount(-1)}
          >
            −
          </button>
          <span>{strings.length}</span>
          <button
            type="button"
            data-testid="tuning-strings-plus"
            title="Add a string"
            disabled={strings.length >= MAX_TUNING_STRINGS}
            onClick={() => changeCount(1)}
          >
            +
          </button>
        </span>
      </div>
      {errors.map((error) => (
        <p class="auth-form-error" role="alert" key={error}>
          {error}
        </p>
      ))}
    </>
  );
}
