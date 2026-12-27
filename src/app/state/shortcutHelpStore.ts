/**
 * Shortcut-help state (P2.10; FR-7.4 keyboard shortcut help overlay).
 *
 * One boolean store: the "?" trigger (global, form-target exempt) and
 * the visible affordances (the library footer button) both open it;
 * the overlay itself owns dismissal (Escape / backdrop / close).
 */

import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'preact/compat';

export interface ShortcutHelpState {
  readonly open: boolean;
}

export interface ShortcutHelpActions {
  setOpen(open: boolean): void;
  toggle(): void;
}

export type ShortcutHelpStoreState = ShortcutHelpState & ShortcutHelpActions;

export const shortcutHelpStore = createStore<ShortcutHelpStoreState>()(
  (set, get) => ({
    open: false,
    setOpen: (open) => set({ open }),
    toggle: () => set({ open: !get().open }),
  }),
);

const subscribe = (listener: () => void): (() => void) =>
  shortcutHelpStore.subscribe(listener);

const getState = (): ShortcutHelpStoreState => shortcutHelpStore.getState();

export function useShortcutHelpState(): ShortcutHelpStoreState {
  return useSyncExternalStore(subscribe, getState);
}
