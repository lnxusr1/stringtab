/**
 * Editor store (P1.10; 02 §State — Zustand over the document model).
 *
 * The store is a VANILLA zustand store (zustand/vanilla): plain TS,
 * zero React/Preact coupling, testable headlessly in the node vitest
 * environment. The Preact binding lives in ./useEditorStore.ts
 * (useSyncExternalStore from preact/compat).
 *
 * Owns the working document, the selection, the clipboard and the UI
 * state (zoom, sidebar sections, default duration). Every document
 * mutation goes through the P1.3 Command/undo system (UR-1..3): the
 * store binds a {@link DocumentEditTarget} to its own get/set and
 * executes commands through a per-song {@link UndoHistory}.
 *
 * Documented judgment calls (P1 scope):
 *  - Selection is a MULTI-NOTE set (P5.1; specs/06 §P5.1): the pure
 *    module ../edit/selection.ts owns the model (an ordered NoteKey
 *    set + the shift+click anchor + toggle/range/marquee operations)
 *    and the store WIRES it. The legacy single-selection field keeps
 *    working for every pre-P5.1 consumer (selectedNoteOf, the menus,
 *    the transport start): `selection` (measureIndex + noteIndex) is
 *    DERIVED from the set — the PRIMARY selection is its HEAD, the
 *    first key in canonical (document/onset) order, click-order
 *    independent, so the transport start and the loop region's start
 *    address the same note. `selectionKeys`/`selectionAnchor` are
 *    the full state; every structural edit remaps or sanitizes BOTH
 *    (the single-selection sanitize contract, extended to the set).
 *    Keys are scoped to the visible track (FR-12.3.4); selectTrack
 *    clears.
 *  - Paste inserts the clipboard BEFORE the selected note (TablEdit-
    style replace-at-position semantics would need range selection,
    which P1 does not have). Pasting into a measure with a different
    string count drops notes whose string index is out of range —
    05 does not pin cross-instrument paste; dropping beats corrupting
    the target track (the layout engine would throw on an unknown
    string). P1 is single-track-view anyway (FR-12.3.4).
    P5.2 (owner report: "paste in the right-click menu doesn't
    work?"): the menu's enablement gates and the store actions share
    ONE onset-space planner (pastePlanForSelection /
    pastePlanForMeasureEnd) — one planner, one answer. The old split
    (a legacy sum-based gate versus an onset-based action) made the
    same paste disabled before an edit normalized the measure's
    onsets and enabled after it, and the onset branch missed
    tail-span overflow (the paste landed but silently truncated the
    last note). The planner REFUSES any paste that would make
    deriveDurations clamp a stored duration (it mirrors derive's
    clamp condition plus derive's clamp epsilon), and a plan requires
    INTEGER onsets — legacy triplet normalization mints fractional
    ones, so those measures disable the paste rows until
    normalizeOnsets mints integers (open follow-up, specs/06 §P5).
 *  - Place-note uses fret 0 (open string) by default; fret editing
    is the auxiliary digit-typing path plus the on-screen pad. The
    owner's placement revision (post-P3.6) REPLACES the FR-3.2.3
    auto-fill posture: a placement lands at the CLICKED slot — a rest
    under the slot splits (the note takes the position, leftovers
    decompose back into rests), past the sequence tail the note
    appends, and a note under the slot is selection's business.
    Nothing shifts, nothing auto-fills; partial measures survive.
    OWNER ITEM 1 (specs/05 FR-3.2.1 amendment): placeNoteAt is NO
    LONGER the left-click path — clicking a string is TARGETING (the
    cursor lands on the cell), not creating: "the likelihood of a zero
    fret number being the correct value is very low so we'd be
    changing it as often as it'd be right." The action stays for the
    menu's insert rows (the measure menu's fret flyout places at the
    right-clicked cell) and the shared insert planner; the explicit
    cursor-cell insert is {@link EditorState.insertNoteAtCursor}.
 *  - P5.4/P5.5 DRAG-MOVE (specs/06 §P5.4/§P5.5): moving notes is a
 *    TIMING move — the moved notes' onsets come from the drop cell,
 *    rigid-body translation in ABSOLUTE slot space (the measure
 *    grids concatenated — the ruler's logical tick line), the dragged
 *    note the anchor. The vacated span becomes a HOLE: nothing
 *    stretches (the delete-stretch rule is the OWNER RULE FOR DELETE
 *    — a move must never re-time the neighbours, so the hole renders
 *    as bare staff; auto-rests stay a thing of the past), the moved
 *    notes' stored durations ride along clamped to the available span
 *    (the in-place duration contract), and the whole drop is ONE
 *    undoable operation. Invalid target (out of document, occupied
 *    onset) = the plan refuses and the canvas snaps back SILENTLY
 *    (the owner hates noise).
 *  - P5.6 CURSOR (specs/06 §P5.6): the edit cursor is a PURE cell
 *    position (measure + slot + string), NOT the selection head — the
 *    cursor must be able to sit on an EMPTY cell (which a NoteKey
 *    cannot address) and Up/Down switch strings independently of the
 *    selection. Navigation state like the selection: not persisted,
 *    sanitized against structural edits, cleared on song/track swaps.
 *    Arrow-walking rides selectionAfterCursorLanding (the range-walk
 *    semantics, ../edit/selection.ts): landing on a note selects it
 *    (plain walk) or extends the range from the anchor (shift walk).
 *    RESTS ARE SELECTABLE LIKE NOTES (owner request): the landing
 *    addresses a rest's onset column (string-independent — a rest is
 *    not on a string), so every walk that can land on a rest's cell
 *    selects it; the ctrl+arrow JUMP keeps its note-onset semantics
 *    (a rest is not a note onset — the jump skips rests).
 *    OWNER ITEM 3 (specs/05 FR-3.2.4 amendment): the SINGLE-NOTE
 *    selection FOLLOWS THE CURSOR — landing on an empty cell CLEARS
 *    it ("if you cross an existing note that it transfers the active
 *    note selection to that note and leaves it there as you continue
 *    on your arrowing journey. I'm not sure that makes sense."); a
 *    multi-selection (>1 keys) is NOT cursor-synced and the shift
 *    walk's range stands on bare landings (boundary recorded in
 *    ../edit/selection.ts).
 *  - OWNER ITEM 2 (specs/05 FR-12.8.3): the active-state chrome
 *    (the selection highlight box + the edit-cursor marker — "the
 *    active state's visible obviousness") has a HIDE state: Escape's
 *    fallback role hides it while the selection/cursor STATE stands;
 *    every action that moves or acts (arrow, number, click, drag,
 *    insert) re-shows it. Transient session state like the cursor:
 *    not persisted, reset on song/track swaps.
 *  - Undo/redo does NOT roll selection back (selection is UI state,
    not document state — UR-3 keeps undo state in-memory only); the
    selection is sanitized against the restored document instead.
    P3.4 extension: the SELECTED TRACK is sanitized the same way —
    undoing a remove-track must not leave the store pointing at a
    vanished track (fallback: the first track; selection clears).
 *  - P3.4 solo/mute (FR-5.1) are SESSION UI STATE, not document
    state: 03's Track entity carries no solo/mute fields and TEF has
    no counterpart (the track block carries midi/pan/volume/connected
    only), so the persisted document stays round-trip clean and the
    flags behave like selection/zoom (not undoable, reset on song
    swap). "Mute = visual only in P3" is taken literally: the flag
    marks the track (row) and dims its score view (the mockup's
    `.mutedtrack` treatment adapted to the FR-12.3.4 single-track
    view); audio semantics arrive with P4 playback (FR-6.1).
 */

import { createStore } from 'zustand/vanilla';
import {
  createAddTrackCommand,
  createCopyTrackCommand,
  createDeleteMeasureCommand,
  createInsertMeasureCommand,
  createRenameTrackCommand,
  createRemoveTieCommand,
  createRemoveTrackCommand,
  createSetChordsCommand,
  createSetKeySignaturesCommand,
  createSetMeasureNotesCommand,
  createSetNoteEffectCommand,
  createSetNoteFretCommand,
  createSetRepeatsCommand,
  createSetTempoCommand,
  createSetTextsCommand,
  createSetTimeSignaturesCommand,
  createSetTrackCapoCommand,
  createSetTrackInstrumentCommand,
  createTieForwardCommand,
  emptyMeasure,
  firstVoiceNotes,
  findTrackById,
  isTieForwardEligible,
  measureGrid,
  notesSequenceFits,
  restsForWidth,
  TRACK_NAME_MAX_LENGTH,
  type DocumentEditTarget,
} from '../../core/edit/operations';
import type { Command } from '../../core/edit/command';
import { UndoHistoryRegistry } from '../../core/edit/history';
import {
  extendRange,
  marqueeSelection,
  noteKey,
  noteKeyBeyondCursor,
  sameNoteKey,
  selectOne,
  selectionAfterCursorLanding,
  sortNoteKeys,
  toggleSelection,
  type MarqueeBox,
  type NoteKey,
  type NoteOnsetPosition,
  type Rect,
  type Selection,
} from '../edit/selection';
import type { CellPosition } from '../edit/interaction';
import { getInstrumentDefinition } from '../../core/instruments/registry';
import { buildInstrumentRef } from '../../core/instruments/types';
import {
  computeSlotGrid,
  largestRepresentableUnder,
  noteWidthInSlots,
  resolveMeasureTimeSignatures,
  type SlotGrid,
} from '../../core/layout/grid';
import {
  deriveConsecutiveCourseGrouping,
  deriveStringLines,
} from '../../core/layout/strings';
import type { NoteDuration, NoteEffect } from '../../core/model/duration';
import { isRest } from '../../core/model/notes';
import {
  compareRepeatMarkers,
  DEFAULT_REPEAT_COUNT,
  MAX_REPEAT_COUNT,
  repeatCountOf,
  repeatMarkerAt,
  repeatMarkerOfAnyKindAt,
} from '../../core/model/repeats';
import type {
  ChordEvent,
  KeySignature,
  Measure,
  Note,
  RepeatMarker,
  RepeatMarkerKind,
  TabDocument,
  TimeSignature,
  Track,
  Tuning,
} from '../../core/model/types';
import { buildNewSong } from './newSong';
import { buildSeedEditorSong } from './seedEditorSong';
import {
  normalizeSongArtist,
  normalizeSongComments,
  normalizeSongCopyright,
  normalizeSongTags,
  songTagsEqual,
} from '../library/tags';

/** ONSET model helpers (owner, post-P3.6): notes carry absolute onset
 *  slots; a note's SPAN derives from the spacing (sustains until the
 *  next onset, or the measure end), and stored durations are the
 *  derived values clamped to representable note lengths. Legacy docs
 *  (no onsets) normalize cumulatively on first entry so every measure
 *  the editor touches lives in onset space. */
type OnsetGrid = ReturnType<typeof measureGrid>;

/** Whether a time-signature change at `measureIndex` leaves every
 *  measure from there on able to hold its notes: onsets (member-share
 *  normalized) must fit the NEW grid's capacity. Overflow used to
 *  throw inside layoutTrack and surface as the "document is
 *  malformed" degradation line (owner bug report). */
export function timeSignatureChangeFits(
  state: EditorState,
  measureIndex: number,
  numerator: number,
  denominator: number,
): boolean {
  const track = selectedTrackOf(state);
  const events = state.document.timeSignatures ?? [];
  const next = [
    ...events.filter((e) => e.measureIndex !== measureIndex),
    { measureIndex, numerator, denominator },
  ].sort((a, b) => a.measureIndex - b.measureIndex);
  for (let m = measureIndex; m < track.measures.length; m++) {
    let sig = next[0];
    for (const event of next) {
      if (event.measureIndex <= m) {
        sig = event;
      }
    }
    const capacity = computeSlotGrid(
      sig ?? { measureIndex: 0, numerator: 4, denominator: 4 },
    ).slotsPerMeasure;
    const grid = measureGrid(state.document, track, m);
    const notes = normalizeOnsets(firstVoiceNotes(track.measures[m]), grid);
    for (const note of notes) {
      if ((note.onset as number) >= capacity) {
        return false;
      }
    }
  }
  return true;
}

export function normalizeOnsets(
  notes: readonly Note[],
  grid: OnsetGrid,
): Note[] {
  if (notes.length === 0 || notes.every((note) => note.onset !== undefined)) {
    return [...notes];
  }
  let cursor = 0;
  let leaderOnset = 0;
  return notes.map((note) => {
    // Chord members SHARE their leader's onset (a stack sounds at one
    // time): they must not advance the cursor — a member at the last
    // onset would otherwise normalize to an out-of-range onset and
    // every later entry in that measure would trip the overflow guard.
    if (note.chordMember === true && !isRest(note)) {
      return { ...note, onset: leaderOnset };
    }
    const onset = cursor;
    if (!isRest(note)) {
      leaderOnset = onset;
    }
    cursor += noteWidthInSlots(note.duration, grid);
    return { ...note, onset };
  });
}

export function deriveDurations(
  notes: readonly Note[],
  grid: OnsetGrid,
): Note[] {
  const capacity = grid.slotsPerMeasure;
  return notes.map((note, index) => {
    const start = note.onset as number;
    const next = notes
      .slice(index + 1)
      .find((other) => (other.onset as number) > start);
    const span =
      (next !== undefined ? (next.onset as number) : capacity) - start;
    // Keep the STORED duration when the span matches its width exactly:
    // triplet durations (and any exact fit) are not representable as
    // grid-span values, so deriving would erase the owner's choice
    // (owner review: the triplet marker must survive a re-time).
    // Owner review (in-place timing): the STORED duration wins while
    // it fits the span — shrinking a note leaves a hole (stored <
    // span), and triplets/uneven fits survive untouched. Only an
    // OVERFULL stored value (imported poison, legacy edge) clamps.
    const storedWidth = noteWidthInSlots(note.duration, grid);
    if (storedWidth <= span) {
      return { ...note };
    }
    return { ...note, duration: largestRepresentableUnder(span, grid) };
  });
}

// ---------------------------------------------------------------------------
// P5.11 repeat-marker list math (pure — the store's four menu actions
// reduce to these; unit-testable without a store).
// ---------------------------------------------------------------------------

/** Deterministic marker order: the SAME canonical comparator the
 *  pairing walk and the serializer's carry order use
 *  (repeats.ts compareRepeatMarkers — measure index, then kind with
 *  START first; one truth, no drift). */
function sortRepeatMarkers(
  markers: readonly RepeatMarker[],
): readonly RepeatMarker[] {
  return [...markers].sort(compareRepeatMarkers);
}

/**
 * The marker list after inserting/replacing the `kind` marker at
 * `measureIndex`: any marker of the SAME kind there is replaced
 * (idempotent toggle); a marker of the OTHER kind survives (the
 * one-measure repeat region — start and end on one measure is legal).
 * An END insertion carries `count` when given (the menu's default is
 * the model's {@link DEFAULT_REPEAT_COUNT}).
 */
function withRepeatMarkerKind(
  repeats: readonly RepeatMarker[] | undefined,
  measureIndex: number,
  kind: RepeatMarkerKind,
  count?: number,
): readonly RepeatMarker[] {
  const others = (repeats ?? []).filter(
    (marker) => !(marker.measureIndex === measureIndex && marker.kind === kind),
  );
  const marker: RepeatMarker =
    kind === 'end' && count !== undefined
      ? { measureIndex, kind, count }
      : { measureIndex, kind };
  return sortRepeatMarkers([...others, marker]);
}

/** The marker list after removing whatever marker the measure
 *  carries (start or end). */
function withoutRepeatMarker(
  repeats: readonly RepeatMarker[] | undefined,
  measureIndex: number,
): readonly RepeatMarker[] {
  return (repeats ?? []).filter(
    (marker) => marker.measureIndex !== measureIndex,
  );
}

/**
 * The marker list after setting the END marker's pass count — or
 * null when the action is a no-op (no end marker at the measure, or
 * the count already set: the store mints NO undo entry for those).
 */
function withRepeatCount(
  repeats: readonly RepeatMarker[] | undefined,
  measureIndex: number,
  count: number,
): readonly RepeatMarker[] | null {
  const existing = repeatMarkerAt(repeats, measureIndex, 'end');
  if (existing === undefined || repeatCountOf(existing) === count) {
    return null;
  }
  return (repeats ?? []).map((marker) =>
    marker.measureIndex === measureIndex && marker.kind === 'end'
      ? { ...marker, count }
      : marker,
  );
}

/** Width-comparison epsilon for the rest-run decomposition check
 *  (P5.9 review round): the entry vocabulary's widths are exact
 *  binary fractions on every grid, so this only ever absorbs float
 *  dust (the same tolerance restsForWidth itself works at). */
const REST_RUN_EPSILON = 1e-9;

/** Whether a note's SPAN covers a slot (P5.9 review round, blocker
 *  2): the onset-equality gate cannot see a cell INSIDE a note's
 *  span. SUPERSEDED REFUSAL (owner report — the dense-song census):
 *  the covered cell used to refuse, which left the insert-rest row
 *  dead EVERYWHERE in a dense tab (every cell sits inside some
 *  note's span). The covered cell is now the insert-rest
 *  TRUNCATION target: planRestInsertion truncates the covering run
 *  at the clicked onset instead of refusing. Chord members ride
 *  their leader's onset, so their spans count too (the predicate is
 *  per-note, the run shares it). */
function noteSpanCoversSlot(
  note: Note,
  slotOffset: number,
  grid: SlotGrid,
): boolean {
  const onset = note.onset;
  if (onset === undefined) {
    return false; // never normalized — the caller's grid refuses it
  }
  return (
    onset <= slotOffset &&
    slotOffset < onset + noteWidthInSlots(note.duration, grid)
  );
}

/** The run sharing one onset (a chord stack), as indices. */
function runAtOnset(notes: readonly Note[], onset: number): number[] {
  const indices: number[] = [];
  for (const [index, note] of notes.entries()) {
    if (note.onset === onset) {
      indices.push(index);
    }
  }
  return indices;
}

/** The placement computation shared by placeNoteAt and
 *  insertNoteAtCursor (owner item 1 — ONE planner, one answer): the
 *  note a free cell receives — its span runs from the cell to the
 *  next onset (or the measure end), its duration is the LARGEST
 *  representable width <= the span (REST-LANE POSTURE, P5.11 folded
 *  micro-fix N1 review: the residue stays a BARE hole — holes render
 *  bare, never auto-rests, the owner rule; largestRepresentableUnder
 *  returns the span's exact duration when the span IS representable),
 *  and the derived sequence with the note inserted onset-ordered.
 *  The caller owns the cell resolution (the occupied/chord branches),
 *  the capacity backstop (notesSequenceFits) and the undo/selection
 *  wiring. PURE: no document, no store. */
function planNoteInsertion(
  notes: readonly Note[],
  grid: OnsetGrid,
  slotOffset: number,
  stringIndex: number,
  fret: number,
): { next: Note[]; insertAt: number } {
  const k = slotOffset;
  const nextOnset = notes
    .map((note) => note.onset as number)
    .find((onset) => onset > k);
  const placedSpan = (nextOnset ?? grid.slotsPerMeasure) - k;
  const placedDuration = largestRepresentableUnder(placedSpan, grid);
  const placed: Note = {
    string: stringIndex,
    fret,
    duration: placedDuration,
    onset: k,
  };
  // Onset-ordered insertion (the list stays onset-sorted).
  let insertAt = notes.length;
  for (let i = 0; i < notes.length; i += 1) {
    if ((notes[i].onset as number) > k) {
      insertAt = i;
      break;
    }
  }
  return {
    next: deriveDurations(
      [...notes.slice(0, insertAt), placed, ...notes.slice(insertAt)],
      grid,
    ),
    insertAt,
  };
}

/** Why insert-rest at a cell cannot be planned (the FR-12.8.2
 *  family — the measure menu's rest row states these as titles, and
 *  {@link planRestInsertion} is the ONE source: the gate and the
 *  action read the same planner, so neither can enable what the
 *  other refuses). The 'rest-at-cell' member is DEAD (owner
 *  semantics report — superseded by truncation): a cell inside a
 *  REST's span truncates the covering rest exactly like a covered
 *  NOTE's span — covering-run truncation applies to EVERY element
 *  kind. What remains:
 *  - 'occupied-onset': a sounding note OR a rest STARTS at the
 *    clicked cell — the truncation width (k - onset) would be zero,
 *    and a rest cannot share an onset (the rest-leader exclusion);
 *  - 'no-room': no span follows the cell (cannot arise for covered
 *    cells — k < nextOnset by span definition — but the guard stays
 *    for the stale click, and it is the catch-all refusal for an
 *    out-of-grid cell the canvas never produces);
 *  - 'unrepresentable-span': the span is a fractional legacy width no
 *    run of rests decomposes exactly (the pre-fix honest no-op,
 *    now stated by the row too). */
export type RestInsertRefusal =
  'occupied-onset' | 'no-room' | 'unrepresentable-span';

/** The planned insert-rest at one cell: the resulting measure
 *  sequence (onset-sorted, durations derived) and where the rest run
 *  landed. The covering run's truncation is already folded into
 *  `next` — ONE sequence, ONE undoable command (the composeCommands
 *  posture: the truncate + the rest insert undo as a single entry,
 *  and the undo restores the covering element's duration byte-exact
 *  — note or rest — because createSetMeasureNotesCommand snapshots
 *  the pre-edit sequence wholesale). */
export interface RestInsertPlan {
  readonly next: readonly Note[];
  readonly insertAt: number;
}

type RestInsertOutcome =
  { readonly plan: RestInsertPlan } | { readonly refusal: RestInsertRefusal };

/** The insert-rest planner (the planNoteInsertion sibling — ONE
 *  planner, one answer for BOTH cell kinds). A FREE cell fills
 *  [k, nextOnset/measure end) with the restsForWidth run (unchanged
 *  P5.9 posture). A COVERED cell TRUNCATES the covering run at k —
 *  the explicit duration edit the owner report asked for — and still
 *  inserts the rest AT k: the truncation width k - onset is clamped
 *  to the largest representable duration <= it, and a width no
 *  single duration represents leaves the residue [onset + truncWidth,
 *  k) a BARE hole (owner rule: holes render bare, never auto-rests).
 *  COVERING-RUN TRUNCATION APPLIES TO EVERY ELEMENT KIND (owner
 *  semantics report — rests follow the notes logic): the covering
 *  run may be a NOTE's (all chord members sharing its onset —
 *  586d93f's covered-cell fix) OR a REST's — rests never stack, so a
 *  rest's run member set is itself and the truncated rest is ONE
 *  element, but the truncation math is the same one. k == the
 *  covering element's onset is the ONLY covered-cell refusal
 *  ('occupied-onset' — zero width). PURE: no document, no store. */
