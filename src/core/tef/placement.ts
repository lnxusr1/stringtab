/**
 * Duration-driven note placement for TEF export (P2.7 serializer).
 *
 * The core model is position-free within a measure: a voice is an
 * ordered note sequence and placement is duration-driven (document-
 * builder module doc; P1.4 layout contract). Export therefore has to
 * RE-DERIVE the v3 sixteenth-grid positions: notes are placed in voice
 * order, each starting where the previous one's duration ended, on the
 * measure's grid (16 positions per 4/4, time-signature scaled — notes
 * §6 pin).
 *
 * Triplets make cumulative positions fractional; the grid itself is
 * integer, so the start position is the FLOOR of the exact rational
 * cumulative. Ordering survives that: cumulative placement is monotonic
 * along the voice, so the re-import's (position, fileOrder) sort
 * reproduces the voice order exactly (document-builder doc).
 *
 * Hard guards (TefSerializeError — the format cannot carry these):
 * - a location that overflows the signed-32-bit location field;
 * - a malformed note duration (M1, P3.5 review: the model guard's
 *   RangeError — the opaque-JSON contract can store ANY shape; see
 *   the catch in placeMeasureNotes).
 *
 * And one documented degradation: source files may carry OVERLAPPING
 * notes in one voice (WhenTheRoll m4: 8 notes totaling 24 sixteenths in
 * a 16-position measure). The position-free model cannot represent the
 * overlap, so duration-driven packing can run past the measure grid —
 * overflowing start positions are CLAMPED to the last grid position.
 * Order is preserved (the re-import's (position, fileOrder) sort keeps
 * the voice order), the model round-trips, and the serializer reports
 * the clamp count. The app's own layout (P1.4, duration-driven) has the
 * same semantics — this is the model's contract, not a serializer bug.
 */

import { durationAsWholeNoteFraction } from '../model/duration';
import type { Note } from '../model/types';
import { encodeV3Location, positionsPerMeasure } from './position';
import { TefSerializeError } from './types';

/** One placed note: everything the component-record writer needs. */
export interface PlacedNote {
  readonly note: Note;
  /** Integer sixteenth-grid position within the measure. */
  readonly position: number;
  /** Global string index (spans tracks; 0 = track 0's first string). */
  readonly stringGlobal: number;
  /** Encoded v3 location (LE32 component field). */
  readonly location: number;
}

