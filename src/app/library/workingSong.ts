/**
 * Working-song navigation (P2.9; the P2.4 flush-before-swap finding).
 *
 * docs/sync-layer.md, gotchas: "Trailing debounce + song swap: the
 * SR-3 commit snapshots the CURRENT store state; swapping songs
 * mid-window drops the previous song's uncommitted edit ... P2.9's
 * library song switcher MUST flush the pending commit before
 * swapping." This module owns that discipline:
 *
 *   openSongById  — flush the pending commit (cache + outbox, with a
 *                   session), THEN load the target and hydrate.
 *   createAndOpen — same flush first (the outgoing song's edits must
 *                   survive the swap), then the fresh song goes to
 *                   the sync write feed (create entry when
 *                   authenticated — "reuses P1.11 newSong + sync
 *                   create", P2.4's loadWorkingSong stays the read
 *                   path) and hydrates.
 *
 * P2.9 review finding (the flush→hydrate residual window): the load
 * between the flush and the hydrate can take a NETWORK round trip on
 * a cache miss, and the editor is interactive throughout — keystrokes
 * made in that window belong to the OUTGOING song and would die at
 * hydrate (the debounced commit snapshots CURRENT state). BOTH
 * methods therefore flush a SECOND time immediately before hydrate;
 * the second flush resolves as a no-op when the store is clean (the
 * autosave dirty flag). Docs honesty: docs/sync-layer.md and
 * docs/library.md state the double flush, not the single-flush shape.
 *
 * The navigator is dependency-injected (flush / load / write /
 * hydrate) so unit tests drive fakes; createAppSongNavigator() wires
 * the app singletons (autosave controller + syncing repository +
 * editor store) for the components.
 *
 * Judgment call (reported): the P1 sidebar "New song" button keeps
 * its P1 confirm-on-swap guard UNTOUCHED — the P1 e2e suite pins that
 * dialog (create-song.spec.ts), and the library provides the P2 path.
 * The library's own new-song action needs no confirm: the outgoing
 * song stays recoverable from the library (the guard's P1 rationale —
 * "cannot be reopened from the app afterwards" — no longer holds).
 */

import { buildNewSong } from '../state/newSong';
import { SEED_SONG_ID } from '../state/seedEditorSong';
import { editorStore } from '../state/editorStore';
import { getAutosaveController } from '../storage/autosave';
import { getSyncingRepository } from '../sync/syncingRepository';
import type { SongCache } from '../storage/songCache';
import { RECENT_SONG_LIMIT } from '../storage/idb';

/** Structural editor surface the navigator needs (the real editor
 *  store satisfies it; tests inject a recorder). */
export interface NavigatorEditorTarget {
  hydrateSong(song: {
    readonly id: string;
    readonly title: string;
    readonly document: import('../../core/model/types').TabDocument;
    readonly tags?: readonly string[];
    /** Artist lane (05 FR-1.2 amendment): the record's artist rides
     *  the swap like the tags (absent = unattributed). */
    readonly artist?: string | null;
    /** Comments/copyright lane (owner request): the record's header
     *  text rides the swap like the artist (absent = no record
     *  value — the legacy sidecar keeps its own export fallback). */
    readonly comments?: string | null;
    readonly copyright?: string | null;
  }): void;
}

export interface SongNavigatorDeps {
  /** Commits the pending debounce NOW (resolves when the save —
   *  cache + outbox — has settled). */
  readonly flushPendingEdits: () => Promise<void>;
  /** Cache-first read path (repo.loadWorkingSong). */
  readonly loadSong: (songId: string) => Promise<{
    readonly id: string;
    readonly title: string;
    readonly document: import('../../core/model/types').TabDocument;
    readonly tags?: readonly string[];
    readonly artist?: string | null;
    readonly comments?: string | null;
    readonly copyright?: string | null;
  } | null>;
  /** The sync write feed (repo.writeSong) — null-safe: the local
   *  navigator degrades to hydrate-only when no repository exists
   *  (unit-test edge; the app always has one). */
  readonly writeRecord: (record: {
    readonly id: string;
    readonly title: string;
    readonly document: import('../../core/model/types').TabDocument;
    readonly updatedAt: number;
    readonly artist?: string | null;
    readonly album?: string | null;
    readonly tags?: readonly string[];
  }) => Promise<void>;
  readonly editor: NavigatorEditorTarget;
  readonly now?: () => number;
}

