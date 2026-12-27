/**
 * Playhead geometry mapping (P4.2) — the pure time→space bridge the
 * playback overlay rides on.
 *
 * THE PROBLEM: the transport speaks timeline SECONDS (playback's
 * measure timings); the score speaks LAYOUT GEOMETRY (system/measure
 * x ranges + staff y bands). The playhead must map one onto the
 * other every animation frame WITHOUT re-rendering the score — so
 * the mapping is a pure module: the lookup is built ONCE per
 * layout/document change and every frame only resolves a number
 * against the frozen result (see PlayheadOverlay.tsx).
 *
 * WHY IT LIVES IN render/ (documented judgment call — the task left
 * the home directory open): the mapping's OUTPUT is geometry (content
 * units, the renderer's native language) and its consumers are
 * renderers; the playback side stays pure audio. The time-side input
 * is a STRUCTURAL subset of playback's MeasureTiming
 * (measureIndex/startSec/durationSec), so render/ imports nothing
 * from playback/ — the seam is typed, not imported.
 *
 * CONTRACT:
 *  - buildPlayheadMapping joins the laid-out measures (x range, staff
 *    band, system index) with the measure timings (t0..t1). Measures
 *    with no timing are skipped (defensive — timings cover every
 *    measure of the document, and the layout covers one track's
 *    subset); segments stay ordered by time.
 *  - resolvePlayheadGeometry interpolates x WITHIN the measure whose
 *    [t0, t1) window contains the time and returns that measure's
 *    staff band. A SYSTEM JUMP falls out automatically (the next
 *    segment carries the next system's band), and a LOOP WRAP needs
 *    no special handling: the scheduler hands back wrapped timeline
 *    seconds on a wrap and the mapping follows time like any other
 *    input — the playhead snaps back because the TIME snapped back.
 *  - null = no geometry: an empty mapping, a non-finite time, or a
 *    time PAST the last laid-out measure. That last case is the
 *    short-track edge (the visible track can be shorter than the
 *    document's longest track): the playhead HIDES rather than
 *    freezing at the score's end — honest degradation, the
 *    useSafeLayout posture.
 */

import type { LaidOutDocument } from '../../core/layout/types';

/** One repeat pass window of a measure (P5.11) — the structural
 *  mirror of playback's RepeatVisit (the seam stays typed, not
 *  imported: render/ imports nothing from playback/). */
export interface PlayheadRepeatVisit {
  readonly startSec: number;
  readonly durationSec: number;
}

/** The time-side input — a structural subset of playback's
 *  MeasureTiming (the beat fields are none of the playhead's
 *  business; the structural seam keeps render/ playback-free). */
export interface PlayheadMeasureTiming {
  readonly measureIndex: number;
  /** Measure start on the timeline (seconds, integrated tempo map).
   *  P5.11: the FIRST visit's start when the measure is revisited. */
  readonly startSec: number;
  /** Measure length (seconds) — one visit. */
  readonly durationSec: number;
  /** The measure's repeat visits (P5.11; 06 §P5.11) — ABSENT when
   *  the measure is not revisited (the flat case). When present with
   *  >1 entries, the mapping builds ONE segment PER visit (all
   *  pointing at the measure's box), so the playhead rides the box
   *  on every pass instead of vanishing into the timing gap between
   *  visits (the recorded v1 limitation this removes). */
  readonly visits?: readonly PlayheadRepeatVisit[];
}

/** One laid-out measure joined with its timeline window. */
export interface PlayheadSegment {
  readonly measureIndex: number;
  /* Test bait: the production overlay reads y0/y1 only (review nit —
     kept for the mapping pins' system-jump assertions). */
  readonly systemIndex: number;
  /** Measure box edges in content (viewBox) x units. */
  readonly x0: number;
  readonly x1: number;
  /** The system's staff band (content y units). */
  readonly staffTopY: number;
  readonly staffBottomY: number;
  /** The measure's timeline window (seconds). */
  readonly t0: number;
  readonly t1: number;
}

export interface PlayheadMapping {
  /** Ordered by TIME (P5.11: a repeat's later passes interleave
   *  measures on the time axis, so buildPlayheadMapping stable-sorts
   *  by t0; without repeats layout order IS time order and the sort
   *  is a no-op). */
  readonly segments: readonly PlayheadSegment[];
}

