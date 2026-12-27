/**
 * Repeat structure math (P5.11; 06 §P5.11 — repeating sections).
 *
 * Pure model-layer helpers shared by the THREE consumers of the
 * repeat markers: the layout engine (barline glyphs), the playback
 * timeline (pass expansion) and the editor store (menu state). Kept
 * dependency-free (model/types only) so every consumer imports the
 * SAME pairing truth — one source, no drift.
 *
 * PAIRING CONTRACT (recorded judgment calls):
 *  - A 'start' marker pairs with the FIRST 'end' marker at its
 *    measure index or later (same-measure end = a one-measure
 *    repeat region — legal). Greedy, in document order.
 *  - Regions do not nest and do not overlap: a second 'start'
 *    opened while one is still open leaves THAT start unpaired (the
 *    open region keeps the next end). Interleaved/unpaired markers
 *    still RENDER (the user placed them — the glyph is honest about
 *    the markup) but never EXPAND in playback. v1 does not pin
 *    nested repeats (05/06 carry no nested-repeat vocabulary); the
 *    clean-room rule refuses to invent semantics for them.
 *  - BOUNDARY CASE (P5.11 follow-up — pinned in repeats.test.ts):
 *    a measure may carry a start AND an end (the carry-both
 *    contract above), so a UI-reachable document can place a start
 *    at the measure where an open region's first end lands
 *    (start@0, end@2, start@2, end@4). The walk does NOT split the
 *    boundary into [0,2]+[2,4]: its start-before-end order at a
 *    shared measure makes start@2 a SECOND start while [0,2] is
 *    still open — the no-nesting rule above swallows it, and end@4
 *    ends up orphaned. The visit sequence therefore visits the
 *    boundary measure TWICE (its own pass + one replay from region
 *    [0,2]), and the second region renders but never expands.
 *    Recorded deliberately: splitting the boundary (end-first when
 *    a region closes at the measure) would re-write the recorded
 *    no-nesting posture for EVERY start-at-end case, and refusing
 *    same-measure start+end outright would break the legal
 *    one-measure region — the greedy walk stands as written.
 *    (Region-level semantics ARE pinned separately: two regions
 *    sharing a boundary measure replay the shared measure once per
 *    region — buildRepeatVisitSequence keeps that invariant.)
 *  - A region with count 1 is notation-only: the barlines render,
 *    playback does not re-visit (the visit sequence is unchanged).
 */

import type { RepeatMarker, RepeatMarkerKind } from './types';

/** The standard repeat: the enclosed section plays TWICE. Absent
 *  count = this (the renderer prints no number — the implicit
 *  default; see the RepeatMarker doc). */
export const DEFAULT_REPEAT_COUNT = 2;

/** The menu vocabulary (06 §P5.11 "1x/2x counts ... where the
 *  vocabulary supports them"): 1x = notation only, 2x = the standard
 *  repeat, 3x/4x = the count digit prints above the end barline.
 *  The MODEL accepts any integer up to {@link MAX_REPEAT_COUNT}
 *  (validate.ts + the command/store boundaries refuse beyond it);
 *  the menu only offers this range. */
export const REPEAT_COUNT_MENU_VOCABULARY: readonly number[] = [1, 2, 3, 4];

/** The model's count CEILING (P5.11 follow-up — the truncation-lie
 *  closure): the serializer's canonical carry encoding gives the
 *  count ONE byte (LE8), so a count beyond 255 would export a
 *  TRUNCATED value (300 rides a byte saying 44). Every entry
 *  boundary refuses beyond it (validate.ts flags; the command
 *  boundary and the store's count action throw); the menu
 *  vocabulary stays 1..4 — the bound is the ENCODING's, not the
 *  vocabulary's. */
export const MAX_REPEAT_COUNT = 255;

/** A paired repeat region — the playback/layout view of the markers. */
export interface RepeatRegion {
  /** 0-based index of the first repeated measure (the start marker). */
  readonly startMeasure: number;
  /** 0-based index of the last repeated measure (the end marker;
   *  >= startMeasure — a one-measure region is legal). */
  readonly endMeasure: number;
  /** Total passes (the end marker's count; DEFAULT_REPEAT_COUNT when
   *  the marker carried none). */
  readonly count: number;
}

/** Kind rank for the canonical order: START before END (0/1). */
function repeatKindRank(kind: RepeatMarkerKind): number {
  return kind === 'start' ? 0 : 1;
}

/**
 * The canonical marker order (ONE comparator for every consumer that
 * orders a marker list — the pairing walk, the store's marker sort
 * and the serializer's carry order): measure index ascending, then
 * kind with START first (the musical order — a region opens before
 * it closes, and the pairing walk needs a same-measure start BEFORE
 * its end, or a one-measure region would pair as two orphans).
 * Exported so the three orders cannot drift apart (the module's
 * whole reason to exist).
 */
