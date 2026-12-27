/**
 * P1.7 editing operations — unit tests.
 *
 * Covers: insert/delete measure (incl. undo round-trips and guards),
 * set-measure-notes (placement/duration/paste primitive), set-tempo
 * (stepper + UR-2 coalescing), set-note-fret (UR-2 coalescing), and
 * the fit helpers the store uses to enable/disable UI actions.
 */

import { describe, expect, it } from 'vitest';
import type { Command } from './command';
import { UndoHistory } from './history';
import {
  createDeleteMeasureCommand,
  createInsertMeasureCommand,
  createSetChordsCommand,
  createSetMeasureNotesCommand,
  createSetNoteEffectCommand,
  createSetNoteFretCommand,
  createSetRepeatsCommand,
  createSetTempoCommand,
  createSetTextsCommand,
  createSetTrackCapoCommand,
  createTieForwardCommand,
  createRemoveTieCommand,
  emptyMeasure,
  fillMeasureRemainder,
  findTrackById,
  firstVoiceNotes,
  fitDurationToWidth,
  isTieForwardEligible,
  measureCanAppendNote,
  measureUsedSlots,
  notesSequenceFits,
  restsForWidth,
  type DocumentEditTarget,
} from './operations';
import {
  DOTTED_QUARTER,
  EIGHTH,
  HALF,
  SIXTEENTH,
  THIRTY_SECOND,
  TRIPLET_QUARTER,
  WHOLE,
  measure,
  note,
  rest,
  track,
} from '../layout/layoutTestFixtures';
import { computeSlotGrid, noteWidthInSlots } from '../layout/grid';
import type { NoteEffect } from '../model/duration';
import type { Note, TabDocument } from '../model/types';

const TRACK_ID = 'track-1';

function seededDocument(): TabDocument {
  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    tracks: [
      track([
        measure([note(5, 0), note(4, 0), note(3, 0), note(2, 0)]),
        measure([note(5, 2), note(4, 2)]),
        measure([note(0, 0, WHOLE)]),
      ]),
    ],
  };
}

/** Mutable target bound to a local document — the store's role, headless. */
function makeTarget(initial: TabDocument): DocumentEditTarget & {
  current(): TabDocument;
} {
  let doc = initial;
  return {
    getDocument: () => doc,
    setDocument: (next: TabDocument) => {
      doc = next;
    },
    current: () => doc,
  };
}

describe('createInsertMeasureCommand', () => {
  it('inserts an empty measure at the given index and undoes cleanly', () => {
    const target = makeTarget(seededDocument());
    const command = createInsertMeasureCommand(target, 1);

    command.do();

    expect(target.current().tracks[0].measures).toHaveLength(4);
    expect(target.current().tracks[0].measures[1]).toEqual(emptyMeasure());
    // Neighbours untouched.
    expect(
      firstVoiceNotes(target.current().tracks[0].measures[0]),
    ).toHaveLength(4);
    expect(
      firstVoiceNotes(target.current().tracks[0].measures[2]),
    ).toHaveLength(2);

    command.undo();
    expect(target.current().tracks[0].measures).toHaveLength(3);
  });

  it('supports appending at the end (index === measureCount)', () => {
    const target = makeTarget(seededDocument());

    createInsertMeasureCommand(target, 3).do();

    const measures = findTrackById(target.current(), TRACK_ID).measures;
    expect(measures).toHaveLength(4);
    expect(measures[3]).toEqual(emptyMeasure());
  });

  it('round-trips through undo/redo via UndoHistory', () => {
    const target = makeTarget(seededDocument());
    const history = new UndoHistory();
    const before = target.current();

    history.execute(createInsertMeasureCommand(target, 2));
    expect(history.canUndo).toBe(true);

    history.undo();
    expect(target.current()).toEqual(before);
    expect(history.canUndo).toBe(false);

    history.redo();
    expect(findTrackById(target.current(), TRACK_ID).measures).toHaveLength(4);
  });

  it.each([-1, 4, 1.5])('rejects out-of-range index %s', (index) => {
    const target = makeTarget(seededDocument());
    expect(() => createInsertMeasureCommand(target, index)).toThrow(RangeError);
  });
});

describe('createDeleteMeasureCommand', () => {
  it('deletes the measure and undo restores it verbatim', () => {
    const target = makeTarget(seededDocument());
    const deleted = findTrackById(target.current(), TRACK_ID).measures[1];
    const command = createDeleteMeasureCommand(target, 1);

    command.do();

    const measures = findTrackById(target.current(), TRACK_ID).measures;
    expect(measures).toHaveLength(2);
    expect(firstVoiceNotes(measures[1])).toHaveLength(1); // the whole note

    command.undo();
    const restored = findTrackById(target.current(), TRACK_ID).measures;
    expect(restored).toHaveLength(3);
    expect(restored[1]).toEqual(deleted);
  });

  it("refuses to delete the track's only measure", () => {
    const target = makeTarget({
      ...seededDocument(),
      tracks: [track([measure([note(0, 0)])])],
    });
    expect(() => createDeleteMeasureCommand(target, 0)).toThrow(RangeError);
  });

  it.each([-1, 3, 0.5])('rejects out-of-range index %s', (index) => {
    const target = makeTarget(seededDocument());
    expect(() => createDeleteMeasureCommand(target, index)).toThrow(RangeError);
  });
});

