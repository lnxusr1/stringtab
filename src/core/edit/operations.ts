/**
 * Document editing commands (P1.7; FR-3.3.1–2, UR-1..3; P3.4 track
 * management + song structure, FR-5.x/FR-8.4.x/FR-3.1.2).
 *
 * Command factories for the editing operations: insert/delete
 * measure, replace a measure's note sequence (note placement,
 * duration changes, cut/paste all reduce to this), set the initial
 * tempo (FR-12.2.1 status-bar stepper), and — P3.4 — the track and
 * song-structure operations: add/remove/rename/copy track (FR-5.1,
 * FR-5.2), per-track instrument change with note migration
 * (FR-8.4.2), and the song-wide time-signature/key-signature change
 * event lists (FR-3.1.2 mid-song completion).
 *
 * Every command mutates through a {@link DocumentEditTarget} — a plain
 * get/set pair the app layer binds to its store (02 §State). The core
 * stays framework-agnostic: no Zustand, no DOM.
 *
 * Semantics notes (documented judgment calls):
 *  - Commands are created immediately before execution by the store;
 *    `do()`/`undo()` are inverse transforms of each other and assume
 *    linear undo/redo ordering (standard for the command pattern).
 *  - **Measure insert/delete are SONG-WIDE** (P3.4 review decision —
 *    recorded in tef-format-notes §19c): the grid is the song's, not
 *    any one track's. Both operations apply to EVERY track (TablEdit
 *    parity, the corpus "every track carries the full song-level
 *    measure list" invariant, and the serializer's "the TEF measures
 *    block is song-level (all tracks must agree)" contract — per-track
 *    measure ops could produce a document that fails export). The
 *    measure-anchored document-level events (tempo, time signatures,
 *    keys, chords) shift with the operation — see
 *    {@link remapOnMeasureInsert}/{@link remapOnMeasureDelete} for the
 *    exact rules and the documented M=0 edge. Song-wide ops keep the
 *    uniform-grid invariant: from equal measure counts they stay equal.
 *  - A track must keep at least one measure: deleting a measure any
 *    track would be emptied by throws (an empty track breaks layout
 *    invariants downstream; under the uniform grid that is the whole
 *    song's last measure).
 *  - A song must keep at least one track (validate.ts enforces the
 *    same bound): removing the last track throws.
 */

import type { Command } from './command';
import {
  chordGridPositionsPerMeasure,
  computeSlotGrid,
  noteWidthInSlots,
  resolveMeasureTimeSignatures,
  type SlotGrid,
} from '../layout/grid';
import {
  isBendMagnitudeValue,
  isNoteEffectType,
  type NoteDuration,
  type NoteEffect,
} from '../model/duration';
import { REST_FRET, isRest } from '../model/notes';
import { MAX_REPEAT_COUNT } from '../model/repeats';
import type {
  ChordEvent,
  FrettedInstrumentRef,
  KeySignature,
  Measure,
  Note,
  NoteTie,
  RepeatMarker,
  TabDocument,
  TextSection,
  TimeSignature,
  Track,
} from '../model/types';
import { isValidChordSymbol } from '../chords/symbol';

/** Tolerance matching the layout engine's overfull guard (float
 *  accumulation on triplet/dotted slot widths). */
const SLOT_EPSILON = 1e-9;

/** Track-name bound (P3.4; judgment call — 05 pins no length). TEF
 *  track names are short NUL-terminated strings (the corpus tops out
 *  well under 30 chars); 64 keeps the sidebar usable and the file
 *  tidy without constraining real names. validate.ts stays the
 *  structural authority (non-empty); this is the UI/entry bound. */
export const TRACK_NAME_MAX_LENGTH = 64;

// ---------------------------------------------------------------------------
// Measure-anchored document-event remapping (P3.4; the P1 module doc's
// deferred "event-index remapping is a P3 concern when mid-song changes
// (FR-3.1.2) land" — mid-song changes landed HERE, so measure
// operations now keep the event lists anchored to the right measures).
// ---------------------------------------------------------------------------

/**
 * Remap one measure-anchored event index across a measure INSERT at
 * `measureIndex`.
 *
 * Rules (documented judgment calls):
 *  - The initial event (measureIndex 0) NEVER moves — it anchors the
 *    song's opening signature/tempo, and the serializer requires the
 *    first time-signature event at measure 0. Inserting a measure
 *    before it leaves the opening unchanged.
 *  - Every event from the insertion point onward shifts right: the
 *    change keeps governing the same musical measure.
 */
export function remapOnMeasureInsert(
  measureIndex: number,
): (eventMeasureIndex: number) => number {
  return (m: number): number => (m === 0 ? 0 : m >= measureIndex ? m + 1 : m);
}

/**
 * Remap one measure-anchored event index across a measure DELETE at
 * `measureIndex` (the shift half — the delete command additionally
 * DROPS events anchored exactly at the deleted measure, see
 * createDeleteMeasureCommand).
 *
 * Events beyond the deleted measure shift left (the change keeps
 * governing the same musical measure); events before it stay.
 *
 * The delete is SONG-WIDE (the measure is removed from every track
 * that holds it), so an at-M drop is never cross-track data loss:
 * the anchor measure is gone from EVERY track, and the dropped events
 * ride the undo capture wholesale.
 */
export function remapOnMeasureDelete(
  measureIndex: number,
): (eventMeasureIndex: number) => number {
  return (m: number): number => (m > measureIndex ? m - 1 : m);
}

/** Apply an index remap to one measure-anchored event list. */
function remapEventList<T extends { measureIndex: number }>(
  events: readonly T[],
  remap: (measureIndex: number) => number,
): T[] {
  return events.map((event) => ({
    ...event,
    measureIndex: remap(event.measureIndex),
  }));
}

/** The document with every measure-anchored event list remapped.
 *  Optional lists stay absent when absent (the 03 optional shapes). */
function withRemappedDocumentEvents(
  document: TabDocument,
  remap: (measureIndex: number) => number,
): TabDocument {
  return {
    ...document,
    tempo: remapEventList(document.tempo, remap),
    timeSignatures: remapEventList(document.timeSignatures, remap),
    ...(document.keySignatures !== undefined
      ? {
          keySignatures: remapEventList(
            document.keySignatures,
            remap,
          ) as readonly KeySignature[],
        }
      : {}),
    ...(document.chords !== undefined
      ? {
          chords: remapEventList(
            document.chords,
            remap,
          ) as readonly ChordEvent[],
        }
      : {}),
    // P5.11: repeat markers are measure-anchored document events like
    // the lists above — a mid-song measure insert/delete shifts them
    // (the same song-wide remap; the delete command drops markers at
    // the deleted measure via the shift half + the drop capture).
    ...(document.repeats !== undefined
      ? {
          repeats: remapEventList(
            document.repeats,
            remap,
          ) as readonly RepeatMarker[],
        }
      : {}),
    // P5.12: measure-anchored text sections ride the same remap —
    // with ONE twist: the anchor is OPTIONAL (the v2 carry's shape
    // carries no position bytes, §18f). An UNPOSITIONED section has
    // no anchor to shift (it stacks above the first system wherever
    // the song grows); a remapEventList-style walk would mint an
    // anchor that was never there (the clean-room rule: never invent
    // positions).
    ...(document.texts !== undefined
      ? {
          texts: document.texts.map((section) =>
            section.measureIndex === undefined
              ? section
              : { ...section, measureIndex: remap(section.measureIndex) },
          ),
        }
      : {}),
  };
}

/** Validate a measure index against the document-level event bound:
 *  the MAXIMUM measure count across tracks (03: document-level events
 *  span the whole song; validate.ts's upper-bound rule). */
function documentMeasureCount(document: TabDocument): number {
  return document.tracks.reduce(
    (max, track) => Math.max(max, track.measures.length),
    0,
  );
}

/** Validate one document-level event index (shared by the ts/key
 *  commands; the bounds mirror validate.ts). */
function requireDocumentEventMeasureIndex(
  document: TabDocument,
  measureIndex: number,
  commandName: string,
): void {
  const max = documentMeasureCount(document);
  if (
    !Number.isInteger(measureIndex) ||
    measureIndex < 0 ||
    measureIndex >= max
  ) {
    throw new RangeError(
      `${commandName}: measureIndex ${measureIndex} is outside 0..${max - 1} ` +
        `(the document's ${max} measure(s))`,
    );
  }
}

/**
 * The app-layer handle a command mutates through (02 §State — the
 * store owns the document; commands never see Zustand directly).
 */
export interface DocumentEditTarget {
  getDocument(): TabDocument;
  setDocument(document: TabDocument): void;
}

/** Find a track by id; throws when absent (programmer error — the UI
 *  only ever addresses tracks it rendered). */
export function findTrackById(document: TabDocument, trackId: string): Track {
  const track = document.tracks.find((t) => t.id === trackId);
  if (!track) {
    throw new RangeError(`findTrackById: no track with id "${trackId}"`);
  }
  return track;
}

/** First voice of a measure (v1 single-voice per measure, 03 Q1). */
export function firstVoiceNotes(measure: Measure): readonly Note[] {
  return measure.voices.length > 0 ? measure.voices[0].notes : [];
}

/** An empty tab measure (insert-measure payload). */
export function emptyMeasure(): Measure {
  return { clef: 'tab', voices: [{ notes: [] }] };
}

/** Validate a measure index against the track's measure count. */
function requireMeasureIndex(track: Track, measureIndex: number): void {
  if (
    !Number.isInteger(measureIndex) ||
    measureIndex < 0 ||
    measureIndex >= track.measures.length
  ) {
    throw new RangeError(
      `requireMeasureIndex: measureIndex ${measureIndex} out of range for a ${track.measures.length}-measure track`,
    );
  }
}

