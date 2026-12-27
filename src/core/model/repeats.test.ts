/**
 * Repeat structure math pins (P5.11; 06 §P5.11).
 *
 * The pairing contract (core/model/repeats.ts module doc): greedy
 * first-end-wins, no nesting, one-measure regions legal, unpaired
 * markers render but never expand. The visit sequence is the
 * timeline's spine — these pins ARE the playback expansion contract
 * at the model layer (the timeline test pins the event stream on top
 * of it).
 */

import { describe, expect, it } from 'vitest';
import {
  compareRepeatMarkers,
  DEFAULT_REPEAT_COUNT,
  MAX_REPEAT_COUNT,
  REPEAT_COUNT_MENU_VOCABULARY,
  buildRepeatVisitSequence,
  pairRepeatMarkers,
  repeatCountOf,
  repeatMarkerAt,
  repeatMarkerOfAnyKindAt,
} from './repeats';
import type { RepeatMarker, TabDocument } from './types';

function marker(
  measureIndex: number,
  kind: RepeatMarker['kind'],
  count?: number,
): RepeatMarker {
  return count === undefined
    ? { measureIndex, kind }
    : { measureIndex, kind, count };
}

describe('repeatMarkerAt / repeatMarkerOfAnyKindAt', () => {
  it('finds the marker of the asked kind only', () => {
    // GIVEN a measure carrying a start marker and another carrying an end:
    const repeats = [marker(1, 'start'), marker(3, 'end', 2)];

    // WHEN we ask for the start at measure 1,
    // THEN we get it;
    expect(repeatMarkerAt(repeats, 1, 'start')).toEqual(marker(1, 'start'));
    // WHEN we ask for an end at measure 1 (none),
    // THEN we get undefined;
    expect(repeatMarkerAt(repeats, 1, 'end')).toBeUndefined();
    // WHEN we ask for any kind at measure 3,
    // THEN we get the end marker; at measure 2 (nothing), undefined.
    expect(repeatMarkerOfAnyKindAt(repeats, 3)).toEqual(marker(3, 'end', 2));
    expect(repeatMarkerOfAnyKindAt(repeats, 2)).toBeUndefined();
    // AND an undefined list degrades to undefined (never throws).
    expect(repeatMarkerOfAnyKindAt(undefined, 0)).toBeUndefined();
  });
});

describe('repeatCountOf', () => {
  it('defaults an absent count to the standard repeat and passes a set count through', () => {
    expect(repeatCountOf(marker(0, 'end'))).toBe(DEFAULT_REPEAT_COUNT);
    expect(DEFAULT_REPEAT_COUNT).toBe(2);
    expect(repeatCountOf(marker(0, 'end', 3))).toBe(3);
    expect(REPEAT_COUNT_MENU_VOCABULARY).toEqual([1, 2, 3, 4]);
  });
});

