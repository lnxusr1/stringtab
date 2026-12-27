import { describe, expect, it } from 'vitest';
import {
  buildStringLineIndexMap,
  deriveConsecutiveCourseGrouping,
  deriveStringLines,
} from './strings';
import { banjoInstrument } from '../instruments/banjo';
import { guitarInstrument } from '../instruments/guitar';
import { mandolinInstrument } from '../instruments/mandolin';
import type { Tuning } from '../model/types';

function tuning(strings: readonly number[]): Tuning {
  return { strings };
}

describe('deriveStringLines — non-course instruments (solo lines)', () => {
  it('orders guitar lines high→low top→bottom (internal is low→high)', () => {
    // GIVEN guitar Standard E (internal 0=E2 low … 5=E4 high):
    const guitar = guitarInstrument.presets[0];
    // WHEN lines are derived,
    // THEN the top line is the high E (internal 5) down to low E (0):
    const lines = deriveStringLines(guitar.tuning);
    expect(lines.map((line) => line.stringIndex)).toEqual([5, 4, 3, 2, 1, 0]);
    expect(lines.every((line) => line.courseIndex === null)).toBe(true);
    expect(lines.every((line) => !line.isDrone)).toBe(true);
  });

  it('places a drone-less course-less tuning in reversed internal order', () => {
    const lines = deriveStringLines(tuning([40, 47, 52, 59]));
    expect(lines.map((line) => line.stringIndex)).toEqual([3, 2, 1, 0]);
  });

  it('pulls a drone (without courses) out of the reversed run to the bottom', () => {
    // Custom tuning: 3 solo strings + drone at index 3:
    const lines = deriveStringLines(tuning([40, 45, 50, 62]), undefined, 3);
    expect(lines.map((line) => line.stringIndex)).toEqual([2, 1, 0, 3]);
    expect(lines[3].isDrone).toBe(true);
  });
});