/** The resolved position for one timeline second, in content units —
 *  the caller applies zoom + the score svg's origin offset. */
export interface PlayheadGeometry {
  readonly x: number;
  /** Top/bottom of the CURRENT system's staff band. */
  readonly y0: number;
  readonly y1: number;
  readonly systemIndex: number;
}

export function buildPlayheadMapping(
  layout: LaidOutDocument,
  timings: readonly PlayheadMeasureTiming[],
): PlayheadMapping {
  const timingByMeasure = new Map<number, PlayheadMeasureTiming>();
  for (const timing of timings) {
    timingByMeasure.set(timing.measureIndex, timing);
  }
  const segments: PlayheadSegment[] = [];
  for (const system of layout.systems) {
    for (const measure of system.measures) {
      const timing = timingByMeasure.get(measure.measureIndex);
      if (timing === undefined) {
        continue;
      }
      // P5.11: one segment per repeat visit — a revisited measure's
      // playhead rides its box on EVERY pass (the flat case keeps the
      // single-segment shape exactly). Visits are time-ordered, so
      // the segment list stays time-ordered and the binary search in
      // resolvePlayheadGeometry is untouched.
      const visits =
        timing.visits !== undefined && timing.visits.length > 1
          ? timing.visits
          : [{ startSec: timing.startSec, durationSec: timing.durationSec }];
      for (const visit of visits) {
        segments.push({
          measureIndex: measure.measureIndex,
          systemIndex: system.index,
          x0: measure.x,
          x1: measure.x + measure.width,
          staffTopY: system.staffTopY,
          staffBottomY: system.staffBottomY,
          t0: visit.startSec,
          t1: visit.startSec + visit.durationSec,
        });
      }
    }
  }
  // P5.11: TIME-ORDER the segments — a repeat's later passes interleave
  // measures on the time axis (measure 2's second visit lands AFTER
  // measure 5's first), so construction order (layout order) is not
  // time order and the binary search in resolvePlayheadGeometry needs
  // the sorted invariant. Stable: equal t0 keeps construction order,
  // and a document without repeats is already sorted (no-op).
  segments.sort((a, b) => a.t0 - b.t0);
  return { segments };
}

export function resolvePlayheadGeometry(
  mapping: PlayheadMapping,
  secSec: number,
): PlayheadGeometry | null {
  const { segments } = mapping;
  if (segments.length === 0 || !Number.isFinite(secSec)) {
    return null;
  }
  // The last segment whose t0 is at or before the time (segments are
  // time-ordered; a binary search keeps the per-frame cost logarithmic
  // — honestly irrelevant at score scale, but free correctness for
  // documents with hundreds of measures).
  let low = 0;
  let high = segments.length - 1;
  let index = 0;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (segments[mid].t0 <= secSec) {
      index = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  const segment = segments[index];
  if (secSec >= segment.t1) {
    // Past the segment's window. The segments tile the timeline with
    // no gaps: layout is a contiguous run of measures, and the
    // timings are the EXPANDED repeat visits (P5.11) — each
    // measure's visits tile its own time span and the measures tile
    // the song, so consecutive (t0-sorted) segments hand off exactly.
    // Therefore secSec >= t1 means the time is past the LAST segment —
    // past the laid-out score — and there is no geometry to give:
    // honest null. (A hypothetical timing gap would land here too;
    // null remains the honest answer for a window with no pixels
    // rather than inventing an interpolation across it.)
    return null;
  }
  // A time before the first segment's t0 (unreachable — timings start
  // at 0 and the first laid-out measure is measure 0) degrades to the
  // score's start instead of vanishing: the fraction clamps to 0.
  const spanSec = segment.t1 - segment.t0;
  const fraction = spanSec > 0 ? (secSec - segment.t0) / spanSec : 0;
  const clamped = Math.min(Math.max(fraction, 0), 1);
  return {
    x: segment.x0 + clamped * (segment.x1 - segment.x0),
    y0: segment.staffTopY,
    y1: segment.staffBottomY,
    systemIndex: segment.systemIndex,
  };
}
