/**
 * Transport start position pins (P4 follow-up — owner: "shouldn't we
 * be able to start playing for a selected position as well?").
 *
 * The fixture song is hand-checkable (testFixtures.ts): 4/4 at 120 BPM
 * → beat = 0.5 s, slot = 0.125 s, measure = 2 s (t0 = 0/2/4/6) — every
 * expectation below is an exact second value.
 */

import { describe, expect, it } from 'vitest';
import type { Note, TabDocument } from '../../core/model/types';
import type { NoteDuration } from '../../core/model/duration';
import { buildTimeline } from './timeline';
import {
  buildCompoundMeterDocument,
  buildFixtureDocument,
  QUARTER,
} from './testFixtures';
import {
  onsetSlotToSec,
  resolveTransportStartSec,
  type TransportStartSource,
} from './startPosition';
import type { MeasureTiming } from './types';

const GUITAR_TUNING = { strings: [40, 45, 50, 55, 59, 64] };

function trackWith(measures: readonly Note[][]): TabDocument['tracks'] {
  return [
    {
      id: 'g1',
      name: 'Guitar',
      instrument: {
        kind: 'fretted',
        instrumentId: 'guitar',
        tuning: GUITAR_TUNING,
      },
      connected: true,
      measures: measures.map((notes) => ({ clef: 'tab', voices: [{ notes }] })),
    },
  ];
}

const TRIPLET_QUARTER: NoteDuration = {
  base: 'quarter',
  dots: 0,
  triplet: true,
};

/** One measure of three triplet quarters (legacy: no onsets — the
 *  shared normalization assigns 0 / 16/6 / 32/6 slots). */
function buildTripletDocument(): TabDocument {
  return buildFixtureDocument({
    tracks: trackWith([
      [
        { string: 5, fret: 0, duration: TRIPLET_QUARTER },
        { string: 4, fret: 2, duration: TRIPLET_QUARTER },
        { string: 3, fret: 1, duration: TRIPLET_QUARTER },
      ],
    ]),
  });
}

/** m0 = one quarter; m1 = a quarter + a quarter REST (legacy → the
 *  rest lands at onset 4 slots). The rest rule must pick the measure's
 *  start (2.0 s), NOT the rest's onset slot (2.5 s) and NOT 0. */
function buildRestDocument(): TabDocument {
  return buildFixtureDocument({
    tracks: trackWith([
      [{ string: 5, fret: 0, duration: QUARTER }],
      [
        { string: 5, fret: 0, duration: QUARTER },
        { string: 0, fret: -1, duration: QUARTER },
      ],
    ]),
  });
}

function source(
  overrides: Partial<TransportStartSource> = {},
): TransportStartSource {
  return {
    document: buildFixtureDocument(),
    selection: { measureIndex: 2, noteIndex: 2 },
    selectedTrackId: 'g1',
    loopBounds: null,
    loopEnabled: false,
    ...overrides,
  };
}

describe('onsetSlotToSec — the onset → seconds mapping', () => {
  it('spreads onset slots across the measure duration (t0 + fraction * (t1 - t0))', () => {
    // GIVEN a measure starting at 4 s and lasting 2 s (16 slots):
    const timing: MeasureTiming = {
      measureIndex: 2,
      startSec: 4,
      durationSec: 2,
      beats: 4,
      beatSec: 0.5,
    };

    // THEN the mapping spreads the slots across the span:
    expect(onsetSlotToSec(timing, 16, 0)).toBeCloseTo(4, 10);
    expect(onsetSlotToSec(timing, 16, 4)).toBeCloseTo(4.5, 10);
    expect(onsetSlotToSec(timing, 16, 16)).toBeCloseTo(6, 10);
  });
});

