/**
 * Boot theme adoption unit tests (P3.6 review nit: "server theme
 * wins at sign-in" — the direct test of the extracted subscription).
 *
 * The vitest env is node: themeStore's DOM/localStorage guards
 * no-op (the store is pure state here), sessionStore is pure state —
 * the adoption contract needs no mocking at all.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import type { PublicAccount } from '../storage/authApi';
import {
  sessionStore,
  setAnonymous,
  setAuthenticated,
  updateAccount,
} from '../auth/sessionStore';
import { subscribeAccountThemeAdoption } from './themeAdoption';
import { DEFAULT_THEME, setTheme, themeStore } from './themeStore';

function account(id: string, theme: 'dark' | 'light'): PublicAccount {
  return {
    id,
    username: `user-${id}`,
    email: `${id}@example.com`,
    emailVerifiedAt: null,
    displayName: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    settings: { allowTefDownload: true, theme },
  };
}

describe('subscribeAccountThemeAdoption', () => {
  beforeEach(() => {
    // Isolate both stores between tests (the node env makes every
    // write pure state — no DOM/storage cleanup needed).
    themeStore.setState({ theme: DEFAULT_THEME });
    sessionStore.setState({
      status: 'booting',
      account: null,
      rememberMe: false,
    });
  });

  it('adopts the account theme when the session is already authenticated at subscribe time (server wins over the device default)', () => {
    // GIVEN a resolved session carrying a light-theme account:
    setAuthenticated(account('acct-1', 'light'), false);

    // WHEN the adoption subscribes (the probe already resolved):
    const unsubscribe = subscribeAccountThemeAdoption();

    // THEN the account theme wins over the device default:
    expect(themeStore.getState().theme).toBe('light');
    unsubscribe();
  });

  it('adopts on the sign-in transition (subscribe before the session resolves)', () => {
    // GIVEN the subscription wired while the session is still booting:
    const unsubscribe = subscribeAccountThemeAdoption();
    expect(themeStore.getState().theme).toBe(DEFAULT_THEME);

    // WHEN sign-in lands:
    setAuthenticated(account('acct-2', 'light'), false);

    // THEN the account theme is adopted:
    expect(themeStore.getState().theme).toBe('light');
    unsubscribe();
  });

  it('a same-account refresh never clobbers a fresher local choice (the id-keyed guard)', () => {
    setAuthenticated(account('acct-3', 'light'), false);
    const unsubscribe = subscribeAccountThemeAdoption();
    expect(themeStore.getState().theme).toBe('light');

    // A post-sign-in device toggle rides the store's write path:
    setTheme('dark');

    // WHEN a session refresh swaps the identity shadow for the SAME
    // account (updateAccount — e.g. after a settings write):
    updateAccount(account('acct-3', 'light'));

    // THEN the guard (keyed on the account id) refuses re-adoption —
    // the fresh local choice stands:
    expect(themeStore.getState().theme).toBe('dark');
    unsubscribe();
  });

  it('sign-out resets the guard; the next sign-in re-adopts', () => {
    setAuthenticated(account('acct-4', 'light'), false);
    const unsubscribe = subscribeAccountThemeAdoption();

    // GIVEN a sign-out (the anonymous device posture stands):
    setAnonymous();
    setTheme('dark');

    // WHEN the same account signs in again:
    setAuthenticated(account('acct-4', 'light'), false);

    // THEN the reset guard re-adopts the account theme:
    expect(themeStore.getState().theme).toBe('light');
    unsubscribe();
  });
});
