/**
 * Editor autosave (P1.8; SR-3 + FR-12.2.2 — NO manual save button
 * anywhere; the sync dot carries save state from P2.10 on).
 *
 * Policy (03 SR-3 / 06 P1.8):
 *  - trailing debounce: persist ≥2 s after the LAST document change;
 *  - flush hooks on `visibilitychange` (hidden) and the unload family
 *    (`beforeunload` + `pagehide` — pagehide is the mobile-safe
 *    variant SR-3 hints at; iOS suspends without firing beforeunload).
 *
 * P2.4 write target: the commit sinks into an {@link AutosaveTarget}
 * — structurally, anything with `saveSong(record)`. In P1 local-only
 * mode that is the song cache itself; with a session it is the sync
 * repository's write facade, which routes the commit through the
 * SR-2 transactional cache+outbox write (the debounce FEEDS the
 * outbox — the policy itself does not change).
 *
 * Accepted residual (06 Phase 1 exit criteria, verbatim scope): a
 * HARD kill inside the debounce window can lose the last uncommitted
 * edit — no hook can run on a hard kill, and the trailing debounce
 * means continuous typing defers the commit. The graceful-close path
 * (hooks) and the post-debounce kill path are both covered by e2e.
 * P2.4 note: a song created moments before a hard kill likewise has
 * no committed record — and therefore no outbox `create` entry —
 * yet; the same residual covers it (graceful close flushes).
 *
 * P2.9 flush contract (docs/sync-layer.md "Trailing debounce + song
 * swap"): the debounced commit snapshots the CURRENT store state, so
 * swapping working songs mid-window drops the previous song's
 * uncommitted edit. {@link AutosaveController.flushNow} therefore
 * RESOLVES when the commit's save has settled (the cache write AND,
 * with a session, the outbox enqueue), and P2.9's library navigation
 * awaits it BEFORE swapping — the flush-before-swap discipline. The
 * active controller is exposed through the
 * setAutosaveController/getAutosaveController holder (main.tsx sets
 * it at boot; the app singleton pattern matches syncingRepository.ts
 * / authApi.ts).
 *
 * The store dependency is typed structurally (subscribe/getState) so
 * unit tests can drive a plain store without DOM globals; the vitest
 * environment for src/app is `node`.
 */

import type { EditorState } from '../state/editorStore';
import type { CachedSongRecord } from './songCache';
import { songTagsEqual } from '../library/tags';

/** Where an autosave commit sinks: the P1 song cache, or (P2.4)
 *  the sync repository's write facade. */
export interface AutosaveTarget {
  saveSong(record: CachedSongRecord): Promise<void>;
}

/** SR-3: at least 2 s of quiet before a debounced commit. */
export const AUTOSAVE_DEBOUNCE_MS = 2000;

export interface AutosaveController {
  /** Commits the current document NOW (cancels any pending debounce).
   *  Resolves when the commit's save has settled — the P2.9
   *  flush-before-swap navigation awaits this before hydrating the
   *  next song (docs/sync-layer.md "Trailing debounce + song swap").
   *  Resolves immediately when nothing is pending (the unload family
   *  double-fires on a normal close — the second call must NOT
   *  re-commit). */
  flushNow(): Promise<void>;
  /** Detaches the store subscription and clears pending timers. */
  stop(): void;
}

export interface StartAutosaveOptions {
  /** Epoch-ms clock for record.updatedAt (tests inject). */
  readonly now?: () => number;
}

/** Minimal event-target surface for flush-hook injection (document /
 *  window in the browser; a hand-rolled fake in unit tests). */
