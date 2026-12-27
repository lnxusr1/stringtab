/** MIDI pitch helpers for tunings and tests (P1.1/P1.2). */

const NOTE_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;

/** Lowest/highest MIDI pitch the model accepts (full MIDI range). */
export const MIN_MIDI = 0;
export const MAX_MIDI = 127;

/**
 * MIDI note number to scientific pitch name (C4 = 60 = middle C).
 * E2 = 40, g4 = 67, B0 = 23 (5-string bass low B).
 *
 * @throws RangeError for non-integer or out-of-range input.
 */
export function midiToNoteName(midi: number): string {
  if (!Number.isInteger(midi) || midi < MIN_MIDI || midi > MAX_MIDI) {
    throw new RangeError(
      `midiToNoteName: ${midi} is not an integer MIDI note in 0..127`,
    );
  }
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[midi % 12]}${octave}`;
}
