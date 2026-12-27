/**
 * Sync status store (P2.4) — vanilla zustand, the same pattern as
 * the editor store (02 §State): plain TS, zero framework coupling,
 * headless-testable in the node vitest env.
 *
 * The syncing repository is the ONLY writer (it republishes on every
 * state change); components read through the useSyncStatus hook.
 * The set is guarded by reference equality on the derived view —
 * the repository publishes a fresh view only when its inputs
 * changed, so subscribers never see spurious updates.
 */

import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'preact/compat';
import { deriveSyncStatus, type SyncStatusView } from './syncStatus';
import type { EvictionNote } from './syncingRepository';

/** The status shown before boot resolves (and in P1 local-only
 *  mode: no session → the honest "local only" state). */
export const INITIAL_SYNC_STATUS: SyncStatusView = deriveSyncStatus({
  sessionActive: false,
  sessionExpired: false,
  online: true,
  draining: false,
  pendingCount: 0,
  quarantinedCount: 0,
  conflictedCount: 0,
  mirrorDegraded: false,
});

export interface SyncStatusState {
  readonly status: SyncStatusView;
  /** The latest SY-4 eviction note ("X was deleted on another
   *  device; N unsynced edits discarded") — the status-bar toast.
   *  Null when nothing is showing. */
  readonly evictionNote: EvictionNote | null;
}

export const syncStatusStore = createStore<SyncStatusState>()(() => ({
  status: INITIAL_SYNC_STATUS,
  evictionNote: null,
}));

/** Publisher side (repository → store). Reference-equal views are
 *  skipped so a no-op refresh never re-renders the chrome. */
export function publishSyncStatus(view: SyncStatusView): void {
  const current = syncStatusStore.getState().status;
  if (current === view) {
    return;
  }
  syncStatusStore.setState({ status: view });
}

/** SY-4 eviction note (the SHOULD-toast). */
export function publishEvictionNote(note: EvictionNote): void {
  syncStatusStore.setState({ evictionNote: note });
}

export function clearEvictionNote(): void {
  syncStatusStore.setState({ evictionNote: null });
}

/** Component side: subscribe to the current sync status view. */
export function useSyncStatus(): SyncStatusView {
  return useSyncExternalStore(
    syncStatusStore.subscribe,
    () => syncStatusStore.getState().status,
  );
}

/** Component side: the current eviction note (or null). */
export function useEvictionNote(): EvictionNote | null {
  return useSyncExternalStore(
    syncStatusStore.subscribe,
    () => syncStatusStore.getState().evictionNote,
  );
}