/** Resolve the slot grid for one measure of a track. */
export function measureGrid(
  document: TabDocument,
  track: Track,
  measureIndex: number,
): SlotGrid {
  requireMeasureIndex(track, measureIndex);
  const signatures = resolveMeasureTimeSignatures(
    document.timeSignatures,
    track.measures.length,
  );
  return computeSlotGrid(signatures[measureIndex]);
}

/**
 * Total slot width consumed by a note sequence: chord members are
 * SIMULTANEOUS strings (owner directive — the mockup stacks them on
 * one stem), so they never advance the measure's rhythm and contribute
 * zero width (the layout cursor mirrors this).
 */
function sequenceWidthInSlots(
  notes: readonly Note[],
  grid: ReturnType<typeof measureGrid>,
): number {
  return notes.reduce(
    (total, note) =>
      note.chordMember === true
        ? total
        : total + noteWidthInSlots(note.duration, grid),
    0,
  );
}

/** Total slot width consumed by a measure's first voice. */
export function measureUsedSlots(
  document: TabDocument,
  track: Track,
  measureIndex: number,
): number {
  requireMeasureIndex(track, measureIndex);
  const grid = measureGrid(document, track, measureIndex);
  return sequenceWidthInSlots(
    firstVoiceNotes(track.measures[measureIndex]),
    grid,
  );
}

/** Why a note sequence fails the grid's guards (null = fits). The
 *  two reasons stay distinct on purpose (P5.2 review): legacy
 *  triplet normalization mints FRACTIONAL onsets (a triplet quarter
 *  is 16/6 slots), and reporting that as an overflow sent the next
 *  debugger hunting a capacity bug that was never there. */
type SequenceFitRejection = 'carry a non-integer onset' | 'overflow the grid';

function sequenceFitRejection(
  notes: readonly Note[],
  grid: SlotGrid,
): SequenceFitRejection | null {
  // ONSET model: capacity is governed by the ONSETS (each within the
  // grid, monotonic), not by the sum of stored widths — a span that is
  // not representable clamps and leaves a hole, it does not overflow.
  if (notes.length > 0 && notes.every((note) => note.onset !== undefined)) {
    let previous = -1;
    for (const note of notes) {
      const onset = note.onset as number;
      if (!Number.isInteger(onset)) {
        return 'carry a non-integer onset';
      }
      if (onset < 0 || onset >= grid.slotsPerMeasure || onset < previous) {
        return 'overflow the grid';
      }
      previous = onset;
    }
    return null;
  }
  return sequenceWidthInSlots(notes, grid) <=
    grid.slotsPerMeasure + SLOT_EPSILON
    ? null
    : 'overflow the grid';
}

/** Whether `notes` fit into the measure's grid (sum ≤ capacity). */
export function notesSequenceFits(
  document: TabDocument,
  track: Track,
  measureIndex: number,
  notes: readonly Note[],
): boolean {
  requireMeasureIndex(track, measureIndex);
  const grid = measureGrid(document, track, measureIndex);
  return sequenceFitRejection(notes, grid) === null;
}

/** Whether appending `note` to the measure keeps the measure legal. */
export function measureCanAppendNote(
  document: TabDocument,
  track: Track,
  measureIndex: number,
  note: Note,
): boolean {
  requireMeasureIndex(track, measureIndex);
  const grid = measureGrid(document, track, measureIndex);
  const used = sequenceWidthInSlots(
    firstVoiceNotes(track.measures[measureIndex]),
    grid,
  );
  return (
    used +
      (note.chordMember === true ? 0 : noteWidthInSlots(note.duration, grid)) <=
    grid.slotsPerMeasure + SLOT_EPSILON
  );
}

/** The auto-fill decomposition vocabulary (FR-3.2.3, P3 completion):
 *  the entry targets of FR-3.2.2 (whole … 16th). 32nd/64th exist in the
 *  model for TEF round-trips but are not entry targets — auto-fill
 *  never produces them (documented judgment call). */
const AUTO_FILL_BASE_DURATIONS: readonly NoteDuration['base'][] = [
  'whole',
  'half',
  'quarter',
  'eighth',
  'sixteenth',
];

/**
 * Fill a measure's remainder with rests (FR-3.2.3, P3 completion).
 *
 * THE SEMANTICS READ FROM 05: "Rests per voice; measure auto-fills
 * remainder (P3) / manual placement (P1)" — the FR lives under F3.2
 * NOTE ENTRY, and the P1 store comment pinned the P3 behavior at the
 * placement site. So: when notes are ENTERED (the placement flow),
 * the measure auto-fills its remainder with rests up to the time-
 * signature capacity. P1's manual placement left the remainder empty;
 * P3 completes the measure. Mutations OUTSIDE note entry (duration
 * changes, deletes, paste, cut — FR-3.3) stay manual: they can leave
 * a measure underfull, and imported/seeded partial measures survive
 * untouched until the placement flow reaches them.
 *
 * Decomposition: greedy largest-first over the base durations
 * (whole → 16th) on the measure's slot grid. On simple meters with
 * integer (non-triplet) durations the slot widths are powers of two,
 * so the decomposition is the binary representation of the remainder
 * — each vocabulary duration used at most once — rests =
 * popcount(remainder), beat-aligned wherever the preceding notes end
 * on a beat. The popcount bound is METER-SCOPED (P3.6 review
 * correction — the old "at most four rests per fill" was false):
 * a meter ≤ 7/4 leaves a remainder ≤ 27 slots → at most four rests;
 * larger numerators break it — the whole rest REPEATS (8/4 with a
 * sixteenth placed leaves 31 → five rests; 16/4 leaves 63 → seven).
 * Triplet widths are fractional: the fill still consumes everything
 * that fits, but the binary-representation identity does not apply.
 * It is NOT a beat-aware engraver: v1 rests are documented
 * approximations (SystemView's convention), and 05 pins no engraving
 * quality.
 *
 * A residual below the smallest entry duration is left as-is (the
 * measure stays underfull — never overfull, so the layout's overfull
 * guard is unaffected). Two entry paths reach it, and it is NOT
 * epsilon-scale on either (P3.6 review correction — the old
 * "import-only + epsilon-bounded" claim was false): (1) IMPORTED
 * sub-16th durations preceding the placement (a 32nd is 0.5 slots on
 * a simple grid — the operations.test.ts edge leaves 0.5); (2) the
 * toolbar's TRIPLET toggle (a real entry path): a triplet quarter in
 * 4/4 is 16/6 slots and its fill leaves a 1/3-slot residual. With
 * integer widths the fill always completes the measure exactly.
 *
 * @param notes the measure's note sequence INCLUDING the newly placed
 *        note (the caller has already appended it).
 * @returns the completed sequence (the input unchanged when the
 *          measure is already at capacity within epsilon).
 */
export function fillMeasureRemainder(
  document: TabDocument,
  track: Track,
  measureIndex: number,
  notes: readonly Note[],
): readonly Note[] {
  requireMeasureIndex(track, measureIndex);
  const grid = measureGrid(document, track, measureIndex);
  const used = sequenceWidthInSlots(notes, grid);
  return [...notes, ...restsForWidth(grid.slotsPerMeasure - used, grid)];
}

/**
 * Decompose a slot width into rests (greedy largest-first over the
 * base vocabulary). Shared by the auto-fill decomposition and the
 * placement flow's rest-splitting (the owner's placement revision:
 * a placed note SPLITS the rest it lands in — the leftovers become
 * rests again; nothing shifts, nothing auto-fills).
 */
export function restsForWidth(
  widthSlots: number,
  grid: ReturnType<typeof measureGrid>,
): readonly Note[] {
  const rests: Note[] = [];
  let remaining = widthSlots;
  for (const base of AUTO_FILL_BASE_DURATIONS) {
    const duration: NoteDuration = { base, dots: 0, triplet: false };
    const width = noteWidthInSlots(duration, grid);
    if (width <= SLOT_EPSILON) {
      continue;
    }
    while (remaining + SLOT_EPSILON >= width) {
      // Rests ignore the string (03 §Notes on fidelity — the renderer
      // centers them on the staff); 0 is the fixture convention.
      rests.push({ string: 0, fret: REST_FRET, duration });
      remaining -= width;
    }
    if (remaining <= SLOT_EPSILON) {
      break;
    }
  }
  return rests;
}

/**
 * Clamp a desired duration down to the largest vocabulary base that
 * fits `widthSlots` (placement into a narrow rest gap). The desired
 * duration wins whenever it fits — dots/triplets included; otherwise
 * the plain bases whole…16th are tried largest-first. The smallest
 * base always fits (the slot grid is its width by construction).
 */
export function fitDurationToWidth(
  desired: NoteDuration,
  widthSlots: number,
  grid: ReturnType<typeof measureGrid>,
): NoteDuration {
  if (noteWidthInSlots(desired, grid) <= widthSlots + SLOT_EPSILON) {
    return desired;
  }
  for (const base of AUTO_FILL_BASE_DURATIONS) {
    const candidate: NoteDuration = { base, dots: 0, triplet: false };
    if (noteWidthInSlots(candidate, grid) <= widthSlots + SLOT_EPSILON) {
      return candidate;
    }
  }
  return { base: 'sixteenth', dots: 0, triplet: false };
}

/** Replace one track in the document (immutable update). */
function withTrack(
  document: TabDocument,
  trackId: string,
  update: (track: Track) => Track,
): TabDocument {
  return {
    ...document,
    tracks: document.tracks.map((track) =>
      track.id === trackId ? update(track) : track,
    ),
  };
}

