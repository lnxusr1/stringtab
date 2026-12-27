/**
 * P3.4 track-management + song-structure commands — unit tests.
 *
 * Covers: add/remove/rename/copy track (FR-5.1/FR-5.2), per-track
 * instrument change with note migration (FR-8.4.2), the song-wide
 * time-signature/key-signature change lists (FR-3.1.2), and the
 * measure insert/delete event remapping (the P1 module doc's deferred
 * "event-index remapping is a P3 concern" — mid-song changes landed).
 *
 * Fixture style follows operations.test.ts: seededDocument + the
 * layout test builders (deterministic literal data).
 */

import { describe, expect, it } from 'vitest';
import { UndoHistory } from './history';
import {
  createAddTrackCommand,
  createCopyTrackCommand,
  createDeleteMeasureCommand,
  createInsertMeasureCommand,
  createRenameTrackCommand,
  createRemoveTrackCommand,
  createSetKeySignaturesCommand,
  createSetTimeSignaturesCommand,
  createSetTrackInstrumentCommand,
  emptyMeasure,
  firstVoiceNotes,
  findTrackById,
  remapOnMeasureDelete,
  remapOnMeasureInsert,
  TRACK_NAME_MAX_LENGTH,
  type DocumentEditTarget,
} from './operations';
import { isDocumentValid } from '../model/validate';
import { HALF, measure, note, rest, track } from '../layout/layoutTestFixtures';
import type { Measure, TabDocument, Track } from '../model/types';

const TRACK_ID = 'track-1';
const OTHER_TRACK_ID = 'track-2';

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

function seededDocument(): TabDocument {
  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    tracks: [
      track([
        measure([note(5, 0), note(4, 0)]),
        measure([note(3, 0, HALF)]),
        measure([note(2, 0)]),
      ]),
    ],
  };
}

/** A two-track document with measure-anchored events at several
 *  positions — the remapping playground. */
function multiTrackDocument(): TabDocument {
  return {
    tempo: [
      { measureIndex: 0, bpm: 120 },
      { measureIndex: 2, bpm: 90 },
    ],
    timeSignatures: [
      { measureIndex: 0, numerator: 4, denominator: 4 },
      { measureIndex: 2, numerator: 6, denominator: 8 },
    ],
    keySignatures: [{ measureIndex: 1, key: 'G' }],
    chords: [
      { measureIndex: 0, position: 0, symbol: 'Am' },
      { measureIndex: 2, position: 0, symbol: 'C', trackId: TRACK_ID },
    ],
    tracks: [
      track([
        measure([note(5, 0)]),
        measure([note(4, 0)]),
        measure([note(3, 0)]),
      ]),
      {
        ...track([
          measure([note(0, 0)]),
          measure([note(0, 2)]),
          measure([note(0, 4)]),
        ]),
        id: OTHER_TRACK_ID,
        name: 'Second',
      },
    ],
  };
}

function extraTrack(id: string, name: string): Track {
  return {
    ...track([measure([note(0, 0, HALF)]), measure([note(1, 1)])]),
    id,
    name,
  };
}

// ---------------------------------------------------------------------------
// Add / remove / rename / copy track (FR-5.1, FR-5.2)
// ---------------------------------------------------------------------------

describe('createAddTrackCommand', () => {
  it('appends the track and undoes cleanly', () => {
    const target = makeTarget(seededDocument());
    const newTrack = extraTrack('track-new', 'Banjo (Open G)');

    const command = createAddTrackCommand(target, newTrack);
    command.do();

    const doc = target.current();
    expect(doc.tracks).toHaveLength(2);
    expect(doc.tracks[1]).toEqual(newTrack);

    command.undo();
    expect(target.current().tracks).toHaveLength(1);
  });

  it('trims the track name', () => {
    const target = makeTarget(seededDocument());
    createAddTrackCommand(
      target,
      extraTrack('track-new', '  Guitar (Standard E)  '),
    ).do();
    expect(target.current().tracks[1].name).toBe('Guitar (Standard E)');
  });

  it.each([
    ['a duplicate id', 'track-1'],
    ['an empty id', '   '],
  ])('rejects %s', (_label, id) => {
    const target = makeTarget(seededDocument());
    expect(() =>
      createAddTrackCommand(target, extraTrack(id, 'Whatever')),
    ).toThrow(RangeError);
  });

  it('rejects an empty name', () => {
    const target = makeTarget(seededDocument());
    expect(() =>
      createAddTrackCommand(target, extraTrack('track-new', '  ')),
    ).toThrow(RangeError);
  });
});