/** Exact rational cumulative position (whole-note fractions). */
interface Rational {
  readonly numerator: number;
  readonly denominator: number;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function addRationals(a: Rational, b: Rational): Rational {
  const numerator = a.numerator * b.denominator + b.numerator * a.denominator;
  const denominator = a.denominator * b.denominator;
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

export interface PlaceMeasureNotesResult {
  readonly placed: PlacedNote[];
  /** Notes whose packed start position had to be clamped to the last
   *  grid position (overlapping source notes — see module doc). */
  readonly clampedNoteCount: number;
}

export interface PlaceMeasureNotesParams {
  /** The measure's voice, in order. */
  readonly notes: readonly Note[];
  /** Measure index (diagnostics only). */
  readonly measureIndex: number;
  /** Track index (diagnostics only). */
  readonly trackIndex: number;
  /** Grid size: positions per measure for the measure's signature. */
  readonly positionsPerMeasureValue: number;
  /** Slot-grid size: slots per measure for the measure's signature —
   *  the model's onset units (the layout/grid.ts resolution). Onsets
   *  are SLOT units; wire positions are v3 grid units — the two differ
   *  in denominator-8 compound meters (a 6/8 slot is an eighth = two
   *  sixteenths). */
  readonly slotsPerMeasureValue: number;
  /** Sum of the preceding measures' whole-measure location sizes. */
  readonly measureWholeStart: number;
  /** Total string count across all tracks (location grid factor). */
  readonly totalStringCount: number;
  /** Model internal string index → global string index. */
  readonly stringGlobalOf: (internalIndex: number) => number;
}

/** Onset slot → v3 wire position. The grids differ by the meter's
 *  slot-to-sixteenth ratio (1 for simple meters and denominator-16,
 *  2 for denominator-8 compound — integral by construction, so the
 *  conversion is exact wherever the import's onset derivation is).
 *  Round() keeps the inverse of the builder's floor rescale for the
 *  pathological fractional-ratio meters (no corpus instance). */
function onsetToWirePosition(
  onset: number,
  positionsPerMeasureValue: number,
  slotsPerMeasureValue: number,
): number {
  return Math.round((onset * positionsPerMeasureValue) / slotsPerMeasureValue);
}

/**
 * Place one measure's voice on the v3 grid, in voice order.
 *
 * @throws TefSerializeError when the encoded location leaves the
 *   signed-32-bit range.
 */
export function placeMeasureNotes(
  params: PlaceMeasureNotesParams,
): PlaceMeasureNotesResult {
  const placed: PlacedNote[] = [];
  let cumulative: Rational = { numerator: 0, denominator: 1 };
  let clampedNoteCount = 0;
  // Chord runs (owner directive): a chordMember note is a SIMULTANEOUS
  // string — it reuses its run leader's position and does NOT advance
  // the cumulative cursor (the layout cursor mirrors this). A leading
  // member with no leader before it places like an onset.
  let leaderPosition: number | null = null;
  for (const note of params.notes) {
    const isMember = note.chordMember === true;
    // ONSET model: an absolute onset IS the wire position (v3/v2
    // components are positioned) — rescaled from slot units onto the
    // v3 grid (see onsetToWirePosition); legacy documents without
    // onsets keep the duration-driven cumulative floor.
    const rawPosition =
      note.onset !== undefined
        ? onsetToWirePosition(
            note.onset,
            params.positionsPerMeasureValue,
            params.slotsPerMeasureValue,
          )
        : isMember && leaderPosition !== null
          ? leaderPosition
          : Math.floor(
              (cumulative.numerator * params.positionsPerMeasureValue) /
                cumulative.denominator,
            );
    // Overlapping source notes: clamp overflowing starts to the last
    // grid position (module doc — order survives via the fileOrder
    // tiebreak on re-import).
    const position = Math.min(rawPosition, params.positionsPerMeasureValue - 1);
    if (rawPosition > position && !isMember) {
      clampedNoteCount++;
    }
    if (!isMember) {
      leaderPosition = position;
    }
    // Rests ignore their string field in the MODEL (the parser hands
    // them string 0 regardless, §13 uniform behavior) — but the file's
    // string field still carries the TRACK routing: the decoder splits
    // stringGlobal across tracks by string count, so a rest on track 2
    // must encode track 2's string space or it lands on track 0. The
    // mapped local index of the (ignored) model string is used.
    const stringGlobal = params.stringGlobalOf(note.string);
    const location = encodeV3Location(
      params.measureWholeStart,
      position,
      stringGlobal,
      params.totalStringCount,
    );
    if (location > 0x7fffffff) {
      throw new TefSerializeError(
        `track ${params.trackIndex}, measure ${params.measureIndex}: ` +
          `component location ${location} overflows the signed 32-bit ` +
          `location field (too many measures/strings)`,
      );
    }
    placed.push({ note, position, stringGlobal, location });
    if (isMember) {
      continue; // simultaneous string: the cursor does not advance
    }
    try {
      cumulative = addRationals(
        cumulative,
        durationAsWholeNoteFraction(note.duration),
      );
    } catch (error) {
      // M1 (P3.5 review): the model guard refuses malformed stored
      // durations (the opaque-JSON contract can store ANY shape — a
      // bare number reaches the serializer via the server viewer).
      // The RangeError becomes a NAMED serializer refusal (CLI
      // stderr + exit 1 → the PHP bridge's logged 500) — never
      // "Maximum call stack size exceeded". No overflow guard is
      // needed for the rational product itself: every duration
      // denominator divides 768 (2^8·3), the reduced cumulative
      // divides that too, and the guard above guarantees finite
      // inputs — gcd() cannot meet non-finite values here.
      if (error instanceof RangeError) {
        throw new TefSerializeError(
          `track ${params.trackIndex}, measure ${params.measureIndex}: ` +
            `${error.message}`,
          { cause: error },
        );
      }
      throw error;
    }
  }
  return { placed, clampedNoteCount };
}

/**
 * Whole-measure location size for one measure: the decoder subtracts
 * these sequentially (32 × totalStringCount × positions per measure).
 */
export function v3MeasureWholeSize(
  numerator: number,
  denominator: number,
  totalStringCount: number,
): number {
  return 32 * totalStringCount * positionsPerMeasure(numerator, denominator);
}
