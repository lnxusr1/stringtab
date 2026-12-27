/**
 * Auxiliary keyboard layer (P1.6; FR-3.2.4 navigation, FR-3.3.2
 * undo/redo shortcuts, FR-3.2.1 fret-digit typing).
 *
 * The v0.7 input decision is MOUSE-FIRST — the keyboard is a fast
 * auxiliary for power users and never required (FR-3.2.1). This hook
 * wires the auxiliary set only:
 *
 *  - Ctrl/Cmd+Z / Ctrl+Shift+Z / Ctrl+Y — undo/redo (FR-3.3.2),
 *  - Ctrl/Cmd+X/C/V — cut/copy/paste on the selection,
 *  - Delete/Backspace — delete the selected note,
 *  - P5.6 NAVIGATION REWORK (specs/06 §P5.6 — the owner's wording:
 *    "left-right to jump to next logical tick per the ruler and
 *    up/down to select different strings instead of jumping between
 *    existing notes (perhaps a ctrl+left/right to go to next note)"):
 *    ArrowLeft/Right move the CURSOR by the ruler's logical tick
 *    (one slot of the visible cell grid, bar lines crossed);
 *    ArrowUp/Down switch string at the current tick (landing on the
 *    note of that string if one exists, else a bare cursor — the
 *    cursor may sit on an empty cell); Ctrl/Cmd+Left/Right jump to
 *    the previous/next NOTE onset (across measures). The old
 *    note-to-note arrow walk is REPLACED; shift held rides the
 *    range-walk (the selection extends from the anchor instead of
 *    collapsing — ../edit/selection.ts owns the semantics),
 *  - Home/End — first/last note of the track (P5.6-routed through
 *    the cursor; the meaning is unchanged),
 *  - PageUp/PageDown — previous/next measure's first note
 *    (P5.6-routed through the cursor; the judgment call survives),
 *  - digits 0-9 — set the selected note's fret, or (owner report,
 *    the fast-entry lane) INSERT a note of that fret at the edit
 *    cursor's cell when nothing is selected (FR-3.2.1 auxiliary
 *    fret-digit typing; single digit replaces the fret — multi-digit
 *    entry waits for the P3 properties UI; the insert family's gates
 *    refuse honestly and the key does nothing on refusal),
 *  - Escape — the ROLE LADDER (owner item 2, specs/05 FR-12.8.3):
 *    cancel the armed chord-library symbol FIRST (P3.3 — the arm is a
 *    mode), else stand down for a live selection-range gesture, else
 *    the FALLBACK role hides the active-state chrome (the selection
 *    highlight box + the edit-cursor marker — "the active state's
 *    visible obviousness") while the selection/cursor STATE stands.
 *    Dialogs/menus/text editors claim the keypress BEFORE this layer
 *    (capture-phase useDismiss + the form-target exemption) — their
 *    roles are UNCHANGED. The old "Escape clears the selection" role
 *    is GONE: hiding is not deselecting (recorded).
 *
 * Form fields (input/select/textarea/contentEditable) are exempt —
 * FR-12.8.1 keeps them selectable and typable.
 */

import { useEffect } from 'preact/hooks';
import { editorStore, type NoteSelection } from '../state/editorStore';
import type { CellPosition } from '../edit/interaction';

/** Exported for reuse (P2.10): the shortcut-help trigger uses the
 *  SAME form-target exemption — "?" must not fire inside a text
 *  field (FR-12.8.1 keeps them selectable and typable). */
export function isFormTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  );
}

/** OWNER ITEM 2 (specs/05 FR-12.8.3): the Escape role ladder as a
 *  pure function of the store state — testable without a DOM:
 *  1. 'disarm-chord': the armed library symbol claims Escape FIRST
 *     (P3.3 — cancelling the arm must not also hide the chrome);
 *  2. 'none': a live pointer gesture (marquee OR move — the canvas
 *     sets the flag at BOTH activations; the review round extended
 *     the stand-down to the move drag) owns the screen — the hide
 *     stands down (the gesture's rect/ghost is the live feedback;
 *     dismissing the resting chrome mid-gesture would fight it);
 *  3. 'hide-chrome': the FALLBACK role — hide the active-state
 *     chrome (the selection highlight box + the edit-cursor marker).
 *     Dialogs/menus/text editors never reach this ladder: their
 *     capture-phase listeners (useDismiss) + stopPropagation claim
 *     the keypress first, and form-field targets are exempt above.
 *     Escape-while-hidden is the store's no-op (hideActiveChrome) —
 *     re-showing on Escape would fight the hide (recorded). */