describe('createSetMeasureNotesCommand', () => {
  it('replaces the measure note sequence and undoes to the previous one', () => {
    const target = makeTarget(seededDocument());
    const previous = [
      ...firstVoiceNotes(target.current().tracks[0].measures[1]),
    ];
    const replacement: Note[] = [
      note(0, 1),
      note(1, 1),
      note(2, 1),
      note(3, 1),
    ];
    const command = createSetMeasureNotesCommand(
      target,
      TRACK_ID,
      1,
      replacement,
    );

    command.do();

    expect(firstVoiceNotes(target.current().tracks[0].measures[1])).toEqual(
      replacement,
    );

    command.undo();
    expect(firstVoiceNotes(target.current().tracks[0].measures[1])).toEqual(
      previous,
    );
  });

  it('rejects a sequence that overflows the 4/4 grid', () => {
    const target = makeTarget(seededDocument());
    // Whole (16 slots) + quarter (4) = 20 > 16.
    const overflow: Note[] = [note(0, 0, WHOLE), note(1, 0)];
    expect(() =>
      createSetMeasureNotesCommand(target, TRACK_ID, 0, overflow),
    ).toThrow(RangeError);
  });

  it('accepts an empty sequence (clearing a measure is legal)', () => {
    const target = makeTarget(seededDocument());
    createSetMeasureNotesCommand(target, TRACK_ID, 0, []).do();
    expect(firstVoiceNotes(target.current().tracks[0].measures[0])).toEqual([]);
  });
});

describe('createSetTempoCommand', () => {
  it('sets the initial BPM and undoes to the previous one', () => {
    const target = makeTarget(seededDocument());
    const command = createSetTempoCommand(target, 140);

    command.do();
    expect(target.current().tempo[0].bpm).toBe(140);

    command.undo();
    expect(target.current().tempo[0].bpm).toBe(120);
  });

  it.each([0, -10, Number.NaN, Infinity])(
    'rejects non-positive bpm %s',
    (bpm) => {
      const target = makeTarget(seededDocument());
      expect(() => createSetTempoCommand(target, bpm)).toThrow(RangeError);
    },
  );

  it('coalesces rapid stepper clicks into ONE undo entry (UR-2)', () => {
    let clock = 0;
    const target = makeTarget(seededDocument());
    const history = new UndoHistory({ now: () => clock });

    // Three clicks, 100ms apart — inside the 500ms window.
    for (const bpm of [130, 140, 150]) {
      clock += 100;
      history.execute(createSetTempoCommand(target, bpm, 'tempo'));
    }
    expect(history.entryCount).toBe(1);
    expect(target.current().tempo[0].bpm).toBe(150);

    history.undo();
    expect(target.current().tempo[0].bpm).toBe(120);
    expect(history.canUndo).toBe(false);
  });

  it('does NOT coalesce clicks beyond the window', () => {
    let clock = 0;
    const target = makeTarget(seededDocument());
    const history = new UndoHistory({ now: () => clock });

    clock += 100;
    history.execute(createSetTempoCommand(target, 130, 'tempo'));
    clock += 600; // beyond the 500ms window
    history.execute(createSetTempoCommand(target, 140, 'tempo'));

    expect(history.entryCount).toBe(2);
  });
});

describe('createSetNoteFretCommand', () => {
  it('changes the fret of one note and undoes', () => {
    const target = makeTarget(seededDocument());
    const command = createSetNoteFretCommand(target, TRACK_ID, 0, 1, 7);

    command.do();
    expect(
      firstVoiceNotes(target.current().tracks[0].measures[0])[1].fret,
    ).toBe(7);

    command.undo();
    expect(
      firstVoiceNotes(target.current().tracks[0].measures[0])[1].fret,
    ).toBe(0);
  });

  it('carries the UR-2 note-fret coalesce key', () => {
    const target = makeTarget(seededDocument());
    const command = createSetNoteFretCommand(target, TRACK_ID, 0, 1, 7);
    expect(command.coalesceKey).toBe(
      `note-fret:${TRACK_ID}:0:0:${firstVoiceNotes(target.current().tracks[0].measures[0])[1].string}`,
    );
  });

  it.each([
    [-2, 'fret below -1'],
    [1.5, 'non-integer fret'],
  ])('rejects invalid fret (%s)', (fret) => {
    const target = makeTarget(seededDocument());
    expect(() =>
      createSetNoteFretCommand(target, TRACK_ID, 0, 0, fret),
    ).toThrow(RangeError);
  });

  it('rejects an out-of-range note index', () => {
    const target = makeTarget(seededDocument());
    expect(() => createSetNoteFretCommand(target, TRACK_ID, 0, 99, 3)).toThrow(
      RangeError,
    );
  });
});

