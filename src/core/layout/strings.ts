/**
 * String/course line ordering (P1.4; 05 FR-8.2.1–2, 02 §Instrument
 * abstraction, tef-format-notes §8/§10 pins).
 *
 * ⚠ THE CHUNK-1 INVARIANT, ENFORCED HERE: course instruments store
 * course-ordered strings that are NOT monotonic by pitch (mandolin
 * octave preset: [55, 67, 62, 74, ...] — index 1 sits above index 2).
 * Layout is therefore derived from the `courses` grouping and the
 * drone string role ONLY — never from raw index order or raw pitch.
 *
 * Display order (top→bottom tab lines):
 *  - Courses render high→low: the highest course is the top group
 *    (preset `courses` are ordered low→high, so we iterate reversed).
 *  - Within a course, the UPPER string of the pair is on top. The
 *    registry pin guarantees each course lists its lower string first,
 *    so "upper" is a structural property (course[1]), not a pitch
 *    comparison — pitch comparisons would violate the invariant.
 *  - The banjo drone string renders as a normal line at the BOTTOM
 *    (FR-8.2.2 + notes §8 pin: drone = last internal index; banjo
 *    Open G top→bottom = D4 B3 G3 D3 g4).
 *  - Non-course instruments: internal order is low→high by open pitch
 *    (guaranteed, 03), so display order = reversed internal indices
 *    (highest string on top, standard tab convention).
 */

import type { Tuning } from '../model/types';

/** One tab line in display order (top→bottom). */
export interface StringLine {
  /** Internal string index (model `Note.string` space). */
  readonly stringIndex: number;
  /** Banjo drone line (FR-8.2.2): a data property, rendered as a
   *  normal line — distinct treatment was withdrawn in v0.27. */
  readonly isDrone: boolean;
  /** Course index when this string belongs to a course group
   *  (low→high course order); `null` for solo lines. */
  readonly courseIndex: number | null;
  /** Position within the course group, 0 = top of the course; `null`
   *  for solo lines. */
  readonly positionInCourse: number | null;
}

function validateCourseGrouping(
  courses: readonly (readonly number[])[],
  stringCount: number,
  droneStringIndex: number | undefined,
): void {
  const seen = new Set<number>();
  for (const [courseIdx, course] of courses.entries()) {
    if (course.length !== 2) {
      throw new Error(
        `deriveStringLines: course ${courseIdx} must pair exactly two strings, got ${course.length}`,
      );
    }
    for (const stringIndex of course) {
      if (
        !Number.isInteger(stringIndex) ||
        stringIndex < 0 ||
        stringIndex >= stringCount
      ) {
        throw new Error(
          `deriveStringLines: course ${courseIdx} references out-of-range string index ${stringIndex} (tuning has ${stringCount} strings)`,
        );
      }
      if (stringIndex === droneStringIndex) {
        throw new Error(
          `deriveStringLines: drone string ${droneStringIndex} must be excluded from course grouping (FR-8.2.2)`,
        );
      }
      if (seen.has(stringIndex)) {
        throw new Error(
          `deriveStringLines: string index ${stringIndex} appears in more than one course`,
        );
      }
      seen.add(stringIndex);
    }
  }
  // Every non-drone string must be covered by exactly one course.
  for (let stringIndex = 0; stringIndex < stringCount; stringIndex += 1) {
    if (stringIndex !== droneStringIndex && !seen.has(stringIndex)) {
      throw new Error(
        `deriveStringLines: string index ${stringIndex} is not covered by any course`,
      );
    }
  }
}

/**
 * Derive the course grouping for a course-grouped instrument from the
 * counts the model carries (`FrettedInstrumentRef.courses` +
 * `droneString`): consecutive pairing of the non-drone strings in
 * course-ordered storage — [0,1], [2,3], ... — which is exactly the
 * registry pin for mandolin and banjo Open G (each preset lists
 * consecutive pairs).
 *
 * ⚠ KNOWN DEBT (P1 review item 6): `FrettedInstrumentRef` carries
 * only a course COUNT (`courses: number`) — the pairing below is
 * re-derived by the consecutive-pairing assumption, not by data. It
 * holds for the registry presets by luck of their string ordering.
 * Before P2.6 manufactures custom course instruments, the ref must
 * carry explicit pairing (or `buildInstrumentRef` must preserve
 * `preset.courses`) — otherwise a custom instrument whose strings are
 * NOT stored in consecutive pairs silently mis-groups its courses.
 *
 * @throws Error when the string count doesn't fit `courses * 2 + drone`.
 *
 * Custom tunings that deviate from consecutive pairing must pass an
 * explicit grouping via `LayoutOptions.courseGrouping` instead.
 */