function withMeasures(track: Track, measures: readonly Measure[]): Track {
  return { ...track, measures };
}

/** Where one track's measure insert lands: `Math.min` keeps a track
 *  SHORTER than the insertion point from growing a hole — it appends
 *  at its end instead (a graceful degradation for hand-authored
 *  divergent documents; under the uniform-grid invariant the min is
 *  always `at` itself). */
function measureInsertIndex(trackLength: number, at: number): number {
  return Math.min(at, trackLength);
}

/** The index the insert undo removes: post-do the track holds one
 *  MORE measure than pre-do, so the inserted measure sits at
 *  min(at, length − 1) — the same clamp do() used (a short track
 *  appended at its end, a normal track at `at` itself). */
function measureUndoRemoveIndex(postDoLength: number, at: number): number {
  return Math.min(at, postDoLength - 1);
}

/**
 * Insert an empty measure at `measureIndex` (0 .. the song's measure
 * count — appending at the end is legal). SONG-WIDE (P3.4 review —
 * §19c): EVERY track gains the measure, because the grid is the song's
 * (the serializer requires all tracks to agree on the measure count;
 * per-track inserts would produce a document that fails export).
 *
 * The document-level measure-anchored events (tempo, time signatures,
 * keys, chords) shift with the insertion — see
 * {@link remapOnMeasureInsert}. The undo applies the inverse shift
 * ({@link remapOnMeasureDelete}) and removes the inserted measure from
 * every track; no event is dropped, so the undo needs no restore list.
 *
 * @throws RangeError when `measureIndex` is outside the song grid
 *   0..maxMeasureCount.
 */
export function createInsertMeasureCommand(
  target: DocumentEditTarget,
  measureIndex: number,
): Command {
  const maxMeasures = documentMeasureCount(target.getDocument());
  if (
    !Number.isInteger(measureIndex) ||
    measureIndex < 0 ||
    measureIndex > maxMeasures
  ) {
    throw new RangeError(
      `createInsertMeasureCommand: measureIndex ${measureIndex} out of range 0..${maxMeasures}`,
    );
  }
  return {
    do() {
      const current = target.getDocument();
      target.setDocument(
        withRemappedDocumentEvents(
          {
            ...current,
            tracks: current.tracks.map((track) =>
              withMeasures(
                track,
                insertEmptyMeasureAt(
                  track.measures,
                  measureInsertIndex(track.measures.length, measureIndex),
                ),
              ),
            ),
          },
          remapOnMeasureInsert(measureIndex),
        ),
      );
    },
    undo() {
      const current = target.getDocument();
      // Linear undo ordering: every track is in its post-do state, so
      // the inserted measure sits at min(measureIndex, length − 1) —
      // the same clamp do() used (a short track appended at its end).
      target.setDocument(
        withRemappedDocumentEvents(
          {
            ...current,
            tracks: current.tracks.map((track) =>
              withMeasures(
                track,
                track.measures.filter(
                  (_, i) =>
                    i !==
                    measureUndoRemoveIndex(track.measures.length, measureIndex),
                ),
              ),
            ),
          },
          remapOnMeasureDelete(measureIndex),
        ),
      );
    },
  };
}

/** Insert an empty measure at `at` (one track's measure array). */
function insertEmptyMeasureAt(
  measures: readonly Measure[],
  at: number,
): Measure[] {
  const next = [...measures];
  next.splice(at, 0, emptyMeasure());
  return next;
}

/**
 * Delete the measure at `measureIndex`. SONG-WIDE (P3.4 review —
 * §19c): the measure is removed from EVERY track that holds it, because
 * the grid is the song's (TablEdit parity; the serializer's
 * song-level-measures contract; the corpus measure-list invariant).
 * This is what makes the at-M event drop sound: the anchor measure is
 * gone from every track, so dropping at-M events is never cross-track
 * data loss (the pre-P3.4-review bug: a per-track delete dropped the
 * at-M chord events of OTHER tracks' chord lines while those tracks
 * still held the measure).
 *
 * @throws RangeError when `measureIndex` is outside the song grid
 *   0..maxMeasureCount−1, or when any track would be emptied by the
 *   delete — a track must keep at least one measure (judgment call;
 *   an empty track breaks the layout engine's measure-count
 *   assumptions downstream; under the uniform grid that is the whole
 *   song's last measure).
 *
 * P3.4 event handling (documented judgment calls — the rules below
 * keep mid-song changes anchored correctly AND fix the pre-existing
 * dangling-chord hole where deleting the last measure left chord
 * events past the end):
 *  - Events beyond the deleted measure shift left
 *    ({@link remapOnMeasureDelete}).
 *  - Events anchored EXACTLY at the deleted measure are DROPPED —
 *    their anchor measure is gone (from EVERY track), and keeping them
 *    would leave them pointing at the replacing measure (ambiguous) or
 *    past the end (invalid). The dropped events ride the undo capture:
 *    undo restores the previous event lists wholesale.
 *  - The song grid bound is preserved by construction (no extra guard
 *    needed — recorded in §19c): events are < maxMeasureCount; an at-M
 *    event is dropped; everything above M shifts −1; and the max-count
 *    track always holds M when M < maxMeasureCount, so it shrinks too
 *    — the new bound is maxMeasureCount−1 and no survivor can cross it
 *    (validate.ts would reject the cached document otherwise).
 *  - Exception: the initial event (measureIndex 0) is never dropped —
 *    deleting measure 0 of a song whose opening signature/tempo sits
 *    at 0 must not strip the song's opening (the serializer requires
 *    the first time-signature event at measure 0). It stays in place;
 *    events shifting INTO index 0 can collide with it (deleting
 *    measure 0 of a song with a change at measure 1). Collision
 *    resolution is deterministic: the event lists sort stably by
 *    measureIndex and the LATER document-order entry wins — which is
 *    musically right (the change that governed old measure 1 governs
 *    the new first measure). This edge does not round-trip event
 *    indices exactly; recorded as a known limitation (the situation
 *    is uncharted territory per tef-format-notes §15f anyway).
 */
export function createDeleteMeasureCommand(
  target: DocumentEditTarget,
  measureIndex: number,
): Command {
  const docAtCreation = target.getDocument();
  const maxMeasures = documentMeasureCount(docAtCreation);
  if (
    !Number.isInteger(measureIndex) ||
    measureIndex < 0 ||
    measureIndex >= maxMeasures
  ) {
    throw new RangeError(
      `createDeleteMeasureCommand: measureIndex ${measureIndex} out of range 0..${maxMeasures - 1}`,
    );
  }
  // Song-wide last-measure guard: EVERY track that holds measure
  // `measureIndex` must keep at least one measure after the delete.
  for (const track of docAtCreation.tracks) {
    if (track.measures.length > measureIndex && track.measures.length <= 1) {
      throw new RangeError(
        `createDeleteMeasureCommand: a track must keep at least one measure (track "${track.name}" holds its only measure at ${measureIndex})`,
      );
    }
  }
  // Snapshot the measures + event lists BEFORE the delete: undo
  // restores them wholesale (the createSetChordsCommand capture
  // pattern — exact by construction under the linear undo/redo
  // ordering; covers the per-track measure removal, the event shift
  // and the dropped at-M events).
  const previousTracksMeasures = docAtCreation.tracks.map(
    (track) => track.measures,
  );
  const previousTempo = docAtCreation.tempo;
  const previousTimeSignatures = docAtCreation.timeSignatures;
  const previousKeySignatures = docAtCreation.keySignatures;
  const previousChords = docAtCreation.chords;
  // P5.11: repeat markers are measure-anchored events like the lists
  // above — the delete shifts them and drops the ones anchored exactly
  // at the deleted measure (the undo restores the snapshot wholesale).
  const previousRepeats = docAtCreation.repeats;
  // P5.12: measure-anchored text sections ride the same drop/shift;
  // UNPOSITIONED sections (no anchor — the v2 carry's shape) survive
  // every measure op. THE DELTA TO THE COLLAPSE PRECEDENT: an emptied
  // texts list stays an EXPLICIT [] (it does NOT collapse to absent —
  // the serializer's legacy fallback reads absent as "pre-P5.12
  // document — migrate the carry spans", and collapsing would
  // resurrect the carry the user deleted; tef-format-notes §21).
  const previousTexts = docAtCreation.texts;
  return {
    do() {
      const doc = target.getDocument();
      // Shift events beyond the deleted measure; drop events anchored
      // exactly at it (except the initial measure-0 anchor).
      const shift = remapOnMeasureDelete(measureIndex);
      const dropAt = (m: number): boolean =>
        m === measureIndex && measureIndex > 0;
      const kept = <T extends { measureIndex: number }>(
        events: readonly T[],
      ): T[] =>
        events
          .filter((event) => !dropAt(event.measureIndex))
          .map((event) => ({
            ...event,
            measureIndex: shift(event.measureIndex),
          }));
      const keptKeys =
        doc.keySignatures !== undefined ? kept(doc.keySignatures) : undefined;
      const keptChords =
        doc.chords !== undefined ? kept(doc.chords) : undefined;
      const keptRepeats =
        doc.repeats !== undefined ? kept(doc.repeats) : undefined;
      // P5.12: the text-section variant (optional anchor): unpositioned
      // sections survive; anchored ones drop at M / shift beyond it.
      const keptTexts =
        doc.texts !== undefined
          ? doc.texts
              .filter(
                (section) =>
                  section.measureIndex === undefined ||
                  !dropAt(section.measureIndex),
              )
              .map((section) =>
                section.measureIndex === undefined
                  ? section
                  : { ...section, measureIndex: shift(section.measureIndex) },
              )
          : undefined;
      // The optional lists are destructured out of the base FIRST —
      // spreading a base that carries keySignatures/chords/repeats
      // while the kept list is empty would keep the stale field (the
      // 03 optional shape, the createSetChordsCommand principle: an
      // emptied list REMOVES the field — import writes absent, not
      // empty). P5.12 texts are the recorded exception: an emptied
      // list stays an explicit [] (the legacy-fallback resurrection
      // guard above).
      const {
        keySignatures: _staleKeys,
        chords: _staleChords,
        repeats: _staleRepeats,
        texts: _staleTexts,
        ...base
      } = doc;
      target.setDocument({
        ...base,
        tracks: doc.tracks.map((track) =>
          track.measures.length > measureIndex
            ? withMeasures(
                track,
                track.measures.filter((_, i) => i !== measureIndex),
              )
            : track,
        ),
        tempo: kept(doc.tempo),
        timeSignatures: kept(doc.timeSignatures),
        // Undo restores the previous lists wholesale (snapshot exact,
        // absent-or-present alike).
        ...(keptKeys !== undefined && keptKeys.length > 0
          ? { keySignatures: keptKeys }
          : {}),
        ...(keptChords !== undefined && keptChords.length > 0
          ? { chords: keptChords }
          : {}),
        ...(keptRepeats !== undefined && keptRepeats.length > 0
          ? { repeats: keptRepeats }
          : {}),
        ...(keptTexts !== undefined ? { texts: keptTexts } : {}),
      });
    },
    undo() {
      const doc = target.getDocument();
      // Restore the previous measure arrays per track (a track that
      // did not hold the deleted measure is already back to its
      // snapshot — linear ordering guarantees the document is at the
      // post-do state for everything else).
      const tracks = doc.tracks.map((track, index) =>
        withMeasures(track, previousTracksMeasures[index]),
      );
      // Restore the previous event lists wholesale (shift undone +
      // dropped events back). The optional lists are destructured out
      // of the base first — spreading a base that carries keySignatures
      // while the snapshot had none would keep the stale key (the
      // createSetChordsCommand pattern).
      const {
        keySignatures: _currentKeys,
        chords: _currentChords,
        repeats: _currentRepeats,
        texts: _currentTexts,
        ...rest
      } = { ...doc, tracks };
      target.setDocument({
        ...rest,
        tempo: previousTempo,
        timeSignatures: previousTimeSignatures,
        ...(previousKeySignatures !== undefined
          ? { keySignatures: previousKeySignatures }
          : {}),
        ...(previousChords !== undefined ? { chords: previousChords } : {}),
        ...(previousRepeats !== undefined ? { repeats: previousRepeats } : {}),
        ...(previousTexts !== undefined ? { texts: previousTexts } : {}),
      });
    },
  };
}

