/**
 * Thin IndexedDB wrapper (P1.8; 02 §Tech stack — a thin CUSTOM wrapper
 * over IndexedDB, resolved in P0.5, no library; 03 §Storage).
 *
 * Scope of this module: the database plumbing ONLY — open with the 03
 * schema, promise wrappers around IDB requests/transactions. Store-
 * level concerns (what a cached song looks like) live in songCache.ts;
 * the editor-facing autosave policy lives in autosave.ts.
 *
 * Schema (03 §Storage, DB "stringtab"):
 *  - meta  (key/value): schemaVersion, sync markers, working-song
 *    pointer. SR-4: migrations gate on meta.schemaVersion.
 *  - songs (keyPath: id; indexes: accountId, title, updatedAt):
 *    cached song documents. Account scoping is by the accountId
 *    index, NOT per-account store names.
 *  - outbox (autoIncrement key — the drain order, 03 SY-1): queued
 *    local changes (P2.4; 02 §Sync model).
 *  - session (key/value): last-known signed-in account — UI state
 *    only; auth itself is the httpOnly cookie (02 §Backend, 03).
 *
 * Version history: v1 shipped the P1 local-only cache (meta + songs
 * with the full 03 index set — accountId sparse until P2.4). v2 adds
 * the outbox + session stores (P2.4). The upgrade callback is
 * idempotent, so an existing v1 database migrates by simply growing
 * the stores — songs/meta records are untouched (SR-4: the cache is
 * disposable, but outbox entries MUST survive migrations — store
 * creation cannot lose them).
 */

/** Product name decided in 01 Q3 (resolved v0.15) — 03 §Storage. */
export const DATABASE_NAME = 'stringtab';
export const DATABASE_VERSION = 2;

export const META_STORE = 'meta';
export const SONGS_STORE = 'songs';
export const OUTBOX_STORE = 'outbox';
export const SESSION_STORE = 'session';

/** meta keys owned by this layer. */
export const SCHEMA_VERSION_KEY = 'schemaVersion';
/** The song the editor had open at the end of the last session
 *  (P1.11 create-song persistence; 03 §Storage meta store). Absent
 *  on a fresh install → the seeded song is the working song. */
export const CURRENT_SONG_ID_KEY = 'currentSongId';
/** Per-device delta-pull marker (03 SY-3): the max `updatedAt`
 *  returned by the previous list fetch. Absent → the next pull is a
 *  full fetch (02 §Sync model, login sync). Cleared with the account
 *  cache on logout (SR-5) — a stale marker over a purged cache would
 *  silently skip older songs on the next login. */
export const LAST_SYNC_MARKER_KEY = 'lastSyncMarker';
/** The recents list for the P2.9 header song switcher (FR-12.1.3:
 *  "recents + browse library"): an ordered array of song ids, newest
 *  first, capped at RECENT_SONG_LIMIT. Pure UI state — a corrupt or
 *  missing record degrades to an empty list (SR-4 posture). */
export const RECENT_SONG_IDS_KEY = 'recentSongIds';

/** FR-12.1.3 recents cap (judgment call — the spec names no count;
 *  five recent songs fit a switcher popover without scrolling). */
export const RECENT_SONG_LIMIT = 5;

/** session store: the single last-known-account record key. */
export const SESSION_RECORD_KEY = 'current';

/** Memoized `openDatabase` factory: one handle per consumer module,
 *  with the chunk-4 review #4 failure posture — a FAILED open is never
 *  memoized (the next operation retries). Consumers: songCache,
 *  outbox, syncWrites, sessionStore — all in this directory (SR-1).
 */
export function createDatabaseOpener(): () => Promise<IDBDatabase> {
  let databasePromise: Promise<IDBDatabase> | null = null;
  return () => {
    if (databasePromise === null) {
      const opening = openDatabase();
      databasePromise = opening.catch((error: unknown) => {
        databasePromise = null;
        throw error;
      });
    }
    return databasePromise;
  };
}

/** Opens (or creates) the StringTab cache database with the 03 schema.
 *
 *  The upgrade callback is idempotent per SR-4: it only creates stores
 *  that do not exist yet, so re-running it on an already-migrated DB
 *  is a no-op.
 *
 *  @throws whatever the underlying IDB open rejects with (e.g.
 *  VersionError when another tab holds a newer version).
 */
export function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
      if (!db.objectStoreNames.contains(SONGS_STORE)) {
        const songs = db.createObjectStore(SONGS_STORE, { keyPath: 'id' });
        // 03 index set; P1 records are sparse on accountId (see module
        // doc — the index lands with P2.4 account scoping).
        songs.createIndex('accountId', 'accountId', { unique: false });
        songs.createIndex('title', 'title', { unique: false });
        songs.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        // 03: autoIncrement keyPath = the drain order (SY-1). No
        // keyPath field — the key IS the order; entries carry no id.
        db.createObjectStore(OUTBOX_STORE, { autoIncrement: true });
      }
      if (!db.objectStoreNames.contains(SESSION_STORE)) {
        db.createObjectStore(SESSION_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IDB open failed'));
  });
}

/** Promise wrapper for a single IDB request. */
export function requestAsPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IDB request failed'));
  });
}

/** Promise wrapper for transaction completion (fires on `complete`,
 *  NOT on individual request success — SR-2's atomicity depends on
 *  the whole transaction committing). */
export function transactionAsPromise(
  transaction: IDBTransaction,
): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('IDB transaction aborted'));
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('IDB transaction failed'));
  });
}
