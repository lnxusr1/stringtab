/**
 * Song cache over IndexedDB (P1.8; SR-1 `LocalCache` role, 03 §Storage).
 *
 * P1 scope judgment call: the editor is ONE song at a time and there is
 * no account yet, so the cache holds the working song only. The record
 * shape and the `songs` store (id keyPath + 03 index set, see idb.ts)
 * are nonetheless the P2 LIBRARY shape: P2.4 extends the record with
 * the 03 `Song` fields (accountId, version, slug, artist/album, the
 * server timestamp) WITHOUT reshaping what is already here.
 *
 * SR-2 (transactional writes): the atomic "cached song + outbox entry
 * in ONE transaction" write lives in ./syncWrites.ts (it spans both
 * stores); this module owns the single-store song/meta operations.
 *
 * The cache is DISPOSABLE (SR-4): a corrupt or missing record never
 * blocks the app — the caller falls back to seed data and the record
 * is simply rewritten on the next edit.
 */

import type { TabDocument } from '../../core/model/types';
import { isDocumentValid } from '../../core/model/validate';
import {
  CURRENT_SONG_ID_KEY,
  LAST_SYNC_MARKER_KEY,
  META_STORE,
  RECENT_SONG_IDS_KEY,
  SONGS_STORE,
  createDatabaseOpener,
  requestAsPromise,
  transactionAsPromise,
} from './idb';

/** One cached song. P1 fields (id/title/document/updatedAt) plus the
 *  P2.4 additions toward the 03 `Song` — all optional so P1 records
 *  and seed data keep working untouched. */
export interface CachedSongRecord {
  readonly id: string;
  readonly title: string;
  readonly document: TabDocument;
  /** Epoch ms of the last cache write (drives the 03 `updatedAt`
   *  index + future LRU hygiene, 03 Q5). */
  readonly updatedAt: number;
  /** Owner account (03 `Song.accountId`; sparse until P2.4 account
   *  scoping — the songs-store index is already in place). */
  readonly accountId?: string;
  /** Server-blessed optimistic-concurrency version (03 SY-1).
   *  Absent/0 = never pushed to the server (local-only or newly
   *  created song — the first sync write enqueues a `create`). */
  readonly version?: number;
  readonly artist?: string | null;
  readonly album?: string | null;
  /** Comments/copyright lane (owner request): the song's TEF header
   *  text — graduated from the device-local import sidecar to the
   *  RECORD (synced, backed up, editable in the settings dialog).
   *  Normalized on every write surface (trim; empty = absent — null,
   *  library/tags.ts). ABSENT on legacy records (the sidecar keeps
   *  fidelity for sidecar-only imports — the export precedence
   *  ruling, 04); null/absent = the record carries no value. */
  readonly comments?: string | null;
  /** Comments/copyright lane: the same family as {@link
   *  CachedSongRecord.comments} — the TEF header copyright field. */
  readonly copyright?: string | null;
  /** Library-tags lane (05 FR-1.2 amendment): the song's tags —
   *  normalized on every write (trim/non-empty/dedupe —
   *  library/tags.ts). Absent = untagged (legacy records read empty;
   *  the consumers normalize defensively). Library-level metadata:
   *  it rides the cache, the outbox payload and the sync feed like
   *  any other song field, and stays OUT of the .tef file. */
  readonly tags?: readonly string[];
  /** URL-safe slug (FR-1.2.5); carried from the server, not edited
   *  in P2.4 (the slug editor lands with the P2.9 library UI). */
  readonly slug?: string;
  /** Server `updatedAt` (ISO 8601) — distinct from the cache-write
   *  timestamp above; the delta-pull marker compares THESE. */
  readonly serverUpdatedAt?: string;
  /** SY-2: the last drain hit 409 for this song — the user must
   *  resolve (keep server / overwrite) before it syncs again. */
  readonly conflicted?: boolean;
}

