/**
 * moveNotesPlan equivalence pin (P5.4-5.6 review round 2).
 *
 * WHY THIS FILE EXISTS: the O(M²)→O(M) refactor (grids resolved ONCE
 * per plan via resolveTrackSlotGrids instead of a per-measure
 * measureGrid walk — measureGrid re-resolves the song's time-
 * signature events on EVERY call) was verified output-identical by a
 * throwaway script — 1120 plans on the seed song, byte-identical
 * before/after. A pure function guarded ONLY by a deleted script is
 * how regressions sneak back in: this file IS that guard, committed.
 *
 * The envelope (seed-song subset of the reviewer's 18 keys × 102
 * cells × 3 selection contexts):
 *
 *  - dragged keys — the seed's 14 notes PLUS 4 stale keys (negative
 *    measure, measure past the end, the empty measure's index, an
 *    index past m0's last note): 18 keys;
 *  - drop cells — every in-range cell (5 measures × the seed grid's
 *    slots) PLUS 6 out-of-range cells (negative/past-end measures,
 *    negative and past-capacity slots): 86 cells;
 *  - selection contexts — empty / single / multi (the planner reads
 *    state.selectionKeys directly; the anchor is always in the move
 *    set regardless of the context).
 *
 * 18 × 86 × 3 = 4644 plan calls, snapshotted as plan JSON per
 * context, row-major (one row per draggedKey, cells in order) — the
 * snapshot IS the output-identity pin: any field, ordering, or
 * accept/refuse flip reddens it. Budget: <2s (the planner is O(M)
 * per call and the seed is 5 measures — the whole envelope runs in a
 * fraction of that).
 *
 * The planner is pure over state.document + state.selectionKeys —
 * the context variants spread the live store state and swap only
 * selectionKeys; nothing here mutates the store.
 */

import { describe, expect, it } from 'vitest';
import {
  createEditorStore,
  moveNotesPlan,
  selectedTrackOf,
  type EditorState,
} from './editorStore';
import type { CellPosition } from '../edit/interaction';
import type { NoteKey } from '../edit/selection';
import { firstVoiceNotes } from '../../core/edit/operations';
import { computeSlotGrid } from '../../core/layout/grid';

function keyOf(
  trackId: string,
  measureIndex: number,
  noteIndex: number,
): NoteKey {
  return { trackId, measureIndex, noteIndex };
}

describe('moveNotesPlan — planner equivalence pin (O(M²)→O(M) output-identity guard)', () => {
  it('plans the full draggedKey × dropCell × selection envelope identically (snapshot)', () => {
    // GIVEN the seed song's store state (the planner consumes
    // document + selectionKeys only):
    const store = createEditorStore();
    const base = store.getState();
    const track = selectedTrackOf(base);
    // The seed carries ONE time-signature event covering every
    // measure — all measures share the 4/4 grid:
    const capacity = computeSlotGrid(
      base.document.timeSignatures[0],
    ).slotsPerMeasure;

    // Every real note key (14 on the seed: 4+2+2+6+0 notes),
    // PLUS the stale-key set (negative measure, past-end measure,
    // the empty measure's index, past m0's last note):
    const realKeys: NoteKey[] = [];
    track.measures.forEach((measure, measureIndex) => {
      firstVoiceNotes(measure).forEach((_note, noteIndex) => {
        realKeys.push(keyOf(track.id, measureIndex, noteIndex));
      });
    });
    const draggedKeys: NoteKey[] = [
      ...realKeys,
      keyOf(track.id, -1, 0),
      keyOf(track.id, track.measures.length, 0),
      keyOf(track.id, track.measures.length - 1, 0), // the empty measure
      keyOf(track.id, 0, firstVoiceNotes(track.measures[0]).length),
    ];

    // Every in-range cell (measure × slot) PLUS the out-of-range
    // set (the planner's stringIndex is irrelevant to the plan —
    // targets carry the note's own string — so it rides at 0):
    const dropCells: CellPosition[] = [];
    for (
      let measureIndex = 0;
      measureIndex < track.measures.length;
      measureIndex += 1
    ) {
      for (let slotOffset = 0; slotOffset < capacity; slotOffset += 1) {
        dropCells.push({ measureIndex, slotOffset, stringIndex: 0 });
      }
    }
    dropCells.push(
      { measureIndex: -1, slotOffset: 0, stringIndex: 0 },
      { measureIndex: track.measures.length, slotOffset: 0, stringIndex: 0 },
      { measureIndex: 0, slotOffset: -1, stringIndex: 0 },
      { measureIndex: 0, slotOffset: capacity, stringIndex: 0 },
      { measureIndex: 2, slotOffset: capacity + 4, stringIndex: 0 },
      { measureIndex: -2, slotOffset: -3, stringIndex: 0 },
    );

    // The three selection contexts (the move-set loop reads
    // selectionKeys; the anchor rides along regardless):
    const contexts: { readonly name: string; readonly keys: NoteKey[] }[] = [
      { name: 'empty', keys: [] },
      { name: 'single', keys: [keyOf(track.id, 0, 0)] },
      {
        name: 'multi',
        keys: [
          keyOf(track.id, 0, 0),
          keyOf(track.id, 1, 1),
          keyOf(track.id, 3, 4),
        ],
      },
    ];

    // The envelope's shape is pinned too — a silent shrink (a
    // dropped context, a trimmed cell range) must not slip through
    // as "the snapshot still passes":
    expect(draggedKeys).toHaveLength(18);
    expect(dropCells).toHaveLength(86);
    expect(contexts).toHaveLength(3);

    // WHEN every combo runs (row-major: draggedKey, then dropCell),
    const plansByContext = contexts.map((context) => {
      const state: EditorState = {
        ...base,
        selectionKeys: context.keys,
      };
      return draggedKeys.map((draggedKey) =>
        dropCells.map((dropCell) => moveNotesPlan(state, draggedKey, dropCell)),
      );
    });

    // THEN the plan JSON is the pin — one snapshot per context.
    // (Compact JSON: 4644 plans pretty-printed would bury the file;
    // identity is the contract, not readability. Row index = the
    // draggedKey's position above, cell index = dropCells' order.)
    for (const [index, context] of contexts.entries()) {
      expect(JSON.stringify(plansByContext[index])).toMatchSnapshot(
        `${context.name} selection context — 18 draggedKeys × 86 dropCells (row-major)`,
      );
    }

    // AND the envelope is not vacuous: the seed's real geometry
    // yields a substantial non-null plan population (the stale keys
    // and out-of-range cells refuse — null — by contract). The exact
    // count pins the accept/refuse split alongside the JSON itself.
    const allPlans = plansByContext.flat(2);
    expect(allPlans).toHaveLength(18 * 86 * 3);
    expect(allPlans.filter((plan) => plan !== null).length).toBe(1664);
  });
});
