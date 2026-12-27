/**
 * Editor store unit tests (P1.10/P1.6/P1.7).
 *
 * Covers: selection state transitions (click-select, arrow movement,
 * structural adjustment), placement rules (append-if-fits), paste
 * semantics (before-selection insert, cross-instrument string drop,
 * overflow refusal), measure insert/delete with selection adjustment,
 * undo/redo through the store, tempo coalescing, zoom clamping.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  TEMPO_MAX_BPM,
  TEMPO_MIN_BPM,
  TEMPO_RESET_BPM,
  TEMPO_STEP_BPM,
  ZOOM_STEPS,
  chordAtFor,
  createEditorStore,
  currentTempoBpm,
  currentZoom,
  cursorStringWalkOrder,
  effectiveKeyAt,
  findPresetIdForTuning,
  instrumentChangeImpact,
  keySignatureEventAt,
  restInsertBlockFor,
  selectedNoteOf,
  selectedTrackOf,
  timeSignatureChangeAt,
  type EditorState,
  normalizeOnsets,
  deriveDurations,
  canPasteIntoSelectionFor,
  canPasteIntoMeasureFor,
  canSetSelectedNoteDurationFor,
  canTieSelectedNoteForwardFor,
  pastePlanForSelection,
  pastePlanForMeasureEnd,
} from './editorStore';
import {
  firstVoiceNotes,
  findTrackById,
  measureUsedSlots,
} from '../../core/edit/operations';
import type {
  Note,
  TabDocument,
  Track,
  FrettedInstrumentRef,
} from '../../core/model/types';
import type { NoteDuration } from '../../core/model/duration';
import { computeSlotGrid, noteWidthInSlots } from '../../core/layout/grid';
import {
  deriveConsecutiveCourseGrouping,
  deriveStringLines,
} from '../../core/layout/strings';
import { banjoInstrument } from '../../core/instruments/banjo';
import { guitarInstrument } from '../../core/instruments/guitar';
import { mandolinInstrument } from '../../core/instruments/mandolin';
import { buildInstrumentRef } from '../../core/instruments/types';
import { NEW_SONG_TITLE } from './newSong';

type Store = ReturnType<typeof createEditorStore>;

function freshStore(options: { now?: () => number } = {}): Store {
  return createEditorStore(options);
}

function s(store: Store): EditorState {
  return store.getState();
}

function notesIn(store: Store, measureIndex: number) {
  return firstVoiceNotes(selectedTrackOf(s(store)).measures[measureIndex]);
}

/** The visible track's note key (the seed's single track). */
function keyOf(measureIndex: number, noteIndex: number) {
  return {
    trackId: 'seed-guitar',
    measureIndex,
    noteIndex,
  };
}

describe('initial state', () => {
  it('seeds the document, selection empty, zoom at 1x', () => {
    const state = s(freshStore());
    expect(state.document.tracks).toHaveLength(1);
    expect(state.selectedTrackId).toBe('seed-guitar');
    expect(state.selection).toBeNull();
    expect(state.clipboard).toBeNull();
    expect(currentZoom(state)).toBe(1);
    expect(currentTempoBpm(state)).toBe(120);
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);
    // FR-12.3.1: chord library collapsed by default.
    expect(state.openSections['chord-library']).toBe(false);
  });
});

describe('selection transitions', () => {
  it('selects a note and exposes it via selectedNoteOf', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 2 });
    const note = selectedNoteOf(s(store));
    expect(note).not.toBeNull();
    expect(note!.fret).toBe(0); // m0n2 seed fret
    expect(note!.string).toBe(3);
  });

  it('stepCursorTick walks the cell grid — the single-note selection FOLLOWS the cursor (owner item 3)', () => {
    const store = freshStore();
    // GIVEN the cursor defaulted to the selection head's cell
    // (m0n0: onset 0, string 5):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });

    // WHEN the cursor steps one tick (slot 1 — an EMPTY cell),
    store.getState().stepCursorTick(1, false);

    // THEN the cursor sits on the bare cell and the SINGLE-NOTE
    // selection CLEARS (owner item 3: the selection follows the
    // cursor — stepping off a note leaves nothing stranded on the
    // passed note; "I'm not sure that makes sense" was the old
    // stand-still posture's verdict).
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 1,
      stringIndex: 5,
    });
    expect(s(store).selection).toBeNull();
    expect(s(store).selectionKeys).toEqual([]);

    // AND WHEN a plain walk lands on a note's cell (onset AND string),
    // the selection BECOMES it (the selectOne posture — the follow
    // rule's other half: the note under the cursor IS the selection
    // while the cursor sits on it).
    store.getState().stepCursorTick(1, false); // slot 2 (empty — still cleared)
    store.getState().stepCursorTick(1, false); // slot 3
    store.getState().stepCursorTick(1, false); // slot 4, string 5: empty
    expect(s(store).selection).toBeNull();
    store.getState().stepCursorString(-1, false); // string 4 at slot 4 = m0n1
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 4,
      stringIndex: 4,
    });
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });

    // AND stepping OFF it again clears (the walk never leaves a
    // selection hanging on a note you passed).
    store.getState().stepCursorTick(1, false); // slot 5, string 4: empty
    expect(s(store).selection).toBeNull();
  });

  it('a MULTI-selection is NOT cursor-synced — empty landings leave it standing (boundary recorded)', () => {
    const store = freshStore();
    // GIVEN a two-note selection (the ctrl+click posture):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 0, noteIndex: 1 });
    expect(s(store).selectionKeys).toHaveLength(2);

    // WHEN the cursor walks onto an EMPTY cell,
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 2, stringIndex: 5 });
    store.getState().stepCursorTick(1, false); // slot 3 — empty

    // THEN the multi-selection STANDS (owner item 3's boundary: only
    // the SINGLE-note follow rule changes — a multi-set is not the
    // cursor's shadow).
    expect(s(store).selectionKeys).toHaveLength(2);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 0 });

    // AND a plain walk ONTO a note still collapses ANY set to that
    // one note (the selectOne posture is unchanged).
    store.getState().stepCursorTick(1, false); // slot 4, string 5: empty
    store.getState().stepCursorString(-1, false); // string 4 at slot 4 = m0n1
    expect(s(store).selectionKeys).toEqual([keyOf(0, 1)]);
  });

  it('stepCursorTick crosses bar lines in absolute slot space and clamps at the document walls', () => {
    const store = freshStore();
    // GIVEN the cursor on m0's last slot (capacity 16 per 4/4):
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 15, stringIndex: 0 });

    // WHEN it steps right, m1's first slot is the next tick —
    store.getState().stepCursorTick(1, false);
    expect(s(store).editCursor).toEqual({
      measureIndex: 1,
      slotOffset: 0,
      stringIndex: 0,
    });

    // AND the walls are walls, not steps: left of the document the
    // cursor stands.
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 0, stringIndex: 0 });
    store.getState().stepCursorTick(-1, false);
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 0,
      stringIndex: 0,
    });
  });

  it('stepCursorString switches string at the tick and clamps at the tuning edges', () => {
    const store = freshStore();
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 4, stringIndex: 4 });

    // Up = toward the TOP display line (guitar: reversed-internal display puts the high strings on top) (the tab display's UP direction —
    // display order is the reversed internal order).
    store.getState().stepCursorString(1, false);
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 4,
      stringIndex: 5,
    });

    // The clamp: above the high string the cursor stands.
    store.getState().stepCursorString(1, false);
    expect(s(store).editCursor?.stringIndex).toBe(5);

    // And below the low string likewise.
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 0, stringIndex: 0 });
    store.getState().stepCursorString(-1, false);
    expect(s(store).editCursor?.stringIndex).toBe(0);
  });

  it('jumpCursorToNote jumps note onsets across measures (ctrl+arrow)', () => {
    const store = freshStore();
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 0, stringIndex: 5 });

    // Next onset after m0n0: m0n1 (onset 4, string 4) — landing on a
    // note selects it.
    store.getState().jumpCursorToNote(1, false);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 4,
      stringIndex: 4,
    });

    // ACROSS the bar line: from m0n3's onset the next note is m1n0.
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 12, stringIndex: 2 });
    store.getState().jumpCursorToNote(1, false);
    expect(s(store).selection).toEqual({ measureIndex: 1, noteIndex: 0 });

    // Previous from the FIRST note: nothing before — the cursor AND
    // the selection STAND (the honest no-op).
    const before = s(store).selection;
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 0, stringIndex: 5 });
    store.getState().jumpCursorToNote(-1, false);
    expect(s(store).selection).toEqual(before);
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 0,
      stringIndex: 5,
    });
  });

  it('jumpCursorToNote skips REST cells — the jump walks NOTE onsets only (review round)', () => {
    // GIVEN a song whose only measure carries a REST (fret -1) between
    // two notes (the legacy shape: normalizeOnsets mints onsets 0/4/8
    // — the rest occupies slot 4 like any sequence member):
    const store = freshStore();
    const restQuarter: NoteDuration = {
      base: 'quarter',
      dots: 0,
      triplet: false,
    };
    store.getState().hydrateSong({
      id: 'rest-song',
      title: 'Rest Song',
      document: {
        tempo: [{ measureIndex: 0, bpm: 120 }],
        timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
        tracks: [
          {
            id: 'rest-guitar',
            name: 'Rest Guitar',
            instrument: {
              kind: 'fretted',
              instrumentId: 'guitar',
              tuning: { strings: [40, 45, 50, 55, 59, 64] },
            },
            connected: true,
            measures: [
              {
                clef: 'tab',
                voices: [
                  {
                    notes: [
                      { string: 5, fret: 0, duration: restQuarter }, // n0: onset 0
                      { string: 0, fret: -1, duration: restQuarter }, // n1: REST, onset 4
                      { string: 4, fret: 2, duration: restQuarter }, // n2: onset 8
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    });

    // The DISCRIMINATING geometry (review round 2): the first pin
    // parked the cursor ON the rest's own onset (slot 4), where
    // noteKeyBeyondCursor's strict >/< skips that onset WITH OR
    // WITHOUT the rest filter — deleting the filter kept the pin
    // green: a VACUOUS pin. The cursor must sit BETWEEN the rest and
    // a real note for the filter to be the difference between a note
    // landing and the rest cell landing:
    //
    // FORWARD from slot 1 (between n0@0 and the rest@4): the
    // pristine positions are [0, 8] — the first entry past 1 is
    // n2@8 (onset 8, string 4), selecting it (the jump targets NOTE
    // onsets — a rest is never a jump target). The mutant's list
    // carries the rest at 4 — the cursor lands ON the rest's cell
    // and the REST is selected (noteIndex 1 — the rests-selectable
    // lane's landing rule; the jump's rest filter is unchanged).
    // noteIndex 1 ≠ the expected 2: the pin stays discriminating.
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 1, stringIndex: 0 });
    store.getState().jumpCursorToNote(1, false);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 2 });
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 8,
      stringIndex: 4,
    });

    // AND BACKWARD from slot 6 (between the rest@4 and n2@8): the
    // pristine last entry before 6 is n0@0 (string 5). The mutant's
    // last is the rest at 4 — the cursor lands on the rest's cell
    // and the REST is selected (noteIndex 1, not the expected 0):
    // still discriminating under the amended landing posture.
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 6, stringIndex: 0 });
    store.getState().jumpCursorToNote(-1, false);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 0 });
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 0,
      stringIndex: 5,
    });

    // ON-REST extra pin (strict-beyond semantics): a cursor sitting
    // exactly ON the rest's onset (slot 4) still jumps to the NEXT
    // real note — noteKeyBeyondCursor compares strictly (> / <), so
    // a landing ON the cursor's own onset never happens. This
    // geometry is non-discriminating for the rest filter BY
    // CONSTRUCTION (onset 4 skips with or without it) — it pins the
    // strict-beyond contract, not the filter.
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 4, stringIndex: 0 });
    store.getState().jumpCursorToNote(1, false);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 2 });
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 8,
      stringIndex: 4,
    });
  });

  it('shift-held walks extend the selection from the anchor (range-walk)', () => {
    const store = freshStore();
    // GIVEN the anchor at m0n0 (plain click — selectOne anchors it):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });

    // WHEN a shift-held walk lands on m0n2 (onset 8, string 3),
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 8, stringIndex: 2 });
    store.getState().stepCursorString(1, true);

    // THEN the range EXTENDS from the anchor: n0..n2 (the onset-
    // ordered range rides the notes in between too) and the anchor
    // SURVIVES (repeated shift+arrows re-extend from the SAME
    // anchor).
    expect(s(store).selectionKeys).toEqual([
      keyOf(0, 0),
      keyOf(0, 1),
      keyOf(0, 2),
    ]);
    expect(s(store).selectionAnchor).toEqual(keyOf(0, 0));

    // AND a further shift-held walk landing BACK on m0n1 re-cuts the
    // range from the same anchor (the range REPLACES).
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 3, stringIndex: 4 });
    store.getState().stepCursorTick(1, true);
    expect(s(store).selectionKeys).toEqual([keyOf(0, 0), keyOf(0, 1)]);
    expect(s(store).selectionAnchor).toEqual(keyOf(0, 0));
  });

  it('cursorToTrackEdge and stepCursorMeasure keep their documented meanings, cursor-routed', () => {
    const store = freshStore();
    // Home: the track's first note.
    store.getState().cursorToTrackEdge('last', false);
    expect(s(store).selection).toEqual({ measureIndex: 3, noteIndex: 5 });
    store.getState().cursorToTrackEdge('first', false);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 0 });

    // PageDown: the next measure's first note (m4 is EMPTY — the
    // cursor stands, the stopgap's honesty survives).
    store
      .getState()
      .setEditCursor({ measureIndex: 2, slotOffset: 0, stringIndex: 0 });
    store.getState().stepCursorMeasure(1);
    expect(s(store).selection).toEqual({ measureIndex: 3, noteIndex: 0 });
    store.getState().stepCursorMeasure(1);
    expect(s(store).selection).toEqual({ measureIndex: 3, noteIndex: 0 });
  });

  it('the cursor rides structural edits and sanitizes against restored documents', () => {
    const store = freshStore();
    store
      .getState()
      .setEditCursor({ measureIndex: 1, slotOffset: 2, stringIndex: 0 });

    // Insert at 1: the cursor shifts like every key at/after it.
    store.getState().insertMeasureAt(1);
    expect(s(store).editCursor).toEqual({
      measureIndex: 2,
      slotOffset: 2,
      stringIndex: 0,
    });

    // Delete measure 2: the cursor INSIDE it drops.
    store.getState().deleteMeasureAt(2);
    expect(s(store).editCursor).toBeNull();

    // Undo sanitization: a cursor whose measure vanished drops.
    const store2 = freshStore();
    store2
      .getState()
      .setEditCursor({ measureIndex: 5, slotOffset: 0, stringIndex: 0 });
    store2.getState().insertMeasureAt(3); // 5 >= 3 → shifts to 6
    expect(s(store2).editCursor).toEqual({
      measureIndex: 6,
      slotOffset: 0,
      stringIndex: 0,
    });
    store2.getState().undo(); // back to 5 measures — 6 is gone
    expect(s(store2).editCursor).toBeNull();
  });
});

describe('rests selectable like notes on keyboard walks (owner request)', () => {
  // OWNER REQUEST: "Also, make sure you can select a rest like any
  // other note with the keyboard." The walks' landing (landCursorOn)
  // addresses a rest's onset column — string-independent (a rest is
  // not on a string, 03) — so every walk that can land on a rest's
  // cell selects it; the ctrl+arrow jump keeps its note-onset
  // semantics (pinned above: the jump skips rests). The digit/duration
  // /delete postures on a selected rest ride the same block (the
  // digit-entry ticket's closure lives in specs/06).

  const QUARTER: NoteDuration = { base: 'quarter', dots: 0, triplet: false };
  const HALF: NoteDuration = { base: 'half', dots: 0, triplet: false };
  const EIGHTH: NoteDuration = { base: 'eighth', dots: 0, triplet: false };

  const REST_TRACK_ID = 'rest-lane-guitar';

  function restLaneDocument(
    measures: readonly (readonly Note[])[],
  ): TabDocument {
    return {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      tracks: [
        {
          id: REST_TRACK_ID,
          name: 'Rest Lane Guitar',
          instrument: {
            kind: 'fretted',
            instrumentId: 'guitar',
            tuning: { strings: [40, 45, 50, 55, 59, 64] },
          },
          connected: true,
          measures: measures.map((notes) => ({
            clef: 'tab' as const,
            voices: [{ notes }],
          })),
        },
      ],
    };
  }

  /** One measure: quarter, REST (quarter), quarter — explicit onsets
   *  (the shape every entry operation normalises to): onsets 0/4/8,
   *  the rest occupying slot 4 like any sequence member, span
   *  [4, 8). The normalized shape is what the duration gate's
   *  in-place branch reads. */
  function restBetweenStore(): Store {
    const store = freshStore();
    store.getState().hydrateSong({
      id: 'rest-between-song',
      title: 'Rest Between',
      document: restLaneDocument([
        [
          { string: 5, fret: 0, duration: QUARTER, onset: 0 }, // n0
          { string: 0, fret: -1, duration: QUARTER, onset: 4 }, // n1: REST
          { string: 4, fret: 2, duration: QUARTER, onset: 8 }, // n2
        ],
      ]),
    });
    return store;
  }

  /** Two measures; the FIRST leads with a half REST (onset 0, span
   *  [0, 8)) then two quarters — the edge/measure-walk landing
   *  target (a rest leads the track's sequence). */
  function restLeadingStore(): Store {
    const store = freshStore();
    store.getState().hydrateSong({
      id: 'rest-leading-song',
      title: 'Rest Leading',
      document: restLaneDocument([
        [
          { string: 0, fret: -1, duration: HALF }, // m0n0: REST, onset 0
          { string: 3, fret: 0, duration: QUARTER }, // m0n1: onset 8
          { string: 2, fret: 1, duration: QUARTER }, // m0n2: onset 12
        ],
        [{ string: 5, fret: 0, duration: QUARTER }], // m1n0: onset 0
      ]),
    });
    return store;
  }

  function restKey(measureIndex: number, noteIndex: number) {
    return { trackId: REST_TRACK_ID, measureIndex, noteIndex };
  }

  it('the tick walk landing on a REST selects it — string-independent (owner request)', () => {
    const store = restBetweenStore();
    // GIVEN the cursor one slot before the rest's onset (slot 3 —
    // the middle of n0's span is a cell, not the note):
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 3, stringIndex: 5 });

    // WHEN the tick walk steps onto the rest's onset column (slot 4)
    // on a string the rest does NOT carry (string 5 — the rest is
    // stored on string 0, and its string is ignored: 03),
    store.getState().stepCursorTick(1, false);

    // THEN the REST is selected like any note (the selectOne
    // posture — the cursor's string never decides a rest landing):
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });
    expect(s(store).selectionKeys).toEqual([restKey(0, 1)]);
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 4,
      stringIndex: 5,
    });
    // AND the primary-selection helper reads the rest (the menu
    // input's selectedNote is the rest — the condition gates read it).
    expect(selectedNoteOf(s(store))?.fret).toBe(-1);
  });

  it('the string walk at a rest onset KEEPS the rest selected across strings', () => {
    const store = restBetweenStore();
    // GIVEN the cursor on the rest's onset (slot 4) at the rest's
    // stored string (0):
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 4, stringIndex: 0 });
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });

    // WHEN the string walk steps UP (guitar display order: internal
    // string 1 sits one display line above string 0) at the SAME
    // tick — a rest is not on a string, so the landing still
    // addresses it,
    store.getState().stepCursorString(1, false);

    // THEN the cursor moved rows and the REST stays selected (the
    // string dimension never leaves a rest's column):
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 4,
      stringIndex: 1,
    });
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });
  });

  it('shift+arrow extension cuts the range THROUGH a rest (candidates carry rests)', () => {
    const store = restBetweenStore();
    // GIVEN the anchor at m0n0 (plain select — selectOne anchors it):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });

    // WHEN a shift-held tick walk lands on the rest (slot 4),
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 3, stringIndex: 5 });
    store.getState().stepCursorTick(1, true);

    // THEN the range extends from the anchor THROUGH the rest
    // (flatNotePositions carries rests — the range cut is onset-
    // ordered over the whole sequence, the rest included):
    expect(s(store).selectionKeys).toEqual([restKey(0, 0), restKey(0, 1)]);

    // AND bare landings INSIDE the rest's span leave the range
    // standing (extension only happens on landings — the shift-walk
    // boundary, unchanged),
    store.getState().stepCursorTick(1, true); // slot 5 — span middle
    expect(s(store).selectionKeys).toEqual([restKey(0, 0), restKey(0, 1)]);

    // AND landing past the rest extends THROUGH it to the note
    // (the range REPLACES from the same anchor — the rest rides it).
    // The cursor rides string 4: a note landing is onset AND string
    // (n2 sits on string 4 — string 5 at slot 8 is a bare cell).
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 7, stringIndex: 4 });
    store.getState().stepCursorTick(1, true); // slot 8 — n2
    expect(s(store).selectionKeys).toEqual([
      restKey(0, 0),
      restKey(0, 1),
      restKey(0, 2),
    ]);
  });

  it('a plain walk onto a rest COLLAPSES a multi-selection to it (selectOne posture)', () => {
    const store = restBetweenStore();
    // GIVEN a two-note selection straddling the rest (ctrl+click
    // posture — n0 + n2):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 0, noteIndex: 2 });
    expect(s(store).selectionKeys).toHaveLength(2);

    // WHEN a plain walk lands on the rest (slot 4),
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 3, stringIndex: 5 });
    store.getState().stepCursorTick(1, false);

    // THEN ANY set collapses to the landed rest (the plain-walk
    // selectOne posture is unchanged — rests ride it like notes).
    expect(s(store).selectionKeys).toEqual([restKey(0, 1)]);
  });

  it('the middle of a rest span is a CELL — stepping off the onset clears (onset-column parity)', () => {
    const store = restBetweenStore();
    // GIVEN the cursor landing ON the rest's onset (slot 4):
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 3, stringIndex: 5 });
    store.getState().stepCursorTick(1, false);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });

    // WHEN the walk steps OFF the onset INTO the rest's span middle
    // (slot 5 — the rest's glyph sits ON the onset column like any
    // note's; the span middle is a cell, the click model's rule),
    store.getState().stepCursorTick(1, false);

    // THEN the selection CLEARS (the bare-cell posture — the same
    // rule a note's span middle rides; the cursor still sits on the
    // cell).
    expect(s(store).selection).toBeNull();
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 5,
      stringIndex: 5,
    });
  });

  it('Home and PageUp land on a LEADING rest and select it (edge/measure walks)', () => {
    const store = restLeadingStore();
    // GIVEN a track whose FIRST sequence element is a half REST:

    // WHEN Home runs (the track's first note — a rest counts: it is
    // a notated element in the sequence),
    store.getState().cursorToTrackEdge('first', false);

    // THEN the leading rest is selected like any note,
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 0 });
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 0,
      stringIndex: 0,
    });

    // AND WHEN PageUp walks from m1 back to m0 (the previous
    // measure's first note — the leading rest),
    store
      .getState()
      .setEditCursor({ measureIndex: 1, slotOffset: 0, stringIndex: 5 });
    store.getState().stepCursorMeasure(-1);

    // THEN the measure walk selects the rest too (the walk's
    // target IS the rest — no note-onset filtering here; only the
    // ctrl+jump keeps that semantics).
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 0 });

    // AND End still reaches the track's LAST note (regression — the
    // m1 quarter, not the rest).
    store.getState().cursorToTrackEdge('last', false);
    expect(s(store).selection).toEqual({ measureIndex: 1, noteIndex: 0 });
  });

  it('a digit on a SELECTED rest does NOTHING — no command, canUndo stays false (ticket closure)', () => {
    const store = restBetweenStore();
    // GIVEN a rest selected (the mouse path selects it — no guard;
    // the walk now selects it too — the pins above):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });

    // WHEN a fret digit fires on the selected rest (setSelectedNoteFret
    // — the keyboard digit and the touch pad ride this action),
    store.getState().setSelectedNoteFret(5);

    // THEN NOTHING happens: the fret stays -1 (no sounding rest),
    // the document never changes, and NO undo entry is minted (the
    // honest refusal the digit-entry ticket recorded — the old path
    // silently converted the rest into a fret-5 note).
    expect(notesIn(store, 0)[1].fret).toBe(-1);
    expect(s(store).canUndo).toBe(false);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });

    // AND the refusal is rest-SPECIFIC (regression — a digit on a
    // sounding note still sets its fret and mints the coalescing
    // entry):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().setSelectedNoteFret(3);
    expect(notesIn(store, 0)[0].fret).toBe(3);
    expect(s(store).canUndo).toBe(true);
  });

  it('duration edit on a selected rest follows the in-place gate — fits works, overflow refuses', () => {
    const store = restBetweenStore();
    // GIVEN the rest selected (onset 4, span [4, 8) — the next
    // onset is 8, so the available span is 4 slots):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });

    // WHEN a representable width FITS the available span (eighth =
    // 2 ≤ 4), the gate accepts and the edit WORKS like any note's
    // duration edit (a rest's duration IS its notation):
    expect(canSetSelectedNoteDurationFor(s(store), EIGHTH)).toBe(true);
    store.getState().setSelectedNoteDuration(EIGHTH);
    expect(notesIn(store, 0)[1].duration).toEqual(EIGHTH);
    expect(s(store).canUndo).toBe(true);

    // AND ONE undo restores the rest's duration byte-exact (one
    // entry — the in-place contract, no re-time of the neighbours):
    store.getState().undo();
    expect(notesIn(store, 0)[1].duration).toEqual(QUARTER);

    // WHEN a width OVERFLOWS the available span (half = 8 > 4),
    // the gate refuses and the action is a no-op (no undo entry):
    expect(canSetSelectedNoteDurationFor(s(store), HALF)).toBe(false);
    store.getState().setSelectedNoteDuration(HALF);
    expect(notesIn(store, 0)[1].duration).toEqual(QUARTER);
    expect(s(store).canUndo).toBe(false);
  });

  it('delete on a selected rest removes it — ONE undo entry restores it', () => {
    const store = restBetweenStore();
    // GIVEN the rest selected:
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });

    // WHEN delete fires (the keyboard Delete/Backspace rides
    // deleteSelectedNote — no rest guard needed: the OWNER RULE
    // absorbs the freed cells by timing),
    store.getState().deleteSelectedNote();

    // THEN the rest is GONE (two notes remain; the preceding note
    // stretched across the freed span — the delete re-time rule),
    expect(notesIn(store, 0)).toHaveLength(2);
    expect(notesIn(store, 0)[0].duration).toEqual(HALF);
    expect(s(store).canUndo).toBe(true);

    // AND ONE undo restores the whole deletion (the rest back at
    // fret -1, the stretch rolled back — one entry, however much
    // the delete re-timed).
    store.getState().undo();
    expect(notesIn(store, 0)).toHaveLength(3);
    expect(notesIn(store, 0)[1].fret).toBe(-1);
    expect(notesIn(store, 0)[0].duration).toEqual(QUARTER);
  });

  it('mouse parity — ctrl+click toggle, shift+click extend and the marquee all carry rests', () => {
    const store = restBetweenStore();
    // GIVEN the mouse paths address rests without a guard (the
    // hit model hit-tests them — resolveCanvasTarget/marqueeBoxes
    // carry rests by construction),

    // WHEN ctrl+click toggles the rest into a set,
    store.getState().toggleNoteSelection({ measureIndex: 0, noteIndex: 1 });
    expect(s(store).selectionKeys).toEqual([restKey(0, 1)]);

    // AND shift+click extends the range onto the rest (the range is
    // cut from the candidate list — flatNotePositions carries rests),
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().extendSelectionTo({ measureIndex: 0, noteIndex: 1 });
    expect(s(store).selectionKeys).toEqual([restKey(0, 0), restKey(0, 1)]);

    // AND a marquee enclosing the rest's glyph box selects it (the
    // store consumes the canvas's boxes — one hit model, rests
    // included):
    store.getState().selectNote(null);
    store
      .getState()
      .selectNotesInRect({ x: -5, y: -5, width: 20, height: 20 }, [
        {
          key: restKey(0, 1),
          x: 0,
          y: 0,
          width: 10,
          height: 10,
        },
      ]);
    expect(s(store).selectionKeys).toEqual([restKey(0, 1)]);
  });
});

