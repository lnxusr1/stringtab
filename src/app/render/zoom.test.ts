import { describe, expect, it } from 'vitest';
import { computeZoomedSize } from './zoom';

describe('computeZoomedSize — P1.5 zoom strategy (scale, not re-layout)', () => {
  const layout = { width: 1000, height: 400 };

  it('scales width/height and keeps the base viewBox (FR-3.4.3)', () => {
    // GIVEN a 1000×400 layout at 2× zoom:
    // WHEN the zoomed size is computed,
    // THEN the rendered box doubles while the viewBox stays at base
    // scale — uniform scaling, layout untouched:
    const size = computeZoomedSize(layout, 2);
    expect(size.width).toBe(2000);
    expect(size.height).toBe(800);
    expect(size.viewBox).toBe('0 0 1000 400');
  });

  it('is the identity at zoom 1', () => {
    const size = computeZoomedSize(layout, 1);
    expect(size.width).toBe(1000);
    expect(size.height).toBe(400);
  });

  it('rejects non-positive or non-finite zoom', () => {
    expect(() => computeZoomedSize(layout, 0)).toThrow(RangeError);
    expect(() => computeZoomedSize(layout, -1)).toThrow(RangeError);
    expect(() => computeZoomedSize(layout, NaN)).toThrow(RangeError);
    expect(() => computeZoomedSize(layout, Infinity)).toThrow(RangeError);
  });
});