function planRestInsertion(
  notes: readonly Note[],
  grid: OnsetGrid,
  slotOffset: number,
): RestInsertOutcome {
  const k = slotOffset;
  let nextOnset: number | undefined;
  for (const note of notes) {
    const onset = note.onset as number;
    if (onset > k && (nextOnset === undefined || onset < nextOnset)) {
      nextOnset = onset;
    }
  }
  const end = nextOnset ?? grid.slotsPerMeasure;
  if (end <= k) {
    return { refusal: 'no-room' };
  }
  const covering = notes.find((note) => noteSpanCoversSlot(note, k, grid));
  let working = notes;
  if (covering !== undefined) {
    const onsetN = covering.onset as number;
    if (onsetN === k) {
      return { refusal: 'occupied-onset' };
    }
    // Truncate the covering RUN at k: every member shares the
    // onset, so every member's duration lands on the same explicit
    // value (the in-place duration contract — the stored duration
    // wins while it fits the span, so the residue stays a hole).
    // The covering run may be a NOTE's chord stack OR a covering
    // REST — rests never stack, so the run is the rest itself and
    // the same map truncates it like any member (owner semantics:
    // covering-run truncation applies to every element kind).
    const truncWidth = largestRepresentableUnder(k - onsetN, grid);
    const run = new Set(runAtOnset(notes, onsetN));
    working = notes.map((note, index) =>
      run.has(index) ? { ...note, duration: truncWidth } : note,
    );
  }
  // The rest run fills [k, end) — the freed span for the covered
  // case, the whole gap for the free case.
  const span = end - k;
  const restRun = restsForWidth(span, grid);
  let runWidth = 0;
  for (const rest of restRun) {
    runWidth += noteWidthInSlots(rest.duration, grid);
  }
  if (Math.abs(runWidth - span) > REST_RUN_EPSILON) {
    return { refusal: 'unrepresentable-span' };
  }
  // The run's onsets advance from the clicked slot.
  let cursor = k;
  const rests: Note[] = restRun.map((rest) => {
    const placed: Note = { ...rest, onset: cursor };
    cursor += noteWidthInSlots(rest.duration, grid);
    return placed;
  });
  // Onset-ordered insertion (the list stays onset-sorted).
  let insertAt = working.length;
  for (let i = 0; i < working.length; i += 1) {
    if ((working[i].onset as number) > k) {
      insertAt = i;
      break;
    }
  }
  return {
    plan: {
      next: deriveDurations(
        [...working.slice(0, insertAt), ...rests, ...working.slice(insertAt)],
        grid,
      ),
      insertAt,
    },
  };
}

/** Why the measure menu's "Insert rest" row cannot open at the
 *  clicked cell, or null when it can (the FR-12.8.2 condition
 *  wording — the row states the refusal instead of opening a dead
 *  action). THE PLANNER IS THE ONE SOURCE: this reads the same
 *  planRestInsertion the action runs, so the row can never enable
 *  over a refusal the store makes (the review round's
 *  dual-implementation lesson). CELL-SCOPED, not cursor-scoped: the
 *  row targets the right-clicked cell, so there is no cursor
 *  condition to state (the task's "stale/no cursor" is N/A here).
 *  The out-of-grid/stale guards are the action's guards mirrored —
 *  defensive catch-alls the canvas never produces (it only opens the
 *  menu over resolved cells). The capacity backstop (notesSequence
 *  Fits) is UNREACHABLE BY CONSTRUCTION here: truncation plus the
 *  rest run conserves the measure's width, so a gate-opened cell can
 *  never overflow the action (review round 2 scan-proven; documented
 *  so the next reader does not re-derive it). */
export function restInsertBlockFor(
  state: EditorState,
  measureIndex: number,
  slotOffset: number,
): RestInsertRefusal | null {
  const track = findTrackById(state.document, state.selectedTrackId);
  if (measureIndex < 0 || measureIndex >= track.measures.length) {
    return 'no-room'; // stale measure — no planable span
  }
  const grid = measureGrid(state.document, track, measureIndex);
  if (
    !Number.isInteger(slotOffset) ||
    slotOffset < 0 ||
    slotOffset >= grid.slotsPerMeasure
  ) {
    return 'no-room'; // out of grid — no planable span
  }
  const notes = normalizeOnsets(
    firstVoiceNotes(track.measures[measureIndex]),
    grid,
  );
  const outcome = planRestInsertion(notes, grid, slotOffset);
  return 'refusal' in outcome ? outcome.refusal : null;
}

/** Zoom ladder (FR-3.4.3); index 2 = 1×. Mirrors the P1.5 demo's steps. */
export const ZOOM_STEPS: readonly number[] = [0.5, 0.75, 1, 1.5, 2];

/** FR-12.2.1: tempo stepper steps ±10 BPM; clicking the readout resets. */
export const TEMPO_STEP_BPM = 10;
export const TEMPO_RESET_BPM = 120;
/** Judgment call: loose guard rails for the stepper (03 only requires
 *  bpm > 0); musical sanity bounds, not a spec value. */
export const TEMPO_MIN_BPM = 1;
export const TEMPO_MAX_BPM = 999;

/** Default fret for click-placed notes (judgment call — see module
 *  doc; auxiliary digit typing refines it). */
export const DEFAULT_PLACE_FRET = 0;

export type SidebarSectionId =
  'tracks' | 'selected-track' | 'song' | 'chord-library';

/** One selected note: position within the selected track. The LEGACY
 *  single-selection view of the P5.1 multi-selection — the store
 *  derives it from the HEAD of selectionKeys (the primary-selection
 *  rule; module doc), and every pre-P5.1 consumer keeps reading it. */
export interface NoteSelection {
  readonly measureIndex: number;
  readonly noteIndex: number;
}

export interface ClipboardContent {
  /** Deep copies of the copied notes (string indexes are absolute —
   *  see the paste judgment call in the module doc). */
  readonly notes: readonly Note[];
  readonly sourceTrackId: string;
}

export interface EditorState {
  readonly songId: string;
  readonly songTitle: string;
  /** Library-tags lane (05 FR-1.2 amendment): the WORKING song's
   *  tags — the song-record field the sidebar chip field edits.
   *  Normalized on every write (trim/dedupe — ../library/tags.ts);
   *  the autosave commit carries it to cache + outbox like songTitle.
   *  Not document state: undo rides a dedicated command (the
   *  {@link createSetSongTagsCommand} target), not the document
   *  model. The library settings dialog reaches the same field for
   *  the working song through libraryStore.setSongTags (one action,
   *  two surfaces — they cannot disagree). */
  readonly songTags: readonly string[];
  /** Artist lane (05 FR-1.2 amendment): the WORKING song's artist —
   *  the song-record field the settings dialog edits (the library row
   *  ALREADY displays it — FR-1.2.1; the editor chrome deliberately
   *  does not — scope discipline, 06 ledger). Normalized on every
   *  write (trim; empty = unattributed — null, normalizeSongArtist);
   *  the autosave commit carries it to cache + outbox like songTitle.
   *  Not document state: undo rides a dedicated command (the
   *  {@link createSetSongArtistCommand} target), not the document
   *  model. ALBUM is the latent sibling (types.ts): nothing displays
   *  or edits it today, so no edit surface ships — recorded as a
   *  follow-up in 06, NOT silently ignored. */
  readonly songArtist: string | null;
  /** Comments/copyright lane (owner request: "and I think there
   *  should be comments and perhaps copyright as well."): the
   *  WORKING song's TEF header text — the song-record fields the
   *  settings dialog edits (the fields graduated from the
   *  device-local import sidecar to the record: synced, backed up,
   *  visible — 04 §header mapping). Normalized on every write
   *  (trim; empty = absent — null, normalizeSongComments /
   *  normalizeSongCopyright); the autosave commit carries them to
   *  cache + outbox like songArtist. Not document state: undo rides
   *  dedicated commands (the {@link SongCommentsEditTarget} /
   *  {@link SongCopyrightEditTarget} siblings), not the document
   *  model. */
  readonly songComments: string | null;
  /** Comments/copyright lane: the same family as {@link
   *  EditorState.songComments} — the TEF header copyright field. */
  readonly songCopyright: string | null;
  readonly document: TabDocument;
  readonly selectedTrackId: string;
  /** The legacy single-selection field — the HEAD of selectionKeys
   *  (the primary-selection rule; module doc). Null = nothing
   *  selected. DERIVED state: set it through the selection actions,
   *  never alone (a raw setState here desyncs the key set). */
  readonly selection: NoteSelection | null;
  /** P5.1: the full multi-selection, canonical order (every key
   *  scoped to the visible track; selectTrack clears). Empty iff
   *  `selection` is null. */
  readonly selectionKeys: readonly NoteKey[];
  /** P5.1: what shift+click extends from (the anchor rule lives in
   *  ../edit/selection.ts). Null = no anchor — a shift+click then
   *  degrades to a plain single select. */
  readonly selectionAnchor: NoteKey | null;
  /** P5.6: the edit cursor — a PURE cell-grid position (the ruler's
   *  visible cell grid: measure + slot + string), NOT a NoteKey: the
   *  cursor must be able to sit on an EMPTY cell, which a key cannot
   *  address (and Up/Down switch strings independently of the
   *  selection). Navigation state like the selection: not persisted,
   *  sanitized against structural edits, cleared on song/track
   *  swaps. Null = no cursor yet (the first arrow press initializes
   *  it from the selection head / the track's first note). */
  readonly editCursor: CellPosition | null;
  /** OWNER ITEM 2 (specs/05 FR-12.8.3): the active-state chrome's
   *  HIDE state — the selection highlight box AND the edit-cursor
   *  marker are "the active state's visible obviousness" (owner
   *  quote); Escape's fallback role hides them while the underlying
   *  selection/cursor STATE stands untouched. TRANSIENT session
   *  state (the editCursor family): not persisted, reset on song /
   *  track swaps. Every action that moves or acts (arrow, number,
   *  click, drag, insert) re-shows the chrome. */
  readonly activeChromeHidden: boolean;
  /** OWNER ITEM 2: a pointer gesture is LIVE — Escape's hide role
   *  stands down while it runs (the gesture owns the screen; its
   *  rect/ghost is the live feedback). The canvas sets it on BOTH
   *  gesture activations (marquee AND move — the review round
   *  extended the stand-down to the move drag: Escape mid-move hid
   *  the chrome the drop's suppressed click could not re-show) and
   *  clears it on the gesture's end. The name keeps its marquee-era
   *  spelling (a rename would ripple through the keyboard layer +
   *  tests for a flag whose meaning is "a gesture owns the screen" —
   *  recorded). Transient session state (the editCursor family). */
  readonly selectionRangeGestureActive: boolean;
  readonly clipboard: ClipboardContent | null;
  readonly zoomIndex: number;
  readonly sidebarVisible: boolean;
  /** P3.6 (FR-7.2 touch entry, 05 Q1): the on-screen fret pad's
   *  visibility — phone-width prototype surface (session UI state,
   *  like the sidebar; the editor shell auto-opens it on entering the
   *  narrow breakpoint). */
  readonly fretPadVisible: boolean;
  readonly openSections: Readonly<Record<SidebarSectionId, boolean>>;
  readonly defaultDuration: NoteDuration;
  /** P3.3 (FR-12.3.1 click-to-insert): the library symbol armed for
   *  the next canvas click; null = not armed. */
  readonly armedChordSymbol: string | null;
  /** P3.4 (FR-5.1): soloed track ids — SESSION UI state (see the
   *  module doc); audio semantics arrive with P4. */
  readonly soloTrackIds: ReadonlySet<string>;
  /** P3.4 (FR-5.1): muted track ids — visual only in P3 (see the
   *  module doc). */
  readonly mutedTrackIds: ReadonlySet<string>;
  readonly canUndo: boolean;
  readonly canRedo: boolean;

  selectTrack(trackId: string): void;
  /** Plain click: the selection BECOMES one note (the multi-set and
   *  the anchor reset with it — unchanged P1 single-select
   *  semantics). Null clears everything. */
  selectNote(selection: NoteSelection | null): void;
  /** P5.1 ctrl/cmd+click: toggle a note in/out of the multi-selection
   *  (the anchor rule lives in ../edit/selection.ts). */
  toggleNoteSelection(selection: NoteSelection): void;
  /** P5.1 shift+click: extend the range from the anchor to the note
   *  (onset-ordered, across strings and measures). Degrades to
   *  selectNote semantics without a usable anchor. */
  extendSelectionTo(selection: NoteSelection): void;
  /** P5.1 marquee: the selection BECOMES the notes whose glyph hit
   *  boxes the rect encloses (the canvas supplies the boxes from the
   *  layout; an empty enclosure CLEARS — the marquee replaces). */
  selectNotesInRect(rect: Rect, boxes: readonly MarqueeBox[]): void;
  /** P5.6: the canvas syncs the cursor to pointer interactions
   *  (clicks, drag arms, drops); the keyboard walks it. Null clears
   *  (the structural-edit paths and the song/track swaps). */
  setEditCursor(cursor: CellPosition | null): void;
  /** OWNER ITEMS 1+3 (specs/05 FR-3.2.1/FR-3.2.4): land the cursor
   *  on `cell` with the ARROW-LANDING semantics (the same landing an
   *  arrow step onto that cell produces): the cursor moves, and the
   *  single-note selection syncs to the cell's note if present else
   *  CLEARS (the follow-the-cursor rule). The canvas's plain cell
   *  click calls this — clicking is TARGETING, not creating (no note
   *  is inserted; the menu's insert rows own insertion). */
  cursorToCell(cell: CellPosition): void;
  /** OWNER ITEM 2 (FR-12.8.3): hide the active-state chrome —
   *  Escape's FALLBACK role (dialogs/menus/text editors claim the
   *  keypress before the layer; the armed-chord role claims it
   *  first; a live pointer gesture (marquee or move) owns the
   *  screen). NO-OP when already hidden — re-showing on Escape would
   *  fight the hide (recorded: Escape-while-hidden stays hidden). */
  hideActiveChrome(): void;
  /** OWNER ITEM 2: re-show the active-state chrome. The re-show
   *  triggers (recorded): every arrow landing (landCursorOn — the
   *  five walks), the fret-digit action (setSelectedNoteFret), the
   *  insert family (placeNoteAt / insertNoteAtCursor / insertRestAt),
   *  the canvas's click handler and the drag arm. Clipboard ops,
   *  delete, undo/redo and structural edits do NOT toggle the hide
   *  (boundary recorded in specs/05 FR-12.8.3). */
  revealActiveChrome(): void;
  /** OWNER ITEM 2: the pointer-gesture stand-down flag (see the
   *  field doc — marquee AND move activations set it) — the canvas's
   *  gesture lifecycle owns it (activate sets, the gesture's end
   *  clears). */
  setSelectionRangeGestureActive(active: boolean): void;
  /** P5.6 Left/Right: step the cursor by ONE ruler tick — one slot of
   *  the visible cell grid, crossing bar lines in absolute slot
   *  space. `delta` is in slots (+1 right); `extend` = shift held
   *  (range-walk: the selection extends from the anchor instead of
   *  collapsing). Landing on a note OR A REST selects it (rests are
   *  selectable like notes — the owner request; a rest answers its
   *  onset column, string-independent); landing on empty staff
   *  CLEARS the single-note selection (owner item 3 — the selection
   *  follows the cursor; a multi-selection stands). */
  stepCursorTick(delta: number, extend: boolean): void;
  /** P5.6 Up/Down: switch string at the current tick. `delta` is in
   *  DISPLAY space (+1 = the tab display's UP direction, toward the
   *  TOP line); `extend` = shift held. Lands on the note of that
   *  string at the tick if one exists (selected) — or on a REST at
   *  the tick (string-independent: a rest is not on a string, so the
   *  walk keeps it selected across the string steps — the owner
   *  request) — else a bare cursor.
   *
   *  DISPLAY-ORDER WALK (owner report — this SUPERSEDES the recorded
   *  limitation below): the walk follows the tab's VISUAL line order
   *  (cursorStringWalkOrder — the deriveStringLines list layoutTrack
   *  renders), so Up/Down move ONE visual line at a time on EVERY
   *  preset (course instruments, drone, solo) and clamp at the
   *  visual ends. The owner, naming strings by display line: "On a
   *  banjo track, when navigating, to get to the 5th string I have to
   *  go to the 1st string and press 'up'. Going to the 4th string
   *  and pressing 'down' does nothing. That feels broken and is not
   *  intuitive since the 5th string is below the 4th string."
   *
   *  RECORDED LIMITATION (SUPERSEDED — kept for the trail): the walk
   *  USED to step the INTERNAL string index (clamp(from + delta)),
   *  which on the shipped course/drone presets did not track the
   *  display: the banjo DRONE JUMP (the top line's step up leapt to
   *  the display bottom) and the COURSE BOUNDARIES (the internal
   *  order stops tracking pitch there). Those discontinuities are
   *  GONE — the walk now rides the display order, so the internal
   *  walk's quirks no longer surface. */
  stepCursorString(delta: number, extend: boolean): void;
  /** P5.6 ctrl/cmd+Left/Right: jump to the previous/next NOTE onset
   *  (across measures). `direction` +1 = next, -1 = previous;
   *  `extend` = shift held. No note in that direction: the cursor
   *  stands (the honest no-op). A REST is never a jump target (it is
   *  not a note onset — the arrow walks select rests, the jump skips
   *  them; the distinction is recorded in specs/05 FR-3.2.4). */
  jumpCursorToNote(direction: number, extend: boolean): void;
  /** Home/End (P5.6-routed — the stopgap moveSelection's meaning
   *  survives): the track's first/last note — a REST counts (it is a
   *  notated element in the sequence; landing on one selects it like
   *  any note — the owner request). */
  cursorToTrackEdge(edge: 'first' | 'last', extend: boolean): void;
  /** PageUp/PageDown (P5.6-routed — the stopgap moveSelectionByMeasure's
   *  meaning survives): the first note of the previous/next measure —
   *  a REST leads the walk like any note (landing on one selects it).
   *  An empty target measure leaves the cursor standing. */
  stepCursorMeasure(delta: number): void;
  /** P5.4/P5.5 drag-move: drop the selection at `dropCell` — the
   *  moved notes' onsets come from the drop cell (rigid-body
   *  translation in absolute slot space, the dragged note the
   *  anchor; chord stacks ride their runs). ONE undoable operation;
   *  invalid target (out of document, occupied onset, no-op drop)
   *  = the plan refuses, the document never changes, and the canvas
   *  snaps back silently. The post-move selection is the moved set
   *  at its new positions (the anchor = the dragged note's new key)
   *  and the cursor follows the dragged note. */
  moveNotesTo(draggedKey: NoteKey, dropCell: CellPosition): void;
  zoomIn(): void;
  zoomOut(): void;
  resetZoom(): void;
  setTempoBpm(bpm: number): void;
  toggleSidebar(): void;
  /** P3.6 (FR-7.2): show/hide the touch fret pad (phone-width
   *  prototype surface). */
  toggleFretPad(): void;
  toggleSection(sectionId: SidebarSectionId): void;
  setDefaultDuration(duration: NoteDuration): void;

  /** P3.4 (FR-5.1 add track; FR-12.3.3): append a track on the
   *  registry instrument/preset; the new track becomes selected and
   *  spans the song's measure count. The registry lookup is loud
   *  (the UI only offers registry entries). */
  addTrack(instrumentId: string, presetId: string): void;
  /** P3.4 (FR-5.1 remove track): refuses the song's last track
   *  (the view confirms first — the library confirm precedent). */
  removeTrack(trackId: string): void;
  /** P3.4 (FR-5.1 rename track): validation is the caller's job
   *  (the library settings-dialog precedent); a same-name call is a
   *  no-op that burns no undo entry. */
  renameTrack(trackId: string, name: string): void;
  /** P3.4 (FR-5.2 copy track): duplicate + select the copy. */
  copyTrack(trackId: string): void;
  /** P3.4 (FR-5.1): toggle a track's solo flag (session UI state). */
  toggleSolo(trackId: string): void;
  /** P3.4 (FR-5.1): toggle a track's mute flag (session UI state). */
  toggleMute(trackId: string): void;
  /** P3.4 (FR-8.4.2): change the track's instrument/preset. The
   *  migration choice ('keep' = frets as written, orphans dropped;
   *  'discard' = empty the measures) is the PROMPT's answer — the
   *  UI decides whether a prompt is needed via
   *  {@link instrumentChangeImpact}. Selection clears (the notes the
   *  selection pointed at may be gone). */
  /** Custom tuning editor (FR-8.1.3): apply an arbitrary per-string
   *  tuning to a track (same migration policy as preset changes). */
  setTrackTuning(
    trackId: string,
    tuning: Tuning,
    migration: 'keep' | 'discard',
  ): void;
  changeTrackInstrument(
    trackId: string,
    instrumentId: string,
    presetId: string,
    migration: 'keep' | 'discard',
  ): void;
  /** P3.6 (FR-8.1.4 UX finalization): set or clear the track's capo
   *  (the P0.2f convention — as-written frets + annotation field).
   *  null clears; the UI bounds its stepper (judgment call recorded
   *  on the command). */
  setTrackCapo(trackId: string, capo: number | null): void;
  /** P3.4 (FR-3.1.2): upsert the time-signature change event at
   *  `measureIndex` (sorted; measure 0 = the opening signature). */
  setTimeSignatureAt(
    measureIndex: number,
    numerator: number,
    denominator: number,
  ): boolean;
  /** P3.4 (FR-3.1.2): remove the time-signature change at
   *  `measureIndex`; the opening (measure 0) is immutable. */
  removeTimeSignatureChangeAt(measureIndex: number): void;
  /** P3.4 (FR-3.1.2): upsert the key-signature event at
   *  `measureIndex`. */
  setKeySignatureAt(measureIndex: number, key: string): void;
  /** P3.4 (FR-3.1.2): remove the key-signature event at
   *  `measureIndex` (no-op when none exists). */
  removeKeySignatureAt(measureIndex: number): void;