describe('cursor string walk — DISPLAY order (owner report: banjo up/down)', () => {
  // stepCursorString walks the tab's VISUAL line order, not the
  // internal string index space. Course/drone presets store strings
  // out of display order, so the internal walk was the bug the owner
  // reported. These pins lock the walk order to the deriveStringLines
  // list layoutTrack renders (one source of truth for the eye).

  function trackWithInstrument(instrument: FrettedInstrumentRef): Track {
    return {
      id: 'walk-test',
      name: 'walk test',
      instrument,
      connected: true,
      measures: [],
    };
  }

  it('cursorStringWalkOrder returns the banjo display order — courses high→low, drone last/bottom', () => {
    // GIVEN the shipped banjo Open G preset (courses [[0,1],[2,3]], drone 4):
    const track = trackWithInstrument(
      buildInstrumentRef(banjoInstrument, 'open-g'),
    );

    // WHEN the walk order is derived,
    const walk = cursorStringWalkOrder(track);

    // THEN it is the display order top→bottom — D4(3) B3(2) G3(1) D3(0)
    // then the drone g4(4) — NOT the internal index order [0,1,2,3,4]:
    expect(walk).toEqual([3, 2, 1, 0, 4]);

    // AND it is EXACTLY deriveStringLines' order (the list layoutTrack
    // renders — the walk rides the eye's line order, one source):
    expect(walk).toEqual(
      deriveStringLines(
        track.instrument.tuning,
        deriveConsecutiveCourseGrouping(5, 2, 4),
        4,
      ).map((line) => line.stringIndex),
    );
  });

  it('cursorStringWalkOrder keeps the guitar (solo) reversed-internal order — display = highest-on-top', () => {
    // GIVEN the seed guitar Standard E (internal 0=E2 low … 5=E4 high):
    const track = trackWithInstrument(
      buildInstrumentRef(guitarInstrument, 'standard-e'),
    );

    // WHEN the walk order is derived,
    // THEN a solo instrument keeps the reversed-internal display
    // (highest string on top — standard tab convention):
    expect(cursorStringWalkOrder(track)).toEqual([5, 4, 3, 2, 1, 0]);
  });

  it('cursorStringWalkOrder walks the mandolin course display order', () => {
    // GIVEN mandolin Standard GDAE (4 consecutive courses, no drone):
    const track = trackWithInstrument(
      buildInstrumentRef(mandolinInstrument, 'standard-gdae'),
    );

    // WHEN the walk order is derived,
    // THEN courses render high→low with the upper string on top inside
    // each course (the course display order):
    expect(cursorStringWalkOrder(track)).toEqual([7, 6, 5, 4, 3, 2, 1, 0]);
  });

  it("stepCursorString on the banjo walks the display order — the owner's exact case", () => {
    const store = freshStore();
    // GIVEN a banjo track (added as the existing tests do — it becomes
    // the selected track). The owner's "4th string" = the 4th tab line
    // from the top = internal 0 (D3); the owner's "5th string" = the
    // bottom drone line = internal 4 (g4).
    store.getState().addTrack('banjo', 'open-g');

    // WHEN the cursor sits on the 4th display line (internal 0) and
    // presses DOWN — the owner's "pressing 'down' does nothing" case:
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 0, stringIndex: 0 });
    store.getState().stepCursorString(-1, false);
    // THEN the cursor lands ON the drone line (the 5th line, below):
    expect(s(store).editCursor?.stringIndex).toBe(4);

    // AND ArrowUp from the drone line lands on the line above:
    store.getState().stepCursorString(1, false);
    expect(s(store).editCursor?.stringIndex).toBe(0);

    // AND the visual TOP is a wall: UP from the top line (internal 3)
    // is a no-op (clamp):
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 0, stringIndex: 3 });
    store.getState().stepCursorString(1, false);
    expect(s(store).editCursor?.stringIndex).toBe(3);

    // AND the visual BOTTOM is a wall: DOWN from the drone line
    // (internal 4) is a no-op (clamp):
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 0, stringIndex: 4 });
    store.getState().stepCursorString(-1, false);
    expect(s(store).editCursor?.stringIndex).toBe(4);

    // AND the full visual descent walks ONE line at a time:
    // top(3) → 2 → 1 → 0 → drone(4).
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 0, stringIndex: 3 });
    const descent: number[] = [];
    for (let step = 0; step < 4; step += 1) {
      store.getState().stepCursorString(-1, false);
      descent.push(s(store).editCursor?.stringIndex ?? -1);
    }
    expect(descent).toEqual([2, 1, 0, 4]);
  });
});

describe('moveNotesTo — P5.4/P5.5 drag-move (the move-op region)', () => {
  it('moves a note to the drop cell: hole behind, nothing stretches, ONE undo', () => {
    const store = freshStore();
    // GIVEN m1's first note selected (string 5, onset 0; the second
    // sits at onset 4):
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });

    // WHEN the drag drops it on m1's empty slot 8,
    store.getState().moveNotesTo(keyOf(1, 0), {
      measureIndex: 1,
      slotOffset: 8,
      stringIndex: 0,
    });

    // THEN the moved note arrives at the drop cell with its stored
    // duration riding along (a quarter fits the 8-slot span),
    const m1 = notesIn(store, 1);
    expect(m1).toHaveLength(2);
    expect(m1[1].onset).toBe(8);
    expect(m1[1].string).toBe(5);
    expect(m1[1].duration.base).toBe('quarter');
    // AND the neighbour NEVER moved (timing never moves OTHER notes)
    // and NOTHING stretched — the vacated span is a hole (the
    // move-correct semantics; the delete-stretch rule is the OWNER
    // RULE FOR DELETE, not for moves).
    expect(m1[0].onset).toBe(4);
    expect(m1[0].string).toBe(4);
    expect(m1[0].duration.base).toBe('quarter');
    // AND no rest was minted for the hole (holes render as bare
    // staff — a rest is fret -1, and the note count is unchanged).
    expect(m1.filter((note) => note.fret === -1)).toHaveLength(0);

    // AND ONE undo restores the pre-move document (the seed's notes
    // carry no onsets — undo restores them AS WRITTEN, the UR-3
    // posture: the sequence is what it was).
    store.getState().undo();
    expect(notesIn(store, 1).map((note) => note.string)).toEqual([5, 4]);
    expect(notesIn(store, 1).map((note) => note.fret)).toEqual([2, 2]);

    // AND the post-move selection was the moved note at its new key.
    store.getState().redo();
    expect(s(store).selectionKeys).toEqual([keyOf(1, 1)]);
    expect(s(store).editCursor).toEqual({
      measureIndex: 1,
      slotOffset: 8,
      stringIndex: 5,
    });
  });

  it('translates a multi-selection rigid-body in absolute slot space (relative onsets preserved, ONE undo)', () => {
    const store = freshStore();
    // GIVEN a ctrl+click pair in m0 (onsets 0 and 8 — offset 8):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 0, noteIndex: 2 });

    // WHEN the drag moves the grabbed HEAD to the empty m4's slot 0
    // (absolute 64 — the dragged note's absolute is 0, so the whole
    // selection translates +64),
    store.getState().moveNotesTo(keyOf(0, 0), {
      measureIndex: 4,
      slotOffset: 0,
      stringIndex: 0,
    });

    // THEN both notes land in m4 with their relative onset preserved
    // (0 and 8 — the m4 grid is the same 16-slot 4/4),
    const m4 = notesIn(store, 4);
    expect(m4.map((note) => note.onset)).toEqual([0, 8]);
    expect(m4.map((note) => note.string)).toEqual([5, 3]);
    // AND m0 keeps the two unselected notes at THEIR onsets (holes
    // behind, nothing stretches).
    expect(notesIn(store, 0).map((note) => note.onset)).toEqual([4, 12]);

    // AND ONE undo restores both measures.
    store.getState().undo();
    expect(notesIn(store, 0)).toHaveLength(4);
    expect(notesIn(store, 4)).toHaveLength(0);
  });

  it('drags a chord stack as a stack — run completion, members keep their onsets', () => {
    const store = freshStore();
    // GIVEN a stack in m1: the leader (string 5, onset 0) + a member
    // added on string 3 at the same onset,
    store.getState().addChordMemberAt(1, 0, 3);
    expect(notesIn(store, 1).map((note) => note.onset)).toEqual([0, 0, 4]);

    // WHEN ONLY the leader is selected and dragged to slot 8,
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });
    store.getState().moveNotesTo(keyOf(1, 0), {
      measureIndex: 1,
      slotOffset: 8,
      stringIndex: 0,
    });

    // THEN the WHOLE run moved (run completion: a stack is the unit;
    // a moved member can never strand its stack), members still share
    // one onset, and the neighbour never moved.
    const m1 = notesIn(store, 1);
    expect(m1.map((note) => note.onset)).toEqual([4, 8, 8]);
    expect(m1[1].string).toBe(5); // the leader
    expect(m1[2].string).toBe(3); // the member
    expect(m1[1].onset).toBe(m1[2].onset);
  });

  it('refuses an occupied target onset — the canvas snaps back silently', () => {
    const store = freshStore();
    // GIVEN m1's first note selected (onset 0),
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });

    // WHEN the drop cell's onset is taken (slot 4 = the neighbour),
    store.getState().moveNotesTo(keyOf(1, 0), {
      measureIndex: 1,
      slotOffset: 4,
      stringIndex: 0,
    });

    // THEN the document is untouched and NO undo entry is burned
    // (the drop is an invalid target — a drag is a timing move, never
    // a chord-editing gesture). The seed's notes carry no onsets —
    // the refusal leaves the legacy shape AS WRITTEN.
    expect(notesIn(store, 1).map((note) => note.string)).toEqual([5, 4]);
    expect(s(store).canUndo).toBe(false);
  });

  it('refuses a move that would leave the document (multi-selection past the end)', () => {
    const store = freshStore();
    // GIVEN m3's last two notes selected (absolute 56 and 60),
    store.getState().selectNote({ measureIndex: 3, noteIndex: 4 });
    store.getState().toggleNoteSelection({ measureIndex: 3, noteIndex: 5 });

    // WHEN the drag target would push the SECOND mover past the
    // document's end (m4 slot 15 = absolute 79; delta 79 - 56 = +23
    // → 60 + 23 = 83 = past the absolute space's ceiling of 80),
    store.getState().moveNotesTo(keyOf(3, 4), {
      measureIndex: 4,
      slotOffset: 15,
      stringIndex: 0,
    });

    // THEN the whole move refuses (rigid body — one mover out means
    // none in) and no undo entry is burned.
    expect(notesIn(store, 3)).toHaveLength(6);
    expect(notesIn(store, 4)).toHaveLength(0);
    expect(s(store).canUndo).toBe(false);
  });

  it('burns no undo entry on a no-op drop (the drag never leaves its cell)', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });

    // WHEN the drop cell IS the note's own cell,
    store.getState().moveNotesTo(keyOf(1, 0), {
      measureIndex: 1,
      slotOffset: 0,
      stringIndex: 0,
    });

    // THEN nothing moves and no undo entry is burned (the walls are
    // walls — a no-op never lands on the history; the seed's notes
    // carry no onsets, the legacy shape stays as written).
    expect(notesIn(store, 1).map((note) => note.string)).toEqual([5, 4]);
    expect(s(store).canUndo).toBe(false);
  });

  it('clamps a moved duration to the available span (the in-place contract)', () => {
    const store = freshStore();
    // GIVEN m2's half note (width 8) at onset 0,
    store.getState().selectNote({ measureIndex: 2, noteIndex: 0 });

    // WHEN it moves to slot 12 (only 4 slots of span left),
    store.getState().moveNotesTo(keyOf(2, 0), {
      measureIndex: 2,
      slotOffset: 12,
      stringIndex: 0,
    });

    // THEN the stored duration rides along CLAMPED (the largest
    // representable under 4 slots = a quarter — the moved note's
    // duration never overflows its new span). The moved note is the
    // sequence's SECOND entry (the half note it landed across keeps
    // its place — its own span shrank, so IT clamps too: the
    // in-place contract, the same side effect placeNoteAt's
    // subdivision has).
    const m2 = notesIn(store, 2);
    expect(m2).toHaveLength(2);
    const moved = m2[1];
    expect(moved.onset).toBe(12);
    expect(moved.duration.base).toBe('quarter');
    expect(m2[0].duration.base).toBe('quarter'); // span clipped: clamped
  });
});

describe('placeNoteAt', () => {
  // The owner's placement revision: notes land at the CLICKED slot,
  // nothing auto-fills, nothing shifts (see the module doc).
  it('re-times the preceding note to the clicked cell (Option A)', () => {
    const store = freshStore();
    // m1 holds two quarters (8 of 16 slots); clicking cell 8 inserts
    // an onset there: the preceding quarter re-times to END at the
    // click (here unchanged — it already ends at 8) and the new note
    // sustains to the measure end (8 slots = a half).
    store.getState().placeNoteAt(1, 5, 8);
    const notes = notesIn(store, 1);
    expect(notes).toHaveLength(3);
    expect(notes[2]).toMatchObject({ string: 5, fret: 0 });
    expect(notes[2].duration.base).toBe('half');
    const track = selectedTrackOf(s(store));
    expect(measureUsedSlots(s(store).document, track, 1)).toBeCloseTo(16, 6);
    expect(s(store).selection).toEqual({ measureIndex: 1, noteIndex: 2 });
    expect(s(store).canUndo).toBe(true);
  });

  it('subdivides a note in place when a cell inside its span is clicked', () => {
    const store = freshStore();
    // The grid model: white space inside a note's span is a placement
    // cell, not a selection target (the glyph is). Default eighth at
    // slot 2 of m0's first quarter: the quarter SUBDIVIDES into
    // eighth + placed eighth — the notes to the right never move.
    store
      .getState()
      .setDefaultDuration({ base: 'eighth', dots: 0, triplet: false });
    store.getState().placeNoteAt(0, 0, 2);
    const notes = notesIn(store, 0);
    expect(notes.map((n) => n.duration.base)).toEqual([
      'eighth',
      'eighth',
      'quarter',
      'quarter',
      'quarter',
    ]);
    expect(s(store).canUndo).toBe(true);
    store.getState().undo();
    expect(notesIn(store, 0)).toHaveLength(4);
  });

  it('clamps the placed duration to the span the cell leaves', () => {
    const store = freshStore();
    // m0 slot 3 sits inside the first quarter (0..4): the lead
    // fragment is 3 slots (a dotted eighth — representable), and the
    // picked quarter clamps to the sixteenth the cell leaves.
    store.getState().placeNoteAt(0, 0, 3);
    const notes = notesIn(store, 0);
    expect(notes.map((n) => n.duration.base)).toEqual([
      'eighth', // the 3-slot lead fragment = a DOTTED eighth
      'sixteenth', // the placed note, clamped to the cell's span
      'quarter',
      'quarter',
      'quarter',
    ]);
    expect(notes[0].duration.dots).toBe(1);
    expect(notes[1].fret).toBe(0);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });
  });

  it('an onset cell SELECTS on its own string and STACKS on a free one', () => {
    const store = freshStore();
    // Cell 4's onset carries the second quarter on string 4: clicking
    // that string selects it (a same-string stack is not notation)...
    store.getState().placeNoteAt(1, 4, 4);
    expect(notesIn(store, 1)).toHaveLength(2);
    expect(s(store).selection).toEqual({ measureIndex: 1, noteIndex: 1 });
    // ...clicking a FREE string at the same onset stacks a chord
    // member on the same stem (owner directive).
    store.getState().placeNoteAt(1, 0, 4);
    const notes = notesIn(store, 1);
    expect(notes).toHaveLength(3);
    expect(notes[2].chordMember).toBe(true);
    expect(s(store).selection).toEqual({ measureIndex: 1, noteIndex: 2 });
  });

  it('clamps a non-representable span to a hole (no rest appears)', () => {
    const store = freshStore();
    // m2 is half + half (onsets 0 and 8): clicking cell 5 inserts an
    // onset there. The leader's span (5 slots) is not a note value, so
    // its stored duration clamps to a quarter and the leftover slot
    // renders as a HOLE — never an auto-rest.
    store.getState().placeNoteAt(2, 0, 5);
    const notes = notesIn(store, 2);
    expect(notes.map((n) => n.duration.base)).toEqual([
      'quarter', // clamped leader (span 5 → hole of 1)
      'eighth', // the placed dotted eighth (span 3)
      'half', // the untouched half (span 8)
    ]);
    expect(notes.every((n) => n.fret !== -1)).toBe(true);
    expect(notes.map((n) => n.onset)).toEqual([0, 5, 8]);
  });

  it('an empty measure takes one note at the clicked slot', () => {
    const store = freshStore();
    // Insert a measure gives a genuinely empty 4/4 grid: the first
    // onset at cell 0 sustains to the measure end (a whole note).
    store.getState().insertMeasureAt(0);
    store.getState().placeNoteAt(0, 5, 0);
    const notes = notesIn(store, 0);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ fret: 0, duration: { base: 'whole' } });
  });

  it('derives the placed duration from the spacing, not the picker', () => {
    const store = freshStore();
    // Option A: timing comes from the spacing between onsets — the
    // toolbar picker does not gate placement. m1's half rest ends at
    // 16; clicking cell 12 splits it: the lead (4 slots = a quarter)
    // re-times the rest and the new note sustains to the measure end.
    store
      .getState()
      .setDefaultDuration({ base: 'half', dots: 0, triplet: false });
    store.getState().placeNoteAt(1, 4, 8);
    expect(notesIn(store, 1)[2].duration.base).toBe('half');
    store.getState().insertMeasureAt(0); // empty 4/4 measure
    store.getState().placeNoteAt(0, 5, 0);
    expect(notesIn(store, 0)[0].duration.base).toBe('whole');
  });

  it('undo/redo treats a placement as one entry', () => {
    const store = freshStore();
    store.getState().placeNoteAt(1, 5, 8);
    expect(s(store).canUndo).toBe(true);
    store.getState().undo();
    expect(notesIn(store, 1)).toHaveLength(2);
    expect(s(store).canUndo).toBe(false);
    expect(s(store).canRedo).toBe(true);
    store.getState().redo();
    expect(notesIn(store, 1)).toHaveLength(3);
  });

  it('refuses a rest-led onset — the chord branch excludes rest leaders (review round)', () => {
    const store = freshStore();
    // GIVEN m1's slot 8 carries a REST (insertRestAt(1, 8) — the
    // review round's probe shape: the half rest at onset 8):
    store.getState().insertRestAt(1, 8);
    const before = structuredClone(notesIn(store, 1));
    // (insertRestAt made the rest THE selection — the pin below
    // checks the refusals never TOUCH it.)
    const selectionBefore = s(store).selection;

    // WHEN placeNoteAt targets the rest's onset on a FREE string —
    // the pre-fix atK branch stacked a chord member ON the rest's
    // run (the rest glyph and the fret number sharing ONE column:
    // notation corruption),
    store.getState().placeNoteAt(1, 3, 8, 5);
    // THEN the measure stands untouched (honest refusal — the
    // rest-leader exclusion):
    expect(notesIn(store, 1)).toEqual(before);

    // AND the rest's own STORED string (string 0) refuses too — the
    // pre-fix branch "selected" the rest from an insert row (a
    // category error: a rest is not ON a string, its value is
    // ignored — it spans the measure's strings),
    store.getState().placeNoteAt(1, 0, 8, 3);
    expect(notesIn(store, 1)).toEqual(before);
    expect(s(store).selection).toEqual(selectionBefore);
  });
});

// ---------------------------------------------------------------------------
// OWNER ITEM 1 (specs/05 FR-3.2.1): the cursor-cell insert action.
// The LIVE surface is the digit fast-entry lane (routeDigitEntry: a
// digit with no selection inserts at the cursor cell — the keyboard
// and the fret pad share it). The menu row that rode it ("Insert note
// at cursor…") is RETIRED (owner rework: the click moves the cursor,
// the cell-scope flyout covers the target). Clicking is TARGETING:
// cursorToCell owns the click path.
// ---------------------------------------------------------------------------

