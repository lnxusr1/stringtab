/**
 * Outbox store + localStorage durability mirror (P2.4; 03 §Storage,
 * SR-2/NFR-6; 02 §Sync model).
 *
 * The outbox is the device's change queue: `{songId, op, payload,
 * createdAt}` entries in an autoIncrement-keyed store — the KEY is
 * the drain order (03 SY-1). Payloads are whole-document snapshots
 * (03 Q6); `delete` ops carry no payload (the server tombstones by
 * songId).
 *
 * Durability mirror (SR-2 / 02 §Sync model): every entry is ALSO
 * mirrored to a small localStorage record. The IDB entry remains
 * AUTHORITATIVE; the mirror is only a boot-time recovery source
 * (restore entries missing from IDB — e.g. after an iOS store
 * eviction, NFR-6) and is purged as entries drain. Mirror writes are
 * best-effort: on QuotaExceededError the IDB write proceeds
 * unimpeded and the app degrades to IDB-only durability with a
 * one-time warning (the caller flips the status flag) — the mirror
 * never blocks or fails an edit.
 *
 * Judgment call (documented): the mirror is ONE localStorage key
 * holding a JSON array. Multi-tab concurrent edits can clobber each
 * other's mirror records (last-writer-wins on the array) — accepted:
 * IDB stays authoritative, so a clobbered mirror only weakens
 * crash-recovery durability, never correctness. Per-entry keys would
 * need key enumeration; the single key keeps the fake + product
 * surface tiny.
 *
 * Transaction discipline (real-IDB safety): every transaction here
 * contains EITHER a single request OR only requests created
 * synchronously before any await (a pending request keeps a
 * transaction alive; creating one from a promise continuation AFTER
 * awaiting another request is the classic TransactionInactiveError
 * trap). Multi-step scans therefore read in one transaction and
 * write in another — the operations are idempotent, and the sync
 * layer's defensive paths (dropping entries whose song vanished)
 * cover the crash window between them.
 */

import type { TabDocument } from '../../core/model/types';
import {
  OUTBOX_STORE,
  createDatabaseOpener,
  requestAsPromise,
  transactionAsPromise,
} from './idb';

export type OutboxOp = 'create' | 'update' | 'delete';

/** Whole-document snapshot riding an outbox entry (03 Q6). */
export interface OutboxPayload {
  readonly title: string;
  readonly document: TabDocument;
  readonly artist?: string | null;
  readonly album?: string | null;
  /** Library-tags lane (05 FR-1.2 amendment): the song's tags ride
   *  the queue snapshot like every other song field (present only
   *  when the cached record carries the field — the drain passes it
   *  through; absent = the server keeps its own). */
  readonly tags?: readonly string[];
  /** Comments/copyright lane (owner request): the header text rides
   *  the queue snapshot like every other song field (present only
   *  when the cached record carries the field — the drain passes it
   *  through; absent = the server keeps its own, the artist/album
   *  posture). */
  readonly comments?: string | null;
  /** Comments/copyright lane: the same family as {@link
   *  OutboxPayload.comments}. */
  readonly copyright?: string | null;
  /** FR-1.2.5 slug edit riding the queue (P2.9): present only when
   *  the song's cached record carries a user-edited slug. Absent =
   *  "keep the server's current slug" — the drained PUT omits the
   *  field and the server keeps the row's slug (SongService
   *  persistUpdate). */
  readonly slug?: string;
}

export interface OutboxEntryInput {
  readonly songId: string;
  readonly op: OutboxOp;
  /** null for `delete` ops (03: "delete ops carry no payload"). */
  readonly payload: OutboxPayload | null;
  /** Epoch ms at enqueue time. */
  readonly createdAt: number;
}

/** A persisted outbox entry: the input plus its drain-order key and
 *  SY-7 quarantine state. */
export interface OutboxEntry extends OutboxEntryInput {
  /** autoIncrement key — the drain order (03 SY-1). */
  readonly key: number;
  /** SY-7: a permanent 4xx parked this op; the queue flows around
   *  it and the user discards or re-queues it explicitly. */
  readonly quarantined: boolean;
  readonly quarantineCode?: string;
}

export interface OutboxStore {
  /** All entries in drain order (autoIncrement key order). */
  list(): Promise<OutboxEntry[]>;
  get(key: number): Promise<OutboxEntry | null>;
  remove(key: number): Promise<void>;
  /** Drops every entry for `songId` (SY-4 eviction, SY-2 keep-server
   *  discard). Returns how many entries were dropped — the caller
   *  names that count in confirmations/notes (SY-4/SY-7). */
  removeForSong(songId: string): Promise<number>;
  /** SY-7: parks an op (permanent 4xx). The caller passes the entry
   *  it holds (single put — no read-back; see the transaction
   *  discipline note in the module doc). */
  setQuarantined(entry: OutboxEntry, code: string): Promise<void>;
  /** SY-7 re-queue: clears the quarantine flag. A re-queued `create`
   *  re-snapshots the song's current cache state (edits survive) —
   *  the caller passes the fresh payload. */
  clearQuarantine(
    entry: OutboxEntry,
    payload: OutboxPayload | null,
  ): Promise<void>;
  /** Boot-time mirror restore: re-inserts a record under its original
   *  key (IDB is authoritative; the key only exists here when the IDB
   *  entry was lost). */
  restoreRecord(record: MirrorRecord): Promise<void>;
}

