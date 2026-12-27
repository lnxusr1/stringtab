/**
 * Position decoding for both TEF dialect families (P2.6; notes §10/§12).
 *
 * v3 (Family A): location is a packed LE32 —
 *   measure → position-in-measure (sixteenth grid) → string.
 * Constants (notes §6/§10, owner-verified): 8 location units per string
 * slot, 32 units per position per string, 16 positions per 4/4 measure
 * (time-signature scaled). The global string index spans ALL tracks
 * (0 = first track's first string = top tab line); the per-track local
 * index falls out of the track split below.
 *
 * Measure-boundary normalization (notes §10 edge case + task decision):
 * a component exactly at a measure boundary belongs to the FOLLOWING
 * measure at position 0 — not the previous measure at its out-of-range
 * end position. The ported reader logic keeps the measure index
 * unincremented there (`loc - wholeMeasure <= 0` — still the case at
 * upstream ba2ceff, re-verified 2026-12-21), so the reference reader
 * does NOT normalize; the normalization is our task decision, justified
 * by the owner having entered gt-stringmap rec1 as measure 2 beat 1.
 * rec1 (location 3072) decodes to measure 1, position 0.
 *
 * v2 (Family B): 6-byte components carry a two-byte location with a
 * legacy epoch accumulator (`mData`): the writer's measure field can
 * overflow a byte, and the reader adds 256-epochs until the decoded
 * measure stops going backwards. Replicated verbatim — it is the only
 * documented behavior and every corpus file decodes sanely with it
 * (max note measure == measureCount - 1 across all 12 Family B files,
 * including the 206-measure one).
 */

/** Location units per string slot (v3). */
const VALUE_PER_STRING = 8;
/** Location units per position per string, times the string count (v3). */
const VALUE_PER_POSITION_FACTOR = 32;
/** Sixteenth-note positions per 4/4 measure (v3; notes §6 pin). */
const MAX_POSITIONS_IN_FOUR_FOUR = 16;

export interface DecodedPosition {
  readonly measure: number;
  /** v3: sixteenth-grid position; v2: native-grid position (finer —
   *  256 units per 4/4 measure; ordering is identical, the model is
   *  position-free within a measure anyway). */
  readonly position: number;
  /** Global string index (spans tracks; 0 = top tab line of track 0). */
  readonly stringGlobal: number;
}

/** Positions per measure for a time signature (v3 grid; never 0). */
export function positionsPerMeasure(
  numerator: number,
  denominator: number,
): number {
  const scaled = Math.trunc(
    (MAX_POSITIONS_IN_FOUR_FOUR * numerator) / denominator,
  );
  // Pathological time signatures (num/den < 1/16) would scale to 0 and
  // divide by zero downstream; the reference truncates without a floor.
  // We floor at 1 so a corrupt time signature degrades into a degenerate
  // but terminating decode instead of an infinite loop.
  return Math.max(1, scaled);
}

/**
 * Slots per measure for a time signature (the model's ONSET grid —
 * the measure grid layout/grid.ts computes for placement).
 *
 * Slot resolution (mirrors layout/grid.ts computeSlotGrid — the
 * one-line formula is duplicated here with the cross-reference, the
 * house convention for the tef/layout boundary, see grid.ts's
 * chordGridPositionsPerMeasure doc): denominator ≤ 4 → slot = 16th;
 * denominator ≥ 8 → slot = the denominator note. Every valid power-of-
 * two denominator divides exactly in binary floating point, so the
 * round() never rounds anything real.
 */
export function slotsPerMeasure(
  numerator: number,
  denominator: number,
): number {
  const slotDenominator = denominator <= 4 ? 16 : denominator;
  return Math.max(1, Math.round((numerator / denominator) * slotDenominator));
}

/**
 * Decode one v3 component location against the per-measure time
 * signatures.
 *
 * @returns `null` when the location lands at or past the last measure
 *   (corrupt for a positioned component — the caller reports IR-3 with
 *   the byte offset).
 */
