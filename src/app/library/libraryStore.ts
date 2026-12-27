/**
 * Library store (P2.9; 05 FR-1.2.x; vanilla zustand — the headless
 * pattern of editorStore / sessionStore / syncStatusStore: flat state
 * + actions in one object, node-env-testable).
 *
 * The library is the cache-first projection of the user's songs
 * (FR-1.2.1 "Song list from server (cached locally)"): the list reads
 * the IDB cache (the sync layer keeps it complete — 03 Q5 cache-all +
 * delta pulls), and every mutation rides the SAME sync write feed as
 * editor edits (repo.writeSong / requestSongDelete — the outbox, the
 * drain, SY-1..7). Offline behavior follows 02 §PWA: the cached
 * library opens and edits offline; the queue drains on reconnect.
 *
 * The P2.4 findings this module honors:
 *  - FLUSH-BEFORE-SWAP (docs/sync-layer.md gotchas): every path that
 *    swaps the working song (open, new song, duplicate of the working
 *    song, slug edit of the working song) flushes the pending
 *    debounce FIRST — the debounced commit snapshots CURRENT state,
 *    so a mid-window swap would drop the previous song's edit.
 *  - The P2.4 test seam ("open song by id uses the real P1.11
 *    working-song pointer") is replaced by REAL navigation:
 *    openSongById drives the editor store; main.tsx's pointer
 *    subscription persists the swap.
 *
 * Judgment calls (reported in the chunk report):
 *  - Search/sort run client-side over the cached list (songList.ts) —
 *    offline-correct, instant; the server `?q=`/`?sort=` semantics
 *    are matched exactly.
 *  - P4 sort model: the store carries ONE {key, direction} state
 *    (songList.LibrarySort) shared by the table-head sort buttons
 *    and the toolbar select — they can never disagree. The default
 *    {updatedAt, desc} reproduces the legacy newest-first order
 *    byte-identically (songList.DEFAULT_LIBRARY_SORT); the click /
 *    select rules are the pure songList helpers the view composes.
 *  - The P1 seed demo record is EXCLUDED from the list, the recents
 *    and the backup: it is demo content, not a user song. Local-only
 *    UUID songs (created while logged out, SY-6 adoption) ARE listed.
 *  - Delete of the WORKING song swaps the editor to the next song
 *    (or a fresh one) WITHOUT flushing — the deleted song's
 *    uncommitted edits die with it (the user confirmed the delete;
 *    flushing would re-commit the record into cache and fight the
 *    eviction). RESIDUAL (documented, not fixed — P2.9 review
 *    footnote): the delete-vs-debounce ZOMBIE window — a debounce
 *    armed by the deleted song's last edit can fire AFTER the cache
 *    eviction but BEFORE the swap's hydrate re-arms the timer, and
 *    the commit re-saves the deleted record: the row flickers back
 *    into the list until the drain's tombstone eviction heals it
 *    (the self-healing flicker). Logged out there is no drain to
 *    heal it — the record stays until the next delete/reload. The
 *    fix is a cancel-pending API on the autosave controller; that
 *    surface does not exist yet, so the window is DOCUMENTED here
 *    rather than implied away.
 *  - Export reads the SERVER full list (the P2.3 songs-tests §15
 *    guarantee: one call, every active song) and unions it with the
 *    cache — cache documents win for shared ids (they carry any
 *    UNSYNCED edits; a backup should capture what the user HAS),
 *    server fills cache-evicted songs. Offline/unreachable → the
 *    cache-only fallback with a notice. A MID-LOOP failure (a
 *    per-song fetch dying — incl. 429 rate limiting) stops the
 *    merge and ships the union built SO FAR with an honest notice
 *    (a mostly-built envelope beats discarding it); the "a partial
 *    backup silently missing songs is worse than none" discipline
 *    stays for the ENVELOPE-integrity cases (a list failure that is
 *    not a transient server refusal surfaces instead).
 *  - Restore is merge-or-replace per 03 (the user chooses in the UI);
 *    envelope songs entries carry title/artist/album/document (see
 *    backup.ts — the `TabDocument[]` judgment call); slugs are NEVER
 *    carried — the server auto-derives them with the FR-1.2.2
 *    `-2`/`-3` suffixes. The working-song decision in replace mode
 *    happens AFTER the imports: the first IMPORTED song is the
 *    editor's replacement (deciding before the imports minted an
 *    extra "Untitled song" onto the sync feed — the P2.9 review
 *    finding).
 *  - Restore HONESTY (library batch-scale lane; 05 FR-1.2.4
 *    amendment): the completion notice enumerates per-song outcomes
 *    — "Restored k of N songs" / "Restored 198 of 200 — failed: A, B
 *    and N more" (the listed titles are BOUNDED; the overflow counts
 *    as "and N more"). A failed op does NOT abort the batch (the
 *    per-song posture import already uses) and NEVER rolls back:
 *    whatever enqueued STAYS enqueued (outbox semantics — the drain
 *    owns delivery). An unexpected throw outside the per-op guards
 *    still enumerates what landed (the error names the landed work —
 *    "restore failed after landing …" is honest, a bare failure
 *    after 190 songs is not).
 */

