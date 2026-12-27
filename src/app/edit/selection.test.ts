/**
 * Selection model pins (P5.1) — the pure module's contract:
 * canonical order, the anchor rules, the range/marquee geometry and
 * the per-track bounds. Everything here is document-free by design
 * (the store-side wiring lives in editorStore.test.ts).
 */

import { describe, expect, it } from 'vitest';
import {
  clearSelection,
  compareNoteKeys,
  contains,
  emptySelection,
  extendRange,
  marqueeSelection,
  noteKey,
  noteKeyBeyondCursor,
  notesInsideRect,
  rectFromCorners,
  sameNoteKey,
  selectOne,
  selectionAfterCursorLanding,
  selectionBounds,
  sortNoteKeys,
  toggleSelection,
  type MarqueeBox,
  type NoteKey,
} from './selection';

const TRACK = 'track-a';

function key(measureIndex: number, noteIndex: number): NoteKey {
  return noteKey(TRACK, measureIndex, noteIndex);
}

describe('noteKey helpers', () => {
  it('sameNoteKey compares positionally and compareNoteKeys orders canonically', () => {
    // GIVEN two keys on the same position and two on different ones:
    const a = key(1, 2);
    const b = key(1, 2);
    const c = key(0, 5);
    const d = noteKey('track-b', 1, 2);

    // THEN identity is positional, and the canonical order is
    // measure → noteIndex → trackId (the tiebreak totalizes).
    expect(sameNoteKey(a, b)).toBe(true);
    expect(sameNoteKey(a, c)).toBe(false);
    expect(compareNoteKeys(c, a)).toBeLessThan(0);
    expect(compareNoteKeys(a, d)).toBeLessThan(0);
    expect(compareNoteKeys(a, b)).toBe(0);
  });

  it('sortNoteKeys canonicalizes and collapses duplicates', () => {
    // GIVEN keys minted out of order with a duplicate:
    const keys = [key(2, 0), key(0, 3), key(0, 1), key(0, 1)];

    // THEN the sort is canonical (document/onset order) and the
    // duplicate collapses to one entry.
    expect(sortNoteKeys(keys)).toEqual([key(0, 1), key(0, 3), key(2, 0)]);
  });
});

describe('selectOne / clear / contains', () => {
  it('selectOne replaces the selection and anchors the note', () => {
    // GIVEN a two-note selection:
    const before = toggleSelection(selectOne(key(0, 0)), key(3, 1));
    expect(before.keys).toHaveLength(2);

    // WHEN selectOne runs on another note,
    const next = selectOne(key(1, 2));

    // THEN the selection is exactly that note AND the anchor rides
    // it (a following shift+click extends from it).
    expect(next.keys).toEqual([key(1, 2)]);
    expect(next.anchor).toEqual(key(1, 2));
    expect(before.anchor).toEqual(key(3, 1));
  });

  it('clearSelection and emptySelection drop every key and the anchor', () => {
    // GIVEN a selection with an anchor:
    const selection = selectOne(key(0, 0));

    // WHEN cleared (both entry points),
    expect(clearSelection()).toEqual(emptySelection());
    expect(clearSelection().keys).toHaveLength(0);

    // THEN contains() reports nothing selected.
    expect(contains(clearSelection(), key(0, 0))).toBe(false);
    expect(contains(selection, key(0, 0))).toBe(true);
  });
});

