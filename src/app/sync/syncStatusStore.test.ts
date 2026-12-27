/**
 * Sync status store tests (P2.4) — the publisher-side contract:
 * reference-equal views are skipped, changed views land, and the
 * initial state is the honest local-only one.
 */

import { describe, expect, it } from 'vitest';
import {
  INITIAL_SYNC_STATUS,
  publishSyncStatus,
  syncStatusStore,
} from './syncStatusStore';
import { deriveSyncStatus, type SyncStatusInput } from './syncStatus';

function view(overrides: Partial<SyncStatusInput> = {}) {
  const base: SyncStatusInput = {
    sessionActive: true,
    sessionExpired: false,
    online: true,
    draining: false,
    pendingCount: 0,
    quarantinedCount: 0,
    conflictedCount: 0,
    mirrorDegraded: false,
  };
  return deriveSyncStatus({ ...base, ...overrides });
}

describe('syncStatusStore', () => {
  it('starts in the local-only state (no session before boot)', () => {
    expect(INITIAL_SYNC_STATUS.state).toBe('local');
    expect(syncStatusStore.getState().status.state).toBe('local');
  });

  it('publishes a changed view to subscribers', () => {
    const published: string[] = [];
    const unsubscribe = syncStatusStore.subscribe((state) => {
      published.push(state.status.state);
    });

    publishSyncStatus(view({ pendingCount: 2 }));
    unsubscribe();

    expect(published).toContain('pending');
    expect(syncStatusStore.getState().status.state).toBe('pending');
  });

  it('skips reference-equal views (no spurious re-renders)', () => {
    let notifications = 0;
    const unsubscribe = syncStatusStore.subscribe(() => {
      notifications += 1;
    });
    syncStatusStore.setState({ status: view() });
    notifications = 0;

    const same = syncStatusStore.getState().status;
    publishSyncStatus(same); // reference-equal → skipped
    unsubscribe();

    expect(notifications).toBe(0);
  });
});