import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'preact/compat';
import type { PublicAccount } from '../storage/authApi';
import { ApiError, NetworkError } from '../storage/api';
import type { RemoteSongRepository } from '../storage/remoteRepository';
import type { CachedSongRecord, SongCache } from '../storage/songCache';
import type { SyncingRepository } from '../sync/syncingRepository';
import { plural } from '../sync/syncStatus';
import { SEED_SONG_ID } from '../state/seedEditorSong';
import { buildNewSong } from '../state/newSong';
import type { LibrarySongItem, LibrarySort } from './songList';
import { DEFAULT_LIBRARY_SORT, sortSongs } from './songList';
import type { SongNavigator } from './workingSong';
import type { BackupFileWriter } from './backupFile';
import {
  BackupParseError,
  DUPLICATE_TITLE_SUFFIX,
  buildBackupEnvelope,
  parseBackupEnvelope,
  planRestore,
  serializeBackupEnvelope,
  type BackupSongEntry,
  type ExistingSongView,
} from './backup';
import { slugError, slugTakenError, titleError } from './validation';
import {
  normalizeSongArtist,
  normalizeSongComments,
  normalizeSongCopyright,
  normalizeSongTags,
  songTagsEqual,
} from './tags';

/** FR-1.2.6: a quarantined create whose code is song_limit_reached —
 *  the "library full" error state the create UI surfaces. */
export interface CapErrorView {
  readonly songId: string;
  readonly title: string;
}

/** Restore honesty (library batch-scale lane): the completion notice
 *  enumerates failed titles up to this bound, then "and N more" — a
 *  200-song restore that failed wholesale must not dump 200 titles
 *  into one notice. Judgment call (reported): 5 listed + the count. */
export const MAX_LISTED_RESTORE_FAILURES = 5;

/** One recents entry (FR-12.1.3 — resolved title + id). */
export interface RecentSongView {
  readonly id: string;
  readonly title: string;
}

/** Structural editor surface the store needs (the real editor store
 *  satisfies it; tests inject a recorder). */
export interface LibraryEditorTarget {
  getState(): { readonly songId: string };
  hydrateSong(song: {
    readonly id: string;
    readonly title: string;
    readonly document: CachedSongRecord['document'];
    readonly tags?: readonly string[];
  }): void;
  renameCurrentSong(title: string): void;
  /** Library-tags lane: the working song's tag list — the ONE store
   *  action (editorStore.setSongTags) the settings dialog routes the
   *  working song through (the sidebar chip field calls it directly;
   *  one action, two surfaces — they cannot disagree). */
  setSongTags(tags: readonly string[]): void;
  /** Artist lane (05 FR-1.2 amendment): the working song's artist —
   *  the ONE store action (editorStore.setSongArtist) the settings
   *  dialog routes the working song through (normalization is the
   *  shared rule — library/tags.ts; one action, two write paths). */
  setSongArtist(artist: string | null): void;
  /** Comments/copyright lane (owner request): the working song's
   *  comments — the ONE store action (editorStore.setSongComments)
   *  the settings dialog routes the working song through (same
   *  discipline as the artist: one action, two write paths). */
  setSongComments(comments: string | null): void;
  /** Comments/copyright lane: the working song's copyright — the
   *  ONE store action (editorStore.setSongCopyright), the copyright
   *  sibling of {@link LibraryEditorTarget.setSongComments}. */
  setSongCopyright(copyright: string | null): void;
}

export interface LibraryStoreDeps {
  readonly cache: SongCache;
  /** The API side (SR-1): the export's server full-list + per-song
   *  fetch. Mutations never go through here — they ride the sync
   *  repository's write feed. */
  readonly remote: RemoteSongRepository;
  readonly getRepository: () => SyncingRepository | null;
  /** Backup provenance (03: the account block — restore ignores it). */
  readonly getAccount: () => PublicAccount | null;
  readonly fileWriter: BackupFileWriter;
  readonly editor: LibraryEditorTarget;
  readonly navigator: SongNavigator;
  readonly isOnline: () => boolean;
  readonly now?: () => number;
}

export interface LibraryState {
  /** The full cached library (unfiltered — search/sort project it). */
  readonly items: readonly LibrarySongItem[];
  readonly recents: readonly RecentSongView[];
  readonly query: string;
  /** P4 sort model: key + direction (songList.LibrarySort) — the
   *  table-head buttons and the toolbar select ride this ONE field. */
  readonly sort: LibrarySort;
  /** Library-tags lane (05 FR-1.2 amendment): the single-active tag
   *  filter (the toolbar dropdown chip — null = All). One field, one
   *  meaning: the dropdown AND the row badges write it, the list
   *  reads it (visibleSongs). */
  readonly tagFilter: string | null;
  /** User-facing action failure (export/restore/mutation). */
  readonly error: string | null;
  /** User-facing success/progress notice. */
  readonly notice: string | null;
  /** FR-1.2.6 quarantined-create surfacing. */
  readonly capErrors: readonly CapErrorView[];
  /** Export/restore in flight (buttons disable; progress shows). */
  readonly busy: boolean;
}