describe('pairRepeatMarkers — the pairing contract', () => {
  it('pairs a start with the first end at or after it', () => {
    // GIVEN an open region (start at 2, end at 5):
    const regions = pairRepeatMarkers(
      [marker(2, 'start'), marker(5, 'end')],
      8,
    );

    // WHEN we pair the markers,
    // THEN the region spans 2..5 with the default count:
    expect(regions).toEqual([
      { startMeasure: 2, endMeasure: 5, count: DEFAULT_REPEAT_COUNT },
    ]);
  });

  it('pairs a one-measure region (start and end on the same measure)', () => {
    const regions = pairRepeatMarkers(
      [marker(3, 'start'), marker(3, 'end', 2)],
      8,
    );

    expect(regions).toEqual([{ startMeasure: 3, endMeasure: 3, count: 2 }]);
  });

  it('carries the end marker count onto the region', () => {
    const regions = pairRepeatMarkers(
      [marker(0, 'start'), marker(3, 'end', 4)],
      8,
    );

    expect(regions[0].count).toBe(4);
  });

  it('leaves an end with nothing open and a start with no end unpaired', () => {
    // GIVEN an orphan end before any start, then a start with no end:
    const regions = pairRepeatMarkers(
      [marker(1, 'end'), marker(4, 'start')],
      8,
    );

    // WHEN we pair,
    // THEN nothing pairs (the orphan end has no open start; the open
    // start has no end — both render, neither expands):
    expect(regions).toEqual([]);
  });

  it('does not nest: a second open start leaves the first region the only paired one', () => {
    // GIVEN two starts (2 and 4) and a single end (6):
    const regions = pairRepeatMarkers(
      [marker(2, 'start'), marker(4, 'start'), marker(6, 'end')],
      8,
    );

    // WHEN we pair,
    // THEN the FIRST open start owns the end (the later start is
    // unpaired — v1 does not nest; recorded contract):
    expect(regions).toEqual([
      { startMeasure: 2, endMeasure: 6, count: DEFAULT_REPEAT_COUNT },
    ]);
  });

  it('pairs regardless of the document list order (a one-measure region survives an unsorted list)', () => {
    // GIVEN an unsorted list (the end listed BEFORE the start of the
    // same one-measure region — a hand-edited document):
    const regions = pairRepeatMarkers(
      [marker(2, 'end', 2), marker(2, 'start')],
      8,
    );

    // WHEN we pair,
    // THEN the walk's (measure, start-first) order pairs it correctly
    // (the document order alone would orphan both):
    expect(regions).toEqual([{ startMeasure: 2, endMeasure: 2, count: 2 }]);
  });

  it('ignores markers beyond the measure bound (defensive against poisoned documents)', () => {
    const regions = pairRepeatMarkers(
      [marker(2, 'start'), marker(99, 'end')],
      8,
    );

    expect(regions).toEqual([]);
  });

  it('returns an empty list for absent/empty markers or no measures', () => {
    expect(pairRepeatMarkers(undefined, 8)).toEqual([]);
    expect(pairRepeatMarkers([], 8)).toEqual([]);
    expect(pairRepeatMarkers([marker(0, 'start')], 0)).toEqual([]);
  });

  it('pairs start@0,end@2,start@2,end@4 into ONE region and visits measure 2 twice (the no-nesting rule swallows the boundary start — the recorded boundary case, NOT a [0,2]+[2,4] split)', () => {
    // GIVEN the UI-reachable boundary document (a measure may carry
    // start AND end, so the user can open a second region exactly
    // where the first one closes):
    const repeats = [
      marker(0, 'start'),
      marker(2, 'end', 2),
      marker(2, 'start'),
      marker(4, 'end', 2),
    ];

    // WHEN we pair the markers,
    const regions = pairRepeatMarkers(repeats, 6);

    // THEN only [0,2] pairs: the walk's start-before-end order at a
    // shared measure makes start@2 a SECOND start while [0,2] is
    // still open — the no-nesting rule swallows it, and end@4 ends
    // up orphaned (the module doc's boundary case; the greedy walk
    // stands — splitting the boundary would re-write no-nesting for
    // every start-at-end):
    expect(regions).toEqual([{ startMeasure: 0, endMeasure: 2, count: 2 }]);

    // WHEN the visit sequence runs on those regions,
    const visits = buildRepeatVisitSequence(6, regions);

    // THEN measure 2 appears EXACTLY TWICE (its own pass + one
    // replay from region [0,2]) — the pinned consequence:
    expect(visits).toEqual([0, 1, 2, 0, 1, 2, 3, 4, 5]);
    expect(visits.filter((m) => m === 2)).toHaveLength(2);
  });
});

