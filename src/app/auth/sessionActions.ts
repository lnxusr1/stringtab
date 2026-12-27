/**
 * Session lifecycle actions (P2.5) — the orchestration the header
 * account menu and the account settings view drive:
 *
 *   sign-out      — SR-5 (03) + docs/sync-layer.md gotchas: the
 *                   confirmation copy names the pending count; the
 *                   server logout is best-effort (a failed revoke
 *                   degrades to the session expiring server-side —
 *                   the user's intent is clear, local cleanup
 *                   proceeds); SyncingRepository.signOut clears the
 *                   sync marker + mirror + cache + session shadow
 *                   together (the per-device marker decision — a
 *                   stale marker over a purged cache would silently
 *                   skip songs on the next login).
 *   account delete — SR-5: deletion is a SERVER-side operation
 *                   (user + songs + shares cascade, username freed)
 *                   followed by the local cache purge. The typed
 *                   confirmation (FR-1.1.3) IS the explicit
 *                   confirmation — no extra outbox dialog; unsynced
 *                   changes die with the account.
 *
 * Login (the inverse) lives in signInWithPassword below: the form
 * submit flips the session store (the routing guard switches to the
 * editor immediately) and activates the sync layer fire-and-forget —
 * the user never waits on the first drain/pull to see the shell.
 */

import type { AuthApi, LoginInput, PublicAccount } from '../storage/authApi';
import { getAuthApi } from '../storage/authApi';
import { getSyncingRepository } from '../sync/syncingRepository';
import { sweepAllTefImportMeta } from '../library/tefImportMeta';
import { setAuthenticated, signOut } from './sessionStore';

export type SignOutOutcome =
  | 'signed-out'
  /** The user declined discarding unsynced changes (SR-5). */
  | 'declined'
  /** The outbox refilled between the count check and the purge —
   *  unreachable in practice (discardUnsynced is re-offered); the
   *  caller surfaces a retry. */
  | 'blocked';

function signOutConfirmation(pendingCount: number): string {
  return (
    `You have ${pendingCount} unsynced change${pendingCount === 1 ? '' : 's'} on this device. ` +
    'Signing out discards them (SR-5). Sign out anyway?'
  );
}

/** Best-effort server revoke — a failure (network, already-expired
 *  session) never blocks the local cleanup: the session dies
 *  server-side on its own TTL, and the user's intent is unambiguous. */
async function revokeServerSession(authApi: AuthApi): Promise<void> {
  try {
    await authApi.logout();
  } catch (error) {
    console.error(
      'Server-side logout failed — continuing with local sign-out',
      error,
    );
  }
}

/** SR-5 hygiene for the P2.8 TEF import-meta records (extras bag +
 *  header text — tefImportMeta.ts): the privacy policy promises the
 *  local cache is cleared on logout, and these records are part of
 *  that promise. Best-effort — a failed sweep never blocks the
 *  sign-out (the library-load orphan sweep is the backstop). */
async function sweepTefImportRecords(): Promise<void> {
  // Boundary check: no IndexedDB environment (unit tests, exotic
  // contexts) → nothing to sweep; the library-load orphan sweep is
  // the backstop either way.
  if (typeof globalThis.indexedDB === 'undefined') {
    return;
  }
  try {
    await sweepAllTefImportMeta();
  } catch (error) {
    console.error(
      'TEF import-meta sweep failed — continuing with sign-out',
      error,
    );
  }
}

export async function signOutCurrentSession(
  authApi: AuthApi,
): Promise<SignOutOutcome> {
  const repo = getSyncingRepository();
  let pendingCount = 0;
  if (repo !== null) {
    pendingCount = await repo.getPendingChangeCount();
    if (pendingCount > 0) {
      // SR-5: the confirmation copy names the pending count.
      if (!window.confirm(signOutConfirmation(pendingCount))) {
        return 'declined';
      }
    }
  }

  await revokeServerSession(authApi);

  if (repo !== null) {
    let result = await repo.signOut({ discardUnsynced: pendingCount > 0 });
    if (result.blocked) {
      // Race: a commit landed between the count check and the purge.
      if (!window.confirm(signOutConfirmation(result.pendingCount))) {
        return 'declined';
      }
      result = await repo.signOut({ discardUnsynced: true });
      if (result.blocked) {
        return 'blocked';
      }
    }
  }

  await sweepTefImportRecords();
  signOut();
  return 'signed-out';
}

/** After DELETE /api/account succeeded: the SR-5 local purge (the
 *  server already cascaded everything). Unconditional discard — the
 *  typed confirmation covered it. */
export async function purgeLocalAfterAccountDeletion(): Promise<void> {
  const repo = getSyncingRepository();
  if (repo !== null) {
    await repo.signOut({ discardUnsynced: true });
  }
  await sweepTefImportRecords();
  signOut();
}

export type SignInOutcome =
  | { readonly ok: true; readonly account: PublicAccount }
  | { readonly ok: false; readonly error: unknown };

/** Login form submit: the API call is the gate (error states own the
 *  failure); the session store flip switches the routing guard; the
 *  sync activation is fire-and-forget (the shell never waits on the
 *  first drain/pull — main.tsx's boot posture, applied to login). */
export async function signInWithPassword(
  input: LoginInput,
): Promise<SignInOutcome> {
  const authApi = getAuthApi();
  if (authApi === null) {
    return { ok: false, error: new Error('auth API unavailable') };
  }
  let account;
  try {
    account = await authApi.login(input);
  } catch (error) {
    return { ok: false, error };
  }

  setAuthenticated(account, input.rememberMe ?? false);

  const repo = getSyncingRepository();
  if (repo !== null) {
    void repo
      .signIn({ ...account, rememberMe: input.rememberMe ?? false })
      .catch((error: unknown) => {
        // Signed in — a degraded sync activation must not un-log
        // the user; the status indicator carries the state.
        console.error('Sync activation after login failed', error);
      });
  }

  return { ok: true, account };
}