describe('createRemoveTrackCommand', () => {
  it('removes the track and its chord-line events; song-wide chords survive', () => {
    const target = makeTarget(multiTrackDocument());
    // The chord list: Am (song-wide, m0), C (TRACK_ID-anchored, m2).
    const command = createRemoveTrackCommand(target, TRACK_ID);

    command.do();

    const doc = target.current();
    expect(doc.tracks.map((t) => t.id)).toEqual([OTHER_TRACK_ID]);
    // The anchored chord went with the track; the song-wide one stayed.
    expect(doc.chords).toEqual([
      { measureIndex: 0, position: 0, symbol: 'Am' },
    ]);

    command.undo();
    const restored = target.current();
    expect(restored.tracks).toHaveLength(2);
    expect(restored.chords).toHaveLength(2);
    expect(restored.chords?.[1]).toEqual({
      measureIndex: 2,
      position: 0,
      symbol: 'C',
      trackId: TRACK_ID,
    });
  });

  it('restores the track at its original index', () => {
    const target = makeTarget(multiTrackDocument());
    const command = createRemoveTrackCommand(target, TRACK_ID);
    command.do();
    expect(target.current().tracks.map((t) => t.id)).toEqual([OTHER_TRACK_ID]);
    command.undo();
    expect(target.current().tracks.map((t) => t.id)).toEqual([
      TRACK_ID,
      OTHER_TRACK_ID,
    ]);
  });

  it("refuses to remove the song's only track", () => {
    const target = makeTarget(seededDocument());
    expect(() => createRemoveTrackCommand(target, TRACK_ID)).toThrow(
      RangeError,
    );
  });

  it('throws on an unknown track id', () => {
    const target = makeTarget(seededDocument());
    expect(() => createRemoveTrackCommand(target, 'nope')).toThrow(RangeError);
  });

  it('round-trips through UndoHistory', () => {
    const target = makeTarget(multiTrackDocument());
    const history = new UndoHistory();
    const before = target.current();

    history.execute(createRemoveTrackCommand(target, TRACK_ID));
    history.undo();
    expect(target.current()).toEqual(before);
  });
});

describe('createRenameTrackCommand', () => {
  it('renames and undoes', () => {
    const target = makeTarget(seededDocument());
    const command = createRenameTrackCommand(target, TRACK_ID, 'Lead Guitar');

    command.do();
    expect(findTrackById(target.current(), TRACK_ID).name).toBe('Lead Guitar');

    command.undo();
    expect(findTrackById(target.current(), TRACK_ID).name).toBe('Test Track');
  });

  it('a same-name rename leaves the document unchanged', () => {
    // No-op suppression (burning no undo entry) is the STORE's job —
    // the createSetTempoCommand precedent; the command itself is
    // harmless for same-name input.
    const target = makeTarget(seededDocument());
    const before = target.current();

    createRenameTrackCommand(target, TRACK_ID, 'Test Track').do();
    expect(target.current()).toEqual(before);
  });

  it.each([
    ['an empty name', ''],
    ['a whitespace-only name', '   '],
    [
      `an over-long name (${TRACK_NAME_MAX_LENGTH + 1} chars)`,
      'x'.repeat(TRACK_NAME_MAX_LENGTH + 1),
    ],
  ])('rejects %s', (_label, name) => {
    const target = makeTarget(seededDocument());
    expect(() => createRenameTrackCommand(target, TRACK_ID, name)).toThrow(
      RangeError,
    );
  });
});