describe('insertNoteAtCursor (the digit-entry insert at the cursor cell — the menu row retired)', () => {
  it('inserts a note of the chosen fret AT the cursor cell and selects it', () => {
    const store = freshStore();
    // GIVEN the cursor on an empty cell of m1 (onsets 0 and 4 —
    // slot 8 is bare):
    store
      .getState()
      .setEditCursor({ measureIndex: 1, slotOffset: 8, stringIndex: 5 });

    // WHEN insertNoteAtCursor runs with fret 5,
    store.getState().insertNoteAtCursor(5);

    // THEN the note lands AT the cursor cell with the flyout's fret
    // (never a silent default — the owner's zero-fret complaint:
    // "the likelihood of a zero fret number being the correct value
    // is very low so we'd be changing it as often as it'd be
    // right"), spans to the measure end, and becomes THE selection
    // (cursor-consistent: the note now sits ON the cursor cell).
    const notes = notesIn(store, 1);
    expect(notes).toHaveLength(3);
    expect(notes[2]).toMatchObject({ string: 5, fret: 5, onset: 8 });
    expect(notes[2].duration.base).toBe('half'); // span 8 = the half
    expect(s(store).selection).toEqual({ measureIndex: 1, noteIndex: 2 });
    expect(s(store).canUndo).toBe(true);
  });

  it('refuses honestly when the cursor cell is occupied on its own string', () => {
    const store = freshStore();
    // GIVEN the cursor on m1's first note's cell (onset 0, string 5):
    store
      .getState()
      .setEditCursor({ measureIndex: 1, slotOffset: 0, stringIndex: 5 });

    // WHEN insertNoteAtCursor runs,
    store.getState().insertNoteAtCursor(3);

    // THEN nothing is inserted (the digit path does nothing on
    // refusal — the action owns the gates; an insert never lands
    // over a note).
    expect(notesIn(store, 1)).toHaveLength(2);
    expect(s(store).canUndo).toBe(false);
  });

  it('stacks a chord member on a free string at an existing onset (carrying the fret)', () => {
    const store = freshStore();
    // GIVEN the cursor on m1's first note's onset, a FREE string:
    store
      .getState()
      .setEditCursor({ measureIndex: 1, slotOffset: 0, stringIndex: 0 });

    // WHEN insertNoteAtCursor runs with fret 7,
    store.getState().insertNoteAtCursor(7);

    // THEN a chord member stacks on the run's onset, carrying the
    // digit's fret (owner item 1's follow-through on
    // addChordMemberAt — the old click path passed nothing). The
    // member joins the leader's run (index 1 — right after the
    // leader; the old second note re-indexes to 2).
    const notes = notesIn(store, 1);
    expect(notes).toHaveLength(3);
    expect(notes[1]).toMatchObject({
      string: 0,
      fret: 7,
      chordMember: true,
      onset: 0,
    });
    expect(notes[2]).toMatchObject({ string: 4, fret: 2, onset: 4 });
  });

  it('refuses a rest-led run at the cursor onset on a FREE string (no chord member stacks on the rest — review round)', () => {
    const store = freshStore();
    // GIVEN m1's slot 8 carries a REST (insertRestAt(1, 8) — the
    // review round's probe shape) and the cursor sits on a FREE
    // string at the rest's onset:
    store.getState().insertRestAt(1, 8);
    const before = structuredClone(notesIn(store, 1));
    store
      .getState()
      .setEditCursor({ measureIndex: 1, slotOffset: 8, stringIndex: 3 });

    // WHEN insertNoteAtCursor runs with fret 5,
    store.getState().insertNoteAtCursor(5);

    // THEN the action REFUSES — the pre-fix atK branch stacked a
    // chord member ON the rest's run (rest glyph + fret number,
    // one column). The measure stands untouched: no chord member at
    // onset 8, the run's leader is still a rest.
    const notes = notesIn(store, 1);
    expect(notes).toEqual(before);
    expect(notes.some((n) => n.onset === 8 && n.chordMember === true)).toBe(
      false,
    );
    expect(notes[2]).toMatchObject({ fret: -1, onset: 8 });
  });

  it("refuses a rest-led run at the cursor onset on the rest's OWN string (refuse, not shrug)", () => {
    const store = freshStore();
    // GIVEN the same rest at onset 8, and the cursor on string 0 —
    // the rest's STORED string. The pre-fix pair DISAGREED here:
    // the (now-retired) row gate's !isRest filter kept the row
    // ENABLED while the action's own-string branch found the rest
    // and no-opped silently (the shrug — a dead row the user could
    // still click).
    store.getState().insertRestAt(1, 8);
    const before = structuredClone(notesIn(store, 1));
    store
      .getState()
      .setEditCursor({ measureIndex: 1, slotOffset: 8, stringIndex: 0 });

    // WHEN insertNoteAtCursor runs,
    store.getState().insertNoteAtCursor(3);

    // THEN the measure stands untouched — the retired row's gate
    // used to state the SAME condition ('rest-at-onset'); with the
    // row gone (owner rework) the action's refusal IS the line of
    // defence: the digit simply does nothing.
    expect(notesIn(store, 1)).toEqual(before);
    expect(s(store).canUndo).toBe(true); // the rest's own entry only
  });

  it('refuses when the measure cannot hold the insert (capacity backstop)', () => {
    // GIVEN an overfull measure (5 quarters in 4/4 = 20 slots of 16
    // — the legacy/triplet family the layout lane degrades; the
    // store's notesSequenceFits gate must refuse honestly rather
    // than corrupt through the new path):
    const store = freshStore();
    const quarter: NoteDuration = { base: 'quarter', dots: 0, triplet: false };
    store.getState().hydrateSong({
      id: 'overfull-song',
      title: 'Overfull',
      document: {
        tempo: [{ measureIndex: 0, bpm: 120 }],
        timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
        tracks: [
          {
            id: 'overfull-guitar',
            name: 'Overfull Guitar',
            instrument: {
              kind: 'fretted',
              instrumentId: 'guitar',
              tuning: { strings: [40, 45, 50, 55, 59, 64] },
            },
            connected: true,
            measures: [
              {
                clef: 'tab',
                voices: [
                  {
                    notes: Array.from({ length: 5 }, () => ({
                      string: 0,
                      fret: 0,
                      duration: quarter,
                    })),
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 2, stringIndex: 0 });

    // WHEN insertNoteAtCursor runs,
    store.getState().insertNoteAtCursor(3);

    // THEN the sequence refuses (the overfull measure stays as it
    // was — no silent corruption through the new path).
    expect(notesIn(store, 0)).toHaveLength(5);
    expect(s(store).canUndo).toBe(false);
  });

  it('is a no-op without a cursor (and for a stale/out-of-grid cursor)', () => {
    const store = freshStore();
    // GIVEN no cursor at all:
    store.getState().insertNoteAtCursor(3);
    expect(notesIn(store, 0)).toHaveLength(4);
    expect(s(store).canUndo).toBe(false);

    // AND a cursor past the document's end:
    store
      .getState()
      .setEditCursor({ measureIndex: 9, slotOffset: 0, stringIndex: 0 });
    store.getState().insertNoteAtCursor(3);
    expect(s(store).canUndo).toBe(false);

    // AND an out-of-grid slot:
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 16, stringIndex: 0 });
    store.getState().insertNoteAtCursor(3);
    expect(s(store).canUndo).toBe(false);
  });
});

describe('cursorToCell (owner items 1+3 — the click is targeting)', () => {
  it('lands the cursor with the arrow-landing semantics (note present → selected, empty → cleared)', () => {
    const store = freshStore();
    // GIVEN a single-note selection elsewhere:
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });

    // WHEN the canvas's cell click lands the cursor ON m0n1's cell
    // (onset 4, string 4 — the note is present),
    store
      .getState()
      .cursorToCell({ measureIndex: 0, slotOffset: 4, stringIndex: 4 });

    // THEN the cursor sits there and the selection FOLLOWS it
    // (the note under the cursor cell IS the selection while the
    // cursor sits on it).
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 4,
      stringIndex: 4,
    });
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });

    // AND landing on an EMPTY cell CLEARS the single-note selection
    // (clicking is targeting — the cell gets the cursor, not a note).
    store
      .getState()
      .cursorToCell({ measureIndex: 0, slotOffset: 5, stringIndex: 4 });
    expect(s(store).selection).toBeNull();
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 5,
      stringIndex: 4,
    });
  });
});

describe('active-state chrome hide/show (owner item 2 — FR-12.8.3)', () => {
  // Escape's fallback role hides the chrome (the selection highlight
  // box + the edit-cursor marker — "the active state's visible
  // obviousness") while the STATE stands; every acting action re-shows
  // it. The role LADDER (armed chord first, live gesture stands down)
  // is pinned in the keyboard layer's escapeRoleFor
  // (useEditorKeyboardShortcuts.test.ts).

  it('hides, no-ops while hidden, and re-shows (the state machine)', () => {
    const store = freshStore();
    // GIVEN a selection + cursor (the chrome is visible):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 0, stringIndex: 5 });
    expect(s(store).activeChromeHidden).toBe(false);

    // WHEN Escape's fallback role hides the chrome,
    store.getState().hideActiveChrome();
    // THEN the hide state stands — and the SELECTION/CURSOR STATE is
    // untouched (hiding is not deselecting).
    expect(s(store).activeChromeHidden).toBe(true);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 0 });
    expect(s(store).editCursor).toEqual({
      measureIndex: 0,
      slotOffset: 0,
      stringIndex: 5,
    });

    // AND Escape while hidden is a NO-OP (recorded: re-showing on
    // Escape would fight the hide).
    store.getState().hideActiveChrome();
    expect(s(store).activeChromeHidden).toBe(true);

    // AND the re-show clears it (re-showing while shown is a no-op —
    // the state stands either way):
    store.getState().revealActiveChrome();
    expect(s(store).activeChromeHidden).toBe(false);
    store.getState().revealActiveChrome();
    expect(s(store).activeChromeHidden).toBe(false);
  });

  it('every re-show trigger re-shows: arrows, the fret digit, the insert family', () => {
    // GIVEN the chrome hidden (no cursor yet):
    const store = freshStore();
    store.getState().hideActiveChrome();
    expect(s(store).activeChromeHidden).toBe(true);

    // WHEN an arrow walk lands (every walk rides landCursorOn),
    store.getState().stepCursorTick(1, false);
    // THEN the chrome is back:
    expect(s(store).activeChromeHidden).toBe(false);

    // AND the fret-digit action re-shows too (owner: "press a number
    // then it'd re-highlight and perform the action"):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().hideActiveChrome();
    store.getState().setSelectedNoteFret(3);
    expect(s(store).activeChromeHidden).toBe(false);
    expect(selectedNoteOf(s(store))?.fret).toBe(3);

    // AND the insert family — placeNoteAt (the menu's clicked-cell
    // flyout), insertNoteAtCursor (the digit-entry cursor-cell
    // insert), insertRestAt (the rest row):
    store.getState().hideActiveChrome();
    store.getState().placeNoteAt(1, 5, 8);
    expect(s(store).activeChromeHidden).toBe(false);

    store.getState().hideActiveChrome();
    store
      .getState()
      .setEditCursor({ measureIndex: 1, slotOffset: 10, stringIndex: 0 });
    store.getState().insertNoteAtCursor(3);
    expect(s(store).activeChromeHidden).toBe(false);

    store.getState().hideActiveChrome();
    store.getState().insertRestAt(4, 0);
    expect(s(store).activeChromeHidden).toBe(false);
  });

  it('the pointer-gesture stand-down flag rides the store (the Escape gate reads it — marquee AND move)', () => {
    const store = freshStore();
    // GIVEN the resting state (no gesture live):
    expect(s(store).selectionRangeGestureActive).toBe(false);

    // WHEN the canvas arms a pointer gesture (marquee OR move — the
    // review round extended the stand-down to BOTH: the flag's name
    // keeps its marquee-era spelling, the field doc records why) /
    // ends it,
    store.getState().setSelectionRangeGestureActive(true);
    expect(s(store).selectionRangeGestureActive).toBe(true);
    store.getState().setSelectionRangeGestureActive(false);

    // THEN the flag tracks the gesture lifecycle.
    expect(s(store).selectionRangeGestureActive).toBe(false);
  });

  it('the hide state + gesture flag reset on song/track swaps (the editCursor family)', () => {
    const store = freshStore();
    store.getState().hideActiveChrome();
    store.getState().setSelectionRangeGestureActive(true);
    expect(s(store).activeChromeHidden).toBe(true);

    // A track add (the new track becomes selected) clears both:
    store.getState().addTrack('guitar', 'standard-e');
    expect(s(store).activeChromeHidden).toBe(false);
    expect(s(store).selectionRangeGestureActive).toBe(false);

    // AND an explicit track swap too:
    store.getState().hideActiveChrome();
    store.getState().selectTrack('seed-guitar');
    expect(s(store).activeChromeHidden).toBe(false);

    // AND a song swap:
    store.getState().hideActiveChrome();
    store.getState().createNewSong();
    expect(s(store).activeChromeHidden).toBe(false);
    expect(s(store).selectionRangeGestureActive).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// P5.9 (06 §P5.9): explicit rests + tie entry
// ---------------------------------------------------------------------------

describe('insertRestAt (P5.9 explicit rests)', () => {
  it('places a notated rest filling the gap from the clicked cell', () => {
    const store = freshStore();
    // m1 holds two quarters (onsets 0/4); slot 8 is free. The rest
    // takes the span to the next onset/measure end (8 slots = half).
    store.getState().insertRestAt(1, 8);
    const notes = notesIn(store, 1);
    expect(notes).toHaveLength(3);
    expect(notes[2].fret).toBe(-1);
    expect(notes[2].duration.base).toBe('half');
    // The rest occupies its duration for capacity (like a note).
    const track = selectedTrackOf(s(store));
    expect(measureUsedSlots(s(store).document, track, 1)).toBeCloseTo(16, 6);
    // Placement semantics: the inserted element becomes the selection.
    expect(s(store).selection).toEqual({ measureIndex: 1, noteIndex: 2 });
    expect(s(store).canUndo).toBe(true);
  });

  it('an empty measure takes a whole rest at cell 0', () => {
    const store = freshStore();
    store.getState().insertMeasureAt(0);
    store.getState().insertRestAt(0, 0);
    const notes = notesIn(store, 0);
    expect(notes).toHaveLength(1);
    expect(notes[0].fret).toBe(-1);
    expect(notes[0].duration.base).toBe('whole');
  });

  it('the owner first-beat rest flow: the clicked FIRST column (floor) yields ONE whole rest — not a four-rest decomposition (owner report)', () => {
    // GIVEN the seed's EMPTY 4/4 measure (m4) and the row gate over
    // the cell the first column's centre resolves to:
    const store = freshStore();
    // The cell path maps the clicked column with floor: the centre of
    // column 0 (v = 0.5 — exactly a rounding boundary under the old
    // round mapping, which float dust pushed to slot 1: probe
    // v=0.5000000000000001 → 1) resolves to slot 0.
    expect(restInsertBlockFor(s(store), 4, 0)).toBeNull();

    // WHEN "Insert rest" runs at the cell the first column's centre
    // resolves to (slot 0),
    store.getState().insertRestAt(4, 0);

    // THEN the measure takes ONE whole rest at onset 0 — the old
    // mapping's slot 1 filled [1, 16) = 15 slots with the greedy
    // half/quarter/eighth/sixteenth run at onsets 1/9/13/15 = beats
    // 1.25/3.25/4.25/4.75 (the owner's "rests at beats 3, 4 and 4.75"
    // observation — corrected from 4.5; "those extra rests seem
    // wrong" — they were).
    const notes = notesIn(store, 4);
    expect(notes).toHaveLength(1);
    expect(notes[0].fret).toBe(-1);
    expect(notes[0].duration.base).toBe('whole');
    expect(notes[0].onset).toBe(0);
  });

  it('refuses an occupied onset (honest no-op)', () => {
    const store = freshStore();
    // m1 slot 0 carries the first quarter — the rest must not land on
    // an occupied onset (two elements at one onset is a chord, not a
    // rest).
    store.getState().insertRestAt(1, 0);
    expect(notesIn(store, 1)).toHaveLength(2);
    expect(s(store).canUndo).toBe(false);
  });

  it('refuses out-of-grid cells (honest no-op)', () => {
    const store = freshStore();
    store.getState().insertRestAt(1, 16); // past the 4/4 grid
    store.getState().insertRestAt(1, -1);
    expect(notesIn(store, 1)).toHaveLength(2);
    expect(s(store).canUndo).toBe(false);
  });

  it('inserts a rest at a COVERED cell by truncating the covering run (owner report)', () => {
    // GIVEN m1's quarter at onset 4 spans slots 4–7 (slot 8 is bare):
    // the dense-song census says EVERY cell in a dense tab sits inside
    // some note's span, so the covered cell must become a meaningful
    // insert, not a refusal.
    const store = freshStore();

    // WHEN a rest is inserted at a cell INSIDE that span (slot 5, one
    // slot past the quarter's onset),
    store.getState().insertRestAt(1, 5);

    // THEN the covering quarter TRUNCATES at the clicked onset (the
    // explicit duration edit: width 5 - 4 = 1, a sixteenth) AND the
    // rest run starts AT the clicked cell (5) filling [5, 16) — the
    // measure now holds the truncated note plus the rest run.
    const notes = notesIn(store, 1);
    expect(notes[0].duration.base).toBe('quarter'); // the onset-0 quarter is untouched
    expect(notes[1].duration.base).toBe('sixteenth'); // the covering quarter truncated
    expect(notes[1].onset).toBe(4);
    // The rest run: [5, 16) = 11 slots → half + eighth + sixteenth.
    const rests = notes.slice(2);
    expect(rests).toHaveLength(3);
    expect(rests.every((note) => note.fret === -1)).toBe(true);
    expect(rests[0].onset).toBe(5);
    let width = 0;
    for (const rest of rests) {
      expect(rest.onset).toBe(5 + width);
      width += noteWidthInSlots(
        rest.duration,
        computeSlotGrid({ measureIndex: 0, numerator: 4, denominator: 4 }),
      );
    }
    expect(5 + width).toBe(16); // the run ends at the barline
    // ONE undoable command (the truncate + the rest insert).
    expect(s(store).canUndo).toBe(true);
  });

  it('a covered cell with a HALF covering note truncates exactly and the rest run spans [k, next)', () => {
    // GIVEN m2's half at onset 0 spans slots 0–7 (the next onset is 8):
    const store = freshStore();
    const originalDuration = notesIn(store, 2)[0].duration;

    // WHEN a rest is inserted at slot 4 (truncation width 4 - 0 = 4 —
    // a quarter, EXACTLY representable),
    store.getState().insertRestAt(2, 4);

    // THEN the half truncates EXACTLY to a quarter (width 4 — no bare
    // residue), and the rest run spans [4, 8) — the freed span to the
    // next onset — as a single quarter rest.
    const notes = notesIn(store, 2);
    expect(notes[0].duration.base).toBe('quarter'); // exact truncation
    expect(notes[0].onset).toBe(0);
    const rest = notes.find((note) => note.fret === -1);
    expect(rest?.onset).toBe(4); // the rest starts AT the clicked cell
    expect(rest?.duration.base).toBe('quarter');
    expect(
      noteWidthInSlots(
        rest!.duration,
        computeSlotGrid({ measureIndex: 0, numerator: 4, denominator: 4 }),
      ),
    ).toBe(4); // [4, 8) = 4 slots

    // ONE undo restores the covering note's duration byte-exact.
    store.getState().undo();
    expect(notesIn(store, 2)[0].duration).toEqual(originalDuration);
    expect(notesIn(store, 2)).toHaveLength(2); // half + half
  });

  it('an unrepresentable truncation width leaves a bare hole and the rest still starts at k', () => {
    // GIVEN m2's half at onset 0 spans slots 0–7:
    const store = freshStore();
    const originalDuration = notesIn(store, 2)[0].duration;

    // WHEN a rest is inserted at slot 5 (truncation width 5 - 0 = 5 —
    // no single duration represents it),
    store.getState().insertRestAt(2, 5);

    // THEN the half truncates to the LARGEST representable <= 5 (a
    // quarter, width 4), the residue [4, 5) stays a BARE hole (owner
    // rule: holes render bare, never auto-rests), and the rest run
    // still STARTS AT the clicked cell (5).
    const notes = notesIn(store, 2);
    expect(notes[0].duration.base).toBe('quarter'); // largest representable <= 5
    expect(notes[0].onset).toBe(0);
    // No rest sits in the residue [4, 5): the next element starts at 5.
    const rest = notes.find((note) => note.fret === -1);
    expect(rest).toBeDefined();
    expect(rest?.onset).toBe(5);
    // The bare hole: the truncated note's stored width (4) is SHORTER
    // than its span to the rest's onset (5) — deriveDurations keeps the
    // stored duration, so [4, 5) renders as bare staff.
    expect(
      noteWidthInSlots(
        notes[0].duration,
        computeSlotGrid({ measureIndex: 0, numerator: 4, denominator: 4 }),
      ),
    ).toBe(4);

    // AND ONE undo restores the covering note's duration byte-exact.
    store.getState().undo();
    expect(notesIn(store, 2)[0].duration).toEqual(originalDuration);
    expect(notesIn(store, 2)).toHaveLength(2); // half + half
  });

  it('truncates EVERY chord-run member sharing the covering onset', () => {
    // GIVEN m0's first quarter (onset 0, string 5) carries a stacked
    // chord member (string 4) — the run shares the onset:
    const store = freshStore();
    store.getState().addChordMemberAt(0, 0, 4, 0);
    const runBefore = notesIn(store, 0).slice(0, 2);
    expect(runBefore).toHaveLength(2);
    expect(runBefore[0].duration.base).toBe('quarter');
    expect(runBefore[1].duration.base).toBe('quarter');

    // WHEN a rest is inserted at a covered cell of the run (slot 2,
    // truncation width 2 — an eighth),
    store.getState().insertRestAt(0, 2);

    // THEN BOTH run members truncate to the eighth (the run truncates
    // as one — the in-place duration contract), and the rest starts at
    // the clicked cell.
    const notes = notesIn(store, 0);
    expect(notes[0].duration.base).toBe('eighth');
    expect(notes[1].duration.base).toBe('eighth');
    expect(notes[0].onset).toBe(0);
    expect(notes[1].onset).toBe(0);
    const rest = notes.find((note) => note.fret === -1);
    expect(rest?.onset).toBe(2);

    // AND ONE undo restores both members' duration byte-exact.
    store.getState().undo();
    expect(notesIn(store, 0).slice(0, 2)).toEqual(runBefore);
  });

  it("inserts a rest INSIDE a covering REST's span by truncating the covering rest (owner semantics — rests ride the notes logic)", () => {
    const store = freshStore();
    // GIVEN m1 carries a half rest at the free half (onset 8, span
    // [8, 16)):
    store.getState().insertRestAt(1, 8);
    expect(notesIn(store, 1)).toHaveLength(3);
    expect(notesIn(store, 1)[2].fret).toBe(-1);
    const coveringRestBefore = structuredClone(notesIn(store, 1)[2]);

    // WHEN a rest is requested at a cell INSIDE that rest's span (10),
    // THEN the covering rest TRUNCATES at the clicked onset — the
    // same covering-run logic a covered NOTE has always had (owner
    // semantics report: "if we follow the notes logic then I should be
    // able to add a rest anywhere else"). Truncation width 10 - 8 = 2
    // = an eighth (exact), and the new rest run fills [10, 16) = 6
    // slots as quarter + eighth. A rest never STACKS on a rest — it
    // SPLITS one, by truncation (the pre-fix 'rest-at-cell' refusal
    // is dead).
    store.getState().insertRestAt(1, 10);
    const notes = notesIn(store, 1);
    expect(notes).toHaveLength(5);
    expect(notes[2]).toMatchObject({
      fret: -1,
      onset: 8,
      duration: { base: 'eighth' },
    });
    expect(
      notes.slice(3).map((note) => [note.onset, note.duration.base]),
    ).toEqual([
      [10, 'quarter'],
      [14, 'eighth'],
    ]);

    // AND ONE undo restores the covering rest's duration byte-exact.
    store.getState().undo();
    expect(notesIn(store, 1)[2]).toEqual(coveringRestBefore);
    expect(notesIn(store, 1)).toHaveLength(3);
  });

  it("refuses a rest at a note's own onset (occupied onset)", () => {
    const store = freshStore();
    // GIVEN m1's quarter at onset 4:
    // WHEN a rest is requested at the quarter's OWN onset (4),
    // THEN the insertion refuses — the truncation width would be zero
    // and a rest cannot share a note's onset (rest-leader exclusion).
    store.getState().insertRestAt(1, 4);
    expect(notesIn(store, 1)).toHaveLength(2);
    expect(s(store).canUndo).toBe(false);
  });

  it('fills non-representable spans with a RUN of rests (the probed corners 5/7/9/10/11/13/15)', () => {
    // GIVEN each probed span width — no single base+dots value
    // represents them (durationForWidth returns null), so the old
    // code fell back to a hardcoded quarter and left bare slots
    // behind (5-slot gap → quarter fills 4, 1 slot bare):
    const grid44 = computeSlotGrid({
      measureIndex: 0,
      numerator: 4,
      denominator: 4,
    });
    for (const span of [5, 7, 9, 10, 11, 13, 15]) {
      const store = freshStore();
      store.getState().insertMeasureAt(0); // an empty 4/4 measure
      const clickedSlot = 16 - span;

      // WHEN a rest is inserted at the cell leaving exactly `span`
      // slots to the measure end,
      store.getState().insertRestAt(0, clickedSlot);

      // THEN the run starts AT the clicked slot, its onsets advance
      // consecutively, every element is a rest, and the widths sum to
      // the span — the run ENDS at the barline (never a hole).
      const notes = notesIn(store, 0);
      expect(notes.length).toBeGreaterThan(1);
      let width = 0;
      for (const note of notes) {
        expect(note.fret).toBe(-1);
        expect(note.onset).toBe(clickedSlot + width);
        width += noteWidthInSlots(note.duration, grid44);
      }
      expect(width).toBe(span);
      expect(clickedSlot + width).toBe(16);
    }
  });

  it('decomposes the 6/8 span-5 corner (half + eighth, onsets 1 and 5)', () => {
    const store = freshStore();
    // GIVEN m4 switched to 6/8 (slot = eighth, 6 slots per measure —
    // the compound grid's base widths differ from 4/4):
    store.getState().setTimeSignatureAt(4, 6, 8);
    const grid68 = computeSlotGrid({
      measureIndex: 4,
      numerator: 6,
      denominator: 8,
    });

    // WHEN a rest is inserted at slot 1 (span 5 to the measure end),
    store.getState().insertRestAt(4, 1);

    // THEN the run fills the span exactly: half (4 slots) + eighth
    // (1 slot), onsets advancing 1 → 5, the run ends at the barline.
    const notes = notesIn(store, 4);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatchObject({
      fret: -1,
      onset: 1,
      duration: { base: 'half', dots: 0, triplet: false },
    });
    expect(notes[1]).toMatchObject({
      fret: -1,
      onset: 5,
      duration: { base: 'eighth', dots: 0, triplet: false },
    });
    const endSlot =
      (notes[1].onset as number) + noteWidthInSlots(notes[1].duration, grid68);
    expect(endSlot).toBe(6);
  });

  it('undo removes the rest as one entry', () => {
    const store = freshStore();
    store.getState().insertRestAt(1, 8);
    store.getState().undo();
    expect(notesIn(store, 1)).toHaveLength(2);
    expect(s(store).canRedo).toBe(true);
    store.getState().redo();
    expect(notesIn(store, 1)).toHaveLength(3);
  });
});

describe('insertRestAt over a covering REST (owner semantics — the rest-insert sibling of the covered-note truncation)', () => {
  // OWNER QUOTE (verbatim): "one more fix, the way rests are applied
  // seems like they follow a much earlier version of our cell
  // processing. If I add a whole rest at the first beat of a 4/4
  // measure then I cannot add another rest within that measure. If we
  // follow the notes logic then I should be able to add a rest
  // anywhere else and it would recalculate the rest length (and need
  // to adjust the image) based on the music as written." The covering
  // rest truncates like a covering note; the IMAGE follows because the
  // glyph is duration-driven (the e2e pins the whole → half re-render).

  const grid44 = computeSlotGrid({
    measureIndex: 0,
    numerator: 4,
    denominator: 4,
  });

  it('a whole rest truncated at a REPRESENTABLE k splits exactly (whole → half + half)', () => {
    // GIVEN the seed's EMPTY 4/4 measure (m4) and a whole rest at the
    // first beat:
    const store = freshStore();
    store.getState().insertRestAt(4, 0);
    const wholeBefore = structuredClone(notesIn(store, 4)[0]);
    expect(wholeBefore).toMatchObject({
      fret: -1,
      onset: 0,
      duration: { base: 'whole' },
    });

    // WHEN a rest is inserted at beat 3 (slot 8 — past the covering
    // rest's onset),
    store.getState().insertRestAt(4, 8);

    // THEN the covering rest RECALCULATES its length (the owner's
    // words): it truncates to the largest representable width <= 8 —
    // an exact half — and the new rest fills [8, 16) as a half. The
    // measure reads half + half.
    const notes = notesIn(store, 4);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatchObject({
      fret: -1,
      onset: 0,
      duration: { base: 'half' },
    });
    expect(notes[1]).toMatchObject({
      fret: -1,
      onset: 8,
      duration: { base: 'half' },
    });

    // AND ONE undo restores the whole rest byte-exact.
    store.getState().undo();
    expect(notesIn(store, 4)).toEqual([wholeBefore]);
  });

  it('a whole rest truncated at an UNREPRESENTABLE k leaves the residue a bare hole', () => {
    // GIVEN the whole rest at beat 1:
    const store = freshStore();
    store.getState().insertRestAt(4, 0);

    // WHEN a rest is inserted at slot 5 (truncation width 5 — no
    // single duration represents it),
    store.getState().insertRestAt(4, 5);

    // THEN the whole rest truncates to the largest representable
    // <= 5 (a quarter, width 4), the residue [4, 5) stays a BARE hole
    // (owner rule: holes render bare, never auto-rests), and the new
    // run STARTS AT the clicked cell filling [5, 16) = 11 slots as
    // half + eighth + sixteenth.
    const notes = notesIn(store, 4);
    expect(notes[0]).toMatchObject({
      fret: -1,
      onset: 0,
      duration: { base: 'quarter' },
    });
    // The bare hole: the truncated rest's stored width (4) is SHORTER
    // than its span to the next element's onset (5) — deriveDurations
    // keeps the stored duration, so [4, 5) renders as bare staff.
    expect(noteWidthInSlots(notes[0].duration, grid44)).toBe(4);
    const inserted = notes.slice(1);
    expect(inserted.map((note) => note.onset)).toEqual([5, 13, 15]);

    // AND ONE undo restores the whole rest byte-exact.
    store.getState().undo();
    expect(notesIn(store, 4)[0]).toMatchObject({
      fret: -1,
      onset: 0,
      duration: { base: 'whole' },
    });
  });

  it("refuses a rest at a covering REST's OWN onset (zero-width truncation — occupied-onset)", () => {
    const store = freshStore();
    store.getState().insertRestAt(4, 0); // the whole rest at beat 1
    const before = s(store).document;

    // WHEN a rest is requested at the covering rest's OWN onset (0),
    // THEN the insertion refuses — the truncation width would be
    // zero (the pre-fix 'rest-at-cell' refusal's zero-width case,
    // now stated by 'occupied-onset' like the note case).
    store.getState().insertRestAt(4, 0);
    expect(notesIn(store, 4)).toHaveLength(1);
    expect(s(store).document).toBe(before);
    // The refused call minted NO undo entry of its own: the stack
    // holds exactly ONE entry (the whole-rest insert above) — undo
    // once removes the whole rest itself.
    store.getState().undo();
    expect(notesIn(store, 4)).toHaveLength(0);
  });

  it('a rest inside a rest RUN truncates the covering member (the run is the rest itself — rests never stack)', () => {
    const store = freshStore();
    // GIVEN m4's run at slot 4: span 12 = half + quarter (onsets 4,
    // 12) — the decomposition's multi-element run:
    store.getState().insertRestAt(4, 4);
    const runBefore = structuredClone(notesIn(store, 4));
    expect(runBefore.map((note) => [note.onset, note.duration.base])).toEqual([
      [4, 'half'],
      [12, 'quarter'],
    ]);

    // WHEN a rest is inserted at slot 6 (INSIDE the head member's
    // span [4, 12)),
    store.getState().insertRestAt(4, 6);

    // THEN the covering member (the half at 4 — the run's head; a
    // rest's run member set is ITSELF) truncates to an eighth, and
    // the new run fills [6, 12) = 6 slots as quarter + eighth. The
    // tail quarter at 12 stands untouched.
    const notes = notesIn(store, 4);
    expect(notes.map((note) => [note.onset, note.duration.base])).toEqual([
      [4, 'eighth'],
      [6, 'quarter'],
      [10, 'eighth'],
      [12, 'quarter'],
    ]);

    // AND ONE undo restores the whole run byte-exact.
    store.getState().undo();
    expect(notesIn(store, 4)).toEqual(runBefore);
  });
});

describe('restInsertBlockFor (the insert-rest row gate — the planner is the ONE source)', () => {
  it('enables free AND covered cells; refuses the planner conditions with distinct reasons', () => {
    const store = freshStore();
    // GIVEN the seed's m1 (two quarters at onsets 0/4, the half free):

    // WHEN the gate is asked about a FREE cell (slot 8 — the empty
    // half), THEN the row opens (null).
    expect(restInsertBlockFor(s(store), 1, 8)).toBeNull();

    // WHEN the gate is asked about a COVERED cell (slot 5 — inside the
    // quarter at onset 4's span), THEN the row OPENS (null): the
    // covering run truncates, so the operation is possible. THIS is
    // the owner-report fix — the old coverage gate refused here.
    expect(restInsertBlockFor(s(store), 1, 5)).toBeNull();

    // WHEN the gate is asked about a note's OWN onset (slot 4), THEN
    // it refuses 'occupied-onset' (truncation width would be zero).
    expect(restInsertBlockFor(s(store), 1, 4)).toBe('occupied-onset');

    // WHEN the cell is out of grid (slot 16), THEN it refuses
    // 'no-room' (the catch-all for a cell with no planable span).
    expect(restInsertBlockFor(s(store), 1, 16)).toBe('no-room');

    // WHEN the measure index is stale (99), THEN it refuses 'no-room'.
    expect(restInsertBlockFor(s(store), 99, 0)).toBe('no-room');

    // OWNER SEMANTICS: a cell INSIDE a rest's span is NO LONGER a
    // refusal — the covering rest truncates like a covered note's run
    // (the 'rest-at-cell' refusal is dead; owner semantics report).
    // Place a rest, then gate a cell inside its span: the row OPENS.
    store.getState().insertRestAt(1, 8);
    expect(restInsertBlockFor(s(store), 1, 10)).toBeNull();

    // And the rest's OWN onset refuses 'occupied-onset' — zero-width
    // truncation (the condition the pre-fix 'rest-at-cell' covered at
    // the onset, now stated by the shared condition).
    expect(restInsertBlockFor(s(store), 1, 8)).toBe('occupied-onset');
  });

  it('agrees with the action: every gate refusal is an action no-op and vice versa', () => {
    const store = freshStore();
    // GIVEN a covered cell the gate OPENS (slot 5):
    expect(restInsertBlockFor(s(store), 1, 5)).toBeNull();
    // WHEN the action runs there, THEN it inserts (the gate did not
    // lie): the covering quarter truncates + the rest lands.
    store.getState().insertRestAt(1, 5);
    expect(notesIn(store, 1)).toHaveLength(5);

    // AND a cell the gate refuses leaves the document untouched:
    const before = s(store).document;
    store.getState().insertRestAt(1, 4); // occupied onset — refused
    expect(s(store).document).toBe(before);
  });

  it('agrees on the rest-covered cell: the gate opens, the action truncates (owner semantics)', () => {
    const store = freshStore();
    // GIVEN m1's half rest at onset 8 (span [8, 16)):
    store.getState().insertRestAt(1, 8);

    // WHEN the gate is asked about a cell INSIDE the rest's span,
    // THEN it OPENS — the covering rest truncates (the pre-fix
    // 'rest-at-cell' refusal is dead)...
    expect(restInsertBlockFor(s(store), 1, 10)).toBeNull();
    // WHEN the action runs there, THEN it truncates + inserts (the
    // gate did not lie — both read the ONE planner): the half rest
    // truncates to an eighth at 8 + the run fills [10, 16).
    store.getState().insertRestAt(1, 10);
    const notes = notesIn(store, 1);
    expect(notes).toHaveLength(5);
    expect(notes[2]).toMatchObject({
      fret: -1,
      onset: 8,
      duration: { base: 'eighth' },
    });

    // AND a cell the gate REFUSES leaves the document untouched —
    // the rest's own onset (zero-width truncation):
    const before = s(store).document;
    expect(restInsertBlockFor(s(store), 1, 8)).toBe('occupied-onset');
    store.getState().insertRestAt(1, 8);
    expect(s(store).document).toBe(before);
  });
});

describe('tie entry (P5.9, 06 §P5.9)', () => {
  // A fresh empty measure hosts two same-pitch same-string notes —
  // the seed carries no such pair (every m0 note is a different
  // string), so the pair is built through the placement flow.
  function tieSetup(): Store {
    const store = freshStore();
    store.getState().insertMeasureAt(0); // empty 4/4 measure
    store.getState().placeNoteAt(0, 5, 0); // whole, string 5
    store.getState().placeNoteAt(0, 5, 4); // subdivides: two eighths+
    return store;
  }

  it('canTieSelectedNoteForwardFor gates the menu row', () => {
    const store = tieSetup();
    // n0 (string 5) is followed by n1 (string 5, same fret) — eligible.
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    expect(canTieSelectedNoteForwardFor(s(store))).toBe(true);
    // The LAST note has no successor — ineligible.
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });
    expect(canTieSelectedNoteForwardFor(s(store))).toBe(false);
  });

  it('tieSelectedNote marks the pair; untieSelectedNote clears it', () => {
    const store = tieSetup();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });

    store.getState().tieSelectedNote();
    let notes = notesIn(store, 0);
    expect(notes[0].tie).toEqual({ starts: true, stops: false });
    expect(notes[1].tie).toEqual({ starts: false, stops: true });

    store.getState().untieSelectedNote();
    notes = notesIn(store, 0);
    expect(notes[0].tie).toBeUndefined();
    expect(notes[1].tie).toBeUndefined();
  });

  it('tieSelectedNote is a no-op when the successor is ineligible', () => {
    const store = tieSetup();
    // The LAST note has no successor — the action refuses silently
    // (the menu condition-disables; the store never throws).
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });
    const documentBefore = s(store).document;
    store.getState().tieSelectedNote();
    expect(notesIn(store, 0)[1].tie).toBeUndefined();
    // The document identity is untouched — no command ran.
    expect(s(store).document).toBe(documentBefore);
  });

  it('untieSelectedNote is a no-op on a note without a tie', () => {
    const store = tieSetup();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    const documentBefore = s(store).document;
    store.getState().untieSelectedNote();
    expect(notesIn(store, 0)[0].tie).toBeUndefined();
    expect(s(store).document).toBe(documentBefore);
  });
});

