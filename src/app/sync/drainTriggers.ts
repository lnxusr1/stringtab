/**
 * Outbox drain triggers (P2.4; 03 SR-3 + SY-3; 02 §Sync model).
 *
 * The AUTOMATIC trigger set (03 SR-3 wording — these are the
 * triggers this module arms):
 *   - the `online` event (reconnect),
 *   - app focus / resume-from-background: the `focus` event AND
 *     `visibilitychange` back to visible (SR-3: "app focus (=
 *     resume-from-background)"; visibility is the mobile-safe
 *     signal — iOS backgrounding does not fire focus reliably),
 *   - a periodic tick. Judgment call: 30 s — the spec names no
 *     number; 30 s bounds worst-case staleness without hammering
 *     the API on a static library (documented in the report).
 *
 * P4 review item 8 (doc honesty): requestSync is NOT driven from
 * here exclusively. Direct callers OUTSIDE this module: the boot
 * sync and the sign-in sync (syncingRepository), and the MANUAL
 * "Sync now" trigger — the library appbar button (P4 mockup pass;
 * libraryStore.syncNow; recorded as a 03 SR-3 amendment). They run
 * the SAME single-flight drain + pull; they are lifecycle- or
 * user-initiated calls, not armed triggers, so this module's list
 * stays the automatic set.
 *
 * The repository's single-flight drain coalesces trigger storms
 * (online + focus + tick landing together) into one drain run —
 * see syncingRepository.requestSync.
 *
 * Event targets are injected (autosave.ts precedent) so unit tests
 * drive a hand-rolled fake in the node env; main.tsx wires the real
 * window/document.
 */

/** Minimal event-target surface (window/document in the browser). */
export interface EventTargetLike {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface DrainTriggerTargets {
  /** Source of `online`/`offline` events (window). */
  readonly network: EventTargetLike;
  /** Source of `focus` events (window). */
  readonly focus: EventTargetLike;
  /** Source of `visibilitychange` events (document). */
  readonly visibility: EventTargetLike;
  readonly isHidden: () => boolean;
}

export interface DrainTriggerOptions {
  /** Periodic tick interval (03 SR-3 "periodic tick"). Default
   *  30_000 ms — judgment call, see module doc. */
  readonly tickMs?: number;
  readonly setTimer?: (callback: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

export const DEFAULT_TICK_MS = 30_000;

/** Arms every drain trigger. `onTrigger` fires on each trigger;
 *  `onOffline` fires on the `offline` event (status refresh only —
 *  no drain runs offline). Returns the disarm function. */
export function armDrainTriggers(
  onTrigger: () => void,
  onOffline: () => void,
  targets: DrainTriggerTargets,
  options: DrainTriggerOptions = {},
): () => void {
  const tickMs = options.tickMs ?? DEFAULT_TICK_MS;
  const setTimer =
    options.setTimer ?? ((cb, ms) => globalThis.setInterval(cb, ms));
  const clearTimer =
    options.clearTimer ??
    ((handle) => globalThis.clearInterval(handle as never));

  const onOnline = (): void => onTrigger();
  const onFocus = (): void => onTrigger();
  const onVisibilityChange = (): void => {
    if (!targets.isHidden()) {
      onTrigger();
    }
  };
  const onOfflineEvent = (): void => onOffline();

  targets.network.addEventListener('online', onOnline);
  targets.network.addEventListener('offline', onOfflineEvent);
  targets.focus.addEventListener('focus', onFocus);
  targets.visibility.addEventListener('visibilitychange', onVisibilityChange);

  const tickHandle = tickMs > 0 ? setTimer(onTrigger, tickMs) : null;

  let armed = true;
  return () => {
    if (!armed) {
      return;
    }
    armed = false;
    targets.network.removeEventListener('online', onOnline);
    targets.network.removeEventListener('offline', onOfflineEvent);
    targets.focus.removeEventListener('focus', onFocus);
    targets.visibility.removeEventListener(
      'visibilitychange',
      onVisibilityChange,
    );
    if (tickHandle !== null) {
      clearTimer(tickHandle);
    }
  };
}
