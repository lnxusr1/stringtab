/**
 * Composed IndexedDB transactions for the sync layer (P2.4; SR-2).
 *
 * SR-2: "Every local write is transactional: update cached song +
 * append outbox entry in ONE IndexedDB transaction; crash mid-write
 * MUST NOT leave a cached edit without its outbox entry (or vice
 * versa)." This module owns the writes that SPAN the `songs` and
 * `outbox` stores — songCache.ts and outbox.ts each own their
 * single-store operations; anything touching both lands here so the
 * atomicity lives in exactly one place.
 *
 * Transaction discipline mirrors outbox.ts: single-request or
 * synchronously-created requests only — never a request created from
 * a promise continuation after an await (TransactionInactiveError
 * trap). The drain-stamp write is one put + one delete created in
 * the same synchronous pass.
 *
 * Crash-window analysis for the NON-composed leftovers (eviction
 * splits into a songs delete + an outbox scan-delete because the
 * scan needs a readonly pass — see outbox.ts):
 *   - songs record gone, outbox entries left behind → the drain's
 *     defensive path drops entries whose song record is missing
 *     (nothing to build a payload from) — no resurrection;
 *   - outbox entries gone, songs record left behind → the song sits
 *     clean in cache; the next delta pull re-delivers the server
 *     tombstone and evicts it again (SY-4 is idempotent).
 * Both orders converge; no silent loss either way.
 */

import {
  OUTBOX_STORE,
  SONGS_STORE,
  createDatabaseOpener,
  transactionAsPromise,
} from './idb';
import type { CachedSongRecord } from './songCache';
import type { OutboxEntryInput } from './outbox';

export interface SyncWrites {
  /** SR-2 local edit: cached song + outbox entry in ONE transaction.
   *  @returns the outbox entry's autoIncrement key (drain order). */
  commitLocalEdit(
    record: CachedSongRecord,
    entry: OutboxEntryInput,
  ): Promise<number>;
  /** Local song deletion (P2.9 library delete / SY-6 no-payload
   *  delete op): songs record removed + `delete` entry appended in
   *  ONE transaction. @returns the entry key. */
  commitLocalDelete(songId: string, entry: OutboxEntryInput): Promise<number>;
  /** Drain success for create/update: stamp the cache record with the
   *  server's version/metadata AND drop the drained entry in ONE
   *  transaction (a crash between the two would re-PUT a stale
   *  version — the exact 409-vs-self the design avoids). */
  commitDrainStamp(record: CachedSongRecord, entryKey: number): Promise<void>;
  /** SY-4 eviction: drop the cached record (tombstoned/unknown songs
   *  never resurrect). Outbox entries for the song are dropped by the
   *  caller's outbox.removeForSong — see the crash-window analysis
   *  in the module doc for why the split is safe. */
  commitSongEviction(songId: string): Promise<void>;
  /** SY-2 "keep server version": the server's record replaces the
   *  local one in ONE transaction (the caller drops the song's
   *  outbox entries right after — local edits are discarded by the
   *  user's explicit choice, never silently). */
  commitServerRecord(record: CachedSongRecord): Promise<void>;
}

export function createSyncWrites(): SyncWrites {
  const database = createDatabaseOpener();

  return {
    async commitLocalEdit(
      record: CachedSongRecord,
      entry: OutboxEntryInput,
    ): Promise<number> {
      const db = await database();
      const transaction = db.transaction(
        [SONGS_STORE, OUTBOX_STORE],
        'readwrite',
      );
      transaction.objectStore(SONGS_STORE).put(record);
      const keyRequest = transaction.objectStore(OUTBOX_STORE).put(entry);
      await transactionAsPromise(transaction);
      return Number(keyRequest.result);
    },

    async commitLocalDelete(
      songId: string,
      entry: OutboxEntryInput,
    ): Promise<number> {
      const db = await database();
      const transaction = db.transaction(
        [SONGS_STORE, OUTBOX_STORE],
        'readwrite',
      );
      transaction.objectStore(SONGS_STORE).delete(songId);
      const keyRequest = transaction.objectStore(OUTBOX_STORE).put(entry);
      await transactionAsPromise(transaction);
      return Number(keyRequest.result);
    },

    async commitDrainStamp(
      record: CachedSongRecord,
      entryKey: number,
    ): Promise<void> {
      const db = await database();
      const transaction = db.transaction(
        [SONGS_STORE, OUTBOX_STORE],
        'readwrite',
      );
      transaction.objectStore(SONGS_STORE).put(record);
      transaction.objectStore(OUTBOX_STORE).delete(entryKey);
      await transactionAsPromise(transaction);
    },

    async commitSongEviction(songId: string): Promise<void> {
      const db = await database();
      const transaction = db.transaction(SONGS_STORE, 'readwrite');
      transaction.objectStore(SONGS_STORE).delete(songId);
      await transactionAsPromise(transaction);
    },

    async commitServerRecord(record: CachedSongRecord): Promise<void> {
      const db = await database();
      const transaction = db.transaction(SONGS_STORE, 'readwrite');
      transaction.objectStore(SONGS_STORE).put(record);
      await transactionAsPromise(transaction);
    },
  };
}