describe('copy / cut / paste semantics', () => {
  it('copy captures the selected note; paste inserts it before the selection', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });
    store.getState().copySelection();
    expect(s(store).clipboard?.notes).toHaveLength(1);

    store.getState().pasteAtSelection();
    const notes = notesIn(store, 1);
    expect(notes).toHaveLength(3); // 2 existing + 1 pasted
    // Pasted note lands BEFORE the selected position (index 0): same
    // string/fret as the copy; its onset differs (0 vs the original 4).
    expect(notes[0].string).toBe(notes[1].string);
    expect(notes[0].fret).toBe(notes[1].fret);
    expect((notes[0].onset as number) < (notes[1].onset as number)).toBe(true);
    // Selection shifted right by the pasted count.
    expect(s(store).selection).toEqual({ measureIndex: 1, noteIndex: 1 });
  });

  it('paste refuses when the measure cannot hold the sequence', () => {
    const store = freshStore();
    // Copy a whole-note-equivalent... m0 uses a quarter; copy from m2's
    // half note, then paste into full m0 → no room.
    store.getState().selectNote({ measureIndex: 2, noteIndex: 0 });
    store.getState().copySelection(); // half note (8 slots)
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().pasteAtSelection();
    expect(notesIn(store, 0)).toHaveLength(4); // unchanged (16+8 > 16)
  });

  it('cut copies AND deletes in one flow (the gap is absorbed, no rest)', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 1, noteIndex: 1 });
    store.getState().cutSelection();
    const notes = notesIn(store, 1);
    expect(notes).toHaveLength(1); // the leader's span stretches across
    expect(notes[0].duration.base).toBe('whole'); // span 16 → whole
    expect(s(store).clipboard?.notes).toHaveLength(1);
    // Selection fell back to the previous note of the measure.
    expect(s(store).selection).toEqual({ measureIndex: 1, noteIndex: 0 });
  });

  it('delete removes the onset and re-times — no rest, no left-pull', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });
    store.getState().deleteSelectedNote();
    const notes = notesIn(store, 0);
    expect(notes).toHaveLength(3); // the deleted note is GONE, not a rest
    expect(notes.every((n) => n.fret !== -1)).toBe(true);
    // The right-hand onsets never shifted...
    expect(notes.map((n) => n.onset)).toEqual([0, 8, 12]);
    // ...and the leader's span stretched across the freed cells (its
    // stored duration clamps: span 8 = a half).
    expect(notes[0].duration.base).toBe('half');
  });

  it('paste drops notes whose string index is out of range for the track', () => {
    const store = freshStore();
    // Forge a clipboard with an out-of-range string (cross-instrument
    // judgment call: drop, never corrupt the target track).
    store.setState({
      clipboard: {
        notes: [
          {
            string: 0,
            fret: 0,
            duration: { base: 'quarter', dots: 0, triplet: false },
          },
          {
            string: 99,
            fret: 3,
            duration: { base: 'quarter', dots: 0, triplet: false },
          },
        ],
        sourceTrackId: 'other-track',
      },
    });
    store.getState().selectNote({ measureIndex: 1, noteIndex: 1 });
    store.getState().pasteAtSelection();
    const notes = notesIn(store, 1);
    expect(notes).toHaveLength(3); // 2 existing + 1 pasteable
    expect(notes.every((n) => n.string < 6)).toBe(true);
  });

  it('pasteIntoMeasureEnd appends to the given measure', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().copySelection();
    store.getState().pasteIntoMeasureEnd(1);
    expect(notesIn(store, 1)).toHaveLength(3);
  });
});

describe('paste gate — P5.2 shared planner (owner report: "paste in the right-click menu doesn\'t work?")', () => {
  // The seed's measures carry NO onsets (legacy); any edit through
  // normalizeOnsets assigns them. The old gate branched on onset
  // presence, so the SAME paste was disabled before an edit and
  // enabled after it. The shared planner normalizes onsets for both
  // states — the answers must agree.

  // P5.2 review-round fixtures: LEGACY (onset-free) measures whose
  // normalizeOnsets cursor is FRACTIONAL — a triplet quarter is 16/6
  // slots, so the minted onsets drift off the integers.
  const TRIPLET_QUARTER: NoteDuration = {
    base: 'quarter',
    dots: 0,
    triplet: true,
  };
  const TRIPLET_EIGHTH: NoteDuration = {
    base: 'eighth',
    dots: 0,
    triplet: true,
  };
  const QUARTER: NoteDuration = { base: 'quarter', dots: 0, triplet: false };

  /** A legacy note (NO onset — the pre-onset shape normalizeOnsets
   *  mints onsets for). */
  function legacyNote(duration: NoteDuration, stringIndex: number): Note {
    return { string: stringIndex, fret: 0, duration };
  }

  /** A one-track song whose single measure carries `notes` with NO
   *  onsets — the legacy shape the review pins normalize on the fly. */
  function legacySong(notes: readonly Note[]): TabDocument {
    return {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      tracks: [
        {
          id: 'legacy-guitar',
          name: 'Legacy Guitar',
          instrument: {
            kind: 'fretted',
            instrumentId: 'guitar',
            tuning: { strings: [40, 45, 50, 55, 59, 64] },
          },
          connected: true,
          measures: [{ clef: 'tab', voices: [{ notes: [...notes] }] }],
        },
      ],
    };
  }

  it('canPasteIntoSelectionFor refuses a full measure in BOTH legacy and normalized states (no edit-history-dependent enablement)', () => {
    // GIVEN a quarter copied from m0 and m2n0 selected (m2 is
    // half + half — 16/16 slots, no room):
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().copySelection();
    store.getState().selectNote({ measureIndex: 2, noteIndex: 0 });

    // WHEN the gate is asked in the LEGACY state (fresh seed),
    // THEN it refuses:
    expect(canPasteIntoSelectionFor(s(store))).toBe(false);

    // WHEN m2 is normalized by a no-op duration edit (the same music
    // with onsets assigned — the state ANY edit produces),
    store
      .getState()
      .setSelectedNoteDuration({ base: 'half', dots: 0, triplet: false });

    // THEN the gate must AGREE with the legacy answer (the old split
    // enabled the row here — and the paste silently truncated the
    // tail half note to fit):
    expect(canPasteIntoSelectionFor(s(store))).toBe(false);
  });

  it('pasteAtSelection on a normalized full measure refuses WITHOUT truncating the tail note', () => {
    // GIVEN the normalized full m2 with m2n0 selected and a quarter
    // on the clipboard:
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().copySelection();
    store.getState().selectNote({ measureIndex: 2, noteIndex: 0 });
    store
      .getState()
      .setSelectedNoteDuration({ base: 'half', dots: 0, triplet: false });

    // WHEN paste runs,
    store.getState().pasteAtSelection();

    // THEN the measure is untouched and the tail half is STILL a half
    // (the old onset gate allowed the paste and deriveDurations
    // clamped the tail — silent data loss):
    const after = notesIn(store, 2);
    expect(after).toHaveLength(2);
    expect(after[1].duration.base).toBe('half');
    expect(after.map((n) => n.onset)).toEqual([0, 8]);
  });

  it('pasteAtSelection with room inserts the note and shifts the onsets right (P5.2 planner)', () => {
    // GIVEN a quarter copied from m0 and m1n1 selected (m1: two
    // quarters — onsets 0 and 4 after normalization):
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().copySelection();
    store.getState().selectNote({ measureIndex: 1, noteIndex: 1 });

    // WHEN paste runs,
    store.getState().pasteAtSelection();

    // THEN the pasted quarter takes the selection's onset (4) and the
    // old m1n1 shifts to 8 — spans stay exact, selection lands after
    // the pasted note:
    const notes = notesIn(store, 1);
    expect(notes).toHaveLength(3);
    expect(notes.map((n) => n.onset)).toEqual([0, 4, 8]);
    expect(s(store).selection).toEqual({ measureIndex: 1, noteIndex: 2 });
  });

  it('pastePlanForMeasureEnd lands after the last notated width (append at the measure end)', () => {
    // GIVEN a quarter copied from m0 and m1 as the target (its
    // quarters end at onset 4 + width 4 = 8):
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().copySelection();

    // WHEN the measure-end plan is built,
    const plan = pastePlanForMeasureEnd(s(store), 1);

    // THEN the paste lands AFTER the last notated width (8 — the
    // measure END, not the measure start):
    expect(plan).not.toBeNull();
    expect(plan!.pastedCount).toBe(1);
    expect(plan!.notes.map((n) => n.onset)).toEqual([0, 4, 8]);
  });

  it('canPasteIntoMeasureFor refuses full/unknown measures and accepts a roomy one', () => {
    // GIVEN a quarter copied from m1:
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });
    store.getState().copySelection();

    // THEN m0 (four quarters — full) refuses, m1 (half empty) allows,
    // and an unknown measure refuses without throwing:
    expect(canPasteIntoMeasureFor(s(store), 0)).toBe(false);
    expect(canPasteIntoMeasureFor(s(store), 1)).toBe(true);
    expect(canPasteIntoMeasureFor(s(store), 99)).toBe(false);
  });

  it('pastePlanForSelection refuses without a clipboard or without a selection (honest null)', () => {
    // GIVEN a fresh store (no clipboard, no selection):
    const store = freshStore();

    // THEN the plan is null…
    expect(pastePlanForSelection(s(store))).toBeNull();

    // WHEN a note is selected but the clipboard is still empty,
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });

    // THEN the plan stays null (the menu disables the row with
    // "Nothing on the clipboard"):
    expect(pastePlanForSelection(s(store))).toBeNull();
  });

  it('pastePlanForSelection on a legacy triplet measure refuses WITHOUT throwing (fractional minted onsets disable the row instead of crashing apply — review chain A)', () => {
    // GIVEN a LEGACY (onset-free) measure of two triplet quarters —
    // normalizeOnsets' cursor goes fractional from the first note
    // (triplet quarter = 16/6 slots) — and a two-note triplet
    // clipboard:
    const store = freshStore();
    store.getState().hydrateSong({
      id: 'legacy-triplet-song',
      title: 'Legacy Triplets',
      document: legacySong([
        legacyNote(TRIPLET_QUARTER, 0),
        legacyNote(TRIPLET_QUARTER, 1),
      ]),
    });
    store.setState({
      clipboard: {
        notes: [legacyNote(TRIPLET_QUARTER, 2), legacyNote(TRIPLET_QUARTER, 3)],
        sourceTrackId: 'legacy-guitar',
      },
    });
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });

    // WHEN the planner runs,
    const plan = pastePlanForSelection(s(store));

    // THEN it refuses WITHOUT throwing: the minted onsets (0 and
    // 16/6 — fractional) would survive the span check (the triplet
    // widths fit their spans exactly), but notesSequenceFits and
    // layoutTrack REJECT non-integer onsets — an enabled row would
    // throw RangeError on apply. The integer guard disables the row
    // honestly instead:
    expect(plan).toBeNull();
    expect(canPasteIntoSelectionFor(s(store))).toBe(false);

    // AND the action is a no-op that does not throw (the document is
    // untouched):
    expect(() => store.getState().pasteAtSelection()).not.toThrow();
    expect(notesIn(store, 0)).toHaveLength(2);
  });

  it("pastePlanForMeasureEnd accepts the exact fit adjacent to a fractional span (the epsilon mirror of derive's clamp tolerance — review chain B)", () => {
    // GIVEN a legacy measure [triplet quarter, quarter, triplet
    // eighth, quarter]: normalizeOnsets mints onsets [0, 16/6,
    // 16/6+4, 16/6+4+4/3], and the quarter at 16/6 spans
    // (16/6+4) - 16/6 = 3.9999999999999996 — an exact fit in real
    // arithmetic, one ulp under in floating point. derive's clamp
    // (largestRepresentableUnder) carries the +1e-6 tolerance and
    // keeps the quarter losslessly, so the planner must accept too:
    const store = freshStore();
    store.getState().hydrateSong({
      id: 'legacy-fractional-span-song',
      title: 'Fractional Span',
      document: legacySong([
        legacyNote(TRIPLET_QUARTER, 0),
        legacyNote(QUARTER, 1),
        legacyNote(TRIPLET_EIGHTH, 2),
        legacyNote(QUARTER, 3),
      ]),
    });
    store.setState({
      clipboard: {
        notes: [legacyNote(QUARTER, 4)],
        sourceTrackId: 'legacy-guitar',
      },
    });

    // WHEN the measure-end plan is built (the last note ends at
    // 16/6+4+4/3 ≈ 8, so the paste lands at the INTEGER onset 12 —
    // the integer guard passes, and nothing shifts):
    const plan = pastePlanForMeasureEnd(s(store), 0);

    // THEN the plan is NON-NULL: storedSpansFit mirrors derive's
    // epsilon (width <= span + 1e-6) and accepts the exact fits
    // instead of refusing on the 3.9999999999999996 dust — the old
    // `<= span` refused a paste derive would keep losslessly:
    expect(plan).not.toBeNull();
    expect(plan!.pastedCount).toBe(1);
    expect(plan!.notes.map((note) => note.onset)).toEqual([
      0,
      16 / 6,
      16 / 6 + 4,
      16 / 6 + 4 + 4 / 3,
      12,
    ]);
    expect(canPasteIntoMeasureFor(s(store), 0)).toBe(true);
  });
});