export interface LibraryActions {
  /** Re-reads the cache (list + recents). Called on mount, after
   *  every mutation, and on sync-status transitions (the view's
   *  effect — the cache changes under the store during pulls). */
  load(): Promise<void>;
  setQuery(query: string): void;
  /** Library-tags lane: set/clear the single-active tag filter (the
   *  toolbar dropdown's onChange — null = All). The row badges write
   *  the same field (click = filter by that tag). */
  setTagFilter(tag: string | null): void;
  /** Lands a full {key, direction} state — the view composes it via
   *  the pure songList rule (sortStateAfterHeaderClick: the table-head
   *  buttons are the ONE sort surface at every width — the toolbar
   *  select was removed at owner direction). */
  setSort(sort: LibrarySort): void;
  clearError(): void;
  clearNotice(): void;
  /** Surfaces a user-facing error (the view's parse-failure path —
   *  the error area is the view's one honest surface). */
  reportError(message: string): void;
  /** FR-1.2.2 create: fresh song via the sync feed (create entry when
   *  authenticated) + becomes the working song (flush-first).
   *  Resolves with the new song id (null on failure). */
  createSong(): Promise<string | null>;
  /** FR-1.2.1 open: flush-first navigation; resolves false when the
   *  record is gone (the list reloads + the error surfaces). */
  openSong(songId: string): Promise<boolean>;
  /** FR-1.2.2 rename. The working song goes through the editor store
   *  (single source of truth — the autosave commit carries it);
   *  other songs through the cache write feed. */
  renameSong(songId: string, title: string): Promise<boolean>;
  /** Library-tags lane (05 FR-1.2 amendment): set a song's tag list.
   *  THE routing wrapper for the two editing surfaces: the working
   *  song rides the editor store's ONE action (setSongTags) + the
   *  flush-before-reflect discipline; other songs ride the cache
   *  write feed (no editor state exists for them). Normalization is
   *  the shared rule (library/tags.ts) — both routes write the same
   *  trimmed/deduped list. Resolves false on failure (the store
   *  carries the error). */
  setSongTags(songId: string, tags: readonly string[]): Promise<boolean>;
  /** Artist lane (05 FR-1.2 amendment): set a song's artist —
   *  mirrors renameSong's shape (FR-1.2.2). The working song goes
   *  through the editor store's ONE action (setSongArtist) + the
   *  flush-before-reflect discipline; other songs through the cache
   *  write feed. Normalization is the shared rule (library/tags.ts —
   *  trim; empty = unattributed): an identical value queues nothing.
   *  Resolves false on failure (the store carries the error). */
  setSongArtist(songId: string, artist: string): Promise<boolean>;
  /** Comments/copyright lane (owner request): set a song's comments
   *  — mirrors setSongArtist's shape verbatim. The working song goes
   *  through the editor store's ONE action (setSongComments) + the
   *  flush-before-reflect discipline; other songs through the cache
   *  write feed. Normalization is the shared rule (library/tags.ts —
   *  trim; empty = absent): an identical value queues nothing.
   *  Resolves false on failure (the store carries the error). */
  setSongComments(songId: string, comments: string): Promise<boolean>;
  /** Comments/copyright lane: set a song's copyright — the same
   *  shape as {@link LibraryActions.setSongComments} (the copyright
   *  sibling). Resolves false on failure. */
  setSongCopyright(songId: string, copyright: string): Promise<boolean>;
  /** FR-1.2.5 slug edit (rides the outbox like any mutation). */
  editSlug(songId: string, slug: string): Promise<boolean>;
  /** FR-1.2.2 duplicate: new UUID, "<title> (copy)", document copy;
   *  the server derives the slug (FR-1.2.2 auto-suffix rule). Does
   *  NOT open the copy — the library stays put. */
  duplicateSong(songId: string): Promise<boolean>;
  /** FR-1.2.2 delete. The caller owns the confirm dialog (03 SR-5
   *  discipline: destructive actions confirm BEFORE the work). */
  deleteSong(songId: string): Promise<void>;
  /** FR-1.2.4 export: build the envelope + hand it to the file
   *  writer. Resolves with the song count (null on failure). */
  exportBackup(): Promise<number | null>;
  /** FR-1.2.4 restore: parse + plan + execute (03 merge/replace). */
  restoreBackup(
    text: string,
    mode: 'merge' | 'replace',
  ): Promise<number | null>;
  /** FR-1.2.6: re-derive the cap-error banner from the quarantine. */
  refreshCapErrors(): Promise<void>;
  /** The appbar "Sync now" (mockup library chrome): rides the
   *  repository's trigger entry point (drain-then-pull, single-flight).
   *  Offline the drain stays honestly blocked — the sync status text
   *  carries the truth (SY-5); the button never pretends otherwise. */
  syncNow(): Promise<void>;
}

export type LibraryStoreState = LibraryState & LibraryActions;

