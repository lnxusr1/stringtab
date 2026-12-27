/**
 * Auxiliary keyboard layer unit tests — the Escape role ladder
 * (OWNER ITEM 2; specs/05 FR-12.8.3) and the digit fast-entry
 * routing (owner report; specs/05 FR-3.2.1).
 *
 * The ladder is a PURE function of the store state (escapeRoleFor),
 * so the hide/show state machine is pinned headlessly: the armed
 * chord claims Escape first, a live pointer gesture (marquee or move
 * — the canvas sets the stand-down flag at both activations) stands
 * the hide down, and everything else falls through to the chrome
 * hide. The dialog/menu/text-editor precedence is structural (their
 * capture-phase listeners + stopPropagation claim the keypress before
 * this layer ever runs) and pinned e2e (editor.spec.ts — the menu
 * precedence case); Escape-while-hidden's no-op lives in the store's
 * hideActiveChrome (editorStore.test.ts).
 *
 * The digit routing (digitEntryTargetFor / routeDigitEntry) is pure
 * in the same way — the keyboard layer and the fret pad share it — so
 * the routing matrix is pinned headlessly: selected → set-fret; bare
 * cursor → insertNoteAtCursor WITH the fret; neither → nothing.
 * The insert family's GATES live in the store action (honest refusal
 * — the key/pad tap does nothing on refusal); the occupied-gate
 * refusal is pinned against a REAL store here, the occupied/refusal
 * UX against the live DOM e2e (editor.spec.ts).
 */

import { describe, expect, it, vi } from 'vitest';
import {
  createEditorStore,
  selectedTrackOf,
  type NoteSelection,
} from '../state/editorStore';
import { firstVoiceNotes } from '../../core/edit/operations';
import type { CellPosition } from '../edit/interaction';
import {
  digitEntryTargetFor,
  escapeRoleFor,
  routeDigitEntry,
} from './useEditorKeyboardShortcuts';

describe('escapeRoleFor (owner item 2 — the Escape role ladder)', () => {
  it('the armed chord-library symbol claims Escape first (P3.3)', () => {
    // GIVEN a library symbol armed while nothing else is live:
    const state = {
      armedChordSymbol: 'C',
      selectionRangeGestureActive: false,
    };

    // WHEN Escape is pressed,
    const role = escapeRoleFor(state);

    // THEN the arm cancels — cancelling the arm must NOT also hide
    // the chrome (the two roles never stack on one keypress).
    expect(role).toBe('disarm-chord');
  });

  it('a live pointer gesture stands the hide down (the gesture owns the screen — marquee OR move)', () => {
    // GIVEN a pointer gesture in flight (no chord armed — the flag
    // rides the marquee rect AND the move drag since the review
    // round: Escape mid-move used to fire the hide the drop's
    // suppressed click could not re-show):
    const state = {
      armedChordSymbol: null,
      selectionRangeGestureActive: true,
    };

    // WHEN Escape is pressed mid-gesture,
    const role = escapeRoleFor(state);

    // THEN nothing happens — the hide is the RESTING role; a live
    // gesture's rect/ghost is the feedback on screen and dismissing
    // the chrome mid-gesture would fight it.
    expect(role).toBe('none');
  });

  it('the armed chord still wins over a live gesture (the ladder order)', () => {
    // GIVEN both claims at once (defensive — the UI cannot arm a
    // chord mid-marquee, but the ladder must not guess):
    const state = {
      armedChordSymbol: 'Am',
      selectionRangeGestureActive: true,
    };

    // THEN the arm's claim is the FIRST rung — disarm, no hide.
    expect(escapeRoleFor(state)).toBe('disarm-chord');
  });

  it('the resting state falls through to the chrome hide (the fallback role)', () => {
    // GIVEN nothing claimed (no chord armed, no gesture live):
    const state = {
      armedChordSymbol: null,
      selectionRangeGestureActive: false,
    };

    // WHEN Escape is pressed,
    // THEN the FALLBACK role hides the active-state chrome (the
    // selection highlight box + the edit-cursor marker).
    expect(escapeRoleFor(state)).toBe('hide-chrome');
  });
});

