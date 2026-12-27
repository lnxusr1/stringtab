/**
 * Saved custom tunings (owner review, FR-8.1.3 extension).
 *
 * The custom tuning editor lets a track take ANY per-string tuning;
 * this store is the app-level library that makes those tunings
 * reusable — the owner's banjo scordaturas (Drop-C, Double-C,
 * Triple-C, …) should be one click away on future songs and on
 * additional tracks, not re-typed per song.
 *
 * Persistence posture (same as the theme choice): device-local
 * localStorage under CUSTOM_TUNINGS_STORAGE_KEY — a saved tuning is
 * an instrument-workflow preference, never worth blocking the UI or
 * leaking across accounts. Headless-testable like themeStore (the
 * vitest env is node): the DOM + localStorage touches are guarded —
 * in node the store is pure state.
 */

import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'preact/compat';
import { validateCustomTuning } from '../../core/instruments/custom-tuning';
import type { Tuning } from '../../core/model/types';

export const CUSTOM_TUNINGS_STORAGE_KEY = 'stringtab.customTunings';

export interface SavedCustomTuning {
  readonly id: string;
  readonly name: string;
  readonly tuning: Tuning;
}

interface CustomTuningState {
  readonly saved: readonly SavedCustomTuning[];
}

function load(): SavedCustomTuning[] {
  if (typeof localStorage === 'undefined') {
    return [];
  }
  try {
    const raw = localStorage.getItem(CUSTOM_TUNINGS_STORAGE_KEY);
    if (raw === null) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (entry): entry is SavedCustomTuning =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as SavedCustomTuning).id === 'string' &&
        typeof (entry as SavedCustomTuning).name === 'string' &&
        validateCustomTuning((entry as SavedCustomTuning).tuning ?? {})
          .length === 0,
    );
  } catch {
    return []; // corrupt cache: start clean rather than crash boot
  }
}

function persist(saved: readonly SavedCustomTuning[]): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.setItem(CUSTOM_TUNINGS_STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // quota / private mode: the session keeps the in-memory list
  }
}

export const customTuningStore = createStore<CustomTuningState>()(() => ({
  saved: load(),
}));

export interface CustomTuningStore {
  readonly getState: () => CustomTuningState;
  /** Save a tuning under `name`; returns the new id. Validation is
   *  the core contract's — an invalid tuning is refused (no entry). */
  save(name: string, tuning: Tuning): string | null;
  remove(id: string): void;
}

export const customTuningActions = {
  save(name: string, tuning: Tuning): string | null {
    const trimmed = name.trim();
    if (trimmed === '' || validateCustomTuning(tuning).length > 0) {
      return null;
    }
    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `custom-tuning-${Date.now()}`;
    const next = [
      ...customTuningStore.getState().saved,
      { id, name: trimmed, tuning },
    ];
    customTuningStore.setState({ saved: next });
    persist(next);
    return id;
  },
  remove(id: string): void {
    const next = customTuningStore
      .getState()
      .saved.filter((entry) => entry.id !== id);
    customTuningStore.setState({ saved: next });
    persist(next);
  },
};

export function useCustomTunings(): readonly SavedCustomTuning[] {
  return useSyncExternalStore(
    customTuningStore.subscribe,
    () => customTuningStore.getState().saved,
  );
}
