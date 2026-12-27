/**
 * Tie pairing (P1.5 support; FR-12.5.4 / FR-3.4.2).
 *
 * A tie is drawn as an arc joining the tied notes (FR-12.5.4). The
 * model carries the flags (`Note.tie.starts` / `.stops`); pairing them
 * into draw-able pairs is pure geometry logic, so it lives here in
 * core — headless-testable, no DOM.
 *
 * P5.9 (06 §P5.9): a tie joins SAME-PITCH SAME-STRING notes — the
 * pairing refuses a starts/stops pair on different strings or frets
 * (hand-edited or corrupt data: the arc would claim a tie the model
 * cannot mean — one string has one pitch per fret). The tie-entry UX
 * (editorStore tie actions) only ever mints same-pitch pairs; the
 * guard keeps the renderer honest about everything else.
 *
 * v1 scope (documented): pairs are matched within one measure and
 * only when the tie-start note is immediately followed by its
 * tie-stop note (the model validation, P1.1, already rejects
 * starts+stops on one note and stops on a voice's first note). A tie
 * crossing a system break is NOT drawn (both endpoints must live in
 * the same laid-out measure) — a visual limitation of P1, noted for
 * the P3 notation pass.
 */

import { isRest } from '../model/notes';
import type { LaidOutNote } from './types';

/** Index pairs [from, to] into the input array: `from` starts the tie,
 *  `to` ends it.
 *
 * ⚠ KNOWN DEBT (P1 review item 6): model validation (validate.ts)
 * rejects `stops` on a voice's FIRST note, so a *valid* document can
 * never carry a cross-measure tie — yet real TEF files are full of
 * them (a tie starting on the last note of measure N and stopping on
 * the first note of measure N+1). The P2.6 TEF importer must decide
 * IN WRITING, before it lands, whether to relax validation to allow
 * cross-measure ties or to drop them at import. Until that decision,
 * imported cross-measure ties either fail validation or vanish
 * silently — and this pairing never sees them (it only pairs within
 * one laid-out measure anyway). */
export function findTiePairs(
  notes: readonly LaidOutNote[],
): readonly (readonly [number, number])[] {
  const pairs: (readonly [number, number])[] = [];
  for (let i = 0; i < notes.length - 1; i += 1) {
    const current = notes[i];
    const next = notes[i + 1];
    if (
      !current.isRest &&
      !next.isRest &&
      current.note.tie?.starts === true &&
      next.note.tie?.stops === true &&
      // P5.9: same-pitch same-string only — one string has one pitch
      // per fret, so string+fret equality IS the pitch equality.
      current.note.string === next.note.string &&
      current.note.fret === next.note.fret
    ) {
      pairs.push([i, i + 1]);
    }
  }
  return pairs;
}

/** True when a note carries a rest flag — re-exported convenience for
 *  renderers that should not reach into model internals. */
export { isRest };
