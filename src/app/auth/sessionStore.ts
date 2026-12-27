/**
 * Session store (P2.5) — vanilla zustand, the same headless pattern
 * as syncStatusStore (02 §State: plain TS, zero framework coupling,
 * unit-testable in the node env).
 *
 * The store answers the routing guard + header identity questions:
 *   booting       — the probe is in flight (boot screen).
 *   authenticated — live session: editor + account menu (FR-12.1.2).
 *   anonymous     — a real auth surface answered 401 (or the user
 *                   signed out): the login/register views are the
 *                   landing (FR-1.1.x entry points).
 *   local-only    — no API surface on this origin or the server is
 *                   unreachable: P1 behaviour — the editor stays the
 *                   default view; the account menu still offers the
 *                   sign-in entries (honest attempt, honest errors).
 *
 * The account record here is the IDENTITY SHADOW for the UI — the
 * authoritative session is the httpOnly server cookie (02 Q6), and
 * the sync layer keeps its own session shadow for the offline
 * posture (sessionStore.ts in storage/). rememberMe is UI state only
 * (the real lifetime lives server-side, 03 §Storage).
 */

import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'preact/compat';
import type { PublicAccount } from '../storage/authApi';
import type { SessionBootstrapResult } from './sessionBootstrap';

export type SessionStatus =
  'booting' | 'authenticated' | 'anonymous' | 'local-only';

export interface SessionState {
  readonly status: SessionStatus;
  readonly account: PublicAccount | null;
  readonly rememberMe: boolean;
}

export const sessionStore = createStore<SessionState>()(() => ({
  status: 'booting',
  account: null,
  rememberMe: false,
}));

/** Login succeeded (form submit or any future provider): the sync
 *  layer activates via SyncingRepository.signIn (main.tsx wiring). */
export function setAuthenticated(
  account: PublicAccount,
  rememberMe: boolean,
): void {
  sessionStore.setState({ status: 'authenticated', account, rememberMe });
}

/** A real auth surface answered 401 (or an explicit sign-out): the
 *  auth views are the landing. */
export function setAnonymous(): void {
  sessionStore.setState({
    status: 'anonymous',
    account: null,
    rememberMe: false,
  });
}

/** No API surface / unreachable server: P1 local-only mode — the
 *  editor stays usable, no identity. */
export function setLocalOnly(): void {
  sessionStore.setState({
    status: 'local-only',
    account: null,
    rememberMe: false,
  });
}

/** Settings updated the account (display name, ...): keep the
 *  authenticated status, swap the identity shadow. */
export function updateAccount(account: PublicAccount): void {
  if (sessionStore.getState().status !== 'authenticated') {
    return;
  }
  sessionStore.setState({ account });
}

/** Explicit sign-out (the header menu / account deletion cleanup). */
export function signOut(): void {
  setAnonymous();
}

/** Maps the boot probe onto the store (main.tsx calls this once). */
export function applySessionBootstrap(result: SessionBootstrapResult): void {
  switch (result.kind) {
    case 'authenticated':
      setAuthenticated(result.account, false);
      break;
    case 'anonymous':
      setAnonymous();
      break;
    case 'no-api':
    case 'unreachable':
      setLocalOnly();
      break;
  }
}

/** Component side: the current session state. */
export function useSession(): SessionState {
  return useSyncExternalStore(sessionStore.subscribe, () =>
    sessionStore.getState(),
  );
}
