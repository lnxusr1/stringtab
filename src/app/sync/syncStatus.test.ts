/**
 * Sync status state machine tests (P2.4; FR-1.2.3 / FR-12.2.2 /
 * SY-1..7 mapping — see syncStatus.ts module doc for the table).
 */

import { describe, expect, it } from 'vitest';
import {
  deriveSyncPanelEmptyLine,
  deriveSyncPanelTriggerLabel,
  deriveSyncStatus,
  type SyncState,
  type SyncStatusInput,
} from './syncStatus';

function input(overrides: Partial<SyncStatusInput> = {}): SyncStatusInput {
  return {
    sessionActive: true,
    sessionExpired: false,
    online: true,
    draining: false,
    pendingCount: 0,
    quarantinedCount: 0,
    conflictedCount: 0,
    mirrorDegraded: false,
    ...overrides,
  };
}

describe('deriveSyncStatus', () => {
  it('reports local-only when no session is active', () => {
    // GIVEN a device with no session (P1 local-only mode):
    const view = deriveSyncStatus(input({ sessionActive: false }));

    // THEN the dot says so honestly — sync states assume a session:
    expect(view.state).toBe('local');
    expect(view.text).toContain('Local only');
    expect(view.tooltip).toContain('Sign in');
  });

  it('reports synced for an idle online session', () => {
    const view = deriveSyncStatus(input());

    expect(view.state).toBe('synced');
    expect(view.text).toBe('Synced');
  });

  it('reports syncing while a drain is in flight', () => {
    const view = deriveSyncStatus(input({ draining: true }));

    expect(view.state).toBe('syncing');
    expect(view.text).toBe('Syncing…');
  });

  // --- DRAIN DEPTH (library batch-scale lane — the "Syncing k of
  // N…" surface; the repository publishes the counters, this pure
  // function owns the wording).

  it('carries "Syncing k of N…" while a drain with a discovered total runs', () => {
    // GIVEN a drain mid-flight over a 200-entry outbox:
    const view = deriveSyncStatus(
      input({ draining: true, drainProgress: { done: 120, total: 200 } }),
    );

    // THEN the syncing text carries the depth (the batch-scale
    // restore shows its progress instead of a silent minute):
    expect(view.state).toBe('syncing');
    expect(view.text).toBe('Syncing 120 of 200…');
    // AND the counters ride the view (the library pill reads them —
    // the library route carries no status bar):
    expect(view.drainProgress).toEqual({ done: 120, total: 200 });
  });

  it('keeps the plain "Syncing…" without a discovered total', () => {
    // GIVEN the opening moment (no progress yet) or a pull-only run
    // (total 0 — nothing was queued to drain):
    const opening = deriveSyncStatus(input({ draining: true }));
    const pullOnly = deriveSyncStatus(
      input({ draining: true, drainProgress: { done: 0, total: 0 } }),
    );

    // THEN both keep the plain wording (no "0 of 0" nonsense):
    expect(opening.text).toBe('Syncing…');
    expect(opening.drainProgress).toBeNull();
    expect(pullOnly.text).toBe('Syncing…');
  });

  it('retires the depth outside the draining state', () => {
    // GIVEN a stale progress object with draining false (the
    // repository stops publishing it mid-flight; the gate must not
    // leak "Syncing" wording into pending/offline text):
    const view = deriveSyncStatus(
      input({
        draining: false,
        pendingCount: 3,
        drainProgress: { done: 1, total: 3 },
      }),
    );

    // THEN the pending wording owns the text and the view drops the
    // counters:
    expect(view.state).toBe('pending');
    expect(view.text).toBe('3 changes pending');
    expect(view.drainProgress).toBeNull();
  });

  it('reports offline with the pending count when edits are queued', () => {
    // GIVEN the device went offline with 3 queued changes:
    const view = deriveSyncStatus(input({ online: false, pendingCount: 3 }));

    // THEN the 02 §PWA wording carries both facts:
    expect(view.state).toBe('offline');
    expect(view.text).toBe('Offline — 3 changes will sync');
  });

  it('reports offline without a count when nothing is queued', () => {
    const view = deriveSyncStatus(input({ online: false }));

    expect(view.state).toBe('offline');
    expect(view.text).toBe('Offline — changes will sync');
  });

  it('reports the pending count online (FR-1.2.3 wording)', () => {
    const view = deriveSyncStatus(input({ pendingCount: 2 }));

    expect(view.state).toBe('pending');
    expect(view.text).toBe('2 changes pending');
  });

  it('uses the singular for exactly one pending change', () => {
    const view = deriveSyncStatus(input({ pendingCount: 1 }));

    expect(view.text).toBe('1 change pending');
  });

  it('reports conflict when a song needs resolution', () => {
    const view = deriveSyncStatus(input({ conflictedCount: 1 }));

    expect(view.state).toBe('conflict');
    expect(view.text).toContain('Conflict');
    expect(view.text).toContain('1 song');
  });

  it('points the conflict tooltip at the resolution panel', () => {
    // GIVEN a conflicted song:
    const view = deriveSyncStatus(input({ conflictedCount: 2 }));

    // THEN the tooltip names the panel + both choices (the owner
    // must never have to read specs to find the way forward):
    expect(view.tooltip).toContain('sync panel');
    expect(view.tooltip).toContain('Keep server version');
    expect(view.tooltip).toContain('Overwrite server');
  });

  it('names the other device OR TAB as a conflict source (honest copy)', () => {
    // Review round #4: the user-guide itself documents two tabs on
    // the same song as a conflict source — the tooltip (and the
    // panel's stakes line) must not blame "another device" alone.
    const view = deriveSyncStatus(input({ conflictedCount: 1 }));

    expect(view.tooltip).toContain('Another device or tab');
    expect(view.tooltip).not.toMatch(/Another device changed/);
  });

  it('reports the session-expired error and pauses nothing silently', () => {
    // GIVEN SY-7's 401-during-offline path:
    const view = deriveSyncStatus(input({ sessionExpired: true }));

    // THEN the status names the re-login prompt:
    expect(view.state).toBe('error');
    expect(view.text).toContain('Session expired');
    expect(view.tooltip).toContain('sign in again');
  });

  it('precedes every other state with the session-expired error', () => {
    // GIVEN an expired session WITH conflicts and pending edits:
    const view = deriveSyncStatus(
      input({
        sessionExpired: true,
        conflictedCount: 2,
        pendingCount: 5,
        draining: true,
      }),
    );

    // THEN the error wins — nothing else is actionable pre-login:
    expect(view.state).toBe('error');
  });

  it('outranks local with the session-expired error (precedence honesty)', () => {
    // GIVEN the contradictory combination (sessionActive false +
    // sessionExpired true — UNREACHABLE from the repository: expired
    // implies an active session that died, and signOut clears both):
    const view = deriveSyncStatus(
      input({ sessionActive: false, sessionExpired: true }),
    );

    // THEN error still wins — the branch order matches the
    // documented precedence table (error on top) instead of
    // silently contradicting it:
    expect(view.state).toBe('error');
  });

  it('precedes syncing and pending with the conflict state', () => {
    const view = deriveSyncStatus(
      input({ conflictedCount: 1, pendingCount: 4, draining: true }),
    );

    expect(view.state).toBe('conflict');
  });

  it('precedes pending with offline (the network is the blocker)', () => {
    const view = deriveSyncStatus(input({ online: false, pendingCount: 4 }));

    expect(view.state).toBe('offline');
  });

  it('surfaces quarantined ops in the text (SY-7 / FR-1.2.3)', () => {
    const view = deriveSyncStatus(
      input({ quarantinedCount: 2, pendingCount: 1 }),
    );

    expect(view.state).toBe('pending');
    expect(view.text).toContain('1 change pending');
    expect(view.text).toContain('2 changes quarantined');
  });

  it('keeps the quarantined surfacing out of the error text', () => {
    const view = deriveSyncStatus(
      input({ sessionExpired: true, quarantinedCount: 1 }),
    );

    expect(view.state).toBe('error');
    expect(view.text).not.toContain('quarantined');
  });

  it('carries the counts through to the view (panel rendering)', () => {
    const view = deriveSyncStatus(
      input({
        pendingCount: 3,
        quarantinedCount: 1,
        conflictedCount: 2,
        mirrorDegraded: true,
      }),
    );

    expect(view.pendingCount).toBe(3);
    expect(view.quarantinedCount).toBe(1);
    expect(view.conflictedCount).toBe(2);
    expect(view.mirrorDegraded).toBe(true);
  });

  it('explains autosave + offline readiness in the tooltip (FR-12.2.2)', () => {
    const view = deriveSyncStatus(input());

    expect(view.tooltip).toContain('Autosave');
    expect(view.tooltip).toContain('online');
  });
});

