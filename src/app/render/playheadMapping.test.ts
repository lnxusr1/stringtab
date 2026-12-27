/**
 * Playhead mapping pins (P4.2) — the pure time→space bridge.
 *
 * The fixture is a HAND-BUILT layout (no layout engine in these pins):
 * two systems with distinct staff bands, three measures of 80px each,
 * and 2-second measure timings — every expectation below is exact
 * arithmetic a reader can check by hand.
 *
 * Layout:
 *   system 0 (staff band y 40..80): m0 x 100..180, m1 x 180..260
 *   system 1 (staff band y 140..180): m2 x 100..180
 * Timings: m0 [0, 2), m1 [2, 4), m2 [4, 6) — 2 s per measure.
 */

import { describe, expect, it } from 'vitest';
import type {
  LaidOutDocument,
  LaidOutMeasure,
  LaidOutSystem,
} from '../../core/layout/types';
import {
  buildPlayheadMapping,
  resolvePlayheadGeometry,
  type PlayheadMapping,
  type PlayheadMeasureTiming,
} from './playheadMapping';

function measureOf(
  measureIndex: number,
  x: number,
  width: number,
): LaidOutMeasure {
  return {
    measureIndex,
    x,
    width,
    gridX: x + 4,
    slotWidthPx: 8,
    notes: [],
  };
}

function systemOf(
  index: number,
  measures: readonly LaidOutMeasure[],
  staffTopY: number,
): LaidOutSystem {
  return {
    index,
    isOpening: index === 0,
    measures,
    barLines: [],
    repeatBarLines: [],
    rulerTicks: [],
    chords: [],
    textLines: [],
    textBandHeightPx: 0,
    rulerY: 0,
    chordBandY: 10,
    staffTopY,
    staffBottomY: staffTopY + 40,
    beamZoneTopY: staffTopY + 44,
    beamZoneBottomY: staffTopY + 70,
    bottomY: staffTopY + 70,
  };
}

function buildTwoSystemLayout(): LaidOutDocument {
  return {
    width: 400,
    height: 300,
    stringLines: [],
    measureTimeSignatures: [],
    systems: [
      systemOf(0, [measureOf(0, 100, 80), measureOf(1, 180, 80)], 40),
      systemOf(1, [measureOf(2, 100, 80)], 140),
    ],
  };
}

const TWO_SECOND_TIMINGS: readonly PlayheadMeasureTiming[] = [
  { measureIndex: 0, startSec: 0, durationSec: 2 },
  { measureIndex: 1, startSec: 2, durationSec: 2 },
  { measureIndex: 2, startSec: 4, durationSec: 2 },
];

function buildFixtureMapping(): PlayheadMapping {
  return buildPlayheadMapping(buildTwoSystemLayout(), TWO_SECOND_TIMINGS);
}