export function deriveConsecutiveCourseGrouping(
  stringCount: number,
  courseCount: number,
  droneStringIndex: number | undefined,
): readonly (readonly number[])[] {
  const longStringCount =
    stringCount - (droneStringIndex !== undefined ? 1 : 0);
  if (longStringCount !== courseCount * 2) {
    throw new Error(
      `deriveConsecutiveCourseGrouping: ${stringCount} strings with drone=${droneStringIndex} do not fit ${courseCount} courses of 2`,
    );
  }
  const grouping: number[][] = [];
  for (let course = 0; course < courseCount; course += 1) {
    grouping.push([course * 2, course * 2 + 1]);
  }
  return grouping;
}

/**
 * Build the tab-line list (top→bottom display order) for a tuning.
 *
 * @param tuning The track's tuning (course-ordered for course
 *   instruments — the ordering invariant is why we take `courses`).
 * @param courses Explicit course grouping; absent = every string is a
 *   solo line (display = reversed internal order).
 * @param droneStringIndex Banjo drone (FR-8.2.2); renders last/bottom.
 *
 * @throws Error on invalid groupings (out-of-range, duplicates, drone
 *   inside a course, uncovered strings, non-pair courses).
 */
export function deriveStringLines(
  tuning: Tuning,
  courses?: readonly (readonly number[])[],
  droneStringIndex?: number,
): readonly StringLine[] {
  const stringCount = tuning.strings.length;
  if (
    droneStringIndex !== undefined &&
    (!Number.isInteger(droneStringIndex) ||
      droneStringIndex < 0 ||
      droneStringIndex >= stringCount)
  ) {
    throw new Error(
      `deriveStringLines: droneStringIndex ${droneStringIndex} out of range (tuning has ${stringCount} strings)`,
    );
  }

  const lines: StringLine[] = [];

  if (courses === undefined) {
    // Solo lines: internal order is low→high by pitch (guaranteed for
    // non-course instruments), display is highest-on-top → reversed.
    // A drone without courses (custom tuning) still renders bottom
    // (FR-8.2.2) — it is pulled out of the reversed run.
    const soloIndices: number[] = [];
    for (let stringIndex = 0; stringIndex < stringCount; stringIndex += 1) {
      if (stringIndex !== droneStringIndex) {
        soloIndices.push(stringIndex);
      }
    }
    for (let i = soloIndices.length - 1; i >= 0; i -= 1) {
      const stringIndex = soloIndices[i];
      lines.push({
        stringIndex,
        isDrone: false,
        courseIndex: null,
        positionInCourse: null,
      });
    }
    if (droneStringIndex !== undefined) {
      lines.push({
        stringIndex: droneStringIndex,
        isDrone: true,
        courseIndex: null,
        positionInCourse: null,
      });
    }
    return lines;
  }

  validateCourseGrouping(courses, stringCount, droneStringIndex);

  // Courses high→low; within each course the upper string (course[1],
  // the structural "lower-first" pin's second member) sits on top.
  for (let courseIdx = courses.length - 1; courseIdx >= 0; courseIdx -= 1) {
    const course = courses[courseIdx];
    const [lower, upper] = course;
    lines.push({
      stringIndex: upper,
      isDrone: false,
      courseIndex: courseIdx,
      positionInCourse: 0,
    });
    lines.push({
      stringIndex: lower,
      isDrone: false,
      courseIndex: courseIdx,
      positionInCourse: 1,
    });
  }

  // Drone renders as a normal line at the BOTTOM (FR-8.2.2).
  if (droneStringIndex !== undefined) {
    lines.push({
      stringIndex: droneStringIndex,
      isDrone: true,
      courseIndex: null,
      positionInCourse: null,
    });
  }

  return lines;
}

/**
 * Map internal string index → display line index (0 = top). Rests are
 * handled by the caller (they have no string).
 *
 * @throws Error when a note references an unknown string index.
 */
export function buildStringLineIndexMap(
  stringLines: readonly StringLine[],
): ReadonlyMap<number, number> {
  const map = new Map<number, number>();
  for (const [lineIndex, line] of stringLines.entries()) {
    map.set(line.stringIndex, lineIndex);
  }
  return map;
}