/** The cache record projected to a list row. */
function toItem(record: CachedSongRecord): LibrarySongItem {
  return {
    id: record.id,
    title: record.title,
    artist: record.artist ?? null,
    // Comments/copyright lane: the record's header text rides the
    // projection like the artist (the settings dialog prefills from
    // it; absent = no record value — the legacy sidecar keeps its
    // own export fallback, 04 precedence ruling).
    comments: record.comments,
    copyright: record.copyright,
    // Library-tags lane: defensive normalize (the write surfaces
    // already normalize; a legacy/foreign record degrades to its
    // string members instead of poisoning the list).
    tags: normalizeSongTags(record.tags ?? []),
    updatedAtMs: record.updatedAt,
    serverUpdatedAt: record.serverUpdatedAt ?? null,
    version: record.version ?? 0,
    slug: record.slug ?? null,
    conflicted: record.conflicted === true,
    localOnly: (record.version ?? 0) === 0,
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof BackupParseError) {
    return error.message; // user-facing by construction
  }
  if (error instanceof NetworkError) {
    return 'The server is unreachable — try again when you are back online.';
  }
  if (error instanceof ApiError) {
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

/** The landed-work phrase for the restore honesty error ("failed
 *  AFTER landing …" — an unexpected throw past the per-op guards
 *  must not erase what already enqueued). Empty = nothing landed. */
export function describeLandedRestoreWork(
  deletedSongs: number,
  importedSongs: number,
): string {
  const parts: string[] = [];
  if (importedSongs > 0) {
    parts.push(
      `${importedSongs} ${plural(importedSongs, 'imported song', 'imported songs')}`,
    );
  }
  if (deletedSongs > 0) {
    parts.push(
      `${deletedSongs} ${plural(deletedSongs, 'deleted song', 'deleted songs')}`,
    );
  }
  return parts.join(' and ');
}

/** The failed-title enumeration for the restore notice: bounded
 *  listing + "and N more" (MAX_LISTED_RESTORE_FAILURES — a 200-song
 *  wholesale failure must not dump 200 titles into one notice). */
function failedTitlesClause(titles: readonly string[]): string {
  const listed = titles.slice(0, MAX_LISTED_RESTORE_FAILURES);
  const overflow = titles.length - listed.length;
  const suffix = overflow > 0 ? ` and ${overflow} more` : '';
  return ` — failed: ${listed.join(', ')}${suffix}.`;
}

export function createLibraryStore(deps: LibraryStoreDeps) {
  const now = deps.now ?? (() => Date.now());

  return createStore<LibraryStoreState>()((set, get) => {
    /** The working-song swap after a delete: NO flush (the deleted
     *  song's edits die with it — see the module doc). */
    const swapWorkingSongIfDeleted = async (
      deletedSongId: string,
    ): Promise<void> => {
      if (deps.editor.getState().songId !== deletedSongId) {
        return;
      }
      await get().load();
      // The "next song" is the first row of the CURRENT sort — NOT
      // the raw IDB key order (arbitrary UUID-lexicographic): the
      // user sees the list in this order, so the swap should agree
      // with what they see (P2.9 review footnote).
      const next = sortSongs(get().items, get().sort)[0];
      let hydrated = false;
      if (next !== undefined) {
        const record = await deps.cache.loadSong(next.id);
        if (record !== null) {
          deps.editor.hydrateSong(record);
          hydrated = true;
        }
      }
      if (!hydrated) {
        // No replacement (or its record vanished): a fresh song —
        // flush-free, like the delete itself.
        const song = buildNewSong();
        await deps.getRepository()?.writeSong({
          id: song.id,
          title: song.title,
          document: song.document,
          updatedAt: now(),
        });
        deps.editor.hydrateSong(song);
      }
    };

    /** The replace-restore working-song swap (P2.9 review MUST-FIX):
     *  the FIRST IMPORTED song is the replacement when the backup
     *  has one — its cache record exists (writeSong committed it) —
     *  and the backup's order is deterministic. An empty backup
     *  falls through to the delete-swap posture (the next song in
     *  the current sort, or a fresh one — same as deleting the last
     *  song). Deciding BEFORE the imports is what minted the extra
     *  "Untitled song" onto the sync feed: at that moment the
     *  library was empty, so the fresh-song branch always fired. */
    const swapWorkingSongAfterRestore = async (
      firstImportedId: string | null,
      deletedWorkingSongId: string,
    ): Promise<void> => {
      if (firstImportedId !== null) {
        const record = await deps.cache.loadSong(firstImportedId);
        if (record !== null) {
          deps.editor.hydrateSong(record);
          return;
        }
      }
      await swapWorkingSongIfDeleted(deletedWorkingSongId);
    };

    return {
      items: [],
      recents: [],
      query: '',
      sort: DEFAULT_LIBRARY_SORT,
      tagFilter: null,
      error: null,
      notice: null,
      capErrors: [],
      busy: false,

      async load() {
        try {
          const records = await deps.cache.listSongs();
          const items = records
            .filter((record) => record.id !== SEED_SONG_ID)
            .map(toItem);
          // Recents (FR-12.1.3): resolve titles from the cache; ids
          // whose record is gone (deleted) drop out silently.
          const recentIds = await deps.cache.loadRecentSongIds();
          const recents: RecentSongView[] = [];
          for (const id of recentIds) {
            if (id === SEED_SONG_ID) {
              continue;
            }
            const record = await deps.cache.loadSong(id);
            if (record !== null) {
              recents.push({ id, title: record.title });
            }
          }
          set({ items, recents });
        } catch (error) {
          // SR-4 posture: the cache is disposable — a read failure
          // degrades to an empty library + an honest error, never a
          // wedge.
          set({
            items: [],
            recents: [],
            error: `Could not read the local library: ${errorMessage(error)}`,
          });
        }
      },

      setQuery(query) {
        set({ query });
      },

      setTagFilter(tag) {
        set({ tagFilter: tag });
      },

      setSort(sort) {
        set({ sort });
      },

      clearError() {
        set({ error: null });
      },

      clearNotice() {
        set({ notice: null });
      },

      reportError(message) {
        set({ error: message });
      },

      async createSong() {
        set({ error: null });
        try {
          const songId = await deps.navigator.createAndOpenSong();
          await get().load();
          return songId;
        } catch (error) {
          set({ error: errorMessage(error) });
          return null;
        }
      },

      async openSong(songId) {
        set({ error: null });
        const opened = await deps.navigator.openSongById(songId);
        if (!opened) {
          await get().load();
          set({ error: 'That song is no longer available.' });
        }
        return opened;
      },

      async renameSong(songId, title) {
        set({ error: null });
        const trimmed = title.trim();
        const invalid = titleError(trimmed);
        if (invalid !== null) {
          set({ error: invalid });
          return false;
        }
        try {
          if (deps.editor.getState().songId === songId) {
            // The working song: the editor store is the single source
            // of truth — the rename rides the NEXT autosave commit
            // (cache + outbox, like any edit). Flush right after so
            // the library reflects it without waiting out the
            // debounce window.
            deps.editor.renameCurrentSong(trimmed);
            await deps.navigator.flushPendingEdits();
          } else {
            const repo = deps.getRepository();
            const record = await deps.cache.loadSong(songId);
            if (record === null || repo === null) {
              set({ error: 'That song is no longer available.' });
              return false;
            }
            await repo.writeSong({
              ...record,
              title: trimmed,
              updatedAt: now(),
            });
          }
          await get().load();
          return true;
        } catch (error) {
          set({ error: errorMessage(error) });
          return false;
        }
      },

      async setSongTags(songId, tags) {
        set({ error: null });
        // Normalization is the ONE rule (library/tags.ts) — the same
        // list the editor action would normalize to, so the two
        // routes can never disagree.
        const normalized = normalizeSongTags(tags);
        try {
          if (deps.editor.getState().songId === songId) {
            // The working song: the editor store's ONE action is the
            // single source of truth (the sidebar chip field rides
            // the same action); flush right after so the library
            // reflects the tags without waiting out the debounce
            // window (the renameSong discipline, verbatim).
            deps.editor.setSongTags(normalized);
            await deps.navigator.flushPendingEdits();
          } else {
            const repo = deps.getRepository();
            if (repo === null) {
              set({ error: 'Sync is unavailable — sign in to edit tags.' });
              return false;
            }
            const record = await deps.cache.loadSong(songId);
            if (record === null) {
              set({ error: 'That song is no longer available.' });
              return false;
            }
            if (songTagsEqual(normalized, normalizeSongTags(record.tags))) {
              return true; // no-op — nothing to queue
            }
            await repo.writeSong({
              ...record,
              tags: normalized,
              updatedAt: now(),
            });
          }
          await get().load();
          return true;
        } catch (error) {
          set({ error: errorMessage(error) });
          return false;
        }
      },

      async setSongArtist(songId, artist) {
        set({ error: null });
        // Normalization is the ONE rule (library/tags.ts) — the same
        // value the editor action would normalize to, so the two
        // routes can never disagree (renameSong discipline, verbatim).
        const normalized = normalizeSongArtist(artist);
        try {
          if (deps.editor.getState().songId === songId) {
            // The working song: the editor store's ONE action is the
            // single source of truth; flush right after so the library
            // reflects the artist without waiting out the debounce
            // window (the renameSong discipline, verbatim). An
            // identical value is the action's no-op (no undo entry).
            deps.editor.setSongArtist(normalized);
            await deps.navigator.flushPendingEdits();
          } else {
            const repo = deps.getRepository();
            if (repo === null) {
              set({ error: 'Sync is unavailable — sign in to edit artists.' });
              return false;
            }
            const record = await deps.cache.loadSong(songId);
            if (record === null) {
              set({ error: 'That song is no longer available.' });
              return false;
            }
            if (normalized === (record.artist ?? null)) {
              return true; // no-op — nothing to queue
            }
            await repo.writeSong({
              ...record,
              artist: normalized,
              updatedAt: now(),
            });
          }
          await get().load();
          return true;
        } catch (error) {
          set({ error: errorMessage(error) });
          return false;
        }
      },

      async setSongComments(songId, comments) {
        set({ error: null });
        // Normalization is the ONE rule (library/tags.ts) — the same
        // value the editor action would normalize to, so the two
        // routes can never disagree (setSongArtist discipline,
        // verbatim).
        const normalized = normalizeSongComments(comments);
        try {
          if (deps.editor.getState().songId === songId) {
            // The working song: the editor store's ONE action is the
            // single source of truth; flush right after so the
            // library reflects the comments without waiting out the
            // debounce window. An identical value is the action's
            // no-op (no undo entry).
            deps.editor.setSongComments(normalized);
            await deps.navigator.flushPendingEdits();
          } else {
            const repo = deps.getRepository();
            if (repo === null) {
              set({ error: 'Sync is unavailable — sign in to edit comments.' });
              return false;
            }
            const record = await deps.cache.loadSong(songId);
            if (record === null) {
              set({ error: 'That song is no longer available.' });
              return false;
            }
            if (normalized === (record.comments ?? null)) {
              return true; // no-op — nothing to queue
            }
            await repo.writeSong({
              ...record,
              comments: normalized,
              updatedAt: now(),
            });
          }
          await get().load();
          return true;
        } catch (error) {
          set({ error: errorMessage(error) });
          return false;
        }
      },

      async setSongCopyright(songId, copyright) {
        set({ error: null });
        // The copyright sibling of setSongComments — the same ONE
        // rule, the same routing shape (setSongArtist discipline).
        const normalized = normalizeSongCopyright(copyright);
        try {
          if (deps.editor.getState().songId === songId) {
            deps.editor.setSongCopyright(normalized);
            await deps.navigator.flushPendingEdits();
          } else {
            const repo = deps.getRepository();
            if (repo === null) {
              set({
                error: 'Sync is unavailable — sign in to edit copyright.',
              });
              return false;
            }
            const record = await deps.cache.loadSong(songId);
            if (record === null) {
              set({ error: 'That song is no longer available.' });
              return false;
            }
            if (normalized === (record.copyright ?? null)) {
              return true; // no-op — nothing to queue
            }
            await repo.writeSong({
              ...record,
              copyright: normalized,
              updatedAt: now(),
            });
          }
          await get().load();
          return true;
        } catch (error) {
          set({ error: errorMessage(error) });
          return false;
        }
      },

      async editSlug(songId, slug) {
        set({ error: null });
        const invalid = slugError(slug);
        if (invalid !== null) {
          set({ error: invalid });
          return false;
        }
        try {
          const repo = deps.getRepository();
          if (repo === null) {
            set({ error: 'Sync is unavailable — sign in to edit slugs.' });
            return false;
          }
          // Flush-first when the target is the working song: the
          // record we rewrite must carry the FRESH document (the
          // debounced commit snapshots CURRENT state).
          if (deps.editor.getState().songId === songId) {
            await deps.navigator.flushPendingEdits();
          }
          const record = await deps.cache.loadSong(songId);
          if (record === null) {
            set({ error: 'That song is no longer available.' });
            return false;
          }
          if (record.slug === slug) {
            return true; // no-op — nothing to queue
          }
          // FR-1.2.5 mirror: unique per username among CURRENT songs
          // — checked against a FRESH cache read (the state's list
          // may lag a pull). The server stays authoritative (a race
          // lands as drain-time slug_taken → quarantine, SY-7).
          const allRecords = await deps.cache.listSongs();
          const taken = slugTakenError(
            slug,
            allRecords
              .filter((other) => other.id !== songId)
              .map((other) => other.slug),
          );
          if (taken !== null) {
            set({ error: taken });
            return false;
          }
          await repo.writeSong({ ...record, slug, updatedAt: now() });
          await get().load();
          return true;
        } catch (error) {
          set({ error: errorMessage(error) });
          return false;
        }
      },

      async duplicateSong(songId) {
        set({ error: null });
        try {
          const repo = deps.getRepository();
          if (repo === null) {
            set({
              error: 'Sync is unavailable — sign in to duplicate songs.',
            });
            return false;
          }
          // Flush-first when the SOURCE is the working song: the copy
          // must include the uncommitted edits (the debounced commit
          // snapshots CURRENT state).
          if (deps.editor.getState().songId === songId) {
            await deps.navigator.flushPendingEdits();
          }
          const record = await deps.cache.loadSong(songId);
          if (record === null) {
            set({ error: 'That song is no longer available.' });
            return false;
          }
          // FR-1.2.2: new client-generated UUID, "<title> (copy)".
          // The slug is NOT carried — the server auto-derives it from
          // the title with the `-2`/`-3` suffixes (the pinned
          // auto-suffix rule). Judgment call: artist/album/tags ride
          // along (a duplicate is a copy of the SONG, not just the
          // doc — the library-tags lane folds tags into the same
          // copy-the-song rule).
          await repo.writeSong({
            id: crypto.randomUUID(),
            title: `${record.title}${DUPLICATE_TITLE_SUFFIX}`,
            document: structuredClone(record.document),
            artist: record.artist ?? null,
            album: record.album ?? null,
            // Comments/copyright lane: a duplicate copies the SONG —
            // the header text rides along like the artist (the
            // sidecar is per-song: the copy starts fresh, the
            // legacy-fidelity fallback does not transfer — recorded).
            comments: record.comments ?? null,
            copyright: record.copyright ?? null,
            tags: normalizeSongTags(record.tags ?? []),
            updatedAt: now(),
          });
          await get().load();
          return true;
        } catch (error) {
          set({ error: errorMessage(error) });
          return false;
        }
      },

      async deleteSong(songId) {
        set({ error: null });
        try {
          const repo = deps.getRepository();
          if (repo === null) {
            set({ error: 'Sync is unavailable — sign in to delete songs.' });
            return;
          }
          // The outbox delete + local eviction (P2.4 wiring: the
          // record leaves the cache NOW — the row vanishes from the
          // list; the drain tombstones server-side; the delta
          // tombstone eviction is idempotent on top).
          await repo.requestSongDelete(songId);
          await swapWorkingSongIfDeleted(songId);
          await get().load();
        } catch (error) {
          set({ error: errorMessage(error) });
        }
      },

      async exportBackup() {
        set({ error: null, notice: null, busy: true });
        try {
          const account = deps.getAccount();
          if (account === null) {
            set({ error: 'Sign in to export your library backup.' });
            return null;
          }
          // Cache-first union (module doc judgment call): the cache
          // carries the freshest documents (unsynced edits included);
          // the SERVER full list (P2.3 songs-tests §15) fills
          // cache-evicted songs and guarantees completeness.
          const cacheRecords = (await deps.cache.listSongs()).filter(
            (record) => record.id !== SEED_SONG_ID,
          );
          const songs = new Map<string, BackupSongEntry>();
          for (const record of cacheRecords) {
            songs.set(record.id, {
              title: record.title,
              artist: record.artist ?? null,
              album: record.album ?? null,
              // Library-tags lane (envelope version 2): the cache's
              // tags ride the export (the cache carries the freshest
              // state — unsynced tag edits included).
              tags: normalizeSongTags(record.tags ?? []),
              // Comments/copyright lane (envelope version 3): the
              // record's header text rides the export like every
              // other song field (absent = the entry carries none —
              // a v2-era backup shape).
              comments: record.comments ?? null,
              copyright: record.copyright ?? null,
              document: record.document,
            });
          }
          let usedCacheFallback = false;
          let partialServerRead = false;
          if (deps.isOnline()) {
            try {
              const serverItems = await deps.remote.listSongs();
              for (const item of serverItems) {
                if (songs.has(item.id)) {
                  continue; // cache wins — it may carry unsynced edits
                }
                try {
                  const song = await deps.remote.getSong(item.id);
                  songs.set(song.id, {
                    title: song.title,
                    artist: song.artist,
                    album: song.album,
                    tags: song.tags,
                    comments: song.comments,
                    copyright: song.copyright,
                    document: song.document,
                  });
                } catch (error) {
                  if (error instanceof ApiError && error.status === 404) {
                    // Tombstoned between list and get — correctly absent.
                    continue;
                  }
                  // MID-LOOP failure (incl. 429 rate limiting — P2.9
                  // review footnote): stop merging and ship the union
                  // built so far (cache + the server songs already
                  // fetched) with an honest notice — a mostly-built
                  // envelope beats discarding it, and the notice keeps
                  // the export from being SILENTLY partial (the
                  // "worse than none" discipline stays for the
                  // envelope-integrity cases: a list failure that is
                  // not a transient server refusal surfaces below).
                  partialServerRead = true;
                  break;
                }
              }
            } catch (error) {
              // Offline/unreachable (or a server error): the
              // cache-only fallback keeps the escape hatch usable —
              // with an honest notice. Any OTHER failure surfaces
              // (a backup that silently misses songs is worse than
              // none — the envelope cannot be completed).
              const offline =
                error instanceof NetworkError ||
                (error instanceof ApiError &&
                  (error.status >= 500 || error.status === 401));
              if (!offline) {
                throw error;
              }
              usedCacheFallback = true;
            }
          } else {
            usedCacheFallback = true;
          }

          const exportedAt = new Date(now()).toISOString();
          const envelope = buildBackupEnvelope(
            {
              username: account.username,
              displayName: account.displayName,
              email: account.email,
              exportedAt,
            },
            [...songs.values()],
          );
          await deps.fileWriter.write(
            `stringtab-backup-${account.username}-${exportedAt.slice(0, 10)}.json`,
            serializeBackupEnvelope(envelope),
          );
          const count = songs.size;
          set({
            notice:
              `Exported ${count} song${count === 1 ? '' : 's'} to your backup file.` +
              (usedCacheFallback
                ? ' Exported from the local cache (the server was unreachable).'
                : partialServerRead
                  ? ' The server stopped answering mid-export — the file may be missing songs (everything in the local cache is included).'
                  : ''),
          });
          return count;
        } catch (error) {
          set({ error: `Backup export failed: ${errorMessage(error)}` });
          return null;
        } finally {
          set({ busy: false });
        }
      },

      async restoreBackup(text, mode) {
        set({ error: null, notice: null, busy: true });
        // Landed-work counters (the restore-honesty contract): the
        // OUTER catch reads them — a throw past the per-op guards
        // must still enumerate what enqueued (outbox semantics: what
        // enqueued STAYS enqueued; nothing rolls back).
        let landedDeletes = 0;
        let landedImports = 0;
        try {
          const envelope = parseBackupEnvelope(text);
          const existingRecords = (await deps.cache.listSongs()).filter(
            (record) => record.id !== SEED_SONG_ID,
          );
          const existing: ExistingSongView[] = existingRecords.map(
            (record) => ({ id: record.id, title: record.title }),
          );
          const plan = planRestore(envelope.songs, existing, mode);
          const repo = deps.getRepository();
          if (repo === null) {
            set({
              error: 'Sync is unavailable — sign in to restore a backup.',
            });
            return null;
          }

          // The working song id BEFORE the deletes — replace mode
          // may delete it. The swap DECISION happens AFTER the
          // imports (P2.9 review MUST-FIX): deciding before minted
          // an extra "Untitled song" onto the sync feed, because at
          // that moment the library was empty and the fresh-song
          // branch of the swap always fired.
          const workingSongId = deps.editor.getState().songId;

          // Replace mode: delete the current library first (03:
          // "replaces"). Each delete rides the outbox like any other
          // (works offline; the drain tombstones when reachable).
          // PER-OP GUARD (restore honesty): a failed delete leaves
          // the song in place; the batch continues (the per-song
          // posture confirmImport already uses) — and the notice
          // says so (a replace that silently kept songs is a lie).
          const deletedIds = new Set<string>();
          let failedDeletes = 0;
          for (const songId of plan.deletes) {
            try {
              await repo.requestSongDelete(songId);
              deletedIds.add(songId);
              landedDeletes += 1;
            } catch (error) {
              failedDeletes += 1;
              console.error(`Restore delete failed for song ${songId}`, error);
            }
          }

          // Imports: fresh client UUID per song (03 SY-1); slugs are
          // NOT carried — the server auto-derives them (FR-1.2.2
          // auto-suffix rule). Each create rides the sync feed.
          // PER-OP GUARD + outcome tracking (the library batch-scale
          // lane): the completion notice enumerates what landed.
          const failedImportTitles: string[] = [];
          let firstImportedId: string | null = null;
          for (const imported of plan.imports) {
            const songId = crypto.randomUUID();
            try {
              await repo.writeSong({
                id: songId,
                title: imported.title,
                document: imported.document,
                artist: imported.artist,
                album: imported.album,
                // Library-tags lane: the restored song's tags ride
                // the write feed like every other song field (empty =
                // untagged — a version-1 backup restores untagged).
                tags: imported.tags,
                // Comments/copyright lane (envelope version 3): the
                // restored song's header text rides the write feed
                // too (absent = no value — a version-2 backup
                // restores without it).
                comments: imported.comments,
                copyright: imported.copyright,
                updatedAt: now(),
              });
              landedImports += 1;
              // The FIRST LANDED import is the working-song
              // replacement candidate (a failed first import must
              // not claim the swap — its record never exists).
              if (firstImportedId === null) {
                firstImportedId = songId;
              }
            } catch (error) {
              failedImportTitles.push(imported.title);
              console.error(
                `Restore import failed for "${imported.title}"`,
                error,
              );
            }
          }

          // The working-song decision — AFTER the imports: if
          // replace mode DELETED the working song (a failed delete
          // keeps it — the swap only rides landed deletes), the
          // honest replacement is the FIRST IMPORTED song (its
          // cache record exists post-writeSong), never a freshly
          // minted one.
          if (deletedIds.has(workingSongId)) {
            await swapWorkingSongAfterRestore(firstImportedId, workingSongId);
          }
          await get().load();
          await get().refreshCapErrors();

          // The completion notice (restore honesty — 05 FR-1.2.4
          // amendment): the count ratio leads; failures enumerate
          // (bounded); the replace clause names what ACTUALLY went.
          const total = plan.imports.length;
          let notice =
            `Restored ${landedImports} of ${total} ` +
            `${plural(total, 'song', 'songs')} from the backup.`;
          if (mode === 'replace') {
            notice +=
              ` Replaced ${landedDeletes} existing ` +
              `${plural(landedDeletes, 'song', 'songs')}.`;
          }
          if (failedDeletes > 0) {
            notice +=
              ` ${failedDeletes} existing ` +
              `${plural(failedDeletes, 'song', 'songs')} could not be deleted (still in your library).`;
          }
          if (failedImportTitles.length > 0) {
            notice += failedTitlesClause(failedImportTitles);
          }
          if (landedImports > 0) {
            notice += ' They sync to your account like any other song.';
          }
          set({ notice });
          return landedImports;
        } catch (error) {
          // Past the per-op guards (parse/plan/swap/load failures):
          // the error names what ALREADY LANDED — a bare "failed"
          // after 190 songs is not honesty.
          const landed = describeLandedRestoreWork(
            landedDeletes,
            landedImports,
          );
          set({
            error:
              landed === ''
                ? `Backup restore failed: ${errorMessage(error)}`
                : `Backup restore failed after landing ${landed}: ${errorMessage(error)}`,
          });
          return null;
        } finally {
          set({ busy: false });
        }
      },

      async refreshCapErrors() {
        const repo = deps.getRepository();
        if (repo === null) {
          set({ capErrors: [] });
          return;
        }
        try {
          const ops = await repo.getQuarantinedOps();
          const capErrors: CapErrorView[] = ops
            .filter(
              (op) => op.op === 'create' && op.code === 'song_limit_reached',
            )
            .map((op) => ({ songId: op.songId, title: op.title }));
          set({ capErrors });
        } catch {
          // The quarantine read is best-effort: the sync panel still
          // carries the op (P2.4); the banner degrades to empty.
          set({ capErrors: [] });
        }
      },

      async syncNow() {
        // The repository owns the drain (single-flight); the store
        // only pulls the trigger. No session (local-only) → no
        // repository → the trigger is a no-op, and the status text
        // already states the local-only posture.
        await deps.getRepository()?.requestSync();
      },
    };
  });
}

export type LibraryStore = ReturnType<typeof createLibraryStore>;

// --- app singleton (main.tsx sets it at boot; LibraryView + the
// header switcher read it through the hook) ----------------------------

interface ActiveLibraryStore {
  subscribe(listener: () => void): () => void;
  getState(): LibraryStoreState;
}

let activeStore: ActiveLibraryStore | null = null;

export function setLibraryStore(store: ActiveLibraryStore | null): void {
  activeStore = store;
}

export function getLibraryStore(): LibraryStore | null {
  return activeStore as LibraryStore | null;
}

export const EMPTY_LIBRARY_STATE: LibraryState = {
  items: [],
  recents: [],
  query: '',
  sort: DEFAULT_LIBRARY_SORT,
  tagFilter: null,
  error: null,
  notice: null,
  capErrors: [],
  busy: false,
};

// Stable identities for useSyncExternalStore (the subscribe function
// must not change identity per render — activeStore is read through).
const subscribeToActive = (listener: () => void): (() => void) =>
  activeStore !== null ? activeStore.subscribe(listener) : () => {};

const getActiveState = (): LibraryStoreState =>
  activeStore !== null
    ? activeStore.getState()
    : (EMPTY_LIBRARY_STATE as LibraryStoreState);

/** Component side: the current library state (the hook survives the
 *  pre-boot window with the empty state). */
export function useLibraryState(): LibraryStoreState {
  return useSyncExternalStore(subscribeToActive, getActiveState);
}