describe('buildPlayheadMapping', () => {
  it('joins every laid-out measure with its timing window, in time order', () => {
    // GIVEN the two-system fixture layout + timings:
    const mapping = buildFixtureMapping();

    // THEN every measure became a segment carrying BOTH its x range
    // and its staff band, ordered by time:
    expect(mapping.segments).toHaveLength(3);
    expect(mapping.segments.map((segment) => segment.measureIndex)).toEqual([
      0, 1, 2,
    ]);
    expect(mapping.segments[0]).toMatchObject({
      x0: 100,
      x1: 180,
      staffTopY: 40,
      staffBottomY: 80,
      systemIndex: 0,
      t0: 0,
      t1: 2,
    });
    expect(mapping.segments[2]).toMatchObject({
      x0: 100,
      x1: 180,
      staffTopY: 140,
      staffBottomY: 180,
      systemIndex: 1,
      t0: 4,
      t1: 6,
    });
  });

  it('skips measures whose timing is missing (the defensive seam)', () => {
    // GIVEN a layout with three measures but timings covering only
    // the first two (the visible track ran past the timing table —
    // unreachable in production, pinned as a documented contract):
    const mapping = buildPlayheadMapping(
      buildTwoSystemLayout(),
      TWO_SECOND_TIMINGS.slice(0, 2),
    );

    // THEN only the timed measures became segments:
    expect(mapping.segments.map((segment) => segment.measureIndex)).toEqual([
      0, 1,
    ]);

    // AND a time inside the last timed measure still resolves:
    const geometry = resolvePlayheadGeometry(mapping, 3);
    expect(geometry).not.toBeNull();
    expect(geometry?.x).toBeCloseTo(220);

    // WHILE a time past the last timed measure has no geometry:
    expect(resolvePlayheadGeometry(mapping, 5)).toBeNull();
  });

  it('builds ONE segment per repeat visit so the playhead rides the box on every pass (P5.11)', () => {
    // GIVEN a layout whose measure 1 is revisited by a 2x repeat
    // (the expanded timeline: m0 [0,2), m1 [2,4) + [6,8), m2 [4,6),
    // m3 [8,10) — the visit windows interleave measures on the axis):
    const layout: LaidOutDocument = {
      width: 400,
      height: 300,
      stringLines: [],
      measureTimeSignatures: [],
      systems: [
        systemOf(
          0,
          [
            measureOf(0, 0, 100),
            measureOf(1, 100, 100),
            measureOf(2, 200, 100),
            measureOf(3, 300, 100),
          ],
          40,
        ),
      ],
    };
    const timings: readonly PlayheadMeasureTiming[] = [
      { measureIndex: 0, startSec: 0, durationSec: 2 },
      {
        measureIndex: 1,
        startSec: 2,
        durationSec: 2,
        visits: [
          { startSec: 2, durationSec: 2 },
          { startSec: 6, durationSec: 2 },
        ],
      },
      { measureIndex: 2, startSec: 4, durationSec: 2 },
      { measureIndex: 3, startSec: 8, durationSec: 2 },
    ];

    // WHEN the mapping is built,
    const mapping = buildPlayheadMapping(layout, timings);

    // THEN measure 1 carries TWO segments (one per visit) and the list
    // stays TIME-ordered (the binary search's invariant — m1's second
    // visit lands after m2/m3's first passes on the axis):
    expect(mapping.segments.map((segment) => segment.measureIndex)).toEqual([
      0, 1, 2, 1, 3,
    ]);
    expect(mapping.segments.map((segment) => segment.t0)).toEqual([
      0, 2, 4, 6, 8,
    ]);

    // AND a time inside m1's SECOND visit resolves to m1's box (the
    // playhead rides the measure instead of vanishing into the gap):
    const geometry = resolvePlayheadGeometry(mapping, 7);
    expect(geometry).not.toBeNull();
    expect(geometry?.x).toBeCloseTo(150); // mid-box of measure 1 (100..200)

    // WHILE a time inside m1's FIRST visit still resolves to the same box:
    expect(resolvePlayheadGeometry(mapping, 3)?.x).toBeCloseTo(150);
  });
});

