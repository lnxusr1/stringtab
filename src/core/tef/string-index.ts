/**
 * File↔model string-index mapping (P2.7; shared by the P2.6 import
 * mappers and the serializer).
 *
 * The FILE counts strings 0 = 1st string (top tab line) counting down,
 * drone last (notes §8/§10). The MODEL is low→high by open pitch for
 * non-course instruments and course-ordered for course instruments,
 * drone last. Long strings reverse between the two conventions; the
 * drone does not. The import half (instrument.ts) and the export half
 * (serializer.ts) MUST be exact inverses — both derive from the
 * mappers here so the two directions cannot drift apart.
 */

import type { FrettedInstrumentRef } from '../model/types';

/** Structure knowledge needed to map string indices. */
export interface StringIndexStructure {
  /** Drone string present (banjo): file index = last, model = last. */
  readonly drone: boolean;
  /** Course pairing count (mandolin/banjo); 0 = no courses. */
  readonly courseCount: number;
}

/**
 * Recover the string structure from a model InstrumentRef (the import
 * side stores exactly what the resolver derived: `droneString` when a
 * drone exists, `courses` when course grouping applies).
 */
export function structureFromRef(
  ref: FrettedInstrumentRef,
): StringIndexStructure {
  return {
    drone: ref.droneString !== undefined,
    courseCount: ref.courses ?? 0,
  };
}

/**
 * Map a file-convention string index (0 = top tab line) to the model
 * internal index for a track of the given structure.
 *
 * Non-course: straight reversal. Drone: the drone keeps its last
 * position in both conventions; long strings reverse. Course
 * instruments without a drone: reversal at course granularity —
 * UNVERIFIED for mandolin (no 8-string mandolin in the corpus).
 */
export function tefToInternalMapper(
  stringCount: number,
  structure: StringIndexStructure,
): (tefIndex: number) => number {
  const longCount = structure.drone ? stringCount - 1 : stringCount;
  return (tefIndex: number): number => {
    if (structure.drone && tefIndex === stringCount - 1) {
      return stringCount - 1; // drone: last in both conventions
    }
    if (structure.courseCount > 0 && !structure.drone) {
      // Course-level reversal (unverified for mandolin — see doc).
      return stringCount - 1 - tefIndex;
    }
    return longCount - 1 - tefIndex;
  };
}

/**
 * Exact inverse of {@link tefToInternalMapper}: model internal index →
 * file-convention index. The long-string domain is a reversal in both
 * directions; the drone is a fixed point.
 */
export function internalToTefMapper(
  stringCount: number,
  structure: StringIndexStructure,
): (internalIndex: number) => number {
  const longCount = structure.drone ? stringCount - 1 : stringCount;
  return (internalIndex: number): number => {
    if (structure.drone && internalIndex === stringCount - 1) {
      return stringCount - 1;
    }
    if (structure.courseCount > 0 && !structure.drone) {
      return stringCount - 1 - internalIndex;
    }
    return longCount - 1 - internalIndex;
  };
}