describe('createSetNoteEffectCommand (P3.2 techniques)', () => {
  function noteEffectAt(
    target: DocumentEditTarget & { current(): TabDocument },
  ): Note['effect'] {
    return firstVoiceNotes(target.current().tracks[0].measures[0])[1].effect;
  }

  it('applies an effect and undoes back to no-effect', () => {
    const target = makeTarget(seededDocument());
    const command = createSetNoteEffectCommand(target, TRACK_ID, 0, 1, {
      type: 'bend',
      value: 0.5,
    });

    command.do();
    expect(noteEffectAt(target)).toEqual({ type: 'bend', value: 0.5 });

    command.undo();
    // Clearing/undo REMOVES the key — the note is deep-equal to one
    // that never carried a technique.
    expect(
      'effect' in
        (firstVoiceNotes(target.current().tracks[0].measures[0])[1] as object),
    ).toBe(false);
    expect(noteEffectAt(target)).toBeUndefined();
  });

  it('clears an existing effect (undefined removes the key)', () => {
    const target = makeTarget(seededDocument());
    createSetNoteEffectCommand(target, TRACK_ID, 0, 1, { type: 'slide' }).do();
    createSetNoteEffectCommand(target, TRACK_ID, 0, 1, undefined).do();
    expect(
      'effect' in
        (firstVoiceNotes(target.current().tracks[0].measures[0])[1] as object),
    ).toBe(false);
  });

  it('replaces one effect with another (menu switch)', () => {
    const target = makeTarget(seededDocument());
    createSetNoteEffectCommand(target, TRACK_ID, 0, 1, {
      type: 'vibrato',
    }).do();
    createSetNoteEffectCommand(target, TRACK_ID, 0, 1, {
      type: 'palm-mute',
    }).do();
    expect(noteEffectAt(target)).toEqual({ type: 'palm-mute' });
  });

  it('carries the UR-2 note-effect coalesce key', () => {
    const target = makeTarget(seededDocument());
    const command = createSetNoteEffectCommand(target, TRACK_ID, 0, 1, {
      type: 'slide',
    });
    expect(command.coalesceKey).toBe(
      `note-effect:${TRACK_ID}:0:0:${firstVoiceNotes(target.current().tracks[0].measures[0])[1].string}`,
    );
  });

  const illegalEffects: readonly { effect: NoteEffect; why: string }[] = [
    { effect: { type: 'wobble' as never }, why: 'unknown effect type' },
    { effect: { type: 'bend', value: 0 }, why: 'zero magnitude' },
    { effect: { type: 'bend', value: -0.5 }, why: 'negative magnitude' },
    { effect: { type: 'bend', value: Number.NaN }, why: 'NaN magnitude' },
  ];
  it.each(illegalEffects)('rejects an illegal effect: $why', ({ effect }) => {
    const target = makeTarget(seededDocument());
    expect(() =>
      createSetNoteEffectCommand(target, TRACK_ID, 0, 0, effect),
    ).toThrow(RangeError);
  });

  it('rejects an out-of-range note index', () => {
    const target = makeTarget(seededDocument());
    expect(() =>
      createSetNoteEffectCommand(target, TRACK_ID, 0, 99, { type: 'slide' }),
    ).toThrow(RangeError);
  });

  it('rejects a rest target — rests cannot carry techniques (P3.2 review)', () => {
    // GIVEN a document whose measure starts with a rest:
    const restTarget = makeTarget({
      ...seededDocument(),
      tracks: [track([measure([rest(), note(4, 0), note(3, 0), note(2, 0)])])],
    });

    // WHEN a technique is applied to the rest,
    // THEN the command refuses at construction (RangeError) — a rest
    // technique renders nothing (the glyph planner skips rests) and
    // the serializer's rest record would drop it silently:
    expect(() =>
      createSetNoteEffectCommand(restTarget, TRACK_ID, 0, 0, {
        type: 'slide',
      }),
    ).toThrow(RangeError);

    // AND the clear direction is refused too — the command never
    // touches rests (the menu condition-disables on them as well):
    expect(() =>
      createSetNoteEffectCommand(restTarget, TRACK_ID, 0, 0, undefined),
    ).toThrow(RangeError);

    // AND the document is untouched — the throw happens at
    // construction, before any do()/undo() touches the stack:
    expect(
      firstVoiceNotes(restTarget.current().tracks[0].measures[0])[0],
    ).toEqual(rest());
  });
});

