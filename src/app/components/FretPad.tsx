/**
 * On-screen fret pad (P3.6; FR-7.2 touch entry; 05 Q1 prototype).
 *
 * THE ERGONOMICS READ (05 Q1 pins the pass bar, not the geometry —
 * these are documented judgment calls):
 *  - Targets: 44×44 CSS px minimum (Apple HIG's touch-target floor;
 *    Material's 48dp is the stretch goal — at a 390px phone width
 *    seven 48px buttons plus gaps do NOT fit, seven 44px ones do, so
 *    44 is the honest floor at this width).
 *  - Layout: two static rows (frets 0–6, 7–12) — NO horizontal
 *    scroll: scrolling plus mis-taps is how notes land on the wrong
 *    fret, and the Q1 bar is "error-free". 0–12 covers the overwhelming
 *    majority of tab positions; the prototype cap is recorded, not
 *    spec'd. The two-static-rows guarantee holds at ≥ 364px viewport
 *    (7×44px targets + 6×6px gaps + 20px pad padding); below that —
 *    the 320px escape hatch (P3.6 review nit) — the row WRAPS
 *    (flex-wrap): every target stays reachable at the 44px floor.
 *    The recorded judgment targets 390px phones.
 *  - Placement: bottom dock (the thumb zone) between the canvas and
 *    the status bar; the phone-width chrome reflow keeps it visible.
 *  - Flow: the canvas tap TARGETS (owner item 1 — the cursor lands
 *    on the tapped cell, no note is created); the pad then acts on
 *    the target: with a note selected it edits that note's FRET;
 *    with NOTHING selected but the cursor on a cell, the fret tap
 *    INSERTS a note of that fret at the cursor cell (owner report,
 *    the fast-entry lane — the pad shares the keyboard digit's
 *    action family and the same "tap a spot, then tap a fret"
 *    muscle memory; one routing answer, two surfaces —
 *    useEditorKeyboardShortcuts' routeDigitEntry). One gesture per
 *    concern; no string picker duplicating the canvas. No selection
 *    AND no cursor → the buttons disable and the header says so; a
 *    gate refusal (occupied cell, rest-led onset, overfull measure)
 *    does NOTHING on the tap — the measure menu's insert rows
 *    remain the gated/communicated surface.
 *
 * Visibility is gated by the editor shell (phone width + the store's
 * fretPadVisible; auto-opened on entering the narrow breakpoint —
 * the prototype must be discoverable for the usability check).
 */

import { firstVoiceNotes } from '../../core/edit/operations';
import { editorStore, selectedTrackOf } from '../state/editorStore';
import { useEditorStore } from '../state/useEditorStore';
import {
  digitEntryTargetFor,
  routeDigitEntry,
} from './useEditorKeyboardShortcuts';

/** The prototype's fret cap (05 Q1 pins the pass bar, not the range). */
const FRET_ROWS: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4, 5, 6],
  [7, 8, 9, 10, 11, 12],
];

export function FretPad() {
  const selection = useEditorStore((s) => s.selection);
  const editCursor = useEditorStore((s) => s.editCursor);
  const track = useEditorStore(selectedTrackOf);

  // The routing the keyboard digits ride (one answer, two surfaces):
  // a selection edits the fret; a bare cursor INSERTS at its cell;
  // neither disables the pad.
  const target = digitEntryTargetFor({ selection, editCursor });

  // The selection's identity for the header (which string / which
  // note the fret buttons would edit) — pure reads of the store.
  let selectionLabel = 'Tap a slot or note on the score first';
  if (selection !== null) {
    const notes = firstVoiceNotes(track.measures[selection.measureIndex]);
    const note = notes[selection.noteIndex];
    const stringName =
      note !== undefined
        ? (track.instrument.tuning.names?.[note.string] ??
          `string ${note.string}`)
        : '—';
    selectionLabel =
      note !== undefined
        ? `m${selection.measureIndex + 1} · note ${selection.noteIndex + 1} · string ${stringName}`
        : selectionLabel;
  } else if (editCursor !== null) {
    // The fast entry (owner report — pad consistency): with nothing
    // selected, the fret tap inserts at the cursor's cell — the
    // header says so (the insert family's gates refuse honestly; the
    // tap does nothing on refusal).
    const stringName =
      track.instrument.tuning.names?.[editCursor.stringIndex] ??
      `string ${editCursor.stringIndex}`;
    selectionLabel = `cursor on m${editCursor.measureIndex + 1} · string ${stringName} — tap a fret to insert`;
  }

  return (
    <div class="fret-pad" data-zone="fretpad" data-testid="fret-pad">
      <div class="fret-pad-header">
        <span data-testid="fret-pad-selection">{selectionLabel}</span>
        <span class="fret-pad-hint">
          Fret pad — touch entry (FR-7.2, 05 Q1)
        </span>
      </div>
      <div class="fret-pad-rows">
        {FRET_ROWS.map((row, rowIndex) => (
          <div class="fret-pad-row" key={rowIndex}>
            {row.map((fret) => (
              <button
                key={fret}
                type="button"
                class="fret-pad-button"
                data-testid={`fret-pad-button-${fret}`}
                aria-label={
                  // Three postures, three honest names (review round):
                  // a disabled no-op button must not announce an action
                  // nothing can perform.
                  target === 'insert-at-cursor'
                    ? `Insert a note on fret ${fret} at the cursor cell`
                    : target === 'set-selected-fret'
                      ? `Set the selected note to fret ${fret}`
                      : 'Tap a slot or note first'
                }
                disabled={target === 'no-op'}
                onClick={() => routeDigitEntry(editorStore.getState(), fret)}
              >
                {fret}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