export interface SongNavigator {
  /** Flushes the pending commit without swapping (the library
   *  mutations reuse this before touching the working song). */
  flushPendingEdits(): Promise<void>;
  /** Opens `songId` as the working song. Resolves false when the
   *  record is gone/unusable (the caller reloads the list). */
  openSongById(songId: string): Promise<boolean>;
  /** Creates a fresh song (P1.11 builder), feeds it to the sync
   *  write feed, and makes it the working song. Resolves with the
   *  new song id. */
  createAndOpenSong(): Promise<string>;
}

export function createSongNavigator(deps: SongNavigatorDeps): SongNavigator {
  const now = deps.now ?? (() => Date.now());

  return {
    flushPendingEdits() {
      return deps.flushPendingEdits();
    },

    async openSongById(songId: string): Promise<boolean> {
      // FLUSH-FIRST (the P2.4 finding): the outgoing song's uncommitted
      // edit must land in cache + outbox BEFORE the store swaps —
      // the debounced commit snapshots CURRENT state, so a mid-window
      // swap would drop it.
      await deps.flushPendingEdits();
      const record = await deps.loadSong(songId);
      if (record === null) {
        return false;
      }
      // FLUSH-AGAIN (the P2.9 review finding): the load above can
      // take a NETWORK round trip on a cache miss, and the editor is
      // interactive throughout — keystrokes made in that window
      // belong to the OUTGOING song and would die when hydrate
      // replaces the state. The second flush resolves as a no-op
      // when the store is clean (the autosave dirty flag).
      await deps.flushPendingEdits();
      deps.editor.hydrateSong(record);
      return true;
    },

    async createAndOpenSong(): Promise<string> {
      // Same discipline: the outgoing song (whatever it is) flushes
      // before the swap.
      await deps.flushPendingEdits();
      const song = buildNewSong();
      await deps.writeRecord({
        id: song.id,
        title: song.title,
        document: song.document,
        updatedAt: now(),
      });
      // FLUSH-AGAIN: the write window is interactive too — see
      // openSongById (keystrokes made inside it would die at hydrate).
      await deps.flushPendingEdits();
      deps.editor.hydrateSong(song);
      return song.id;
    },
  };
}

/** The app singleton navigator (main.tsx composition; components
 *  read it through here). */
export function createAppSongNavigator(): SongNavigator {
  return createSongNavigator({
    flushPendingEdits: async () => {
      await getAutosaveController()?.flushNow();
    },
    loadSong: async (songId) => {
      const repo = getSyncingRepository();
      return repo !== null ? repo.loadWorkingSong(songId) : null;
    },
    writeRecord: async (record) => {
      await getSyncingRepository()?.writeSong(record);
    },
    // The editor store is a zustand StoreApi — hydrateSong lives on
    // the STATE, so the adapter bridges (the store itself never
    // changes shape for this).
    editor: {
      hydrateSong: (song) => {
        editorStore.getState().hydrateSong(song);
      },
    },
  });
}

/** Records a song swap in the recents list (FR-12.1.3 "recents"):
 *  newest first, deduped, capped (RECENT_SONG_LIMIT). The P1 seed
 *  demo record is EXCLUDED — it is demo content, not a user song
 *  (judgment call, reported; the library list excludes it too). */
export async function recordRecentSong(
  cache: SongCache,
  songId: string,
): Promise<void> {
  if (songId === SEED_SONG_ID) {
    return;
  }
  const recents = await cache.loadRecentSongIds();
  const next = [songId, ...recents.filter((id) => id !== songId)].slice(
    0,
    RECENT_SONG_LIMIT,
  );
  await cache.saveRecentSongIds(next);
}