export function decodeV3Position(
  location: number,
  measures: readonly { numerator: number; denominator: number }[],
  totalStringCount: number,
): DecodedPosition | null {
  let loc = location;
  let measure = 0;
  const valuePerPosition = VALUE_PER_POSITION_FACTOR * totalStringCount;

  for (let i = 0; i < measures.length; i++) {
    const whole =
      valuePerPosition *
      positionsPerMeasure(measures[i].numerator, measures[i].denominator);
    // Strict <: boundary components roll into the next measure at
    // position 0 (notes §10 edge case; see module doc).
    if (loc < whole) {
      const position = Math.floor(loc / valuePerPosition);
      const remainder = loc % valuePerPosition;
      return {
        measure,
        position,
        stringGlobal: Math.floor(remainder / VALUE_PER_STRING),
      };
    }
    loc -= whole;
    measure += 1;
  }
  return null;
}

/**
 * Encode one v3 component location — the exact inverse of the position
 * arithmetic in {@link decodeV3Position} (P2.7 serializer).
 *
 * @param measureWholeStart sum of the preceding measures' whole-measure
 *   location sizes (`32 × totalStringCount × positionsPerMeasure` per
 *   measure, each against ITS OWN time signature — the decoder subtracts
 *   them sequentially).
 * @param position sixteenth-grid position within the measure (must be <
 *   the measure's positionsPerMeasure; the caller guards — a boundary
 *   position here would decode into the FOLLOWING measure, notes §10).
 * @param stringGlobal global string index (0 = track 0's first string).
 */
export function encodeV3Location(
  measureWholeStart: number,
  position: number,
  stringGlobal: number,
  totalStringCount: number,
): number {
  return (
    measureWholeStart +
    position * VALUE_PER_POSITION_FACTOR * totalStringCount +
    stringGlobal * VALUE_PER_STRING
  );
}

/**
 * v2 native grid size for a time signature: 256 units per 4/4 measure,
 * scaled by numerator/denominator (truncated, as the reference does).
 */
export function v2TsSize(numerator: number, denominator: number): number {
  return Math.trunc((256 * numerator) / denominator);
}

/**
 * Decode one v2 component location (the `mData` epoch accumulator lives
 * in the caller — it carries across components).
 *
 * @returns `null` when the measure index runs past the song's measure
 *   count (corrupt — the caller reports IR-3).
 */
export function decodeV2Position(
  lowByte: number,
  highByte: number,
  state: { mData: number; previousMeasure: number },
  tsSize: number,
  totalStringCount: number,
  measureCount: number,
): DecodedPosition | null {
  let location = lowByte + 256 * (state.mData + highByte);
  const measureOf = (loc: number): number =>
    Math.floor(loc / (tsSize * totalStringCount));
  if (measureOf(location) < state.previousMeasure) {
    state.mData += 256;
    location = lowByte + 256 * (state.mData + highByte);
  }
  const measure = measureOf(location);
  if (measure >= measureCount) {
    return null;
  }
  state.previousMeasure = measure;
  return {
    measure,
    position: location % tsSize,
    stringGlobal: Math.floor(location / tsSize) % totalStringCount,
  };
}

/**
 * Split a global string index into (trackIndex, localStringIndex) by
 * walking the track string counts — the global index space spans tracks
 * in file order (notes §12: "stringInMeasure spans tracks by
 * stringCount"; exercised by the multi-track corpus files, pinned here
 * per the §12 residual asking for an explicit unit test).
 *
 * @returns `null` when the index falls past the last track (cannot
 *   happen for v3 by construction — the index is bounded by
 *   4 × totalStringCount — but v2 header/track inconsistencies can
 *   produce it; the caller reports IR-3).
 */
export function splitStringAcrossTracks(
  stringGlobal: number,
  tracks: readonly { stringCount: number }[],
): { trackIndex: number; stringLocal: number } | null {
  let remaining = stringGlobal;
  for (let i = 0; i < tracks.length; i++) {
    if (remaining - tracks[i].stringCount < 0) {
      return { trackIndex: i, stringLocal: remaining };
    }
    remaining -= tracks[i].stringCount;
  }
  return null;
}