describe('deriveSyncPanelEmptyLine — the panel tail never contradicts the status line', () => {
  // Review round #1 (the generic empty line lied in FOUR states): the
  // panel used to gate "Nothing needs attention — the library is in
  // sync" on (empty lists && !mirrorDegraded && state !== 'conflict'),
  // so pending/offline/error/local rendered it directly under a status
  // line saying the OPPOSITE ("2 changes pending", "will sync",
  // "session expired", "sign in to sync"). The gate is now
  // state === 'synced' (the reviewer's minimum — the per-state
  // honest-lines alternative was rejected: the status line above
  // already carries every state's truth).

  const nonSyncedStates: SyncState[] = [
    'pending',
    'offline',
    'error',
    'local',
    'syncing',
  ];

  it('reserves the in-sync line for the synced state with empty lists', () => {
    // GIVEN a synced session, empty lists, no mirror warning:
    const line = deriveSyncPanelEmptyLine({
      state: 'synced',
      conflictCount: 0,
      quarantineCount: 0,
      mirrorDegraded: false,
    });

    // THEN the generic line's ONLY honest home is here:
    expect(line).toBe('in-sync');
  });

  it.each(nonSyncedStates)(
    'renders no generic empty line in the %s state with empty lists',
    (state) => {
      // GIVEN that non-synced state with empty lists:
      const line = deriveSyncPanelEmptyLine({
        state,
        conflictCount: 0,
        quarantineCount: 0,
        mirrorDegraded: false,
      });

      // THEN the panel says NOTHING there — the status line above
      // carries the state, and a second "in sync" line would
      // contradict it (the review round's four-state lie):
      expect(line).toBeNull();
    },
  );

  it('keeps the fetch-race line for a conflict whose list came back empty', () => {
    // GIVEN the conflict state with an empty conflicted list (a
    // fetch race, or a song resolved/removed under us):
    const line = deriveSyncPanelEmptyLine({
      state: 'conflict',
      conflictCount: 0,
      quarantineCount: 0,
      mirrorDegraded: false,
    });

    // THEN the race line explains the empty list — the generic line
    // stays away (a conflict is never "in sync"):
    expect(line).toBe('conflict-list-race');
  });

  it('suppresses the generic line while a list is non-empty', () => {
    // GIVEN a synced state whose lists still hold rows:
    expect(
      deriveSyncPanelEmptyLine({
        state: 'synced',
        conflictCount: 1,
        quarantineCount: 0,
        mirrorDegraded: false,
      }),
    ).toBeNull();
    expect(
      deriveSyncPanelEmptyLine({
        state: 'synced',
        conflictCount: 0,
        quarantineCount: 2,
        mirrorDegraded: false,
      }),
    ).toBeNull();
  });

  it('suppresses the generic line while the mirror is degraded', () => {
    // GIVEN a synced state with the SR-2 quota warning up:
    const line = deriveSyncPanelEmptyLine({
      state: 'synced',
      conflictCount: 0,
      quarantineCount: 0,
      mirrorDegraded: true,
    });

    // THEN the warning speaks for the panel (unchanged from the
    // old gate):
    expect(line).toBeNull();
  });
});