describe('resolvePlayheadGeometry', () => {
  it('interpolates x proportionally inside the current measure', () => {
    // GIVEN the fixture mapping:
    const mapping = buildFixtureMapping();

    // WHEN the time sits at the measure's midpoint (1.0 s of m0's
    // [0, 2)),
    const geometry = resolvePlayheadGeometry(mapping, 1);

    // THEN x lands at the measure box's midpoint and the band is the
    // measure's system staff band:
    expect(geometry).not.toBeNull();
    expect(geometry?.x).toBeCloseTo(140);
    expect(geometry?.y0).toBe(40);
    expect(geometry?.y1).toBe(80);
    expect(geometry?.systemIndex).toBe(0);
  });

  it('sits exactly on the measure edges at the window boundaries', () => {
    // GIVEN the fixture mapping:
    const mapping = buildFixtureMapping();

    // WHEN the time is the very first second,
    // THEN the playhead sits on m0's left edge...
    expect(resolvePlayheadGeometry(mapping, 0)?.x).toBeCloseTo(100);

    // WHEN the time hits m1's start (m0's end — t0 <= sec makes the
    // boundary belong to the NEXT measure, like the scheduler's
    // [passStart, passEnd) passes),
    expect(resolvePlayheadGeometry(mapping, 2)?.x).toBeCloseTo(180);

    // AND a hair before the end approaches the right edge:
    expect(resolvePlayheadGeometry(mapping, 2 - 1e-6)?.x).toBeCloseTo(180, 3);
  });

  it('carries the next system staff band when the time crosses the system break', () => {
    // GIVEN the fixture mapping:
    const mapping = buildFixtureMapping();

    // WHEN the time lands in m2 (system 1),
    const geometry = resolvePlayheadGeometry(mapping, 5);

    // THEN the geometry jumps systems — the x restarts at system 1's
    // measure origin and the band is system 1's (the overlay's
    // "system jump" falls out of the mapping, no special case):
    expect(geometry).not.toBeNull();
    expect(geometry?.x).toBeCloseTo(140);
    expect(geometry?.y0).toBe(140);
    expect(geometry?.y1).toBe(180);
    expect(geometry?.systemIndex).toBe(1);
  });

  it('maps a loop-wrapped time back into the loop region (time-driven, no special case)', () => {
    // GIVEN the fixture mapping and a playhead that reached m2:
    const mapping = buildFixtureMapping();
    expect(resolvePlayheadGeometry(mapping, 5.5)?.systemIndex).toBe(1);

    // WHEN the loop wraps and the scheduler hands back an early
    // timeline second (the playhead "snaps back" because the TIME
    // snapped back — the mapping only ever sees time),
    const geometry = resolvePlayheadGeometry(mapping, 0.5);

    // THEN the geometry is back in m0 on system 0's band:
    expect(geometry).not.toBeNull();
    expect(geometry?.x).toBeCloseTo(120);
    expect(geometry?.y0).toBe(40);
    expect(geometry?.systemIndex).toBe(0);
  });

  it('returns null past the last laid-out measure (the short-track edge)', () => {
    // GIVEN a mapping whose laid-out measures stop at 6 s:
    const mapping = buildFixtureMapping();

    // WHEN the time runs past the last laid-out measure (the visible
    // track shorter than the song — the playhead hides rather than
    // freezing at the score's end),
    // THEN there is no geometry:
    expect(resolvePlayheadGeometry(mapping, 6)).toBeNull();
    expect(resolvePlayheadGeometry(mapping, 9.5)).toBeNull();
  });

  it('returns null for an empty mapping or a non-finite time', () => {
    // GIVEN an empty mapping:
    const empty = buildPlayheadMapping(buildTwoSystemLayout(), []);

    // THEN any time yields no geometry:
    expect(resolvePlayheadGeometry(empty, 1)).toBeNull();

    // GIVEN the fixture mapping,
    const mapping = buildFixtureMapping();

    // WHEN the time is not finite (a poisoned clock read must not
    // produce NaN pixels),
    // THEN there is no geometry:
    expect(resolvePlayheadGeometry(mapping, Number.NaN)).toBeNull();
    expect(
      resolvePlayheadGeometry(mapping, Number.POSITIVE_INFINITY),
    ).toBeNull();
  });

  it('clamps a time before the first segment to the score start (defensive)', () => {
    // GIVEN the fixture mapping and a time before the first measure
    // (unreachable in production — timings start at 0):
    const mapping = buildFixtureMapping();

    // WHEN it is resolved,
    const geometry = resolvePlayheadGeometry(mapping, -0.5);

    // THEN the playhead rests at the score's start instead of
    // vanishing (the fraction clamps to 0):
    expect(geometry).not.toBeNull();
    expect(geometry?.x).toBeCloseTo(100);
  });

  it('handles a zero-duration timing window without NaN (defensive)', () => {
    // GIVEN a timing table whose first measure is degenerate
    // (zero length — unreachable from the tempo map, which only
    // produces positive durations from a positive bpm):
    const mapping = buildPlayheadMapping(buildTwoSystemLayout(), [
      { measureIndex: 0, startSec: 0, durationSec: 0 },
      ...TWO_SECOND_TIMINGS.slice(1),
    ]);

    // WHEN the empty window's own time is resolved,
    // THEN there is no geometry (an empty [t0, t1) window holds no
    // time — honest null, not a division by zero):
    expect(resolvePlayheadGeometry(mapping, 0)).toBeNull();

    // WHEN a following normal measure is resolved,
    // THEN the mapping still produces clean finite pixels:
    expect(resolvePlayheadGeometry(mapping, 3)?.x).toBeCloseTo(220);
  });
});