export interface EventTargetLike {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface FlushHookTargets {
  /** Source of `visibilitychange` events (document). */
  readonly visibility: EventTargetLike;
  /** Sources of unload-family events (window: beforeunload/pagehide). */
  readonly unload: readonly EventTargetLike[];
  /** Whether the page is currently hidden (document.visibilityState). */
  readonly isHidden: () => boolean;
}

function buildRecord(state: EditorState, now: () => number): CachedSongRecord {
  return {
    id: state.songId,
    title: state.songTitle,
    // Library-tags lane: the tag list rides the record like songTitle
    // (the editor state is the single source of truth for the working
    // song — the sync feed's merge keeps the field when present).
    tags: state.songTags,
    // Artist lane (05 FR-1.2 amendment): the artist rides the record
    // like songTitle too — null = unattributed is a VALUE the merge
    // carries (the editor state owns the working song's artist; the
    // sync feed takes the field when present, artist/album posture).
    artist: state.songArtist,
    // Comments/copyright lane (owner request): the header text rides
    // the record like songArtist too — null = no value is a VALUE
    // the merge carries (the editor state owns the working song's
    // comments/copyright; the sync feed takes the field when
    // present, the artist posture verbatim).
    comments: state.songComments,
    copyright: state.songCopyright,
    document: state.document,
    updatedAt: now(),
  };
}

/** Subscribes to document mutations and persists them per SR-3.
 *
 *  @param store  the vanilla editor store (zustand/vanilla shape)
 *  @param target where commits sink (cache in P1 local-only mode;
 *                the syncing repository's writer with a session)
 */
export function startAutosave(
  store: {
    subscribe(
      listener: (state: EditorState, previous: EditorState) => void,
    ): () => void;
    getState(): EditorState;
  },
  target: AutosaveTarget,
  options: StartAutosaveOptions = {},
): AutosaveController {
  const now = options.now ?? (() => Date.now());
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  /** True when a document change awaits a commit (scheduled but not
   *  yet written). beforeunload AND pagehide both fire on a normal
   *  browser close — without this flag the unload family would commit
   *  the identical record twice (chunk-4 review nit). */
  let dirty = false;

  const commit = (): Promise<void> => {
    dirty = false;
    const record = buildRecord(store.getState(), now);
    // The WRITE stays fire-and-forget on the debounced path: a failed
    // write must never break editing — the cache is disposable (SR-4)
    // and the next edit re-attempts. The PROMISE is returned so
    // flush-first callers (P2.9 library navigation) can await the
    // commit before swapping working songs; the catch keeps it
    // resolved (a failed flush never blocks a swap).
    return target.saveSong(record).catch((error: unknown) => {
      console.error('Autosave: cache write failed', error);
    });
  };

  const schedule = (): void => {
    if (stopped) {
      return;
    }
    dirty = true;
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
    }
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      // Fire-and-forget on the debounced path (see commit()).
      void commit();
    }, AUTOSAVE_DEBOUNCE_MS);
  };

  const unsubscribe = store.subscribe((state, previous) => {
    // Only document mutations schedule a save; selection/zoom/etc.
    // are UI state and never persisted (UR-3 analog). Library-tags:
    // the tag list joins the schedule set (value comparison — an
    // identical list must NOT schedule, the same posture as title).
    // Artist lane: the artist joins it too (primitive comparison —
    // the store action's no-op gate and this comparison agree).
    // Comments/copyright lane: both fields join it too (same
    // primitive comparison — the no-op gates and this agree).
    if (
      state.document === previous.document &&
      state.songTitle === previous.songTitle &&
      songTagsEqual(state.songTags, previous.songTags) &&
      state.songArtist === previous.songArtist &&
      state.songComments === previous.songComments &&
      state.songCopyright === previous.songCopyright
    ) {
      return;
    }
    schedule();
  });

  return {
    flushNow() {
      // Nothing pending → nothing to write: the unload family fires
      // twice on a normal close (beforeunload + pagehide) and the
      // second call must NOT re-commit the identical record
      // (chunk-4 review nit).
      if (!dirty) {
        return Promise.resolve();
      }
      if (pendingTimer !== null) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      return commit();
    },
    stop() {
      stopped = true;
      if (pendingTimer !== null) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      unsubscribe();
    },
  };
}

// --- app singleton (main.tsx sets it at boot) ------------------------
//
// The flush-before-swap navigation (P2.9, library/workingSong.ts) and
// anything else that must commit the working song on demand reads the
// active controller through here — the same holder pattern as
// setSyncingRepository / setAuthApi.

let activeController: AutosaveController | null = null;

export function setAutosaveController(
  controller: AutosaveController | null,
): void {
  activeController = controller;
}

export function getAutosaveController(): AutosaveController | null {
  return activeController;
}

/** Registers the SR-3 flush hooks. Returns a detach function.
 *
 *  The flush is fire-and-forget like the debounced commit: on a real
 *  unload the async IDB transaction USUALLY still completes (the
 *  browser does not tear down in-flight IDB requests immediately),
 *  but this is best-effort by nature — the guaranteed durability
 *  boundary is the debounced commit, and the hard-kill-inside-window
 *  residual is accepted per 06. */
export function attachFlushHooks(
  controller: AutosaveController,
  targets: FlushHookTargets,
): () => void {
  const onVisibilityChange = (): void => {
    if (targets.isHidden()) {
      controller.flushNow();
    }
  };
  const onUnload = (): void => {
    controller.flushNow();
  };

  targets.visibility.addEventListener('visibilitychange', onVisibilityChange);
  for (const source of targets.unload) {
    source.addEventListener('beforeunload', onUnload);
    source.addEventListener('pagehide', onUnload);
  }

  return () => {
    targets.visibility.removeEventListener(
      'visibilitychange',
      onVisibilityChange,
    );
    for (const source of targets.unload) {
      source.removeEventListener('beforeunload', onUnload);
      source.removeEventListener('pagehide', onUnload);
    }
  };
}
