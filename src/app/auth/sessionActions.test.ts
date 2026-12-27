/**
 * sessionActions unit tests (P2.5 review item 4) — the sign-out
 * orchestration the header account menu drives:
 *   - SR-5 confirmation copy (the count is named; singular/plural),
 *   - the race-refill dialog loop (the outbox refills BETWEEN the
 *     count check and the purge → the user is re-asked with the
 *     NEW count before anything is discarded),
 *   - declined / blocked outcomes,
 *   - best-effort revoke degradation (a failed server logout never
 *     blocks the local cleanup).
 *
 * The repository is injected via setSyncingRepository (the app
 * singleton) and the auth API is a function parameter — no module
 * mocking. The only global stubs are window.confirm (vi.stubGlobal;
 * the node env has no window) and console.error (vi.spyOn).
 */

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import type { AuthApi, PublicAccount } from '../storage/authApi';
import { installFakeIndexedDb } from '../storage/fakeIndexedDb';
import { loadTefImportMeta, saveTefImportMeta } from '../library/tefImportMeta';
import {
  setSyncingRepository,
  type SignOutResult,
  type SyncingRepository,
} from '../sync/syncingRepository';
import { setAuthenticated, sessionStore } from './sessionStore';
import {
  purgeLocalAfterAccountDeletion,
  signOutCurrentSession,
} from './sessionActions';

const ACCOUNT: PublicAccount = {
  id: 'acct-1',
  username: 'jane-q',
  email: 'jane@example.com',
  emailVerifiedAt: '2026-01-01T00:00:00.000Z',
  displayName: 'Jane Q.',
  createdAt: '2026-01-01T00:00:00.000Z',
  settings: { allowTefDownload: true, theme: 'dark' },
};

const CONFIRM_ONE =
  'You have 1 unsynced change on this device. ' +
  'Signing out discards them (SR-5). Sign out anyway?';
const CONFIRM_TWO =
  'You have 2 unsynced changes on this device. ' +
  'Signing out discards them (SR-5). Sign out anyway?';
const CONFIRM_THREE =
  'You have 3 unsynced changes on this device. ' +
  'Signing out discards them (SR-5). Sign out anyway?';

/** Every AuthApi method EXCEPT logout throws if reached — the
 *  sign-out orchestration owns no other API surface, and a stray
 *  call must fail loudly instead of passing on a stub. */
function fakeAuthApi(
  overrides: { logout?: () => Promise<void> } = {},
): AuthApi {
  const unimplemented = (): never => {
    throw new Error('sessionActions must not call this AuthApi method');
  };
  return {
    register: unimplemented,
    login: unimplemented,
    logout: overrides.logout ?? (async () => {}),
    me: unimplemented,
    verifyEmail: unimplemented,
    resendVerification: unimplemented,
    requestPasswordReset: unimplemented,
    confirmPasswordReset: unimplemented,
    changePassword: unimplemented,
    updateAccountSettings: unimplemented,
    deleteAccount: unimplemented,
  };
}

interface RepoScript {
  /** Successive getPendingChangeCount() results. */
  readonly pendingCounts: readonly number[];
  /** Successive signOut() results (exhaustion = test bug). */
  readonly signOutResults: readonly SignOutResult[];
}

/** Scripted SyncingRepository: only getPendingChangeCount + signOut
 *  are exercised by sessionActions — every other method throws if
 *  reached (same loud-failure rationale as fakeAuthApi). */
function scriptedRepository(script: RepoScript): {
  repo: SyncingRepository;
  signOutCalls: Array<{ discardUnsynced?: boolean }>;
} {
  const signOutCalls: Array<{ discardUnsynced?: boolean }> = [];
  let pendingIndex = 0;
  let signOutIndex = 0;
  const unimplemented = (): never => {
    throw new Error('sessionActions must not call this repository method');
  };
  const repo: SyncingRepository = {
    boot: unimplemented,
    signIn: unimplemented,
    signOut: async (options) => {
      signOutCalls.push(options);
      const result = script.signOutResults[signOutIndex];
      signOutIndex += 1;
      if (result === undefined) {
        throw new Error('scripted signOut result exhausted — test bug');
      }
      return result;
    },
    writeSong: unimplemented,
    requestSongDelete: unimplemented,
    loadWorkingSong: unimplemented,
    requestSync: unimplemented,
    resolveConflict: unimplemented,
    getQuarantinedOps: unimplemented,
    getConflictedSongs: unimplemented,
    getPendingChangeCount: async () => {
      const count = script.pendingCounts[pendingIndex];
      pendingIndex += 1;
      if (count === undefined) {
        throw new Error('scripted pending count exhausted — test bug');
      }
      return count;
    },
    discardQuarantinedOp: unimplemented,
    requeueQuarantinedOp: unimplemented,
    getHeldOpCountForSong: unimplemented,
    dispose: unimplemented,
  };
  return { repo, signOutCalls };
}