export function escapeRoleFor(state: {
  readonly armedChordSymbol: string | null;
  readonly selectionRangeGestureActive: boolean;
}): 'disarm-chord' | 'none' | 'hide-chrome' {
  if (state.armedChordSymbol !== null) {
    return 'disarm-chord';
  }
  if (state.selectionRangeGestureActive) {
    return 'none';
  }
  return 'hide-chrome';
}

/** WHERE A SINGLE FRET DIGIT GOES (owner report, the fast-entry
 *  lane): "Now when I type a number via the keyboard it doesn't
 *  insert it into the field. That should still work, we just didn't
 *  want to add a '0' automatically when you mouse click into a
 *  spot." Before the click-targeting lane the digit path worked only
 *  because clicking auto-inserted a fret-0 note the digit then
 *  edited; with auto-insert gone, digits at an empty cursor cell hit
 *  "no selected note" and did nothing. The routing is a PURE function
 *  of the store state, shared by the keyboard layer and the touch pad
 *  (one routing answer, two surfaces):
 *  1. 'set-selected-fret': a single note IS selected — the digit
 *     replaces its fret (FR-3.2.1's original auxiliary behavior,
 *     UNCHANGED);
 *  2. 'insert-at-cursor': nothing selected but the edit cursor sits
 *     on a cell — the digit INSERTS a note of that fret at the
 *     cursor's cell, riding the insert family (insertNoteAtCursor).
 *     The gates stay the ACTION's (occupied / rest-at-onset /
 *     capacity / no-cursor refuse honestly there — the key and the
 *     pad tap simply do nothing on refusal; the measure menu's
 *     insert rows remain the gated/communicated surface);
 *  3. 'no-op': neither — nothing is targeted.
 *  The click-targeting amendment stands untouched: clicking still
 *  creates NOTHING — the digit inserts. PAD DECISION (recorded): the
 *  owner's report named the keyboard, but the pad shares the action
 *  family and the same "tap a spot, then tap a fret" muscle memory —
 *  it rides the same routing. */
export type DigitEntryTarget =
  'set-selected-fret' | 'insert-at-cursor' | 'no-op';

export function digitEntryTargetFor(state: {
  readonly selection: NoteSelection | null;
  readonly editCursor: CellPosition | null;
}): DigitEntryTarget {
  if (state.selection !== null) {
    return 'set-selected-fret';
  }
  if (state.editCursor !== null) {
    return 'insert-at-cursor';
  }
  return 'no-op';
}

/** The store slice the digit routing needs (structural — the real
 *  EditorState satisfies it, and a test fake can too). */
export interface DigitEntryStore {
  readonly selection: NoteSelection | null;
  readonly editCursor: CellPosition | null;
  setSelectedNoteFret(fret: number): void;
  insertNoteAtCursor(fret: number): void;
}

/** Dispatch ONE digit through the routing (the keyboard layer and
 *  the fret pad share it). 'no-op' calls NOTHING — the honest
 *  refusal of the insert family's gates is the action's job, not
 *  the router's: the router only answers WHERE the digit goes. */
export function routeDigitEntry(store: DigitEntryStore, digit: number): void {
  const target = digitEntryTargetFor(store);
  if (target === 'set-selected-fret') {
    store.setSelectedNoteFret(digit);
  } else if (target === 'insert-at-cursor') {
    store.insertNoteAtCursor(digit);
  }
}