interface PersistedOutboxEntry extends OutboxEntryInput {
  readonly quarantined?: boolean;
  readonly quarantineCode?: string;
}

function toEntry(key: IDBValidKey, value: unknown): OutboxEntry | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const entry = value as PersistedOutboxEntry & Record<string, unknown>;
  if (
    typeof entry.songId !== 'string' ||
    (entry.op !== 'create' && entry.op !== 'update' && entry.op !== 'delete') ||
    typeof entry.createdAt !== 'number'
  ) {
    return null;
  }
  return {
    key: typeof key === 'number' ? key : Number(key),
    songId: entry.songId,
    op: entry.op,
    payload:
      entry.payload === null || typeof entry.payload === 'object'
        ? (entry.payload as OutboxEntryInput['payload'])
        : null,
    createdAt: entry.createdAt,
    quarantined: entry.quarantined === true,
    ...(typeof entry.quarantineCode === 'string'
      ? { quarantineCode: entry.quarantineCode }
      : {}),
  };
}

export function createOutboxStore(): OutboxStore {
  const database = createDatabaseOpener();

  return {
    async list(): Promise<OutboxEntry[]> {
      const db = await database();
      const transaction = db.transaction(OUTBOX_STORE, 'readonly');
      const store = transaction.objectStore(OUTBOX_STORE);
      // Both requests created SYNCHRONOUSLY (transaction safety —
      // module doc); values come back in key order.
      const [values, keys] = await Promise.all([
        requestAsPromise<unknown[]>(store.getAll()),
        requestAsPromise<IDBValidKey[]>(store.getAllKeys()),
      ]);
      await transactionAsPromise(transaction);
      const entries: OutboxEntry[] = [];
      keys.forEach((key, index) => {
        const entry = toEntry(key, values[index]);
        if (entry !== null) {
          entries.push(entry);
        }
      });
      return entries;
    },

    async get(key: number): Promise<OutboxEntry | null> {
      const db = await database();
      const transaction = db.transaction(OUTBOX_STORE, 'readonly');
      const value = await requestAsPromise<unknown>(
        transaction.objectStore(OUTBOX_STORE).get(key),
      );
      await transactionAsPromise(transaction);
      return toEntry(key, value);
    },

    async remove(key: number): Promise<void> {
      const db = await database();
      const transaction = db.transaction(OUTBOX_STORE, 'readwrite');
      transaction.objectStore(OUTBOX_STORE).delete(key);
      await transactionAsPromise(transaction);
    },

    async removeForSong(songId: string): Promise<number> {
      // Scan (readonly) and delete (readwrite) are SEPARATE
      // transactions — see the module doc's transaction discipline.
      // Idempotent: a crash between the two leaves entries behind,
      // and the next scan simply removes them again.
      const db = await database();
      const readTransaction = db.transaction(OUTBOX_STORE, 'readonly');
      const readStore = readTransaction.objectStore(OUTBOX_STORE);
      const [values, keys] = await Promise.all([
        requestAsPromise<unknown[]>(readStore.getAll()),
        requestAsPromise<IDBValidKey[]>(readStore.getAllKeys()),
      ]);
      await transactionAsPromise(readTransaction);

      const doomedKeys: IDBValidKey[] = [];
      keys.forEach((key, index) => {
        const entry = toEntry(key, values[index]);
        if (entry?.songId === songId) {
          doomedKeys.push(key);
        }
      });
      if (doomedKeys.length === 0) {
        return 0;
      }

      const writeTransaction = db.transaction(OUTBOX_STORE, 'readwrite');
      const writeStore = writeTransaction.objectStore(OUTBOX_STORE);
      // Deletes created synchronously in one pass (safety note).
      for (const key of doomedKeys) {
        writeStore.delete(key);
      }
      await transactionAsPromise(writeTransaction);
      return doomedKeys.length;
    },

    async setQuarantined(entry: OutboxEntry, code: string): Promise<void> {
      const db = await database();
      const transaction = db.transaction(OUTBOX_STORE, 'readwrite');
      transaction.objectStore(OUTBOX_STORE).put(
        {
          songId: entry.songId,
          op: entry.op,
          payload: entry.payload,
          createdAt: entry.createdAt,
          quarantined: true,
          quarantineCode: code,
        } satisfies PersistedOutboxEntry,
        entry.key,
      );
      await transactionAsPromise(transaction);
    },

    async clearQuarantine(
      entry: OutboxEntry,
      payload: OutboxPayload | null,
    ): Promise<void> {
      const db = await database();
      const transaction = db.transaction(OUTBOX_STORE, 'readwrite');
      transaction.objectStore(OUTBOX_STORE).put(
        {
          songId: entry.songId,
          op: entry.op,
          payload: payload ?? entry.payload,
          createdAt: entry.createdAt,
          quarantined: false,
        } satisfies PersistedOutboxEntry,
        entry.key,
      );
      await transactionAsPromise(transaction);
    },

    async restoreRecord(record: MirrorRecord): Promise<void> {
      const db = await database();
      const transaction = db.transaction(OUTBOX_STORE, 'readwrite');
      // Explicit key: the drain order the entry held before the IDB
      // copy was lost. autoIncrement stores accept explicit numeric
      // keys and advance past them (idb.ts / fakeIndexedDb.ts).
      transaction.objectStore(OUTBOX_STORE).put(
        {
          songId: record.songId,
          op: record.op,
          payload: record.payload,
          createdAt: record.createdAt,
          quarantined: false,
        } satisfies PersistedOutboxEntry,
        record.key,
      );
      await transactionAsPromise(transaction);
    },
  };
}