/**
 * Replace the first voice's note sequence of a measure (note
 * placement, duration changes, paste and cut all reduce to this).
 *
 * @throws RangeError when `notes` fail the grid's guards — either
 *   they carry a non-integer onset (legacy triplet normalization)
 *   or they overflow the grid — rejected at the boundary, never
 *   silently truncated (the layout engine would throw later anyway;
 *   failing here keeps the undo stack clean).
 */
export function createSetMeasureNotesCommand(
  target: DocumentEditTarget,
  trackId: string,
  measureIndex: number,
  notes: readonly Note[],
): Command {
  const doc = target.getDocument();
  const track = findTrackById(doc, trackId);
  requireMeasureIndex(track, measureIndex);
  const rejection = sequenceFitRejection(
    notes,
    measureGrid(doc, track, measureIndex),
  );
  if (rejection !== null) {
    throw new RangeError(
      `createSetMeasureNotesCommand: notes ${rejection} in measure ` +
        `${measureIndex} in track "${trackId}"`,
    );
  }
  const previousNotes = firstVoiceNotes(track.measures[measureIndex]);
  const nextNotes = [...notes];
  return {
    do() {
      const current = target.getDocument();
      const currentTrack = findTrackById(current, trackId);
      const measure = currentTrack.measures[measureIndex];
      const updated: Measure = {
        ...measure,
        voices: [{ notes: nextNotes }],
      };
      const measures = [...currentTrack.measures];
      measures[measureIndex] = updated;
      target.setDocument(
        withTrack(current, trackId, (t) => withMeasures(t, measures)),
      );
    },
    undo() {
      const current = target.getDocument();
      const currentTrack = findTrackById(current, trackId);
      const measure = currentTrack.measures[measureIndex];
      const updated: Measure = {
        ...measure,
        voices: [{ notes: previousNotes }],
      };
      const measures = [...currentTrack.measures];
      measures[measureIndex] = updated;
      target.setDocument(
        withTrack(current, trackId, (t) => withMeasures(t, measures)),
      );
    },
  };
}

/**
 * Set the song's initial tempo (the first tempo-map event's BPM —
 * FR-12.2.1 status-bar stepper).
 *
 * An optional `coalesceKey` lets rapid stepper clicks within the UR-2
 * window merge into ONE undo entry (the stepper is the P1 analog of
 * the "rapid typing" case UR-2 names).
 *
 * @throws RangeError when `bpm` is not a positive finite number, or
 *   the document carries no tempo map (validation requires ≥1 entry).
 */
export function createSetTempoCommand(
  target: DocumentEditTarget,
  bpm: number,
  coalesceKey?: string,
): Command {
  if (!Number.isFinite(bpm) || bpm <= 0) {
    throw new RangeError(`createSetTempoCommand: bpm must be > 0, got ${bpm}`);
  }
  const doc = target.getDocument();
  if (doc.tempo.length === 0) {
    throw new RangeError(
      'createSetTempoCommand: document carries no tempo map (03 requires ≥1 entry)',
    );
  }
  const previousBpm = doc.tempo[0].bpm;
  const command: Command = {
    do() {
      const current = target.getDocument();
      const tempo = current.tempo.map((event, i) =>
        i === 0 ? { ...event, bpm } : event,
      );
      target.setDocument({ ...current, tempo });
    },
    undo() {
      const current = target.getDocument();
      const tempo = current.tempo.map((event, i) =>
        i === 0 ? { ...event, bpm: previousBpm } : event,
      );
      target.setDocument({ ...current, tempo });
    },
  };
  if (coalesceKey !== undefined) {
    return { ...command, coalesceKey };
  }
  return command;
}

/**
 * Replace the fret of the note at `measureIndex`/`noteIndex` (P1.6
 * auxiliary fret-digit typing, FR-3.2.1).
 *
 * The coalesce key follows the UR-2 example shape from command.ts
 * (`note-fret:<track>:<measure>:<voice>:<string>`) so rapid digit
 * edits on the same note merge into one undo entry.
 *
 * @throws RangeError on out-of-range indices or a non-integer fret
 *   below -1 (rests are -1; frets are non-negative integers).
 */
export function createSetNoteFretCommand(
  target: DocumentEditTarget,
  trackId: string,
  measureIndex: number,
  noteIndex: number,
  fret: number,
): Command {
  const doc = target.getDocument();
  const track = findTrackById(doc, trackId);
  requireMeasureIndex(track, measureIndex);
  const notes = firstVoiceNotes(track.measures[measureIndex]);
  if (
    !Number.isInteger(noteIndex) ||
    noteIndex < 0 ||
    noteIndex >= notes.length
  ) {
    throw new RangeError(
      `createSetNoteFretCommand: noteIndex ${noteIndex} out of range 0..${notes.length - 1}`,
    );
  }
  if (!Number.isInteger(fret) || fret < -1) {
    throw new RangeError(
      `createSetNoteFretCommand: fret must be an integer ≥ -1, got ${fret}`,
    );
  }
  const previous = notes[noteIndex];
  const coalesceKey = `note-fret:${trackId}:${measureIndex}:0:${previous.string}`;
  const command: Command = {
    do() {
      const current = target.getDocument();
      const currentTrack = findTrackById(current, trackId);
      const currentMeasure = currentTrack.measures[measureIndex];
      const currentNotes = firstVoiceNotes(currentMeasure);
      const merged = currentNotes.map((note, i) =>
        i === noteIndex ? { ...note, fret } : note,
      );
      const measures = [...currentTrack.measures];
      measures[measureIndex] = {
        ...currentMeasure,
        voices: [{ notes: merged }],
      };
      target.setDocument(
        withTrack(current, trackId, (t) => withMeasures(t, measures)),
      );
    },
    undo() {
      const current = target.getDocument();
      const currentTrack = findTrackById(current, trackId);
      const currentMeasure = currentTrack.measures[measureIndex];
      const currentNotes = firstVoiceNotes(currentMeasure);
      const merged = currentNotes.map((note, i) =>
        i === noteIndex ? { ...note, fret: previous.fret } : note,
      );
      const measures = [...currentTrack.measures];
      measures[measureIndex] = {
        ...currentMeasure,
        voices: [{ notes: merged }],
      };
      target.setDocument(
        withTrack(current, trackId, (t) => withMeasures(t, measures)),
      );
    },
  };
  return { ...command, coalesceKey };
}