function stubConfirm(implementation: () => boolean): Mock<() => boolean> {
  const confirm = vi.fn(implementation);
  vi.stubGlobal('window', { confirm });
  return confirm;
}

beforeEach(() => {
  setAuthenticated(ACCOUNT, false);
});

afterEach(() => {
  setSyncingRepository(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStore.setState({
    status: 'booting',
    account: null,
    rememberMe: false,
  });
});

describe('signOutCurrentSession — SR-5 confirmation copy', () => {
  it.each([
    [1, CONFIRM_ONE],
    [3, CONFIRM_THREE],
  ])(
    'names the pending count in the confirmation (singular/plural, %i)',
    async (pendingCount, expectedCopy) => {
      // GIVEN a repository with pending work and a confirming user:
      const confirm = stubConfirm(() => true);
      const { repo, signOutCalls } = scriptedRepository({
        pendingCounts: [pendingCount],
        signOutResults: [{ blocked: false, pendingCount }],
      });
      setSyncingRepository(repo);

      // WHEN sign-out runs:
      const outcome = await signOutCurrentSession(fakeAuthApi());

      // THEN the confirmation named the count (SR-5), the discard was
      // explicit, and the session ended locally:
      expect(outcome).toBe('signed-out');
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(confirm).toHaveBeenCalledWith(expectedCopy);
      expect(signOutCalls).toEqual([{ discardUnsynced: true }]);
      expect(sessionStore.getState().status).toBe('anonymous');
    },
  );

  it('skips the confirmation entirely when the outbox is empty', async () => {
    // GIVEN an outbox with nothing pending:
    const confirm = stubConfirm(() => true);
    const { repo, signOutCalls } = scriptedRepository({
      pendingCounts: [0],
      signOutResults: [{ blocked: false, pendingCount: 0 }],
    });
    setSyncingRepository(repo);

    // WHEN sign-out runs:
    const outcome = await signOutCurrentSession(fakeAuthApi());

    // THEN no dialog appeared and the purge needed no discard
    // authority (there was nothing to discard):
    expect(outcome).toBe('signed-out');
    expect(confirm).not.toHaveBeenCalled();
    expect(signOutCalls).toEqual([{ discardUnsynced: false }]);
  });
});

describe('signOutCurrentSession — declined / blocked outcomes', () => {
  it('returns declined and touches nothing when the first confirmation is refused', async () => {
    // GIVEN pending work and a user who declines:
    const confirm = stubConfirm(() => false);
    const { repo, signOutCalls } = scriptedRepository({
      pendingCounts: [2],
      signOutResults: [{ blocked: true, pendingCount: 2 }],
    });
    setSyncingRepository(repo);

    // WHEN sign-out runs:
    const outcome = await signOutCurrentSession(fakeAuthApi());

    // THEN nothing happened: no revoke, no purge, still signed in:
    expect(outcome).toBe('declined');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(signOutCalls).toEqual([]);
    expect(sessionStore.getState().status).toBe('authenticated');
  });

  it('returns blocked when the outbox refills AGAIN after the re-confirmation', async () => {
    // GIVEN the count said "empty", the purge blocked with 2, the user
    // re-confirmed, and the outbox refilled a SECOND time (the
    // defensive branch — unreachable with the real repository, since
    // discardUnsynced: true never blocks; scripted to pin it):
    const confirm = stubConfirm(() => true);
    const { repo, signOutCalls } = scriptedRepository({
      pendingCounts: [0],
      signOutResults: [
        { blocked: true, pendingCount: 2 },
        { blocked: true, pendingCount: 3 },
      ],
    });
    setSyncingRepository(repo);

    // WHEN sign-out runs:
    const outcome = await signOutCurrentSession(fakeAuthApi());

    // THEN the caller gets 'blocked' (surface a retry) — one dialog
    // naming the count it blocked on, then the explicit retry:
    expect(outcome).toBe('blocked');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(CONFIRM_TWO);
    expect(signOutCalls).toEqual([
      { discardUnsynced: false },
      { discardUnsynced: true },
    ]);
  });
});

describe('signOutCurrentSession — race-refill dialog loop', () => {
  it('re-asks with the refilled count when the outbox refills between the count check and the purge', async () => {
    // GIVEN the count check said "empty" but a commit landed before
    // the purge — the repository blocks the unconfirmed signOut and
    // names the NEW count:
    const confirm = stubConfirm(() => true);
    const { repo, signOutCalls } = scriptedRepository({
      pendingCounts: [0],
      signOutResults: [
        { blocked: true, pendingCount: 2 },
        { blocked: false, pendingCount: 2 },
      ],
    });
    setSyncingRepository(repo);

    // WHEN sign-out runs:
    const outcome = await signOutCurrentSession(fakeAuthApi());

    // THEN the user was re-asked with the refilled count (SR-5 — no
    // discard without naming it), the retry was explicit, and the
    // session ended:
    expect(outcome).toBe('signed-out');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(CONFIRM_TWO);
    expect(signOutCalls).toEqual([
      { discardUnsynced: false }, // the count said empty — no authority yet
      { discardUnsynced: true }, // re-confirmed against the refilled count
    ]);
    expect(sessionStore.getState().status).toBe('anonymous');
  });

  it('returns declined when the race-refill confirmation is refused', async () => {
    // GIVEN the same race, but the user refuses the re-ask:
    const confirm = stubConfirm(() => false);
    const { repo, signOutCalls } = scriptedRepository({
      pendingCounts: [0],
      signOutResults: [{ blocked: true, pendingCount: 2 }],
    });
    setSyncingRepository(repo);

    // WHEN sign-out runs:
    const outcome = await signOutCurrentSession(fakeAuthApi());

    // THEN the unsynced changes survive (declined) — the purge never
    // ran:
    expect(outcome).toBe('declined');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(signOutCalls).toEqual([{ discardUnsynced: false }]);
  });
});

describe('signOutCurrentSession — best-effort revoke degradation', () => {
  it('proceeds with the local cleanup when the server revoke fails', async () => {
    // GIVEN an auth API whose logout rejects (network down / session
    // already expired server-side):
    const confirm = stubConfirm(() => true);
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const { repo, signOutCalls } = scriptedRepository({
      pendingCounts: [1],
      signOutResults: [{ blocked: false, pendingCount: 1 }],
    });
    setSyncingRepository(repo);

    // WHEN sign-out runs:
    const outcome = await signOutCurrentSession(
      fakeAuthApi({
        logout: async () => {
          throw new Error('network down');
        },
      }),
    );

    // THEN the failure was logged and the LOCAL cleanup proceeded
    // anyway — the session dies server-side on its own TTL and the
    // user's intent is unambiguous (SR-5):
    expect(outcome).toBe('signed-out');
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(signOutCalls).toEqual([{ discardUnsynced: true }]);
    expect(sessionStore.getState().status).toBe('anonymous');
  });

  it('degrades cleanly even with no repository (local-only mode)', async () => {
    // GIVEN no syncing repository AND a failing revoke:
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    setSyncingRepository(null);

    // WHEN sign-out runs:
    const outcome = await signOutCurrentSession(
      fakeAuthApi({
        logout: async () => {
          throw new Error('network down');
        },
      }),
    );

    // THEN the session still ends locally:
    expect(outcome).toBe('signed-out');
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(sessionStore.getState().status).toBe('anonymous');
  });
});

describe('purgeLocalAfterAccountDeletion', () => {
  it('purges unconditionally (the typed confirmation covered it) and clears the shadow', async () => {
    // GIVEN a repository with pending work:
    const { repo, signOutCalls } = scriptedRepository({
      pendingCounts: [],
      signOutResults: [{ blocked: false, pendingCount: 0 }],
    });
    setSyncingRepository(repo);

    // WHEN the post-deletion purge runs:
    await purgeLocalAfterAccountDeletion();

    // THEN the discard was unconditional (SR-5 — no dialog after a
    // successful DELETE) and the identity shadow cleared:
    expect(signOutCalls).toEqual([{ discardUnsynced: true }]);
    expect(sessionStore.getState().status).toBe('anonymous');
  });

  it('survives a missing repository (nothing local to purge)', async () => {
    // GIVEN no syncing repository:
    setSyncingRepository(null);

    // WHEN the post-deletion purge runs:
    await purgeLocalAfterAccountDeletion();

    // THEN it is a no-op that still clears the shadow:
    expect(sessionStore.getState().status).toBe('anonymous');
  });
});

// ============================================================================
// TEF import-meta sweep WIRING (P2.14 review item 5 — the SR-5 privacy
// promise's enforcement points). The sweep itself is unit-tested in
// tefImportMeta/tefIoStore; THESE tests pin that the sign-out and
// account-deletion call sites actually RUN it. They run the REAL sweep
// over fakeIndexedDb: the boundary check (typeof globalThis.indexedDB)
// only passes in an IDB environment — installing the fake is what
// makes the wiring honest. The third enforcement point (the
// library-load orphan backstop) is the view's mount effect — pinned
// e2e in tests/e2e-sync/tef-import-export.spec.ts.
// ============================================================================

describe('TEF import-meta sweep wiring (SR-5)', () => {
  let restoreIdb: () => void;

  beforeEach(() => {
    ({ restore: restoreIdb } = installFakeIndexedDb());
  });

  afterEach(() => {
    restoreIdb();
  });

  it('signOutCurrentSession_with_seeded_import_meta_sweeps_every_record', async () => {
    // GIVEN an import-meta record seeded in the IDB meta store:
    await saveTefImportMeta('song-with-meta', {
      extras: [],
      comments: 'Tabbed by the test suite',
    });
    expect(await loadTefImportMeta('song-with-meta')).not.toBeNull();
    const { repo } = scriptedRepository({
      pendingCounts: [0],
      signOutResults: [{ blocked: false, pendingCount: 0 }],
    });
    setSyncingRepository(repo);
    stubConfirm(() => true);

    // WHEN sign-out runs:
    const outcome = await signOutCurrentSession(fakeAuthApi());

    // THEN the record is GONE — the sweep ran at the sign-out call
    // site (the privacy policy's "cleared when you log out" promise
    // is enforced here, not just documented):
    expect(outcome).toBe('signed-out');
    expect(await loadTefImportMeta('song-with-meta')).toBeNull();
  });

  it('purgeLocalAfterAccountDeletion_with_seeded_import_meta_sweeps_every_record', async () => {
    // GIVEN an import-meta record seeded in the IDB meta store:
    await saveTefImportMeta('song-with-meta', {
      extras: [],
      comments: 'Tabbed by the test suite',
    });
    expect(await loadTefImportMeta('song-with-meta')).not.toBeNull();
    setSyncingRepository(null);

    // WHEN the post-deletion purge runs:
    await purgeLocalAfterAccountDeletion();

    // THEN the record is GONE (the server cascaded the songs; the
    // local fidelity records die with them — SR-5):
    expect(await loadTefImportMeta('song-with-meta')).toBeNull();
    expect(sessionStore.getState().status).toBe('anonymous');
  });

  it('signOutCurrentSession_with_a_failing_idb_sweep_still_completes_sign_out', async () => {
    // GIVEN an IDB environment whose open rejects (the sweep cannot
    // run — the library-load orphan sweep is the documented backstop):
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw new Error('IDB unavailable');
      },
    });
    const { repo } = scriptedRepository({
      pendingCounts: [0],
      signOutResults: [{ blocked: false, pendingCount: 0 }],
    });
    setSyncingRepository(repo);
    stubConfirm(() => true);

    // WHEN sign-out runs:
    const outcome = await signOutCurrentSession(fakeAuthApi());

    // THEN the failure was logged (honestly) and the sign-out
    // COMPLETED anyway — the sweep is best-effort, never a gate:
    expect(outcome).toBe('signed-out');
    expect(sessionStore.getState().status).toBe('anonymous');
    expect(consoleError).toHaveBeenCalled();
  });
});
