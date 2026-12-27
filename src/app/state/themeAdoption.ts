/**
 * FR-7.3 (P3.6) boot theme adoption — the account-side half of the
 * theme story (themeStore owns the device choice).
 *
 * A signed-in session adopts the ACCOUNT theme once per account id
 * (server wins over the device choice — settings follow the account,
 * the FR-1.1.2 posture). The guard keys on the account id, so a
 * session refresh (updateAccount after a settings write) never
 * clobbers a fresher local choice made after sign-in. Signing out
 * resets the guard: the next sign-in re-adopts.
 *
 * Extracted from main.tsx's bootstrap closure so the adoption
 * contract is unit-testable (themeAdoption.test.ts) — the P3.6
 * review asked for a direct test of "server theme wins at sign-in".
 */

import { sessionStore } from '../auth/sessionStore';
import { setTheme } from './themeStore';

/**
 * Subscribe the account-theme adoption to the session store — and
 * adopt immediately (the probe may already have resolved by the time
 * the shell wires this up).
 *
 * @returns the unsubscribe handle. The app keeps the subscription
 *          for the session lifetime; tests use the handle to isolate.
 */
export function subscribeAccountThemeAdoption(): () => void {
  let adoptedAccountId: string | null = null;
  const adoptAccountTheme = (): void => {
    const { status, account } = sessionStore.getState();
    if (status !== 'authenticated' || account === null) {
      adoptedAccountId = null;
      return;
    }
    if (account.id !== adoptedAccountId) {
      adoptedAccountId = account.id;
      setTheme(account.settings.theme);
    }
  };
  adoptAccountTheme();
  return sessionStore.subscribe(adoptAccountTheme);
}
