/**
 * Theme store (P3.6; FR-7.3 dark/light).
 *
 * THE PERSISTENCE DECISION (recorded for the chunk report):
 *  - 03 pins `theme` on Account.settings and 02 §Backend says it
 *    "joins when themes land (P3.6)" — so SIGNED-IN sessions persist
 *    server-side via PUT /api/account/settings {theme} (the account
 *    menu toggle owns that sync; a failed sync keeps the device
 *    choice and warns — a theme is a UI preference, never worth
 *    blocking the UI).
 *  - The DEVICE choice (this store) rides localStorage under
 *    THEME_STORAGE_KEY — it is the anonymous/local-only posture AND
 *    the pre-server fallback (index.html's pre-paint script reads the
 *    same key, so the first paint never flashes the wrong theme).
 *  - Boot adoption: main.tsx adopts the ACCOUNT theme once per
 *    authenticated account (server wins over the device choice —
 *    settings follow the account, FR-1.1.2 posture). Toggling while
 *    signed in writes BOTH sides (the adoption guard keys on the
 *    account id, so a session refresh never clobbers the fresh
 *    choice).
 *
 * The scope is dark/light ONLY — 05 FR-7.3 pins "Dark/light theme";
 * no system-preference (prefers-color-scheme) tier is scheduled.
 * `color-scheme` rides the token blocks (native form controls +
 * scrollbars follow the theme).
 *
 * Headless-testable like sessionStore (the vitest env is node): the
 * DOM + localStorage touches are guarded — in node the store is pure
 * state.
 */

import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'preact/compat';

export type ThemeName = 'dark' | 'light';

/** The device-choice key — index.html's pre-paint script reads the
 *  SAME literal (it cannot import this module; the duplication is
 *  deliberate and pinned by themeStore.test.ts). */
export const THEME_STORAGE_KEY = 'stringtab.theme';

/** FR-7.3 ships dark/light; dark is the app's historic look and the
 *  mockup's default (:root[data-theme="dark"]). */
export const DEFAULT_THEME: ThemeName = 'dark';

export interface ThemeState {
  readonly theme: ThemeName;
}

export const themeStore = createStore<ThemeState>()(() => ({
  theme: DEFAULT_THEME,
}));

function isThemeName(value: unknown): value is ThemeName {
  return value === 'dark' || value === 'light';
}

/** The device choice — absent/corrupt storage degrades to the
 *  default (the cache-is-disposable posture, SR-4 family). */
export function readStoredTheme(): ThemeName {
  try {
    if (typeof localStorage === 'undefined') {
      return DEFAULT_THEME;
    }
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeName(stored) ? stored : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

function persistTheme(theme: ThemeName): void {
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage blocked (private mode, quota): the in-memory choice
    // stands for this session — honest, non-fatal.
  }
}

function applyThemeToDom(theme: ThemeName): void {
  if (typeof document === 'undefined') {
    return;
  }
  document.documentElement.dataset.theme = theme;
}

/** Boot: adopt the device choice and paint it (main.tsx, before the
 *  first render; the pre-paint script in index.html already painted
 *  the same value, so this is consistency, not a flash fix). */
export function initTheme(): void {
  const stored = readStoredTheme();
  themeStore.setState({ theme: stored });
  applyThemeToDom(stored);
}

/** The single write path: state + device persistence + DOM. Server
 *  sync (signed-in) is the CALLER's concern (AppHeader owns it —
 *  the store stays free of auth coupling). */
export function setTheme(theme: ThemeName): void {
  themeStore.setState({ theme });
  persistTheme(theme);
  applyThemeToDom(theme);
}

/** Component side: the current theme (the useSession pattern). */
export function useTheme(): ThemeName {
  return useSyncExternalStore(
    themeStore.subscribe,
    () => themeStore.getState().theme,
  );
}