describe('P5.9 tie commands (06 §P5.9)', () => {
  // A measure of same-string same-pitch pairs the tie commands can act
  // on: notes 0/1 tie forward (string 2, fret 3), notes 2/3 are a
  // second pair (string 4, fret 0), note 4 is a plain tail.
  function tieTarget(): DocumentEditTarget & { current(): TabDocument } {
    const doc: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      tracks: [
        track([
          measure([note(2, 3), note(2, 3), note(4, 0), note(4, 0), note(0, 1)]),
        ]),
      ],
    };
    return makeTarget(doc);
  }

  function tieAt(
    target: DocumentEditTarget & { current(): TabDocument },
    index: number,
  ): Note['tie'] {
    return firstVoiceNotes(target.current().tracks[0].measures[0])[index].tie;
  }

  it('isTieForwardEligible accepts same-pitch same-string successors', () => {
    const notes = firstVoiceNotes(tieTarget().current().tracks[0].measures[0]);
    expect(isTieForwardEligible(notes, 0)).toBe(true);
    expect(isTieForwardEligible(notes, 2)).toBe(true);
  });

  it('isTieForwardEligible refuses a different-pitch successor', () => {
    const notes = firstVoiceNotes(tieTarget().current().tracks[0].measures[0]);
    // Note 1 (string 2 fret 3) is followed by note 2 (string 4 fret 0).
    expect(isTieForwardEligible(notes, 1)).toBe(false);
    // The tail note has no successor.
    expect(isTieForwardEligible(notes, 4)).toBe(false);
  });

  it('createTieForwardCommand marks both notes and undoes cleanly', () => {
    const target = tieTarget();
    const command = createTieForwardCommand(target, TRACK_ID, 0, 0);

    command.do();
    expect(tieAt(target, 0)).toEqual({ starts: true, stops: false });
    expect(tieAt(target, 1)).toEqual({ starts: false, stops: true });

    command.undo();
    expect(tieAt(target, 0)).toBeUndefined();
    expect(tieAt(target, 1)).toBeUndefined();
  });

  it('createTieForwardCommand carries the UR-2 note-tie coalesce key', () => {
    const target = tieTarget();
    const command = createTieForwardCommand(target, TRACK_ID, 0, 2);
    expect(command.coalesceKey).toBe(`note-tie:${TRACK_ID}:0:0:4`);
  });

  it('createTieForwardCommand refuses an ineligible pair (RangeError)', () => {
    const target = tieTarget();
    // Note 1's successor is a different pitch — construction must
    // throw before any do()/undo() touches the stack.
    expect(() => createTieForwardCommand(target, TRACK_ID, 0, 1)).toThrow(
      RangeError,
    );
    // The document is untouched.
    expect(tieAt(target, 1)).toBeUndefined();
  });

  it('createRemoveTieCommand clears the pair and undoes cleanly', () => {
    const target = tieTarget();
    createTieForwardCommand(target, TRACK_ID, 0, 0).do();

    const remove = createRemoveTieCommand(target, TRACK_ID, 0, 0);
    remove.do();
    expect(tieAt(target, 0)).toBeUndefined();
    expect(tieAt(target, 1)).toBeUndefined();

    remove.undo();
    expect(tieAt(target, 0)).toEqual({ starts: true, stops: false });
    expect(tieAt(target, 1)).toEqual({ starts: false, stops: true });
  });

  it('createRemoveTieCommand refuses a note with no tie (RangeError)', () => {
    const target = tieTarget();
    expect(() => createRemoveTieCommand(target, TRACK_ID, 0, 0)).toThrow(
      RangeError,
    );
  });

  it('createRemoveTieCommand from the STOPPING note clears the pair too', () => {
    const target = tieTarget();
    createTieForwardCommand(target, TRACK_ID, 0, 0).do();

    // Select the SECOND note of the pair (the stops note) and remove.
    const remove = createRemoveTieCommand(target, TRACK_ID, 0, 1);
    remove.do();
    expect(tieAt(target, 0)).toBeUndefined();
    expect(tieAt(target, 1)).toBeUndefined();
  });
});

