/**
 * layoutHealthStore — the cross-chrome half of the P3.5 residual's
 * honest-degradation pattern (EditorCanvas writes, AppHeader reads).
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { layoutHealthStore, setLayoutFailure } from './layoutHealthStore';

describe('layoutHealthStore', () => {
  beforeEach(() => {
    setLayoutFailure(null);
  });

  it('starts clear (no failure stands)', () => {
    expect(layoutHealthStore.getState().failureMessage).toBeNull();
  });

  it('records the failure line the canvas writes', () => {
    setLayoutFailure('This score could not be displayed.');
    expect(layoutHealthStore.getState().failureMessage).toBe(
      'This score could not be displayed.',
    );
  });

  it('clears on recovery (undo / song swap restores the affordance)', () => {
    setLayoutFailure('boom');
    setLayoutFailure(null);
    expect(layoutHealthStore.getState().failureMessage).toBeNull();
  });

  it('is a no-op when the value is unchanged (subscribers stay quiet)', () => {
    setLayoutFailure('boom');
    const before = layoutHealthStore.getState();
    setLayoutFailure('boom');
    // Object.is-identical state — the snapshot contract keeps the
    // header from re-rendering on a redundant write.
    expect(layoutHealthStore.getState()).toBe(before);
  });
});