describe('createCopyTrackCommand', () => {
  it('inserts the copy after the source with independent notes', () => {
    const target = makeTarget(seededDocument());
    const command = createCopyTrackCommand(target, TRACK_ID, {
      id: 'track-copy',
      name: 'Test Track (copy)',
    });

    command.do();

    const doc = target.current();
    expect(doc.tracks.map((t) => t.id)).toEqual([TRACK_ID, 'track-copy']);
    const copy = doc.tracks[1];
    expect(copy.name).toBe('Test Track (copy)');
    // Notes deep-cloned: the copy's note objects are independent of
    // the source's (mutating one never touches the other).
    expect(firstVoiceNotes(copy.measures[0])[0]).not.toBe(
      firstVoiceNotes(doc.tracks[0].measures[0])[0],
    );
    expect(copy.measures).not.toBe(doc.tracks[0].measures);

    command.undo();
    expect(target.current().tracks.map((t) => t.id)).toEqual([TRACK_ID]);
  });

  it('copies the chord line with the new trackId; song-wide chords are left alone', () => {
    const target = makeTarget(multiTrackDocument());
    createCopyTrackCommand(target, TRACK_ID, {
      id: 'track-copy',
      name: 'Copy',
    }).do();

    const chords = target.current().chords ?? [];
    // Source anchored chord (C, m2) + its copy; the song-wide Am
    // (m0) is NOT copied and NOT duplicated.
    expect(chords.filter((c) => c.symbol === 'C')).toEqual([
      { measureIndex: 2, position: 0, symbol: 'C', trackId: TRACK_ID },
      { measureIndex: 2, position: 0, symbol: 'C', trackId: 'track-copy' },
    ]);
    expect(chords.filter((c) => c.symbol === 'Am')).toHaveLength(1);

    // Undo removes the copy AND its chord-line events.
    const target2 = makeTarget(multiTrackDocument());
    const command = createCopyTrackCommand(target2, TRACK_ID, {
      id: 'track-copy',
      name: 'Copy',
    });
    command.do();
    command.undo();
    expect(target2.current().chords).toHaveLength(2);
    expect(target2.current().tracks).toHaveLength(2);
  });

  it('rejects a duplicate copy id', () => {
    const target = makeTarget(seededDocument());
    expect(() =>
      createCopyTrackCommand(target, TRACK_ID, {
        id: TRACK_ID,
        name: 'Copy',
      }),
    ).toThrow(RangeError);
  });
});

// ---------------------------------------------------------------------------
// Instrument change + migration (FR-8.4.2)
// ---------------------------------------------------------------------------

describe('createSetTrackInstrumentCommand', () => {
  const BASS_REF = {
    kind: 'fretted' as const,
    instrumentId: 'bass',
    tuning: { strings: [28, 33, 38, 43], names: ['E', 'A', 'D', 'G'] },
  };

  it('swaps instrument + measures in one step; undo restores the whole track', () => {
    const target = makeTarget(seededDocument());
    // 'keep' migration: the 4-string bass drops the 6th-string notes
    // (string 5 in the seed document).
    const migrated: readonly Measure[] = [
      measure([note(0, 0), note(1, 0)]),
      measure([note(2, 0, HALF)]),
      measure([note(3, 0)]),
    ];
    const command = createSetTrackInstrumentCommand(
      target,
      TRACK_ID,
      BASS_REF,
      migrated,
    );

    command.do();
    const doc = target.current();
    expect(findTrackById(doc, TRACK_ID).instrument).toEqual(BASS_REF);
    expect(firstVoiceNotes(doc.tracks[0].measures[0])).toEqual([
      note(0, 0),
      note(1, 0),
    ]);

    command.undo();
    const restored = findTrackById(target.current(), TRACK_ID);
    expect(restored.instrument.instrumentId).toBe('guitar');
    expect(firstVoiceNotes(restored.measures[0])).toEqual([
      note(5, 0),
      note(4, 0),
    ]);
  });

  it('throws when a surviving note references an out-of-range string', () => {
    const target = makeTarget(seededDocument());
    expect(() =>
      createSetTrackInstrumentCommand(target, TRACK_ID, BASS_REF, [
        measure([note(5, 0)]), // string 5 does not exist on a 4-string bass
        measure([]),
        measure([]),
      ]),
    ).toThrow(RangeError);
  });

  it('throws when the measure count changes', () => {
    const target = makeTarget(seededDocument());
    expect(() =>
      createSetTrackInstrumentCommand(target, TRACK_ID, BASS_REF, [
        measure([]),
      ]),
    ).toThrow(RangeError);
  });

  it("lets rests survive any string count (a rest's string is ignored)", () => {
    const target = makeTarget(seededDocument());
    const withRest: readonly Measure[] = [
      measure([rest(), note(3, 0)]),
      measure([]),
      measure([]),
    ];
    const command = createSetTrackInstrumentCommand(
      target,
      TRACK_ID,
      BASS_REF,
      withRest,
    );
    expect(() => command.do()).not.toThrow();
    expect(
      firstVoiceNotes(target.current().tracks[0].measures[0])[0].fret,
    ).toBe(-1);
  });
});