describe('buildRepeatVisitSequence — the playback walk', () => {
  it('is the plain measure order without repeats', () => {
    expect(buildRepeatVisitSequence(4, [])).toEqual([0, 1, 2, 3]);
    expect(buildRepeatVisitSequence(0, [])).toEqual([]);
  });

  it('replays the enclosed measures per pass count (2x)', () => {
    // GIVEN a 2x region over measures 2..3 of a 5-measure song:
    const visits = buildRepeatVisitSequence(5, [
      { startMeasure: 2, endMeasure: 3, count: 2 },
    ]);

    // WHEN the walk runs,
    // THEN measures 2..3 replay once more right after their first pass:
    expect(visits).toEqual([0, 1, 2, 3, 2, 3, 4]);
  });

  it('replays a 3x region twice more', () => {
    const visits = buildRepeatVisitSequence(4, [
      { startMeasure: 1, endMeasure: 2, count: 3 },
    ]);

    expect(visits).toEqual([0, 1, 2, 1, 2, 1, 2, 3]);
  });

  it('treats a 1x region as notation-only (no extra pass)', () => {
    const visits = buildRepeatVisitSequence(4, [
      { startMeasure: 1, endMeasure: 2, count: 1 },
    ]);

    expect(visits).toEqual([0, 1, 2, 3]);
  });

  it('replays a one-measure region per pass count', () => {
    const visits = buildRepeatVisitSequence(3, [
      { startMeasure: 1, endMeasure: 1, count: 2 },
    ]);

    expect(visits).toEqual([0, 1, 1, 2]);
  });

  it('replays a boundary-sharing measure once per region (two regions sharing measure 2 — the region-level invariant behind the boundary case)', () => {
    // GIVEN two regions that share the boundary measure (pairing
    // cannot MINT this from markers — see the pairing describe's
    // boundary-case pin — but the walk's semantics are pinned so a
    // future pairing change keeps the sequence honest):
    const visits = buildRepeatVisitSequence(6, [
      { startMeasure: 0, endMeasure: 2, count: 2 },
      { startMeasure: 2, endMeasure: 4, count: 2 },
    ]);

    // WHEN the walk runs,
    // THEN measure 2 replays once per region that encloses it — 3
    // visits total (its own pass + one replay from each region),
    // deterministic and tiling:
    expect(visits).toEqual([0, 1, 2, 0, 1, 2, 3, 4, 2, 3, 4, 5]);
    expect(visits.filter((m) => m === 2)).toHaveLength(3);
  });
});

describe('compareRepeatMarkers / MAX_REPEAT_COUNT (the shared order + the encoding ceiling)', () => {
  it('orders by measure index, then kind with START first (the one canonical order)', () => {
    // GIVEN markers in a scrambled order:
    const scrambled = [
      marker(3, 'end', 2),
      // END before START at the shared measure on purpose (P5.11
      // review round nit): the fixture must bite the kind tiebreak
      // on its own merits, not via stable-sort luck.
      marker(1, 'end'),
      marker(1, 'start'),
      marker(0, 'start'),
    ];

    // WHEN sorted with the shared comparator,
    const ordered = [...scrambled].sort(compareRepeatMarkers);

    // THEN measure index ascends and the shared measure 1 carries
    // START before END (the musical order every consumer uses —
    // pairing walk, store marker sort, serializer carry order):
    expect(ordered).toEqual([
      marker(0, 'start'),
      marker(1, 'start'),
      marker(1, 'end'),
      marker(3, 'end', 2),
    ]);
  });

  it('ceiling is 255 (the carry encoding\u2019s count byte is LE8 — 300 would ride a byte saying 44)', () => {
    expect(MAX_REPEAT_COUNT).toBe(255);
  });
});

describe('the document model round-trip (P5.11 pin)', () => {
  it('carries repeat markers through the JSON the API/cache persist', () => {
    // GIVEN a document with repeat markers (the model's native home —
    // IDB cache + sync JSON):
    const document: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      repeats: [marker(1, 'start'), marker(3, 'end', 2)],
      tracks: [],
    };

    // WHEN the document round-trips through JSON (the storage path),
    // THEN the markers survive byte-for-byte (the round-trip pin —
    // repeats are model state, not transport decoration):
    const restored = JSON.parse(JSON.stringify(document)) as TabDocument;
    expect(restored.repeats).toEqual(document.repeats);
  });

  it('omits the field when the document carries no repeats (03 optional shape)', () => {
    const document: TabDocument = {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      tracks: [],
    };

    expect(document.repeats).toBeUndefined();
    expect(JSON.stringify(document)).not.toContain('repeats');
  });
});