export interface SongCache {
  /** The cached record for `songId`, or null when absent/unreadable. */
  loadSong(songId: string): Promise<CachedSongRecord | null>;
  /** Writes (or replaces) the cached record. */
  saveSong(record: CachedSongRecord): Promise<void>;
  /** Drops the cached record (logout purge, SR-5, arrives with P2). */
  deleteSong(songId: string): Promise<void>;
  /** Every usable cached record (P2.4: conflict-state hydration at
   *  boot, the future P2.9 library list). Unusable records are
   *  filtered out — the cache is disposable (SR-4). */
  listSongs(): Promise<CachedSongRecord[]>;
  /** Drops EVERY cached song record (logout purge, SR-5 default).
   *  The outbox + mirror are purged by the caller's transaction flow,
   *  not here — this is the songs store only. */
  purgeSongs(): Promise<void>;
  /** The working-song pointer (meta store): the song id the editor
   *  had open at the end of the last session, or null on a fresh
   *  install (P1.11 create-song persistence). */
  loadCurrentSongId(): Promise<string | null>;
  /** Records the working song. Fire-and-forget at the call site —
   *  a failed pointer write degrades to the seed on next boot
   *  (SR-4 posture), never blocks editing. */
  saveCurrentSongId(songId: string): Promise<void>;
  /** The per-device delta-pull marker (03 SY-3): max `updatedAt` of
   *  the previous list fetch, or null → the next pull is a full
   *  fetch (02 §Sync model). */
  loadSyncMarker(): Promise<string | null>;
  saveSyncMarker(marker: string): Promise<void>;
  clearSyncMarker(): Promise<void>;
  /** The recents list (meta store): song ids, newest first, for the
   *  P2.9 header switcher (FR-12.1.3). Corrupt/absent records
   *  degrade to an empty list (SR-4 posture). */
  loadRecentSongIds(): Promise<string[]>;
  /** Replaces the recents list (the caller owns ordering + capping —
   *  see library/workingSong.ts recordRecentSong). */
  saveRecentSongIds(songIds: readonly string[]): Promise<void>;
}

/** Runtime shape guard for records read back from IDB. The cache is
 *  disposable (SR-4): anything that does not look like a usable song
 *  record is treated as absent, never thrown at the caller. */
function isCachedSongRecord(value: unknown): value is CachedSongRecord {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<CachedSongRecord>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.title === 'string' &&
    typeof candidate.updatedAt === 'number' &&
    typeof candidate.document === 'object' &&
    candidate.document !== null &&
    Array.isArray((candidate.document as TabDocument).tracks) &&
    (candidate.document as TabDocument).tracks.length > 0
  );
}

/** Shape is necessary but NOT sufficient (chunk-4 review #2): the
 *  core document validator also runs, because a record can pass the
 *  shape check and still be broken INSIDE (a note with an out-of-range
 *  string index, a non-array `measures`, …) — hydrating those would
 *  TypeError the renderer at boot. The validator itself can throw on
 *  deeply broken input; a throw is just another "not usable". Either
 *  way the record is treated as absent (SR-4) and boot falls back to
 *  the seed. */
function isUsableCachedSongRecord(value: unknown): value is CachedSongRecord {
  if (!isCachedSongRecord(value)) {
    return false;
  }
  try {
    return isDocumentValid(value.document);
  } catch {
    return false;
  }
}

/** IndexedDB-backed {@link SongCache}. One database handle is opened
 *  lazily and reused for the page's lifetime (createDatabaseOpener —
 *  the failure-clearing memoization lives in idb.ts). */