describe('resolveTransportStartSec — no selection / plain notes', () => {
  it("with no selection returns 0 (today's behavior)", () => {
    // GIVEN a stopped transport with nothing selected:
    // WHEN the start position resolves,
    // THEN it is the transport start — even with the loop armed (the
    // whole-song region starts at 0 anyway):
    expect(resolveTransportStartSec(source({ selection: null }))).toBe(0);
    expect(
      resolveTransportStartSec(
        source({
          selection: null,
          loopEnabled: true,
          loopBounds: { startMeasure: 0, endMeasure: 3 },
        }),
      ),
    ).toBe(0);
  });

  it("with a note selection in a simple meter starts at the note's onset", () => {
    // GIVEN a selection on m2's quarter (onset 4 slots = 0.5 s into
    // the measure; the measure starts at 4 s → expected 4.5 s):
    // WHEN the start position resolves,
    // THEN it anchors at the note's onset seconds:
    expect(resolveTransportStartSec(source())).toBeCloseTo(4.5, 10);
  });

  it('with a mid-measure integer onset anchors inside the measure', () => {
    // GIVEN a selection on m2's tie-stop eighth (onset 2 slots →
    // 4 + 0.25 s):
    // WHEN the start position resolves,
    // THEN it lands mid-measure (not at the measure's start):
    expect(
      resolveTransportStartSec(
        source({ selection: { measureIndex: 2, noteIndex: 1 } }),
      ),
    ).toBeCloseTo(4.25, 10);
  });

  it('with a triplet onset (fractional slots) anchors at the exact fraction', () => {
    // GIVEN a measure of three triplet quarters (onsets 0 / 16/6 /
    // 32/6 slots) and a selection on the second:
    const document = buildTripletDocument();

    // WHEN the start position resolves,
    // THEN the fractional onset maps exactly: (16/6 / 16) * 2 s = 1/3 s:
    expect(
      resolveTransportStartSec(
        source({
          document,
          selection: { measureIndex: 0, noteIndex: 1 },
        }),
      ),
    ).toBeCloseTo(1 / 3, 10);
  });

  it('in compound meter (6/8) the beat is the eighth, not the quarter', () => {
    // GIVEN the 6/8 fixture (6 slots, measure = 1.5 s at 120 BPM) and
    // a selection on the fourth eighth (onset 3 slots = 3 beats):
    const document = buildCompoundMeterDocument();

    // WHEN the start position resolves,
    // THEN it is 3 × 0.25 s = 0.75 s (the naive numerator × 60/bpm
    // reading would give the wrong measure length entirely):
    expect(
      resolveTransportStartSec(
        source({
          document,
          selection: { measureIndex: 0, noteIndex: 3 },
        }),
      ),
    ).toBeCloseTo(0.75, 10);
  });

  it("with a note selection the start equals the timeline's own event time for that note", () => {
    // GIVEN the fixture document's timeline (the scheduler's truth):
    const document = buildFixtureDocument();
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: new Set(['g1', 'b1']),
      activeTrackId: null,
    });
    const selectedNoteEvent = timeline.events.find(
      (event) => event.kind === 'note' && Math.abs(event.timeSec - 4.5) < 1e-9,
    );

    // THEN the selected note (m2's quarter) has an event at 4.5 s...
    expect(selectedNoteEvent).toBeDefined();

    // AND the start resolver agrees with the timeline to the digit —
    // the anchored pass opens on the note's OWN event time (the two
    // onset → seconds paths never drift apart):
    expect(resolveTransportStartSec(source({ document }))).toBeCloseTo(
      selectedNoteEvent?.timeSec ?? NaN,
      10,
    );
  });
});

describe('resolveTransportStartSec — the rest rule (documented choice)', () => {
  it("with a rest selection falls back to the measure's start, not 0 and not the onset slot", () => {
    // GIVEN a selection on m1's quarter rest (the measure starts at
    // 2 s; the rest's own onset slot would give 2.5 s):
    const document = buildRestDocument();

    // WHEN the start position resolves,
    // THEN the transport starts at the measure's beginning — the
    // rest's span is the position the user points at, and 0 would
    // teleport away from the selection:
    expect(
      resolveTransportStartSec(
        source({
          document,
          selection: { measureIndex: 1, noteIndex: 1 },
        }),
      ),
    ).toBeCloseTo(2, 10);

    // AND the choice stays consistent with the loop: the selection's
    // region IS that measure, so an armed loop starts at the same
    // second:
    expect(
      resolveTransportStartSec(
        source({
          document,
          selection: { measureIndex: 1, noteIndex: 1 },
          loopEnabled: true,
          loopBounds: { startMeasure: 1, endMeasure: 1 },
        }),
      ),
    ).toBeCloseTo(2, 10);
  });
});

