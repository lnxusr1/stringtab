/**
 * themeStore unit tests (P3.6, FR-7.3). The vitest env is node — the
 * DOM/localStorage guards mean the store is pure state here; the
 * guards themselves are pinned by the node-env runs (no throw).
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
  initTheme,
  readStoredTheme,
  setTheme,
  themeStore,
} from './themeStore';

describe('themeStore', () => {
  beforeEach(() => {
    // Reset to the default between tests (the node env has no
    // localStorage — initTheme lands on the default every time).
    themeStore.setState({ theme: DEFAULT_THEME });
  });

  it('defaults to dark (FR-7.3 ships dark/light; dark is the historic look)', () => {
    expect(themeStore.getState().theme).toBe('dark');
    expect(DEFAULT_THEME).toBe('dark');
  });

  it('setTheme flips the state (the DOM/localStorage guards no-op in node)', () => {
    setTheme('light');
    expect(themeStore.getState().theme).toBe('light');
    setTheme('dark');
    expect(themeStore.getState().theme).toBe('dark');
  });

  it('readStoredTheme degrades to the default when storage is absent (node env)', () => {
    expect(readStoredTheme()).toBe(DEFAULT_THEME);
  });

  it('initTheme adopts the device choice (the default in a storage-less env)', () => {
    initTheme();
    expect(themeStore.getState().theme).toBe(DEFAULT_THEME);
  });

  it("the storage key is the literal index.html's pre-paint script reads", () => {
    // The duplication between index.html and this module is
    // deliberate (the pre-paint script cannot import the bundle) —
    // this pin makes the drift visible in review.
    expect(THEME_STORAGE_KEY).toBe('stringtab.theme');
  });
});