// ---------------------------------------------------------------------
// localStorage mirror (SR-2 / NFR-6)
// ---------------------------------------------------------------------

export interface MirrorRecord {
  readonly key: number;
  readonly songId: string;
  readonly op: OutboxOp;
  readonly payload: OutboxPayload | null;
  readonly createdAt: number;
}

/** Minimal localStorage surface (tests inject a hand-rolled fake;
 *  `window.localStorage` satisfies it structurally). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface MirrorStore {
  read(): MirrorRecord[];
  /** @throws whatever localStorage throws (QuotaExceededError — the
   *  caller degrades to IDB-only durability, SR-2). */
  write(record: MirrorRecord): void;
  remove(key: number): void;
  clear(): void;
}

const MIRROR_STORAGE_KEY = 'stringtab:outbox-mirror';

/** True for the quota-exceeded family: the spec name
 *  QuotaExceededError (Chrome/Safari/Firefox) plus the legacy Gecko
 *  alias NS_ERROR_DOM_QUOTA_REACHED — old Firefox builds report that
 *  name instead, and missing it would silently downgrade a quota hit
 *  to a generic mirror failure (no degradation warning). */
export function isQuotaError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const name = (error as { name?: unknown }).name;
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

function parseMirrorRecords(raw: string | null): MirrorRecord[] {
  if (raw === null || raw === '') {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((record): record is MirrorRecord => {
      if (typeof record !== 'object' || record === null) {
        return false;
      }
      const candidate = record as Record<string, unknown>;
      return (
        typeof candidate.key === 'number' &&
        typeof candidate.songId === 'string' &&
        (candidate.op === 'create' ||
          candidate.op === 'update' ||
          candidate.op === 'delete') &&
        typeof candidate.createdAt === 'number'
      );
    });
  } catch {
    // Corrupt mirror — the IDB entries are authoritative anyway;
    // treat the mirror as empty (SR-4 posture for disposable data).
    return [];
  }
}

export function createLocalOutboxMirror(
  storage: StorageLike = globalThis.localStorage,
): MirrorStore {
  const readAll = (): MirrorRecord[] =>
    parseMirrorRecords(storage.getItem(MIRROR_STORAGE_KEY));

  const writeAll = (records: readonly MirrorRecord[]): void => {
    if (records.length === 0) {
      storage.removeItem(MIRROR_STORAGE_KEY);
      return;
    }
    storage.setItem(MIRROR_STORAGE_KEY, JSON.stringify(records));
  };

  return {
    read: readAll,

    write(record: MirrorRecord): void {
      const records = readAll().filter(
        (existing) => existing.key !== record.key,
      );
      records.push(record);
      records.sort((a, b) => a.key - b.key);
      writeAll(records);
    },

    remove(key: number): void {
      writeAll(readAll().filter((record) => record.key !== key));
    },

    clear(): void {
      storage.removeItem(MIRROR_STORAGE_KEY);
    },
  };
}

/** Boot-time recovery (SR-2 / 02 §Sync model): any mirror record
 *  WITHOUT a matching IDB entry is restored (under its original key)
 *  before draining. Returns the restored records (the caller logs /
 *  surfaces them). IDB entries win — a mirror record whose key exists
 *  in IDB is purged (it already drained or was never lost). */
export async function restoreOutboxMirror(
  mirror: MirrorStore,
  outbox: OutboxStore,
): Promise<MirrorRecord[]> {
  const records = mirror.read();
  if (records.length === 0) {
    return [];
  }
  const restored: MirrorRecord[] = [];
  for (const record of [...records].sort((a, b) => a.key - b.key)) {
    const existing = await outbox.get(record.key);
    if (existing === null) {
      await outbox.restoreRecord(record);
      restored.push(record);
    } else {
      // IDB is authoritative — the mirror copy is stale; drop it.
      mirror.remove(record.key);
    }
  }
  return restored;
}