/** Set (or clear, `effect === undefined`) the technique effect of the
 *  note at `measureIndex`/`noteIndex` (P3.2; FR-4.x entry via the
 *  Technique context menu).
 *
 *  Boundary checks mirror validate.ts (fail here, keep the undo stack
 *  clean): the type must join the model union, and the value (bend
 *  magnitude, notes §11) must be finite and > 0 when present.
 *
 *  Rests are a HARD STOP (P3.2 review): a rest target throws in both
 *  directions — rests cannot carry techniques. A rest technique would
 *  render nothing (the glyph planner skips rests) and the serializer's
 *  rest record would drop it silently; the menu condition-disables on
 *  rests too (menuItems.ts REST_TECHNIQUE_CONDITION), so this guard is
 *  the second line of defense, not the only one.
 *
 *  Clearing REMOVES the key (not `effect: undefined`) so the document
 *  stays deep-equal to a note that never carried a technique.
 *
 *  The coalesce key follows the UR-2 example shape
 *  (`note-effect:<track>:<measure>:<voice>:<string>`).
 *
 * @throws RangeError on out-of-range indices, a rest target (rests
 *   cannot carry techniques), an unknown effect type or an illegal
 *   magnitude.
 */
export function createSetNoteEffectCommand(
  target: DocumentEditTarget,
  trackId: string,
  measureIndex: number,
  noteIndex: number,
  effect: NoteEffect | undefined,
): Command {
  const doc = target.getDocument();
  const track = findTrackById(doc, trackId);
  requireMeasureIndex(track, measureIndex);
  const notes = firstVoiceNotes(track.measures[measureIndex]);
  if (
    !Number.isInteger(noteIndex) ||
    noteIndex < 0 ||
    noteIndex >= notes.length
  ) {
    throw new RangeError(
      `createSetNoteEffectCommand: noteIndex ${noteIndex} out of range 0..${notes.length - 1}`,
    );
  }
  const previous = notes[noteIndex];
  if (isRest(previous)) {
    throw new RangeError(
      `createSetNoteEffectCommand: noteIndex ${noteIndex} is a rest — rests cannot carry techniques`,
    );
  }
  if (effect !== undefined) {
    if (!isNoteEffectType(effect.type)) {
      throw new RangeError(
        `createSetNoteEffectCommand: unknown effect type "${effect.type}"`,
      );
    }
    if (effect.value !== undefined && !isBendMagnitudeValue(effect.value)) {
      throw new RangeError(
        `createSetNoteEffectCommand: effect value ${effect.value} must be a finite number > 0 (bend magnitude, notes §11)`,
      );
    }
  }
  const coalesceKey = `note-effect:${trackId}:${measureIndex}:0:${previous.string}`;

  const applyEffect = (note: Note): Note => {
    const { effect: _previous, ...rest } = note;
    return effect === undefined ? rest : { ...rest, effect };
  };

  const command: Command = {
    do() {
      const current = target.getDocument();
      const currentTrack = findTrackById(current, trackId);
      const currentMeasure = currentTrack.measures[measureIndex];
      const currentNotes = firstVoiceNotes(currentMeasure);
      const merged = currentNotes.map((note, i) =>
        i === noteIndex ? applyEffect(note) : note,
      );
      const measures = [...currentTrack.measures];
      measures[measureIndex] = {
        ...currentMeasure,
        voices: [{ notes: merged }],
      };
      target.setDocument(
        withTrack(current, trackId, (t) => withMeasures(t, measures)),
      );
    },
    undo() {
      const current = target.getDocument();
      const currentTrack = findTrackById(current, trackId);
      const currentMeasure = currentTrack.measures[measureIndex];
      const currentNotes = firstVoiceNotes(currentMeasure);
      const merged = currentNotes.map((note, i) =>
        i === noteIndex ? restoreEffect(note, previous) : note,
      );
      const measures = [...currentTrack.measures];
      measures[measureIndex] = {
        ...currentMeasure,
        voices: [{ notes: merged }],
      };
      target.setDocument(
        withTrack(current, trackId, (t) => withMeasures(t, measures)),
      );
    },
  };
  return { ...command, coalesceKey };
}

/** Restore `previous`'s effect onto `note` (undo counterpart of
 *  applyEffect — the key is removed when the previous note had none). */
function restoreEffect(note: Note, previous: Note): Note {
  const { effect: _current, ...rest } = note;
  return previous.effect === undefined
    ? rest
    : { ...rest, effect: previous.effect };
}

// ---------------------------------------------------------------------------
// Ties (P5.9; FR-3.4.2 entry)
// ---------------------------------------------------------------------------

/**
 * Whether the note at `noteIndex` can tie FORWARD to its immediate
 * successor: both notes fretted, neither already carrying tie flags,
 * and the successor on the SAME string at the SAME fret (same-pitch
 * same-string — the tie definition, 06 §P5.9; one string has one
 * pitch per fret). The menu gates the row on this; the command is the
 * backstop.
 */
export function isTieForwardEligible(
  notes: readonly Note[],
  noteIndex: number,
): boolean {
  const note = notes[noteIndex];
  if (
    note === undefined ||
    isRest(note) ||
    note.tie !== undefined ||
    noteIndex + 1 >= notes.length
  ) {
    return false;
  }
  const next = notes[noteIndex + 1];
  if (next === undefined || isRest(next) || next.tie !== undefined) {
    return false;
  }
  return next.string === note.string && next.fret === note.fret;
}

/** Set or clear a note's tie flags (the key is REMOVED when clearing
 *  — the document stays deep-equal to a note that never carried a
 *  tie). */
function withTie(note: Note, tie: NoteTie | undefined): Note {
  const { tie: _current, ...rest } = note;
  return tie === undefined ? rest : { ...rest, tie };
}

/**
 * Tie the note at `measureIndex`/`noteIndex` FORWARD to its immediate
 * successor (P5.9; the tie-entry menu row). Two notes stay two notes
 * — the tie is a GLYPH + playback decision between them (the tied
 * second note is not re-struck: the timeline suppresses its attack,
 * the starting voice's ring continues — 06 §P5.9 decision).
 *
 * Eligibility is checked HERE (fail with a named RangeError, keep the
 * undo stack clean) and again at do() time (the index pair must still
 * resolve — the established re-read pattern): the successor must be
 * the same string at the same fret, and neither note may already
 * carry tie flags (a starts+stops chain on one note is invalid data).
 *
 * The coalesce key follows the UR-2 example shape
 * (`note-tie:<track>:<measure>:<voice>:<string>`).
 *
 * @throws RangeError on out-of-range indices or an ineligible pair.
 */
export function createTieForwardCommand(
  target: DocumentEditTarget,
  trackId: string,
  measureIndex: number,
  noteIndex: number,
): Command {
  const doc = target.getDocument();
  const track = findTrackById(doc, trackId);
  requireMeasureIndex(track, measureIndex);
  const notes = firstVoiceNotes(track.measures[measureIndex]);
  if (
    !Number.isInteger(noteIndex) ||
    noteIndex < 0 ||
    noteIndex >= notes.length
  ) {
    throw new RangeError(
      `createTieForwardCommand: noteIndex ${noteIndex} out of range 0..${notes.length - 1}`,
    );
  }
  if (!isTieForwardEligible(notes, noteIndex)) {
    throw new RangeError(
      `createTieForwardCommand: noteIndex ${noteIndex} cannot tie forward — the successor must be the same pitch on the same string, and neither note may already carry a tie`,
    );
  }
  const previous = notes[noteIndex].tie;
  const previousTarget = notes[noteIndex + 1].tie;
  const coalesceKey = `note-tie:${trackId}:${measureIndex}:0:${notes[noteIndex].string}`;

  const command: Command = {
    do() {
      const current = target.getDocument();
      const currentTrack = findTrackById(current, trackId);
      const currentMeasure = currentTrack.measures[measureIndex];
      const currentNotes = firstVoiceNotes(currentMeasure);
      const merged = currentNotes.map((note, i) => {
        if (i === noteIndex) {
          return withTie(note, { starts: true, stops: false });
        }
        if (i === noteIndex + 1) {
          return withTie(note, { starts: false, stops: true });
        }
        return note;
      });
      const measures = [...currentTrack.measures];
      measures[measureIndex] = {
        ...currentMeasure,
        voices: [{ notes: merged }],
      };
      target.setDocument(
        withTrack(current, trackId, (t) => withMeasures(t, measures)),
      );
    },
    undo() {
      const current = target.getDocument();
      const currentTrack = findTrackById(current, trackId);
      const currentMeasure = currentTrack.measures[measureIndex];
      const currentNotes = firstVoiceNotes(currentMeasure);
      const merged = currentNotes.map((note, i) => {
        if (i === noteIndex) {
          return withTie(note, previous);
        }
        if (i === noteIndex + 1) {
          return withTie(note, previousTarget);
        }
        return note;
      });
      const measures = [...currentTrack.measures];
      measures[measureIndex] = {
        ...currentMeasure,
        voices: [{ notes: merged }],
      };
      target.setDocument(
        withTrack(current, trackId, (t) => withMeasures(t, measures)),
      );
    },
  };
  return { ...command, coalesceKey };
}

/**
 * Remove the tie carried by the note at `measureIndex`/`noteIndex`
 * (P5.9): the selected note's flags go, and so does the PARTNER's
 * matching flag (the note on the other side of the pair) when the
 * pair is intact — a dangling starts/stops (corrupt data) clears only
 * the selected note. Both notes' previous fields are captured for
 * undo.
 *
 * @throws RangeError on out-of-range indices or a selected note that
 *   carries no tie.
 */
