import { describe, expect, it } from 'vitest';
import { breakMeasuresIntoSystems } from './lineBreaking';

describe('breakMeasuresIntoSystems — FR-3.4.1 measure→system line-breaking', () => {
  it('packs measures greedily up to the system width', () => {
    // GIVEN 5 measures of 100px each and a 250px system:
    // WHEN packed,
    // THEN systems hold 2 measures (200 ≤ 250; a third would exceed):
    expect(breakMeasuresIntoSystems([100, 100, 100, 100, 100], 250)).toEqual([
      [0, 1],
      [2, 3],
      [4],
    ]);
  });

  it('never splits a measure across systems (atomic measures)', () => {
    // A measure exactly the system width fills a system alone:
    expect(breakMeasuresIntoSystems([250, 250], 250)).toEqual([[0], [1]]);
  });

  it('gives an over-wide measure a system to itself', () => {
    // GIVEN one measure wider than the system:
    // WHEN packed with normal measures around it,
    // THEN it gets its own system and neighbours do not join it:
    expect(breakMeasuresIntoSystems([100, 500, 100, 100], 250)).toEqual([
      [0],
      [1],
      [2, 3],
    ]);
  });

  it('keeps every measure exactly once, in order', () => {
    const widths = [80, 120, 90, 110, 100, 95];
    const systems = breakMeasuresIntoSystems(widths, 260);
    const flat = systems.flat();
    expect(flat).toEqual([0, 1, 2, 3, 4, 5]);
    expect(systems.length).toBeGreaterThan(1);
  });

  it('rejects non-positive inputs', () => {
    expect(() => breakMeasuresIntoSystems([100], 0)).toThrow(RangeError);
    expect(() => breakMeasuresIntoSystems([0], 100)).toThrow(RangeError);
    expect(() => breakMeasuresIntoSystems([-5], 100)).toThrow(RangeError);
  });
});