describe('fit helpers', () => {
  it('measureUsedSlots sums the voice on the 4/4 grid', () => {
    const target = makeTarget(seededDocument());
    const doc = target.current();
    const trackRef = findTrackById(doc, TRACK_ID);
    expect(measureUsedSlots(doc, trackRef, 0)).toBe(16); // 4 quarters
    expect(measureUsedSlots(doc, trackRef, 1)).toBe(8); // 2 quarters
    expect(measureUsedSlots(doc, trackRef, 2)).toBe(16); // whole
  });

  it('notesSequenceFits respects dotted/triplet widths', () => {
    const target = makeTarget(seededDocument());
    const doc = target.current();
    const trackRef = findTrackById(doc, TRACK_ID);
    // Dotted quarter (6) + quarter (4) + eighth (2) = 12 ≤ 16.
    expect(
      notesSequenceFits(doc, trackRef, 0, [
        note(0, 0, { base: 'quarter', dots: 1, triplet: false }),
        note(1, 0),
        note(2, 0, EIGHTH),
      ]),
    ).toBe(true);
    // Half (8) + half (8) + eighth (2) = 18 > 16.
    expect(
      notesSequenceFits(doc, trackRef, 0, [
        note(0, 0, HALF),
        note(1, 0, HALF),
        note(2, 0, EIGHTH),
      ]),
    ).toBe(false);
  });

  it('measureCanAppendNote checks the remaining capacity', () => {
    const target = makeTarget(seededDocument());
    const doc = target.current();
    const trackRef = findTrackById(doc, TRACK_ID);
    // Measure 1 holds 2 quarters (8 slots used, 8 free).
    expect(measureCanAppendNote(doc, trackRef, 1, note(0, 0))).toBe(true);
    expect(measureCanAppendNote(doc, trackRef, 1, note(0, 0, HALF))).toBe(true); // 8 + 8 = 16 fits exactly
    expect(measureCanAppendNote(doc, trackRef, 1, note(0, 0, WHOLE))).toBe(
      false,
    ); // 8 + 16 > 16
    // Measure 0 is full.
    expect(measureCanAppendNote(doc, trackRef, 0, note(0, 0, EIGHTH))).toBe(
      false,
    );
  });

  // --- FR-3.2.3 (P3 completion): measure auto-fill ----------------

  it('fillMeasureRemainder decomposes greedily: a quarter into an EMPTY 4/4 measure yields Q + half rest + quarter rest', () => {
    const doc = seededDocument();
    const trackRef = findTrackById(doc, TRACK_ID);
    // 12 slots remain: whole(16) doesn't fit, half(8) does, quarter(4)
    // completes — the binary decomposition of 12.
    const filled = fillMeasureRemainder(doc, trackRef, 1, [note(5, 0)]);
    expect(
      filled.map((n) => (n.fret === -1 ? n.duration.base : 'note')),
    ).toEqual(['note', 'half', 'quarter']);
    // Rests carry the model's rest fret (notes.ts) and ignore string.
    expect(filled[1].fret).toBe(-1);
    expect(filled[2].fret).toBe(-1);
  });

  it('fillMeasureRemainder fills the small remainder after a placement', () => {
    const doc = seededDocument();
    const trackRef = findTrackById(doc, TRACK_ID);
    // m1 = [Q, Q] (8 used); append a dotted quarter (6) → 14 used,
    // 2 remain → one eighth rest.
    const filled = fillMeasureRemainder(doc, trackRef, 1, [
      note(5, 0),
      note(4, 0),
      note(3, 0, DOTTED_QUARTER),
    ]);
    expect(filled).toHaveLength(4);
    expect(filled[3]).toMatchObject({ fret: -1, duration: EIGHTH });
  });

  it('fillMeasureRemainder leaves an exactly-full measure untouched (identity)', () => {
    const doc = seededDocument();
    const trackRef = findTrackById(doc, TRACK_ID);
    const notes = [
      note(0, 0),
      note(1, 0),
      note(2, 0, EIGHTH),
      note(2, 1, EIGHTH),
      note(3, 0),
    ];
    // m0 is already 16/16 — the input sequence comes back unchanged.
    expect(fillMeasureRemainder(doc, trackRef, 0, notes)).toEqual(notes);
  });

  it('fillMeasureRemainder works on compound meters (6/8: slot = eighth, 6-slot measure)', () => {
    // GIVEN a 6/8 document with one track and two quarter notes
    // (4 slots used of 6 — the compound-meter grid pins the slot to
    // the beat, grid.ts's documented resolution):
    const doc: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 6, denominator: 8 }],
      tracks: [track([measure([note(5, 0), note(4, 0)])])],
    };
    const trackRef = findTrackById(doc, doc.tracks[0].id);

    // WHEN the remainder (2 slots) is filled:
    const filled = fillMeasureRemainder(doc, trackRef, 0, [
      note(5, 0),
      note(4, 0),
    ]);

    // THEN the measure sums to capacity (the decomposition picks the
    // largest fit — documented approximation, not beat-aware engraving).
    const grid = computeSlotGrid(doc.timeSignatures[0]);
    expect(grid.slotsPerMeasure).toBe(6);
    const used = filled.reduce(
      (total, n) => total + noteWidthInSlots(n.duration, grid),
      0,
    );
    expect(used).toBeCloseTo(6, 6);
  });

  it('fillMeasureRemainder leaves a sub-sixteenth residual as-is (imported 32nd edge — the residual is NOT epsilon-bounded, P3.6 review)', () => {
    // GIVEN a 4/4 measure whose imported 32nds leave a half-slot
    // residual (31 × 0.5 = 15.5 used; the smallest entry duration —
    // a sixteenth — needs 1 slot, so nothing fits the 0.5 residual):
    const notes: Note[] = Array.from({ length: 31 }, () =>
      note(0, 0, THIRTY_SECOND),
    );
    const doc = seededDocument();
    const trackRef = findTrackById(doc, TRACK_ID);

    // WHEN the remainder is filled:
    const filled = fillMeasureRemainder(doc, trackRef, 0, notes);

    // THEN no rest is appended (the residual is below the smallest
    // entry duration) and the input comes back untouched. The 0.5-slot
    // residual is left standing — the measure stays underfull. (The
    // test name used to say "epsilon-bounded": false — 0.5 slots is
    // seven orders of magnitude past SLOT_EPSILON. P3.6 review
    // correction, pinned here so the record stays honest.)
    expect(filled).toHaveLength(31);
  });

  it('fillMeasureRemainder bounds the rest count at four only up to 7/4 (8/4 + a sixteenth leaves FIVE rests, P3.6 review)', () => {
    // GIVEN an 8/4 measure (32 sixteenth-note slots — simple meter,
    // slot = 16th) and a sixteenth placed into the EMPTY measure
    // (remainder 31):
    const doc: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 8, denominator: 4 }],
      tracks: [track([measure([])])],
    };
    const trackRef = findTrackById(doc, doc.tracks[0].id);

    // WHEN the remainder is filled:
    const filled = fillMeasureRemainder(doc, trackRef, 0, [
      note(0, 0, SIXTEENTH),
    ]);

    // THEN the greedy decomposition is 16+8+4+2+1 — FIVE rests (each
    // vocabulary duration exactly once): the old "≤ four rests per
    // fill" bound holds only to 7/4 (P3.6 review correction — the
    // fillMeasureRemainder doc comment carries the meter-scoped
    // popcount bound).
    const rests = filled.filter((n) => n.fret === -1);
    expect(rests).toHaveLength(5);
    expect(rests.map((r) => r.duration.base)).toEqual([
      'whole',
      'half',
      'quarter',
      'eighth',
      'sixteenth',
    ]);
  });

  it('fillMeasureRemainder on 16/4 repeats the whole rest (remainder 63 → SEVEN rests — the bound is meter-scoped, P3.6 review)', () => {
    // GIVEN a 16/4 measure (64 slots) and a sixteenth placed into the
    // empty measure (remainder 63 = 16+16+8+4+2+1 — the whole rest
    // fits TWICE, past the one-each binary representation):
    const doc: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 16, denominator: 4 }],
      tracks: [track([measure([])])],
    };
    const trackRef = findTrackById(doc, doc.tracks[0].id);

    // WHEN the remainder is filled:
    const filled = fillMeasureRemainder(doc, trackRef, 0, [
      note(0, 0, SIXTEENTH),
    ]);

    // THEN seven rests complete the measure:
    const rests = filled.filter((n) => n.fret === -1);
    expect(rests).toHaveLength(7);
    expect(rests.map((r) => r.duration.base)).toEqual([
      'whole',
      'whole',
      'whole',
      'half',
      'quarter',
      'eighth',
      'sixteenth',
    ]);
  });

  it('fillMeasureRemainder leaves the triplet entry residual as-is (toolbar triplet toggle — sub-16th residuals are NOT import-only reachable, P3.6 review)', () => {
    // GIVEN a 4/4 measure and a TRIPLET QUARTER (16/6 slots — the
    // toolbar's triplet toggle is a real entry path, so the old
    // "only reachable when imported sub-16th durations precede the
    // placement" claim was false):
    const doc = seededDocument();
    const trackRef = findTrackById(doc, TRACK_ID);

    // WHEN the remainder (40/3 slots) is filled: the fill consumes
    // 8 + 4 + 1 of it (half + quarter + sixteenth rests):
    const filled = fillMeasureRemainder(doc, trackRef, 0, [
      note(0, 0, TRIPLET_QUARTER),
    ]);

    // THEN a 1/3-slot residual stands (the measure stays slightly
    // underfull — NOT epsilon-scale; the old claim said otherwise):
    const grid = computeSlotGrid(doc.timeSignatures[0]);
    const used = filled.reduce(
      (total, n) => total + noteWidthInSlots(n.duration, grid),
      0,
    );
    expect(used).toBeCloseTo(16 - 1 / 3, 6);
    expect(filled).toHaveLength(4); // the triplet note + three rests
  });
});