// ---------------------------------------------------------------------------
// Song-structure change events (FR-3.1.2)
// ---------------------------------------------------------------------------

describe('createSetTimeSignaturesCommand', () => {
  it('replaces the list; undo restores the previous events', () => {
    const target = makeTarget(seededDocument());
    const next = [
      { measureIndex: 0, numerator: 4, denominator: 4 },
      { measureIndex: 2, numerator: 6, denominator: 8 },
    ];
    const command = createSetTimeSignaturesCommand(target, next);

    command.do();
    expect(target.current().timeSignatures).toEqual(next);

    command.undo();
    expect(target.current().timeSignatures).toEqual([
      { measureIndex: 0, numerator: 4, denominator: 4 },
    ]);
  });

  it.each([
    ['an empty list', []],
    [
      'a first event not at measure 0',
      [{ measureIndex: 1, numerator: 4, denominator: 4 }],
    ],
    ['a zero numerator', [{ measureIndex: 0, numerator: 0, denominator: 4 }]],
    [
      'a non-power-of-two denominator',
      [{ measureIndex: 0, numerator: 3, denominator: 3 }],
    ],
    [
      'an out-of-range measure index',
      [
        { measureIndex: 0, numerator: 4, denominator: 4 },
        { measureIndex: 9, numerator: 3, denominator: 4 },
      ],
    ],
  ])('rejects %s', (_label, events) => {
    const target = makeTarget(seededDocument());
    expect(() =>
      createSetTimeSignaturesCommand(
        target,
        events as readonly {
          measureIndex: number;
          numerator: number;
          denominator: number;
        }[],
      ),
    ).toThrow(RangeError);
  });
});

describe('createSetKeySignaturesCommand', () => {
  it('replaces the list; an empty list REMOVES the field; undo restores', () => {
    const target = makeTarget({
      ...seededDocument(),
      keySignatures: [{ measureIndex: 0, key: 'G' }],
    });
    const next = [
      { measureIndex: 0, key: 'G' },
      { measureIndex: 2, key: 'D' },
    ];
    const command = createSetKeySignaturesCommand(target, next);

    command.do();
    expect(target.current().keySignatures).toEqual(next);

    // Empty result → the 03 optional field is REMOVED (not emptied).
    createSetKeySignaturesCommand(target, []).do();
    expect('keySignatures' in target.current()).toBe(false);
  });

  it('undo of the empty-list step restores the previous keys', () => {
    const target = makeTarget({
      ...seededDocument(),
      keySignatures: [{ measureIndex: 0, key: 'G' }],
    });
    const command = createSetKeySignaturesCommand(target, []);
    command.do();
    expect('keySignatures' in target.current()).toBe(false);
    command.undo();
    expect(target.current().keySignatures).toEqual([
      { measureIndex: 0, key: 'G' },
    ]);
  });

  it('removes the field when the document never had keys', () => {
    const target = makeTarget(seededDocument());
    createSetKeySignaturesCommand(target, []).do();
    expect('keySignatures' in target.current()).toBe(false);
  });

  it.each([
    ['an empty key', [{ measureIndex: 0, key: '  ' }]],
    ['an out-of-range measure index', [{ measureIndex: 7, key: 'G' }]],
  ])('rejects %s', (_label, events) => {
    const target = makeTarget(seededDocument());
    expect(() =>
      createSetKeySignaturesCommand(
        target,
        events as readonly { measureIndex: number; key: string }[],
      ),
    ).toThrow(RangeError);
  });
});

// ---------------------------------------------------------------------------
// Measure insert/delete event remapping (P3.4; the P1 deferral)
// ---------------------------------------------------------------------------

