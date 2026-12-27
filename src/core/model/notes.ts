/** Note-level helpers for the fretted model (P1.1). */

import type { Note, Tuning } from './types';

/** A rest is a Note with `fret: -1`; its `string` value is ignored
 *  (03 §Notes on fidelity — the renderer draws a rest spanning the
 *  measure's strings/courses). */
export const REST_FRET = -1;

export function isRest(note: Note): boolean {
  return note.fret === REST_FRET;
}

/**
 * Sounding MIDI pitch of a fretted note: open-string pitch + fret.
 * NOTATION-LEVEL helper: deliberately capo-free (P0.2f display
 * convention — frets as written). Playback's sounding pitch does NOT
 * come from here: playback/timeline.ts transposes the open by the
 * track's capo (owner audit 2026-12-24) — do not grab this as a
 * playback-pitch source or the capo silently vanishes.
 * Returns `undefined` for rests (string ignored, no pitch) or out-of-range
 * string indices.
 *
 * Used by the registry tests for the pinned banjo drone equivalence
 * (notes §8: drone open ≡ 1st-string fret 5 in Open G).
 */
export function frettedNoteMidi(
  tuning: Tuning,
  note: Pick<Note, 'string' | 'fret'>,
): number | undefined {
  if (note.fret === REST_FRET) {
    return undefined;
  }
  const open = tuning.strings[note.string];
  if (open === undefined) {
    return undefined;
  }
  return open + note.fret;
}