  /** P5.11 (06 §P5.11): insert/toggle the repeat START marker at
   *  `measureIndex` (the measure becomes the first repeated measure).
   *  A marker of the same kind already there is REPLACED (idempotent);
   *  an END marker at the same measure survives (the one-measure
   *  repeat region). One undoable operation. */
  insertRepeatStartAt(measureIndex: number): void;
  /** P5.11 (06 §P5.11): insert/toggle the repeat END marker at
   *  `measureIndex` (the measure becomes the last repeated measure;
   *  count defaults to {@link DEFAULT_REPEAT_COUNT}). Same-kind
   *  replace semantics as the start row. */
  insertRepeatEndAt(measureIndex: number): void;
  /** P5.11 (06 §P5.11): remove whatever repeat marker the measure
   *  carries (start or end; no-op when none — the menu
   *  condition-disables over it). */
  removeRepeatAt(measureIndex: number): void;
  /** P5.11 (06 §P5.11): set the pass count of the END marker at
   *  `measureIndex` (the count rides the closing bar line). No-op
   *  when the measure carries no end marker or the count is already
   *  set (the menu condition-disables; no undo entry is minted). */
  setRepeatCountAt(measureIndex: number, count: number): void;

  /** P5.12 (06 §P5.12): the inline text editor's session — the index
   *  into `document.texts` being edited (null = no session). TRANSIENT
   *  session state (the editCursor family): not undoable state, reset
   *  on song swap and track swap (the rendered lines are per-track
   *  geometry), and ENDED by any texts-list mutation other than
   *  insert (indices are unstable across mutations). */
  readonly editingTextIndex: number | null;
  /** P5.12: open the inline editor on the section at `index`
   *  (stale index = honest no-op). The canvas click on a rendered
   *  text line and the measure menu's "Edit text line" row both
   *  funnel here. */
  beginTextEditAt(index: number): void;
  /** P5.12: cancel the inline editor's session (Esc — the raw text
   *  stands; no store mutation). */
  cancelTextEdit(): void;
  /** P5.12: commit the inline editor's session (Enter / blur — the
   *  pinned contract): an EMPTY (whitespace-only) commit DELETES the
   *  line; identical text is a no-op (no undo entry); anything else
   *  replaces the section's raw text. Ends the session either way. */
  commitTextEdit(index: number, text: string): void;
  /** P5.12 (06 §P5.12): append a text section anchored at
   *  `measureIndex` (empty raw text) and OPEN the inline editor on it
   *  (the insert flow: type + Enter commits; Esc leaves the empty
   *  line — legal model state, the menu's Remove row deletes it).
   *  One undoable operation. Stale target = honest no-op (the repeat
   *  precedent). */
  insertTextLineAt(measureIndex: number): void;
  /** P5.12: replace the raw text of the section at `index` (identical
   *  text = no-op, no undo entry; stale index = honest no-op). The
   *  commit path funnels through {@link commitTextEdit}. */
  updateTextSectionTextAt(index: number, text: string): void;
  /** P5.12: remove the section at `index` (stale index = honest
   *  no-op). ENDS any editing session (the index set shifts — the
   *  pin). One undoable operation. */
  removeTextSectionAt(index: number): void;

  /** Replaces the working song with a cached/library record (P1.8
   *  boot hydration). Undo state does NOT survive sessions (UR-3):
   *  the incoming song starts with a fresh history stack. Tags ride
   *  the record (library-tags lane): absent = untagged. The artist
   *  rides the same hydration path (artist lane): absent =
   *  unattributed. The comments/copyright fields ride it too
   *  (comments/copyright lane): absent = no record value (the
   *  legacy sidecar keeps its own export fallback — 04 precedence
   *  ruling). */
  hydrateSong(song: {
    readonly id: string;
    readonly title: string;
    readonly document: TabDocument;
    readonly tags?: readonly string[];
    readonly artist?: string | null;
    readonly comments?: string | null;
    readonly copyright?: string | null;
  }): void;

  /** P1.11 "create song" (FR-3.1.1 minimal scope — see newSong.ts):
   *  swaps in a fresh empty song with a clean undo stack. The boot
   *  path persists the new songId as the working-song pointer. */
  createNewSong(): void;

  /** P2.9 library rename (FR-1.2.2) of the WORKING song: the title
   *  is the single source of truth here, so the SR-3 autosave
   *  subscription picks the change up and the commit carries it to
   *  cache + outbox like any other edit. Validation (non-empty,
   *  length bound) is the caller's job — the library settings dialog
   *  mirrors the server contract before calling. Non-working songs
   *  never come through here (the library writes their cache record
   *  directly). */
  renameCurrentSong(title: string): void;

  /** Library-tags lane (05 FR-1.2 amendment): set the WORKING song's
   *  tag list — THE one store action both editing surfaces dispatch
   *  (the sidebar chip field calls it directly; the library settings
   *  dialog routes through libraryStore.setSongTags, which lands
   *  here for the working song). Add/remove are the caller's list
   *  math (the surfaces compose [...tags, draft] / filter); the
   *  action NORMALIZES (trim, drop empties, dedupe —
   *  normalizeSongTags) and is a NO-OP for an identical list (no
   *  undo entry, no autosave schedule). One call = ONE undoable
   *  command (the undo pin). Non-working songs never come through
   *  here — the library writes their cache record directly. */
  setSongTags(tags: readonly string[]): void;

  /** Artist lane (05 FR-1.2 amendment): set the WORKING song's
   *  artist — THE one store action the settings dialog routes the
   *  working song through (libraryStore.setSongArtist is the routing
   *  wrapper; non-working songs never come through here — the library
   *  writes their cache record directly). The action NORMALIZES
   *  (trim; empty = unattributed — null, normalizeSongArtist) and is
   *  a NO-OP for an identical value (no undo entry, no autosave
   *  schedule — the padded re-save pin). One call = ONE undoable
   *  command (the undo pin). */
  setSongArtist(artist: string | null): void;

  /** Comments/copyright lane (owner request): set the WORKING song's
   *  comments — THE one store action the settings dialog routes the
   *  working song through (libraryStore.setSongComments is the
   *  routing wrapper; non-working songs never come through here —
   *  the library writes their cache record directly). The action
   *  NORMALIZES (trim; empty = absent — null, normalizeSongComments)
   *  and is a NO-OP for an identical value (no undo entry, no
   *  autosave schedule — the padded re-save pin). One call = ONE
   *  undoable command (the undo pin). */
  setSongComments(comments: string | null): void;

  /** Comments/copyright lane: set the WORKING song's copyright —
   *  the same shape as {@link EditorState.setSongComments} (the
   *  copyright sibling; normalizeSongCopyright). One call = ONE
   *  undoable command (the undo pin). */
  setSongCopyright(copyright: string | null): void;

  /** OWNER ITEM 1 amendment (specs/05 FR-3.2.1): the placement
   *  planner — NOT the left-click path anymore (clicking is
   *  targeting: {@link EditorState.cursorToCell}). The menu's insert
   *  rows ride it (the measure menu's fret flyout places at the
   *  right-clicked cell); {@link EditorState.insertNoteAtCursor} is
   *  the cursor-cell sibling. The owner's four rules resolve by
   *  string: an existing onset on the cell's string SELECTS it; a
   *  free string at an existing onset STACKS a chord member;
   *  anything else INSERTS an onset at the cell (the covering note's
   *  duration clamps to the new boundary). A REST leading the run at
   *  the cell's onset refuses (the rest-leader exclusion — a rest is
   *  not a chord leader, not selectable from an insert row; see the
   *  action's comment). */
  placeNoteAt(
    measureIndex: number,
    stringIndex: number,
    slotOffset: number,
    fret?: number,
  ): void;
  /** OWNER ITEM 1 (specs/05 FR-3.2.1): insert a note of `fret` AT
   *  the edit cursor's cell. The menu row that rode it ("Insert note
   *  at cursor…") is RETIRED (owner rework: the click moves the
   *  cursor to where it lands, so the cell-scope flyout already
   *  covers the target — specs/05 FR-3.2.1 amendment); the LIVE
   *  surface is the digit fast-entry lane: a digit with NO selection
   *  but a cursor on a cell inserts here (routeDigitEntry — the
   *  keyboard and the fret pad share the routing). The placeNoteAt
   *  gates minus the click's select posture: no cursor / stale
   *  cursor / out-of-grid cell = honest no-op (the digit simply does
   *  nothing on refusal — the router stays silent, the action owns
   *  the gates); the cursor cell occupied on its own string = honest
   *  refusal; a REST leading the run at the cursor's onset = honest
   *  refusal on ANY string (the 'rest-at-onset' condition); a free
   *  string at an existing onset stacks a chord member; the capacity
   *  backstop refuses an overfull sequence. The inserted note becomes
   *  THE selection (cursor-consistent: the note now sits ON the
   *  cursor cell). */
  insertNoteAtCursor(fret: number): void;
  /** Chord entry (owner directive — the mockup stacks two fret
   *  numbers on one stem): add a SIMULTANEOUS string to the chord run
   *  containing `groupNoteIndex`. A run that already carries a note on
   *  `stringIndex` selects that member instead (clicking the same
   *  string twice never stacks). `fret` defaults to
   *  {@link DEFAULT_PLACE_FRET} (the open string); the insert rows
   *  pass the flyout's number so the stacked member carries it. */
  addChordMemberAt(
    measureIndex: number,
    groupNoteIndex: number,
    stringIndex: number,
    fret?: number,
  ): void;
  /** P5.1: applies to EVERY selected note's run (the in-place
   *  contract, gated per note — see {@link canSetSelectedNoteDurationFor}). */
  setSelectedNoteDuration(duration: NoteDuration): void;
  setSelectedNoteFret(fret: number): void;
  /** P3.2 (FR-4.x): apply a technique to the selected note; null
   *  removes it (the Technique context menu's vocabulary). */
  setSelectedNoteTechnique(effect: NoteEffect | null): void;
  /** P5.9 (06 §P5.9): insert an EXPLICIT rest at a cell — a notated
   *  element occupying its span. A FREE cell fills the gap from the
   *  clicked onset to the next onset/measure end (greedy
   *  decomposition, never a hole). A COVERED cell TRUNCATES the
   *  covering run at the clicked onset — the explicit duration edit
   *  under the in-place contract (owner report: a dense tab leaves no
   *  free cell, so the covered cell became a meaningful insert) — and
   *  inserts the rest at the clicked cell; a truncation width no
   *  duration represents leaves the residue a bare hole. COVERING-RUN
   *  TRUNCATION APPLIES TO EVERY ELEMENT KIND (owner semantics
   *  report — rests follow the notes logic): the covering run may be
   *  a NOTE's run (all chord members sharing its onset) OR a REST
   *  (rests never stack — the run is the rest itself); a rest
   *  inserted inside another rest's span truncates that rest exactly
   *  like a covered note. Truncate + rest insert are ONE undoable
   *  command. No-op when a note or rest STARTS at the cell (zero-
   *  width truncation), there is no room after it, the span no run of
   *  rests decomposes, or the cell is out of grid (the menu row
   *  states the same conditions). */
  insertRestAt(measureIndex: number, slotOffset: number): void;
  /** P5.9 (06 §P5.9): tie the selected note forward to its immediate
   *  same-pitch same-string successor (no-op when ineligible — the
   *  menu condition-disables). */
  tieSelectedNote(): void;
  /** P5.9 (06 §P5.9): remove the tie carried by the selected note
   *  (and its partner's matching flag when the pair is intact). */
  untieSelectedNote(): void;
  /** P3.3 (FR-11.1): insert a chord symbol at a position on the
   *  visible track's chord line (the trackId anchor — §18b). */
  insertChordAt(measureIndex: number, position: number, symbol: string): void;
  /** P3.3 (FR-11.1): edit the symbol of the chord at a position
   *  (no-op when none exists — the menu condition-disables). */
  updateChordAt(measureIndex: number, position: number, symbol: string): void;
  /** P3.3 (FR-11.1): remove the chord at a position. */
  removeChordAt(measureIndex: number, position: number): void;
  /** P3.3 (FR-12.3.1): arm/disarm a library symbol for click-to-
   *  insert; null disarms. */
  armChordSymbol(symbol: string | null): void;
  /** P5.1: removes EVERY selected note in ONE undoable command
   *  (however many measures the selection spans); degrades to the
   *  unchanged single-note rule for one note. */
  deleteSelectedNote(): void;
  /** P5.1: copies EVERY selected note (cut must not lose more than
   *  it copies — delete removes the whole selection). */
  copySelection(): void;
  cutSelection(): void;
  pasteAtSelection(): void;
  pasteIntoMeasureEnd(measureIndex: number): void;
  insertMeasureAt(measureIndex: number): void;
  insertMeasureBeforeSelection(): void;
  insertMeasureAfterSelection(): void;
  deleteMeasureAt(measureIndex: number): void;

  undo(): void;
  redo(): void;
}

/** FR-8.4.2 migration measures for a tuning change: 'keep' drops only
 *  notes whose string no longer exists (rests always survive), 'discard'
 *  empties every measure. Shared by the preset path and the custom
 *  tuning editor (FR-8.1.3). */
function measuresAfterTuningMigration(
  track: Track,
  nextStringCount: number,
  migration: 'keep' | 'discard',
): Measure[] {
  return migration === 'discard'
    ? track.measures.map((m) => ({
        ...m,
        voices: [{ notes: [] as Note[] }],
      }))
    : track.measures.map((m) => ({
        ...m,
        voices: [
          {
            notes: firstVoiceNotes(m).filter(
              (note) =>
                isRest(note) ||
                (note.string >= 0 && note.string < nextStringCount),
            ),
          },
        ],
      }));
}

export interface EditorStoreOptions {
  /** Clock injection for UR-2 coalescing tests. */
  readonly now?: () => number;
}