export function compareRepeatMarkers(a: RepeatMarker, b: RepeatMarker): number {
  if (a.measureIndex !== b.measureIndex) {
    return a.measureIndex - b.measureIndex;
  }
  return repeatKindRank(a.kind) - repeatKindRank(b.kind);
}

/** The marker at `(measureIndex, kind)`, if any (at most one per
 *  pair by the model contract — the first match wins defensively). */
export function repeatMarkerAt(
  repeats: readonly RepeatMarker[] | undefined,
  measureIndex: number,
  kind: RepeatMarkerKind,
): RepeatMarker | undefined {
  return repeats?.find(
    (marker) => marker.measureIndex === measureIndex && marker.kind === kind,
  );
}

/** The marker at `measureIndex` of EITHER kind (the menu's
 *  "Remove repeat" gate — start and end both count as "a marker
 *  here"). */
export function repeatMarkerOfAnyKindAt(
  repeats: readonly RepeatMarker[] | undefined,
  measureIndex: number,
): RepeatMarker | undefined {
  return repeats?.find((marker) => marker.measureIndex === measureIndex);
}

/**
 * Pair the markers into regions (the contract in the module doc).
 *
 * The walk is order-robust: markers are visited in
 * {@link compareRepeatMarkers} order (measure index, then kind with
 * start before end on a shared measure) regardless of the document's
 * list order (a hand-edited or imported list must not break a legal
 * one-measure region).
 *
 * @param repeats the document's marker list.
 * @param measureCount the document's measure bound — an end/start
 *   marker beyond it can never pair (defensive against a poisoned
 *   document; validate.ts flags the bound separately).
 */
export function pairRepeatMarkers(
  repeats: readonly RepeatMarker[] | undefined,
  measureCount: number,
): readonly RepeatRegion[] {
  if (repeats === undefined || repeats.length === 0 || measureCount <= 0) {
    return [];
  }
  const ordered = [...repeats].sort(compareRepeatMarkers);
  const regions: RepeatRegion[] = [];
  let openStart: RepeatMarker | null = null;
  for (const marker of ordered) {
    if (marker.measureIndex < 0 || marker.measureIndex >= measureCount) {
      continue; // out of bounds — never pairs (validate.ts flags it)
    }
    if (marker.kind === 'start') {
      if (openStart === null) {
        openStart = marker;
      }
      // A second open start while one is open: unpaired (the module
      // doc's no-nesting contract) — it renders, it does not expand.
      continue;
    }
    // kind === 'end'
    if (openStart === null) {
      continue; // an end with nothing open: unpaired, renders only
    }
    if (marker.measureIndex < openStart.measureIndex) {
      continue; // an end BEFORE the open start: unpaired (defensive)
    }
    regions.push({
      startMeasure: openStart.measureIndex,
      endMeasure: marker.measureIndex,
      count: repeatCountOf(marker),
    });
    openStart = null;
  }
  return regions;
}

/** The effective pass count of an end marker (absent = the standard
 *  repeat). Exported for the renderer/menu (the count digit decision
 *  lives with them, the default lives here). */
export function repeatCountOf(marker: RepeatMarker): number {
  const count = marker.count;
  if (count === undefined) {
    return DEFAULT_REPEAT_COUNT;
  }
  return count;
}

/**
 * The measure VISIT sequence: every measure index in playback order,
 * with each paired region's enclosed measures replayed (count − 1)
 * extra times at the point the walk reaches the region's end.
 *
 * count <= 1 contributes no extra passes (notation-only regions).
 * Unpaired markers never reach here (pairing dropped them). The
 * sequence is the timeline's spine: note events, metronome clicks and
 * the duration total all ride it, so ONE walk keeps the three in
 * agreement.
 */
export function buildRepeatVisitSequence(
  measureCount: number,
  regions: readonly RepeatRegion[],
): readonly number[] {
  if (measureCount <= 0) {
    return [];
  }
  // End measure -> the region that closes there (regions do not share
  // an end measure by the pairing contract; a defensive last-wins is
  // harmless for a poisoned list).
  const regionEndingAt = new Map<number, RepeatRegion>();
  for (const region of regions) {
    if (region.count > 1) {
      regionEndingAt.set(region.endMeasure, region);
    }
  }
  const visits: number[] = [];
  for (let measure = 0; measure < measureCount; measure += 1) {
    visits.push(measure);
    const region = regionEndingAt.get(measure);
    if (region === undefined) {
      continue;
    }
    for (let pass = 1; pass < region.count; pass += 1) {
      for (let m = region.startMeasure; m <= region.endMeasure; m += 1) {
        visits.push(m);
      }
    }
  }
  return visits;
}