export function useEditorKeyboardShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isFormTarget(event.target)) {
        return;
      }
      const store = editorStore.getState();
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key;

      if (mod && key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          store.redo();
        } else {
          store.undo();
        }
        return;
      }
      if (mod && key.toLowerCase() === 'y') {
        event.preventDefault();
        store.redo();
        return;
      }
      if (mod && key.toLowerCase() === 'x') {
        event.preventDefault();
        store.cutSelection();
        return;
      }
      if (mod && key.toLowerCase() === 'c') {
        event.preventDefault();
        store.copySelection();
        return;
      }
      if (mod && key.toLowerCase() === 'v') {
        event.preventDefault();
        store.pasteAtSelection();
        return;
      }

      // P5.6: ctrl/cmd+left/right jumps to the previous/next NOTE
      // onset (across measures) — the owner's explicit chord, handled
      // BEFORE the bare-key guard (Alt stays browser-owned:
      // back/forward history).
      if (
        mod &&
        !event.altKey &&
        (key === 'ArrowLeft' || key === 'ArrowRight')
      ) {
        event.preventDefault();
        store.jumpCursorToNote(key === 'ArrowRight' ? 1 : -1, event.shiftKey);
        return;
      }

      // Chunk-3 review: everything below is a BARE-key shortcut. Any
      // remaining modifier means the chord belongs to the browser or
      // the OS — Alt+Arrow is back/forward, Ctrl+digit switches tabs.
      // (Ctrl/Cmd+Arrow is OURS now — P5.6's note-onset jump, above;
      // Ctrl+digit still belongs to the browser.) Handling the rest
      // here would mutate the document AND fight the browser for the
      // same keypress.
      if (mod || event.altKey) {
        return;
      }

      switch (key) {
        case 'Delete':
        case 'Backspace':
          event.preventDefault();
          store.deleteSelectedNote();
          break;
        case 'ArrowLeft':
          event.preventDefault();
          // P5.6: the cursor steps by the ruler's logical tick (one
          // slot of the visible cell grid) — NOT note-to-note (the
          // old walk is replaced; the range-walk rides shift).
          store.stepCursorTick(-1, event.shiftKey);
          break;
        case 'ArrowRight':
          event.preventDefault();
          store.stepCursorTick(1, event.shiftKey);
          break;
        case 'ArrowUp':
          event.preventDefault();
          // P5.6: switch string at the current tick (+1 = toward the
          // TOP display line — the tab display's UP direction; the
          // walk rides display order, not pitch).
          store.stepCursorString(1, event.shiftKey);
          break;
        case 'ArrowDown':
          event.preventDefault();
          store.stepCursorString(-1, event.shiftKey);
          break;
        case 'Home':
          event.preventDefault();
          // Home/End keep their documented meaning (the track's
          // first/last note), P5.6-routed through the cursor.
          store.cursorToTrackEdge('first', event.shiftKey);
          break;
        case 'End':
          event.preventDefault();
          store.cursorToTrackEdge('last', event.shiftKey);
          break;
        case 'PageUp':
          event.preventDefault();
          store.stepCursorMeasure(-1);
          break;
        case 'PageDown':
          event.preventDefault();
          store.stepCursorMeasure(1);
          break;
        case 'Escape': {
          // OWNER ITEM 2 (FR-12.8.3): the role ladder — the armed
          // chord cancels FIRST (P3.3), a live selection-range
          // gesture stands the hide down, otherwise the FALLBACK
          // role hides the active-state chrome. Dialogs/menus/text
          // editors claimed the keypress before this layer (their
          // roles are UNCHANGED); the old selection-clearing role is
          // gone — hiding is not deselecting (the state stands).
          const role = escapeRoleFor(store);
          if (role === 'disarm-chord') {
            store.armChordSymbol(null);
          } else if (role === 'hide-chrome') {
            store.hideActiveChrome();
          }
          break;
        }
        default:
          if (/^[0-9]$/.test(key)) {
            // OWNER REPORT (the fast-entry lane): a digit SETS the
            // selected note's fret (the original FR-3.2.1 behavior);
            // with no selection it INSERTS a note of that fret at the
            // edit cursor's cell — the insert family's gates refuse
            // honestly and the key does nothing on refusal (the menu
            // rows stay the gated/communicated surface). Neither
            // targeted → no-op. UR-2 coalescing lives in the commands.
            routeDigitEntry(store, Number(key));
          }
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
