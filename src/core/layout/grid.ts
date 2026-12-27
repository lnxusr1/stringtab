/**
 * Slot grid + snap math (P1.4; FR-12.4.1).
 *
 * The grid is fixed per time signature: a measure is divided into an
 * integer number of equal SLOTS (the finest grid division), and every
 * note's position/width is measured in slots. Notes and insertion
 * positions snap to slots (or to a coarser grid level: beat /
 * subdivision — FR-12.4.1 "slots/subdivisions").
 *
 * Slot resolution decision (documented; 05 does not pin it):
 *  - denominator ≤ 4 (simple meters, e.g. 4/4, 3/4, 2/2): slot = 16th
 *    note — matches the TEF pinned decode ("16 sixteenth-note positions
 *    per 4/4 measure", notes §6/§13).
 *  - denominator ≥ 8 (compound meters, e.g. 6/8, 7/8): slot = the
 *    denominator note (an eighth in 6/8) — the beat itself is the
 *    natural finest division there.
 *
 * Dotted and triplet notes produce FRACTIONAL slot widths (dotted
 * quarter in 4/4 = 6 slots; triplet quarter = 16/6). That is deliberate:
 * the grid is exact rational arithmetic (see duration.ts), never
 * integer-forced — snapping is a separate, explicit operation.
 */

import { durationInWholeNotes, type Fraction } from '../model/duration';
import type { NoteDuration } from '../model/duration';
import type { TimeSignature } from '../model/types';

/** Fallback when a document carries no time-signature event covering
 *  the measure (03 does not require one; 4/4 is the editor default —
 *  documented judgment call). */
export const DEFAULT_TIME_SIGNATURE: TimeSignature = {
  measureIndex: 0,
  numerator: 4,
  denominator: 4,
};

/** The resolved grid of one measure. */
export interface SlotGrid {
  readonly numerator: number;
  readonly denominator: number;
  /** Integer number of slots in the measure. */
  readonly slotsPerMeasure: number;
  /** One slot as an exact whole-note fraction. */
  readonly slotWholeNoteFraction: Fraction;
  /** Slots per beat (integer; beat = 1/denominator note). */
  readonly slotsPerBeat: number;
  /** Slots per subdivision (half a beat); 0 when the beat is already
   *  the finest division (e.g. 6/8: slot = beat = eighth). */
  readonly subdivisionSlots: number;
}

function makeFraction(numerator: number, denominator: number): Fraction {
  return { numerator, denominator };
}

/**
 * Resolve the slot grid for one time signature.
 *
 * @throws RangeError on a non-positive numerator or a denominator that
 *   is not a power of two in 2..64 (03 `TimeSignature` contract).
 */
export function computeSlotGrid(timeSignature: TimeSignature): SlotGrid {
  const { numerator, denominator } = timeSignature;
  if (!Number.isInteger(numerator) || numerator < 1) {
    throw new RangeError(
      `computeSlotGrid: numerator must be a positive integer, got ${numerator}`,
    );
  }
  if (
    !Number.isInteger(denominator) ||
    denominator < 2 ||
    denominator > 64 ||
    (denominator & (denominator - 1)) !== 0
  ) {
    throw new RangeError(
      `computeSlotGrid: denominator must be a power of two in 2..64, got ${denominator}`,
    );
  }

  // See the module doc for the resolution decision.
  const slotDenominator = denominator <= 4 ? 16 : denominator;
  const measureWholeNotes = numerator / denominator;
  const slotsPerMeasure = Math.round(measureWholeNotes * slotDenominator);
  // beat = 1/denominator note → slotsPerBeat = slotsPerMeasure/numerator
  // (integer for every valid combination: 16/denom for denom ≤ 4, else 1).
  const beatSlots = slotsPerMeasure / numerator;
  if (!Number.isInteger(beatSlots)) {
    throw new RangeError(
      `computeSlotGrid: time signature ${numerator}/${denominator} does not divide into whole slots per beat`,
    );
  }
  const subdivisionSlots = beatSlots >= 2 ? beatSlots / 2 : 0;

  return {
    numerator,
    denominator,
    slotsPerMeasure,
    slotWholeNoteFraction: makeFraction(1, slotDenominator),
    slotsPerBeat: beatSlots,
    subdivisionSlots,
  };
}

/**
 * Effective per-measure time signatures (03: song-wide events are the
 * single source; the layout engine computes the per-measure value,
 * never stores it). The last event with `measureIndex <= m` wins.
 */
export function resolveMeasureTimeSignatures(
  events: readonly TimeSignature[],
  measureCount: number,
): readonly TimeSignature[] {
  const resolved: TimeSignature[] = [];
  let current = DEFAULT_TIME_SIGNATURE;
  let nextEventIndex = 0;
  const sorted = [...events].sort((a, b) => a.measureIndex - b.measureIndex);
  for (let measure = 0; measure < measureCount; measure += 1) {
    while (
      nextEventIndex < sorted.length &&
      sorted[nextEventIndex].measureIndex <= measure
    ) {
      current = sorted[nextEventIndex];
      nextEventIndex += 1;
    }
    resolved.push(current);
  }
  return resolved;
}