function cloneNote(note: Note): Note {
  // Notes are small and shallow-ish; structuredClone keeps tie/effect/
  // duration subtrees independent of the document.
  return structuredClone(note);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Flatten a track's notes into selection coordinates, document order. */
function flatNotePositions(track: Track): readonly NoteSelection[] {
  const positions: NoteSelection[] = [];
  track.measures.forEach((measure, measureIndex) => {
    firstVoiceNotes(measure).forEach((_note, noteIndex) => {
      positions.push({ measureIndex, noteIndex });
    });
  });
  return positions;
}

/** Validate a selection key against a (possibly restored) document:
 *  a vanished measure drops the key; a noteIndex past the shrunken
 *  sequence clamps to the last note (the sanitizeSelection contract,
 *  per key). Null = unresolvable. */
function sanitizeNoteKey(track: Track, key: NoteKey): NoteKey | null {
  if (key.measureIndex < 0 || key.measureIndex >= track.measures.length) {
    return null;
  }
  const notes = firstVoiceNotes(track.measures[key.measureIndex]);
  const noteIndex = Math.min(key.noteIndex, notes.length - 1);
  if (noteIndex < 0) {
    return null;
  }
  return { ...key, noteIndex };
}

/** Sanitize the whole key set against a (possibly restored)
 *  document (the undo/redo path): per-key sanitize + canonical order
 *  + duplicate collapse (two keys clamping onto one note merge). */
function sanitizeSelectionKeys(
  track: Track,
  keys: readonly NoteKey[],
): readonly NoteKey[] {
  const sanitized: NoteKey[] = [];
  for (const key of keys) {
    const resolved = sanitizeNoteKey(track, key);
    if (resolved !== null) {
      sanitized.push(resolved);
    }
  }
  return sortNoteKeys(sanitized);
}

/** P5.6: the cursor rides the structural-edit contract — a measure
 *  insert shifts it right like every key at/after the insertion
 *  point. */
function shiftCursorOnMeasureInsert(
  cursor: CellPosition | null,
  measureIndex: number,
): CellPosition | null {
  if (cursor === null) {
    return null;
  }
  return cursor.measureIndex >= measureIndex
    ? { ...cursor, measureIndex: cursor.measureIndex + 1 }
    : cursor;
}

/** The cursor after a measure delete: inside the deleted measure it
 *  DROPS (the cell is gone — the cursor never points into nothing),
 *  after it shifts left. */
function cursorAfterMeasureDelete(
  cursor: CellPosition | null,
  measureIndex: number,
): CellPosition | null {
  if (cursor === null) {
    return null;
  }
  if (cursor.measureIndex === measureIndex) {
    return null;
  }
  return cursor.measureIndex > measureIndex
    ? { ...cursor, measureIndex: cursor.measureIndex - 1 }
    : cursor;
}

/** Sanitize the cursor against a (possibly restored) document: a
 *  vanished measure drops it (the selection-key contract), a shrunken
 *  grid clamps the slot, a changed tuning clamps the string. The
 *  cursor is navigation state — it degrades, never throws. */
function sanitizeEditCursor(
  document: TabDocument,
  track: Track,
  cursor: CellPosition,
): CellPosition | null {
  if (cursor.measureIndex < 0 || cursor.measureIndex >= track.measures.length) {
    return null;
  }
  const capacity = measureGrid(
    document,
    track,
    cursor.measureIndex,
  ).slotsPerMeasure;
  const stringCount = track.instrument.tuning.strings.length;
  return {
    measureIndex: cursor.measureIndex,
    slotOffset: clamp(cursor.slotOffset, 0, capacity - 1),
    stringIndex: clamp(cursor.stringIndex, 0, stringCount - 1),
  };
}

/** The cursor's string WALK ORDER: the tab display's line order
 *  (top→bottom) expressed as internal string indices. stepCursorString
 *  walks THIS list — the same deriveStringLines order layoutTrack
 *  renders — so Up/Down move one VISUAL line at a time on every
 *  preset. The internal index order is NOT the display order on
 *  course/drone presets (banjo: courses + a bottom drone), which is
 *  exactly the discontinuity the owner reported ("to get to the 5th
 *  string I have to go to the 1st string and press 'up'").
 *
 *  Defensive: a course COUNT the strings don't fit (a custom shape the
 *  consecutive pairing can't group) degrades to solo lines (undefined
 *  grouping → the display's reversed-internal order) instead of
 *  throwing — a keyboard walk must never throw. Recorded judgment:
 *  the grouping derivation mirrors layoutTrack's options-free
 *  fallback, wrapped in try/catch (layoutTrack itself does not need
 *  the guard — a bad grouping there is a layout failure, not a
 *  keypress). */
export function cursorStringWalkOrder(track: Track): readonly number[] {
  const { tuning } = track.instrument;
  const droneString = track.instrument.droneString;
  let grouping: readonly (readonly number[])[] | undefined;
  try {
    grouping =
      track.instrument.courses !== undefined
        ? deriveConsecutiveCourseGrouping(
            tuning.strings.length,
            track.instrument.courses,
            droneString,
          )
        : undefined;
  } catch {
    // A custom shape the consecutive pairing doesn't fit: fall back
    // to solo lines rather than throw from a keyboard walk.
    grouping = undefined;
  }
  return deriveStringLines(tuning, grouping, droneString).map(
    (line) => line.stringIndex,
  );
}

/** Compose independent commands into ONE undoable entry (the P5.1
 *  multi-measure delete/duration): do() applies in order, undo()
 *  unwinds in reverse. Every component factory captured its previous
 *  state against the PRE-edit document at creation, so the composite
 *  undoes to exactly the pre-edit state — one undo step, however many
 *  measures the selection touched. */
function composeCommands(commands: readonly Command[]): Command {
  return {
    do() {
      for (const command of commands) {
        command.do();
      }
    },
    undo() {
      for (let index = commands.length - 1; index >= 0; index -= 1) {
        commands[index].undo();
      }
    },
  };
}

/** Maximal contiguous runs of a sorted index list (the multi-delete
 *  re-time rule: each run frees its cells as ONE gap). */
function contiguousRuns(sortedIndexes: readonly number[]): number[][] {
  const runs: number[][] = [];
  let current: number[] = [];
  for (const index of sortedIndexes) {
    if (current.length > 0 && index === current[current.length - 1] + 1) {
      current.push(index);
    } else {
      if (current.length > 0) {
        runs.push(current);
      }
      current = [index];
    }
  }
  if (current.length > 0) {
    runs.push(current);
  }
  return runs;
}

/** Pasteable clipboard notes for a target track: drop notes whose
 *  string index does not exist on the target (cross-instrument
 *  judgment call — see module doc). Pure + exported so the context
 *  menu builders reuse the exact same rule (DRY). */
export function pasteableNotesFor(
  state: EditorState,
  track: Track,
): readonly Note[] {
  const clipboard = state.clipboard;
  if (!clipboard) {
    return [];
  }
  const stringCount = track.instrument.tuning.strings.length;
  return clipboard.notes
    .filter((note) => note.string >= 0 && note.string < stringCount)
    .map(cloneNote);
}

/** A paste plan: the measure's new note sequence (onsets resolved
 *  and INTEGER, spans proven to fit) plus how many notes were
 *  pasted (the selection shift the action applies). `null` from a
 *  plan function = honest refusal: no clipboard, no selection, a
 *  stale measureIndex OR a stale noteIndex, a non-integer onset the
 *  planner mints or shifts, or a span that would make
 *  deriveDurations clamp a stored duration. */
export interface PastePlan {
  readonly notes: readonly Note[];
  readonly pastedCount: number;
}

/** Mirror of deriveDurations' CLAMP tolerance (P5.2 review): the
 *  constant inside largestRepresentableUnder (core/layout/grid.ts —
 *  a bare literal there, not exported) accepts candidate widths up to
 *  `widthSlots + 1e-6`, so derive keeps a stored duration losslessly
 *  whenever the width misses its span by less than that. A span can
 *  land an ulp under the width in floating point ((16/6 + 4) - 16/6
 *  is 3.9999999999999996, not 4) — refusing there would refuse exact
 *  fits that survive re-derivation. If derive's tolerance ever
 *  changes, this mirror must follow. */
const DERIVE_WIDTH_EPSILON_SLOTS = 1e-6;

/** Whether every note's stored duration fits its onset span — the
 *  deriveDurations clamp condition, inverted, extended by derive's
 *  clamp epsilon (DERIVE_WIDTH_EPSILON_SLOTS): a paste is refused
 *  exactly when derive would CHANGE a stored duration, never when
 *  derive would keep it losslessly (P5.2: the shifted tail note used
 *  to shrink to fit; a false refusal on floating-point dust is the
 *  mirror-image bug). Spans are measured the way deriveDurations
 *  measures them (next DISTINCT onset, else the measure end). */
function storedSpansFit(notes: readonly Note[], grid: OnsetGrid): boolean {
  const capacity = grid.slotsPerMeasure;
  return notes.every((note, index) => {
    const start = note.onset as number;
    const next = notes
      .slice(index + 1)
      .find((other) => (other.onset as number) > start);
    const span =
      (next !== undefined ? (next.onset as number) : capacity) - start;
    return (
      noteWidthInSlots(note.duration, grid) <= span + DERIVE_WIDTH_EPSILON_SLOTS
    );
  });
}

/** Whether every onset in `notes` is an integer (P5.2 review guard):
 *  notesSequenceFits and layoutTrack REJECT non-integer onsets, and
 *  legacy triplet normalization mints fractional ones (a triplet
 *  quarter is 16/6 slots, so normalizeOnsets' cursor drifts
 *  fractional). A plan carrying fractional onsets would enable a
 *  menu row whose action throws RangeError on apply; the planner
 *  refuses instead and the row disables honestly. Integer-minting
 *  normalizeOnsets is the recorded follow-up (specs/06 §Phase 5). */
function hasIntegerOnsets(notes: readonly Note[]): boolean {
  return notes.every((note) => Number.isInteger(note.onset as number));
}

/** Plan the NOTE-menu paste (insert BEFORE the selected note): the
 *  pasted notes take onsets starting AT the selection's onset and
 *  everything from the selection rightward shifts right by the
 *  pasted width. Returns null on honest refusal — no selection,
 *  empty/unpasteable clipboard, a stale measureIndex OR a stale
 *  noteIndex (both halves refuse — a stale selection never silently
 *  re-targets), a non-integer onset among the MINTED or SHIFTED
 *  notes (integer-onset guard), or a span that would make
 *  deriveDurations clamp a stored duration.
 *
 *  P5.2 (owner report: "paste in the right-click menu doesn't
 *  work?"): the menu's enablement gate and the store action share
 *  THIS plan — one planner, one answer. The old split (a legacy
 *  sum-based gate versus an onset-based action) let the same paste be
 *  disabled before an edit normalized the measure's onsets and
 *  enabled after it, and the onset branch missed the tail-span
 *  overflow (the paste landed but silently truncated the last note).
 *  Onsets are normalized HERE (legacy documents included), so the
 *  answer no longer depends on the document's edit history.
 *
 *  KNOWN LIMITATION (P5.2 review): normalizeOnsets mints FRACTIONAL
 *  onsets on legacy triplet measures (the cursor accumulates 16/6-
 *  slot triplet widths) and the apply path (notesSequenceFits /
 *  layoutTrack) rejects non-integer onsets — so the integer guard
 *  disables the paste rows on those measures instead of enabling a
 *  row that would throw. One corner is NOT covered by the guard: an
 *  EARLIER fractional onset left unshifted (legacy triplet) plus an
 *  integer paste point still enables a row the apply path rejects —
 *  loud, typed, never silent; integer-minting normalizeOnsets is the
 *  recorded follow-up (specs/06 §Phase 5). */
export function pastePlanForSelection(state: EditorState): PastePlan | null {
  const selection = state.selection;
  if (!selection || selection.measureIndex < 0) {
    return null;
  }
  const track = selectedTrackOf(state);
  if (selection.measureIndex >= track.measures.length) {
    return null; // stale selection after a structural edit
  }
  const notes = pasteableNotesFor(state, track);
  if (notes.length === 0) {
    return null;
  }
  const grid = measureGrid(state.document, track, selection.measureIndex);
  const existing = normalizeOnsets(
    firstVoiceNotes(track.measures[selection.measureIndex]),
    grid,
  );
  const target = existing[selection.noteIndex];
  if (target === undefined) {
    // Stale noteIndex (a structural edit shrank the measure): refuse
    // like the stale-measureIndex half above — never re-target to 0.
    return null;
  }
  const pasteOnset = target.onset as number;
  let pastedWidth = 0;
  const pasted: Note[] = notes.map((note) => {
    const onset = pasteOnset + pastedWidth;
    pastedWidth += noteWidthInSlots(note.duration, grid);
    return { ...note, onset };
  });
  const isTail = (note: Note): boolean => (note.onset as number) >= pasteOnset;
  const shifted = existing.map((note) =>
    isTail(note)
      ? { ...note, onset: (note.onset as number) + pastedWidth }
      : note,
  );
  // Integer-onset guard (P5.2 review): refuse fractional MINTED
  // onsets (a triplet clipboard accumulates 16/6-slot widths) and
  // fractional SHIFTED tail onsets (legacy triplet normalization
  // mints them). The apply path rejects non-integer onsets, so
  // without this guard an enabled row would throw RangeError instead
  // of disabling honestly.
  if (
    !hasIntegerOnsets(pasted) ||
    !existing
      .filter(isTail)
      .every((note) => Number.isInteger((note.onset as number) + pastedWidth))
  ) {
    return null;
  }
  const candidate = [
    ...shifted.slice(0, selection.noteIndex),
    ...pasted,
    ...shifted.slice(selection.noteIndex),
  ].sort((a, b) => (a.onset as number) - (b.onset as number));
  if (!storedSpansFit(candidate, grid)) {
    return null; // overflow — honest no-op (the menu disables the row)
  }
  return { notes: candidate, pastedCount: pasted.length };
}

/** Plan the MEASURE-menu paste (append AFTER the last notated note):
 *  nothing shifts; the pasted run lands after the last note's stored
 *  width, and the shared span check proves the run fits. Null =
 *  honest refusal (empty/unpasteable clipboard, unknown measure, a
 *  non-integer MINTED onset — the integer guard, or a span that
 *  would clamp). Same P5.2 shared-planner contract and integer-onset
 *  known limitation (legacy triplet normalization) as
 *  pastePlanForSelection; nothing shifts here, so the guard polices
 *  the minted onsets only. */
export function pastePlanForMeasureEnd(
  state: EditorState,
  measureIndex: number,
): PastePlan | null {
  const track = selectedTrackOf(state);
  if (measureIndex < 0 || measureIndex >= track.measures.length) {
    return null;
  }
  const notes = pasteableNotesFor(state, track);
  if (notes.length === 0) {
    return null;
  }
  const grid = measureGrid(state.document, track, measureIndex);
  const existing = normalizeOnsets(
    firstVoiceNotes(track.measures[measureIndex]),
    grid,
  );
  const lastOnset = existing.reduce(
    (max, note) => Math.max(max, note.onset as number),
    0,
  );
  const lastNote = existing.find(
    (note) => (note.onset as number) === lastOnset,
  );
  const pasteOnset =
    lastNote !== undefined
      ? lastOnset + noteWidthInSlots(lastNote.duration, grid)
      : lastOnset;
  let width = 0;
  const pasted: Note[] = notes.map((note) => {
    const onset = pasteOnset + width;
    width += noteWidthInSlots(note.duration, grid);
    return { ...note, onset };
  });
  // Integer-onset guard (P5.2 review): nothing shifts in this plan,
  // so the guard polices the MINTED onsets — a fractional
  // pasteOnset (legacy triplet tail) or a triplet clipboard
  // accumulating fractional widths would make the apply path throw.
  if (!hasIntegerOnsets(pasted)) {
    return null;
  }
  const candidate = [...existing, ...pasted];
  if (!storedSpansFit(candidate, grid)) {
    return null; // overflow — honest no-op
  }
  return { notes: candidate, pastedCount: pasted.length };
}

/** Whether pasting at the current selection fits the measure. P5.2:
 *  a thin wrapper over the shared planner — the menu's enablement and
 *  the action's refusal can never disagree again. */
export function canPasteIntoSelectionFor(state: EditorState): boolean {
  return pastePlanForSelection(state) !== null;
}

/** Whether the selected note can tie forward to its successor
 *  (P5.9): the menu's enablement and the command's eligibility gate
 *  share {@link isTieForwardEligible} — they can never disagree. */
export function canTieSelectedNoteForwardFor(state: EditorState): boolean {
  const selection = state.selection;
  if (!selection || selection.measureIndex < 0) {
    return false;
  }
  const track = selectedTrackOf(state);
  if (selection.measureIndex >= track.measures.length) {
    return false; // stale selection after a structural edit
  }
  const notes = firstVoiceNotes(track.measures[selection.measureIndex]);
  return isTieForwardEligible(notes, selection.noteIndex);
}

/** Whether appending the clipboard to `measureIndex` fits. P5.2: the
 *  same shared-planner contract as canPasteIntoSelectionFor. */
export function canPasteIntoMeasureFor(
  state: EditorState,
  measureIndex: number,
): boolean {
  return pastePlanForMeasureEnd(state, measureIndex) !== null;
}

// --- P5.4/P5.5 drag-move planner (the move-op region) --------------

/** One ghost position for the drag preview (P5.4): where one moved
 *  note lands. The key is the note's PRE-move key (the canvas
 *  resolves the note's label metrics from the still-live pre-move
 *  layout — the document only changes on drop); the cell is the
 *  target (measure + onset + the note's own string — a move changes
 *  TIMING, never string). */
export interface MoveGhost {
  readonly key: NoteKey;
  readonly measureIndex: number;
  readonly slotOffset: number;
  readonly stringIndex: number;
}

/** The plan a drag-move produces: the per-measure note sequences the
 *  move writes (ONE composed undoable operation — composeCommands),
 *  the moved notes' NEW keys (canonical order — the post-move
 *  selection), the ghost previews, and the dragged note's new key +
 *  cell (the anchor + the cursor target).
 *
 *  NULL = honest refusal — the drop snaps back silently: a stale or
 *  out-of-document target, a drop cell outside the measure's grid,
 *  a moved note that would leave the document, an OCCUPIED target
 *  onset (the drop cell must be free of onsets: a drag is a timing
 *  move, never a chord-editing gesture — chord entry stays the click
 *  flow), or a no-op drop (the drag never leaves its own cell).
 *
 *  THE HOLE-VS-STRETCH DECISION (P5.4, recorded for the commit):
 *  the vacated span becomes a HOLE and NOTHING stretches. The
 *  delete-stretch rule (the last surviving note before a deleted run
 *  sustains across the freed cells — deleteSelectedNote) is the
 *  OWNER RULE FOR DELETE; applying it to a move would re-time the
 *  neighbours, which the onset model forbids ("timing never moves
 *  OTHER notes"). The hole renders as bare staff (holes render bare,
 *  never auto-rests — the placement rule's posture), and the moved
 *  notes' stored durations ride along clamped to their available
 *  span (deriveDurations — the in-place duration contract). */
export interface MoveNotesPlan {
  readonly measures: readonly {
    readonly measureIndex: number;
    readonly notes: readonly Note[];
  }[];
  readonly movedKeys: readonly NoteKey[];
  readonly ghosts: readonly MoveGhost[];
  readonly anchorKey: NoteKey;
  readonly anchorCell: CellPosition;
}

/** The absolute slot space: measure-grid start offsets + the ceiling.
 *  Measure k begins at the sum of the capacities before it (the
 *  ruler's logical tick line). Time-signature changes make capacities
 *  vary; absolute space is the honest common denominator for
 *  rigid-body moves and cursor walks across bar lines. Callers that
 *  already hold the track's grids (resolveTrackSlotGrids) pass them
 *  in — the walk must not re-resolve the song's time signatures per
 *  measure (the P5.4 review round's O(M²) per-pointermove finding). */
interface AbsoluteSlotSpace {
  readonly starts: readonly number[];
  readonly total: number;
}

function absoluteSlotSpace(
  document: TabDocument,
  track: Track,
  grids?: readonly SlotGrid[],
): AbsoluteSlotSpace {
  const starts: number[] = [];
  let total = 0;
  for (let index = 0; index < track.measures.length; index += 1) {
    starts.push(total);
    total += (grids?.[index] ?? measureGrid(document, track, index))
      .slotsPerMeasure;
  }
  return { starts, total };
}

/** Resolve a track's per-measure slot grids ONCE (P5.4 review round:
 *  measureGrid re-resolves the song's time-signature events on EVERY
 *  call — sorting them — so a walk that calls it per measure costs
 *  O(M²) per pointermove; the drag-move plan walks the whole track on
 *  every move. Same grids as the per-measure measureGrid calls, one
 *  resolve — the per-call cost drops to O(M). */
function resolveTrackSlotGrids(
  document: TabDocument,
  track: Track,
): SlotGrid[] {
  const signatures = resolveMeasureTimeSignatures(
    document.timeSignatures,
    track.measures.length,
  );
  return signatures.map((signature) => computeSlotGrid(signature));
}

/** Decompose an absolute slot back to (measure, onset); null when
 *  the absolute position leaves the document. */
function decomposeAbsoluteSlot(
  space: AbsoluteSlotSpace,
  absolute: number,
): { readonly measureIndex: number; readonly onset: number } | null {
  if (absolute < 0 || absolute >= space.total) {
    return null;
  }
  let measureIndex = 0;
  while (
    measureIndex + 1 < space.starts.length &&
    space.starts[measureIndex + 1] <= absolute
  ) {
    measureIndex += 1;
  }
  return { measureIndex, onset: absolute - space.starts[measureIndex] };
}

/** One moved note's resolution (the planner's working type): source
 *  position + the note + its target cell (the absolute-space
 *  decomposition). */
interface MovedNote {
  readonly measureIndex: number;
  readonly noteIndex: number;
  readonly note: Note;
  readonly target: {
    readonly measureIndex: number;
    readonly onset: number;
  };
}

/** P5.4/P5.5: plan the drag-move of the selection (the dragged note
 *  the anchor) to `dropCell`. See {@link MoveNotesPlan} for the
 *  contract — null is the honest refusal the canvas snaps back on.
 *
 *  The move set is the selection COMPLETED with every chord run it
 *  touches: a stack drags as a stack (P5.4) and a moved member can
 *  never strand its stack at the old onset (the run-completion rule
 *  mirrors the duration action's "the run changes as one" precedent).
 *  Members keep their relative onsets because the translation is
 *  rigid: one delta for every mover in absolute slot space. */
export function moveNotesPlan(
  state: EditorState,
  draggedKey: NoteKey,
  dropCell: CellPosition,
): MoveNotesPlan | null {
  const document = state.document;
  const track = selectedTrackOf(state);
  if (
    draggedKey.measureIndex < 0 ||
    draggedKey.measureIndex >= track.measures.length ||
    dropCell.measureIndex < 0 ||
    dropCell.measureIndex >= track.measures.length
  ) {
    return null; // stale anchor / out-of-document drop — snap back
  }
  // Grids resolved ONCE per plan call (review round: measureGrid
  // re-resolves + re-sorts the song's time-signature events per call;
  // the plan used to walk the track twice with it — O(M²) per
  // pointermove).
  const grids = resolveTrackSlotGrids(document, track);
  const normalized = track.measures.map((measure, index) =>
    normalizeOnsets(firstVoiceNotes(measure), grids[index]),
  );
  const draggedNote = normalized[draggedKey.measureIndex][draggedKey.noteIndex];
  if (draggedNote === undefined) {
    return null; // stale dragged key — the drag has nothing to move
  }
  const dropGrid = grids[dropCell.measureIndex];
  if (
    dropCell.slotOffset < 0 ||
    dropCell.slotOffset >= dropGrid.slotsPerMeasure
  ) {
    return null; // the drop cell is outside the measure's grid
  }

  // --- the no-op drop: detected BEFORE anything is built --------
  // (review round: delta === 0 IS the no-op condition — every mover's
  // target is its source + delta and the absolute decomposition is a
  // bijection, so a zero delta leaves every mover home; a nonzero
  // delta can never land a mover back on its own source. The drag
  // never leaves its cell → no ghost, no undo entry burned — and the
  // early-out skips the move-set construction entirely.)
  const space = absoluteSlotSpace(document, track, grids);
  const delta =
    space.starts[dropCell.measureIndex] +
    dropCell.slotOffset -
    (space.starts[draggedKey.measureIndex] + (draggedNote.onset as number));
  if (delta === 0) {
    return null;
  }

  // --- the move set: selection keys, run-completed ----------------
  const moveSet: { measureIndex: number; noteIndex: number }[] = [];
  const seen = new Set<string>();
  const addRun = (measureIndex: number, noteIndex: number): void => {
    const notes = normalized[measureIndex];
    const note = notes[noteIndex];
    if (note === undefined) {
      return; // stale key — honest skip (the delete action's posture)
    }
    for (const index of runAtOnset(notes, note.onset as number)) {
      const identity = `${measureIndex}:${index}`;
      if (!seen.has(identity)) {
        seen.add(identity);
        moveSet.push({ measureIndex, noteIndex: index });
      }
    }
  };
  for (const key of state.selectionKeys) {
    if (key.measureIndex < 0 || key.measureIndex >= track.measures.length) {
      continue; // stale key — honest skip
    }
    addRun(key.measureIndex, key.noteIndex);
  }
  // Defensive: the anchor is ALWAYS in the set (the canvas selects
  // the dragged note when the drag arms; a stale store state must not
  // move nothing because of it).
  addRun(draggedKey.measureIndex, draggedKey.noteIndex);

  // --- rigid-body translation in absolute slot space -------------
  // (space + delta resolved above — before the move set, so the
  // no-op drop early-outs before any construction.)
  const moved: MovedNote[] = [];
  for (const { measureIndex, noteIndex } of moveSet) {
    const note = normalized[measureIndex][noteIndex];
    const target = decomposeAbsoluteSlot(
      space,
      space.starts[measureIndex] + (note.onset as number) + delta,
    );
    if (target === null) {
      return null; // a mover would leave the document — snap back
    }
    moved.push({ measureIndex, noteIndex, note, target });
  }

  // --- occupancy: the drop cell's onset must be FREE ------------
  // (a drag is a timing move, never a chord-editing gesture — landing
  // onto an occupied onset, same string or not, is an invalid target)
  const movedSources = new Set(
    moveSet.map(
      ({ measureIndex, noteIndex }) => `${measureIndex}:${noteIndex}`,
    ),
  );
  for (const entry of moved) {
    const occupied = normalized[entry.target.measureIndex].some(
      (note, index) =>
        !movedSources.has(`${entry.target.measureIndex}:${index}`) &&
        (note.onset as number) === entry.target.onset,
    );
    if (occupied) {
      return null;
    }
  }

  // --- the new sequences: holes behind, runs in -------------------
  const moversByTarget = new Map<number, typeof moved>();
  for (const entry of moved) {
    const list = moversByTarget.get(entry.target.measureIndex) ?? [];
    list.push(entry);
    moversByTarget.set(entry.target.measureIndex, list);
  }
  const touched = new Set<number>(moversByTarget.keys());
  for (const { measureIndex } of moveSet) {
    touched.add(measureIndex);
  }
  const measures: { measureIndex: number; notes: readonly Note[] }[] = [];
  const newKeyBySource = new Map<string, NoteKey>();
  for (const measureIndex of [...touched].sort((a, b) => a - b)) {
    const grid = grids[measureIndex];
    const source = normalized[measureIndex];
    const sourceMoves = moveSet.filter(
      (entry) => entry.measureIndex === measureIndex,
    );
    const movedSourceIndexes = new Set(
      sourceMoves.map(({ noteIndex }) => noteIndex),
    );
    // The vacated cells become HOLES: the survivors keep their
    // onsets and their stored durations (a hole only ever GROWS a
    // survivor's span, and derive keeps a stored duration that fits).
    const stationary = source.filter(
      (_note, index) => !movedSourceIndexes.has(index),
    );
    // Mover runs land as blocks: a run's members share one target
    // onset (the leader first — the document order within the run).
    const runsByOnset = new Map<number, MovedNote[]>();
    for (const entry of moversByTarget.get(measureIndex) ?? []) {
      const run = runsByOnset.get(entry.target.onset) ?? [];
      run.push(entry);
      runsByOnset.set(entry.target.onset, run);
    }
    // Merge by ascending onset (measure note counts are small; the
    // linear scan keeps the run-block order obvious). At equal
    // onsets the collision check above guarantees exactly one source.
    const onsets = [
      ...new Set([
        ...stationary.map((note) => note.onset as number),
        ...runsByOnset.keys(),
      ]),
    ].sort((a, b) => a - b);
    const next: Note[] = [];
    // The mover's NEW sequence index (keyed by its source noteIndex —
    // unique within the measure, the move set's own identity).
    const moverNewIndex = new Map<number, number>();
    for (const onset of onsets) {
      for (const note of stationary) {
        if ((note.onset as number) === onset) {
          next.push(note);
        }
      }
      for (const entry of runsByOnset.get(onset) ?? []) {
        moverNewIndex.set(entry.noteIndex, next.length);
        // The moved note RIDES to its new onset — the source onset is
        // history (this re-mint is the plan's whole point).
        next.push({ ...entry.note, onset: entry.target.onset });
      }
    }
    // The in-place duration contract: stored durations ride along
    // clamped to their available span (a moved note landing in a
    // tight cell clamps; a stationary note whose span a landed mover
    // clipped clamps the same way placeNoteAt's subdivision does).
    const derived = deriveDurations(next, grid);
    if (!notesSequenceFits(document, track, measureIndex, derived)) {
      // Belt-and-braces: the range + occupancy checks above make an
      // unfit sequence unreachable; the refusal keeps the command
      // guard from ever firing.
      return null;
    }
    measures.push({ measureIndex, notes: derived });
    for (const entry of moversByTarget.get(measureIndex) ?? []) {
      const newIndex = moverNewIndex.get(entry.noteIndex);
      if (newIndex === undefined) {
        continue; // unreachable — every mover lands in `next`
      }
      newKeyBySource.set(
        `${entry.measureIndex}:${entry.noteIndex}`,
        noteKey(track.id, measureIndex, newIndex),
      );
    }
  }

  const draggedNewKey = newKeyBySource.get(
    `${draggedKey.measureIndex}:${draggedKey.noteIndex}`,
  );
  const draggedEntry = moved.find(
    (entry) =>
      entry.measureIndex === draggedKey.measureIndex &&
      entry.noteIndex === draggedKey.noteIndex,
  );
  if (draggedNewKey === undefined || draggedEntry === undefined) {
    return null; // unreachable — the anchor is always in the set
  }
  return {
    measures,
    movedKeys: sortNoteKeys([...newKeyBySource.values()]),
    ghosts: moved.map((entry) => ({
      key: noteKey(track.id, entry.measureIndex, entry.noteIndex),
      measureIndex: entry.target.measureIndex,
      slotOffset: entry.target.onset,
      stringIndex: entry.note.string,
    })),
    anchorKey: draggedNewKey,
    anchorCell: {
      measureIndex: draggedEntry.target.measureIndex,
      slotOffset: draggedEntry.target.onset,
      stringIndex: draggedNote.string,
    },
  };
}

/** Whether every selected note can take `duration` without overflowing
 *  the measure (duration-submenu enablement, FR-12.8.2 conditions).
 *  P5.1: the gate runs PER selected note — growing past ANY note's
 *  available span refuses the WHOLE operation (the menu row disables
 *  with the reason); single selection is the unchanged one-note
 *  check. */
export function canSetSelectedNoteDurationFor(
  state: EditorState,
  duration: NoteDuration,
): boolean {
  const keys = state.selectionKeys;
  if (keys.length === 0) {
    return false;
  }
  const track = selectedTrackOf(state);
  // Stale keys (a measure vanished, an index outruns the shrunken
  // sequence): the gate refuses the WHOLE operation, while the
  // executor (setSelectedNoteDuration) skips stale keys per-note and
  // applies the rest — conservative direction, deliberate. The gate
  // drives the menu row's enablement: a row offering a PARTIAL
  // application would lie about the outcome. The executor's per-key
  // skip stays as defence-in-depth behind this gate.
  for (const key of keys) {
    const measure = track.measures[key.measureIndex];
    if (measure === undefined) {
      return false;
    }
    const notes = firstVoiceNotes(measure);
    const target = notes[key.noteIndex];
    if (!target) {
      return false;
    }
    // Onset model (owner review: timing changes never MOVE notes): the
    // new duration must fit the note's available span (next onset -
    // onset, or the measure end) — shrinking leaves a hole, growing
    // beyond the gap is refused (the menu row disables with the
    // reason).
    if (notes.every((note) => note.onset !== undefined)) {
      const grid = measureGrid(state.document, track, key.measureIndex);
      const onset = target.onset as number;
      const next = notes
        .slice(key.noteIndex + 1)
        .find((other) => (other.onset as number) > onset);
      const available =
        (next !== undefined ? (next.onset as number) : grid.slotsPerMeasure) -
        onset;
      if (noteWidthInSlots(duration, grid) > available) {
        return false;
      }
      continue;
    }
    const next = notes.map((note, index) =>
      index === key.noteIndex ? { ...note, duration } : note,
    );
    if (!notesSequenceFits(state.document, track, key.measureIndex, next)) {
      return false;
    }
  }
  return true;
}

/** Library-tags lane: the tag list is SONG-RECORD state, not
 *  document state — the command restores it through a dedicated
 *  target (the {@link DocumentEditTarget} sibling). One setSongTags
 *  call = one command = ONE undo entry (the unit pin); undo restores
 *  the pre-call list and the autosave subscription schedules the
 *  commit from the restored state like any other mutation. PURE
 *  closures — the core Command contract (do/undo total). */
export interface SongTagsEditTarget {
  getSongTags(): readonly string[];
  setSongTags(tags: readonly string[]): void;
}

function createSetSongTagsCommand(
  target: SongTagsEditTarget,
  tags: readonly string[],
): Command {
  let previous: readonly string[] = [];
  return {
    do() {
      previous = target.getSongTags();
      target.setSongTags(tags);
    },
    undo() {
      target.setSongTags(previous);
    },
  };
}

/** Artist lane: the artist is SONG-RECORD state, not document state
 *  — the command restores it through a dedicated target (the
 *  {@link SongTagsEditTarget} sibling). One setSongArtist call = one
 *  command = ONE undo entry (the unit pin); undo restores the
 *  pre-call value and the autosave subscription schedules the commit
 *  from the restored state like any other mutation. PURE closures —
 *  the core Command contract (do/undo total). */
export interface SongArtistEditTarget {
  getSongArtist(): string | null;
  setSongArtist(artist: string | null): void;
}

function createSetSongArtistCommand(
  target: SongArtistEditTarget,
  artist: string | null,
): Command {
  let previous: string | null = null;
  return {
    do() {
      previous = target.getSongArtist();
      target.setSongArtist(artist);
    },
    undo() {
      target.setSongArtist(previous);
    },
  };
}

/** Comments/copyright lane: the comments field is SONG-RECORD state,
 *  not document state — the command restores it through a dedicated
 *  target (the {@link SongArtistEditTarget} sibling — same pattern).
 *  One setSongComments call = one command = ONE undo entry (the unit
 *  pin); undo restores the pre-call value and the autosave
 *  subscription schedules the commit from the restored state like any
 *  other mutation. PURE closures — the core Command contract (do/
 *  undo total). */
export interface SongCommentsEditTarget {
  getSongComments(): string | null;
  setSongComments(comments: string | null): void;
}

function createSetSongCommentsCommand(
  target: SongCommentsEditTarget,
  comments: string | null,
): Command {
  let previous: string | null = null;
  return {
    do() {
      previous = target.getSongComments();
      target.setSongComments(comments);
    },
    undo() {
      target.setSongComments(previous);
    },
  };
}

/** Comments/copyright lane: the copyright sibling of
 *  {@link SongCommentsEditTarget} — the same pattern, the same ONE
 *  command per call rule. */
export interface SongCopyrightEditTarget {
  getSongCopyright(): string | null;
  setSongCopyright(copyright: string | null): void;
}

function createSetSongCopyrightCommand(
  target: SongCopyrightEditTarget,
  copyright: string | null,
): Command {
  let previous: string | null = null;
  return {
    do() {
      previous = target.getSongCopyright();
      target.setSongCopyright(copyright);
    },
    undo() {
      target.setSongCopyright(previous);
    },
  };
}

export function createEditorStore(options: EditorStoreOptions = {}) {
  const seed = buildSeedEditorSong();
  const registry = new UndoHistoryRegistry({ now: options.now });
  // Mutable: hydrateSong() swaps in a fresh stack for the incoming
  // song id (UR-3 — undo state never survives a session boundary).
  let history = registry.getStack(seed.id);

  return createStore<EditorState>()((set, get) => {
    /** The store's binding of the core edit target (02 §State). */
    const target: DocumentEditTarget = {
      getDocument: () => get().document,
      setDocument: (document) => set({ document }),
    };

    /** Library-tags lane: the song-record sibling of the document
     *  target — the tag command restores the list through here. */
    const songTagsTarget: SongTagsEditTarget = {
      getSongTags: () => get().songTags,
      setSongTags: (songTags) => set({ songTags }),
    };

    /** Artist lane: the song-record sibling of the tags target — the
     *  artist command restores the value through here. */
    const songArtistTarget: SongArtistEditTarget = {
      getSongArtist: () => get().songArtist,
      setSongArtist: (songArtist) => set({ songArtist }),
    };

    /** Comments/copyright lane: the song-record siblings of the
     *  artist target — the comments/copyright commands restore their
     *  values through here. */
    const songCommentsTarget: SongCommentsEditTarget = {
      getSongComments: () => get().songComments,
      setSongComments: (songComments) => set({ songComments }),
    };
    const songCopyrightTarget: SongCopyrightEditTarget = {
      getSongCopyright: () => get().songCopyright,
      setSongCopyright: (songCopyright) => set({ songCopyright }),
    };

    const run = (command: Command): void => {
      history.execute(command);
      // P5.12 session contract (pinned): ANY command mutation ENDS the
      // inline text session — indices are unstable across mutations, a
      // surviving session would address the wrong line. run() is the
      // ONE funnel, so the contract is structural here, not per-action
      // (undo/redo bypass run and end the session themselves). Actions
      // that deliberately OPEN a session as part of their flow
      // (insertTextLineAt) set the fresh index AFTER the run.
      set({
        canUndo: history.canUndo,
        canRedo: history.canRedo,
        editingTextIndex: null,
      });
    };

    const selectedTrack = (): Track =>
      findTrackById(get().document, get().selectedTrackId);

    /** Apply a note-sequence change to the given measure. */
    const setMeasureNotes = (
      trackId: string,
      measureIndex: number,
      notes: readonly Note[],
    ): void => {
      run(createSetMeasureNotesCommand(target, trackId, measureIndex, notes));
    };

    /** P5.1: the key of a position on the VISIBLE track (every
     *  selection action addresses the visible track — FR-12.3.4). */
    const noteKeyOf = (measureIndex: number, noteIndex: number): NoteKey =>
      noteKey(get().selectedTrackId, measureIndex, noteIndex);

    /** The primary-selection derivation (module doc): the HEAD of
     *  the key set — first in canonical order. */
    const primaryOf = (keys: readonly NoteKey[]): NoteSelection | null => {
      const head = keys[0];
      return head === undefined
        ? null
        : { measureIndex: head.measureIndex, noteIndex: head.noteIndex };
    };

    /** P5.1: apply a Selection from the pure module — the ONE funnel
     *  every selection mutation rides. Keys are scoped to the visible
     *  track (defensive: the canvas only ever mints visible-track
     *  keys), and the legacy `selection` field derives from the head
     *  (the primary-selection rule). */
    const applySelection = (next: Selection): void => {
      const trackId = get().selectedTrackId;
      const keys = next.keys.filter((key) => key.trackId === trackId);
      const anchor =
        next.anchor !== null && next.anchor.trackId === trackId
          ? next.anchor
          : null;
      set({
        selectionKeys: keys,
        selectionAnchor: anchor,
        selection: primaryOf(keys),
      });
    };

    /** Single-select semantics (plain click, placement, paste): the
     *  selection becomes exactly one note and anchors it. */
    const selectSingle = (measureIndex: number, noteIndex: number): void => {
      applySelection(selectOne(noteKeyOf(measureIndex, noteIndex)));
    };

    /** Clear the whole selection state (keys, anchor, legacy field). */
    const clearSelectionState = (): void => {
      set({ selectionKeys: [], selectionAnchor: null, selection: null });
    };

    /** The anchor fallback rule (../edit/selection.ts): when the
     *  anchor no longer resolves, the head of the (possibly new) set
     *  inherits the anchor role; an empty set leaves none. */
    const anchorWithFallback = (
      keys: readonly NoteKey[],
      anchor: NoteKey | null,
    ): NoteKey | null => {
      if (anchor !== null && keys.some((key) => sameNoteKey(key, anchor))) {
        return anchor;
      }
      return keys.length > 0 ? keys[0] : null;
    };

    /** P5.6 range-walk landing (the selection module owns the
     *  semantics): set the cursor, then the selection follows the
     *  landed cell — a note OR A REST there selects it (plain walk)
     *  or extends the range from the anchor (shift walk); an empty
     *  cell CLEARS the single-note selection (owner item 3 — the
     *  selection follows the cursor; a multi-selection stands).
     *  OWNER REQUEST (rests-selectable lane): a rest is selectable
     *  like any note — the walk's landing addresses it (see below).
     *  OWNER ITEM 2: the landing RE-SHOWS the active-state chrome
     *  (an arrow acts). */
    const landCursorOn = (
      track: Track,
      cell: CellPosition,
      extend: boolean,
    ): void => {
      const state = get();
      const grid = measureGrid(state.document, track, cell.measureIndex);
      const notes = normalizeOnsets(
        firstVoiceNotes(track.measures[cell.measureIndex]),
        grid,
      );
      // The element the cell ADDRESSES, in two steps:
      //  1. a SOUNDING note — onset AND string match (a rest is not
      //     on a string — 03); exact-onset honesty (the click
      //     model's rule): the middle of a long note's span is a
      //     cell, not the note — the glyph sits ON the onset;
      //  2. otherwise a REST at the cell's onset column — a rest is
      //     STRING-INDEPENDENT (its stored string is ignored), so
      //     the cell's string never decides; the rest's glyph rides
      //     the onset column like any note's (owner feedback lane),
      //     so the rest's cell IS its onset slot — the middle of a
      //     rest's span is a cell, exactly like a note's (the
      //     owner request: "make sure you can select a rest like any
      //     other note with the keyboard").
      // Defensive ordering: a sounding note at the cell's onset +
      // string wins over a rest sharing that onset (a rest leading
      // a stack is corrupt data; the note is the honest target).
      // Null = a bare cell the cursor may sit on.
      const landedIndex = notes.findIndex(
        (note) =>
          !isRest(note) &&
          (note.onset as number) === cell.slotOffset &&
          note.string === cell.stringIndex,
      );
      const addressedIndex =
        landedIndex >= 0
          ? landedIndex
          : notes.findIndex(
              (note) =>
                isRest(note) && (note.onset as number) === cell.slotOffset,
            );
      const landed =
        addressedIndex < 0
          ? null
          : noteKey(track.id, cell.measureIndex, addressedIndex);
      const candidates = flatNotePositions(track).map((position) =>
        noteKey(track.id, position.measureIndex, position.noteIndex),
      );
      set({ editCursor: cell, activeChromeHidden: false });
      applySelection(
        selectionAfterCursorLanding(
          { keys: state.selectionKeys, anchor: state.selectionAnchor },
          landed,
          candidates,
          extend,
        ),
      );
    };

    /** The cursor to walk from: the stored cursor, else the
     *  selection head's cell, else the track's first note's cell,
     *  else the document's opening cell. Pointer interactions keep
     *  the cursor in sync (the canvas syncs it on click/drag), so
     *  this initialization only serves the fresh-load arrow press. */
    const cursorOrDefault = (track: Track): CellPosition | null => {
      const state = get();
      if (state.editCursor !== null) {
        return state.editCursor;
      }
      const head = state.selectionKeys[0];
      if (
        head !== undefined &&
        head.measureIndex >= 0 &&
        head.measureIndex < track.measures.length
      ) {
        const grid = measureGrid(state.document, track, head.measureIndex);
        const note = normalizeOnsets(
          firstVoiceNotes(track.measures[head.measureIndex]),
          grid,
        )[head.noteIndex];
        if (note !== undefined) {
          return {
            measureIndex: head.measureIndex,
            slotOffset: note.onset as number,
            stringIndex: note.string,
          };
        }
      }
      for (const [measureIndex, measure] of track.measures.entries()) {
        const grid = measureGrid(state.document, track, measureIndex);
        const note = normalizeOnsets(firstVoiceNotes(measure), grid)[0];
        if (note !== undefined) {
          return {
            measureIndex,
            slotOffset: note.onset as number,
            stringIndex: note.string,
          };
        }
      }
      return track.measures.length > 0
        ? { measureIndex: 0, slotOffset: 0, stringIndex: 0 }
        : null;
    };

    /** P5.6: the cursor rides the grid — a time-signature change can
     *  shrink a measure's capacity under the cursor's slot; the
     *  cursor clamps into the grid (it never points past the edge).
     *  Shared by both structure-event actions (set + remove). */
    const clampCursorToGrid = (): void => {
      const state = get();
      if (state.editCursor === null) {
        return;
      }
      const track = selectedTrack();
      set({
        editCursor: sanitizeEditCursor(state.document, track, state.editCursor),
      });
    };

    /** Insert a measure at an absolute index (shared by the
     *  insertMeasureAt action and the selection-relative wrappers).
     *  SONG-WIDE (P3.4 review — §19c): every track gains the measure;
     *  the selection shifts because the SELECTED track gained it too.
     *  P5.1: the whole key set (and the anchor) rides the same shift
     *  — every key at or after the insertion point moves right. */
    const insertMeasureAtImpl = (measureIndex: number): void => {
      run(createInsertMeasureCommand(target, measureIndex));
      const state = get();
      const shift = (key: NoteKey): NoteKey =>
        key.measureIndex >= measureIndex
          ? { ...key, measureIndex: key.measureIndex + 1 }
          : key;
      const keys = state.selectionKeys.map(shift);
      const anchor =
        state.selectionAnchor === null ? null : shift(state.selectionAnchor);
      set({
        selectionKeys: keys,
        selectionAnchor: anchor,
        selection: primaryOf(keys),
        // P5.6: the cursor rides the same shift as every key.
        editCursor: shiftCursorOnMeasureInsert(state.editCursor, measureIndex),
      });
    };

    return {
      songId: seed.id,
      songTitle: seed.title,
      songTags: Object.freeze([] as string[]),
      // Artist lane: the seed song is unattributed.
      songArtist: null,
      // Comments/copyright lane: the seed song carries no header
      // text (a fresh song starts with empty fields — the import
      // sidecar never applies to app-created songs).
      songComments: null,
      songCopyright: null,
      document: seed.document,
      selectedTrackId: seed.document.tracks[0].id,
      selection: null,
      selectionKeys: [],
      selectionAnchor: null,
      editCursor: null,
      activeChromeHidden: false,
      selectionRangeGestureActive: false,
      clipboard: null,
      zoomIndex: 2,
      sidebarVisible: true,
      fretPadVisible: false,
      openSections: {
        tracks: true,
        'selected-track': true,
        song: true,
        // FR-12.3.1: chord library collapsed by default.
        'chord-library': false,
      },
      defaultDuration: { base: 'quarter', dots: 0, triplet: false },
      armedChordSymbol: null,
      // P5.12: no inline text session at boot.
      editingTextIndex: null,
      // P3.4 (FR-5.1): solo/mute are session UI state (module doc).
      soloTrackIds: new Set<string>(),
      mutedTrackIds: new Set<string>(),
      canUndo: false,
      canRedo: false,

      hydrateSong(song) {
        // Belt-and-braces (chunk-4 review nit): the cache layer
        // validates documents, but hydrateSong is also the P2 library
        // entry point — a trackless record must degrade to "keep the
        // current song" (SR-4 posture), never TypeError the boot on
        // `tracks[0].id`.
        const firstTrack = song.document.tracks[0];
        if (!firstTrack) {
          console.warn(
            `hydrateSong: record "${song.id}" has no tracks — ignoring`,
          );
          return;
        }
        // Drop the outgoing song's undo state (UR-3) and start the
        // incoming song with a clean stack.
        registry.removeStack(get().songId);
        history = registry.getStack(song.id);
        set({
          songId: song.id,
          songTitle: song.title,
          // Library-tags lane: the record's tags ride hydration
          // (absent = untagged — normalizeSongTags is defensive
          // about anything a legacy record carries).
          songTags: normalizeSongTags(song.tags ?? []),
          // Artist lane: the record's artist rides hydration too
          // (absent = unattributed; the normalizer is defensive about
          // anything a legacy record carries).
          songArtist: normalizeSongArtist(song.artist),
          // Comments/copyright lane: the record's header text rides
          // hydration too (absent = no record value; the legacy
          // sidecar keeps its own export fallback — 04 precedence).
          songComments: normalizeSongComments(song.comments),
          songCopyright: normalizeSongCopyright(song.copyright),
          document: song.document,
          selectedTrackId: firstTrack.id,
          selection: null,
          selectionKeys: [],
          selectionAnchor: null,
          editCursor: null,
          // OWNER ITEM 2 family: the chrome's hide state and the
          // gesture flag do not survive a song swap (transient
          // session state — the editCursor family).
          activeChromeHidden: false,
          selectionRangeGestureActive: false,
          clipboard: null,
          armedChordSymbol: null,
          // P5.12: the inline text session does not survive a song
          // swap (transient session state — the editCursor family).
          editingTextIndex: null,
          // Solo/mute do not survive a song swap (session UI state —
          // module doc); the incoming song starts unmarked.
          soloTrackIds: new Set<string>(),
          mutedTrackIds: new Set<string>(),
          canUndo: false,
          canRedo: false,
        });
      },

      createNewSong() {
        get().hydrateSong(buildNewSong());
      },

      renameCurrentSong(title) {
        // No validation here by contract (see the interface doc):
        // the library settings dialog owns the mirror. A same-title
        // call is a no-op for autosave (the subscription compares
        // songTitle by equality) — nothing is scheduled.
        set({ songTitle: title });
      },

      setSongTags(tags) {
        // The ONE store action (interface doc): normalize first —
        // an identical normalized list is a no-op (no undo entry,
        // no autosave schedule), anything else rides ONE undoable
        // command through the run() funnel.
        const normalized = normalizeSongTags(tags);
        if (songTagsEqual(normalized, get().songTags)) {
          return;
        }
        run(createSetSongTagsCommand(songTagsTarget, normalized));
      },

      setSongArtist(artist) {
        // The ONE store action (interface doc): normalize first —
        // an identical normalized value is a no-op (the padded
        // re-save mints NO undo entry and schedules NO commit),
        // anything else rides ONE undoable command through run().
        const normalized = normalizeSongArtist(artist);
        if (normalized === get().songArtist) {
          return;
        }
        run(createSetSongArtistCommand(songArtistTarget, normalized));
      },

      setSongComments(comments) {
        // The ONE store action (interface doc): normalize first —
        // an identical normalized value is a no-op (the padded
        // re-save mints NO undo entry and schedules NO commit),
        // anything else rides ONE undoable command through run().
        const normalized = normalizeSongComments(comments);
        if (normalized === get().songComments) {
          return;
        }
        run(createSetSongCommentsCommand(songCommentsTarget, normalized));
      },

      setSongCopyright(copyright) {
        // The ONE store action (interface doc): same shape as
        // setSongComments — normalize, no-op gate, ONE command.
        const normalized = normalizeSongCopyright(copyright);
        if (normalized === get().songCopyright) {
          return;
        }
        run(createSetSongCopyrightCommand(songCopyrightTarget, normalized));
      },

      selectTrack(trackId) {
        if (trackId === get().selectedTrackId) {
          return;
        }
        // Selection is per visible track (FR-12.3.4 single-track view).
        // P5.6: the cursor is per-track cell-grid state too — it
        // clears with the selection on a track swap. P5.12: the inline
        // text session clears too — text sections are song-wide, but
        // the editor overlay anchors to the RENDERED lines, which are
        // per-track geometry.
        set({
          selectedTrackId: trackId,
          selection: null,
          selectionKeys: [],
          selectionAnchor: null,
          editCursor: null,
          // OWNER ITEM 2 family: the hide state + gesture flag are
          // per-track session state too — they clear on a swap.
          activeChromeHidden: false,
          selectionRangeGestureActive: false,
          editingTextIndex: null,
        });
      },

      selectNote(selection) {
        if (selection === null) {
          clearSelectionState();
          return;
        }
        selectSingle(selection.measureIndex, selection.noteIndex);
      },

      toggleNoteSelection(selection) {
        const state = get();
        applySelection(
          toggleSelection(
            { keys: state.selectionKeys, anchor: state.selectionAnchor },
            noteKeyOf(selection.measureIndex, selection.noteIndex),
          ),
        );
      },

      extendSelectionTo(selection) {
        const state = get();
        const track = selectedTrack();
        // The range is cut from the track's flat document order (the
        // onset-ordered candidate list — ../edit/selection.ts owns
        // the slicing and the anchor fallbacks).
        const candidates = flatNotePositions(track).map((position) =>
          noteKey(track.id, position.measureIndex, position.noteIndex),
        );
        applySelection(
          extendRange(
            { keys: state.selectionKeys, anchor: state.selectionAnchor },
            noteKeyOf(selection.measureIndex, selection.noteIndex),
            candidates,
          ),
        );
      },

      selectNotesInRect(rect, boxes) {
        const track = selectedTrack();
        applySelection(
          marqueeSelection(
            rect,
            boxes.filter((box) => box.key.trackId === track.id),
          ),
        );
      },

      setEditCursor(cursor) {
        set({ editCursor: cursor });
      },

      cursorToCell(cell) {
        // OWNER ITEMS 1+3 (specs/05 FR-3.2.1/FR-3.2.4): the canvas's
        // plain cell click lands the cursor with the arrow-landing
        // semantics — clicking is TARGETING, not creating. The
        // selection module owns the follow rule (single-note syncs
        // to the cell's note if present, else clears).
        landCursorOn(selectedTrack(), cell, false);
      },

      hideActiveChrome() {
        // OWNER ITEM 2 (FR-12.8.3): Escape's fallback role. NO-OP
        // when already hidden — re-showing on Escape would fight the
        // hide (recorded). The role ladder (armed chord first, live
        // gesture stands down) lives in the keyboard layer
        // (useEditorKeyboardShortcuts' escapeRoleFor).
        if (get().activeChromeHidden) {
          return;
        }
        set({ activeChromeHidden: true });
      },

      revealActiveChrome() {
        // OWNER ITEM 2: the re-show side of the hide (the trigger
        // list is recorded on the interface action).
        if (!get().activeChromeHidden) {
          return;
        }
        set({ activeChromeHidden: false });
      },

      setSelectionRangeGestureActive(active) {
        // OWNER ITEM 2: the marquee-gesture flag — the canvas's
        // gesture lifecycle owns it (activate sets, the end clears).
        set({ selectionRangeGestureActive: active });
      },

      stepCursorTick(delta, extend) {
        const state = get();
        const track = selectedTrack();
        if (track.measures.length === 0) {
          return;
        }
        const from = cursorOrDefault(track);
        if (from === null) {
          return;
        }
        // The ruler's logical tick line: one slot per step, bar lines
        // crossed in absolute space (the clamp keeps the cursor on
        // the document — the walls are walls, not steps). Grids
        // resolved ONCE per step (round 2 rides the drag path's fix:
        // measureGrid re-resolves the song's time signatures per
        // call — the same grids, one resolve).
        const grids = resolveTrackSlotGrids(state.document, track);
        const space = absoluteSlotSpace(state.document, track, grids);
        const absolute = clamp(
          space.starts[from.measureIndex] + from.slotOffset + delta,
          0,
          space.total - 1,
        );
        const target = decomposeAbsoluteSlot(space, absolute);
        if (target === null) {
          return;
        }
        landCursorOn(
          track,
          {
            measureIndex: target.measureIndex,
            slotOffset: target.onset,
            stringIndex: from.stringIndex,
          },
          extend,
        );
      },

      stepCursorString(delta, extend) {
        const track = selectedTrack();
        if (track.measures.length === 0) {
          return;
        }
        const from = cursorOrDefault(track);
        if (from === null) {
          return;
        }
        // DISPLAY-ORDER walk (owner report — banjo up/down): the
        // arrows step the tab's VISUAL lines one at a time on EVERY
        // preset. The walk order is cursorStringWalkOrder — the
        // deriveStringLines list (top→bottom) layoutTrack renders —
        // NOT the internal string index space, which a course/drone
        // preset stores out of display order (banjo: courses + a
        // bottom drone). delta +1 = UP = toward line 0 (ArrowUp=+1 /
        // ArrowDown=-1, useEditorKeyboardShortcuts), so the position
        // walk is pos - delta, clamped to the VISUAL ends (the top
        // and bottom lines are the walls).
        const walk = cursorStringWalkOrder(track);
        const position = walk.indexOf(from.stringIndex);
        if (position < 0) {
          // Defensive: the cursor's string is not a display line.
          // Cannot happen for a laid-out track — sanitizeEditCursor
          // clamps the string into the tuning on every structural
          // edit, and every line of the tuning renders.
          return;
        }
        const next = clamp(position - delta, 0, walk.length - 1);
        landCursorOn(
          track,
          {
            measureIndex: from.measureIndex,
            slotOffset: from.slotOffset,
            stringIndex: walk[next],
          },
          extend,
        );
      },

      jumpCursorToNote(direction, extend) {
        const state = get();
        const track = selectedTrack();
        if (track.measures.length === 0) {
          return;
        }
        const from = cursorOrDefault(track);
        if (from === null) {
          return;
        }
        // Grids resolved ONCE per jump (the move planner's review
        // fix — measureGrid re-resolves the song's time signatures
        // per call).
        const grids = resolveTrackSlotGrids(state.document, track);
        const space = absoluteSlotSpace(state.document, track, grids);
        // The flat onset-ordered positions (document order IS onset
        // order — the layout engine rejects non-monotonic onsets).
        // RESTS ARE NOT NOTE ONSETS (review round; amended by the
        // rests-selectable lane): the jump targets NOTE onsets
        // (FR-3.2.4) — a rest is a notated element but NOT a note
        // onset, so the jump SKIPS a rest cell to the next real
        // note. Arrow walks now SELECT rests (landCursorOn
        // addresses them — the owner request), but the jump's
        // onset semantics are unchanged: a rest is never a jump
        // target. The distinction is recorded in specs/05
        // FR-3.2.4.
        const positions: NoteOnsetPosition[] = [];
        track.measures.forEach((measure, measureIndex) => {
          normalizeOnsets(
            firstVoiceNotes(measure),
            grids[measureIndex],
          ).forEach((note, noteIndex) => {
            if (isRest(note)) {
              return;
            }
            positions.push({
              key: noteKey(track.id, measureIndex, noteIndex),
              absoluteSlot: space.starts[measureIndex] + (note.onset as number),
            });
          });
        });
        const cursorAbsolute =
          space.starts[from.measureIndex] + from.slotOffset;
        const landedKey = noteKeyBeyondCursor(
          positions,
          cursorAbsolute,
          direction >= 0 ? 1 : -1,
        );
        if (landedKey === null) {
          return; // no note in that direction — the cursor stands
        }
        const grid = grids[landedKey.measureIndex];
        const note = normalizeOnsets(
          firstVoiceNotes(track.measures[landedKey.measureIndex]),
          grid,
        )[landedKey.noteIndex];
        if (note === undefined) {
          return; // unreachable — the positions came from this document
        }
        landCursorOn(
          track,
          {
            measureIndex: landedKey.measureIndex,
            slotOffset: note.onset as number,
            stringIndex: note.string,
          },
          extend,
        );
      },

      cursorToTrackEdge(edge, extend) {
        const state = get();
        const track = selectedTrack();
        // Home/End keep their documented meaning (the track's first/
        // last note — FR-3.2.4), P5.6-routed through the cursor.
        let target: { measureIndex: number; noteIndex: number } | null = null;
        if (edge === 'first') {
          for (const [measureIndex, measure] of track.measures.entries()) {
            if (firstVoiceNotes(measure).length > 0) {
              target = { measureIndex, noteIndex: 0 };
              break;
            }
          }
        } else {
          for (
            let measureIndex = track.measures.length - 1;
            measureIndex >= 0;
            measureIndex -= 1
          ) {
            const notes = firstVoiceNotes(track.measures[measureIndex]);
            if (notes.length > 0) {
              target = { measureIndex, noteIndex: notes.length - 1 };
              break;
            }
          }
        }
        if (target === null) {
          return; // empty track — the cursor stands
        }
        const grid = measureGrid(state.document, track, target.measureIndex);
        const note = normalizeOnsets(
          firstVoiceNotes(track.measures[target.measureIndex]),
          grid,
        )[target.noteIndex];
        if (note === undefined) {
          return;
        }
        landCursorOn(
          track,
          {
            measureIndex: target.measureIndex,
            slotOffset: note.onset as number,
            stringIndex: note.string,
          },
          extend,
        );
      },

      stepCursorMeasure(delta) {
        const state = get();
        const track = selectedTrack();
        if (track.measures.length === 0) {
          return;
        }
        const from = cursorOrDefault(track);
        if (from === null) {
          return;
        }
        // PageUp/Down keep their documented meaning (the first note
        // of the previous/next measure), P5.6-routed through the
        // cursor. An empty target measure leaves the cursor standing
        // (the stopgap's honesty survives the rework).
        const targetMeasure = clamp(
          from.measureIndex + delta,
          0,
          track.measures.length - 1,
        );
        if (firstVoiceNotes(track.measures[targetMeasure]).length === 0) {
          return;
        }
        const grid = measureGrid(state.document, track, targetMeasure);
        const note = normalizeOnsets(
          firstVoiceNotes(track.measures[targetMeasure]),
          grid,
        )[0];
        if (note === undefined) {
          return;
        }
        landCursorOn(
          track,
          {
            measureIndex: targetMeasure,
            slotOffset: note.onset as number,
            stringIndex: note.string,
          },
          false,
        );
      },

      moveNotesTo(draggedKey, dropCell) {
        const plan = moveNotesPlan(get(), draggedKey, dropCell);
        if (plan === null) {
          return; // invalid drop — SILENT snap-back (owner: no noise)
        }
        const track = selectedTrack();
        const commands = plan.measures.map((change) =>
          createSetMeasureNotesCommand(
            target,
            track.id,
            change.measureIndex,
            change.notes,
          ),
        );
        // ONE undoable operation for the whole drop (however many
        // measures it touched — the composeCommands precedent).
        run(composeCommands(commands));
        // The selection becomes the moved set at its new positions;
        // the anchor is the dragged note's new key (the grab point);
        // the cursor follows the dragged note to its new cell.
        set({
          selectionKeys: plan.movedKeys,
          selectionAnchor: plan.anchorKey,
          selection: primaryOf(plan.movedKeys),
          editCursor: plan.anchorCell,
        });
      },

      zoomIn() {
        set((s) => ({
          zoomIndex: clamp(s.zoomIndex + 1, 0, ZOOM_STEPS.length - 1),
        }));
      },

      zoomOut() {
        set((s) => ({
          zoomIndex: clamp(s.zoomIndex - 1, 0, ZOOM_STEPS.length - 1),
        }));
      },

      resetZoom() {
        // FR-12.2.1 analog for zoom: clicking the readout resets to 1×.
        const oneX = ZOOM_STEPS.indexOf(1);
        set({ zoomIndex: oneX >= 0 ? oneX : 0 });
      },

      setTempoBpm(bpm) {
        const clamped = clamp(Math.round(bpm), TEMPO_MIN_BPM, TEMPO_MAX_BPM);
        // Chunk-3 review: the clamp rails are walls, not steps. When
        // the clamped target equals the current tempo the command is
        // a no-op and must NOT burn an undo entry — clicking + at
        // 999 BPM would otherwise push "999 → 999" onto the history.
        if (clamped === currentTempoBpm(get())) {
          return;
        }
        // UR-2: rapid stepper clicks coalesce into one undo entry.
        run(createSetTempoCommand(target, clamped, 'tempo'));
      },

      toggleSidebar() {
        set((s) => ({ sidebarVisible: !s.sidebarVisible }));
      },

      toggleFretPad() {
        set((s) => ({ fretPadVisible: !s.fretPadVisible }));
      },

      toggleSection(sectionId) {
        set((s) => ({
          openSections: {
            ...s.openSections,
            [sectionId]: !s.openSections[sectionId],
          },
        }));
      },

      setDefaultDuration(duration) {
        set({ defaultDuration: duration });
      },

      // --- P3.4 track management (FR-5.1/FR-5.2, FR-12.3.3) --------

      addTrack(instrumentId, presetId) {
        const definition = getInstrumentDefinition(instrumentId);
        if (!definition || definition.kind !== 'fretted') {
          // Loud, not silent: the UI only offers registry entries —
          // reaching here is a programmer error (the buildNewSong
          // missing-guitar precedent).
          throw new Error(
            `addTrack: instrument "${instrumentId}" is not a registered fretted instrument`,
          );
        }
        const preset = definition.presets.find((p) => p.id === presetId);
        if (!preset) {
          throw new Error(
            `addTrack: instrument "${instrumentId}" has no preset "${presetId}"`,
          );
        }
        const doc = get().document;
        // The new track spans the SONG's measure count (document-level
        // events — ts/key/tempo/chords — span all tracks; 03's
        // song-wide rule + the corpus-sweep "every track carries the
        // full song-level measure list" invariant).
        const measureCount = doc.tracks.reduce(
          (max, track) => Math.max(max, track.measures.length),
          0,
        );
        const track: Track = {
          id: `track-${crypto.randomUUID()}`,
          name: `${definition.name} (${preset.name})`,
          instrument: buildInstrumentRef(definition, presetId),
          connected: true,
          measures: Array.from({ length: measureCount }, () => emptyMeasure()),
        };
        run(createAddTrackCommand(target, track));
        // FR-12.3.3: the new track becomes selected.
        set({
          selectedTrackId: track.id,
          selection: null,
          selectionKeys: [],
          selectionAnchor: null,
          editCursor: null,
          // OWNER ITEM 2 family: the chrome's hide state + the
          // gesture flag are track-switch state too.
          activeChromeHidden: false,
          selectionRangeGestureActive: false,
          // P5.12: the inline text session is track-switch state too
          // (the overlay anchors to the RENDERED lines).
          editingTextIndex: null,
        });
      },

      removeTrack(trackId) {
        const doc = get().document;
        if (doc.tracks.length <= 1) {
          // Guard mirrors the command's RangeError; the UI disables
          // the row for the last track (FR-12.8.2 condition pattern).
          return;
        }
        const removedIndex = doc.tracks.findIndex((t) => t.id === trackId);
        const wasSelected = get().selectedTrackId === trackId;
        run(createRemoveTrackCommand(target, trackId));
        // Solo/mute are session UI state (module doc): prune the
        // vanished track's flags. Undo does NOT restore them (UR-3
        // posture — UI state, like selection).
        const { soloTrackIds, mutedTrackIds } = get();
        // Mutable local: Partial<EditorState> keeps the interface's
        // readonly modifiers, which would block the patch build.
        const patch: {
          soloTrackIds?: ReadonlySet<string>;
          mutedTrackIds?: ReadonlySet<string>;
          selectedTrackId?: string;
          selection?: NoteSelection | null;
          selectionKeys?: readonly NoteKey[];
          selectionAnchor?: NoteKey | null;
          editCursor?: CellPosition | null;
          editingTextIndex?: number | null;
        } = {};
        if (soloTrackIds.has(trackId)) {
          patch.soloTrackIds = new Set(
            [...soloTrackIds].filter((id) => id !== trackId),
          );
        }
        if (mutedTrackIds.has(trackId)) {
          patch.mutedTrackIds = new Set(
            [...mutedTrackIds].filter((id) => id !== trackId),
          );
        }
        if (wasSelected) {
          // Selection falls back to the neighbour at the same index
          // (clamped), else the last track.
          const remaining = get().document.tracks;
          const fallback =
            remaining[Math.min(removedIndex, remaining.length - 1)];
          patch.selectedTrackId = fallback.id;
          patch.selection = null;
          patch.selectionKeys = [];
          patch.selectionAnchor = null;
          // P5.6: the cursor is per-track cell state — it goes with
          // the selection when the selected track vanishes.
          patch.editCursor = null;
          // P5.12: the inline text session goes with it (the overlay
          // anchors to the rendered lines).
          patch.editingTextIndex = null;
        }
        set(patch);
      },

      renameTrack(trackId, name) {
        const trimmed = name.trim();
        const track = findTrackById(get().document, trackId);
        // Validation is the caller's job by contract (the interface
        // doc — the library settings-dialog precedent); the command
        // still throws on invalid input as the second line of
        // defense. Same-name: no-op, no undo entry burned.
        if (trimmed === track.name) {
          return;
        }
        run(createRenameTrackCommand(target, trackId, trimmed));
      },

      copyTrack(trackId) {
        const track = findTrackById(get().document, trackId);
        const suffix = ' (copy)';
        // Keep the copy name inside TRACK_NAME_MAX_LENGTH (the
        // command validates): truncate the base when needed.
        const base =
          track.name.length + suffix.length > TRACK_NAME_MAX_LENGTH
            ? track.name
                .slice(0, TRACK_NAME_MAX_LENGTH - suffix.length)
                .trimEnd()
            : track.name;
        const copyId = `track-${crypto.randomUUID()}`;
        run(
          createCopyTrackCommand(target, trackId, {
            id: copyId,
            name: `${base}${suffix}`,
          }),
        );
        set({
          selectedTrackId: copyId,
          selection: null,
          selectionKeys: [],
          selectionAnchor: null,
          // P5.12: the inline text session is track-switch state.
          editingTextIndex: null,
        });
      },

      toggleSolo(trackId) {
        const current = get().soloTrackIds;
        const next = new Set(current);
        if (next.has(trackId)) {
          next.delete(trackId);
        } else {
          next.add(trackId);
        }
        set({ soloTrackIds: next });
      },

      toggleMute(trackId) {
        const current = get().mutedTrackIds;
        const next = new Set(current);
        if (next.has(trackId)) {
          next.delete(trackId);
        } else {
          next.add(trackId);
        }
        set({ mutedTrackIds: next });
      },

      changeTrackInstrument(trackId, instrumentId, presetId, migration) {
        const track = findTrackById(get().document, trackId);
        const definition = getInstrumentDefinition(instrumentId);
        if (!definition || definition.kind !== 'fretted') {
          throw new Error(
            `changeTrackInstrument: instrument "${instrumentId}" is not a registered fretted instrument`,
          );
        }
        const preset = definition.presets.find((p) => p.id === presetId);
        if (!preset) {
          throw new Error(
            `changeTrackInstrument: instrument "${instrumentId}" has no preset "${presetId}"`,
          );
        }
        // Capo is an annotation on the track, not instrument data
        // (FR-8.1.4 as-written convention): it survives the change.
        const nextInstrument = buildInstrumentRef(definition, presetId, {
          ...(track.instrument.capo !== undefined
            ? { capo: track.instrument.capo }
            : {}),
        });
        const nextStringCount = preset.tuning.strings.length;
        // FR-8.4.2 migration (recorded policy — see the command doc):
        // frets stay AS WRITTEN (positional posture, FR-3.3.3);
        // 'keep' drops only notes whose string no longer exists
        // (rests always survive — their string is ignored, 03);
        // 'discard' empties every measure. Both branches spread the
        // measure (P3.4 review nit: the asymmetry — keep spread, discard
        // hand-picked clef — was a future-field trap; the shapes now
        // match). The keep filter mirrors the command's throw boundary
        // exactly (string < 0 || string >= count — corrupt negative
        // strings are orphans too, instrumentChangeImpact counts them).
        const nextMeasures = measuresAfterTuningMigration(
          track,
          nextStringCount,
          migration,
        );
        run(
          createSetTrackInstrumentCommand(
            target,
            trackId,
            nextInstrument,
            nextMeasures,
          ),
        );
        // The notes the selection pointed at may be gone (migration
        // drops) or reshuffled (indices shift) — clear it rather
        // than sanitize into a wrong position. P5.6: the cursor goes
        // with it (the cell grid's meaning changed under it).
        clearSelectionState();
        set({ editCursor: null });
      },

      setTrackTuning(trackId, tuning, migration) {
        const track = findTrackById(get().document, trackId);
        if (!track) {
          throw new Error(`setTrackTuning: track "${trackId}" not found`);
        }
        // Capo is a track annotation and survives (FR-8.1.4).
        const nextInstrument = {
          kind: 'fretted' as const,
          instrumentId: track.instrument.instrumentId,
          tuning,
          ...(track.instrument.capo !== undefined
            ? { capo: track.instrument.capo }
            : {}),
        };
        run(
          createSetTrackInstrumentCommand(
            target,
            trackId,
            nextInstrument,
            measuresAfterTuningMigration(
              track,
              tuning.strings.length,
              migration,
            ),
          ),
        );
        clearSelectionState();
        set({ editCursor: null });
      },

      setTrackCapo(trackId, capo) {
        // FR-8.1.4 (P3.6): the capo is a per-TRACK property
        // (FR-12.3.2) — the annotation field of the P0.2f convention
        // (notes §11: as-written frets; the measure-1 annotation is
        // the renderer's job). The command guards the value family.
        run(createSetTrackCapoCommand(target, trackId, capo));
      },

      // --- P3.4 song structure (FR-3.1.2 mid-song changes) ---------

      setTimeSignatureAt(measureIndex, numerator, denominator) {
        // Fit validation (owner bug report: applying a new signature
        // over notes that don't fit it used to throw inside layout and
        // surface as the "document is malformed" degradation line —
        // refuse with a boolean the dialog turns into a message
        // instead).
        if (
          !timeSignatureChangeFits(get(), measureIndex, numerator, denominator)
        ) {
          return false;
        }
        const events = get().document.timeSignatures;
        const event: TimeSignature = { measureIndex, numerator, denominator };
        // Upsert by measureIndex: two change events at one measure
        // would be ambiguous; the newest entry wins. Keep the list
        // sorted (the command requires the first event at measure 0).
        const next = [
          ...events.filter((e) => e.measureIndex !== measureIndex),
          event,
        ].sort((a, b) => a.measureIndex - b.measureIndex);
        run(createSetTimeSignaturesCommand(target, next));
        clampCursorToGrid();
        return true;
      },

      removeTimeSignatureChangeAt(measureIndex) {
        const events = get().document.timeSignatures;
        if (measureIndex === 0) {
          // The opening signature is immutable (the serializer
          // requires the first event at measure 0).
          return;
        }
        if (!events.some((e) => e.measureIndex === measureIndex)) {
          return; // nothing to remove (menu condition-disables)
        }
        run(
          createSetTimeSignaturesCommand(
            target,
            events.filter((e) => e.measureIndex !== measureIndex),
          ),
        );
        clampCursorToGrid();
      },

      setKeySignatureAt(measureIndex, key) {
        const events = get().document.keySignatures ?? [];
        const event: KeySignature = { measureIndex, key };
        const next = [
          ...events.filter((e) => e.measureIndex !== measureIndex),
          event,
        ].sort((a, b) => a.measureIndex - b.measureIndex);
        run(createSetKeySignaturesCommand(target, next));
      },

      removeKeySignatureAt(measureIndex) {
        const events = get().document.keySignatures ?? [];
        if (!events.some((e) => e.measureIndex === measureIndex)) {
          return; // no-op when none exists
        }
        run(
          createSetKeySignaturesCommand(
            target,
            events.filter((e) => e.measureIndex !== measureIndex),
          ),
        );
      },

      // ---- P5.11 (06 §P5.11): repeat markers (measure scope) ----
      // The four menu actions reduce to the pure list math above; each
      // mints ONE undoable command (createSetRepeatsCommand). The
      // stale-target guard keeps a menu that outlived its measure
      // honest (the command would refuse the index with a RangeError —
      // an uncaught throw in a menu click reads as a dead button).
      insertRepeatStartAt(measureIndex) {
        const track = selectedTrack();
        if (measureIndex < 0 || measureIndex >= track.measures.length) {
          return; // stale target — honest no-op
        }
        run(
          createSetRepeatsCommand(
            target,
            withRepeatMarkerKind(get().document.repeats, measureIndex, 'start'),
          ),
        );
      },

      insertRepeatEndAt(measureIndex) {
        const track = selectedTrack();
        if (measureIndex < 0 || measureIndex >= track.measures.length) {
          return; // stale target — honest no-op
        }
        run(
          createSetRepeatsCommand(
            target,
            withRepeatMarkerKind(
              get().document.repeats,
              measureIndex,
              'end',
              DEFAULT_REPEAT_COUNT,
            ),
          ),
        );
      },

      removeRepeatAt(measureIndex) {
        const track = selectedTrack();
        const repeats = get().document.repeats ?? [];
        if (
          measureIndex < 0 ||
          measureIndex >= track.measures.length ||
          repeatMarkerOfAnyKindAt(repeats, measureIndex) === undefined
        ) {
          return; // stale target or no marker — honest no-op
        }
        run(
          createSetRepeatsCommand(
            target,
            withoutRepeatMarker(repeats, measureIndex),
          ),
        );
      },

      setRepeatCountAt(measureIndex, count) {
        const track = selectedTrack();
        if (measureIndex < 0 || measureIndex >= track.measures.length) {
          return; // stale target — honest no-op
        }
        // The count bound is the CARRY ENCODING's (MAX_REPEAT_COUNT —
        // the serializer's count slot is one byte; 300 would export a
        // truncated 44). The menu vocabulary is 1..4, so this bound is
        // UNREACHABLE from the UI — a caller hitting it is forging,
        // and it refuses loudly like the forged-command posture (an
        // honest no-op here would hide the bug; the stale-target
        // no-op above is a UI race, this is not).
        if (!Number.isInteger(count) || count < 1 || count > MAX_REPEAT_COUNT) {
          throw new RangeError(
            `setRepeatCountAt: count ${count} is outside 1..${MAX_REPEAT_COUNT} ` +
              `(the carry encoding's count byte is LE8; the menu vocabulary is 1..4)`,
          );
        }
        const next = withRepeatCount(
          get().document.repeats,
          measureIndex,
          count,
        );
        if (next === null) {
          return; // no-op — no undo entry minted
        }
        run(createSetRepeatsCommand(target, next));
      },

      // ---- P5.12 (06 §P5.12): text sections (document scope) ----
      // The inline editor's session lives HERE (the canvas mounts the
      // textarea from editingTextIndex); every list mutation funnels
      // through createSetTextsCommand (ONE undoable operation each).
      // The session contract (pinned): insert OPENS it; any OTHER
      // mutation ENDS it (indices are unstable across mutations) —
      // run() enforces that for every command and undo()/redo() end
      // the session directly (they bypass run); song/track swaps
      // clear it (transient session state).
      beginTextEditAt(index) {
        const texts = get().document.texts ?? [];
        if (index < 0 || index >= texts.length) {
          return; // stale index — honest no-op
        }
        set({ editingTextIndex: index });
      },

      cancelTextEdit() {
        // Esc: the session ends, the raw text stands (no mutation).
        set({ editingTextIndex: null });
      },

      commitTextEdit(index, text) {
        // The double-commit guard: the session must STILL be open on
        // this index (Enter commits, then the unmounting textarea's
        // blur must not commit a second time).
        if (get().editingTextIndex !== index) {
          return;
        }
        if (text.trim() === '') {
          // THE PINNED CONTRACT: an empty commit DELETES the line
          // (the simplest honest rule — the menu's Remove row is the
          // other door; a whitespace-only line is invisible anyway).
          get().removeTextSectionAt(index);
          return; // removeTextSectionAt ended the session
        }
        get().updateTextSectionTextAt(index, text);
        set({ editingTextIndex: null });
      },

      insertTextLineAt(measureIndex) {
        const track = selectedTrack();
        if (measureIndex < 0 || measureIndex >= track.measures.length) {
          return; // stale target — honest no-op (the repeat precedent)
        }
        const texts = get().document.texts ?? [];
        const next = [...texts, { text: '', measureIndex }];
        run(createSetTextsCommand(target, next));
        // The fresh line opens the inline editor immediately (the
        // insert flow: type + Enter commits; Esc leaves the empty
        // line — legal model state, Remove deletes it).
        set({ editingTextIndex: next.length - 1 });
      },

      updateTextSectionTextAt(index, text) {
        const texts = get().document.texts ?? [];
        const current = texts[index];
        if (current === undefined) {
          return; // stale index — honest no-op
        }
        if (current.text === text) {
          return; // identical — no undo entry minted
        }
        const next = texts.map((section, sectionIndex) =>
          sectionIndex === index ? { ...section, text } : section,
        );
        run(createSetTextsCommand(target, next));
      },

      removeTextSectionAt(index) {
        const texts = get().document.texts ?? [];
        if (index < 0 || index >= texts.length) {
          // Stale index — but an open session on it is stale too:
          // end it rather than strand the canvas on a dead index.
          set({ editingTextIndex: null });
          return;
        }
        run(
          createSetTextsCommand(
            target,
            texts.filter((_, sectionIndex) => sectionIndex !== index),
          ),
        );
        // THE PIN: any list mutation ENDS the session (the index set
        // shifts — a surviving session would address the wrong line).
        set({ editingTextIndex: null });
      },

      placeNoteAt(measureIndex, stringIndex, slotOffset, fret) {
        // The owner's GRID model (Option A + onset timing): a cell
        // resolves by string — an existing onset on the cell's string
        // SELECTS it; a free string at an existing onset STACKS a
        // chord member; anything else INSERTS an onset at the cell.
        // No rests are ever auto-created: empty cells between onsets
        // render as bare staff, and deleting re-times the neighbours
        // (durations derive from the spacing).
        //
        // OWNER ITEM 1 (specs/05 FR-3.2.1): this is NO LONGER the
        // left-click path — clicking is TARGETING (cursorToCell). The
        // menu's insert rows ride here (the measure menu's fret
        // flyout places at the right-clicked cell).
        //
        // OWNER ITEM 2: an insert ACTS — re-show the active-state
        // chrome before the branches (the select branch is a menu-
        // driven act too).
        set({ activeChromeHidden: false });
        const state = get();
        const track = selectedTrack();
        const grid = measureGrid(state.document, track, measureIndex);
        const notes = normalizeOnsets(
          firstVoiceNotes(track.measures[measureIndex]),
          grid,
        );
        const k = slotOffset;
        const atK: number[] = [];
        for (const [index, note] of notes.entries()) {
          if (note.onset === k) {
            atK.push(index);
          }
        }
        if (atK.length > 0) {
          // REST-LEADER EXCLUSION (review round — the rest collision):
          // a rest at the onset is NOT a chord leader. Rests store as
          // {string: 0, fret: -1} and render spanning the measure —
          // stacking a sounding member on a rest's run puts a rest
          // glyph and a fret number in the SAME column (notation
          // corruption), and "selecting" a rest from an insert row is
          // a category error (a rest is not ON a string). Any rest in
          // the run refuses honestly; the insertNoteAtCursor sibling
          // refuses the same condition ('rest-at-onset').
          if (atK.some((index) => isRest(notes[index]))) {
            return;
          }
          const own = atK.find((index) => notes[index].string === stringIndex);
          if (own !== undefined) {
            selectSingle(measureIndex, own);
            return;
          }
          get().addChordMemberAt(measureIndex, atK[0], stringIndex, fret);
          return;
        }
        // The insert branch: the shared planner (planNoteInsertion —
        // one planner, one answer; the span/duration posture lives
        // there, owner item 1's DRY extraction).
        const { next, insertAt } = planNoteInsertion(
          notes,
          grid,
          k,
          stringIndex,
          fret ?? DEFAULT_PLACE_FRET,
        );
        // Graceful refusal: the command guard stays as a backstop, but
        // entry refuses BEFORE it fires (an uncaught RangeError in a
        // menu click reads as a dead button).
        if (!notesSequenceFits(state.document, track, measureIndex, next)) {
          return;
        }
        setMeasureNotes(track.id, measureIndex, next);
        // P5.1: placement keeps its single-select semantics — the
        // placed note becomes THE selection (the multi-set resets).
        selectSingle(measureIndex, insertAt);
      },

      insertNoteAtCursor(fret) {
        // OWNER ITEM 1 (specs/05 FR-3.2.1): the cursor-cell insert —
        // a note of `fret` AT the edit cursor's cell. The menu row
        // that rode it is RETIRED (owner rework: the click moves the
        // cursor, the cell-scope flyout covers the target); the LIVE
        // surface is the digit fast-entry lane (a digit with no
        // selection inserts at the cursor cell). Clicking is
        // targeting; THIS is where a note gets created at the
        // targeted cell. The placeNoteAt gates minus the click's
        // select posture (owner item 1's verbatim: "the likelihood of
        // a zero fret number being the correct value is very low so
        // we'd be changing it as often as it'd be right" — the fret
        // now comes from the digit, never a silent default).
        const state = get();
        const cursor = state.editCursor;
        if (cursor === null) {
          return; // no cursor — honest no-op (the digit does nothing)
        }
        const track = selectedTrack();
        if (
          cursor.measureIndex < 0 ||
          cursor.measureIndex >= track.measures.length
        ) {
          return; // stale cursor — honest no-op
        }
        const grid = measureGrid(state.document, track, cursor.measureIndex);
        if (
          cursor.slotOffset < 0 ||
          cursor.slotOffset >= grid.slotsPerMeasure
        ) {
          return; // out of grid — honest no-op
        }
        // OWNER ITEM 2: the insert ACTS on a valid target — re-show
        // the chrome (the occupancy/capacity refusals below do not
        // un-show it; the user acted on the cursor cell).
        set({ activeChromeHidden: false });
        const notes = normalizeOnsets(
          firstVoiceNotes(track.measures[cursor.measureIndex]),
          grid,
        );
        const k = cursor.slotOffset;
        const atK: number[] = [];
        for (const [index, note] of notes.entries()) {
          if (note.onset === k) {
            atK.push(index);
          }
        }
        if (atK.length > 0) {
          // REST-LEADER EXCLUSION (review round — the rest collision):
          // a rest at the onset is NOT a chord leader and NOT an
          // insertable cell — stacking a sounding member on a rest's
          // run shares one column between the rest glyph and the fret
          // number (notation corruption), and selecting the rest (its
          // stored string is 0) from the insert row is a category
          // error. Any rest in the run refuses honestly; the gate
          // ('rest-at-onset') disables the menu row on the SAME
          // condition — the pre-fix pair disagreed (the !isRest filter
          // left the row enabled over this refusal: the shrug).
          if (atK.some((index) => isRest(notes[index]))) {
            return;
          }
          const own = atK.find(
            (index) => notes[index].string === cursor.stringIndex,
          );
          if (own !== undefined) {
            // Occupied on the cursor's string — HONEST REFUSAL (the
            // menu row disables on this; the guard is the backstop).
            return;
          }
          // Free string at an existing onset: chord member (placeNoteAt's
          // rule 2 — the stack rides the run's onset, carrying the
          // flyout's fret).
          get().addChordMemberAt(
            cursor.measureIndex,
            atK[0],
            cursor.stringIndex,
            fret,
          );
          return;
        }
        // The insert branch: the shared planner + the capacity
        // backstop (placeNoteAt's gates, verbatim).
        const { next, insertAt } = planNoteInsertion(
          notes,
          grid,
          k,
          cursor.stringIndex,
          fret,
        );
        if (
          !notesSequenceFits(state.document, track, cursor.measureIndex, next)
        ) {
          return; // capacity backstop — honest refusal
        }
        setMeasureNotes(track.id, cursor.measureIndex, next);
        // The inserted note becomes THE selection (placeNoteAt's
        // posture — and cursor-consistent: the note now sits ON the
        // cursor cell, so the follow-the-cursor rule is satisfied).
        selectSingle(cursor.measureIndex, insertAt);
      },

      setSelectedNoteDuration(duration) {
        if (!canSetSelectedNoteDurationFor(get(), duration)) {
          return; // overflow refused — the menu disables the row when it knows
        }
        const track = selectedTrack();
        const keys = get().selectionKeys;
        if (keys.length === 0) {
          return;
        }
        // P5.1: the change applies to EVERY selected note's run (the
        // gate above proved each selected note's available span
        // first — per-note refusal). Onset model (owner review: the
        // duration picker must visibly change the SELECTED notes):
        // spans derive from onsets; the old implementation matched
        // `note.onset === onset` with an undefined onset on legacy
        // (never-normalized) documents, which stamped the duration
        // onto EVERY unnormalized note — the "flag on the neighbour"
        // bug. Chord stacks share one onset, so a run changes as one
        // (existing semantics); multi-measure selections compose into
        // ONE undoable entry.
        const byMeasure = new Map<number, number[]>();
        for (const key of keys) {
          const indexes = byMeasure.get(key.measureIndex) ?? [];
          indexes.push(key.noteIndex);
          byMeasure.set(key.measureIndex, indexes);
        }
        const commands: Command[] = [];
        for (const [measureIndex, noteIndexes] of byMeasure) {
          if (measureIndex < 0 || measureIndex >= track.measures.length) {
            continue; // stale key — honest skip
          }
          const grid = measureGrid(get().document, track, measureIndex);
          const notes = normalizeOnsets(
            firstVoiceNotes(track.measures[measureIndex]),
            grid,
          );
          const runIndexes = new Set<number>();
          let stamped = false;
          for (const noteIndex of noteIndexes) {
            const selected = notes[noteIndex];
            if (selected === undefined || selected.onset === undefined) {
              continue; // stale key — honest skip
            }
            // Owner review: timing changes NEVER move notes — the
            // change lands on the run IN PLACE; shrinking leaves a
            // hole before the next onset, growing is gated by
            // canSet…For (available span).
            for (const index of runAtOnset(notes, selected.onset)) {
              runIndexes.add(index);
            }
            stamped = true;
          }
          if (!stamped) {
            continue;
          }
          const next = notes.map((note, index) =>
            runIndexes.has(index) ? { ...note, duration } : note,
          );
          commands.push(
            createSetMeasureNotesCommand(target, track.id, measureIndex, next),
          );
        }
        if (commands.length === 0) {
          return; // every key stale — honest no-op, no undo entry
        }
        run(composeCommands(commands));
      },

      addChordMemberAt(measureIndex, groupNoteIndex, stringIndex, fret) {
        const track = selectedTrack();
        const grid = measureGrid(get().document, track, measureIndex);
        const notes = normalizeOnsets(
          firstVoiceNotes(track.measures[measureIndex]),
          grid,
        );
        const target = notes[groupNoteIndex];
        if (!target || target.onset === undefined) {
          return;
        }
        const run = runAtOnset(notes, target.onset);
        const own = run.find((index) => notes[index].string === stringIndex);
        if (own !== undefined) {
          selectSingle(measureIndex, own);
          return;
        }
        const member: Note = {
          string: stringIndex,
          // OWNER ITEM 1 follow-through: the insert rows pass the
          // flyout's fret, so a stacked member carries it (the old
          // click path passes nothing — the open-string default).
          fret: fret ?? DEFAULT_PLACE_FRET,
          duration: target.duration,
          chordMember: true,
          onset: target.onset,
        };
        const last = run[run.length - 1];
        const next = deriveDurations(
          [...notes.slice(0, last + 1), member, ...notes.slice(last + 1)],
          grid,
        );
        setMeasureNotes(track.id, measureIndex, next);
        selectSingle(measureIndex, last + 1);
      },

      setSelectedNoteFret(fret) {
        // OWNER ITEM 2: a number ACTS — re-show the active-state
        // chrome before the edit (the fret digit / the menu's
        // set-fret rows ride here). The re-show stands even on a
        // refusal (the user acted on the selection — the
        // insertNoteAtCursor precedent).
        set({ activeChromeHidden: false });
        const track = selectedTrack();
        const selection = get().selection;
        if (!selection) {
          return;
        }
        // REST REFUSAL (the digit-entry ticket — specs/06 follow-up
        // from review round 2770402): a rest is NOT a sounding note
        // — a digit on a SELECTED rest does NOTHING: no command
        // fires, canUndo stays false, the fret stays -1. The old
        // behavior silently converted the rest into a sounding note
        // (the "silent shrug" the ticket recorded). The note menu's
        // fret row STATES the condition (menuItems' rest guard —
        // the communicated surface); the keys are silent by nature.
        // The touch fret pad shares this action, so it shares the
        // refusal (routeDigitEntry's one routing answer).
        const measure = track.measures[selection.measureIndex];
        const selected =
          measure === undefined
            ? undefined
            : firstVoiceNotes(measure)[selection.noteIndex];
        if (selected !== undefined && isRest(selected)) {
          return;
        }
        run(
          createSetNoteFretCommand(
            target,
            track.id,
            selection.measureIndex,
            selection.noteIndex,
            fret,
          ),
        );
      },

      setSelectedNoteTechnique(effect) {
        const track = selectedTrack();
        const selection = get().selection;
        if (!selection) {
          return;
        }
        run(
          createSetNoteEffectCommand(
            target,
            track.id,
            selection.measureIndex,
            selection.noteIndex,
            effect ?? undefined,
          ),
        );
      },

      insertRestAt(measureIndex, slotOffset) {
        // P5.9 explicit rests + the OWNER REPORT fix (the dense-song
        // census: every cell sits inside some note's span, so the old
        // covered-cell refusal left this row dead EVERYWHERE except
        // empty measures) + the OWNER SEMANTICS fix (rests follow the
        // notes logic: covering-run truncation applies to EVERY
        // element kind). The PLANNER (planRestInsertion) is the ONE
        // source for BOTH cell kinds: a FREE cell fills [k,
        // nextOnset/measure end) with the restsForWidth run
        // (unchanged); a COVERED cell TRUNCATES the covering run at k
        // — a NOTE's run (all chord members sharing its onset) OR a
        // covering REST (rests never stack, so its run is itself) —
        // the explicit duration edit under the in-place contract — and
        // still inserts the rest AT k. A truncation width no single
        // duration represents leaves the residue a BARE hole (owner
        // rule: holes render bare, never auto-rests). Truncate + rest
        // land in ONE undoable command (the composeCommands posture):
        // createSetMeasureNotesCommand snapshots the pre-edit
        // sequence, so ONE undo restores the covering element's
        // duration byte-exact. The refusals (occupied-onset /
        // no-room / unrepresentable-span) are the gate's
        // restInsertBlockFor conditions — the row and the action read
        // the same planner; the old 'rest-at-cell' refusal is DEAD
        // (superseded by truncation). OWNER ITEM 2: the insert family
        // ACTS — re-show the chrome.
        set({ activeChromeHidden: false });
        const state = get();
        const track = selectedTrack();
        if (measureIndex < 0 || measureIndex >= track.measures.length) {
          return;
        }
        const grid = measureGrid(state.document, track, measureIndex);
        if (
          !Number.isInteger(slotOffset) ||
          slotOffset < 0 ||
          slotOffset >= grid.slotsPerMeasure
        ) {
          return;
        }
        const notes = normalizeOnsets(
          firstVoiceNotes(track.measures[measureIndex]),
          grid,
        );
        const outcome = planRestInsertion(notes, grid, slotOffset);
        if ('refusal' in outcome) {
          return; // the gate states the same condition — honest no-op
        }
        const { next, insertAt } = outcome.plan;
        if (!notesSequenceFits(state.document, track, measureIndex, next)) {
          return;
        }
        setMeasureNotes(track.id, measureIndex, next);
        // Placement semantics (P5.1): the inserted element becomes
        // THE selection — the run's head rest (it is a notated
        // element; the selection stays a single cell).
        selectSingle(measureIndex, insertAt);
      },

      tieSelectedNote() {
        const state = get();
        const selection = state.selection;
        if (selection === null || !canTieSelectedNoteForwardFor(state)) {
          return; // entry refuses before the command fires
        }
        const track = selectedTrack();
        run(
          createTieForwardCommand(
            target,
            track.id,
            selection.measureIndex,
            selection.noteIndex,
          ),
        );
      },

      untieSelectedNote() {
        const state = get();
        const track = selectedTrack();
        const selection = state.selection;
        if (
          selection === null ||
          selection.measureIndex < 0 ||
          selection.measureIndex >= track.measures.length
        ) {
          return;
        }
        const notes = firstVoiceNotes(track.measures[selection.measureIndex]);
        const note = notes[selection.noteIndex];
        if (note === undefined || note.tie === undefined) {
          return; // the menu condition-disables; backstop for stale clicks
        }
        run(
          createRemoveTieCommand(
            target,
            track.id,
            selection.measureIndex,
            selection.noteIndex,
          ),
        );
      },

      insertChordAt(measureIndex, position, symbol) {
        const state = get();
        const track = selectedTrack();
        // The chord joins the VISIBLE track's chord line (TablEdit
        // parity — chords are entered on the track being edited;
        // FR-11.1 "available on any instrument track" = any track can
        // carry one, each on its own line). Song-wide chords (no
        // trackId) stay a hand-edited/legacy shape (§18b).
        const chord: ChordEvent = {
          measureIndex,
          position,
          symbol,
          trackId: track.id,
        };
        run(
          createSetChordsCommand(target, [
            ...(state.document.chords ?? []),
            chord,
          ]),
        );
        // An insertion consumes the armed library symbol (the click
        // that armed it has now placed it).
        if (get().armedChordSymbol !== null) {
          set({ armedChordSymbol: null });
        }
      },

      updateChordAt(measureIndex, position, symbol) {
        const state = get();
        const track = selectedTrack();
        const existing = chordAtFor(state, track.id, measureIndex, position);
        if (existing === null) {
          return; // no chord here — the menu row is condition-disabled
        }
        const next = (state.document.chords ?? []).map((chord) =>
          chord === existing ? { ...chord, symbol } : chord,
        );
        run(createSetChordsCommand(target, next));
      },

      removeChordAt(measureIndex, position) {
        const state = get();
        const track = selectedTrack();
        const existing = chordAtFor(state, track.id, measureIndex, position);
        if (existing === null) {
          return;
        }
        const next = (state.document.chords ?? []).filter(
          (chord) => chord !== existing,
        );
        run(createSetChordsCommand(target, next));
      },

      armChordSymbol(symbol) {
        set({ armedChordSymbol: symbol });
      },

      deleteSelectedNote() {
        // OWNER RULE: delete removes the selected entries and NOTHING
        // else — no rest appears and the right-hand notes keep their
        // onsets: each freed gap is absorbed by TIMING (the note
        // preceding it sustains across the freed cells), never by a
        // rest and never by a left-pull. P5.1 generalizes the rule to
        // the whole multi-selection: every selected note goes in ONE
        // undoable command (however many measures the selection
        // spans), and each maximal contiguous run of deleted notes
        // frees its cells as one gap.
        const track = selectedTrack();
        const keys = get().selectionKeys;
        if (keys.length === 0) {
          return;
        }
        const deletedByMeasure = new Map<number, Set<number>>();
        for (const key of keys) {
          const indexes =
            deletedByMeasure.get(key.measureIndex) ?? new Set<number>();
          indexes.add(key.noteIndex);
          deletedByMeasure.set(key.measureIndex, indexes);
        }
        // The fallback anchor: the first LIVE key in canonical order
        // (a stale key never decides the post-delete selection).
        const firstLiveKey = keys.find((key) => {
          const measure = track.measures[key.measureIndex];
          return (
            measure !== undefined &&
            firstVoiceNotes(measure)[key.noteIndex] !== undefined
          );
        });
        const commands: Command[] = [];
        let fallbackKey: NoteKey | null = null;
        for (const [measureIndex, deletedIndexes] of deletedByMeasure) {
          if (measureIndex < 0 || measureIndex >= track.measures.length) {
            continue; // stale key — honest skip
          }
          const grid = measureGrid(get().document, track, measureIndex);
          const notes = normalizeOnsets(
            firstVoiceNotes(track.measures[measureIndex]),
            grid,
          );
          const liveIndexes = [...deletedIndexes]
            .sort((a, b) => a - b)
            .filter((index) => notes[index] !== undefined);
          if (liveIndexes.length === 0) {
            continue;
          }
          const deletedSet = new Set(liveIndexes);
          const next = notes.filter((_note, index) => !deletedSet.has(index));
          // OWNER RULE (re-time), generalized: each maximal
          // contiguous run of deleted notes frees its cells, and the
          // last SURVIVING note before the run sustains across them
          // (the single-note rule's search — onset < the deleted
          // onset, chord members excluded). Onsets right of the
          // deletion never move; a chord member's deletion frees no
          // time, so its stretch is a no-op.
          for (const gapRun of contiguousRuns(liveIndexes)) {
            const runOnset = notes[gapRun[0]].onset as number;
            let stretchTarget = -1;
            for (const [index, note] of next.entries()) {
              if (
                (note.onset as number) < runOnset &&
                note.chordMember !== true
              ) {
                stretchTarget = index;
              }
            }
            if (stretchTarget < 0) {
              continue;
            }
            const targetOnset = next[stretchTarget].onset as number;
            const following = next
              .slice(stretchTarget + 1)
              .find((note) => (note.onset as number) > targetOnset);
            const span =
              (following !== undefined
                ? (following.onset as number)
                : grid.slotsPerMeasure) - targetOnset;
            // REST-LANE POSTURE (P5.11 folded micro-fix, N1 review):
            // stretch to the LARGEST representable width <= the freed
            // span; the residue stays BARE. The old code skipped the
            // stretch entirely on unrepresentable spans — the freed
            // cells stayed bare AND the neighbour never stretched (the
            // delete re-timed nothing, silently). largestRepresentableUnder
            // is the exact fit when the span IS representable (same
            // candidate set + tie order as the old durationForWidth —
            // the representable-span behavior is untouched).
            const stretched = largestRepresentableUnder(span, grid);
            next[stretchTarget] = {
              ...next[stretchTarget],
              duration: stretched,
            };
          }
          // The post-delete selection (P5.1 generalization of the
          // previous-note fallback): walk backwards from the first
          // live deleted note's position in ITS measure for the last
          // survivor — its index in the shrunken sequence is the new
          // selection (a single delete reproduces the old
          // noteIndex-1 clamp exactly).
          if (
            fallbackKey === null &&
            firstLiveKey !== undefined &&
            measureIndex === firstLiveKey.measureIndex
          ) {
            let survivor = -1;
            for (
              let index = firstLiveKey.noteIndex - 1;
              index >= 0;
              index -= 1
            ) {
              if (!deletedSet.has(index)) {
                survivor = index;
                break;
              }
            }
            if (survivor >= 0) {
              const removedBefore = liveIndexes.filter(
                (index) => index < survivor,
              ).length;
              fallbackKey = noteKey(
                track.id,
                measureIndex,
                survivor - removedBefore,
              );
            }
          }
          commands.push(
            createSetMeasureNotesCommand(target, track.id, measureIndex, next),
          );
        }
        if (commands.length === 0) {
          return; // every key stale — honest no-op, no undo entry
        }
        // ONE undoable entry for the whole delete (multi-measure
        // selections compose; a single measure wraps the plain
        // command — same undo semantics either way).
        run(composeCommands(commands));
        set({
          selectionKeys: fallbackKey === null ? [] : [fallbackKey],
          selectionAnchor: fallbackKey,
          selection: primaryOf(fallbackKey === null ? [] : [fallbackKey]),
        });
      },

      copySelection() {
        const track = selectedTrack();
        const keys = get().selectionKeys;
        if (keys.length === 0) {
          return;
        }
        // P5.1: copy takes EVERY selected note (canonical order) —
        // cut = copy + delete must not lose more than it copies
        // (delete removes the whole selection). Single selection is
        // the unchanged one-note copy; the paste planner already
        // handles multi-note clipboards (it mints sequential
        // onsets from the paste point).
        const notes: Note[] = [];
        for (const key of keys) {
          const measure = track.measures[key.measureIndex];
          if (measure === undefined) {
            continue; // stale key — honest skip
          }
          const note = firstVoiceNotes(measure)[key.noteIndex];
          if (note === undefined) {
            continue;
          }
          notes.push(cloneNote(note));
        }
        if (notes.length === 0) {
          return;
        }
        set({
          clipboard: {
            notes,
            sourceTrackId: track.id,
          },
        });
      },

      cutSelection() {
        get().copySelection();
        get().deleteSelectedNote();
      },

      pasteAtSelection() {
        const state = get();
        // P5.2: the planner IS the contract — the menu's enablement
        // gate (canPasteIntoSelectionFor) and this action share it,
        // so a row the menu enables can never no-op here, and a
        // refused paste never touches the document.
        const plan = pastePlanForSelection(state);
        const selection = state.selection;
        if (!plan || !selection) {
          return; // honest no-op (the menu disables the row when it knows)
        }
        const track = selectedTrack();
        const grid = measureGrid(state.document, track, selection.measureIndex);
        // derive is a no-op by the plan's span proof (every stored
        // duration fits its span) — kept so the action's derive
        // contract survives any future derive policy change.
        setMeasureNotes(
          track.id,
          selection.measureIndex,
          deriveDurations(plan.notes, grid),
        );
        // P5.1: paste keeps its single-position contract — the
        // selection lands past the pasted run (single-select; the
        // multi-set resets). Multi-note paste PLANNING arrives with
        // the clipboard lane, not here.
        selectSingle(
          selection.measureIndex,
          selection.noteIndex + plan.pastedCount,
        );
      },

      pasteIntoMeasureEnd(measureIndex) {
        const state = get();
        // P5.2: same shared-planner contract as pasteAtSelection.
        const plan = pastePlanForMeasureEnd(state, measureIndex);
        if (!plan) {
          return; // honest no-op (the menu disables the row when it knows)
        }
        const track = selectedTrack();
        const grid = measureGrid(state.document, track, measureIndex);
        setMeasureNotes(
          track.id,
          measureIndex,
          deriveDurations(plan.notes, grid),
        );
      },

      insertMeasureAt(measureIndex) {
        insertMeasureAtImpl(measureIndex);
      },

      insertMeasureBeforeSelection() {
        const track = selectedTrack();
        const selection = get().selection;
        // No selection → append (judgment call; the toolbar has no
        // positional anchor).
        insertMeasureAtImpl(
          selection ? selection.measureIndex : track.measures.length,
        );
      },

      insertMeasureAfterSelection() {
        const track = selectedTrack();
        const selection = get().selection;
        insertMeasureAtImpl(
          selection ? selection.measureIndex + 1 : track.measures.length,
        );
      },

      deleteMeasureAt(measureIndex) {
        const track = selectedTrack();
        if (track.measures.length <= 1) {
          // Guard mirrors the command's song-wide RangeError (under
          // the uniform-grid invariant the selected track's count IS
          // the song's); the UI disables the row on the same bound.
          return;
        }
        // SONG-WIDE (P3.4 review — §19c): the measure goes from EVERY
        // track that holds it; the selection logic below stays because
        // the selected track is one of them.
        run(createDeleteMeasureCommand(target, measureIndex));
        // P5.1: the multi-set rides the same surgery — keys inside the
        // deleted measure drop, keys after it shift left, and the
        // anchor follows the fallback rule. P5.6: the cursor rides it
        // too (inside the deleted measure it drops; after it, left).
        const state = get();
        const editCursor = cursorAfterMeasureDelete(
          state.editCursor,
          measureIndex,
        );
        if (state.selectionKeys.length === 0) {
          set({ editCursor });
          return;
        }
        const keys = state.selectionKeys
          .filter((key) => key.measureIndex !== measureIndex)
          .map((key) =>
            key.measureIndex > measureIndex
              ? { ...key, measureIndex: key.measureIndex - 1 }
              : key,
          );
        const anchor =
          state.selectionAnchor === null ||
          state.selectionAnchor.measureIndex === measureIndex
            ? null
            : state.selectionAnchor.measureIndex > measureIndex
              ? {
                  ...state.selectionAnchor,
                  measureIndex: state.selectionAnchor.measureIndex - 1,
                }
              : state.selectionAnchor;
        set({
          selectionKeys: keys,
          selectionAnchor: anchorWithFallback(keys, anchor),
          selection: primaryOf(keys),
          editCursor,
        });
      },

      undo() {
        if (!history.undo()) {
          return;
        }
        set({ canUndo: history.canUndo, canRedo: history.canRedo });
        // Sanitize the selection AND the selected track against the
        // restored document (judgment call — see module doc; the
        // track fallback covers undoing a remove-track, P3.4).
        const state = get();
        const selectedTrackId = state.document.tracks.some(
          (t) => t.id === state.selectedTrackId,
        )
          ? state.selectedTrackId
          : state.document.tracks[0].id;
        const track = findTrackById(state.document, selectedTrackId);
        if (selectedTrackId !== state.selectedTrackId) {
          // The selected track vanished: the selection does not
          // survive the fallback (P3.4). P5.6: the cursor goes too.
          // P5.12: the inline text session goes too.
          set({
            selectedTrackId,
            selectionKeys: [],
            selectionAnchor: null,
            selection: null,
            editCursor: null,
            // OWNER ITEM 2 family: the track-vanished fallback is a
            // track switch — the chrome's hide state goes too.
            activeChromeHidden: false,
            selectionRangeGestureActive: false,
            editingTextIndex: null,
          });
          return;
        }
        // P5.1: the whole key set sanitizes against the restored
        // document (per-key sanitize + canonical order + dedup); the
        // anchor follows the fallback rule. P5.6: the cursor rides
        // the same contract (sanitizeEditCursor). P5.12: the session
        // contract rides too — undo IS a mutation (the restored list
        // may re-shape the indices a surviving session would address).
        const keys = sanitizeSelectionKeys(track, state.selectionKeys);
        const anchor =
          state.selectionAnchor === null
            ? null
            : sanitizeNoteKey(track, state.selectionAnchor);
        set({
          selectedTrackId,
          selectionKeys: keys,
          selectionAnchor: anchorWithFallback(keys, anchor),
          selection: primaryOf(keys),
          editCursor:
            state.editCursor === null
              ? null
              : sanitizeEditCursor(state.document, track, state.editCursor),
          editingTextIndex: null,
        });
      },

      redo() {
        if (!history.redo()) {
          return;
        }
        set({ canUndo: history.canUndo, canRedo: history.canRedo });
        const state = get();
        const selectedTrackId = state.document.tracks.some(
          (t) => t.id === state.selectedTrackId,
        )
          ? state.selectedTrackId
          : state.document.tracks[0].id;
        const track = findTrackById(state.document, selectedTrackId);
        if (selectedTrackId !== state.selectedTrackId) {
          set({
            selectedTrackId,
            selectionKeys: [],
            selectionAnchor: null,
            selection: null,
            editCursor: null,
            // OWNER ITEM 2 family: the track-vanished fallback is a
            // track switch — the chrome's hide state goes too.
            activeChromeHidden: false,
            selectionRangeGestureActive: false,
            // P5.12: the inline text session is track-switch state.
            editingTextIndex: null,
          });
          return;
        }
        const keys = sanitizeSelectionKeys(track, state.selectionKeys);
        const anchor =
          state.selectionAnchor === null
            ? null
            : sanitizeNoteKey(track, state.selectionAnchor);
        set({
          selectedTrackId,
          selectionKeys: keys,
          selectionAnchor: anchorWithFallback(keys, anchor),
          selection: primaryOf(keys),
          editCursor:
            state.editCursor === null
              ? null
              : sanitizeEditCursor(state.document, track, state.editCursor),
          // P5.12 session contract: redo is a mutation too — the
          // replayed command may re-shape the indices.
          editingTextIndex: null,
        });
      },
    };
  });
}

/** The app-wide singleton store (tests build their own via
 *  {@link createEditorStore}). Vanilla store — components consume it
 *  through the useEditorStore hook in ./useEditorStore.ts. */
export const editorStore = createEditorStore();

export type EditorStore = ReturnType<typeof createEditorStore>;

// --- Pure selectors for the chrome (keep enable/disable logic out of JSX) ---

export function selectedTrackOf(state: EditorState): Track {
  return findTrackById(state.document, state.selectedTrackId);
}

/** The currently selected note, or null when nothing is selected.
 *
 *  Precondition — deliberately loud (chunk-3 review): `selection` is
 *  sanitized against the document on every structural edit (undo/redo,
 *  measure insert/delete, placement), so the measure lookup below is
 *  always in range. A future path that breaks the invariant gets a
 *  TypeError out of firstVoiceNotes instead of a silent null that
 *  would hide the bug. The `?.` that used to sit after
 *  firstVoiceNotes() was dead code — it returns an array, never
 *  nullish. */
export function selectedNoteOf(state: EditorState): Note | null {
  const selection = state.selection;
  if (!selection) {
    return null;
  }
  const track = selectedTrackOf(state);
  return (
    firstVoiceNotes(track.measures[selection.measureIndex])[
      selection.noteIndex
    ] ?? null
  );
}

export function currentZoom(state: EditorState): number {
  return ZOOM_STEPS[state.zoomIndex];
}

export function currentTempoBpm(state: EditorState): number {
  return state.document.tempo[0]?.bpm ?? TEMPO_RESET_BPM;
}

/** The chord at a position on the given track (P3.3: menu enablement +
 *  dialog pre-fill).
 *
 *  Targeting: the FIRST event matching (measureIndex, position) that
 *  belongs to the track — trackId match, or song-wide (trackId absent,
 *  §18b). Deterministic: document order. */
export function chordAtFor(
  state: EditorState,
  trackId: string,
  measureIndex: number,
  position: number,
): ChordEvent | null {
  return (
    state.document.chords?.find(
      (chord) =>
        chord.measureIndex === measureIndex &&
        chord.position === position &&
        (chord.trackId === undefined || chord.trackId === trackId),
    ) ?? null
  );
}

// --- P3.4 pure selectors (track management + song structure) ----------

/**
 * Migration-prompt data for an instrument/preset change (FR-8.4.2).
 *
 * The prompt fires ONLY when notes are at risk: fretted notes whose
 * string index no longer exists on the target instrument (the target
 * has fewer strings). Same-or-more strings = no prompt — frets stay
 * as written (the positional posture; FR-3.3.3's withdrawn transpose
 * rationale rejects pitch-preserving remapping as a product concept).
 *
 * Rests never count (a rest's string value is ignored, 03). The
 * orphan boundary mirrors createSetTrackInstrumentCommand's throw
 * EXACTLY (string < 0 || string >= nextStringCount — P3.4 review: the
 * selector used to count only the upper bound while the command also
 * threw on negative strings; a corrupt negative-string note would
 * skip the prompt and then blow up the command).
 */
export function instrumentChangeImpact(
  state: EditorState,
  trackId: string,
  nextStringCount: number,
): { readonly orphanedNotes: number; readonly needsPrompt: boolean } {
  const track = findTrackById(state.document, trackId);
  let orphanedNotes = 0;
  for (const measure of track.measures) {
    for (const note of firstVoiceNotes(measure)) {
      if (
        !isRest(note) &&
        (note.string < 0 || note.string >= nextStringCount)
      ) {
        orphanedNotes += 1;
      }
    }
  }
  return { orphanedNotes, needsPrompt: orphanedNotes > 0 };
}

/**
 * The registry preset whose tuning matches a track's tuning EXACTLY
 * (string-for-string, in order) — the tuning dropdown's current-value
 * lookup. Imported/custom tunings match nothing (null → the UI shows
 * a "Custom" option; FR-8.1.3's editor is not yet scheduled — P3.6
 * shipped without it, 06 delta reported at the P3 gate).
 */
export function findPresetIdForTuning(
  instrumentId: string,
  tuning: { readonly strings: readonly number[] },
): string | null {
  const definition = getInstrumentDefinition(instrumentId);
  if (!definition) {
    return null;
  }
  const match = definition.presets.find(
    (preset) =>
      preset.tuning.strings.length === tuning.strings.length &&
      preset.tuning.strings.every(
        (pitch, index) => pitch === tuning.strings[index],
      ),
  );
  return match?.id ?? null;
}

/** The time-signature change event anchored exactly at a measure
 *  (menu enablement: the remove row; dialog pre-fill). Null = the
 *  measure's signature comes from an earlier event or the default. */
export function timeSignatureChangeAt(
  state: EditorState,
  measureIndex: number,
): TimeSignature | null {
  return (
    state.document.timeSignatures.find(
      (event) => event.measureIndex === measureIndex,
    ) ?? null
  );
}

/**
 * The index (into document.texts) of the FIRST text section anchored
 * exactly at a measure — the P5.12 menu rows' target (the §18e
 * first-wins precedent: edit/remove of a duplicated anchor always
 * hits the first). Null = no measure-anchored line here (the rows
 * condition-disable; the UNPOSITIONED carry lines are click-only —
 * recorded §21: they address no measure, so the measure menu cannot
 * reach them).
 */
export function firstTextSectionIndexAtMeasure(
  state: EditorState,
  measureIndex: number,
): number | null {
  const texts = state.document.texts;
  if (texts === undefined) {
    return null;
  }
  const index = texts.findIndex(
    (section) => section.measureIndex === measureIndex,
  );
  return index === -1 ? null : index;
}

/** The key-signature event anchored exactly at a measure (dialog
 *  pre-fill). Null = the measure's key comes from an earlier event
 *  (see {@link effectiveKeyAt}) or no key is set. */
export function keySignatureEventAt(
  state: EditorState,
  measureIndex: number,
): KeySignature | null {
  return (
    state.document.keySignatures?.find(
      (event) => event.measureIndex === measureIndex,
    ) ?? null
  );
}

/** The effective key at a measure: the LAST key event at or before it
 *  (the same authoritative-source rule as the layout engine's time
 *  signatures — 03 v0.25). Null = no key set (FR-3.1.2). */
export function effectiveKeyAt(
  state: EditorState,
  measureIndex: number,
): string | null {
  let current: string | null = null;
  for (const event of [...(state.document.keySignatures ?? [])].sort(
    (a, b) => a.measureIndex - b.measureIndex,
  )) {
    if (event.measureIndex <= measureIndex) {
      current = event.key;
    }
  }
  return current;
}