describe('toggleSelection (ctrl/cmd+click)', () => {
  it('adds a note in canonical order and moves the anchor to it', () => {
    // GIVEN the head selected:
    let selection = selectOne(key(0, 0));

    // WHEN a LATER note is toggled in,
    selection = toggleSelection(selection, key(2, 1));

    // THEN the set keeps canonical order (head first — the primary
    // rule) and the anchor moves to the ADDED note.
    expect(selection.keys).toEqual([key(0, 0), key(2, 1)]);
    expect(selection.anchor).toEqual(key(2, 1));

    // WHEN an EARLIER measure's note is toggled in, the canonical
    // order holds regardless of click order (m0n0 < m1n0 < m2n1).
    selection = toggleSelection(selection, key(1, 0));
    expect(selection.keys).toEqual([key(0, 0), key(1, 0), key(2, 1)]);
  });

  it('removes a selected note and keeps the anchor when it survives', () => {
    // GIVEN a two-note set anchored at the later note:
    let selection = selectOne(key(0, 0));
    selection = toggleSelection(selection, key(2, 1));

    // WHEN the NON-anchor note is toggled out,
    selection = toggleSelection(selection, key(0, 0));

    // THEN it leaves the set and the anchor is untouched.
    expect(selection.keys).toEqual([key(2, 1)]);
    expect(selection.anchor).toEqual(key(2, 1));
  });

  it('removing the anchor hands the anchor role to the head', () => {
    // GIVEN a set anchored at the head:
    let selection = selectOne(key(0, 0));
    selection = toggleSelection(selection, key(2, 1));
    expect(selection.anchor).toEqual(key(2, 1));

    // WHEN the ANCHOR note itself is toggled out,
    selection = toggleSelection(selection, key(2, 1));

    // THEN the set shrinks and the surviving head inherits the
    // anchor role (no stale anchors).
    expect(selection.keys).toEqual([key(0, 0)]);
    expect(selection.anchor).toEqual(key(0, 0));
  });

  it('removing the last note leaves no anchor', () => {
    // GIVEN a one-note selection:
    const selection = selectOne(key(0, 0));

    // WHEN it is toggled out,
    const next = toggleSelection(selection, key(0, 0));

    // THEN the selection is empty with no anchor (a later
    // shift+click degrades to a plain single select).
    expect(next.keys).toHaveLength(0);
    expect(next.anchor).toBeNull();
  });

  it('toggling the same note twice restores the original set', () => {
    // GIVEN a selection:
    const base = selectOne(key(0, 0));

    // WHEN a note is toggled in and back out,
    const toggled = toggleSelection(
      toggleSelection(base, key(3, 2)),
      key(3, 2),
    );

    // THEN the keys match the base (the anchor difference is the
    // documented rule — the anchor rode the added note).
    expect(toggled.keys).toEqual(base.keys);
  });
});

describe('extendRange (shift+click)', () => {
  // The flat candidate list stands in for the store's document-order
  // flatten: m0 has two notes, m1 has two, m2 has one.
  const candidates = [key(0, 0), key(0, 1), key(1, 0), key(1, 1), key(2, 0)];

  it('extends from the anchor to the target inclusive, onset-ordered', () => {
    // GIVEN an anchor at m0n1:
    const selection = { keys: [key(0, 1)], anchor: key(0, 1) };

    // WHEN the range extends to m1n1 (ACROSS measures),
    const next = extendRange(selection, key(1, 1), candidates);

    // THEN the result is the inclusive subsequence in candidate
    // (onset) order — the anchor keeps its head position.
    expect(next.keys).toEqual([key(0, 1), key(1, 0), key(1, 1)]);
    // AND the anchor survives (repeated shift+clicks re-extend).
    expect(next.anchor).toEqual(key(0, 1));
  });

  it('extends backwards (target before the anchor) over the same span', () => {
    // GIVEN an anchor at m2n0:
    const selection = { keys: [key(2, 0)], anchor: key(2, 0) };

    // WHEN shift+click lands on an EARLIER note (m0n0),
    const next = extendRange(selection, key(0, 0), candidates);

    // THEN the range is the same inclusive span, head-first.
    expect(next.keys).toEqual([
      key(0, 0),
      key(0, 1),
      key(1, 0),
      key(1, 1),
      key(2, 0),
    ]);
  });

  it('replaces the previous set (the range IS the selection)', () => {
    // GIVEN a selection carrying an OUT-OF-RANGE note:
    const selection = { keys: [key(0, 0), key(2, 0)], anchor: key(0, 0) };

    // WHEN the range extends m0n0 → m0n1,
    const next = extendRange(selection, key(0, 1), candidates);

    // THEN m2n0 left the selection — the range replaces.
    expect(next.keys).toEqual([key(0, 0), key(0, 1)]);
  });

  it('degrades to selectOne when the anchor is missing or stale', () => {
    // GIVEN no anchor at all:
    const noAnchor = { keys: [], anchor: null };
    expect(extendRange(noAnchor, key(1, 0), candidates)).toEqual(
      selectOne(key(1, 0)),
    );

    // GIVEN an anchor the candidates do not carry (stale):
    const staleAnchor = { keys: [], anchor: key(9, 9) };
    const next = extendRange(staleAnchor, key(1, 0), candidates);

    // THEN the shift+click still selects the target honestly.
    expect(next.keys).toEqual([key(1, 0)]);
    expect(next.anchor).toEqual(key(1, 0));
  });

  it('is a no-op when the target is not in the candidates', () => {
    // GIVEN an anchored selection:
    const selection = { keys: [key(0, 0)], anchor: key(0, 0) };

    // WHEN shift+click targets a key the candidates cannot resolve,
    const next = extendRange(selection, key(9, 9), candidates);

    // THEN nothing changes (a stale endpoint never re-targets).
    expect(next).toEqual(selection);
  });
});

