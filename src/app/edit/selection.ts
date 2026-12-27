/**
 * Multi-note selection model (P5.1; specs/06 §P5.1 — "Selection is a
 * pure module (selection.ts) with add/toggle/range/marquee/clear
 * operations and a stable order").
 *
 * PURE: no document, no store, no DOM — every operation is a function
 * of its inputs. The editor store wires this module (it owns the
 * document truth the keys address) and the canvas supplies the layout
 * geometry the marquee consumes.
 *
 * NOTE KEYS — the recorded judgment call (P5.1):
 * A key is {trackId, measureIndex, noteIndex} — positional, NOT a
 * stable note id. The model has no identity to borrow: 03's Note (and
 * the TEF it mirrors) carries no id field, so a synthetic id would
 * either pollute the persistence round trip or live in a session-only
 * side map that dies on save/load — neither is "stable". Every other
 * coordinate system in the app already speaks (track, measure, note
 * index): the renderer's `data-note="m<i>n<j>"` identifiers,
 * resolveCanvasTarget, the layout tree, the clipboard planner, and
 * sanitizeSelection. Structural edits (measure insert/delete, note
 * delete, undo/redo) already carry a remap/sanitize contract for the
 * single selection; the multi-set inherits the SAME rules at the
 * SAME sites — the store is the remap layer, this module stays pure.
 *
 * ORDER — canonical document order, click-order independent:
 * keys are kept sorted by (measureIndex, noteIndex, trackId). Within
 * a track that IS onset order (the notes list is onset-sorted — the
 * layout engine rejects non-monotonic onsets — with chord members
 * tied after their leader), so "the first key" is the selection's
 * HEAD (earliest note). The trackId tiebreak keeps the order total
 * for the multi-track case the model supports; the store only ever
 * selects within the visible track (FR-12.3.4 single-track view).
 *
 * PRIMARY SELECTION — the rule the store documents:
 * the single-selection field (`selection: NoteSelection | null`,
 * which every pre-P5.1 consumer reads) derives from the HEAD of the
 * key set — the first key in canonical order. Head semantics keep
 * the transport's start position and the loop region's start in
 * agreement (both address the same note — the startPosition module's
 * own consistency principle) and make the primary click-order
 * independent.
 *
 * ANCHOR — what shift+click extends from:
 * selectOne and toggle-ADD move the anchor to the interacted note;
 * toggle-REMOVE keeps it unless the removed key WAS the anchor, in
 * which case the head of the shrunken set inherits the anchor role
 * (no stale anchors; an empty set leaves none). extendRange keeps
 * the anchor (repeated shift+clicks re-extend from the SAME anchor —
 * the file-manager posture). A marquee anchors at its head.
 */

/** One addressed note: track + position within the track's document
 *  order. See the module doc for why positional keys beat synthetic
 *  ids here. */
export interface NoteKey {
  readonly trackId: string;
  readonly measureIndex: number;
  readonly noteIndex: number;
}

/** The selection: an ordered (canonical) set of keys plus the anchor
 *  shift+click extends from. `keys` is always sorted by
 *  {@link compareNoteKeys} and duplicate-free — every operation
 *  restores that invariant, so consumers never re-sort. */
export interface Selection {
  readonly keys: readonly NoteKey[];
  readonly anchor: NoteKey | null;
}

/** An axis-aligned rectangle in layout (viewBox) coordinates. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A note's bounding box for marquee hit-testing, in layout
 *  coordinates. The canvas builds these from the laid-out geometry
 *  using the SAME glyph hit box the click path uses (one hit model —
 *  see EditorCanvas). */