export function createRemoveTieCommand(
  target: DocumentEditTarget,
  trackId: string,
  measureIndex: number,
  noteIndex: number,
): Command {
  const doc = target.getDocument();
  const track = findTrackById(doc, trackId);
  requireMeasureIndex(track, measureIndex);
  const notes = firstVoiceNotes(track.measures[measureIndex]);
  if (
    !Number.isInteger(noteIndex) ||
    noteIndex < 0 ||
    noteIndex >= notes.length
  ) {
    throw new RangeError(
      `createRemoveTieCommand: noteIndex ${noteIndex} out of range 0..${notes.length - 1}`,
    );
  }
  const selected = notes[noteIndex];
  if (selected.tie === undefined) {
    throw new RangeError(
      `createRemoveTieCommand: noteIndex ${noteIndex} carries no tie`,
    );
  }
  // The partner sits on the open side of the pair: a starts note's
  // partner follows it, a stops note's partner precedes it.
  const partnerIndex =
    selected.tie.starts && !selected.tie.stops ? noteIndex + 1 : noteIndex - 1;
  const partner = notes[partnerIndex];
  const previous = selected.tie;
  const previousPartner = partner?.tie;
  const coalesceKey = `note-tie:${trackId}:${measureIndex}:0:${selected.string}`;

  const command: Command = {
    do() {
      const current = target.getDocument();
      const currentTrack = findTrackById(current, trackId);
      const currentMeasure = currentTrack.measures[measureIndex];
      const currentNotes = firstVoiceNotes(currentMeasure);
      const merged = currentNotes.map((note, i) => {
        if (i === noteIndex) {
          return withTie(note, undefined);
        }
        if (i === partnerIndex && partner !== undefined) {
          // Clear the partner ONLY when the pair is intact (its
          // flags are the exact mirror of the removed one).
          const intact =
            partner.tie?.starts === !selected.tie?.starts &&
            partner.tie?.stops === !selected.tie?.stops &&
            partner.tie !== undefined;
          return intact ? withTie(note, undefined) : note;
        }
        return note;
      });
      const measures = [...currentTrack.measures];
      measures[measureIndex] = {
        ...currentMeasure,
        voices: [{ notes: merged }],
      };
      target.setDocument(
        withTrack(current, trackId, (t) => withMeasures(t, measures)),
      );
    },
    undo() {
      const current = target.getDocument();
      const currentTrack = findTrackById(current, trackId);
      const currentMeasure = currentTrack.measures[measureIndex];
      const currentNotes = firstVoiceNotes(currentMeasure);
      const merged = currentNotes.map((note, i) => {
        if (i === noteIndex) {
          return withTie(note, previous);
        }
        if (i === partnerIndex && partner !== undefined) {
          return withTie(note, previousPartner);
        }
        return note;
      });
      const measures = [...currentTrack.measures];
      measures[measureIndex] = {
        ...currentMeasure,
        voices: [{ notes: merged }],
      };
      target.setDocument(
        withTrack(current, trackId, (t) => withMeasures(t, measures)),
      );
    },
  };
  return { ...command, coalesceKey };
}

// ---------------------------------------------------------------------------
// Chord editing (P3.3; FR-11.1 entry)
// ---------------------------------------------------------------------------

/**
 * Validate one chord event against the document contract (the same
 * bounds validate.ts enforces — fail HERE so the undo stack stays
 * clean, the createSetMeasureNotesCommand overflow-guard precedent).
 *
 * @throws RangeError on an out-of-range measure, a position outside the
 *   measure's chord grid, an invalid symbol grammar, or a dangling
 *   trackId.
 */
function validateChordEvent(
  document: TabDocument,
  chord: ChordEvent,
  measureCount: number,
): void {
  if (
    !Number.isInteger(chord.measureIndex) ||
    chord.measureIndex < 0 ||
    chord.measureIndex >= measureCount
  ) {
    throw new RangeError(
      `createSetChordsCommand: chord "${chord.symbol}" measureIndex ` +
        `${chord.measureIndex} is outside 0..${measureCount - 1}`,
    );
  }
  const signatures = resolveMeasureTimeSignatures(
    document.timeSignatures,
    measureCount,
  );
  const positions = chordGridPositionsPerMeasure(
    signatures[chord.measureIndex],
  );
  if (
    !Number.isInteger(chord.position) ||
    chord.position < 0 ||
    chord.position >= positions
  ) {
    throw new RangeError(
      `createSetChordsCommand: chord "${chord.symbol}" position ` +
        `${chord.position} is outside the measure's ${positions}-position ` +
        `chord grid`,
    );
  }
  if (!isValidChordSymbol(chord.symbol)) {
    throw new RangeError(
      `createSetChordsCommand: "${chord.symbol}" is not a valid chord ` +
        `symbol (root A-G + accidental + suffix; see core/chords/symbol.ts)`,
    );
  }
  if (
    chord.trackId !== undefined &&
    !document.tracks.some((track) => track.id === chord.trackId)
  ) {
    throw new RangeError(
      `createSetChordsCommand: chord "${chord.symbol}" references unknown ` +
        `track "${chord.trackId}"`,
    );
  }
}

/**
 * Replace the document's chord list (P3.3; FR-11.1). Insert, edit and
 * remove all reduce to this — the store computes the next list and the
 * command captures the previous one for undo (UR-1..3), the
 * createSetMeasureNotesCommand pattern applied to the document-level
 * chord list (03 keeps it on the TabDocument, not on tracks).
 *
 * An empty result list REMOVES the field (the 03 optional shape —
 * import writes absent, not empty; keep the document shapes identical).
 *
 * Duplicate symbols on one beat are LEGAL (the layout offsets them —
 * FR-12.7.3 centering applies to the first); the command does not
 * police same-position duplicates.
 *
 * @throws RangeError on any invalid chord event (see
 *   validateChordEvent).
 */
export function createSetChordsCommand(
  target: DocumentEditTarget,
  chords: readonly ChordEvent[],
): Command {
  const document = target.getDocument();
  const measureCount = document.tracks.reduce(
    (max, track) => Math.max(max, track.measures.length),
    0,
  );
  for (const chord of chords) {
    validateChordEvent(document, chord, measureCount);
  }
  const previousChords = document.chords ?? [];
  const nextChords = [...chords];
  // The 03 shape is OPTIONAL: an empty list REMOVES the field (import
  // writes absent, not empty) — spreading `...current` would keep the
  // stale key, so both directions destructure it out first.
  const withChords = (
    doc: TabDocument,
    list: readonly ChordEvent[],
  ): TabDocument => {
    const { chords: _previous, ...rest } = doc;
    return {
      ...rest,
      ...(list.length > 0 ? { chords: list } : {}),
    };
  };
  return {
    do() {
      target.setDocument(withChords(target.getDocument(), nextChords));
    },
    undo() {
      target.setDocument(withChords(target.getDocument(), previousChords));
    },
  };
}

// ---------------------------------------------------------------------------
// Track management (P3.4; FR-5.1 add/remove/rename, FR-5.2 copy)
// ---------------------------------------------------------------------------

/** Validate a track name against the entry bounds (non-empty trimmed,
 *  {@link TRACK_NAME_MAX_LENGTH}). validate.ts stays the structural
 *  authority for imported documents; this is the editing bound. */
function requireTrackName(name: string, commandName: string): string {
  const trimmed = name.trim();
  if (trimmed === '') {
    throw new RangeError(`${commandName}: track name must not be empty`);
  }
  if (trimmed.length > TRACK_NAME_MAX_LENGTH) {
    throw new RangeError(
      `${commandName}: track name exceeds ${TRACK_NAME_MAX_LENGTH} characters`,
    );
  }
  return trimmed;
}

/**
 * Append a track to the document (FR-5.1 add track).
 *
 * The store builds the full {@link Track} (id, name, instrument ref
 * from the registry preset, measure count matching the song) — the
 * command owns the mutation + undo only. The id must be unique (the
 * store generates it; a collision is a programmer error).
 *
 * @throws RangeError on an empty/duplicate track id or an invalid name.
 */
export function createAddTrackCommand(
  target: DocumentEditTarget,
  track: Track,
): Command {
  const doc = target.getDocument();
  const name = requireTrackName(track.name, 'createAddTrackCommand');
  if (track.id.trim() === '') {
    throw new RangeError('createAddTrackCommand: track id must not be empty');
  }
  if (doc.tracks.some((existing) => existing.id === track.id)) {
    throw new RangeError(
      `createAddTrackCommand: duplicate track id "${track.id}"`,
    );
  }
  const normalized: Track = { ...track, name };
  return {
    do() {
      const current = target.getDocument();
      target.setDocument({
        ...current,
        tracks: [...current.tracks, normalized],
      });
    },
    undo() {
      const current = target.getDocument();
      target.setDocument({
        ...current,
        tracks: current.tracks.filter((t) => t.id !== normalized.id),
      });
    },
  };
}

/**
 * Remove a track (FR-5.1 remove track).
 *
 * Guards (fail loud, keep the undo stack clean):
 *  - the track must exist (findTrackById's RangeError);
 *  - the song must keep at least one track (validate.ts enforces the
 *    same bound on documents — an empty track list would break the
 *    store's selection invariant and every downstream consumer).
 *
 * Chord events: the removed track's chord-line events (trackId
 * anchored, §18b) go WITH the track — they live on that track's chord
 * line and a dangling trackId would fail validation + every future
 * chord operation. Song-wide chords (trackId absent) survive. The
 * previous chord list rides the undo capture.
 *
 * @throws RangeError when the track is the song's only track.
 */