describe('marquee', () => {
  const box = (
    measureIndex: number,
    noteIndex: number,
    x: number,
    y: number,
    width = 10,
    height = 10,
  ): MarqueeBox => ({ key: key(measureIndex, noteIndex), x, y, width, height });

  it('selects the intersecting notes in canonical order', () => {
    // GIVEN boxes straddling a rect (one fully inside, one
    // edge-grazing, one clear of it):
    const boxes = [
      box(2, 0, 50, 50), // inside
      box(0, 1, 5, 5), // grazes the rect's top-left corner
      box(1, 0, 500, 500), // far away
    ];
    const rect = rectFromCorners({ x: 10, y: 10 }, { x: 60, y: 60 });

    // WHEN the marquee runs,
    const selection = marqueeSelection(rect, boxes);

    // THEN only the intersecting notes join, canonically ordered
    // (m0n1 sorts before m2n0 — the head/primary rule).
    expect(selection.keys).toEqual([key(0, 1), key(2, 0)]);
    // AND the head anchors the result.
    expect(selection.anchor).toEqual(key(0, 1));
  });

  it('strict overlap: corner-touching misses, a grazing overlap counts', () => {
    // GIVEN a box at [10,20] × [10,20]:
    const boxes = [box(0, 0, 10, 10)];

    // WHEN a rect shares exactly one corner point with it (no
    // overlap REGION),
    const touching = rectFromCorners({ x: 0, y: 0 }, { x: 10, y: 10 });

    // THEN the strict overlaps never fire — corner-touching misses.
    expect(notesInsideRect(touching, boxes)).toHaveLength(0);

    // WHEN a rect GRAZES the box (overlaps on both axes),
    const graze = rectFromCorners({ x: 5, y: 5 }, { x: 15, y: 15 });

    // THEN it counts (intersection, not containment — the
    // forgiving marquee posture).
    expect(notesInsideRect(graze, boxes)).toEqual([key(0, 0)]);

    // GIVEN a rect fully clear of every box:
    const disjoint = rectFromCorners({ x: 100, y: 100 }, { x: 200, y: 200 });

    // THEN the marquee encloses nothing (and CLEARS — it replaces).
    const selection = marqueeSelection(disjoint, boxes);
    expect(selection.keys).toHaveLength(0);
    expect(selection.anchor).toBeNull();
  });

  it('a zero-area drag outside every box selects nothing', () => {
    // GIVEN boxes and a degenerate (zero-area) rect clear of them:
    const boxes = [box(0, 0, 10, 10, 20, 20)];
    const point = rectFromCorners({ x: 50, y: 50 }, { x: 50, y: 50 });

    // THEN the degenerate rect encloses nothing. (notesInsideRect
    // stays the pure intersection test — the zero-area refusal is
    // marqueeSelection's guard; see the next pin.)
    expect(notesInsideRect(point, boxes)).toHaveLength(0);
  });

  it('a zero-area sweep INSIDE a glyph band selects nothing (vertical and horizontal)', () => {
    // GIVEN a box spanning [10,30] × [10,30] and sweep rects with
    // ZERO area on one axis but real overlap on the other (the sweep
    // line runs straight THROUGH the box):
    const boxes = [box(0, 0, 10, 10, 20, 20)];
    const vertical = rectFromCorners({ x: 15, y: 0 }, { x: 15, y: 40 });
    const horizontal = rectFromCorners({ x: 0, y: 15 }, { x: 40, y: 15 });

    // THEN neither sweep marquee-selects anything — a line is not a
    // box (the guard lives in marqueeSelection; notesInsideRect's
    // strict overlaps WOULD fire on the line, which is exactly why
    // the guard exists).
    expect(marqueeSelection(vertical, boxes).keys).toHaveLength(0);
    expect(marqueeSelection(horizontal, boxes).keys).toHaveLength(0);

    // AND the refused sweep leaves no anchor either (it selects
    // NOTHING — the empty selection's honest shape).
    const refused = marqueeSelection(vertical, boxes);
    expect(refused.keys).toEqual([]);
    expect(refused.anchor).toBeNull();
  });
});