describe('measure insert/delete event remapping', () => {
  it('remapOnMeasureInsert: initial events stay, events from M shift right', () => {
    const remap = remapOnMeasureInsert(2);
    expect(remap(0)).toBe(0);
    expect(remap(1)).toBe(1);
    expect(remap(2)).toBe(3);
    expect(remap(5)).toBe(6);
  });

  it('remapOnMeasureDelete: events beyond M shift left, M and below stay', () => {
    const remap = remapOnMeasureDelete(2);
    expect(remap(0)).toBe(0);
    expect(remap(2)).toBe(2);
    expect(remap(3)).toBe(2);
    expect(remap(5)).toBe(4);
  });

  it('insert shifts tempo/ts/key/chord events from the insertion point', () => {
    const target = makeTarget(multiTrackDocument());
    // Insert at measure 1: the m0 events stay (initial anchors + the
    // song-wide chord); everything from 1 onward shifts right.
    createInsertMeasureCommand(target, 1).do();

    const doc = target.current();
    expect(doc.tempo).toEqual([
      { measureIndex: 0, bpm: 120 },
      { measureIndex: 3, bpm: 90 },
    ]);
    expect(doc.timeSignatures).toEqual([
      { measureIndex: 0, numerator: 4, denominator: 4 },
      { measureIndex: 3, numerator: 6, denominator: 8 },
    ]);
    expect(doc.keySignatures).toEqual([{ measureIndex: 2, key: 'G' }]);
    expect(doc.chords).toEqual([
      { measureIndex: 0, position: 0, symbol: 'Am' },
      { measureIndex: 3, position: 0, symbol: 'C', trackId: TRACK_ID },
    ]);
    // SONG-WIDE (P3.4 review — §19c): EVERY track gained the measure.
    expect(doc.tracks.map((t) => t.measures)).toHaveLength(2);
    for (const track of doc.tracks) {
      expect(track.measures).toHaveLength(4);
    }
  });

  it('insert round-trips the event lists through undo', () => {
    const target = makeTarget(multiTrackDocument());
    const history = new UndoHistory();
    const before = target.current();

    history.execute(createInsertMeasureCommand(target, 1));
    expect(target.current().timeSignatures[1].measureIndex).toBe(3);
    history.undo();
    expect(target.current()).toEqual(before);
  });

  it('delete shifts events beyond M and drops events anchored AT M', () => {
    const target = makeTarget(multiTrackDocument());
    // Delete measure 2: the m2 tempo/ts events and the m2 chord are
    // dropped (their anchor measure is gone); the m1 key stays; the
    // m0 events stay.
    createDeleteMeasureCommand(target, 2).do();

    const doc = target.current();
    expect(doc.tempo).toEqual([{ measureIndex: 0, bpm: 120 }]);
    expect(doc.timeSignatures).toEqual([
      { measureIndex: 0, numerator: 4, denominator: 4 },
    ]);
    expect(doc.keySignatures).toEqual([{ measureIndex: 1, key: 'G' }]);
    expect(doc.chords).toEqual([
      { measureIndex: 0, position: 0, symbol: 'Am' },
    ]);
    // SONG-WIDE: every track that held measure 2 lost it (no grid
    // divergence — the uniform-grid invariant survives).
    for (const track of doc.tracks) {
      expect(track.measures).toHaveLength(2);
    }
  });

  it('delete round-trips the event lists through undo (dropped events return)', () => {
    const target = makeTarget(multiTrackDocument());
    const history = new UndoHistory();
    const before = target.current();

    history.execute(createDeleteMeasureCommand(target, 2));
    history.undo();
    expect(target.current()).toEqual(before);
  });

  it('delete at 0 keeps the initial anchor and shifts the rest (documented collision edge)', () => {
    const target = makeTarget(multiTrackDocument());
    // Deleting measure 0: the m0 events stay (the song's opening);
    // the m1 key and m2 events shift left — the key lands at 0 and
    // collides with the initial ts (deterministic: stable sort keeps
    // document order; recorded edge in operations.ts).
    createDeleteMeasureCommand(target, 0).do();

    const doc = target.current();
    expect(doc.timeSignatures[0]).toEqual({
      measureIndex: 0,
      numerator: 4,
      denominator: 4,
    });
    expect(doc.keySignatures).toEqual([{ measureIndex: 0, key: 'G' }]);
    expect(doc.tempo).toEqual([
      { measureIndex: 0, bpm: 120 },
      { measureIndex: 1, bpm: 90 },
    ]);
  });

  it('delete of the last measure drops its chord events (the document stays valid)', () => {
    // The pre-P3.4 hole: deleting the last measure left chord events
    // past the end (validate.ts flags them; the cache would reject).
    const doc: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      chords: [
        { measureIndex: 0, position: 0, symbol: 'Am' },
        { measureIndex: 1, position: 4, symbol: 'C' },
      ],
      tracks: [track([measure([note(0, 0)]), measure([note(1, 0)])])],
    };
    const target = makeTarget(doc);

    createDeleteMeasureCommand(target, 1).do();

    expect(target.current().tracks[0].measures).toHaveLength(1);
    expect(target.current().chords).toEqual([
      { measureIndex: 0, position: 0, symbol: 'Am' },
    ]);
  });

  it('chord positions survive the remap (position is measure-relative)', () => {
    const target = makeTarget(multiTrackDocument());
    createInsertMeasureCommand(target, 1).do();
    const chord = target.current().chords?.find((c) => c.symbol === 'C');
    expect(chord?.position).toBe(0);
    expect(chord?.trackId).toBe(TRACK_ID);
  });
});