/**
 * Snap a fractional slot offset to the finest grid level (slot
 * boundaries). This is the base snap of FR-12.4.1; the editor (P1.6)
 * composes coarser levels via {@link snapSlotOffsetToLevel} when the
 * user asks for beat/eighth snapping.
 */
export function snapSlotOffsetToSlot(slotOffset: number): number {
  return Math.round(slotOffset);
}

/**
 * Snap a fractional slot offset to the nearest multiple of `levelSlots`
 * (e.g. `grid.slotsPerBeat` for beat snapping, `grid.subdivisionSlots`
 * for eighth snapping).
 *
 * @throws RangeError when `levelSlots` is not a positive integer.
 */
export function snapSlotOffsetToLevel(
  slotOffset: number,
  levelSlots: number,
): number {
  if (!Number.isInteger(levelSlots) || levelSlots < 1) {
    throw new RangeError(
      `snapSlotOffsetToLevel: levelSlots must be a positive integer, got ${levelSlots}`,
    );
  }
  return Math.round(slotOffset / levelSlots) * levelSlots;
}

/**
 * Width of a note/rest in slots on the given grid. Fractional for
 * dotted/triplet values — exact rational math, no drift.
 */
/**
 * The vocabulary duration whose width is EXACTLY `widthSlots`, or null
 * when no base+dots combination lands on that width (placement
 * subdivision needs fragments the notation can actually draw: a
 * 5-slot fragment has no duration, so that subdivision refuses).
 */
const SUBDIVISION_BASES: readonly NoteDuration['base'][] = [
  'whole',
  'half',
  'quarter',
  'eighth',
  'sixteenth',
];

/**
 * The LARGEST representable note duration whose width is ≤
 * `widthSlots` (owner Option A: derived timings that are not standard
 * note values clamp down and the residue becomes an explicit rest —
 * the notation stays legal). Candidates: whole…16th with 0/1 dots.
 */
export function largestRepresentableUnder(
  widthSlots: number,
  grid: SlotGrid,
): NoteDuration {
  let best: NoteDuration | null = null;
  let bestWidth = 0;
  for (const base of SUBDIVISION_BASES) {
    for (const dots of [0, 1] as const) {
      const candidate: NoteDuration = { base, dots, triplet: false };
      const width = noteWidthInSlots(candidate, grid);
      if (width <= widthSlots + 1e-6 && width > bestWidth) {
        best = candidate;
        bestWidth = width;
      }
    }
  }
  return best ?? { base: 'sixteenth', dots: 0, triplet: false };
}

export function durationForWidth(
  widthSlots: number,
  grid: SlotGrid,
): NoteDuration | null {
  for (const base of SUBDIVISION_BASES) {
    for (const dots of [0, 1] as const) {
      const candidate: NoteDuration = { base, dots, triplet: false };
      if (Math.abs(noteWidthInSlots(candidate, grid) - widthSlots) < 1e-6) {
        return candidate;
      }
    }
  }
  return null;
}

export function noteWidthInSlots(
  duration: NoteDuration,
  grid: SlotGrid,
): number {
  const wholeNotes = durationInWholeNotes(duration);
  const slotWholeNotes =
    grid.slotWholeNoteFraction.numerator /
    grid.slotWholeNoteFraction.denominator;
  return wholeNotes / slotWholeNotes;
}

/**
 * Chord-grid positions per measure (P3.3; FR-11.1 beat positions).
 *
 * The chord position unit is the SIXTEENTH note (the TEF v3 native
 * grid — notes §6 pin: 16 positions per 4/4, time-signature scaled).
 * It differs from the note SLOT grid in compound meters: a 6/8 slot is
 * an eighth (6 slots per measure) while the chord grid counts
 * sixteenths (12). Mirrors core/tef/position.ts positionsPerMeasure —
 * the tef module is not imported by layout, so the one-line formula
 * is duplicated here with the cross-reference (validate.ts carries
 * its own documented copy for the dependency-free model layer).
 */
export function chordGridPositionsPerMeasure(
  timeSignature: TimeSignature,
): number {
  return Math.max(
    1,
    Math.trunc((16 * timeSignature.numerator) / timeSignature.denominator),
  );
}

/**
 * Convert a slot-grid offset to the chord position grid (P3.3).
 *
 * The ratio is 1 (simple meters: slot = sixteenth) or 2 (compound
 * meters: slot = the denominator note = two sixteenths) — integral by
 * construction, so the conversion never loses precision.
 */
export function slotOffsetToChordPosition(
  slotOffset: number,
  timeSignature: TimeSignature,
): number {
  const grid = computeSlotGrid(timeSignature);
  return (
    slotOffset *
    (chordGridPositionsPerMeasure(timeSignature) / grid.slotsPerMeasure)
  );
}