describe('deriveStringLines — banjo Open G (drone pin, FR-8.2.2)', () => {
  const preset = banjoInstrument.presets.find((p) => p.id === 'open-g')!;

  it('orders top→bottom as D4 B3 G3 D3 g4 (drone last/bottom)', () => {
    // GIVEN banjo Open G: courses [[0,1],[2,3]], drone = index 4:
    // WHEN lines are derived,
    // THEN the pinned display order holds — the task's ground truth:
    const lines = deriveStringLines(
      preset.tuning,
      preset.courses,
      preset.droneStringIndex,
    );
    expect(lines.map((line) => line.stringIndex)).toEqual([3, 2, 1, 0, 4]);
    expect(lines.map((line) => line.isDrone)).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it('groups long strings into courses; the drone stays solo', () => {
    const lines = deriveStringLines(
      preset.tuning,
      preset.courses,
      preset.droneStringIndex,
    );
    // Course 1 (2nd+1st string: B3, D4) renders on top:
    expect(lines[0]).toMatchObject({
      stringIndex: 3,
      courseIndex: 1,
      positionInCourse: 0,
    });
    expect(lines[1]).toMatchObject({
      stringIndex: 2,
      courseIndex: 1,
      positionInCourse: 1,
    });
    // Course 0 (4th+3rd string: D3, G3):
    expect(lines[2]).toMatchObject({
      stringIndex: 1,
      courseIndex: 0,
      positionInCourse: 0,
    });
    expect(lines[3]).toMatchObject({
      stringIndex: 0,
      courseIndex: 0,
      positionInCourse: 1,
    });
    // Drone: bottom, no course:
    expect(lines[4]).toMatchObject({
      stringIndex: 4,
      isDrone: true,
      courseIndex: null,
    });
  });

  it('rejects a drone that is a course member', () => {
    expect(() =>
      deriveStringLines(
        preset.tuning,
        [
          [0, 1],
          [2, 4],
        ],
        4,
      ),
    ).toThrow(/drone string 4 must be excluded/);
  });
});

describe('deriveStringLines — mandolin courses (FR-8.2.1)', () => {
  it('orders standard GDAE courses high→low, upper string on top within a course', () => {
    // GIVEN mandolin Standard GDAE (unison pairs, course-ordered):
    const preset = mandolinInstrument.presets[0];
    // WHEN lines are derived,
    // THEN courses render high→low and each course's upper string
    // (course[1] — the structural pin, NOT a pitch comparison) is top:
    const lines = deriveStringLines(preset.tuning, preset.courses);
    expect(lines.map((line) => line.stringIndex)).toEqual([
      7, 6, 5, 4, 3, 2, 1, 0,
    ]);
  });

  it('never assumes pitch monotonicity — octave preset keeps course structure', () => {
    // GIVEN the octave preset (strings NOT monotonic: index 1 G4 > index 2 D4):
    const preset = mandolinInstrument.presets.find(
      (p) => p.id === 'octave-gdae',
    )!;
    expect(preset.tuning.strings[1]).toBeGreaterThan(preset.tuning.strings[2]);
    // WHEN lines are derived,
    // THEN the grouping still follows `courses`, not pitch order:
    const lines = deriveStringLines(preset.tuning, preset.courses);
    expect(lines.map((line) => line.stringIndex)).toEqual([
      7, 6, 5, 4, 3, 2, 1, 0,
    ]);
    // Course 3 (E pair) on top, course 0 (G pair) at the bottom:
    expect(lines[0].courseIndex).toBe(3);
    expect(lines[lines.length - 1].courseIndex).toBe(0);
  });
});

describe('deriveStringLines — validation', () => {
  const badTuning = tuning([40, 45, 50, 55, 59, 64]);

  it('rejects out-of-range course members', () => {
    expect(() =>
      deriveStringLines(badTuning, [
        [0, 99],
        [2, 3],
        [4, 5],
      ]),
    ).toThrow(/out-of-range string index 99/);
  });

  it('rejects duplicate membership', () => {
    expect(() =>
      deriveStringLines(badTuning, [
        [0, 1],
        [1, 2],
        [3, 4],
        [4, 5],
      ]),
    ).toThrow(/more than one course/);
  });

  it('rejects uncovered strings', () => {
    // 6-string tuning but courses only cover indices 0..3:
    expect(() =>
      deriveStringLines(badTuning, [
        [0, 1],
        [2, 3],
      ]),
    ).toThrow(/not covered by any course/);
  });

  it('rejects non-pair courses', () => {
    expect(() =>
      deriveStringLines(badTuning, [
        [0, 1, 2],
        [3, 4],
        [4, 5],
      ]),
    ).toThrow(/must pair exactly two strings/);
  });

  it('rejects an out-of-range drone index', () => {
    expect(() => deriveStringLines(badTuning, undefined, 6)).toThrow(
      /out of range/,
    );
  });
});

describe('deriveConsecutiveCourseGrouping — model-count → grouping derivation', () => {
  it('pairs non-drone strings consecutively (banjo Open G shape)', () => {
    expect(deriveConsecutiveCourseGrouping(5, 2, 4)).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });

  it('pairs all strings when there is no drone (mandolin shape)', () => {
    expect(deriveConsecutiveCourseGrouping(8, 4, undefined)).toEqual([
      [0, 1],
      [2, 3],
      [4, 5],
      [6, 7],
    ]);
  });

  it('rejects counts that do not fit courses of two', () => {
    expect(() => deriveConsecutiveCourseGrouping(5, 2, undefined)).toThrow(
      /do not fit 2 courses/,
    );
  });
});

describe('buildStringLineIndexMap', () => {
  it('maps internal string index → display line index', () => {
    // GIVEN banjo Open G display order [3, 2, 1, 0, 4]:
    const lines = deriveStringLines(
      banjoInstrument.presets[0].tuning,
      banjoInstrument.presets[0].courses,
      4,
    );
    const map = buildStringLineIndexMap(lines);
    expect(map.get(3)).toBe(0); // D4 top line
    expect(map.get(0)).toBe(3); // D3 fourth line
    expect(map.get(4)).toBe(4); // drone bottom line
  });
});