export function createRemoveTrackCommand(
  target: DocumentEditTarget,
  trackId: string,
): Command {
  const doc = target.getDocument();
  const track = findTrackById(doc, trackId);
  if (doc.tracks.length <= 1) {
    throw new RangeError(
      'createRemoveTrackCommand: a song must keep at least one track',
    );
  }
  const removedIndex = doc.tracks.findIndex((t) => t.id === trackId);
  const previousChords = doc.chords;
  return {
    do() {
      const current = target.getDocument();
      const { chords: _currentChords, ...rest } = current;
      target.setDocument({
        ...rest,
        tracks: current.tracks.filter((t) => t.id !== trackId),
        ...(previousChords !== undefined
          ? {
              chords: previousChords.filter((c) => c.trackId !== trackId),
            }
          : {}),
      });
    },
    undo() {
      const current = target.getDocument();
      const { chords: _currentChords, ...rest } = current;
      const tracks = [...current.tracks];
      tracks.splice(removedIndex, 0, track);
      target.setDocument({
        ...rest,
        tracks,
        ...(previousChords !== undefined ? { chords: previousChords } : {}),
      });
    },
  };
}

/**
 * Rename a track (FR-5.1 rename track).
 *
 * A same-name rename is harmless at the command level (do/undo are
 * both no-ops document-wise); the STORE suppresses it before running
 * (the createSetTempoCommand clamp-no-op precedent — a same-value
 * edit must not burn an undo entry).
 *
 * @throws RangeError on an empty or over-long name (see
 *   {@link TRACK_NAME_MAX_LENGTH}).
 */
export function createRenameTrackCommand(
  target: DocumentEditTarget,
  trackId: string,
  name: string,
): Command {
  const doc = target.getDocument();
  const track = findTrackById(doc, trackId);
  const trimmed = requireTrackName(name, 'createRenameTrackCommand');
  const previousName = track.name;
  return {
    do() {
      const current = target.getDocument();
      target.setDocument(
        withTrack(current, trackId, (t) => ({ ...t, name: trimmed })),
      );
    },
    undo() {
      const current = target.getDocument();
      target.setDocument(
        withTrack(current, trackId, (t) => ({ ...t, name: previousName })),
      );
    },
  };
}

/**
 * Duplicate a track (FR-5.2 copy track; 05 F5.2).
 *
 * The copy gets the caller-supplied id + name (the store generates the
 * identity — crypto.randomUUID + the "X (copy)" convention; the core
 * stays deterministic), the source's instrument (deep-cloned — tuning
 * arrays are shared-frozen registry data or per-track imports) and its
 * measures (deep-cloned notes). It lands directly AFTER the source and
 * its chord-line events (trackId-anchored, §18b) are copied with the
 * new trackId — the chord line is part of the track's musical content.
 * Song-wide chords (trackId absent) are NOT copied (they belong to the
 * song view, not one track).
 *
 * Undo removes the copy and restores the previous chord list.
 *
 * @throws RangeError on an empty/duplicate copy id or invalid name.
 */