describe('deriveSyncStatus — status-string grammar (owner report: "1 song need resolution")', () => {
  // plural() conjugates the NOUN; the VERB must conjugate too. The
  // conflict note is the one conjugating string in the function —
  // the sibling strings carry intransitive/adjectival forms ("pending",
  // "will sync", "quarantined") that do NOT conjugate. Every state
  // string is pinned singular + plural so the next count-word cannot
  // drift.

  it.each([
    [1, 'Conflict — 1 song needs resolution'],
    [2, 'Conflict — 2 songs need resolution'],
    [7, 'Conflict — 7 songs need resolution'],
  ])(
    'conjugates the conflict verb for %i conflicted song(s)',
    (conflictedCount, expected) => {
      // GIVEN that many conflicted songs:
      const view = deriveSyncStatus(input({ conflictedCount }));

      // THEN the note reads with an agreeing verb:
      expect(view.text).toBe(expected);
    },
  );

  it.each([
    [1, '1 change pending'],
    [3, '3 changes pending'],
  ])(
    'keeps the pending string grammatical for %i change(s)',
    (pendingCount, expected) => {
      const view = deriveSyncStatus(input({ pendingCount }));

      expect(view.text).toBe(expected);
    },
  );

  it.each([
    [1, 'Offline — 1 change will sync'],
    [2, 'Offline — 2 changes will sync'],
  ])(
    'keeps the offline string grammatical for %i change(s)',
    (pendingCount, expected) => {
      const view = deriveSyncStatus(input({ online: false, pendingCount }));

      expect(view.text).toBe(expected);
    },
  );

  it.each([
    [1, 'Synced — 1 change quarantined'],
    [2, 'Synced — 2 changes quarantined'],
  ])(
    'keeps the quarantine surfacing grammatical for %i op(s)',
    (quarantinedCount, expected) => {
      const view = deriveSyncStatus(input({ quarantinedCount }));

      expect(view.text).toBe(expected);
    },
  );
});

describe('deriveSyncPanelTriggerLabel — honest trigger copy (review follow-up)', () => {
  it('names the verb the population actually gets (resolve vs release, mixed pinned)', () => {
    expect(deriveSyncPanelTriggerLabel(1, 0)).toBe(
      'Sync panel — 1 change to resolve',
    );
    expect(deriveSyncPanelTriggerLabel(2, 1)).toBe(
      'Sync panel — 3 changes to resolve',
    );
    expect(deriveSyncPanelTriggerLabel(0, 1)).toBe(
      'Sync panel — 1 change to release',
    );
    expect(deriveSyncPanelTriggerLabel(0, 0)).toBeNull();
  });
});