describe('command contract', () => {
  it('every factory returns a Command with do/undo', () => {
    const target = makeTarget(seededDocument());
    const commands: Command[] = [
      createInsertMeasureCommand(target, 0),
      createDeleteMeasureCommand(target, 1),
      createSetMeasureNotesCommand(target, TRACK_ID, 0, []),
      createSetTempoCommand(target, 100),
      createSetNoteFretCommand(target, TRACK_ID, 0, 0, 1),
    ];
    for (const command of commands) {
      expect(typeof command.do).toBe('function');
      expect(typeof command.undo).toBe('function');
    }
  });
});

// ---------------------------------------------------------------------------
// createSetChordsCommand (P3.3; FR-11.1 chord entry primitive)
// ---------------------------------------------------------------------------

describe('createSetChordsCommand (P3.3)', () => {
  it('replaces the chord list and undoes back to the previous list', () => {
    const target = makeTarget(seededDocument());
    const command = createSetChordsCommand(target, [
      { measureIndex: 0, position: 0, symbol: 'G', trackId: TRACK_ID },
      { measureIndex: 1, position: 4, symbol: 'Am' },
    ]);
    command.do();
    expect(target.current().chords).toHaveLength(2);
    command.undo();
    expect(target.current().chords ?? []).toHaveLength(0);
    command.do();
    expect(target.current().chords).toHaveLength(2);
  });

  it('an empty list REMOVES the field (03 optional shape, both directions)', () => {
    const target = makeTarget(seededDocument());
    createSetChordsCommand(target, [
      { measureIndex: 0, position: 0, symbol: 'G' },
    ]).do();
    expect(target.current().chords).toHaveLength(1);
    // The empty-list command was created against the [G] document:
    // do() removes the field, undo() restores the chord.
    const emptyCommand = createSetChordsCommand(target, []);
    emptyCommand.do();
    expect(target.current().chords).toBeUndefined();
    emptyCommand.undo();
    expect(target.current().chords).toHaveLength(1);
  });

  it.each([
    ['measure past the end', { measureIndex: 3, position: 0, symbol: 'G' }],
    ['negative measure', { measureIndex: -1, position: 0, symbol: 'G' }],
    ['position past the grid', { measureIndex: 0, position: 16, symbol: 'G' }],
    ['negative position', { measureIndex: 0, position: -1, symbol: 'G' }],
    ['invalid symbol', { measureIndex: 0, position: 0, symbol: 'xyz' }],
    ['empty symbol', { measureIndex: 0, position: 0, symbol: '' }],
    [
      'dangling trackId',
      { measureIndex: 0, position: 0, symbol: 'G', trackId: 'ghost' },
    ],
  ])('throws RangeError on %s', (_label, chord) => {
    const target = makeTarget(seededDocument());
    expect(() => createSetChordsCommand(target, [chord])).toThrow(RangeError);
  });

  it('validates against the measure time signature (3/4 holds 12)', () => {
    const doc = seededDocument();
    const target = makeTarget({
      ...doc,
      timeSignatures: [
        { measureIndex: 0, numerator: 4, denominator: 4 },
        { measureIndex: 1, numerator: 3, denominator: 4 },
      ],
    });
    // Position 12 is legal in 4/4 (measure 0) but not in 3/4 (measure 1):
    expect(() =>
      createSetChordsCommand(target, [
        { measureIndex: 0, position: 12, symbol: 'G' },
      ]),
    ).not.toThrow();
    expect(() =>
      createSetChordsCommand(target, [
        { measureIndex: 1, position: 12, symbol: 'G' },
      ]),
    ).toThrow(RangeError);
  });

  it('accepts duplicate symbols on one beat (layout offsets them)', () => {
    const target = makeTarget(seededDocument());
    expect(() =>
      createSetChordsCommand(target, [
        { measureIndex: 0, position: 0, symbol: 'C' },
        { measureIndex: 0, position: 0, symbol: 'C#dim' },
      ]),
    ).not.toThrow();
  });
});