describe('selectionBounds', () => {
  it('reports the per-track measure span with head/tail keys', () => {
    // GIVEN a selection touching two tracks (the model supports it
    // even though the store scopes to one):
    const selection = {
      keys: [
        key(2, 0),
        key(0, 1),
        noteKey('track-b', 1, 0),
        noteKey('track-b', 3, 2),
      ],
      anchor: key(2, 0),
    };

    // WHEN bounds resolve,
    const bounds = selectionBounds(selection);

    // THEN each track carries its measure span + head/tail keys, in
    // first-appearance order (the canonical sort puts m0 first).
    expect(bounds).toEqual([
      {
        trackId: TRACK,
        startMeasure: 0,
        endMeasure: 2,
        first: key(0, 1),
        last: key(2, 0),
      },
      {
        trackId: 'track-b',
        startMeasure: 1,
        endMeasure: 3,
        first: noteKey('track-b', 1, 0),
        last: noteKey('track-b', 3, 2),
      },
    ]);
  });

  it('an empty selection has no bounds', () => {
    expect(selectionBounds(emptySelection())).toEqual([]);
  });
});

describe('cursor-walk semantics (P5.6 — the range-walk folding)', () => {
  const candidates = [key(0, 0), key(0, 1), key(1, 0), key(1, 1)];

  it('landing on a note with a plain walk selects it (the selectOne posture)', () => {
    // GIVEN a selection with an anchor elsewhere:
    const selection = { keys: [key(1, 1)], anchor: key(1, 1) };

    // WHEN the cursor lands on a note, plain (no shift),
    const landed = selectionAfterCursorLanding(
      selection,
      key(0, 1),
      candidates,
      false,
    );

    // THEN the selection BECOMES that note (the old note-to-note
    // collapse, now cursor-driven) and anchors it.
    expect(landed.keys).toEqual([key(0, 1)]);
    expect(landed.anchor).toEqual(key(0, 1));
  });

  it('landing on a note with shift held extends the range from the anchor', () => {
    // GIVEN the anchor at m0n0:
    const selection = { keys: [key(0, 0)], anchor: key(0, 0) };

    // WHEN the walk lands on m1n1 with shift held,
    const landed = selectionAfterCursorLanding(
      selection,
      key(1, 1),
      candidates,
      true,
    );

    // THEN the range EXTENDS from the anchor (onset-ordered, across
    // measures) and the anchor SURVIVES (repeated shift+arrows
    // re-extend from the same anchor).
    expect(landed.keys).toEqual([key(0, 0), key(0, 1), key(1, 0), key(1, 1)]);
    expect(landed.anchor).toEqual(key(0, 0));
  });

  it('landing on an EMPTY cell clears the SINGLE-note selection — the follow rule (owner item 3)', () => {
    // GIVEN a single-note selection:
    const selection = { keys: [key(0, 0)], anchor: key(0, 0) };

    // WHEN the cursor lands on a bare cell (no note addresses it),
    const landed = selectionAfterCursorLanding(
      selection,
      null,
      candidates,
      false,
    );

    // THEN the selection CLEARS — the single-note selection follows
    // the cursor, so stepping off a note leaves nothing stranded on
    // the passed note (owner report: "if you cross an existing note
    // that it transfers the active note selection to that note and
    // leaves it there as you continue on your arrowing journey. I'm
    // not sure that makes sense."). The cursor may still sit on the
    // empty cell — only the SELECTION follows.
    expect(landed.keys).toEqual([]);
    expect(landed.anchor).toBeNull();
  });

  it('landing on an EMPTY cell leaves a MULTI-selection standing (boundary recorded)', () => {
    // GIVEN a two-note selection:
    const selection = { keys: [key(0, 0), key(0, 1)], anchor: key(0, 0) };

    // WHEN the cursor lands on a bare cell,
    const landed = selectionAfterCursorLanding(
      selection,
      null,
      candidates,
      false,
    );

    // THEN the multi-selection is UNTOUCHED — the follow/clear rule
    // covers SINGLE-note selections only (the boundary the owner
    // report's fix recorded: "multi-selection is NOT cursor-synced").
    expect(landed).toEqual(selection);
  });

  it('shift-landing on an empty cell leaves the range standing (extension happens on NOTE landings only)', () => {
    // GIVEN a single-note selection (the range's anchor):
    const selection = { keys: [key(0, 0)], anchor: key(0, 0) };
    // WHEN the shift-landing lands on a bare cell,
    // THEN the range stands — the single-selection follow/clear rule
    // does NOT apply to the extended range (the recorded boundary:
    // "the range stands on bare landings — extension only happens on
    // note landings").
    expect(
      selectionAfterCursorLanding(selection, null, candidates, true),
    ).toEqual(selection);
  });
});