describe('duration + fret editing', () => {
  it('setSelectedNoteDuration replaces the note duration when it fits', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 2, noteIndex: 0 }); // half
    store
      .getState()
      .setSelectedNoteDuration({ base: 'quarter', dots: 0, triplet: false });
    expect(notesIn(store, 2)[0].duration.base).toBe('quarter');
  });

  it('setSelectedNoteDuration refuses an overflowing duration', () => {
    const store = freshStore();
    // m1: two quarters (8 slots). Switch one to a whole (16) → 8-4+16=20 > 16.
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });
    store
      .getState()
      .setSelectedNoteDuration({ base: 'whole', dots: 0, triplet: false });
    expect(notesIn(store, 1)[0].duration.base).toBe('quarter');
  });

  it('a duration change lands IN PLACE without moving notes (owner review)', () => {
    const store = freshStore();
    // Seed m1 notes carry NO onsets until normalized (legacy shape):
    // the old implementation matched `onset === undefined` and stamped
    // the duration onto EVERY note (owner-reported "flag on the
    // neighbour" bug); the re-time era then moved the follower (owner
    // review: timing changes never MOVE notes). In place: the run's
    // stored duration changes; every other note keeps its onset AND
    // its duration — the freed cells become a hole.
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });
    store.getState().setSelectedNoteDuration({
      base: 'sixteenth',
      dots: 0,
      triplet: false,
    });
    const notes = notesIn(store, 1);
    expect(notes[0].duration.base).toBe('sixteenth');
    expect(notes[1].onset).toBe(4);
    expect(notes[1].duration.base).toBe('quarter');
  });

  it("a duration change applies to EVERY selected note (group-aware — the menu's Duration ▸ acts on the selection)", () => {
    const store = freshStore();
    const eighth: NoteDuration = {
      base: 'eighth',
      dots: 0,
      triplet: false,
    };
    // GIVEN two quarter notes of m0 selected (m0 carries four
    // quarters — 16 slots full; the pair shrinks to 4, the sequence
    // still fits — the group gate proves EVERY member's span):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 0, noteIndex: 1 });
    expect(canSetSelectedNoteDurationFor(s(store), eighth)).toBe(true);

    // WHEN the duration edit runs,
    store.getState().setSelectedNoteDuration(eighth);

    // THEN EVERY selected note changes — the store iterates the
    // selection keys (verified at the source: the group-awareness
    // the menu's Duration ▸ rows rely on):
    expect(notesIn(store, 0)[0].duration.base).toBe('eighth');
    expect(notesIn(store, 0)[1].duration.base).toBe('eighth');
    // AND the unselected neighbour is untouched:
    expect(notesIn(store, 0)[2].duration.base).toBe('quarter');
    // AND ONE undo restores the pair (the multi-measure-capable edit
    // composes into ONE undoable entry):
    store.getState().undo();
    expect(notesIn(store, 0)[0].duration.base).toBe('quarter');
    expect(notesIn(store, 0)[1].duration.base).toBe('quarter');
  });

  it('setSelectedNoteFret goes through the coalescing command', () => {
    let clock = 0;
    const store = freshStore({ now: () => clock });
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });
    clock += 100;
    store.getState().setSelectedNoteFret(3);
    clock += 100;
    store.getState().setSelectedNoteFret(5);
    expect(notesIn(store, 0)[1].fret).toBe(5);
    // UR-2: both digit edits coalesced into ONE undo entry.
    expect(s(store).canUndo).toBe(true);
    store.getState().undo();
    expect(notesIn(store, 0)[1].fret).toBe(0); // straight back to the seed
  });
});

describe('setSelectedNoteTechnique (P3.2, FR-4.x entry)', () => {
  it('applies a technique to the selected note', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });
    store.getState().setSelectedNoteTechnique({ type: 'bend', value: 0.5 });
    expect(notesIn(store, 0)[1].effect).toEqual({ type: 'bend', value: 0.5 });
  });

  it('null removes the technique (key gone, not undefined-valued)', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });
    store.getState().setSelectedNoteTechnique({ type: 'slide' });
    store.getState().setSelectedNoteTechnique(null);
    const note = notesIn(store, 0)[1] as Partial<
      ReturnType<typeof notesIn>[number]
    >;
    expect('effect' in note).toBe(false);
  });

  it('technique edits coalesce into one undo entry (UR-2)', () => {
    let clock = 0;
    const store = freshStore({ now: () => clock });
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });
    clock += 100;
    store.getState().setSelectedNoteTechnique({ type: 'bend', value: 0.25 });
    clock += 100;
    store.getState().setSelectedNoteTechnique({ type: 'bend', value: 1 });
    expect(notesIn(store, 0)[1].effect).toEqual({ type: 'bend', value: 1 });
    store.getState().undo();
    // One coalesced entry: straight back to the seed (no technique).
    expect(notesIn(store, 0)[1].effect).toBeUndefined();
  });

  it('is a no-op without a selection', () => {
    const store = freshStore();
    store.getState().setSelectedNoteTechnique({ type: 'vibrato' });
    expect(s(store).canUndo).toBe(false);
    expect(notesIn(store, 0).every((note) => note.effect === undefined)).toBe(
      true,
    );
  });

  it('a MULTI-selection stays PRIMARY-only at the action — the menu GATES the row (the recorded verdict)', () => {
    const store = freshStore();
    // GIVEN a 2-note selection (m0n0 clicked — the head — m0n1
    // toggled in):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 0, noteIndex: 1 });

    // WHEN the technique action runs,
    store.getState().setSelectedNoteTechnique({ type: 'slide' });

    // THEN ONLY the head carries the effect — the action addresses
    // the PRIMARY selection (the selection.ts primary rule). The
    // menu GATES the technique row over a group instead
    // (menuItems' TECHNIQUE_GROUP_CONDITION — the honest-gate
    // decision, recorded): this pin reddens if the action ever
    // becomes group-aware, forcing the verdict to be re-recorded
    // with it.
    expect(notesIn(store, 0)[0].effect).toEqual({ type: 'slide' });
    expect(notesIn(store, 0)[1].effect).toBeUndefined();
  });
});

describe('measure operations', () => {
  it('insertMeasureAfterSelection inserts and keeps the selection put', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });
    store.getState().insertMeasureAfterSelection();
    expect(selectedTrackOf(s(store)).measures).toHaveLength(6);
    expect(firstVoiceNotes(selectedTrackOf(s(store)).measures[1])).toHaveLength(
      2,
    );
    expect(s(store).selection).toEqual({ measureIndex: 1, noteIndex: 0 });
    expect(firstVoiceNotes(selectedTrackOf(s(store)).measures[2])).toHaveLength(
      0,
    );
  });

  it('insertMeasureBeforeSelection shifts the selection right', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 2, noteIndex: 1 });
    store.getState().insertMeasureBeforeSelection();
    expect(selectedTrackOf(s(store)).measures).toHaveLength(6);
    expect(s(store).selection).toEqual({ measureIndex: 3, noteIndex: 1 });
  });

  it('insertMeasureAt inserts at the absolute index and shifts the selection', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 2, noteIndex: 0 });
    store.getState().insertMeasureAt(1);
    expect(selectedTrackOf(s(store)).measures).toHaveLength(6);
    expect(firstVoiceNotes(selectedTrackOf(s(store)).measures[1])).toHaveLength(
      0,
    );
    // Insertion at 1 ≤ selection measure 2 → selection shifts right.
    expect(s(store).selection).toEqual({ measureIndex: 3, noteIndex: 0 });
  });

  it('insert without selection appends at the end', () => {
    const store = freshStore();
    store.getState().insertMeasureAfterSelection();
    expect(selectedTrackOf(s(store)).measures).toHaveLength(6);
  });

  it('deleteMeasureAt removes the measure and clears a selection inside it', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });
    store.getState().deleteMeasureAt(1);
    expect(selectedTrackOf(s(store)).measures).toHaveLength(4);
    expect(s(store).selection).toBeNull();
  });

  it('deleteMeasureAt shifts a selection after the deleted measure', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 3, noteIndex: 0 });
    store.getState().deleteMeasureAt(1);
    expect(s(store).selection).toEqual({ measureIndex: 2, noteIndex: 0 });
  });

  it('deleteMeasureAt refuses on the last remaining measure', () => {
    const store = freshStore();
    // Shrink to one measure by deleting three times, then try again.
    store.getState().deleteMeasureAt(3);
    store.getState().deleteMeasureAt(2);
    expect(selectedTrackOf(s(store)).measures).toHaveLength(3);
    store.getState().deleteMeasureAt(1);
    expect(selectedTrackOf(s(store)).measures).toHaveLength(2);
    store.getState().deleteMeasureAt(0);
    expect(selectedTrackOf(s(store)).measures).toHaveLength(1);
    store.getState().deleteMeasureAt(0);
    expect(selectedTrackOf(s(store)).measures).toHaveLength(1); // refused
  });

  it('measure edits round-trip through undo', () => {
    const store = freshStore();
    const before = s(store).document;
    store.getState().insertMeasureAfterSelection();
    store.getState().undo();
    expect(s(store).document).toEqual(before);
    store.getState().redo();
    expect(selectedTrackOf(s(store)).measures).toHaveLength(6);
  });

  it('measure insert/delete are song-wide (P3.4 review — §19c decision)', () => {
    const store = freshStore();
    // GIVEN a second track (the new track spans the song's measure
    // count — the uniform-grid invariant):
    store.getState().addTrack('banjo', 'open-g');
    expect(s(store).document.tracks).toHaveLength(2);

    // WHEN a measure is inserted song-wide,
    store.getState().insertMeasureAt(1);
    // THEN EVERY track gains it (the grid is the song's):
    for (const track of s(store).document.tracks) {
      expect(track.measures).toHaveLength(6);
    }

    // WHEN the same index is deleted,
    store.getState().deleteMeasureAt(1);
    // THEN EVERY track loses it (no divergence — the serializer
    // requires all tracks to agree on the measure count):
    for (const track of s(store).document.tracks) {
      expect(track.measures).toHaveLength(5);
    }
  });
});

describe('tempo stepper (FR-12.2.1)', () => {
  it('steps ±10 BPM and resets', () => {
    const store = freshStore();
    store.getState().setTempoBpm(130);
    expect(currentTempoBpm(s(store))).toBe(130);
    store.getState().setTempoBpm(120);
    expect(currentTempoBpm(s(store))).toBe(TEMPO_RESET_BPM);
  });

  it('clamps to the guard rails', () => {
    const store = freshStore();
    store.getState().setTempoBpm(0);
    expect(currentTempoBpm(s(store))).toBe(TEMPO_MIN_BPM);
    store.getState().setTempoBpm(100000);
    expect(currentTempoBpm(s(store))).toBe(TEMPO_MAX_BPM);
  });

  it('no-ops at the clamp rails without burning an undo entry', () => {
    const store = freshStore();
    // GIVEN the stepper walked up to the max rail:
    store.getState().setTempoBpm(TEMPO_MAX_BPM);
    expect(currentTempoBpm(s(store))).toBe(TEMPO_MAX_BPM);
    const canUndoAtRail = s(store).canUndo;

    // WHEN + is clicked again at the rail (clamped === current tempo),
    // THEN nothing is pushed: canUndo is unchanged and undo still
    // restores the seed tempo — a rail click must not be a history lie.
    store.getState().setTempoBpm(TEMPO_MAX_BPM + TEMPO_STEP_BPM);
    expect(s(store).canUndo).toBe(canUndoAtRail);
    store.getState().undo();
    expect(currentTempoBpm(s(store))).toBe(TEMPO_RESET_BPM);

    // Same story at the min rail.
    store.getState().setTempoBpm(0); // clamps up to TEMPO_MIN_BPM
    const canUndoAtMin = s(store).canUndo;
    store.getState().setTempoBpm(0);
    expect(currentTempoBpm(s(store))).toBe(TEMPO_MIN_BPM);
    expect(s(store).canUndo).toBe(canUndoAtMin);
    store.getState().undo();
    expect(currentTempoBpm(s(store))).toBe(TEMPO_RESET_BPM);
  });

  it('coalesces rapid clicks (UR-2)', () => {
    let clock = 0;
    const store = freshStore({ now: () => clock });
    clock += 50;
    store.getState().setTempoBpm(120 + TEMPO_STEP_BPM);
    clock += 50;
    store.getState().setTempoBpm(120 + 2 * TEMPO_STEP_BPM);
    clock += 50;
    store.getState().setTempoBpm(120 + 3 * TEMPO_STEP_BPM);
    expect(currentTempoBpm(s(store))).toBe(150);
    // One undo entry restores the seed tempo.
    store.getState().undo();
    expect(currentTempoBpm(s(store))).toBe(120);
  });
});

describe('zoom stepper', () => {
  it('walks the ladder and clamps at both ends', () => {
    const store = freshStore();
    expect(currentZoom(s(store))).toBe(ZOOM_STEPS[2]);
    store.getState().zoomIn();
    expect(currentZoom(s(store))).toBe(ZOOM_STEPS[3]);
    for (let i = 0; i < 10; i += 1) {
      store.getState().zoomOut();
    }
    expect(currentZoom(s(store))).toBe(ZOOM_STEPS[0]);
  });

  it('resetZoom returns to 1x', () => {
    const store = freshStore();
    store.getState().zoomIn();
    store.getState().zoomIn();
    store.getState().resetZoom();
    expect(currentZoom(s(store))).toBe(1);
  });
});

describe('track switching', () => {
  it('clears the selection when the visible track changes', () => {
    const store = freshStore();
    // Add a second track to the document directly (P3 multi-track UI is
    // out of scope; selectTrack must still behave).
    const extraTrack = {
      ...selectedTrackOf(s(store)),
      id: 'seed-bass',
      name: 'Bass',
    };
    store.setState((state) => ({
      document: {
        ...state.document,
        tracks: [...state.document.tracks, extraTrack],
      },
    }));
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().selectTrack('seed-bass');
    expect(s(store).selectedTrackId).toBe('seed-bass');
    expect(s(store).selection).toBeNull();
  });
});

describe('undo/redo selection sanitization', () => {
  it('clears a selection pointing past the restored document', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 3, noteIndex: 0 });
    store.getState().deleteMeasureAt(3); // selection cleared by the delete itself
    expect(s(store).selection).toBeNull();

    // Select inside m1, delete m0 (selection shifts to measure 0), then
    // undo — sanitize must keep the shifted selection valid.
    store.getState().selectNote({ measureIndex: 1, noteIndex: 1 });
    store.getState().deleteMeasureAt(0);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });
    store.getState().undo();
    // Restored document: (measure 0, note 1) exists again (m0 has 4 notes).
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });
  });
});