describe('createSetTrackCapoCommand (P3.6, FR-8.1.4)', () => {
  it('sets the capo on the track and undoes back to the absent key', () => {
    // GIVEN the seeded document (the track carries NO capo key):
    const target = makeTarget(seededDocument());
    expect('capo' in findTrackById(target.current(), TRACK_ID).instrument).toBe(
      false,
    );

    // WHEN the capo is set and then undone:
    const command = createSetTrackCapoCommand(target, TRACK_ID, 2);
    command.do();
    expect(findTrackById(target.current(), TRACK_ID).instrument.capo).toBe(2);
    command.undo();

    // THEN the undo restores the OPTIONAL shape — the key is absent,
    // not capo: undefined (the 03 optional-shape precedent).
    expect('capo' in findTrackById(target.current(), TRACK_ID).instrument).toBe(
      false,
    );
  });

  it('clearing removes the key; undo restores the previous capo', () => {
    const target = makeTarget(seededDocument());
    createSetTrackCapoCommand(target, TRACK_ID, 5).do();

    const clear = createSetTrackCapoCommand(target, TRACK_ID, null);
    clear.do();
    expect('capo' in findTrackById(target.current(), TRACK_ID).instrument).toBe(
      false,
    );

    clear.undo();
    expect(findTrackById(target.current(), TRACK_ID).instrument.capo).toBe(5);
  });

  it('keeps the rest of the instrument ref intact (capo is an annotation field)', () => {
    const target = makeTarget(seededDocument());
    const before = findTrackById(target.current(), TRACK_ID).instrument;
    createSetTrackCapoCommand(target, TRACK_ID, 3).do();
    const after = findTrackById(target.current(), TRACK_ID).instrument;
    expect(after.instrumentId).toBe(before.instrumentId);
    expect(after.tuning).toBe(before.tuning);
  });

  it.each([
    ['a negative capo', -1],
    ['a fractional capo', 1.5],
    ['NaN', Number.NaN],
  ])(
    'refuses %s with a named RangeError (the validate.ts family)',
    (_label, capo) => {
      const target = makeTarget(seededDocument());
      expect(() =>
        createSetTrackCapoCommand(target, TRACK_ID, capo as number | null),
      ).toThrow(RangeError);
    },
  );

  it('throws on a dangling trackId (findTrackById family)', () => {
    const target = makeTarget(seededDocument());
    expect(() => createSetTrackCapoCommand(target, 'no-such-track', 2)).toThrow(
      RangeError,
    );
  });
});

describe('restsForWidth / fitDurationToWidth (placement split math)', () => {
  const GRID_44 = computeSlotGrid({
    measureIndex: 0,
    numerator: 4,
    denominator: 4,
  });

  it('restsForWidth decomposes greedily (12 slots = half + quarter)', () => {
    expect(restsForWidth(12, GRID_44).map((r) => r.duration.base)).toEqual([
      'half',
      'quarter',
    ]);
  });

  it('restsForWidth returns nothing for zero or negative width', () => {
    expect(restsForWidth(0, GRID_44)).toEqual([]);
    expect(restsForWidth(-2, GRID_44)).toEqual([]);
  });

  it('fitDurationToWidth keeps a duration that fits', () => {
    expect(fitDurationToWidth(HALF, 8, GRID_44)).toEqual(HALF);
    expect(
      fitDurationToWidth(
        { base: 'quarter', dots: 1, triplet: false },
        6,
        GRID_44,
      ),
    ).toEqual({ base: 'quarter', dots: 1, triplet: false });
  });

  it('fitDurationToWidth clamps down to the largest base that fits', () => {
    expect(fitDurationToWidth(HALF, 4, GRID_44).base).toBe('quarter');
    expect(
      fitDurationToWidth(
        { base: 'quarter', dots: 1, triplet: false },
        5,
        GRID_44,
      ).base,
    ).toBe('quarter');
  });
});

