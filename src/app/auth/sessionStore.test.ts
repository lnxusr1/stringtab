/**
 * Session store transition tests (P2.5; the routing guard's state
 * machine — see sessionStore.ts module doc).
 */

import { beforeEach, describe, expect, it } from 'vitest';
import type { PublicAccount } from '../storage/authApi';
import {
  applySessionBootstrap,
  sessionStore,
  setAnonymous,
  setAuthenticated,
  setLocalOnly,
  signOut,
  updateAccount,
} from './sessionStore';

const ACCOUNT: PublicAccount = {
  id: 'acct-1',
  username: 'jane-q',
  email: 'jane@example.com',
  emailVerifiedAt: '2026-01-01T00:00:00.000Z',
  displayName: 'Jane Q.',
  createdAt: '2026-01-01T00:00:00.000Z',
  settings: { allowTefDownload: true, theme: 'dark' },
};

function reset(): void {
  sessionStore.setState({
    status: 'booting',
    account: null,
    rememberMe: false,
  });
}

describe('sessionStore', () => {
  beforeEach(reset);

  it('starts in the booting phase', () => {
    expect(sessionStore.getState().status).toBe('booting');
  });

  it('setAuthenticated carries the account + remember-me shadow', () => {
    setAuthenticated(ACCOUNT, true);

    const state = sessionStore.getState();
    expect(state.status).toBe('authenticated');
    expect(state.account).toBe(ACCOUNT);
    expect(state.rememberMe).toBe(true);
  });

  it('setAnonymous clears the identity shadow', () => {
    setAuthenticated(ACCOUNT, true);
    setAnonymous();

    const state = sessionStore.getState();
    expect(state.status).toBe('anonymous');
    expect(state.account).toBeNull();
    expect(state.rememberMe).toBe(false);
  });

  it('setLocalOnly keeps the shell usable without an identity (P1 mode)', () => {
    setLocalOnly();

    expect(sessionStore.getState().status).toBe('local-only');
    expect(sessionStore.getState().account).toBeNull();
  });

  it('updateAccount swaps the identity but only while authenticated', () => {
    setAuthenticated(ACCOUNT, false);
    const renamed = { ...ACCOUNT, displayName: 'J. Doe' };
    updateAccount(renamed);
    expect(sessionStore.getState().account?.displayName).toBe('J. Doe');

    setAnonymous();
    updateAccount(renamed);
    // A non-authenticated store never grows an identity back.
    expect(sessionStore.getState().account).toBeNull();
  });

  it('signOut lands on anonymous (the auth views are the landing)', () => {
    setAuthenticated(ACCOUNT, true);
    signOut();

    expect(sessionStore.getState().status).toBe('anonymous');
    expect(sessionStore.getState().account).toBeNull();
  });

  it('applySessionBootstrap maps every probe outcome', () => {
    applySessionBootstrap({ kind: 'authenticated', account: ACCOUNT });
    expect(sessionStore.getState().status).toBe('authenticated');

    reset();
    applySessionBootstrap({ kind: 'anonymous' });
    expect(sessionStore.getState().status).toBe('anonymous');

    reset();
    applySessionBootstrap({ kind: 'no-api' });
    expect(sessionStore.getState().status).toBe('local-only');

    reset();
    applySessionBootstrap({ kind: 'unreachable', error: new Error('offline') });
    expect(sessionStore.getState().status).toBe('local-only');
  });
});