describe('hydrateSong (P1.8 boot hydration)', () => {
  const hydratedDoc: TabDocument = {
    tempo: [{ measureIndex: 0, bpm: 90 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    tracks: [
      {
        id: 'cached-guitar',
        name: 'Cached Guitar',
        instrument: {
          kind: 'fretted',
          instrumentId: 'guitar',
          tuning: { strings: [40, 45, 50, 55, 59, 64] },
        },
        connected: true,
        measures: [
          {
            clef: 'tab',
            voices: [
              {
                notes: [
                  {
                    string: 0,
                    fret: 3,
                    duration: { base: 'quarter', dots: 0, triplet: false },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  it('replaces the working song and resets per-song UI state', () => {
    const store = freshStore();
    // Dirty the seed state first: selection + an executed command.
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().setTempoBpm(130);
    expect(s(store).canUndo).toBe(true);

    store.getState().hydrateSong({
      id: 'song-cached',
      title: 'Cached Song',
      document: hydratedDoc,
    });

    expect(s(store).songId).toBe('song-cached');
    expect(s(store).songTitle).toBe('Cached Song');
    expect(s(store).document).toBe(hydratedDoc);
    expect(s(store).selectedTrackId).toBe('cached-guitar');
    expect(s(store).selection).toBeNull();
    expect(s(store).clipboard).toBeNull();
    // UR-3: undo state does not survive the session boundary.
    expect(s(store).canUndo).toBe(false);
    expect(s(store).canRedo).toBe(false);
  });

  it('undo history of the pre-hydration song is gone', () => {
    const store = freshStore();
    store.getState().setTempoBpm(130); // one undo entry on the seed stack

    store.getState().hydrateSong({
      id: 'song-cached',
      title: 'Cached Song',
      document: hydratedDoc,
    });

    // The seed song's undo entry must not leak into the hydrated song.
    store.getState().undo();
    expect(currentTempoBpm(s(store))).toBe(90);
  });

  it('edits after hydration undo/redo on the fresh stack', () => {
    const store = freshStore();
    store.getState().hydrateSong({
      id: 'song-cached',
      title: 'Cached Song',
      document: hydratedDoc,
    });

    store.getState().setTempoBpm(100);
    expect(currentTempoBpm(s(store))).toBe(100);
    store.getState().undo();
    expect(currentTempoBpm(s(store))).toBe(90);
    store.getState().redo();
    expect(currentTempoBpm(s(store))).toBe(100);
  });

  it('ignores a trackless record instead of TypeError-ing the boot', () => {
    const store = freshStore();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      store.getState().hydrateSong({
        id: 'song-broken',
        title: 'Broken',
        // Structurally impossible per the domain model, but the
        // TYPE allows an empty tracks array — hydrateSong must
        // degrade to "no hydration" (SR-4 posture), not crash on
        // `tracks[0].id` (chunk-4 review nit).
        document: { ...hydratedDoc, tracks: [] },
      });

      // The seeded song stays in place:
      expect(s(store).songId).toBe('seed-song-guitar-0001');
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe('createNewSong (P1.11 "create song")', () => {
  it('swaps in an empty untitled song with a fresh undo stack (UR-3)', () => {
    const store = freshStore();
    // Make the seed song dirty first — history must NOT carry over:
    store.getState().setTempoBpm(130);
    expect(s(store).canUndo).toBe(true);

    store.getState().createNewSong();

    const state = s(store);
    expect(state.songTitle).toBe(NEW_SONG_TITLE);
    expect(state.songId).not.toBe('seed-song-guitar-0001');
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);
    expect(state.selection).toBeNull();
    expect(state.clipboard).toBeNull();
    // Empty document: four measures, zero notes.
    const track = selectedTrackOf(state);
    expect(track.measures).toHaveLength(4);
    expect(
      track.measures.every((measure) => firstVoiceNotes(measure).length === 0),
    ).toBe(true);
  });

  it('places notes into the new empty song after the swap (partial measure stays partial)', () => {
    const store = freshStore();
    store.getState().createNewSong();

    store.getState().placeNoteAt(0, 0, 0);

    // One quarter at the clicked slot; no auto-filled rests — the
    // owner's placement revision killed the auto-fill.
    expect(notesIn(store, 0)).toHaveLength(1);
    expect(notesIn(store, 0)[0].fret).toBe(0);
    expect(s(store).canUndo).toBe(true);
  });
});

describe('renameCurrentSong (P2.9 library rename, FR-1.2.2)', () => {
  it('swaps the working song title without touching the document', () => {
    // GIVEN a working song with a document:
    const store = freshStore();
    const documentBefore = s(store).document;

    // WHEN the library renames it:
    store.getState().renameCurrentSong('Renamed Song');

    // THEN the title is the new one, the document is untouched,
    // and the song id is unchanged (a rename, not a swap):
    expect(s(store).songTitle).toBe('Renamed Song');
    expect(s(store).document).toBe(documentBefore);
    const idBefore = s(store).songId;
    store.getState().renameCurrentSong('Renamed Again');
    expect(s(store).songId).toBe(idBefore);
  });

  it('a same-title rename is a no-op for autosave (no schedule)', () => {
    // GIVEN the autosave subscription compares songTitle by equality
    // (editorStore's contract with storage/autosave.ts):
    const store = freshStore();
    const title = s(store).songTitle;

    // WHEN the same title is "renamed" in:
    store.getState().renameCurrentSong(title);

    // THEN nothing changed (the subscription sees equal state and
    // never schedules a commit):
    expect(s(store).songTitle).toBe(title);
  });
});

// ---------------------------------------------------------------------------
// Library-tags lane (05 FR-1.2 amendment): the ONE store action.
// ---------------------------------------------------------------------------

describe('setSongTags (library-tags lane — the ONE store action)', () => {
  it('appends with normalization: trim, drop empties, dedupe', () => {
    // GIVEN a fresh working song (untagged):
    const store = freshStore();
    expect(s(store).songTags).toEqual([]);

    // WHEN a messy list is dispatched (the chip field composes it):
    store.getState().setSongTags(['  rock  ', 'rock', '', 'jazz']);

    // THEN the stored list is the normalized one:
    expect(s(store).songTags).toEqual(['rock', 'jazz']);
  });

  it('removes via the composed list (the ✕ path)', () => {
    const store = freshStore();
    store.getState().setSongTags(['rock', 'jazz', 'western']);

    // WHEN the sidebar/dialog removes one tag (filter + re-dispatch —
    // the surfaces compose the list, the action owns normalization):
    const next = s(store).songTags.filter((tag) => tag !== 'jazz');
    store.getState().setSongTags(next);

    expect(s(store).songTags).toEqual(['rock', 'western']);
  });

  it('leaves the document untouched (song-record state, not doc state)', () => {
    const store = freshStore();
    const documentBefore = s(store).document;

    store.getState().setSongTags(['rock']);

    expect(s(store).document).toBe(documentBefore);
  });

  it('an identical list is a no-op: no undo entry, no autosave schedule', () => {
    // GIVEN the autosave subscription compares the tag list by value
    // (storage/autosave.ts — songTagsEqual):
    const store = freshStore();
    store.getState().setSongTags(['rock']);
    const tagsBefore = s(store).songTags;
    const canUndoBefore = s(store).canUndo;

    // WHEN the same list (differently padded) is dispatched:
    store.getState().setSongTags([' rock ', 'rock']);

    // THEN nothing moved — the state keeps its identity, and the
    // no-op minted NO undo entry (the pin's "trim/dedupe/append/
    // remove" gate): only the FIRST set is undoable.
    expect(s(store).songTags).toBe(tagsBefore);
    expect(s(store).canUndo).toBe(canUndoBefore);
  });

  it('undo rides ONE command: each dispatch is one undo entry', () => {
    // GIVEN two dispatches (the append-then-remove flow):
    const store = freshStore();
    store.getState().setSongTags(['rock']);
    store.getState().setSongTags(['rock', 'jazz']);

    // WHEN undo runs ONCE:
    store.getState().undo();

    // THEN only the LAST dispatch rolled back (one command = one
    // entry — not the whole history):
    expect(s(store).songTags).toEqual(['rock']);

    // WHEN undo runs again (the first dispatch):
    store.getState().undo();

    // THEN the list is back to the pre-lane state:
    expect(s(store).songTags).toEqual([]);

    // WHEN redo re-applies:
    store.getState().redo();
    store.getState().redo();

    // THEN the list returns to its latest state:
    expect(s(store).songTags).toEqual(['rock', 'jazz']);
  });

  it('hydrating a record carries its tags (absent = untagged)', () => {
    // GIVEN a cached/library record with tags (the hydrate path —
    // boot hydration, the library open, the delete swap):
    const store = freshStore();

    // WHEN the record hydrates WITH tags:
    store.getState().hydrateSong({
      id: 'song-tags',
      title: 'Tagged',
      document: s(store).document,
      tags: ['  rock  ', 'rock', 'jazz'],
    });

    // THEN the normalized list rides the state:
    expect(s(store).songTags).toEqual(['rock', 'jazz']);

    // WHEN a record WITHOUT the field hydrates (legacy record):
    store.getState().hydrateSong({
      id: 'song-untagged',
      title: 'Untagged',
      document: s(store).document,
    });

    // THEN it starts untagged (the swap resets the field like the
    // rest of the per-song state):
    expect(s(store).songTags).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Artist lane (05 FR-1.2 amendment): the ONE store action the settings
// dialog routes the working song through (owner report: "I don't see
// a way to edit the Artist entry.").
// ---------------------------------------------------------------------------

describe('setSongArtist (artist lane — the ONE store action)', () => {
  it("normalizes on write: trim; empty is unattributed (null, never '')", () => {
    // GIVEN a fresh working song (unattributed):
    const store = freshStore();
    expect(s(store).songArtist).toBeNull();

    // WHEN a padded artist is dispatched:
    store.getState().setSongArtist('  Eagles  ');

    // THEN the stored value is the trimmed one:
    expect(s(store).songArtist).toBe('Eagles');

    // WHEN whitespace-only is dispatched (empty ALLOWED — the owner
    // ruling: empty = unattributed, no validation family):
    store.getState().setSongArtist('   ');

    // THEN the song is unattributed again — null, never '':
    expect(s(store).songArtist).toBeNull();
  });

  it('leaves the document untouched (song-record state, not doc state)', () => {
    const store = freshStore();
    const documentBefore = s(store).document;

    store.getState().setSongArtist('The Eagles');

    expect(s(store).document).toBe(documentBefore);
  });

  it('an identical value is a no-op: no undo entry, no autosave schedule', () => {
    // GIVEN the autosave subscription compares songArtist by equality
    // (storage/autosave.ts — the padded re-save pin):
    const store = freshStore();
    store.getState().setSongArtist('Eagles');
    const artistBefore = s(store).songArtist;
    const canUndoBefore = s(store).canUndo;

    // WHEN the same artist (differently padded) is dispatched:
    store.getState().setSongArtist('  Eagles  ');

    // THEN nothing moved — the no-op minted NO undo entry (only the
    // FIRST set is undoable), and the state keeps its value:
    expect(s(store).songArtist).toBe(artistBefore);
    expect(s(store).canUndo).toBe(canUndoBefore);
  });

  it('undo rides ONE command: each dispatch is one undo entry', () => {
    // GIVEN two dispatches (set-then-reattribute):
    const store = freshStore();
    store.getState().setSongArtist('Eagles');
    store.getState().setSongArtist('Fleetwood Mac');

    // WHEN undo runs ONCE:
    store.getState().undo();

    // THEN only the LAST dispatch rolled back (one command = one
    // entry — not the whole history):
    expect(s(store).songArtist).toBe('Eagles');

    // WHEN undo runs again (the first dispatch):
    store.getState().undo();

    // THEN the song is back to unattributed:
    expect(s(store).songArtist).toBeNull();

    // WHEN redo re-applies:
    store.getState().redo();
    store.getState().redo();

    // THEN the artist returns to its latest state:
    expect(s(store).songArtist).toBe('Fleetwood Mac');
  });

  it('hydrating a record carries its artist (absent = unattributed)', () => {
    // GIVEN a cached/library record with an artist (the hydrate path —
    // boot hydration, the library open, the delete swap):
    const store = freshStore();

    // WHEN the record hydrates WITH an artist:
    store.getState().hydrateSong({
      id: 'song-artist',
      title: 'Attributed',
      document: s(store).document,
      artist: '  Eagles  ',
    });

    // THEN the normalized artist rides the state:
    expect(s(store).songArtist).toBe('Eagles');

    // WHEN a record WITHOUT the field hydrates (legacy record):
    store.getState().hydrateSong({
      id: 'song-unattributed',
      title: 'Unattributed',
      document: s(store).document,
    });

    // THEN it starts unattributed (the swap resets the field like the
    // rest of the per-song state):
    expect(s(store).songArtist).toBeNull();
  });
});

describe('setSongComments / setSongCopyright (comments/copyright lane — the ONE store actions)', () => {
  it("normalize on write: trim; empty is absent (null, never '')", () => {
    // GIVEN a fresh working song (no header text):
    const store = freshStore();
    expect(s(store).songComments).toBeNull();
    expect(s(store).songCopyright).toBeNull();

    // WHEN padded header text is dispatched:
    store
      .getState()
      .setSongComments('  Basic Banjo,Key of D, Drop C Tuning- Capo 2  ');
    store.getState().setSongCopyright('  CC0  ');

    // THEN the stored values are the trimmed ones:
    expect(s(store).songComments).toBe(
      'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
    );
    expect(s(store).songCopyright).toBe('CC0');

    // WHEN whitespace-only is dispatched (empty ALLOWED — the
    // record's absent rule: null, never ''):
    store.getState().setSongComments('   ');
    store.getState().setSongCopyright('');

    // THEN both fields are absent again:
    expect(s(store).songComments).toBeNull();
    expect(s(store).songCopyright).toBeNull();
  });

  it('leaves the document untouched (song-record state, not doc state)', () => {
    const store = freshStore();
    const documentBefore = s(store).document;

    store.getState().setSongComments('Capo 2');
    store.getState().setSongCopyright('CC0');

    expect(s(store).document).toBe(documentBefore);
  });

  it('an identical value is a no-op: no undo entry, no autosave schedule', () => {
    // GIVEN the autosave subscription compares the fields by equality
    // (storage/autosave.ts — the padded re-save pin):
    const store = freshStore();
    store.getState().setSongComments('Capo 2');
    store.getState().setSongCopyright('CC0');
    const commentsBefore = s(store).songComments;
    const copyrightBefore = s(store).songCopyright;
    const canUndoBefore = s(store).canUndo;

    // WHEN the same values (differently padded) are dispatched:
    store.getState().setSongComments('  Capo 2  ');
    store.getState().setSongCopyright(' CC0 ');

    // THEN nothing moved — the no-ops minted NO undo entries (only
    // the FIRST sets are undoable), and the state keeps its values:
    expect(s(store).songComments).toBe(commentsBefore);
    expect(s(store).songCopyright).toBe(copyrightBefore);
    expect(s(store).canUndo).toBe(canUndoBefore);
  });

  it('undo rides ONE command per field: each dispatch is one undo entry', () => {
    // GIVEN a comments dispatch then a copyright dispatch (the two
    // fields carry SEPARATE commands — one action = one entry):
    const store = freshStore();
    store.getState().setSongComments('Capo 2');
    store.getState().setSongCopyright('CC0');

    // WHEN undo runs ONCE:
    store.getState().undo();

    // THEN only the LAST dispatch rolled back (the copyright — the
    // comments keep their value):
    expect(s(store).songCopyright).toBeNull();
    expect(s(store).songComments).toBe('Capo 2');

    // WHEN undo runs again (the first dispatch):
    store.getState().undo();

    // THEN the comments are back to absent:
    expect(s(store).songComments).toBeNull();

    // WHEN redo re-applies:
    store.getState().redo();
    store.getState().redo();

    // THEN both fields return to their latest state:
    expect(s(store).songComments).toBe('Capo 2');
    expect(s(store).songCopyright).toBe('CC0');
  });

  it('hydrating a record carries the header text (absent = no record value)', () => {
    // GIVEN a cached/library record with header text (the hydrate
    // path — boot hydration, the library open, the delete swap):
    const store = freshStore();

    // WHEN the record hydrates WITH header text:
    store.getState().hydrateSong({
      id: 'song-header',
      title: 'Angeline',
      document: s(store).document,
      comments: '  Basic Banjo,Key of D, Drop C Tuning- Capo 2  ',
      copyright: 'CC0',
    });

    // THEN the normalized values ride the state:
    expect(s(store).songComments).toBe(
      'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
    );
    expect(s(store).songCopyright).toBe('CC0');

    // WHEN a record WITHOUT the fields hydrates (legacy record —
    // the sidecar keeps its own export fallback, 04 precedence):
    store.getState().hydrateSong({
      id: 'song-legacy',
      title: 'Legacy',
      document: s(store).document,
    });

    // THEN both fields start absent (the swap resets them like the
    // rest of the per-song state):
    expect(s(store).songComments).toBeNull();
    expect(s(store).songCopyright).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Chord editing (P3.3; FR-11.1 entry + UR-1..3 undo coverage)
// ---------------------------------------------------------------------------

/** The seed song carries chord symbols (mockup vocabulary on first
 *  load); the chord-semantics tests want a chord-free baseline. */
function freshStoreNoChords() {
  const store = freshStore();
  for (const seed of [
    { measureIndex: 0, position: 0 },
    { measureIndex: 0, position: 8 },
    { measureIndex: 1, position: 0 },
    { measureIndex: 2, position: 0 },
  ]) {
    store.getState().removeChordAt(seed.measureIndex, seed.position);
  }
  return store;
}

describe('chord editing (P3.3, FR-11.1)', () => {
  it('insertChordAt appends an event on the visible track + consumes the arm', () => {
    const store = freshStoreNoChords();
    const trackId = selectedTrackOf(s(store)).id;

    // GIVEN an armed library symbol (FR-12.3.1 click-to-insert):
    store.getState().armChordSymbol('Am');
    expect(s(store).armedChordSymbol).toBe('Am');

    // WHEN a chord is inserted at measure 0, position 4:
    store.getState().insertChordAt(0, 4, 'Am');

    // THEN the event lands on the visible track's chord line and the
    // arm is consumed (the placing click has fired):
    expect(s(store).document.chords).toEqual([
      { measureIndex: 0, position: 4, symbol: 'Am', trackId },
    ]);
    expect(s(store).armedChordSymbol).toBeNull();
  });

  it('insertChordAt refuses an invalid symbol (grammar gate)', () => {
    const store = freshStoreNoChords();
    expect(() => store.getState().insertChordAt(0, 0, 'not a chord')).toThrow(
      RangeError,
    );
    expect(s(store).document.chords ?? []).toHaveLength(0);
  });

  it('insertChordAt refuses a position outside the measure grid', () => {
    const store = freshStoreNoChords();
    // 4/4 holds 16 sixteenth positions — 16 is past the end:
    expect(() => store.getState().insertChordAt(0, 16, 'G')).toThrow(
      RangeError,
    );
  });

  it('updateChordAt edits the symbol at a position; no-op when absent', () => {
    const store = freshStoreNoChords();
    store.getState().insertChordAt(0, 0, 'G');
    store.getState().updateChordAt(0, 0, 'G7');
    expect(s(store).document.chords?.[0]?.symbol).toBe('G7');
    // No chord at position 8 — the edit is a no-op (the menu row is
    // condition-disabled too):
    store.getState().updateChordAt(0, 8, 'C');
    expect(s(store).document.chords).toHaveLength(1);
  });

  it('removeChordAt removes the chord at a position', () => {
    const store = freshStoreNoChords();
    store.getState().insertChordAt(0, 0, 'G');
    store.getState().insertChordAt(1, 0, 'C');
    store.getState().removeChordAt(0, 0);
    expect(s(store).document.chords).toEqual([
      {
        measureIndex: 1,
        position: 0,
        symbol: 'C',
        trackId: s(store).selectedTrackId,
      },
    ]);
    // Removing a non-existent chord is a no-op:
    store.getState().removeChordAt(0, 0);
    expect(s(store).document.chords).toHaveLength(1);
  });

  it('duplicate symbols on one beat are legal (the layout offsets them)', () => {
    const store = freshStoreNoChords();
    store.getState().insertChordAt(0, 0, 'C');
    store.getState().insertChordAt(0, 0, 'C#dim');
    expect(s(store).document.chords).toHaveLength(2);
  });

  it('undo/redo covers chord insert, edit and remove (UR-1..3)', () => {
    const store = freshStoreNoChords();
    store.getState().insertChordAt(0, 0, 'G');
    store.getState().insertChordAt(1, 4, 'Am');
    const afterInserts = s(store).document.chords;
    expect(afterInserts).toHaveLength(2);

    // Undo both inserts:
    store.getState().undo();
    store.getState().undo();
    expect(s(store).document.chords ?? []).toHaveLength(0);
    expect(s(store).canRedo).toBe(true);

    // Redo both:
    store.getState().redo();
    store.getState().redo();
    expect(s(store).document.chords).toEqual(afterInserts);

    // Edit + undo restores the previous symbol:
    store.getState().updateChordAt(0, 0, 'G7');
    expect(s(store).document.chords?.[0]?.symbol).toBe('G7');
    store.getState().undo();
    expect(s(store).document.chords?.[0]?.symbol).toBe('G');

    // Remove + undo restores the chord:
    store.getState().removeChordAt(1, 4);
    expect(s(store).document.chords).toHaveLength(1);
    store.getState().undo();
    expect(s(store).document.chords).toHaveLength(2);

    // The baseline chord removals sit UNDER the stack (four entries):
    // eight more undos walk the whole stack back to the seeded
    // chord line and empty it.
    for (let i = 0; i < 8; i++) {
      store.getState().undo();
    }
    expect(s(store).canUndo).toBe(false);
    expect(s(store).document.chords).toHaveLength(4);
  });

  it('an emptied chord list removes the document field (03 optional shape)', () => {
    const store = freshStoreNoChords();
    store.getState().insertChordAt(0, 0, 'G');
    store.getState().removeChordAt(0, 0);
    expect(s(store).document.chords).toBeUndefined();
  });

  it('chordAtFor targets the visible track + song-wide chords only', () => {
    const store = freshStoreNoChords();
    const trackId = selectedTrackOf(s(store)).id;
    store.getState().insertChordAt(0, 0, 'G'); // trackId = visible
    // Hand-seed a song-wide + another-track chord (the import shape):
    store.setState({
      document: {
        ...s(store).document,
        chords: [
          { measureIndex: 0, position: 0, symbol: 'G', trackId },
          { measureIndex: 0, position: 0, symbol: 'C' },
          { measureIndex: 0, position: 0, symbol: 'D', trackId: 'other' },
        ],
      },
    });
    expect(chordAtFor(s(store), trackId, 0, 0)?.symbol).toBe('G');
    // Song-wide chords match ANY track view (first-match wins):
    expect(chordAtFor(s(store), 'another-track', 0, 0)?.symbol).toBe('C');
    expect(chordAtFor(s(store), trackId, 0, 4)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// P3.4 — track management (FR-5.1/FR-5.2), instrument migration
// (FR-8.4.2), song structure (FR-3.1.2), solo/mute session state
// ---------------------------------------------------------------------------

describe('addTrack (P3.4, FR-5.1/FR-12.3.3)', () => {
  it('appends a registry track, selects it, and spans the song measure count', () => {
    const store = freshStore();
    const before = s(store).document.tracks[0].measures.length;
    store.getState().addTrack('banjo', 'open-g');

    const state = s(store);
    expect(state.document.tracks).toHaveLength(2);
    const added = state.document.tracks[1];
    expect(added.instrument.instrumentId).toBe('banjo');
    expect(added.instrument.tuning.strings).toHaveLength(5);
    expect(added.instrument.droneString).toBe(4);
    expect(added.instrument.courses).toBe(2);
    expect(added.measures).toHaveLength(before);
    // FR-12.3.3: the new track becomes selected.
    expect(state.selectedTrackId).toBe(added.id);
    expect(state.canUndo).toBe(true);
  });

  it('throws loudly on an unknown instrument/preset', () => {
    const store = freshStore();
    expect(() => store.getState().addTrack('theremin', 'x')).toThrow(Error);
    expect(() => store.getState().addTrack('banjo', 'no-such')).toThrow(Error);
  });
});

describe('removeTrack (P3.4, FR-5.1)', () => {
  it('removes the track, its chord-line events, and falls back the selection', () => {
    const store = freshStore();
    store.getState().addTrack('mandolin', 'standard-gdae');
    const secondId = s(store).selectedTrackId;
    // Chord on the SECOND track's chord line (it is the visible one).
    store.getState().insertChordAt(0, 0, 'Am');
    // Chord on the FIRST track's chord line.
    store.getState().selectTrack(s(store).document.tracks[0].id);
    store.getState().insertChordAt(1, 0, 'C');
    const firstId = s(store).selectedTrackId;

    store.getState().removeTrack(firstId);

    const state = s(store);
    expect(state.document.tracks).toHaveLength(1);
    expect(state.document.tracks[0].id).toBe(secondId);
    // The removed track's chord went with it; the survivor's stayed.
    expect(state.document.chords?.map((c) => c.symbol)).toEqual(['Am']);
    // Selection fell back to the surviving track.
    expect(state.selectedTrackId).toBe(secondId);
  });

  it("refuses the song's only track", () => {
    const store = freshStore();
    const onlyId = s(store).selectedTrackId;
    store.getState().removeTrack(onlyId);
    expect(s(store).document.tracks).toHaveLength(1);
    expect(s(store).canUndo).toBe(false);
  });

  it('prunes solo/mute flags of the removed track', () => {
    const store = freshStore();
    store.getState().addTrack('bass', '4-string-standard');
    const secondId = s(store).selectedTrackId;
    store.getState().toggleSolo(secondId);
    store.getState().toggleMute(secondId);
    store.getState().selectTrack(s(store).document.tracks[0].id);

    store.getState().removeTrack(secondId);
    expect(s(store).soloTrackIds.size).toBe(0);
    expect(s(store).mutedTrackIds.size).toBe(0);
  });
});

describe('renameTrack (P3.4, FR-5.1)', () => {
  it('renames and undoes', () => {
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    store.getState().renameTrack(trackId, 'Lead');
    expect(s(store).document.tracks[0].name).toBe('Lead');
    store.getState().undo();
    expect(s(store).document.tracks[0].name).toBe('Guitar (Standard E)');
  });

  it('a same-name rename burns no undo entry', () => {
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    store.getState().renameTrack(trackId, 'Guitar (Standard E)');
    expect(s(store).canUndo).toBe(false);
  });
});

describe('copyTrack (P3.4, FR-5.2)', () => {
  it('duplicates the track after the source and selects the copy', () => {
    const store = freshStore();
    const sourceId = s(store).selectedTrackId;
    store.getState().copyTrack(sourceId);

    const state = s(store);
    expect(state.document.tracks).toHaveLength(2);
    const copy = state.document.tracks[1];
    expect(copy.id).not.toBe(sourceId);
    expect(copy.name).toBe('Guitar (Standard E) (copy)');
    expect(copy.measures).toHaveLength(5);
    // Notes are independent of the source's.
    expect(firstVoiceNotes(copy.measures[0])).toEqual(
      firstVoiceNotes(state.document.tracks[0].measures[0]),
    );
    expect(state.selectedTrackId).toBe(copy.id);

    store.getState().undo();
    expect(s(store).document.tracks).toHaveLength(1);
  });

  it('copies the chord line with the new trackId', () => {
    const store = freshStoreNoChords();
    const sourceId = s(store).selectedTrackId;
    store.getState().insertChordAt(0, 0, 'Am'); // anchors to the visible track
    store.getState().copyTrack(sourceId);

    const chords = s(store).document.chords ?? [];
    expect(chords).toHaveLength(2);
    expect(chords[1].trackId).toBe(s(store).document.tracks[1].id);
  });
});

describe('solo/mute toggles (P3.4, FR-5.1 session state)', () => {
  it('toggles flags per track and resets on song swap', () => {
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    store.getState().toggleSolo(trackId);
    store.getState().toggleMute(trackId);
    expect(s(store).soloTrackIds.has(trackId)).toBe(true);
    expect(s(store).mutedTrackIds.has(trackId)).toBe(true);

    store.getState().toggleSolo(trackId);
    expect(s(store).soloTrackIds.has(trackId)).toBe(false);
    expect(s(store).mutedTrackIds.has(trackId)).toBe(true);

    // Song swap resets (session UI state — module doc).
    store.getState().createNewSong();
    expect(s(store).soloTrackIds.size).toBe(0);
    expect(s(store).mutedTrackIds.size).toBe(0);
  });

  it('undo does NOT roll solo/mute back (UI state, UR-3 posture)', () => {
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    store.getState().renameTrack(trackId, 'X');
    store.getState().toggleSolo(trackId);
    store.getState().undo();
    expect(s(store).document.tracks[0].name).toBe('Guitar (Standard E)');
    expect(s(store).soloTrackIds.has(trackId)).toBe(true);
  });
});

describe('changeTrackInstrument (P3.4, FR-8.4.2)', () => {
  it('keep-migration drops orphaned notes and keeps the rest as written', () => {
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    // Seed m3 has notes on strings 5,4,3,2,1,0 — a 4-string target
    // orphans strings 4 and 5.
    store
      .getState()
      .changeTrackInstrument(trackId, 'bass', '4-string-standard', 'keep');

    const track = s(store).document.tracks[0];
    expect(track.instrument.instrumentId).toBe('bass');
    const m3 = firstVoiceNotes(track.measures[3]);
    expect(m3.map((note) => note.string)).toEqual([3, 2, 1, 0]);
    // Frets stayed AS WRITTEN (positional posture).
    expect(m3.map((note) => note.fret)).toEqual([2, 3, 0, 2]);
    expect(s(store).selection).toBeNull();
  });

  it('discard-migration empties every measure', () => {
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    store
      .getState()
      .changeTrackInstrument(trackId, 'bass', '4-string-standard', 'discard');
    const track = s(store).document.tracks[0];
    for (const measure of track.measures) {
      expect(firstVoiceNotes(measure)).toHaveLength(0);
      // P3.4 review nit: the discard branch spreads the measure like
      // the keep branch does (the clef survives — shapes match).
      expect(measure.clef).toBe('tab');
    }
  });

  it('keep-migration drops corrupt negative-string notes (command-bound alignment)', () => {
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    // GIVEN a hand-authored document carrying a note on string −1
    // (corrupt, but the migration boundary must align with
    // createSetTrackInstrumentCommand's throw bound exactly — a
    // surviving negative string would blow up the command):
    store.getState().hydrateSong({
      id: 'negative-string-song',
      title: 'Negative',
      document: {
        tempo: [{ measureIndex: 0, bpm: 120 }],
        timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
        tracks: [
          {
            id: trackId,
            name: 'Guitar (Standard E)',
            instrument: {
              kind: 'fretted',
              instrumentId: 'guitar',
              tuning: { strings: [40, 45, 50, 55, 59, 64] },
            },
            connected: true,
            measures: [
              {
                clef: 'tab',
                voices: [
                  {
                    notes: [
                      {
                        string: -1,
                        fret: 2,
                        duration: { base: 'quarter', dots: 0, triplet: false },
                      },
                      {
                        string: 0,
                        fret: 1,
                        duration: { base: 'quarter', dots: 0, triplet: false },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    });

    // WHEN the migration runs with 'keep',
    store
      .getState()
      .changeTrackInstrument(trackId, 'bass', '4-string-standard', 'keep');

    // THEN the negative-string note is dropped (the string no longer
    // exists on ANY instrument) and the healthy note stays:
    const notes = firstVoiceNotes(s(store).document.tracks[0].measures[0]);
    expect(notes).toHaveLength(1);
    expect(notes[0].string).toBe(0);
  });

  it('one undo restores instrument + notes together', () => {
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    const before = structuredClone(s(store).document.tracks[0]);
    store
      .getState()
      .changeTrackInstrument(trackId, 'bass', '4-string-standard', 'keep');
    store.getState().undo();
    expect(s(store).document.tracks[0]).toEqual(before);
  });

  it('preserves the capo annotation across the change', () => {
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    store.getState().hydrateSong({
      id: 'capo-song',
      title: 'Capo',
      document: {
        tempo: [{ measureIndex: 0, bpm: 120 }],
        timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
        tracks: [
          {
            id: trackId,
            name: 'Capo guitar',
            instrument: {
              kind: 'fretted',
              instrumentId: 'guitar',
              tuning: { strings: [40, 45, 50, 55, 59, 64] },
              capo: 2,
            },
            connected: true,
            measures: [{ clef: 'tab', voices: [{ notes: [] }] }],
          },
        ],
      },
    });
    store.getState().changeTrackInstrument(trackId, 'banjo', 'open-g', 'keep');
    expect(s(store).document.tracks[0].instrument.capo).toBe(2);
  });
});

describe('instrumentChangeImpact (P3.4 pure selector)', () => {
  it('counts orphaned notes and gates the prompt', () => {
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    // The seed carries notes on strings 0-5 across its measures: a
    // 4-string target orphans every note on strings 4-5 (m0 ×2,
    // m1 ×2, m3 ×2 = 6).
    const impact = instrumentChangeImpact(s(store), trackId, 4);
    expect(impact.orphanedNotes).toBe(6);
    expect(impact.needsPrompt).toBe(true);
    // A wider target orphans nothing.
    expect(instrumentChangeImpact(s(store), trackId, 6).needsPrompt).toBe(
      false,
    );
  });

  it('counts corrupt negative-string notes as orphans (boundary alignment)', () => {
    // P3.4 review: the selector used to count only `string >= count`
    // while the command also throws on `string < 0` — a corrupt
    // negative-string note would skip the prompt and then blow up
    // createSetTrackInstrumentCommand. Both bounds now align.
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    store.getState().hydrateSong({
      id: 'negative-impact-song',
      title: 'Negative',
      document: {
        tempo: [{ measureIndex: 0, bpm: 120 }],
        timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
        tracks: [
          {
            id: trackId,
            name: 'Guitar (Standard E)',
            instrument: {
              kind: 'fretted',
              instrumentId: 'guitar',
              tuning: { strings: [40, 45, 50, 55, 59, 64] },
            },
            connected: true,
            measures: [
              {
                clef: 'tab',
                voices: [
                  {
                    notes: [
                      {
                        string: -1,
                        fret: 2,
                        duration: { base: 'quarter', dots: 0, triplet: false },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    });

    const impact = instrumentChangeImpact(s(store), trackId, 4);
    expect(impact.orphanedNotes).toBe(1);
    expect(impact.needsPrompt).toBe(true);
  });
});

describe('findPresetIdForTuning (P3.4 pure selector)', () => {
  it('matches registry presets exactly; custom tunings match nothing', () => {
    expect(
      findPresetIdForTuning('guitar', { strings: [40, 45, 50, 55, 59, 64] }),
    ).toBe('standard-e');
    expect(
      findPresetIdForTuning('guitar', { strings: [42, 45, 50, 55, 59, 64] }),
    ).toBeNull();
    expect(findPresetIdForTuning('theremin', { strings: [60] })).toBeNull();
  });
});

describe('song-structure events (P3.4, FR-3.1.2)', () => {
  it('inserts a mid-song time-signature change; undo removes it', () => {
    const store = freshStore();
    // Measure 4 is EMPTY in the seed — a signature change there
    // always fits (the fit gate refuses changes whose notes overflow
    // the new grid downstream).
    store.getState().setTimeSignatureAt(4, 6, 8);
    expect(s(store).document.timeSignatures).toEqual([
      { measureIndex: 0, numerator: 4, denominator: 4 },
      { measureIndex: 4, numerator: 6, denominator: 8 },
    ]);
    store.getState().undo();
    expect(s(store).document.timeSignatures).toEqual([
      { measureIndex: 0, numerator: 4, denominator: 4 },
    ]);
  });

  it('upserts by measure (two events at one measure are ambiguous)', () => {
    const store = freshStore();
    store.getState().setTimeSignatureAt(4, 6, 8);
    store.getState().setTimeSignatureAt(4, 3, 4);
    expect(s(store).document.timeSignatures).toHaveLength(2);
    expect(s(store).document.timeSignatures[1]).toEqual({
      measureIndex: 4,
      numerator: 3,
      denominator: 4,
    });
  });

  it('the opening signature (measure 0) is immutable', () => {
    const store = freshStore();
    store.getState().removeTimeSignatureChangeAt(0);
    expect(s(store).document.timeSignatures).toHaveLength(1);
    // Measure 0 upsert still works (it IS the opening signature) —
    // on a song whose notes fit 3/4 (the seed's full 4/4 measures
    // would overflow it and the fit gate refuses).
    store.getState().createNewSong();
    const applied = store.getState().setTimeSignatureAt(0, 3, 4);
    expect(applied).toBe(true);
    expect(s(store).document.timeSignatures[0]).toEqual({
      measureIndex: 0,
      numerator: 3,
      denominator: 4,
    });
  });

  it('refuses a change whose notes do not fit the new grid', () => {
    const store = freshStore();
    // m2 sits at 4/4 with m3 FULL (16 slots): a 6/8 change at m2
    // propagates to m3, whose content overflows a 12-slot grid —
    // refuse instead of throwing inside layout (owner bug report).
    const applied = store.getState().setTimeSignatureAt(2, 6, 8);
    expect(applied).toBe(false);
    expect(s(store).document.timeSignatures).toHaveLength(1);
    expect(s(store).canUndo).toBe(false);
  });

  it('removes a mid-song change; the list stays exportable', () => {
    const store = freshStore();
    store.getState().setTimeSignatureAt(4, 6, 8);
    store.getState().removeTimeSignatureChangeAt(4);
    expect(s(store).document.timeSignatures).toEqual([
      { measureIndex: 0, numerator: 4, denominator: 4 },
    ]);
    store.getState().undo();
    expect(s(store).document.timeSignatures).toHaveLength(2);
  });

  it('key events upsert/remove with the optional-field shape', () => {
    const store = freshStore();
    expect(s(store).document.keySignatures).toBeUndefined();
    store.getState().setKeySignatureAt(1, 'G');
    expect(s(store).document.keySignatures).toEqual([
      { measureIndex: 1, key: 'G' },
    ]);
    store.getState().removeKeySignatureAt(1);
    expect('keySignatures' in s(store).document).toBe(false);
    store.getState().undo();
    expect(s(store).document.keySignatures).toEqual([
      { measureIndex: 1, key: 'G' },
    ]);
  });

  it('removeKeySignatureAt is a no-op when no event exists', () => {
    const store = freshStore();
    store.getState().removeKeySignatureAt(0);
    expect(s(store).canUndo).toBe(false);
  });
});

describe('effectiveKeyAt / timeSignatureChangeAt / keySignatureEventAt (P3.4 pure selectors)', () => {
  it('effectiveKeyAt applies the last event at or before the measure', () => {
    const store = freshStore();
    store.getState().setKeySignatureAt(0, 'G');
    store.getState().setKeySignatureAt(2, 'D');
    const state = s(store);
    expect(effectiveKeyAt(state, 0)).toBe('G');
    expect(effectiveKeyAt(state, 1)).toBe('G');
    expect(effectiveKeyAt(state, 2)).toBe('D');
    expect(effectiveKeyAt(state, 3)).toBe('D');
  });

  it('effectiveKeyAt is null with no key set', () => {
    expect(effectiveKeyAt(s(freshStore()), 0)).toBeNull();
  });

  it('timeSignatureChangeAt / keySignatureEventAt anchor exactly', () => {
    const store = freshStore();
    store.getState().setTimeSignatureAt(4, 6, 8);
    store.getState().setKeySignatureAt(2, 'D');
    const state = s(store);
    expect(timeSignatureChangeAt(state, 4)).toEqual({
      measureIndex: 4,
      numerator: 6,
      denominator: 8,
    });
    expect(timeSignatureChangeAt(state, 0)).toEqual({
      measureIndex: 0,
      numerator: 4,
      denominator: 4,
    });
    expect(timeSignatureChangeAt(state, 1)).toBeNull();
    expect(keySignatureEventAt(state, 2)?.key).toBe('D');
    expect(keySignatureEventAt(state, 1)).toBeNull();
  });
});

describe('undo/redo selected-track sanitization (P3.4)', () => {
  it('undoing a remove-track falls back to a surviving track', () => {
    const store = freshStore();
    store.getState().addTrack('bass', '4-string-standard');
    const secondId = s(store).selectedTrackId;
    store.getState().selectTrack(secondId);
    store.getState().removeTrack(secondId);
    expect(s(store).selectedTrackId).toBe(s(store).document.tracks[0].id);

    store.getState().undo();
    const state = s(store);
    expect(state.document.tracks).toHaveLength(2);
    // Undo restores the TRACK but not the selection (UI state, not
    // document state — UR-3 posture): the selection stays where
    // removeTrack left it, on a track that exists again.
    expect(state.selectedTrackId).toBe('seed-guitar');
    expect(state.selection).toBeNull();
  });

  it('redoing the removal sanitizes again', () => {
    const store = freshStore();
    store.getState().addTrack('bass', '4-string-standard');
    const secondId = s(store).selectedTrackId;
    store.getState().removeTrack(secondId);
    store.getState().undo();
    store.getState().redo();
    const state = s(store);
    expect(state.document.tracks).toHaveLength(1);
    expect(state.selectedTrackId).toBe(state.document.tracks[0].id);
  });
});

describe('setTrackCapo (P3.6, FR-8.1.4 UX finalization)', () => {
  it('sets the capo on the given track (the annotation field, notes §11)', () => {
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    store.getState().setTrackCapo(trackId, 2);
    const track = findTrackById(s(store).document, trackId);
    expect(track.instrument.capo).toBe(2);
    expect(s(store).canUndo).toBe(true);
  });

  it('clearing removes the optional key entirely (03 optional shape)', () => {
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    store.getState().setTrackCapo(trackId, 2);
    store.getState().setTrackCapo(trackId, null);
    const track = findTrackById(s(store).document, trackId);
    expect('capo' in track.instrument).toBe(false);
  });

  it('undo restores the previous capo state (set and clear)', () => {
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    store.getState().setTrackCapo(trackId, 3);
    store.getState().undo();
    expect('capo' in findTrackById(s(store).document, trackId).instrument).toBe(
      false,
    );
    store.getState().setTrackCapo(trackId, 4);
    store.getState().setTrackCapo(trackId, null);
    store.getState().undo();
    expect(findTrackById(s(store).document, trackId).instrument.capo).toBe(4);
  });

  it('refuses a malformed capo with a named RangeError (the store stays clean)', () => {
    const store = freshStore();
    const trackId = s(store).selectedTrackId;
    expect(() => store.getState().setTrackCapo(trackId, -1)).toThrow(
      RangeError,
    );
    // The refusal burned no undo entry.
    expect(s(store).canUndo).toBe(false);
  });

  it('targets the GIVEN track, not merely the selected one (FR-12.3.2)', () => {
    const store = freshStore();
    store.getState().addTrack('bass', '4-string-standard');
    const bassId = s(store).selectedTrackId; // add-track selects the new track
    const seedId = s(store).document.tracks[0].id;
    store.getState().setTrackCapo(bassId, 2);
    expect(
      findTrackById(s(store).document, seedId).instrument.capo,
    ).toBeUndefined();
    expect(findTrackById(s(store).document, bassId).instrument.capo).toBe(2);
  });
});

describe('chord entry (owner directive — stacked simultaneous strings)', () => {
  it('addChordMemberAt stacks a member on a free string and selects it', () => {
    const store = freshStore();
    // m0 is four quarters (full); slot 0 holds the onset on string 5.
    store.getState().addChordMemberAt(0, 0, 4);
    const notes = notesIn(store, 0);
    expect(notes).toHaveLength(5);
    expect(notes[1]).toMatchObject({
      string: 4,
      fret: 0,
      duration: { base: 'quarter' },
      chordMember: true,
    });
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });
    // The run adds NO rhythm: the measure stays at its capacity.
    const track = selectedTrackOf(s(store));
    expect(measureUsedSlots(s(store).document, track, 0)).toBeCloseTo(16, 6);
  });

  it('clicking a string the run already carries selects that member', () => {
    const store = freshStore();
    store.getState().addChordMemberAt(0, 0, 4);
    store.getState().addChordMemberAt(0, 0, 4);
    expect(notesIn(store, 0)).toHaveLength(5); // no second member
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });
  });

  it('a duration change on a member changes the whole run', () => {
    const store = freshStore();
    // m1: two quarters (8 slots on the 16-slot grid).
    store.getState().addChordMemberAt(1, 0, 3);
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });
    // Eighth (2 slots) fits the run's available span (onset 0 → next
    // onset 4): in-place. A HALF (8) would overflow the span and the
    // gate refuses it (the menu row disables).
    store
      .getState()
      .setSelectedNoteDuration({ base: 'eighth', dots: 0, triplet: false });
    const notes = notesIn(store, 1);
    // The run (onset + member) eighths together; the follower NEVER
    // moves (owner review: timing changes don't move notes) — it
    // keeps its onset and its own stored duration.
    expect(notes[0].duration.base).toBe('eighth');
    expect(notes[1].duration.base).toBe('eighth');
    expect(notes[2].onset).toBe(4);
    expect(notes[2].duration.base).toBe('quarter');
    expect(notes[2].duration.dots).toBe(0);
    // Overflow refused: the gate says no, the state stays.
    store
      .getState()
      .setSelectedNoteDuration({ base: 'half', dots: 0, triplet: false });
    expect(notesIn(store, 1)[0].duration.base).toBe('eighth');
  });

  it('undo removes the stacked member (one entry)', () => {
    const store = freshStore();
    store.getState().addChordMemberAt(0, 0, 4);
    store.getState().undo();
    expect(notesIn(store, 0)).toHaveLength(4);
    expect(s(store).canUndo).toBe(false);
  });
});

describe('onset helpers (owner delete semantics)', () => {
  const grid = computeSlotGrid({
    measureIndex: 0,
    numerator: 4,
    denominator: 4,
  });

  it('deleting a rest re-times without a left-pull and leaves no rest', () => {
    // A LEGACY measure (no onsets) carrying a rest: normalize, delete
    // the rest's entry, re-derive — the surviving onsets never move and
    // the leader's span stretches across the freed cells.
    const legacy = [
      {
        string: 5,
        fret: 0,
        duration: { base: 'quarter', dots: 0, triplet: false } as const,
      },
      {
        string: 0,
        fret: -1,
        duration: { base: 'quarter', dots: 0, triplet: false } as const,
      },
      {
        string: 4,
        fret: 0,
        duration: { base: 'quarter', dots: 0, triplet: false } as const,
      },
    ];
    const normalized = normalizeOnsets(legacy, grid);
    expect(normalized.map((n) => n.onset)).toEqual([0, 4, 8]);
    const next = deriveDurations(
      normalized.filter((_n, i) => i !== 1),
      grid,
    );
    expect(next.map((n) => n.onset)).toEqual([0, 8]); // no left-pull
    expect(next.map((n) => n.fret)).toEqual([0, 0]); // no rest left
    // derive PRESERVES stored durations while they fit the span; the
    // gap-fill lives in deleteSelectedNote's stretch (pinned above).
    expect(next[0].duration.base).toBe('quarter');
  });

  it('normalizing an onset document is a no-op', () => {
    const onsets = [
      {
        string: 5,
        fret: 0,
        duration: { base: 'quarter', dots: 0, triplet: false } as const,
        onset: 0,
      },
      {
        string: 4,
        fret: 0,
        duration: { base: 'quarter', dots: 0, triplet: false } as const,
        onset: 4,
      },
    ];
    expect(normalizeOnsets(onsets, grid)).toEqual(onsets);
  });
});

describe('chord members and the onset grid (owner bug report)', () => {
  it('inserts between notes in a measure carrying a chord stack', () => {
    const store = freshStore();
    // Stack a member on m1's LAST onset: normalize must SHARE the
    // leader's onset (a member at the last onset would otherwise
    // normalize out of range and every later entry would trip the
    // overflow guard — the owner's measure #3 failure).
    store.getState().addChordMemberAt(1, 1, 0);
    store.getState().placeNoteAt(1, 3, 2);
    const notes = notesIn(store, 1);
    expect(notes.map((n) => n.onset)).toEqual([0, 2, 4, 4]);
    expect(notes.some((n) => n.chordMember === true)).toBe(true);
    expect(s(store).canUndo).toBe(true);
  });
});

describe('stale selection refusals (P5.2 review follow-up: pinned, was unpinned)', () => {
  it('a stale measureIndex or noteIndex refuses paste instead of re-targeting', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 2 });
    store.getState().copySelection();
    const before = JSON.stringify(selectedTrackOf(s(store)).measures);
    // Stale measure index: refuse (the old code refused this half).
    store.setState({ selection: { measureIndex: 99, noteIndex: 0 } });
    expect(() => store.getState().pasteAtSelection()).not.toThrow();
    // Stale note index: refuse like the other half (the old code
    // silently re-targeted to the measure start — review follow-up).
    store.setState({ selection: { measureIndex: 0, noteIndex: 99 } });
    expect(() => store.getState().pasteAtSelection()).not.toThrow();
    expect(JSON.stringify(selectedTrackOf(s(store)).measures)).toBe(before);
  });
});

// --- P5.1 multi-note selection (specs/06 §P5.1) ---------------------

describe('multi-note selection transitions (P5.1)', () => {
  const trackId = 'seed-guitar';
  const keyOf = (measureIndex: number, noteIndex: number) => ({
    trackId,
    measureIndex,
    noteIndex,
  });

  it('starts with an empty key set, no anchor, and no selection', () => {
    const store = freshStore();
    expect(s(store).selectionKeys).toEqual([]);
    expect(s(store).selectionAnchor).toBeNull();
    expect(s(store).selection).toBeNull();
  });

  it('plain click (selectNote) resets the multi-set to one note', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 1, noteIndex: 0 });
    expect(s(store).selectionKeys).toHaveLength(2);

    // WHEN a plain click selects another note,
    store.getState().selectNote({ measureIndex: 2, noteIndex: 0 });

    // THEN the selection is exactly that note — the multi-set and
    // the anchor reset with it (unchanged single-select semantics).
    expect(s(store).selectionKeys).toEqual([keyOf(2, 0)]);
    expect(s(store).selectionAnchor).toEqual(keyOf(2, 0));
    expect(s(store).selection).toEqual({ measureIndex: 2, noteIndex: 0 });
  });

  it('selectNote(null) clears keys, anchor and the legacy field', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 1, noteIndex: 1 });
    store.getState().selectNote(null);
    expect(s(store).selectionKeys).toEqual([]);
    expect(s(store).selectionAnchor).toBeNull();
    expect(s(store).selection).toBeNull();
  });

  it('the primary selection is the HEAD of the set, not the last added', () => {
    const store = freshStore();
    // GIVEN a click on m2n0 (primary = m2n0 by then):
    store.getState().selectNote({ measureIndex: 2, noteIndex: 0 });
    expect(s(store).selection).toEqual({ measureIndex: 2, noteIndex: 0 });

    // WHEN an EARLIER note (m0n0) is ctrl+clicked in,
    store.getState().toggleNoteSelection({ measureIndex: 0, noteIndex: 0 });

    // THEN the canonical order puts m0n0 first and the legacy field
    // follows the HEAD (the documented primary-selection rule —
    // click-order independent).
    expect(s(store).selectionKeys).toEqual([keyOf(0, 0), keyOf(2, 0)]);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 0 });
  });

  it('toggle removes a note and the anchor falls back to the head', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 1, noteIndex: 0 });
    // The anchor rode the ADDED note:
    expect(s(store).selectionAnchor).toEqual(keyOf(1, 0));

    // WHEN the anchor note itself is toggled out,
    store.getState().toggleNoteSelection({ measureIndex: 1, noteIndex: 0 });

    // THEN the set shrinks and the surviving head inherits the
    // anchor role (no stale anchors).
    expect(s(store).selectionKeys).toEqual([keyOf(0, 0)]);
    expect(s(store).selectionAnchor).toEqual(keyOf(0, 0));
  });

  it('shift+click extends the range from the anchor across measures', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    // WHEN shift+click lands on m2n1 (anchor m0n0 survives):
    store.getState().extendSelectionTo({ measureIndex: 2, noteIndex: 1 });

    // THEN the range is every note m0n0..m2n1 in document order:
    // m0 (4) + m1 (2) + m2 (2) = 8 keys, head-first.
    expect(s(store).selectionKeys).toEqual([
      keyOf(0, 0),
      keyOf(0, 1),
      keyOf(0, 2),
      keyOf(0, 3),
      keyOf(1, 0),
      keyOf(1, 1),
      keyOf(2, 0),
      keyOf(2, 1),
    ]);
    expect(s(store).selectionAnchor).toEqual(keyOf(0, 0));
    // AND the legacy field tracks the head.
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 0 });
  });

  it('shift+click without an anchor degrades to a plain single select', () => {
    const store = freshStore();
    // GIVEN no selection at all (no anchor):
    store.getState().extendSelectionTo({ measureIndex: 1, noteIndex: 1 });
    // THEN the click still selects its note honestly.
    expect(s(store).selectionKeys).toEqual([keyOf(1, 1)]);
    expect(s(store).selection).toEqual({ measureIndex: 1, noteIndex: 1 });
  });

  it('shift+click on a stale target is a no-op (never re-targets)', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    const before = s(store).selectionKeys;
    // A target past the end of the measure is not in the candidate
    // list — the range never silently re-targets.
    store.getState().extendSelectionTo({ measureIndex: 0, noteIndex: 99 });
    expect(s(store).selectionKeys).toEqual(before);
  });

  it('the marquee selection becomes the enclosed notes (empty clears)', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });

    // WHEN a rect encloses exactly one box (the other misses),
    store
      .getState()
      .selectNotesInRect({ x: 0, y: 0, width: 100, height: 100 }, [
        {
          key: keyOf(2, 1),
          x: 500,
          y: 500,
          width: 10,
          height: 10, // far away — misses
        },
        {
          key: keyOf(0, 2),
          x: 40,
          y: 40,
          width: 10,
          height: 10, // inside
        },
      ]);

    // THEN the selection IS the enclosure (head-anchored).
    expect(s(store).selectionKeys).toEqual([keyOf(0, 2)]);
    expect(s(store).selectionAnchor).toEqual(keyOf(0, 2));

    // WHEN a second marquee encloses nothing,
    store
      .getState()
      .selectNotesInRect({ x: 0, y: 0, width: 10, height: 10 }, []);

    // THEN the selection CLEARS (the marquee replaces).
    expect(s(store).selectionKeys).toEqual([]);
    expect(s(store).selection).toBeNull();
  });

  it('a marquee over a MULTI-selection REPLACES it (never unions — the commit semantics)', () => {
    const store = freshStore();
    // GIVEN a 3-note selection (m0n0 clicked, m0n1 + m0n2 toggled
    // in):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 0, noteIndex: 1 });
    store.getState().toggleNoteSelection({ measureIndex: 0, noteIndex: 2 });
    expect(s(store).selectionKeys).toHaveLength(3);

    // WHEN a marquee encloses exactly ONE note (m1n0 — OUTSIDE the
    // prior set),
    store
      .getState()
      .selectNotesInRect({ x: 0, y: 0, width: 100, height: 100 }, [
        {
          key: keyOf(1, 0),
          x: 40,
          y: 40,
          width: 10,
          height: 10, // inside
        },
      ]);

    // THEN the selection IS the enclosure ALONE — the marquee
    // REPLACES the prior 3-note set (the owner ruling: "a marquee
    // rectangle REPLACES the current selection" — the add-vs-
    // replace-at-release variant was DROPPED by agent proposal, owner
    // accepted; the add rule is a recorded decision, not an
    // omission).
    expect(s(store).selectionKeys).toEqual([keyOf(1, 0)]);
    expect(s(store).selectionAnchor).toEqual(keyOf(1, 0));
  });

  it('cursor walking lands the selection on notes (range-walk semantics replace the stopgap collapse)', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 1, noteIndex: 0 });

    // WHEN an arrow walks to an EMPTY cell (slot 1 of m0),
    store.getState().stepCursorTick(1, false);

    // THEN the multi-selection STANDS (P5.6: the cursor may sit on
    // empty staff; a walk never destroys the edit set).
    expect(s(store).selectionKeys).toHaveLength(2);

    // WHEN a plain walk lands on a note's cell (onset AND string),
    // the selection COLLAPSES to it (the selectOne posture).
    store
      .getState()
      .setEditCursor({ measureIndex: 0, slotOffset: 3, stringIndex: 4 });
    store.getState().stepCursorTick(1, false);
    expect(s(store).selectionKeys).toEqual([keyOf(0, 1)]);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });
  });

  it('copySelection takes every selected note (cut round-trips)', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 0, noteIndex: 2 });
    store.getState().copySelection();
    // The clipboard carries BOTH notes in canonical order — cut
    // (= copy + delete) must not lose more than it copies.
    expect(s(store).clipboard?.notes).toHaveLength(2);
    expect(s(store).clipboard?.notes[0].string).toBe(5); // m0n0
    expect(s(store).clipboard?.notes[1].string).toBe(3); // m0n2
  });
});

describe('multi-note delete (P5.1 — one undoable command)', () => {
  it('removes every selected note of one measure and re-times the gaps', () => {
    const store = freshStore();
    // GIVEN m0's four quarters and the middle two selected:
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });
    store.getState().toggleNoteSelection({ measureIndex: 0, noteIndex: 2 });

    // WHEN delete runs,
    store.getState().deleteSelectedNote();

    // THEN both are gone and the OWNER RULE absorbs the freed cells
    // by timing: the note before the deleted run (n0) sustains
    // across them (dotted half = 12 slots), the right-hand note
    // keeps its onset (12).
    const notes = notesIn(store, 0);
    expect(notes).toHaveLength(2);
    expect(notes[0].duration).toEqual({
      base: 'half',
      dots: 1,
      triplet: false,
    });
    expect(notes[1].onset).toBe(12);
    // AND the selection fell back to the note before the deletion.
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 0 });
    expect(s(store).selectionKeys).toHaveLength(1);
  });

  it('a multi-measure delete undoes as ONE entry', () => {
    const store = freshStore();
    const beforeM0 = JSON.stringify(notesIn(store, 0));
    const beforeM2 = JSON.stringify(notesIn(store, 2));
    // GIVEN one selected note in EACH of two measures:
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 2, noteIndex: 0 });

    // WHEN delete runs,
    store.getState().deleteSelectedNote();

    // THEN both measures changed...
    expect(notesIn(store, 0)).toHaveLength(3);
    expect(notesIn(store, 2)).toHaveLength(1);

    // ...and ONE undo restores BOTH (the composite command is a
    // single undo entry — two entries would restore one measure).
    store.getState().undo();
    expect(JSON.stringify(notesIn(store, 0))).toBe(beforeM0);
    expect(JSON.stringify(notesIn(store, 2))).toBe(beforeM2);
  });

  it('a single-note delete keeps the previous-note fallback (no regression)', () => {
    const store = freshStore();
    // GIVEN the second note of m0 selected:
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });

    // WHEN delete runs,
    store.getState().deleteSelectedNote();

    // THEN the selection falls back to the previous note — the
    // unchanged single-note contract.
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 0 });
    expect(notesIn(store, 0)).toHaveLength(3);
  });

  it('deleting the first note of the first measure clears the selection', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().deleteSelectedNote();
    // No note precedes m0n0 — the fallback has nowhere to land.
    expect(s(store).selection).toBeNull();
    expect(s(store).selectionKeys).toEqual([]);
  });

  it('an all-stale key set is an honest no-op (no undo entry burned)', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    const before = JSON.stringify(selectedTrackOf(s(store)).measures);
    // Raw desync: keys pointing past every measure.
    store.setState({
      selectionKeys: [
        { trackId: 'seed-guitar', measureIndex: 99, noteIndex: 0 },
      ],
    });
    store.getState().deleteSelectedNote();
    expect(JSON.stringify(selectedTrackOf(s(store)).measures)).toBe(before);
    expect(s(store).canUndo).toBe(false);
  });
});