export interface MarqueeBox {
  readonly key: NoteKey;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Per-track selection bounds: the measure span the track's keys
 *  touch, plus the head/tail keys (canonical order) — the endpoints
 *  carry everything a caller needs to resolve onset-level spans
 *  (this module stays document-free; the playback lane consumes
 *  startMeasure/endMeasure directly — LoopBounds is measure-
 *  granular, see playback/controller.ts). */
export interface SelectionTrackBounds {
  readonly trackId: string;
  /** First measure touched (inclusive). */
  readonly startMeasure: number;
  /** Last measure touched (inclusive). */
  readonly endMeasure: number;
  /** Head key of the track's selection (canonical order). */
  readonly first: NoteKey;
  /** Tail key of the track's selection (canonical order). */
  readonly last: NoteKey;
}

/** Build a key (the store calls this with its visible track id). */
export function noteKey(
  trackId: string,
  measureIndex: number,
  noteIndex: number,
): NoteKey {
  return { trackId, measureIndex, noteIndex };
}

/** Key identity (positional equality). */
export function sameNoteKey(a: NoteKey, b: NoteKey): boolean {
  return (
    a.trackId === b.trackId &&
    a.measureIndex === b.measureIndex &&
    a.noteIndex === b.noteIndex
  );
}

/** Canonical order: measure, then note index, then track id (the
 *  tiebreak keeps the order total for multi-track sets; single-track
 *  selections — the store's reality — never reach it). */
export function compareNoteKeys(a: NoteKey, b: NoteKey): number {
  return (
    a.measureIndex - b.measureIndex ||
    a.noteIndex - b.noteIndex ||
    (a.trackId < b.trackId ? -1 : a.trackId > b.trackId ? 1 : 0)
  );
}

/** Canonical order + duplicate collapse (the invariant every
 *  operation restores; exported so the store's sanitization paths
 *  reuse the exact same rule). */
export function sortNoteKeys(keys: readonly NoteKey[]): NoteKey[] {
  const seen = new Set<string>();
  const sorted: NoteKey[] = [];
  for (const key of [...keys].sort(compareNoteKeys)) {
    const identity = `${key.trackId}:${key.measureIndex}:${key.noteIndex}`;
    if (!seen.has(identity)) {
      seen.add(identity);
      sorted.push(key);
    }
  }
  return sorted;
}

/** The empty selection (no keys, no anchor). */
export function emptySelection(): Selection {
  return { keys: [], anchor: null };
}

/** Clear (the identity of "nothing selected"). */
export function clearSelection(): Selection {
  return emptySelection();
}

/** Plain click: the selection BECOMES one note; that note anchors
 *  (a subsequent shift+click extends from it). */
export function selectOne(key: NoteKey): Selection {
  return { keys: [key], anchor: key };
}

/** ctrl/cmd+click: toggle a note in/out of the set.
 *
 *  - ADD appends (canonical order restores) and moves the anchor to
 *    the added note;
 *  - REMOVE filters it out; the anchor survives UNLESS the removed
 *    key was the anchor — then the head of the shrunken set inherits
 *    the anchor role (no stale anchors; an empty set leaves none). */
export function toggleSelection(selection: Selection, key: NoteKey): Selection {
  if (contains(selection, key)) {
    const keys = selection.keys.filter(
      (existing) => !sameNoteKey(existing, key),
    );
    const anchor =
      selection.anchor !== null && sameNoteKey(selection.anchor, key)
        ? (keys[0] ?? null)
        : selection.anchor;
    return { keys, anchor };
  }
  return {
    keys: sortNoteKeys([...selection.keys, key]),
    anchor: key,
  };
}

/**
 * shift+click: extend a range from the anchor to the target.
 *
 * `candidates` is the flat, onset-ordered key list the range is cut
 * from (the store passes the visible track's notes in document
 * order); the result is the INCLUSIVE subsequence between anchor and
 * target — onset-ordered by construction, across strings and across
 * measures (chord stacks ride their onset's list position). The
 * range REPLACES the selection (the standard shift+click posture);
 * the anchor survives (repeated shift+clicks re-extend from it).
 *
 * Honest fallbacks: no anchor (or an anchor the candidates do not
 * carry) degrades to selectOne(target) — the shift+click still
 * selects something; a target the candidates do not carry is a
 * no-op (a range endpoint the canvas cannot resolve never
 * re-targets silently).
 */
export function extendRange(
  selection: Selection,
  target: NoteKey,
  candidates: readonly NoteKey[],
): Selection {
  const targetIndex = candidates.findIndex((key) => sameNoteKey(key, target));
  if (targetIndex < 0) {
    return selection; // stale target — honest no-op
  }
  const anchor = selection.anchor;
  const anchorIndex =
    anchor !== null
      ? candidates.findIndex((key) => sameNoteKey(key, anchor))
      : -1;
  if (anchorIndex < 0) {
    return selectOne(target); // no usable anchor — plain single select
  }
  const low = Math.min(anchorIndex, targetIndex);
  const high = Math.max(anchorIndex, targetIndex);
  return {
    keys: candidates.slice(low, high + 1),
    anchor,
  };
}

/** A rect from two corner points (order-independent — the canvas
 *  hands over whatever drag direction produced). */
export function rectFromCorners(
  a: { readonly x: number; readonly y: number },
  b: { readonly x: number; readonly y: number },
): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

/**
 * The notes a rect encloses — INTERSECTION semantics: a note counts
 * when the rect overlaps its box at all (the standard marquee
 * posture — dragging partially across a note catches it; a tight
 * enclosure catches it under containment too, so the two readings
 * only diverge on edge-grazing drags, where intersection is the
 * forgiving one).
 */
export function notesInsideRect(
  rect: Rect,
  boxes: readonly MarqueeBox[],
): readonly NoteKey[] {
  const enclosed: NoteKey[] = [];
  for (const box of boxes) {
    const overlapsX = rect.x < box.x + box.width && box.x < rect.x + rect.width;
    const overlapsY =
      rect.y < box.y + box.height && box.y < rect.y + rect.height;
    if (overlapsX && overlapsY) {
      enclosed.push(box.key);
    }
  }
  return sortNoteKeys(enclosed);
}

/**
 * marquee: the selection BECOMES the enclosed notes (a marquee
 * replaces — it never unions with the previous selection; an
 * enclosure of nothing therefore CLEARS). The head of the result
 * anchors (a subsequent shift+click extends from it).
 *
 * ZERO-AREA GUARD (P5.1 review round): a rect with no area on
 * EITHER axis is not a marquee — it selects NOTHING, even when its
 * sweep line runs straight through a glyph band. notesInsideRect
 * stays the pure intersection test (a point inside a box does
 * intersect it); this guard is the model-level contract that a
 * line is not a box — the verdict a click-sized or single-axis
 * sweep must never mint a selection from.
 */
export function marqueeSelection(
  rect: Rect,
  boxes: readonly MarqueeBox[],
): Selection {
  if (rect.width <= 0 || rect.height <= 0) {
    return emptySelection();
  }
  const keys = notesInsideRect(rect, boxes);
  return { keys, anchor: keys[0] ?? null };
}

/** Whether a key is selected. */
export function contains(selection: Selection, key: NoteKey): boolean {
  return selection.keys.some((existing) => sameNoteKey(existing, key));
}

/**
 * P5.6 range-walk semantics: what the SELECTION becomes when the
 * cursor lands after an arrow step (the lane-S refactor suggestion —
 * arrow-walking folded into the pure module).
 *
 *  - landing on a note, plain walk: the selection BECOMES that note
 *    (the old note-to-note collapse, now cursor-driven — a click's
 *    selectOne posture);
 *  - landing on a note, shift walk: the range EXTENDS from the
 *    anchor to it ({@link extendRange} — the anchor survives, so
 *    repeated shift+arrows re-extend from the SAME anchor);
 *  - landing on an EMPTY cell, plain walk: the SINGLE-NOTE selection
 *    CLEARS — the selection follows the cursor, so stepping off a
 *    note onto bare staff leaves nothing stranded on the passed
 *    note (owner report: "when arrowing around I notice that if you
 *    cross an existing note that it transfers the active note
 *    selection to that note and leaves it there as you continue on
 *    your arrowing journey. I'm not sure that makes sense."). The
 *    cursor may still sit on the empty cell (P5.6's "the cursor must
 *    be able to sit on an empty cell") — only the SELECTION follows
 *    the cursor now.
 *  - landing on an EMPTY cell, shift walk: the range STANDS — the
 *    shift walk EXTENDS (anchor → target) and extension only happens
 *    on note landings; a bare landing moves the cursor without
 *    touching the range the user is building.
 *
 * BOUNDARY (recorded): the follow/clear rule covers SINGLE-NOTE
 * selections only — a multi-selection (>1 keys) is NOT cursor-synced
 * (stepping onto empty staff leaves it standing; the owner's stranded
 * note was the single-selection case). Landing on a note still
 * collapses ANY set to that one note (the plain-walk selectOne
 * posture above is unchanged).
 *
 * `landed` is the note the cursor's cell addresses (null = an empty
 * cell); `candidates` is the flat onset-ordered key list the range is
 * cut from (the store passes the visible track's notes in document
 * order — the extendRange contract).
 *
 * RESTS (owner request — "make sure you can select a rest like any
 * other note with the keyboard"): the landed key may address a REST —
 * rests are Notes (fret -1) and ride the SAME key space (the store's
 * landCursorOn resolves the rest-ness; this module stays
 * document-free). A rest landing rides the same postures as a note
 * landing: selectOne (plain walk — any set collapses to it) or
 * extendRange (shift walk — the range cuts through the rest like any
 * candidate, flatNotePositions carries rests). The ctrl+arrow jump
 * keeps its note-onset semantics upstream (the store skips rests —
 * a rest is not a note onset; the distinction lives in specs/05
 * FR-3.2.4, not here).
 */
export function selectionAfterCursorLanding(
  selection: Selection,
  landed: NoteKey | null,
  candidates: readonly NoteKey[],
  extend: boolean,
): Selection {
  if (landed === null) {
    // Bare cell: the shift walk's range stands (extension only
    // happens on note landings); a plain walk clears the SINGLE-note
    // selection — the follow-the-cursor rule. A multi-selection is
    // not cursor-synced (boundary recorded above).
    if (extend) {
      return selection;
    }
    return selection.keys.length > 1 ? selection : emptySelection();
  }
  if (extend) {
    return extendRange(selection, landed, candidates);
  }
  return selectOne(landed);
}

/** One note position for the ctrl/cmd+arrow jump: the key plus the
 *  note's onset in ABSOLUTE slot space (the store resolves the
 *  absolute coordinate — measure capacities are document knowledge;
 *  this module stays document-free). */
export interface NoteOnsetPosition {
  readonly key: NoteKey;
  readonly absoluteSlot: number;
}

/**
 * P5.6 ctrl/cmd+left/right: the key of the NEXT (direction 1) or
 * PREVIOUS (direction -1) note onset relative to the cursor's
 * absolute slot — strictly beyond it on both sides, so a cursor
 * sitting ON a note's onset jumps to the FOLLOWING/PRECEDING note,
 * never re-selects itself. Chord members share their leader's onset:
 * the EARLIEST key at the target onset wins — the leader (it precedes
 * its members in document order) — in BOTH directions (review round:
 * the backward scan used to return the LAST member at the found
 * onset, so ctrl+Left and ctrl+Right landed on different stack
 * members; the pair must agree on the leader). `positions` must be
 * sorted by absoluteSlot ascending (the store builds it in document
 * order, which IS onset order). Null = no note in that direction —
 * the cursor stands (the honest no-op, same family as the move
 * planner's refusals).
 */
export function noteKeyBeyondCursor(
  positions: readonly NoteOnsetPosition[],
  cursorAbsoluteSlot: number,
  direction: 1 | -1,
): NoteKey | null {
  if (direction === 1) {
    for (const position of positions) {
      if (position.absoluteSlot > cursorAbsoluteSlot) {
        // Ascending scan: the FIRST entry past the cursor is the
        // earliest (leader) key at the found onset.
        return position.key;
      }
    }
    return null;
  }
  for (let index = positions.length - 1; index >= 0; index -= 1) {
    const position = positions[index];
    if (position.absoluteSlot < cursorAbsoluteSlot) {
      // The LAST entry before the cursor is the LAST member at the
      // found onset — walk back to the EARLIEST entry at the same
      // onset so the backward jump lands on the leader, exactly
      // where the forward jump lands (the pair must not contradict).
      let leaderIndex = index;
      while (
        leaderIndex - 1 >= 0 &&
        positions[leaderIndex - 1].absoluteSlot === position.absoluteSlot
      ) {
        leaderIndex -= 1;
      }
      return positions[leaderIndex].key;
    }
  }
  return null;
}

/**
 * Per-track bounds (first-appearance order): the measure span each
 * track's keys touch + the track's head/tail keys. "Onset span" is
 * carried by the endpoint keys (the caller resolves onsets through
 * the document); the measure span is what the playback lane's
 * measure-granular LoopBounds consumes.
 */
export function selectionBounds(
  selection: Selection,
): readonly SelectionTrackBounds[] {
  const byTrack = new Map<string, NoteKey[]>();
  for (const key of selection.keys) {
    const trackKeys = byTrack.get(key.trackId) ?? [];
    trackKeys.push(key);
    byTrack.set(key.trackId, trackKeys);
  }
  const bounds: SelectionTrackBounds[] = [];
  for (const [trackId, trackKeys] of byTrack) {
    const ordered = sortNoteKeys(trackKeys);
    const measures = ordered.map((key) => key.measureIndex);
    bounds.push({
      trackId,
      startMeasure: Math.min(...measures),
      endMeasure: Math.max(...measures),
      first: ordered[0],
      last: ordered[ordered.length - 1],
    });
  }
  return bounds;
}
