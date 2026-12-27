/**
 * PWA install-prompt capture (P2.10; FR-7.1 + FR-12.1.2 "Install app").
 *
 * The beforeinstallprompt event is the browser's offer to install the
 * app (Chrome/Edge/Android). The capture pattern is pinned by the
 * platform: the event MUST be preventDefault'd the moment it fires
 * (otherwise the browser auto-shows its own mini-infobar at an
 * arbitrary time) and the DeferredPrompt kept for the user-initiated
 * moment — the header "Install app" action.
 *
 * iOS Safari never fires beforeinstallprompt (06/FR-7.1 reading): the
 * honest affordance there is the manual hint (Share sheet → Add to
 * Home Screen), which the header action opens when no prompt is
 * capturable. Detection is UA-based — imperfect by nature; the hint
 * copy covers the common manual paths for every browser, so a missed
 * detection degrades to generic guidance, never a dead button.
 *
 * "Installed" detection: display-mode: standalone (or navigator
 * .standalone on iOS) — when true the header hides the action (there
 * is nothing left to install).
 */

import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'preact/compat';

/** The platform event shape (not in every TS DOM lib). */
export interface BeforeInstallPromptEvent extends Event {
  readonly prompt: () => Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallOutcome = 'accepted' | 'dismissed' | 'unavailable';

export interface InstallPlatformInfo {
  /** Already running as an installed app (nothing to install). */
  readonly standalone: boolean;
  /** iOS Safari — no beforeinstallprompt; manual hint only. */
  readonly iOS: boolean;
}

/** The REAL platform read (call-time, never module-load — testable). */
export function readInstallPlatform(): InstallPlatformInfo {
  const scope = globalThis as unknown as {
    matchMedia?: (query: string) => { matches: boolean };
    navigator?: { standalone?: boolean; userAgent?: string; platform?: string };
    document?: unknown;
  };
  const standalone =
    scope.matchMedia !== undefined &&
    scope.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = scope.navigator?.standalone === true; // iOS-only property
  const userAgent = scope.navigator?.userAgent ?? '';
  const platform = scope.navigator?.platform ?? '';
  const doc = scope.document;
  const iOS =
    /iphone|ipad|ipod/i.test(userAgent) ||
    (/mac/i.test(platform) &&
      typeof doc === 'object' &&
      doc !== null &&
      'ontouchend' in doc);
  return { standalone: standalone || iosStandalone, iOS };
}

// --- UI state (the header button reads this through the hook) --------

export interface InstallState {
  /** A beforeinstallprompt was captured — the prompt is available. */
  readonly canInstall: boolean;
  /** The manual-install hint dialog is open. */
  readonly hintOpen: boolean;
}

export interface InstallActions {
  setCanInstall(canInstall: boolean): void;
  openHint(): void;
  closeHint(): void;
}

export type InstallStoreState = InstallState & InstallActions;

export const installStore = createStore<InstallStoreState>()((set) => ({
  canInstall: false,
  hintOpen: false,
  setCanInstall: (canInstall) => set({ canInstall }),
  openHint: () => set({ hintOpen: true }),
  closeHint: () => set({ hintOpen: false }),
}));

const subscribeInstall = (listener: () => void): (() => void) =>
  installStore.subscribe(listener);

const getInstallState = (): InstallStoreState => installStore.getState();

export function useInstallState(): InstallStoreState {
  return useSyncExternalStore(subscribeInstall, getInstallState);
}

// --- the tracker ------------------------------------------------------

export interface InstallPromptTrackerDeps {
  /** Where beforeinstallprompt/appinstalled fire (window). */
  readonly target: EventTarget;
  /** Injectable platform read (tests fake it). */
  readonly platform?: () => InstallPlatformInfo;
}

export interface InstallPromptTracker {
  /** Attaches the capture listeners (idempotent). */
  start(): void;
  /** Detaches (teardown; tests). */
  stop(): void;
  /** The captured prompt (null when none — iOS, or already used). */
  getDeferredPrompt(): BeforeInstallPromptEvent | null;
  /** The user-initiated install: prompt() + the choice outcome.
   *  'unavailable' when no prompt was captured (the caller opens the
   *  manual hint instead). */
  promptInstall(): Promise<InstallOutcome>;
}

export function createInstallPromptTracker(
  deps: InstallPromptTrackerDeps,
): InstallPromptTracker {
  let deferred: BeforeInstallPromptEvent | null = null;
  let started = false;

  const onBeforeInstallPrompt = (event: Event): void => {
    // The preventDefault is MANDATORY: keeping the event for our own
    // button instead of the browser's arbitrary-timing mini-infobar.
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    installStore.getState().setCanInstall(true);
  };

  const onAppInstalled = (): void => {
    // The install completed (or the choice was already made) — the
    // prompt is spent.
    deferred = null;
    installStore.getState().setCanInstall(false);
  };

  return {
    start() {
      if (started) {
        return;
      }
      started = true;
      deps.target.addEventListener(
        'beforeinstallprompt',
        onBeforeInstallPrompt,
      );
      deps.target.addEventListener('appinstalled', onAppInstalled);
    },

    stop() {
      if (!started) {
        return;
      }
      started = false;
      deps.target.removeEventListener(
        'beforeinstallprompt',
        onBeforeInstallPrompt,
      );
      deps.target.removeEventListener('appinstalled', onAppInstalled);
    },

    getDeferredPrompt() {
      return deferred;
    },

    async promptInstall(): Promise<InstallOutcome> {
      if (deferred === null) {
        return 'unavailable';
      }
      const prompt = deferred;
      deferred = null;
      installStore.getState().setCanInstall(false);
      try {
        await prompt.prompt();
        const { outcome } = await prompt.userChoice;
        return outcome;
      } catch {
        // A throwing prompt() is the platform's problem — the manual
        // hint remains the honest fallback.
        return 'unavailable';
      }
    },
  };
}

// --- app singleton (main.tsx wires the window tracker at boot; the
// header reads it through here — the getSyncingRepository pattern) ----

let activeTracker: InstallPromptTracker | null = null;

export function setInstallTracker(tracker: InstallPromptTracker | null): void {
  activeTracker = tracker;
}

export function getInstallTracker(): InstallPromptTracker | null {
  return activeTracker;
}
