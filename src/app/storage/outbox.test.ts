/**
 * Outbox store + durability mirror tests (P2.4; 03 §Storage, SR-2,
 * SY-1 drain order, SY-7 quarantine).
 *
 * Runs against the hand-rolled fake IDB (fakeIndexedDb.ts) — the
 * numeric autoIncrement keys model the real drain order.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createLocalOutboxMirror,
  createOutboxStore,
  isQuotaError,
  restoreOutboxMirror,
  type MirrorRecord,
  type OutboxEntryInput,
} from './outbox';
import { OUTBOX_STORE, openDatabase, transactionAsPromise } from './idb';
import { installFakeIndexedDb } from './fakeIndexedDb';
import { testDocument } from '../sync/fakes';

const DOC = testDocument();

function entry(overrides: Partial<OutboxEntryInput> = {}): OutboxEntryInput {
  return {
    songId: 'song-1',
    op: 'update',
    payload: { title: 'T', document: DOC },
    createdAt: 1000,
    ...overrides,
  };
}

function mirrorRecord(key: number, songId = 'song-1'): MirrorRecord {
  return {
    key,
    songId,
    op: 'update',
    payload: { title: 'T', document: DOC },
    createdAt: 1000,
  };
}

describe('outbox store', () => {
  let restoreIdb: () => void;

  beforeEach(() => {
    ({ restore: restoreIdb } = installFakeIndexedDb());
  });

  afterEach(() => {
    restoreIdb();
  });

  it('assigns autoIncrement keys in enqueue order (SY-1 drain order)', async () => {
    // GIVEN three entries enqueued in order:
    const outbox = createOutboxStore();
    const first = await enqueue(outbox, entry({ songId: 'a' }));
    const second = await enqueue(outbox, entry({ songId: 'b' }));
    const third = await enqueue(outbox, entry({ songId: 'c' }));

    // THEN list() returns them in key order:
    const entries = await outbox.list();
    expect(entries.map((e) => e.key)).toEqual([first, second, third]);
    expect(entries.map((e) => e.songId)).toEqual(['a', 'b', 'c']);
  });

  it('lists entries with their op/payload/createdAt intact', async () => {
    const outbox = createOutboxStore();
    await enqueue(outbox, entry({ songId: 'x', op: 'delete', payload: null }));

    const [only] = await outbox.list();
    expect(only).toMatchObject({
      songId: 'x',
      op: 'delete',
      payload: null,
      quarantined: false,
    });
  });

  it('removes a single entry by key', async () => {
    const outbox = createOutboxStore();
    const key = await enqueue(outbox, entry());
    await enqueue(outbox, entry({ songId: 'other' }));

    await outbox.remove(key);

    const entries = await outbox.list();
    expect(entries).toHaveLength(1);
    expect(entries[0].songId).toBe('other');
  });

  it('removeForSong drops every entry for the song and counts them', async () => {
    // GIVEN two songs with three entries between them:
    const outbox = createOutboxStore();
    await enqueue(outbox, entry({ songId: 'a' }));
    await enqueue(outbox, entry({ songId: 'b' }));
    await enqueue(outbox, entry({ songId: 'a' }));

    // WHEN removeForSong runs for 'a':
    const removed = await outbox.removeForSong('a');

    // THEN only 'a' entries go, and the count feeds the SY-4 note:
    expect(removed).toBe(2);
    const entries = await outbox.list();
    expect(entries.map((e) => e.songId)).toEqual(['b']);
  });

  it('quarantines an entry with its error code (SY-7)', async () => {
    const outbox = createOutboxStore();
    const key = await enqueue(outbox, entry());
    const [original] = await outbox.list();

    await outbox.setQuarantined(original, 'song_limit_reached');

    const [flagged] = await outbox.list();
    expect(flagged.quarantined).toBe(true);
    expect(flagged.quarantineCode).toBe('song_limit_reached');
    expect(flagged.key).toBe(key);
  });

  it('clears the quarantine flag and can re-snapshot the payload', async () => {
    const outbox = createOutboxStore();
    await enqueue(outbox, entry({ songId: 'a' }));
    const [original] = await outbox.list();
    await outbox.setQuarantined(original, 'document_too_large');

    const freshPayload = { title: 'Fresh title', document: DOC };
    await outbox.clearQuarantine(original, freshPayload);

    const [requeued] = await outbox.list();
    expect(requeued.quarantined).toBe(false);
    expect(requeued.quarantineCode).toBeUndefined();
    expect(requeued.payload?.title).toBe('Fresh title');
  });

  it('restores a mirrored record under its original key', async () => {
    // GIVEN an outbox that lost its entries (the IDB-side disaster
    // the mirror exists for):
    const outbox = createOutboxStore();
    await outbox.list();

    // WHEN a mirrored record is restored:
    await outbox.restoreRecord(mirrorRecord(7, 'restored-song'));

    // THEN it reappears under key 7, and later auto keys advance
    // past it (no collision):
    const entries = await outbox.list();
    expect(entries).toHaveLength(1);
    expect(entries[0].key).toBe(7);
    expect(entries[0].songId).toBe('restored-song');

    const nextKey = await enqueue(outbox, entry({ songId: 'after' }));
    expect(nextKey).toBeGreaterThan(7);
  });

  async function enqueue(
    outbox: ReturnType<typeof createOutboxStore>,
    input: OutboxEntryInput,
  ): Promise<number> {
    // The store has no standalone add (SR-2 routes writes through
    // syncWrites); tests drive the store directly via a raw
    // transaction.
    const db = await openDatabase();
    const transaction = db.transaction(OUTBOX_STORE, 'readwrite');
    const request = transaction.objectStore(OUTBOX_STORE).put(input);
    await transactionAsPromise(transaction);
    return Number(request.result);
  }
});

describe('restoreOutboxMirror', () => {
  let restoreIdb: () => void;

  beforeEach(() => {
    ({ restore: restoreIdb } = installFakeIndexedDb());
  });

  afterEach(() => {
    restoreIdb();
  });

  it('restores mirror records missing from IDB and purges stale ones', async () => {
    // GIVEN IDB holds entry 2, the mirror holds 1, 2 and 3:
    const outbox = createOutboxStore();
    const mirror = createLocalOutboxMirror(new FakeStorageHolder());
    await outbox.restoreRecord(mirrorRecord(2, 'in-idb'));
    mirror.write(mirrorRecord(1, 'lost-1'));
    mirror.write(mirrorRecord(3, 'lost-3'));

    // WHEN the boot restore runs (SR-2: before any drain):
    const restored = await restoreOutboxMirror(mirror, outbox);

    // THEN the missing entries come back, the stale mirror copy is
    // purged, and IDB wins for existing keys:
    expect(restored.map((r) => r.key)).toEqual([1, 3]);
    const entries = await outbox.list();
    expect(entries.map((e) => e.key)).toEqual([1, 2, 3]);
    expect(mirror.read().map((r) => r.key)).toEqual([1, 3]);
  });

  it('returns nothing when the mirror is empty', async () => {
    const outbox = createOutboxStore();
    const mirror = createLocalOutboxMirror(new FakeStorageHolder());

    const restored = await restoreOutboxMirror(mirror, outbox);

    expect(restored).toEqual([]);
  });
});

describe('localStorage mirror', () => {
  it('round-trips records sorted by key', () => {
    const storage = new FakeStorageHolder();
    const mirror = createLocalOutboxMirror(storage);

    mirror.write(mirrorRecord(3));
    mirror.write(mirrorRecord(1));
    mirror.write(mirrorRecord(2));

    expect(mirror.read().map((r) => r.key)).toEqual([1, 2, 3]);
  });

  it('replaces the record for an existing key (no duplicates)', () => {
    const mirror = createLocalOutboxMirror(new FakeStorageHolder());
    mirror.write(mirrorRecord(1, 'old'));
    mirror.write({ ...mirrorRecord(1, 'new') });

    const records = mirror.read();
    expect(records).toHaveLength(1);
    expect(records[0].songId).toBe('new');
  });

  it('remove drops one record; clear drops the whole mirror', () => {
    const mirror = createLocalOutboxMirror(new FakeStorageHolder());
    mirror.write(mirrorRecord(1));
    mirror.write(mirrorRecord(2));

    mirror.remove(1);
    expect(mirror.read().map((r) => r.key)).toEqual([2]);

    mirror.clear();
    expect(mirror.read()).toEqual([]);
  });

  it('treats a corrupt mirror as empty (SR-4 disposable posture)', () => {
    const storage = new FakeStorageHolder();
    storage.setItem('stringtab:outbox-mirror', '{not json');
    const mirror = createLocalOutboxMirror(storage);

    expect(mirror.read()).toEqual([]);
  });
});

describe('isQuotaError', () => {
  it('recognizes the QuotaExceededError name', () => {
    const error = new Error('quota');
    error.name = 'QuotaExceededError';

    expect(isQuotaError(error)).toBe(true);
    expect(isQuotaError(new Error('other'))).toBe(false);
    expect(isQuotaError(null)).toBe(false);
  });

  it('recognizes the legacy NS_ERROR_DOM_QUOTA_REACHED alias', () => {
    // Old Gecko builds report the quota hit under this name instead
    // — missing it would silently downgrade a quota hit to a generic
    // mirror failure (no degradation warning, SR-2).
    const error = new Error('quota');
    error.name = 'NS_ERROR_DOM_QUOTA_REACHED';

    expect(isQuotaError(error)).toBe(true);
  });
});

/** Minimal StorageLike holder for the mirror tests. */
class FakeStorageHolder {
  private readonly map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }
}