describe('resolveTransportStartSec — the loop clamp (rule 3)', () => {
  it('with the loop armed and the selection BEFORE the region, the loop start wins', () => {
    // GIVEN the loop armed over measure 0 ([0, 2) s) and a selection
    // in measure 2 (onset start 4.5 s):
    // WHEN the start position resolves,
    // THEN the loop defines the playable region — the transport
    // starts at the region's start, not at the selection:
    expect(
      resolveTransportStartSec(
        source({
          loopEnabled: true,
          loopBounds: { startMeasure: 0, endMeasure: 0 },
        }),
      ),
    ).toBeCloseTo(0, 10);
  });

  it('with the loop armed and the selection AT/AFTER the region end, the loop still wins', () => {
    // GIVEN the loop armed over measures 0-1 ([0, 4) s) and a
    // selection whose onset lands exactly at/after the region end
    // (4.5 s ≥ 4 s):
    // WHEN the start position resolves,
    // THEN the loop wins (NOT the region end — the contract's
    // corrected rule): the transport starts at the region's start:
    expect(
      resolveTransportStartSec(
        source({
          loopEnabled: true,
          loopBounds: { startMeasure: 0, endMeasure: 1 },
        }),
      ),
    ).toBeCloseTo(0, 10);

    // GIVEN a selection exactly AT the region end (m2's first note,
    // onset 0 → 4.0 s) with the region [2, 4):
    // THEN the same rule applies — at/after the end loses to the
    // loop:
    expect(
      resolveTransportStartSec(
        source({
          selection: { measureIndex: 2, noteIndex: 0 },
          loopEnabled: true,
          loopBounds: { startMeasure: 1, endMeasure: 1 },
        }),
      ),
    ).toBeCloseTo(2, 10);
  });

  it('with the loop armed and the selection INSIDE the region, the selection start wins', () => {
    // GIVEN the loop armed over measures 2-3 ([4, 8) s) and a
    // selection in measure 2 (4.5 s — inside):
    // WHEN the start position resolves,
    // THEN the transport starts at the selection (the region merely
    // bounds it):
    expect(
      resolveTransportStartSec(
        source({
          loopEnabled: true,
          loopBounds: { startMeasure: 2, endMeasure: 3 },
        }),
      ),
    ).toBeCloseTo(4.5, 10);
  });

  it('with the loop disarmed the clamp never applies', () => {
    // GIVEN a region that would clamp the selection, but the loop
    // OFF:
    // WHEN the start position resolves,
    // THEN the selection start passes through untouched:
    expect(
      resolveTransportStartSec(
        source({
          loopEnabled: false,
          loopBounds: { startMeasure: 0, endMeasure: 0 },
        }),
      ),
    ).toBeCloseTo(4.5, 10);
  });
});

describe('resolveTransportStartSec — defensive degradations', () => {
  it("with a selection past the track's measures degrades to 0", () => {
    // GIVEN a selection naming measure 5 of a 4-measure song:
    // WHEN the start position resolves,
    // THEN it degrades to the transport start (the store sanitizes
    // selections on structural edits — this is a belt-and-braces
    // path, not a UX path):
    expect(
      resolveTransportStartSec(
        source({ selection: { measureIndex: 5, noteIndex: 0 } }),
      ),
    ).toBe(0);
  });

  it('with an unknown selected track degrades to 0', () => {
    // GIVEN a selection addressing a track that is not in the
    // document:
    // WHEN the start position resolves,
    // THEN it degrades to the transport start:
    expect(
      resolveTransportStartSec(source({ selectedTrackId: 'no-such-track' })),
    ).toBe(0);
  });

  it('with a note index past the measure degrades to 0', () => {
    // GIVEN a selection naming a note that does not exist:
    // WHEN the start position resolves,
    // THEN it degrades to the transport start:
    expect(
      resolveTransportStartSec(
        source({ selection: { measureIndex: 2, noteIndex: 99 } }),
      ),
    ).toBe(0);
  });

  it('with an empty document degrades to 0', () => {
    // GIVEN a document with no tracks and a selection:
    // WHEN the start position resolves,
    // THEN there is nothing to anchor to — the transport start:
    expect(
      resolveTransportStartSec(
        source({ document: buildFixtureDocument({ tracks: [] }) }),
      ),
    ).toBe(0);
  });
});

describe('resolveTransportStartSec — review round pins (Grizzled, b2f1c44)', () => {
  it('a rest selection OUTSIDE the armed loop region loses to the loop (rule 3 owns every resolved start)', () => {
    // GIVEN the rest document with the selection on m1's rest (its t0
    // is 2 s) and the armed loop pinned to m0 (region [0, 2)):
    const document = buildRestDocument();

    // WHEN the start resolves, THEN the rest's t0 falls OUTSIDE the
    // region and rule 3 owns it — the region start wins (the rest
    // branch used to return before the clamp):
    expect(
      resolveTransportStartSec(
        source({
          document,
          selection: { measureIndex: 1, noteIndex: 1 },
          loopEnabled: true,
          loopBounds: { startMeasure: 0, endMeasure: 0 },
        }),
      ),
    ).toBe(0);
  });

  it('compound meter agrees with the timeline event time (the equivalence pin is not 4/4-only)', () => {
    // GIVEN the 6/8 fixture's timeline (the scheduler's truth):
    const document = buildCompoundMeterDocument();
    const timeline = buildTimeline(document, {
      metronomeEnabled: false,
      includedTrackIds: new Set(['g1']),
      activeTrackId: null,
    });
    const event = timeline.events.find(
      (candidate) =>
        candidate.kind === 'note' && Math.abs(candidate.timeSec - 0.75) < 1e-9,
    );

    // THEN the compound note has its event at 0.75 s...
    expect(event).toBeDefined();

    // AND the resolver agrees to the digit in COMPOUND meter too
    // (the drift surface the naive beat reading would open):
    expect(
      resolveTransportStartSec(
        source({ document, selection: { measureIndex: 0, noteIndex: 3 } }),
      ),
    ).toBeCloseTo(event?.timeSec ?? NaN, 10);
  });
});