describe('chord members and measure width (owner directive)', () => {
  it('measureUsedSlots and notesSequenceFits ignore chord members', () => {
    // GIVEN a 4/4 measure holding a quarter chord run (onset + member)
    // plus two quarters: 8 slots of rhythm, four notes.
    const doc: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      tracks: [
        track([
          measure([
            note(5, 0),
            { ...note(4, 2), chordMember: true },
            note(0, 0),
            note(0, 2),
          ]),
        ]),
      ],
    };
    const trackRef = findTrackById(doc, doc.tracks[0].id);
    // 4 (run) + 4 + 4 = 12: the member adds no rhythm.
    expect(measureUsedSlots(doc, trackRef, 0)).toBeCloseTo(12, 6);
    expect(
      notesSequenceFits(doc, trackRef, 0, [
        note(5, 0),
        { ...note(4, 2), chordMember: true },
      ]),
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// createSetRepeatsCommand (P5.11; the forged-command boundary)
// ---------------------------------------------------------------------------

describe('createSetRepeatsCommand (P5.11)', () => {
  it('replaces the repeat list and undoes back to the previous list', () => {
    const target = makeTarget(seededDocument());
    const command = createSetRepeatsCommand(target, [
      { measureIndex: 0, kind: 'start' },
      { measureIndex: 2, kind: 'end', count: 2 },
    ]);

    command.do();
    expect(target.current().repeats).toHaveLength(2);

    command.undo();
    expect(target.current().repeats ?? []).toHaveLength(0);

    command.do();
    expect(target.current().repeats).toHaveLength(2);
  });

  it.each([
    ['count over the carry encoding', 256],
    ['zero count', 0],
    ['negative count', -1],
    ['fractional count', 2.5],
  ])(
    'throws RangeError on %s (the carry count byte is LE8 — MAX_REPEAT_COUNT is the ceiling; a forged 300 would export a truncated 44)',
    (_label, count) => {
      const target = makeTarget(seededDocument());
      expect(() =>
        createSetRepeatsCommand(target, [
          { measureIndex: 0, kind: 'end', count },
        ]),
      ).toThrow(RangeError);
    },
  );

  it('accepts the ceiling count (255 — the encoder writes it hex-exact)', () => {
    const target = makeTarget(seededDocument());
    expect(() =>
      createSetRepeatsCommand(target, [
        { measureIndex: 0, kind: 'start' },
        { measureIndex: 2, kind: 'end', count: 255 },
      ]),
    ).not.toThrow();
  });

  it('throws RangeError on a forged measure index and a duplicate slot (the boundary mirrors validate.ts)', () => {
    const target = makeTarget(seededDocument());
    // The seeded document holds 3 measures — index 3 is past it:
    expect(() =>
      createSetRepeatsCommand(target, [{ measureIndex: 3, kind: 'start' }]),
    ).toThrow(RangeError);
    // Two ends on one measure (the model allows start AND end on a
    // measure, never two of a kind):
    expect(() =>
      createSetRepeatsCommand(target, [
        { measureIndex: 1, kind: 'end', count: 2 },
        { measureIndex: 1, kind: 'end', count: 3 },
      ]),
    ).toThrow(RangeError);
  });
});

// ---------------------------------------------------------------------------
// createSetTextsCommand (P5.12; the forged-command boundary + the
// measure-remap ride)
// ---------------------------------------------------------------------------

describe('createSetTextsCommand (P5.12)', () => {
  it('replaces the text list and undoes back to the previous value', () => {
    const target = makeTarget(seededDocument());
    const command = createSetTextsCommand(target, [
      { text: 'Intro' },
      { text: 'Verse 1\nChorus' },
      { text: 'Solo', measureIndex: 2 },
    ]);

    command.do();
    expect(target.current().texts).toHaveLength(3);

    command.undo();
    // The seeded document carries NO texts — undo restores the ABSENT
    // field (not an empty list: the legacy-fallback distinction).
    expect(target.current().texts).toBeUndefined();

    command.do();
    expect(target.current().texts).toHaveLength(3);
  });

  it('KEEPS an explicit empty list (the legacy-fallback resurrection guard)', () => {
    const target = makeTarget({
      ...seededDocument(),
      texts: [{ text: 'gone soon' }],
    });
    const command = createSetTextsCommand(target, []);

    command.do();
    // THE DELTA TO THE REPEATS PRECEDENT: an emptied list stays an
    // explicit [] — the serializer's legacy fallback reads absent as
    // "pre-P5.12 document — migrate the carry spans", and collapsing
    // would resurrect the carry the user deleted (§21).
    expect(target.current().texts).toEqual([]);

    command.undo();
    expect(target.current().texts).toEqual([{ text: 'gone soon' }]);
  });

  it('accepts empty text (legal corpus data) and multi-line text', () => {
    const target = makeTarget(seededDocument());
    expect(() =>
      createSetTextsCommand(target, [{ text: '' }, { text: 'a\nb' }]),
    ).not.toThrow();
  });

  it('throws RangeError on a NUL byte (the v3 short string would truncate)', () => {
    const target = makeTarget(seededDocument());
    expect(() => createSetTextsCommand(target, [{ text: 'a\u0000b' }])).toThrow(
      RangeError,
    );
  });

  it('throws RangeError on a forged measure index (the boundary mirrors validate.ts)', () => {
    const target = makeTarget(seededDocument());
    // The seeded document holds 3 measures — index 3 is past it:
    expect(() =>
      createSetTextsCommand(target, [{ text: 'far', measureIndex: 3 }]),
    ).toThrow(RangeError);
  });
});

describe('P5.12 text sections ride the measure remap', () => {
  it('insert shifts anchored sections; unpositioned sections keep their absent anchor', () => {
    const target = makeTarget({
      ...seededDocument(),
      texts: [
        { text: 'unpositioned' },
        { text: 'early', measureIndex: 1 },
        { text: 'late', measureIndex: 2 },
      ],
    });
    const command = createInsertMeasureCommand(target, 1);

    command.do();
    expect(target.current().texts).toEqual([
      { text: 'unpositioned' },
      { text: 'early', measureIndex: 2 },
      { text: 'late', measureIndex: 3 },
    ]);

    command.undo();
    expect(target.current().texts).toEqual([
      { text: 'unpositioned' },
      { text: 'early', measureIndex: 1 },
      { text: 'late', measureIndex: 2 },
    ]);
  });

  it('delete drops anchored sections at the deleted measure; unpositioned survive', () => {
    const target = makeTarget({
      ...seededDocument(),
      texts: [
        { text: 'unpositioned' },
        { text: 'dropped', measureIndex: 1 },
        { text: 'kept', measureIndex: 2 },
      ],
    });
    const command = createDeleteMeasureCommand(target, 1);

    command.do();
    expect(target.current().texts).toEqual([
      { text: 'unpositioned' },
      { text: 'kept', measureIndex: 1 },
    ]);

    command.undo();
    expect(target.current().texts).toEqual([
      { text: 'unpositioned' },
      { text: 'dropped', measureIndex: 1 },
      { text: 'kept', measureIndex: 2 },
    ]);
  });
});