// ---------------------------------------------------------------------------
// SONG-WIDE measure operations (P3.4 review decision — tef-format-notes
// §19c). The two shapes the review pinned:
//  1. the data-loss repro: chord events on OTHER tracks' chord lines
//     at the deleted measure used to vanish while those tracks still
//     held the measure; song-wide delete makes the at-M drop consistent
//     (the anchor measure is gone from EVERY track);
//  2. the bound shape: deleting the measure the song grid's MAX rests
//     on must not leave events past the new bound (validate.ts would
//     reject the cached document otherwise).
// ---------------------------------------------------------------------------

describe('song-wide measure operations (P3.4 review)', () => {
  it('deleting measure M drops at-M chords on EVERY track (no cross-track data loss) and keeps the grids aligned', () => {
    // GIVEN two tracks of 3 measures each, each carrying a chord on
    // its OWN chord line at m2 (plus a song-wide chord at m0):
    const doc: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      chords: [
        { measureIndex: 0, position: 0, symbol: 'Am' },
        { measureIndex: 2, position: 0, symbol: 'C', trackId: TRACK_ID },
        { measureIndex: 2, position: 2, symbol: 'F', trackId: OTHER_TRACK_ID },
      ],
      tracks: [
        track([
          measure([note(5, 0)]),
          measure([note(4, 0)]),
          measure([note(3, 0)]),
        ]),
        {
          ...track([
            measure([note(0, 0)]),
            measure([note(0, 2)]),
            measure([note(0, 4)]),
          ]),
          id: OTHER_TRACK_ID,
          name: 'Second',
        },
      ],
    };
    const target = makeTarget(doc);

    // WHEN measure 2 is deleted (from EITHER track's menu — the op is
    // song-wide):
    createDeleteMeasureCommand(target, 2).do();

    // THEN both tracks lose measure 2 (no divergence — the serializer
    // requires all tracks to agree), and BOTH at-M chord events ride
    // the drop with their anchor measure (the pre-fix bug dropped
    // track B's event while B still held m2):
    const after = target.current();
    for (const t of after.tracks) {
      expect(t.measures).toHaveLength(2);
    }
    expect(after.chords).toEqual([
      { measureIndex: 0, position: 0, symbol: 'Am' },
    ]);

    // AND undo restores every track's measures + the full chord list:
    const history = new UndoHistory();
    const target2 = makeTarget(doc);
    history.execute(createDeleteMeasureCommand(target2, 2));
    history.undo();
    expect(target2.current()).toEqual(doc);
  });

  it('deleting the max-holding track\u0027s last measure keeps every event inside the NEW bound', () => {
    // GIVEN a divergent hand-authored document (track A holds the max
    // at 3 measures, track B holds 2) with a chord at m2 on track
    // B's chord line (valid: 2 < 3 = the document bound):
    const doc: TabDocument = {
      tempo: [
        { measureIndex: 0, bpm: 120 },
        { measureIndex: 2, bpm: 90 },
      ],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      chords: [
        { measureIndex: 2, position: 0, symbol: 'C', trackId: OTHER_TRACK_ID },
      ],
      tracks: [
        track([
          measure([note(5, 0)]),
          measure([note(4, 0)]),
          measure([note(3, 0)]),
        ]),
        {
          ...track([measure([note(0, 0)]), measure([note(0, 2)])]),
          id: OTHER_TRACK_ID,
          name: 'Second',
        },
      ],
    };
    const target = makeTarget(doc);

    // WHEN measure 2 (the max-holding track's last) is deleted:
    createDeleteMeasureCommand(target, 2).do();

    // THEN track A shrinks to 2, track B is untouched (it never held
    // m2), the m2 chord drops with its anchor, the m2 tempo event
    // drops with it (it sits AT M) — and no event crosses the new
    // bound (2): validate stays clean.
    const after = target.current();
    expect(after.tracks[0].measures).toHaveLength(2);
    expect(after.tracks[1].measures).toHaveLength(2);
    // The m2 chord was the ONLY chord → the emptied optional field is
    // REMOVED (the 03 optional shape — not left as []).
    expect(after.chords).toBeUndefined();
    expect(after.tempo).toEqual([{ measureIndex: 0, bpm: 120 }]);
    expect(isDocumentValid(after)).toBe(true);

    // AND the uniform shape pins the same bound by construction:
    // deleting the last measure of every track's grid drops the at-M
    // events and nothing survives past the new end.
    const uniform: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      chords: [
        { measureIndex: 1, position: 0, symbol: 'Am', trackId: TRACK_ID },
      ],
      tracks: [
        track([measure([note(0, 0)]), measure([note(1, 0)])]),
        {
          ...track([measure([note(2, 0)]), measure([note(3, 0)])]),
          id: OTHER_TRACK_ID,
          name: 'Second',
        },
      ],
    };
    const target2 = makeTarget(uniform);
    createDeleteMeasureCommand(target2, 1).do();
    const uniformAfter = target2.current();
    for (const t of uniformAfter.tracks) {
      expect(t.measures).toHaveLength(1);
    }
    expect(uniformAfter.chords).toBeUndefined();
    expect(isDocumentValid(uniformAfter)).toBe(true);
  });

  it('insert is song-wide: every track grows (short tracks append at their end)', () => {
    // GIVEN the divergent document above (A: 3 measures, B: 2):
    const doc: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      tracks: [
        track([
          measure([note(5, 0)]),
          measure([note(4, 0)]),
          measure([note(3, 0)]),
        ]),
        {
          ...track([measure([note(0, 0)]), measure([note(0, 2)])]),
          id: OTHER_TRACK_ID,
          name: 'Second',
        },
      ],
    };
    const target = makeTarget(doc);

    // WHEN a measure is inserted at index 3 (the song grid's append
    // position — past short track B's end of 2):
    createInsertMeasureCommand(target, 3).do();

    // THEN track A inserts at 3 (its end) and track B APPENDS at its
    // end (min-clamp — no hole in a short track); both grow by one:
    const after = target.current();
    expect(after.tracks[0].measures).toHaveLength(4);
    expect(after.tracks[1].measures).toHaveLength(3);
    expect(after.tracks[1].measures[2]).toEqual(emptyMeasure());

    // AND the undo removes exactly the inserted measures (the
    // min-clamp inverse — post-do length − 1):
    const history = new UndoHistory();
    const target2 = makeTarget(doc);
    history.execute(createInsertMeasureCommand(target2, 3));
    history.undo();
    expect(target2.current()).toEqual(doc);
  });

  it('refuses to empty ANY track (the song-wide last-measure guard)', () => {
    // GIVEN a song where track B holds a single measure at index 0
    // while track A holds three:
    const doc: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      tracks: [
        track([
          measure([note(5, 0)]),
          measure([note(4, 0)]),
          measure([note(3, 0)]),
        ]),
        {
          ...track([measure([note(0, 0)])]),
          id: OTHER_TRACK_ID,
          name: 'Second',
        },
      ],
    };
    const target = makeTarget(doc);

    // WHEN measure 0 is deleted (song-wide — B would lose its only
    // measure):
    // THEN the command throws (a track must keep at least one).
    expect(() => createDeleteMeasureCommand(target, 0)).toThrow(RangeError);

    // Deleting measure 1 instead leaves B untouched (it never held
    // m1) and succeeds:
    createDeleteMeasureCommand(target, 1).do();
    const after = target.current();
    expect(after.tracks[0].measures).toHaveLength(2);
    expect(after.tracks[1].measures).toHaveLength(1);
  });
});