describe('digitEntryTargetFor (owner report — the digit fast entry)', () => {
  it('a selected note claims the digit — set its fret (the original behavior, unchanged)', () => {
    // GIVEN a single note selected (the cursor is irrelevant — the
    // selection wins the ladder):
    const state = {
      selection: { measureIndex: 0, noteIndex: 0 } satisfies NoteSelection,
      editCursor: {
        measureIndex: 0,
        slotOffset: 0,
        stringIndex: 5,
      } satisfies CellPosition,
    };

    // THEN the digit sets the selected note's fret — the insert path
    // never fires over a live selection.
    expect(digitEntryTargetFor(state)).toBe('set-selected-fret');
  });

  it('no selection but the cursor on a cell — the digit inserts at the cursor cell', () => {
    // GIVEN the bare-cursor posture (an arrow/click landing on an
    // EMPTY cell clears the single-note selection — owner item 3):
    const state = {
      selection: null,
      editCursor: {
        measureIndex: 4,
        slotOffset: 8,
        stringIndex: 2,
      } satisfies CellPosition,
    };

    // THEN the digit routes to the insert family at the cursor cell
    // (the gates live in the action — this pin is the ROUTING).
    expect(digitEntryTargetFor(state)).toBe('insert-at-cursor');
  });

  it('neither a selection nor a cursor — nothing is targeted (no-op)', () => {
    // GIVEN a fresh document's posture (no selection, no cursor —
    // the pre-first-interaction state):
    const state = { selection: null, editCursor: null };

    // THEN the digit is a no-op — there is nothing honest to act on.
    expect(digitEntryTargetFor(state)).toBe('no-op');
  });
});

describe('routeDigitEntry (the shared dispatch — keyboard + pad)', () => {
  /** A structural fake of the routing slice — the spies answer
   *  WHICH action the digit reached (the router's only job). */
  function routingSpyStore(
    overrides: {
      readonly selection?: NoteSelection | null;
      readonly editCursor?: CellPosition | null;
    } = {},
  ) {
    return {
      selection: overrides.selection ?? null,
      editCursor: overrides.editCursor ?? null,
      setSelectedNoteFret: vi.fn(),
      insertNoteAtCursor: vi.fn(),
    };
  }

  it('a selected note routes the digit to set-fret WITH the fret — nothing inserts', () => {
    // GIVEN a selection (the cursor is irrelevant — the selection
    // wins the ladder):
    const store = routingSpyStore({
      selection: { measureIndex: 0, noteIndex: 2 },
    });

    // WHEN the digit 7 is routed,
    routeDigitEntry(store, 7);

    // THEN the fret is set on the selection (the pre-existing
    // behavior, verbatim),
    expect(store.setSelectedNoteFret).toHaveBeenCalledWith(7);
    // AND nothing inserts (the selected-note path never inserts).
    expect(store.insertNoteAtCursor).not.toHaveBeenCalled();
  });

  it('no selection but a cursor — insertNoteAtCursor is called WITH the fret', () => {
    // GIVEN the bare-cursor posture:
    const store = routingSpyStore({
      editCursor: { measureIndex: 4, slotOffset: 8, stringIndex: 2 },
    });

    // WHEN the digit 3 is routed,
    routeDigitEntry(store, 3);

    // THEN the insert family receives the DIGIT's fret (the owner's
    // fast entry: type a spot's number, get that fret there),
    expect(store.insertNoteAtCursor).toHaveBeenCalledWith(3);
    // AND no set-fret fires (nothing is selected to edit).
    expect(store.setSelectedNoteFret).not.toHaveBeenCalled();
  });

  it('neither selection nor cursor — no action is called at all', () => {
    // GIVEN the untargeted posture:
    const store = routingSpyStore();

    // WHEN a digit is routed,
    routeDigitEntry(store, 3);

    // THEN NOTHING happens — the honest no-op.
    expect(store.setSelectedNoteFret).not.toHaveBeenCalled();
    expect(store.insertNoteAtCursor).not.toHaveBeenCalled();
  });

  it("the insert family's gates refuse honestly — an occupied cursor cell + a digit changes NOTHING", () => {
    // GIVEN a REAL store with the cursor on m0n0's cell (string 5,
    // onset 0 — OCCUPIED) and NO selection (the toggle-off posture:
    // the cursor sits on a note nobody selected — the state the
    // ctrl+click e2e pin drives):
    const store = createEditorStore();
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 0, stringIndex: 5 });
    expect(store.getState().selection).toBeNull();

    // WHEN the digit 3 is routed,
    routeDigitEntry(store.getState(), 3);

    // THEN the occupancy gate refuses: no note appears, the existing
    // note's fret stands, and the refusal minted no undo entry (the
    // rest-at-onset and capacity gates ride the SAME honest refusal
    // in the action — one pin per gate family is the suite's bar).
    const notes = firstVoiceNotes(
      selectedTrackOf(store.getState()).measures[0],
    );
    expect(notes).toHaveLength(4);
    expect(notes[0].fret).toBe(0);
    expect(store.getState().canUndo).toBe(false);
  });
});