describe('P5.11 repeat markers — measure menu actions (06 §P5.11)', () => {
  function repeatsOf(store: Store) {
    return s(store).document.repeats ?? [];
  }

  it('inserts a start marker and a default-count end marker, one undo entry each', () => {
    const store = freshStore();

    // WHEN the start action runs at m1,
    store.getState().insertRepeatStartAt(1);

    // THEN the marker lands (no count on starts — the count rides the
    // closing bar line) and ONE undo entry exists:
    expect(repeatsOf(store)).toEqual([{ measureIndex: 1, kind: 'start' }]);
    expect(s(store).canUndo).toBe(true);

    // WHEN the end action runs at m3,
    store.getState().insertRepeatEndAt(3);

    // THEN the end marker carries the DEFAULT count (the standard
    // repeat — 2):
    expect(repeatsOf(store)).toEqual([
      { measureIndex: 1, kind: 'start' },
      { measureIndex: 3, kind: 'end', count: 2 },
    ]);

    // AND undo removes the LAST action first (the end marker):
    store.getState().undo();
    expect(repeatsOf(store)).toEqual([{ measureIndex: 1, kind: 'start' }]);
    store.getState().undo();
    expect(repeatsOf(store)).toEqual([]);
    expect(s(store).canUndo).toBe(false);
  });

  it('replaces a same-kind marker idempotently and keeps the other kind (the one-measure region)', () => {
    const store = freshStore();
    store.getState().insertRepeatStartAt(2);
    store.getState().insertRepeatStartAt(2); // same kind — replace, not duplicate
    expect(repeatsOf(store)).toHaveLength(1);

    // A start AND an end on ONE measure is legal (a one-measure repeat):
    store.getState().insertRepeatEndAt(2);
    expect(repeatsOf(store)).toEqual([
      { measureIndex: 2, kind: 'start' },
      { measureIndex: 2, kind: 'end', count: 2 },
    ]);
  });

  it('removes the marker at the measure and no-ops when none exists (no undo entry burned)', () => {
    const store = freshStore();
    store.getState().insertRepeatStartAt(1);
    store.getState().insertRepeatEndAt(3);

    // WHEN remove runs at m3 (an end marker),
    store.getState().removeRepeatAt(3);

    // THEN only that marker goes:
    expect(repeatsOf(store)).toEqual([{ measureIndex: 1, kind: 'start' }]);

    // AND removing at a measure with no marker is an honest no-op —
    // no undo entry is minted for it:
    const canUndoBefore = s(store).canUndo;
    store.getState().removeRepeatAt(0);
    expect(repeatsOf(store)).toEqual([{ measureIndex: 1, kind: 'start' }]);
    expect(s(store).canUndo).toBe(canUndoBefore);
  });

  it('sets the end marker count; no-ops without an end marker or on an unchanged count', () => {
    const store = freshStore();
    store.getState().insertRepeatStartAt(0);

    // WITHOUT an end marker at the measure, the count action is a
    // no-op (the menu condition-disables; no undo entry):
    store.getState().setRepeatCountAt(0, 3);
    expect(repeatsOf(store)).toEqual([{ measureIndex: 0, kind: 'start' }]);

    // WITH one, the count lands on the END marker:
    store.getState().insertRepeatEndAt(2);
    store.getState().setRepeatCountAt(2, 3);
    expect(repeatsOf(store)).toEqual([
      { measureIndex: 0, kind: 'start' },
      { measureIndex: 2, kind: 'end', count: 3 },
    ]);

    // Re-setting the SAME count is a no-op (no undo entry burned):
    store.getState().setRepeatCountAt(2, 3);
    expect(repeatsOf(store)).toHaveLength(2);
  });

  it('removes the field entirely when the last marker goes (the 03 optional shape)', () => {
    const store = freshStore();
    store.getState().insertRepeatStartAt(1);
    store.getState().removeRepeatAt(1);
    expect(s(store).document.repeats).toBeUndefined();
  });

  it('rides the song-wide measure remap: insert shifts, delete drops', () => {
    const store = freshStore();
    store.getState().insertRepeatStartAt(2);
    store.getState().insertRepeatEndAt(3);

    // WHEN a measure is inserted before both markers,
    store.getState().insertMeasureAt(1);

    // THEN both shift right (they keep governing the same musical
    // measure — the §19c song-wide remap):
    expect(repeatsOf(store)).toEqual([
      { measureIndex: 3, kind: 'start' },
      { measureIndex: 4, kind: 'end', count: 2 },
    ]);

    // WHEN the measure carrying the start is deleted,
    store.getState().deleteMeasureAt(3);

    // THEN the marker anchored exactly at it drops (the delete
    // command's drop rule) and the end shifts left:
    expect(repeatsOf(store)).toEqual([
      { measureIndex: 3, kind: 'end', count: 2 },
    ]);
  });

  it('refuses a stale measure index (a menu that outlived its measure)', () => {
    const store = freshStore();
    // The seed track holds 4 measures — index 9 is unreachable:
    store.getState().insertRepeatStartAt(9);
    expect(s(store).document.repeats).toBeUndefined();
    expect(s(store).canUndo).toBe(false);
  });

  it('refuses a forged count beyond the carry encoding at the action boundary (the menu vocabulary is unchanged — this is unreachable from the UI)', () => {
    const store = freshStore();
    store.getState().insertRepeatStartAt(0);
    store.getState().insertRepeatEndAt(2);
    const before = repeatsOf(store);

    // WHEN the action is called with a count the carry byte cannot
    // encode (the count slot is LE8 — 300 would export a truncated
    // 44), THEN it refuses loudly like the forged-command posture
    // (an honest no-op would hide the bug — the menu cannot reach
    // this bound, so a caller hitting it is forging):
    expect(() => store.getState().setRepeatCountAt(2, 256)).toThrow(RangeError);

    // AND the document is untouched (no partial write, no undo
    // entry minted for the refusal):
    expect(repeatsOf(store)).toEqual(before);

    // WHILE the ceiling count still applies (the bound is the
    // encoding's, not the menu's):
    store.getState().setRepeatCountAt(2, 255);
    expect(repeatsOf(store)).toEqual([
      { measureIndex: 0, kind: 'start' },
      { measureIndex: 2, kind: 'end', count: 255 },
    ]);
  });
});

