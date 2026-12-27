/**
 * PWA update detection (P2.10; FR-7.1 "'updated' toast on new
 * version"; 06 Phase 2 exit: "update toast observed on a version
 * bump").
 *
 * The wiring: vite.config.ts pins registerType 'prompt' — a new
 * service worker installs but does NOT take control on its own;
 * workbox-window (via the plugin's virtual:pwa-register module) fires
 * onNeedRefresh when the waiting worker appears. This module turns
 * that into UI state: the toast shows, "Reload now" sends the
 * skipWaiting message to the waiting worker (the plugin's
 * updateServiceWorker), the worker activates, takes control, and the
 * page reloads onto the new version. "Later" dismisses until the next
 * update check.
 *
 * Why NOT registerType 'autoUpdate' (the P0.5 scaffold default):
 * autoUpdate silently reloads the page mid-session — no toast, no
 * consent. FR-7.1 pins the toast; prompt is the mode that carries it.
 * (The SW keeps first-visit offline boot: with no prior controller
 * the fresh worker activates immediately after install — the offline
 * e2e in tests/e2e/pwa.spec.ts proves the chain.)
 */

import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'preact/compat';

export interface PwaUpdateState {
  /** A new version is installed and waiting — the toast shows. */
  readonly updateAvailable: boolean;
}

export interface PwaUpdateActions {
  markUpdateAvailable(): void;
  dismissUpdate(): void;
}

export type PwaUpdateStoreState = PwaUpdateState & PwaUpdateActions;

export const pwaUpdateStore = createStore<PwaUpdateStoreState>()((set) => ({
  updateAvailable: false,
  markUpdateAvailable: () => set({ updateAvailable: true }),
  dismissUpdate: () => set({ updateAvailable: false }),
}));

const subscribeUpdate = (listener: () => void): (() => void) =>
  pwaUpdateStore.subscribe(listener);

const getUpdateState = (): PwaUpdateStoreState => pwaUpdateStore.getState();

export function usePwaUpdateState(): PwaUpdateStoreState {
  return useSyncExternalStore(subscribeUpdate, getUpdateState);
}

/** Standalone trigger (the registration glue calls it from the
 *  onNeedRefresh callback). */
export function markUpdateAvailable(): void {
  pwaUpdateStore.getState().markUpdateAvailable();
}

// --- the reloader holder (the registration glue sets it) -------------

let applyUpdateFn: (() => Promise<void>) | null = null;

/** Wires the reload path (called once by the registration glue with
 *  the registerSW-returned updater). */
export function setUpdateApplier(fn: (() => Promise<void>) | null): void {
  applyUpdateFn = fn;
}

/** "Reload now": hand the waiting worker the skipWaiting message
 *  (the plugin's updateServiceWorker) — it activates, takes control,
 *  and the page reloads. Without a registration (no SW environment),
 *  an honest plain reload is the best available. */
export async function applyPwaUpdate(): Promise<void> {
  if (applyUpdateFn !== null) {
    await applyUpdateFn();
    return;
  }
  window.location.reload();
}
