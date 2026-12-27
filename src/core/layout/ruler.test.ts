import { describe, expect, it } from 'vitest';
import { computeMeasureRulerTicks, mergeSystemRulerTicks } from './ruler';
import { computeSlotGrid } from './grid';
import type { TimeSignature } from '../model/types';

function ts(numerator: number, denominator: number): TimeSignature {
  return { measureIndex: 0, numerator, denominator };
}

describe('computeMeasureRulerTicks — FR-12.4.2 tick levels', () => {
  it('emits beat / subdivision / slot ticks on a 4/4 grid', () => {
    // GIVEN a 4/4 grid (16 slots, 4 per beat, 2 per subdivision):
    const grid = computeSlotGrid(ts(4, 4));
    // WHEN ticks are computed for a measure at x=0 with 10px slots:
    const ticks = computeMeasureRulerTicks(0, 10, grid, 16);
    // THEN every slot boundary carries a tick:
    expect(ticks).toHaveLength(17); // 0..16 inclusive
    // beat ticks at 0, 40, 80, 120, 160:
    const beatTicks = ticks.filter((t) => t.level === 'beat');
    expect(beatTicks.map((t) => t.x)).toEqual([0, 40, 80, 120, 160]);
    // subdivision (eighth) ticks at every even non-beat slot:
    const subdivTicks = ticks.filter((t) => t.level === 'subdivision');
    expect(subdivTicks.map((t) => t.x)).toEqual([20, 60, 100, 140]);
    // slot ticks at the remaining (odd) slots:
    const slotTicks = ticks.filter((t) => t.level === 'slot');
    expect(slotTicks).toHaveLength(8); // 17 − 5 beats − 4 subdivisions
  });

  it('slot tick count = boundaries that are neither beat nor subdivision', () => {
    const grid = computeSlotGrid(ts(4, 4));
    const ticks = computeMeasureRulerTicks(0, 10, grid, 15); // last slot = 15
    // 16 slots: beats at 0,4,8,12 (4), subdivisions at 2,6,10,14 (4),
    // remaining odd slots = 8 slot ticks.
    expect(ticks.filter((t) => t.level === 'slot')).toHaveLength(8);
  });

  it('has no subdivision level when the beat is the finest division (6/8)', () => {
    const grid = computeSlotGrid(ts(6, 8));
    const ticks = computeMeasureRulerTicks(0, 10, grid, 6);
    // 6 slots + right edge = 7 ticks, all beat level:
    expect(ticks).toHaveLength(7);
    expect(ticks.every((t) => t.level === 'beat')).toBe(true);
  });

  it('omits the right edge when requested (shared with next measure)', () => {
    const grid = computeSlotGrid(ts(4, 4));
    const ticks = computeMeasureRulerTicks(0, 10, grid, 15);
    expect(ticks).toHaveLength(16);
    expect(ticks[ticks.length - 1].x).toBe(150);
  });
});

describe('mergeSystemRulerTicks — ruler reflow with system breaks', () => {
  it('merges shared measure boundaries once, keeping the coarser level', () => {
    // GIVEN two measures whose boundary coincides (x=100):
    const runA = [
      { x: 0, level: 'beat' as const },
      { x: 50, level: 'slot' as const },
      { x: 100, level: 'slot' as const },
    ];
    const runB = [
      { x: 100, level: 'beat' as const },
      { x: 150, level: 'beat' as const },
    ];
    // WHEN merged,
    // THEN the duplicate boundary survives once at the beat level:
    expect(mergeSystemRulerTicks([runA, runB])).toEqual([
      { x: 0, level: 'beat' },
      { x: 50, level: 'slot' },
      { x: 100, level: 'beat' },
      { x: 150, level: 'beat' },
    ]);
  });

  it('reflows with the system: narrower systems produce different tick strips', () => {
    // GIVEN the same document laid out at two widths (the ruler is
    // per-system, so the strip changes with the breaks):
    const grid = computeSlotGrid(ts(4, 4));
    const wideSystem = mergeSystemRulerTicks([
      computeMeasureRulerTicks(0, 10, grid, 15),
      computeMeasureRulerTicks(160, 10, grid, 16),
    ]);
    const narrowSystem = mergeSystemRulerTicks([
      computeMeasureRulerTicks(0, 10, grid, 16),
    ]);
    // THEN the tick x-positions differ (different measure counts):
    expect(wideSystem.map((t) => t.x)).not.toEqual(
      narrowSystem.map((t) => t.x),
    );
    expect(wideSystem.length).toBeGreaterThan(narrowSystem.length);
  });
});