export function createIndexedDbSongCache(): SongCache {
  const database = createDatabaseOpener();

  return {
    async loadSong(songId: string): Promise<CachedSongRecord | null> {
      const db = await database();
      const transaction = db.transaction(SONGS_STORE, 'readonly');
      const record = await requestAsPromise(
        transaction.objectStore(SONGS_STORE).get(songId),
      );
      await transactionAsPromise(transaction);
      return isUsableCachedSongRecord(record) ? record : null;
    },

    async saveSong(record: CachedSongRecord): Promise<void> {
      const db = await database();
      const transaction = db.transaction(SONGS_STORE, 'readwrite');
      transaction.objectStore(SONGS_STORE).put(record);
      await transactionAsPromise(transaction);
    },

    async deleteSong(songId: string): Promise<void> {
      const db = await database();
      const transaction = db.transaction(SONGS_STORE, 'readwrite');
      transaction.objectStore(SONGS_STORE).delete(songId);
      await transactionAsPromise(transaction);
    },

    async listSongs(): Promise<CachedSongRecord[]> {
      const db = await database();
      const transaction = db.transaction(SONGS_STORE, 'readonly');
      const records = await requestAsPromise<unknown[]>(
        transaction.objectStore(SONGS_STORE).getAll(),
      );
      await transactionAsPromise(transaction);
      return records.filter(isUsableCachedSongRecord);
    },

    async purgeSongs(): Promise<void> {
      const db = await database();
      const transaction = db.transaction(SONGS_STORE, 'readwrite');
      transaction.objectStore(SONGS_STORE).clear();
      await transactionAsPromise(transaction);
    },

    async loadCurrentSongId(): Promise<string | null> {
      const db = await database();
      const transaction = db.transaction(META_STORE, 'readonly');
      const value = await requestAsPromise(
        transaction.objectStore(META_STORE).get(CURRENT_SONG_ID_KEY),
      );
      await transactionAsPromise(transaction);
      return typeof value === 'string' ? value : null;
    },

    async saveCurrentSongId(songId: string): Promise<void> {
      const db = await database();
      const transaction = db.transaction(META_STORE, 'readwrite');
      // Out-of-line keys: the meta store is key/value (idb.ts), so
      // the key is passed explicitly.
      transaction.objectStore(META_STORE).put(songId, CURRENT_SONG_ID_KEY);
      await transactionAsPromise(transaction);
    },

    async loadSyncMarker(): Promise<string | null> {
      const db = await database();
      const transaction = db.transaction(META_STORE, 'readonly');
      const value = await requestAsPromise(
        transaction.objectStore(META_STORE).get(LAST_SYNC_MARKER_KEY),
      );
      await transactionAsPromise(transaction);
      return typeof value === 'string' ? value : null;
    },

    async saveSyncMarker(marker: string): Promise<void> {
      const db = await database();
      const transaction = db.transaction(META_STORE, 'readwrite');
      transaction.objectStore(META_STORE).put(marker, LAST_SYNC_MARKER_KEY);
      await transactionAsPromise(transaction);
    },

    async clearSyncMarker(): Promise<void> {
      const db = await database();
      const transaction = db.transaction(META_STORE, 'readwrite');
      transaction.objectStore(META_STORE).delete(LAST_SYNC_MARKER_KEY);
      await transactionAsPromise(transaction);
    },

    async loadRecentSongIds(): Promise<string[]> {
      const db = await database();
      const transaction = db.transaction(META_STORE, 'readonly');
      const value = await requestAsPromise(
        transaction.objectStore(META_STORE).get(RECENT_SONG_IDS_KEY),
      );
      await transactionAsPromise(transaction);
      // SR-4 posture: anything that is not a string array reads as
      // "no recents" — the switcher shows the empty state.
      return Array.isArray(value) &&
        value.every((item) => typeof item === 'string')
        ? (value as string[])
        : [];
    },

    async saveRecentSongIds(songIds: readonly string[]): Promise<void> {
      const db = await database();
      const transaction = db.transaction(META_STORE, 'readwrite');
      // Out-of-line keys: the meta store is key/value (idb.ts), so
      // the key is passed explicitly.
      transaction
        .objectStore(META_STORE)
        .put([...songIds], RECENT_SONG_IDS_KEY);
      await transactionAsPromise(transaction);
    },
  };
}