export function createCopyTrackCommand(
  target: DocumentEditTarget,
  trackId: string,
  copy: { readonly id: string; readonly name: string },
): Command {
  const doc = target.getDocument();
  const source = findTrackById(doc, trackId);
  const name = requireTrackName(copy.name, 'createCopyTrackCommand');
  if (copy.id.trim() === '') {
    throw new RangeError('createCopyTrackCommand: copy id must not be empty');
  }
  if (doc.tracks.some((t) => t.id === copy.id)) {
    throw new RangeError(
      `createCopyTrackCommand: duplicate track id "${copy.id}"`,
    );
  }
  const sourceIndex = doc.tracks.findIndex((t) => t.id === trackId);
  const previousChords = doc.chords;
  const newTrack: Track = {
    ...structuredClone(source),
    id: copy.id,
    name,
  };
  const copiedChords: readonly ChordEvent[] =
    previousChords
      ?.filter((chord) => chord.trackId === trackId)
      .map((chord) => ({ ...chord, trackId: copy.id })) ?? [];
  return {
    do() {
      const current = target.getDocument();
      const tracks = [...current.tracks];
      tracks.splice(sourceIndex + 1, 0, newTrack);
      const { chords: _currentChords, ...rest } = current;
      target.setDocument({
        ...rest,
        tracks,
        // copiedChords ⊆ previousChords by construction, so the
        // undefined-previous case can never carry copies.
        ...(previousChords !== undefined
          ? { chords: [...previousChords, ...copiedChords] }
          : {}),
      });
    },
    undo() {
      const current = target.getDocument();
      const { chords: _currentChords, ...rest } = current;
      target.setDocument({
        ...rest,
        tracks: current.tracks.filter((t) => t.id !== copy.id),
        ...(previousChords !== undefined ? { chords: previousChords } : {}),
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Per-track instrument change + note migration (P3.4; FR-8.4.2)
// ---------------------------------------------------------------------------

/**
 * Replace a track's instrument reference and measure notes in ONE
 * undoable step (FR-8.4.2: "per-track instrument change after song
 * creation (with tuning migration prompts)").
 *
 * The PROMPT semantics live in the app layer (the sidebar asks, the
 * store maps the answer to `nextMeasures`); the command owns the
 * state swap + undo. Migration policy (recorded judgment — the spec
 * pins the prompt, not the internals):
 *  - frets stay AS WRITTEN — the product is positional, not
 *    pitch-based (FR-3.3.3's withdrawn transpose rationale: pitch-
 *    preserving fret remapping demands frets that may be unreachable,
 *    and "worse than not offering it");
 *  - 'keep' (store-computed) drops only notes whose string index no
 *    longer exists on the target instrument (rests always survive —
 *    a rest's string value is ignored, 03);
 *  - 'discard' empties every measure (the user chose a fresh start).
 *
 * The command validates the boundary the prompt cannot produce:
 * every surviving fretted note must reference a string of the NEW
 * instrument (a violation would crash layout + fail validation later;
 * failing here keeps the undo stack clean).
 *
 * @throws RangeError on an invalid instrument ref or out-of-range
 *   string references in `nextMeasures`.
 */
export function createSetTrackInstrumentCommand(
  target: DocumentEditTarget,
  trackId: string,
  nextInstrument: FrettedInstrumentRef,
  nextMeasures: readonly Measure[],
): Command {
  const doc = target.getDocument();
  const track = findTrackById(doc, trackId);
  if (nextInstrument.kind !== 'fretted') {
    throw new RangeError(
      'createSetTrackInstrumentCommand: only fretted instruments are in v1 scope',
    );
  }
  if (nextInstrument.instrumentId.trim() === '') {
    throw new RangeError(
      'createSetTrackInstrumentCommand: instrumentId must not be empty',
    );
  }
  const stringCount = nextInstrument.tuning.strings.length;
  if (stringCount === 0) {
    throw new RangeError(
      'createSetTrackInstrumentCommand: the target tuning must have at least one string',
    );
  }
  if (nextMeasures.length !== track.measures.length) {
    throw new RangeError(
      `createSetTrackInstrumentCommand: nextMeasures holds ${nextMeasures.length} measure(s), the track has ${track.measures.length} — instrument migration never changes the measure count`,
    );
  }
  for (const [measureIndex, measure] of nextMeasures.entries()) {
    for (const note of firstVoiceNotes(measure)) {
      if (!isRest(note) && (note.string < 0 || note.string >= stringCount)) {
        throw new RangeError(
          `createSetTrackInstrumentCommand: measure ${measureIndex} note references string ${note.string}, outside the target instrument's 0..${stringCount - 1} — the migration must drop orphans first`,
        );
      }
    }
  }
  const previousTrack = track;
  const nextTracksMeasures = [...nextMeasures];
  return {
    do() {
      const current = target.getDocument();
      target.setDocument(
        withTrack(current, trackId, (t) => ({
          ...t,
          instrument: nextInstrument,
          measures: nextTracksMeasures,
        })),
      );
    },
    undo() {
      const current = target.getDocument();
      target.setDocument(withTrack(current, trackId, () => previousTrack));
    },
  };
}

// ---------------------------------------------------------------------------
// Capo annotation (P3.6; FR-8.1.4 UX finalization)
// ---------------------------------------------------------------------------

/**
 * Set or clear a track's capo (FR-8.1.4; the P0.2f convention, notes
 * §11: frets stay AS WRITTEN, the capo is an annotation FIELD on the
 * track — this command is that field's editor; the measure-1 display
 * annotation rides the renderer, not the document shape).
 *
 * `null` clears: the optional key is REMOVED (the 03 optional-shape
 * precedent — "import writes absent, not empty"; the serializer maps
 * absent → TEF capo 0 = no capo). Numbers are non-negative integers
 * (validate.ts's family guard — a poisoned capo is a named refusal,
 * never a silent bad render). The UI caps its stepper at 24 (a
 * judgment call — 05 pins no bound; the model stays unbounded so
 * imported capos above it survive).
 *
 * Undo restores the whole previous instrument ref — the capo lives
 * INSIDE it, and the ref is small; capturing the ref is exact and
 * needs no key-level diffing.
 */
export function createSetTrackCapoCommand(
  target: DocumentEditTarget,
  trackId: string,
  capo: number | null,
): Command {
  const doc = target.getDocument();
  const track = findTrackById(doc, trackId);
  if (capo !== null && (!Number.isInteger(capo) || capo < 0)) {
    throw new RangeError(
      `createSetTrackCapoCommand: capo must be null (clear) or a non-negative integer, got ${String(capo)}`,
    );
  }
  const previousInstrument = track.instrument;
  return {
    do() {
      const current = target.getDocument();
      target.setDocument(
        withTrack(current, trackId, (t) => {
          if (capo === null) {
            const { capo: _cleared, ...instrumentWithoutCapo } = t.instrument;
            return { ...t, instrument: instrumentWithoutCapo };
          }
          return { ...t, instrument: { ...t.instrument, capo } };
        }),
      );
    },
    undo() {
      const current = target.getDocument();
      target.setDocument(
        withTrack(current, trackId, (t) => ({
          ...t,
          instrument: previousInstrument,
        })),
      );
    },
  };
}

// ---------------------------------------------------------------------------
// Song-structure change events (P3.4; FR-3.1.2 mid-song completion)
// ---------------------------------------------------------------------------

/**
 * Validate one time-signature event (the computeSlotGrid contract +
 * the document measure bound). Fails here so the undo stack stays
 * clean (the validateChordEvent precedent).
 */
function validateTimeSignatureEvent(
  document: TabDocument,
  event: TimeSignature,
  commandName: string,
): void {
  requireDocumentEventMeasureIndex(document, event.measureIndex, commandName);
  if (!Number.isInteger(event.numerator) || event.numerator < 1) {
    throw new RangeError(
      `${commandName}: numerator must be a positive integer, got ${event.numerator}`,
    );
  }
  const { denominator } = event;
  if (
    !Number.isInteger(denominator) ||
    denominator < 2 ||
    denominator > 64 ||
    (denominator & (denominator - 1)) !== 0
  ) {
    throw new RangeError(
      `${commandName}: denominator must be a power of two in 2..64, got ${denominator}`,
    );
  }
}

/**
 * Replace the document's time-signature event list (P3.4; FR-3.1.2
 * mid-song changes). Insert and edit reduce to this — the store
 * computes the next list (upsert by measureIndex) and the command
 * captures the previous one for undo, the createSetChordsCommand
 * pattern applied to the ts list.
 *
 * The list must stay NON-EMPTY with its first event at measure 0 (the
 * song's opening signature — the serializer requires exactly that
 * shape; resolveMeasureTimeSignatures treats an absent first event as
 * the 4/4 default, but a song without an explicit opening signature
 * is a data defect, not a mode).
 *
 * @throws RangeError on an empty list, an invalid event, or a first
 *   event not anchored at measure 0.
 */
export function createSetTimeSignaturesCommand(
  target: DocumentEditTarget,
  timeSignatures: readonly TimeSignature[],
): Command {
  const document = target.getDocument();
  if (timeSignatures.length === 0) {
    throw new RangeError(
      'createSetTimeSignaturesCommand: a song needs at least one time-signature event (the opening signature)',
    );
  }
  for (const event of timeSignatures) {
    validateTimeSignatureEvent(
      document,
      event,
      'createSetTimeSignaturesCommand',
    );
  }
  if (timeSignatures[0].measureIndex !== 0) {
    throw new RangeError(
      `createSetTimeSignaturesCommand: the first time-signature event must be at measure 0 (got ${timeSignatures[0].measureIndex})`,
    );
  }
  const previous = document.timeSignatures;
  const next = [...timeSignatures];
  return {
    do() {
      target.setDocument({ ...target.getDocument(), timeSignatures: next });
    },
    undo() {
      target.setDocument({ ...target.getDocument(), timeSignatures: previous });
    },
  };
}

/**
 * Replace the document's key-signature event list (P3.4; FR-3.1.2).
 * Insert, edit and remove all reduce to this; an EMPTY result list
 * REMOVES the field (the 03 optional shape — import writes absent,
 * not empty; the createSetChordsCommand precedent).
 *
 * Key ENCODABILITY is deliberately not checked here: the TEF codec is
 * the layer that owns the circle-of-fifths table (the serializer
 * throws loudly on export for a non-encodable key), and the model
 * layer stays codec-independent. The UI offers only TEF-encodable
 * keys (core/tef/tables vocabulary), and import only produces
 * encodable names — a hand-crafted document with a bogus key fails at
 * export, never silently.
 *
 * @throws RangeError on an invalid event (measure bound, empty key).
 */
export function createSetKeySignaturesCommand(
  target: DocumentEditTarget,
  keySignatures: readonly KeySignature[],
): Command {
  const document = target.getDocument();
  for (const event of keySignatures) {
    requireDocumentEventMeasureIndex(
      document,
      event.measureIndex,
      'createSetKeySignaturesCommand',
    );
    if (event.key.trim() === '') {
      throw new RangeError(
        'createSetKeySignaturesCommand: key must not be empty',
      );
    }
  }
  const previous = document.keySignatures;
  const next = [...keySignatures];
  const withKeys = (
    doc: TabDocument,
    list: readonly KeySignature[],
  ): TabDocument => {
    const { keySignatures: _previous, ...rest } = doc;
    return {
      ...rest,
      ...(list.length > 0 ? { keySignatures: list } : {}),
    };
  };
  return {
    do() {
      target.setDocument(withKeys(target.getDocument(), next));
    },
    undo() {
      target.setDocument(withKeys(target.getDocument(), previous ?? []));
    },
  };
}

/**
 * Replace the document's repeat-marker list (P5.11; 06 §P5.11).
 * Insert, toggle, count-set and remove all reduce to this; an EMPTY
 * result list REMOVES the field (the 03 optional shape — the
 * createSetKeySignaturesCommand precedent).
 *
 * Pairing is deliberately NOT enforced here: an unpaired marker is a
 * legitimate mid-edit state (the user opens a region before closing
 * it) and the pairing helper (core/model/repeats.ts) ignores what it
 * cannot pair — the glyph renders, playback does not expand. Shape
 * bounds (measure index, count) mirror validate.ts so a forged
 * command fails loud at the boundary instead of poisoning the store.
 * The count bound is the CARRY ENCODING's (MAX_REPEAT_COUNT — the
 * serializer's count slot is one byte; a forged 300 would export a
 * truncated 44 instead of failing), so it refuses beyond 255 too.
 */
export function createSetRepeatsCommand(
  target: DocumentEditTarget,
  repeats: readonly RepeatMarker[],
): Command {
  const document = target.getDocument();
  const seenSlots = new Set<string>();
  for (const marker of repeats) {
    requireDocumentEventMeasureIndex(
      document,
      marker.measureIndex,
      'createSetRepeatsCommand',
    );
    if (marker.kind !== 'start' && marker.kind !== 'end') {
      throw new RangeError(
        `createSetRepeatsCommand: kind must be "start" or "end" ` +
          `(got ${String(marker.kind)})`,
      );
    }
    if (
      marker.count !== undefined &&
      (!Number.isInteger(marker.count) ||
        marker.count < 1 ||
        marker.count > MAX_REPEAT_COUNT)
    ) {
      throw new RangeError(
        `createSetRepeatsCommand: count must be an integer in ` +
          `1..${MAX_REPEAT_COUNT} (got ${String(marker.count)})`,
      );
    }
    const slot = `${marker.measureIndex}:${marker.kind}`;
    if (seenSlots.has(slot)) {
      throw new RangeError(
        `createSetRepeatsCommand: duplicate ${marker.kind} repeat ` +
          `marker at measure ${marker.measureIndex}`,
      );
    }
    seenSlots.add(slot);
  }
  const previous = document.repeats;
  const next = [...repeats];
  const withRepeats = (
    doc: TabDocument,
    list: readonly RepeatMarker[],
  ): TabDocument => {
    const { repeats: _previous, ...rest } = doc;
    return {
      ...rest,
      ...(list.length > 0 ? { repeats: list } : {}),
    };
  };
  return {
    do() {
      target.setDocument(withRepeats(target.getDocument(), next));
    },
    undo() {
      target.setDocument(withRepeats(target.getDocument(), previous ?? []));
    },
  };
}

/**
 * Replace the document's text-section list (P5.12; 06 §P5.12).
 * Insert, commit and remove all reduce to this.
 *
 * THE DELTA TO THE createSetRepeatsCommand PRECEDENT (recorded):
 * an EMPTY result list is KEPT as an explicit `[]` — it does NOT
 * collapse to an absent field. The serializer's legacy fallback reads
 * `texts === undefined` as "a pre-P5.12 document — migrate the carry
 * spans"; collapsing a deleted-all list to absent would re-arm that
 * path and RESURRECT the carry the user just deleted (the no-double-
 * carry contract, tef-format-notes §21). UNDO restores the previous
 * value AS IT WAS (possibly `undefined` — the field absent): undoing
 * an insert into a legacy document re-arms the legacy path honestly.
 *
 * Shape bounds mirror validate.ts so a forged command fails loud at
 * the boundary: the text must be a string WITHOUT a NUL byte (the v3
 * short-string encoding is NUL-terminated — an embedded NUL would
 * truncate on re-read; the serializer's assertNoNul would throw at
 * export), and a present measureIndex must address the document.
 */
export function createSetTextsCommand(
  target: DocumentEditTarget,
  texts: readonly TextSection[],
): Command {
  const document = target.getDocument();
  for (const section of texts) {
    if (typeof section.text !== 'string') {
      throw new RangeError(
        'createSetTextsCommand: text must be a string (empty is legal)',
      );
    }
    if (section.text.includes('\u0000')) {
      throw new RangeError(
        'createSetTextsCommand: text contains a NUL byte — TEF short ' +
          'strings are NUL-terminated; the export would truncate it',
      );
    }
    if (section.measureIndex !== undefined) {
      requireDocumentEventMeasureIndex(
        document,
        section.measureIndex,
        'createSetTextsCommand',
      );
    }
  }
  const previous = document.texts;
  const next = [...texts];
  const withTexts = (
    doc: TabDocument,
    list: readonly TextSection[] | undefined,
  ): TabDocument => {
    const { texts: _previous, ...rest } = doc;
    return list === undefined ? rest : { ...rest, texts: list };
  };
  return {
    do() {
      target.setDocument(withTexts(target.getDocument(), next));
    },
    undo() {
      target.setDocument(withTexts(target.getDocument(), previous));
    },
  };
}