describe('noteKeyBeyondCursor (P5.6 ctrl/cmd+arrow note-onset jumps)', () => {
  const positions = [
    { key: key(0, 0), absoluteSlot: 0 },
    { key: key(0, 1), absoluteSlot: 4 },
    { key: key(0, 2), absoluteSlot: 8 },
    { key: key(1, 0), absoluteSlot: 16 },
    { key: key(1, 1), absoluteSlot: 20 },
  ];

  it('finds the NEXT note onset strictly beyond the cursor (across measures)', () => {
    // A cursor ON an onset jumps to the FOLLOWING note, never
    // re-selects itself.
    expect(noteKeyBeyondCursor(positions, 0, 1)).toEqual(key(0, 1));
    expect(noteKeyBeyondCursor(positions, 4, 1)).toEqual(key(0, 2));
    // ACROSS the bar line: from m0's last onset the next is m1n0.
    expect(noteKeyBeyondCursor(positions, 12, 1)).toEqual(key(1, 0));
    // Past the last onset: nothing (the honest no-op).
    expect(noteKeyBeyondCursor(positions, 20, 1)).toBeNull();
  });

  it('finds the PREVIOUS note onset strictly before the cursor', () => {
    expect(noteKeyBeyondCursor(positions, 20, -1)).toEqual(key(1, 0));
    expect(noteKeyBeyondCursor(positions, 16, -1)).toEqual(key(0, 2));
    // Before the first onset: nothing.
    expect(noteKeyBeyondCursor(positions, 0, -1)).toBeNull();
  });

  it('a cursor between onsets jumps to the nearest note in each direction', () => {
    expect(noteKeyBeyondCursor(positions, 5, 1)).toEqual(key(0, 2));
    expect(noteKeyBeyondCursor(positions, 5, -1)).toEqual(key(0, 1));
  });

  it('lands BOTH directions on the chord LEADER — ctrl+Left and ctrl+Right never disagree on the stack member', () => {
    // GIVEN a stack: the leader at onset 8 (m0n2) plus a member at
    // the SAME onset (m0n3 — chord members ride their leader's
    // position; the leader precedes its members in document order),
    const chordPositions = [
      { key: key(0, 0), absoluteSlot: 0 },
      { key: key(0, 1), absoluteSlot: 4 },
      { key: key(0, 2), absoluteSlot: 8 }, // the LEADER
      { key: key(0, 3), absoluteSlot: 8 }, // the member
      { key: key(1, 0), absoluteSlot: 16 },
    ];

    // WHEN the cursor sits PAST the stack (slot 12) and jumps BACK,
    // THEN the jump lands on the LEADER — the earliest match at the
    // found onset (the backward scan must not return the last
    // member at the onset),
    expect(noteKeyBeyondCursor(chordPositions, 12, -1)).toEqual(key(0, 2));

    // AND WHEN the cursor sits BEFORE the stack (slot 4) and jumps
    // FORWARD, it lands on the SAME leader (the ascending scan
    // already returned the first key at the onset — the pair now
    // agrees: both directions address the stack's leader).
    expect(noteKeyBeyondCursor(chordPositions, 4, 1)).toEqual(key(0, 2));
  });
});