describe('P5.12 text sections — document actions + inline session (06 §P5.12)', () => {
  function textsOf(store: Store) {
    return s(store).document.texts ?? [];
  }

  it('insertTextLineAt appends an anchored empty line and opens the session', () => {
    const store = freshStore();

    // WHEN the insert action runs at m1,
    store.getState().insertTextLineAt(1);

    // THEN the line lands (empty raw text, anchored at the clicked
    // measure) with ONE undo entry, and the inline session OPENS on
    // it (the insert flow: type + Enter commits):
    expect(textsOf(store)).toEqual([{ text: '', measureIndex: 1 }]);
    expect(s(store).canUndo).toBe(true);
    expect(s(store).editingTextIndex).toBe(0);
  });

  it('commitTextEdit replaces the raw text and ends the session', () => {
    const store = freshStore();
    store.getState().insertTextLineAt(1);

    // WHEN the session commits with new text,
    store.getState().commitTextEdit(0, 'Intro');

    // THEN the section's raw text is replaced, the session ends, and
    // the edit is ONE more undo entry:
    expect(textsOf(store)).toEqual([{ text: 'Intro', measureIndex: 1 }]);
    expect(s(store).editingTextIndex).toBeNull();
    expect(s(store).canUndo).toBe(true);
  });

  it('commitTextEdit with identical text mints no undo entry', () => {
    const store = freshStore();
    store.getState().insertTextLineAt(0);
    store.getState().commitTextEdit(0, 'Verse');
    const undoDepth = s(store).canUndo;
    expect(undoDepth).toBe(true);

    // Re-open the session and commit the SAME text:
    store.getState().beginTextEditAt(0);
    store.getState().commitTextEdit(0, 'Verse');

    // THEN the list is unchanged and no NEW undo entry was minted
    // (the undo stack stands as it was):
    expect(textsOf(store)).toEqual([{ text: 'Verse', measureIndex: 0 }]);
    store.getState().undo();
    expect(textsOf(store)).toEqual([{ text: '', measureIndex: 0 }]);
  });

  it('an empty (whitespace-only) commit DELETES the line (the pinned contract)', () => {
    const store = freshStore();
    store.getState().insertTextLineAt(1);
    store.getState().commitTextEdit(0, 'temporary');
    store.getState().beginTextEditAt(0);

    // WHEN the session commits with whitespace only,
    store.getState().commitTextEdit(0, '   ');

    // THEN the line is GONE (the simplest honest rule — the menu's
    // Remove row is the other door) and the session ended:
    expect(textsOf(store)).toEqual([]);
    // THE DELTA TO THE REPEATS PRECEDENT (recorded): the emptied list
    // stays an EXPLICIT [] — collapsing to absent would re-arm the
    // serializer's legacy carry path (the deleted carry would
    // resurrect; tef-format-notes §21).
    expect(s(store).document.texts).toEqual([]);
    expect(s(store).editingTextIndex).toBeNull();
  });

  it('commitTextEdit on a closed session is a no-op (the double-commit guard)', () => {
    const store = freshStore();
    store.getState().insertTextLineAt(1);
    store.getState().commitTextEdit(0, 'Intro');

    // The Enter commit ended the session; the unmounting textarea's
    // trailing blur must not commit again:
    store.getState().commitTextEdit(0, 'Stale draft');
    expect(textsOf(store)).toEqual([{ text: 'Intro', measureIndex: 1 }]);
  });

  it('cancelTextEdit leaves the raw text standing (Esc)', () => {
    const store = freshStore();
    store.getState().insertTextLineAt(0);
    store.getState().commitTextEdit(0, 'Verse');
    store.getState().beginTextEditAt(0);

    store.getState().cancelTextEdit();

    expect(textsOf(store)).toEqual([{ text: 'Verse', measureIndex: 0 }]);
    expect(s(store).editingTextIndex).toBeNull();
  });

  it('cancelTextEdit ends the session while the section STILL stands (the null-anchor close rides this door)', () => {
    const store = freshStore();
    store.getState().insertTextLineAt(0);
    store.getState().commitTextEdit(0, 'Verse');
    store.getState().beginTextEditAt(0);

    // The canvas's belt-and-braces effect calls cancelTextEdit when
    // the session's anchor resolves null (the section exists, but its
    // geometry cannot resolve — the textarea would never mount and
    // the session would otherwise hang open). The store contract the
    // effect rides: cancel ends the session UNCONDITIONALLY, the raw
    // text stands, and it mints no undo entry (not a mutation).
    store.getState().cancelTextEdit();

    expect(textsOf(store)).toEqual([{ text: 'Verse', measureIndex: 0 }]);
    expect(s(store).editingTextIndex).toBeNull();
  });

  it('removeTextSectionAt drops the line and ends any session on it', () => {
    const store = freshStore();
    store.getState().insertTextLineAt(0);
    store.getState().insertTextLineAt(1);
    store.getState().commitTextEdit(1, 'Chorus');
    store.getState().beginTextEditAt(0);

    // WHEN the FIRST line is removed while the session sits on it,
    store.getState().removeTextSectionAt(0);

    // THEN the line is gone, the session ended (the index set
    // shifted — a surviving session would address the wrong line),
    // and the survivor kept its place:
    expect(textsOf(store)).toEqual([{ text: 'Chorus', measureIndex: 1 }]);
    expect(s(store).editingTextIndex).toBeNull();
  });

  it('stale targets are honest no-ops (the repeat precedent)', () => {
    const store = freshStore();
    // The seed track holds 4 measures — index 9 is unreachable:
    store.getState().insertTextLineAt(9);
    expect(textsOf(store)).toEqual([]);
    expect(s(store).canUndo).toBe(false);

    store.getState().insertTextLineAt(0);
    store.getState().cancelTextEdit(); // close the insert's session
    store.getState().beginTextEditAt(7);
    expect(s(store).editingTextIndex).toBeNull();
    store.getState().removeTextSectionAt(7);
    expect(textsOf(store)).toHaveLength(1);
    store.getState().updateTextSectionTextAt(7, 'x');
    expect(textsOf(store)).toEqual([{ text: '', measureIndex: 0 }]);
  });

  it('undo/redo covers insert, commit and remove (UR-1)', () => {
    const store = freshStore();
    store.getState().insertTextLineAt(1);
    store.getState().commitTextEdit(0, 'Intro');
    store.getState().insertTextLineAt(2);
    store.getState().commitTextEdit(1, 'Chorus');

    // Undo the "Chorus" commit — the line reverts to its pre-commit
    // state (the empty insert), it does NOT vanish:
    store.getState().undo();
    expect(textsOf(store)).toEqual([
      { text: 'Intro', measureIndex: 1 },
      { text: '', measureIndex: 2 },
    ]);
    // Undo the insert itself — the line goes away:
    store.getState().undo();
    expect(textsOf(store)).toEqual([{ text: 'Intro', measureIndex: 1 }]);
    // Undo the "Intro" commit (back to the empty insert):
    store.getState().undo();
    expect(textsOf(store)).toEqual([{ text: '', measureIndex: 1 }]);
    // Undo the insert itself — the field goes back to absent:
    store.getState().undo();
    expect(s(store).document.texts).toBeUndefined();

    // Redo walks back up:
    store.getState().redo();
    expect(textsOf(store)).toEqual([{ text: '', measureIndex: 1 }]);
  });

  it('undo of a texts command ends the inline session (the mutation-ends-it contract)', () => {
    const store = freshStore();
    store.getState().insertTextLineAt(1);
    store.getState().commitTextEdit(0, 'Intro');

    // GIVEN a session reopened on the committed line:
    store.getState().beginTextEditAt(0);
    expect(s(store).editingTextIndex).toBe(0);

    // WHEN undo rolls back the texts command,
    store.getState().undo();

    // THEN the session ended — undo IS a mutation (the restored list
    // may re-shape the indices a surviving session would address):
    expect(textsOf(store)).toEqual([{ text: '', measureIndex: 1 }]);
    expect(s(store).editingTextIndex).toBeNull();
  });

  it('redo ends the inline session too (the same contract, replay direction)', () => {
    const store = freshStore();
    store.getState().insertTextLineAt(1);
    store.getState().commitTextEdit(0, 'Intro');
    store.getState().undo(); // back to the empty insert

    // GIVEN a session reopened on the line:
    store.getState().beginTextEditAt(0);
    expect(s(store).editingTextIndex).toBe(0);

    // WHEN redo replays the commit,
    store.getState().redo();

    // THEN the session ended (the replay re-shaped the list):
    expect(textsOf(store)).toEqual([{ text: 'Intro', measureIndex: 1 }]);
    expect(s(store).editingTextIndex).toBeNull();
  });

  it('run() ends the session for ANY command mutation, not just the text rows', () => {
    const store = freshStore();
    store.getState().insertTextLineAt(1);
    store.getState().commitTextEdit(0, 'Verse');
    store.getState().beginTextEditAt(0);
    expect(s(store).editingTextIndex).toBe(0);

    // WHEN a non-text mutation runs (rename — the texts list is
    // untouched), the contract still holds:
    store
      .getState()
      .renameTrack(s(store).document.tracks[0].id, 'Renamed track');

    // THEN the session ended (run() is the ONE funnel — the contract
    // is structural, not per-action) and the texts stand:
    expect(s(store).editingTextIndex).toBeNull();
    expect(textsOf(store)).toEqual([{ text: 'Verse', measureIndex: 1 }]);
  });

  it('rides the song-wide measure remap: anchored sections shift/drop, unpositioned survive', () => {
    const store = freshStore();
    // Carry-shape sections (unpositioned) + anchored ones:
    store.setState({
      document: {
        ...s(store).document,
        texts: [
          { text: 'unpositioned' },
          { text: 'early', measureIndex: 1 },
          { text: 'late', measureIndex: 3 },
        ],
      },
    });

    // WHEN a measure is inserted before the anchored ones,
    store.getState().insertMeasureAt(1);

    // THEN anchored sections shift right; the unpositioned section
    // keeps its absent anchor (the remap never invents positions):
    expect(textsOf(store)).toEqual([
      { text: 'unpositioned' },
      { text: 'early', measureIndex: 2 },
      { text: 'late', measureIndex: 4 },
    ]);

    // WHEN the measure carrying "early" (now m2) is deleted,
    store.getState().deleteMeasureAt(2);

    // THEN it drops (anchored exactly at the deleted measure), "late"
    // shifts left, and the unpositioned section survives:
    expect(textsOf(store)).toEqual([
      { text: 'unpositioned' },
      { text: 'late', measureIndex: 3 },
    ]);
  });

  it('the session does not survive song or track swaps', () => {
    const store = freshStore();
    store.getState().insertTextLineAt(0);
    expect(s(store).editingTextIndex).toBe(0);

    // A track swap (addTrack selects the new track): the rendered
    // lines are per-track geometry — the session ends (text sections
    // are song-wide, the overlay is not).
    store.getState().addTrack('banjo', 'open-g');
    expect(s(store).editingTextIndex).toBeNull();

    store.getState().insertTextLineAt(0);
    // A song swap (hydrate) resets transient session state:
    store.getState().hydrateSong({
      id: 'other-song',
      title: 'Other',
      document: s(store).document,
    });
    expect(s(store).editingTextIndex).toBeNull();
  });
});

describe('P5.11 folded micro-fix — placement + delete-stretch residue honesty (N1 review)', () => {
  it('places a note in a 5-slot gap at the LARGEST representable width and leaves the residue bare (4/4 corner)', () => {
    const store = freshStore();
    // GIVEN m2 (half + half — onsets 0 and 8): clicking cell 3 opens
    // a 5-slot span (cell 3 → the onset at 8). 5 slots is NOT a single
    // note value in 4/4.
    store.getState().placeNoteAt(2, 0, 3);

    // WHEN the placement runs,
    const notes = notesIn(store, 2);

    // THEN the placed note takes the largest representable width <= 5
    // (a quarter — 4 slots; a dotted quarter is 6 and would overflow),
    // the leader re-times to its 3-slot fragment (a dotted eighth),
    // and the residue slot (7..8) stays a BARE hole — never an
    // auto-rest (the owner rule):
    expect(notes.map((n) => n.duration)).toEqual([
      { base: 'eighth', dots: 1, triplet: false },
      { base: 'quarter', dots: 0, triplet: false },
      { base: 'half', dots: 0, triplet: false },
    ]);
    expect(notes.map((n) => n.onset)).toEqual([0, 3, 8]);
    expect(notes.every((n) => n.fret !== -1)).toBe(true);
    expect(s(store).selection).toEqual({ measureIndex: 2, noteIndex: 1 });
  });

  it('is grid-aware where the old quarter fallback was not (6/8 corner)', () => {
    // GIVEN a 6/8 measure (slot = eighth, 6 slots) holding one eighth
    // at onset 0 — clicking cell 1 opens a 5-slot span:
    const store = freshStore();
    store.getState().hydrateSong({
      id: 'six-eight-song',
      title: 'Six Eight',
      document: {
        tempo: [{ measureIndex: 0, bpm: 120 }],
        timeSignatures: [{ measureIndex: 0, numerator: 6, denominator: 8 }],
        tracks: [
          {
            id: 'six-guitar',
            name: 'Guitar',
            instrument: {
              kind: 'fretted',
              instrumentId: 'guitar',
              tuning: { strings: [40, 45, 50, 55, 59, 64] },
            },
            connected: true,
            measures: [
              {
                clef: 'tab',
                voices: [
                  {
                    notes: [
                      {
                        string: 0,
                        fret: 0,
                        duration: { base: 'eighth', dots: 0, triplet: false },
                        onset: 0,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    });

    // WHEN the placement runs at cell 1 (span 5 slots),
    store.getState().placeNoteAt(0, 1, 1);

    // THEN the placed note takes the largest representable width <= 5
    // IN THIS GRID — a half (4 slots; the 6/8 ladder is 8/4/2/1/0.5 +
    // dots, so nothing lands on 5) — and the 1-slot residue stays
    // bare. The OLD `?? quarter` fallback placed a 2-slot quarter
    // (grid-blind: it matched neither the span nor any ladder rung),
    // leaving 3 slots bare instead of 1:
    const placed = notesIn(store, 0)[1];
    expect(placed.duration).toEqual({
      base: 'half',
      dots: 0,
      triplet: false,
    });
    expect(placed.onset).toBe(1);
    expect(notesIn(store, 0).every((n) => n.fret !== -1)).toBe(true);
  });

  it('stretches the delete gap to the largest representable width and leaves the residue bare (4/4 corner)', () => {
    // GIVEN a measure with onsets 0/2/5 (eighth, eighth, quarter —
    // the delete-stretch span from the leader to the follower is 5
    // slots, NOT representable):
    const store = freshStore();
    const eighth: NoteDuration = {
      base: 'eighth',
      dots: 0,
      triplet: false,
    };
    const quarter: NoteDuration = {
      base: 'quarter',
      dots: 0,
      triplet: false,
    };
    store.getState().hydrateSong({
      id: 'stretch-song',
      title: 'Stretch',
      document: {
        tempo: [{ measureIndex: 0, bpm: 120 }],
        timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
        tracks: [
          {
            id: 'stretch-guitar',
            name: 'Guitar',
            instrument: {
              kind: 'fretted',
              instrumentId: 'guitar',
              tuning: { strings: [40, 45, 50, 55, 59, 64] },
            },
            connected: true,
            measures: [
              {
                clef: 'tab',
                voices: [
                  {
                    notes: [
                      { string: 0, fret: 0, duration: eighth, onset: 0 },
                      { string: 1, fret: 1, duration: eighth, onset: 2 },
                      { string: 2, fret: 2, duration: quarter, onset: 5 },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });

    // WHEN delete runs (the middle note goes; the leader's stretch
    // span to the follower is 5 slots),
    store.getState().deleteSelectedNote();

    // THEN the leader stretches to the LARGEST representable width
    // <= 5 (a quarter — the OLD code skipped the stretch entirely on
    // the unrepresentable span, leaving the freed cells bare AND the
    // neighbour unstretched) and the residue slot (4..5) stays bare:
    const notes = notesIn(store, 0);
    expect(notes).toHaveLength(2);
    expect(notes[0].duration).toEqual(quarter);
    expect(notes[1].onset).toBe(5);
    expect(notes.every((n) => n.fret !== -1)).toBe(true);

    // AND the whole delete is ONE undo entry:
    store.getState().undo();
    expect(notesIn(store, 0)).toHaveLength(3);
  });

  it('keeps the representable-span behavior untouched (the existing pins stay green)', () => {
    // GIVEN m0 (four quarters): deleting n1 frees an exactly
    // representable span (the leader sustains to the follower at 8 —
    // a half, 8 slots):
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 0, noteIndex: 1 });

    // WHEN delete runs,
    store.getState().deleteSelectedNote();

    // THEN the stretch is the EXACT fit (unchanged from before the
    // fix — largestRepresentableUnder and the old durationForWidth
    // agree on every representable span):
    expect(notesIn(store, 0)[0].duration).toEqual({
      base: 'half',
      dots: 0,
      triplet: false,
    });
  });
});

describe('multi-note duration (P5.1 — per-note gate, in-place)', () => {
  it('applies to every selected note across measures in ONE undo entry', () => {
    const store = freshStore();
    const beforeM1 = JSON.stringify(notesIn(store, 1));
    const beforeM2 = JSON.stringify(notesIn(store, 2));
    // GIVEN one selected note in EACH of two measures:
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 2, noteIndex: 0 });

    // WHEN the duration picker runs (eighth fits both available
    // spans: 4 slots on m1n0, 8 on m2n0),
    store
      .getState()
      .setSelectedNoteDuration({ base: 'eighth', dots: 0, triplet: false });

    // THEN BOTH notes changed in place (onsets never move)...
    expect(notesIn(store, 1)[0].duration.base).toBe('eighth');
    expect(notesIn(store, 2)[0].duration.base).toBe('eighth');
    expect(notesIn(store, 1)[1].onset).toBe(4);
    expect(notesIn(store, 2)[1].onset).toBe(8);

    // ...and ONE undo restores both measures.
    store.getState().undo();
    expect(JSON.stringify(notesIn(store, 1))).toBe(beforeM1);
    expect(JSON.stringify(notesIn(store, 2))).toBe(beforeM2);
  });

  it('refuses the WHOLE operation when ANY selected note overflows', () => {
    const store = freshStore();
    // GIVEN both target measures normalized first (the no-op duration
    // stamp is the P5.2 precedent — an edit normalizes the measure's
    // onsets, flipping the gate to the per-note available-span check):
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });
    store
      .getState()
      .setSelectedNoteDuration({ base: 'quarter', dots: 0, triplet: false });
    store.getState().selectNote({ measureIndex: 2, noteIndex: 0 });
    store
      .getState()
      .setSelectedNoteDuration({ base: 'half', dots: 0, triplet: false });
    const beforeM1 = JSON.stringify(notesIn(store, 1));
    const beforeM2 = JSON.stringify(notesIn(store, 2));
    // m1n0 now carries an available span of 4 slots, m2n0's of 8.

    // GIVEN one selected note in EACH measure:
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 2, noteIndex: 0 });

    // WHEN a half (8 slots) is requested — m2n0's span would fit,
    // m1n0's would NOT,
    store
      .getState()
      .setSelectedNoteDuration({ base: 'half', dots: 0, triplet: false });

    // THEN the per-note gate refuses the whole operation (the menu
    // row disables with the reason; nothing lands — the two no-op
    // stamps above burned undo entries, so the refusal shows up as
    // "no document change", not as a canUndo flip).
    expect(JSON.stringify(notesIn(store, 1))).toBe(beforeM1);
    expect(JSON.stringify(notesIn(store, 2))).toBe(beforeM2);
  });

  it('a chord stack changes as one when any member is selected', () => {
    const store = freshStore();
    // GIVEN a chord stack on m0 (place a member on the same onset):
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().addChordMemberAt(0, 0, 4);
    // The stack now shares onset 0 (leader + member).
    const stackOnset = notesIn(store, 0)[0].onset;
    expect(notesIn(store, 0)[1].onset).toBe(stackOnset);

    // WHEN the duration picker runs on the LEADER's selection,
    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store
      .getState()
      .setSelectedNoteDuration({ base: 'eighth', dots: 0, triplet: false });

    // THEN the whole stack changed (existing chord semantics —
    // the run shares one onset).
    expect(notesIn(store, 0)[0].duration.base).toBe('eighth');
    expect(notesIn(store, 0)[1].duration.base).toBe('eighth');
  });
});

describe('multi-selection structural remapping (P5.1)', () => {
  it('measure insert/delete shift the key set (the single-shift mirror)', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 2, noteIndex: 0 });

    // WHEN a measure is inserted BEFORE the selection,
    store.getState().insertMeasureAt(1);

    // THEN the key shifted right by one measure.
    expect(s(store).selectionKeys).toEqual([
      { trackId: 'seed-guitar', measureIndex: 3, noteIndex: 0 },
    ]);
    expect(s(store).selection).toEqual({ measureIndex: 3, noteIndex: 0 });

    // WHEN a measure is deleted before it,
    store.getState().deleteMeasureAt(0);

    // THEN the key shifted back left.
    expect(s(store).selectionKeys).toEqual([
      { trackId: 'seed-guitar', measureIndex: 2, noteIndex: 0 },
    ]);
  });

  it('deleting the selected measure drops its keys', () => {
    const store = freshStore();
    store.getState().selectNote({ measureIndex: 1, noteIndex: 0 });
    store.getState().toggleNoteSelection({ measureIndex: 2, noteIndex: 0 });

    // WHEN m1 (the anchor's measure) is deleted,
    store.getState().deleteMeasureAt(1);

    // THEN m1's key dropped, m2's shifted left, and the anchor
    // (deleted) handed its role to the surviving head.
    expect(s(store).selectionKeys).toEqual([
      { trackId: 'seed-guitar', measureIndex: 1, noteIndex: 0 },
    ]);
    expect(s(store).selectionAnchor).toEqual({
      trackId: 'seed-guitar',
      measureIndex: 1,
      noteIndex: 0,
    });
    expect(s(store).selection).toEqual({ measureIndex: 1, noteIndex: 0 });
  });

  it('undo sanitizes the key set against the restored document', () => {
    const store = freshStore();
    // GIVEN a selection inside m1 and m0 deleted (keys shift left):
    store.getState().selectNote({ measureIndex: 1, noteIndex: 1 });
    store.getState().deleteMeasureAt(0);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });

    // WHEN undo restores the document,
    store.getState().undo();

    // THEN the shifted key still resolves (m0 has 4 notes again) —
    // the sanitize contract keeps it valid (the selection does NOT
    // roll back; UR-3 posture).
    expect(s(store).selectionKeys).toEqual([
      { trackId: 'seed-guitar', measureIndex: 0, noteIndex: 1 },
    ]);
    expect(s(store).selection).toEqual({ measureIndex: 0, noteIndex: 1 });
  });
});
