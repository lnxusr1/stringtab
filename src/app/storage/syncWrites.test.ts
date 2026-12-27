/**
 * SR-2 composed-transaction atomicity tests (P2.4 review must-fix:
 * fakeIndexedDb has abort-rollback + interceptPut/__failRequestLater
 * built for exactly this, and syncWrites had zero direct tests).
 *
 * The property under test: a failed request aborts the WHOLE
 * transaction — every write it made is discarded (the fake models
 * that with per-store snapshots taken before the first mutation;
 * real IDB does the same). SR-2's promise: never a cached edit
 * without its outbox entry, never an entry without its cached song,
 * never a stamp without its entry drop.
 *
 * Injection note: interceptPut hands EVERY put's request to the hook
 * — the discriminator below tells the composed legs apart (outbox
 * entries carry `op`; song records don't), and __succeedRequestLater
 * lets the surviving leg complete so the abort rollback is what's
 * under test, not a double failure.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSyncWrites, type SyncWrites } from './syncWrites';
import {
  createIndexedDbSongCache,
  type SongCache,
  type CachedSongRecord,
} from './songCache';
import {
  createOutboxStore,
  type OutboxStore,
  type OutboxEntryInput,
  type OutboxOp,
} from './outbox';
import {
  installFakeIndexedDb,
  __failRequestLater,
  __succeedRequestLater,
  type FakeIndexedDbFactory,
} from './fakeIndexedDb';
import type { TabDocument } from '../../core/model/types';

const SONG_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const DOC: TabDocument = {
  tempo: [{ measureIndex: 0, bpm: 120 }],
  timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
  tracks: [
    {
      id: 't1',
      name: 'Guitar',
      instrument: {
        kind: 'fretted',
        instrumentId: 'guitar',
        tuning: { strings: [40, 45, 50, 55, 59, 64] },
      },
      connected: true,
      measures: [
        {
          clef: 'tab',
          voices: [
            {
              notes: [
                {
                  string: 5,
                  fret: 0,
                  duration: { base: 'quarter', dots: 0, triplet: false },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

function record(overrides: Partial<CachedSongRecord> = {}): CachedSongRecord {
  return {
    id: SONG_ID,
    title: 'Atomicity Song',
    document: DOC,
    updatedAt: 5000,
    ...overrides,
  };
}

function entryInput(op: OutboxOp = 'update'): OutboxEntryInput {
  return {
    songId: SONG_ID,
    op,
    payload:
      op === 'delete' ? null : { title: 'Atomicity Song', document: DOC },
    createdAt: 5000,
  };
}

/** The outbox leg of a composed transaction (song records carry no
 *  `op` field). */
function isOutboxEntry(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'op' in value;
}

let factory: FakeIndexedDbFactory;
let restore: () => void;
let writes: SyncWrites;
let cache: SongCache;
let outbox: OutboxStore;

beforeEach(() => {
  ({ factory, restore } = installFakeIndexedDb());
  writes = createSyncWrites();
  cache = createIndexedDbSongCache();
  outbox = createOutboxStore();
});

afterEach(() => {
  restore();
});

describe('commitLocalEdit (SR-2: cached song + outbox entry in ONE transaction)', () => {
  it('commits both legs together and returns the entry key (drain order)', async () => {
    // WHEN the composed write runs:
    const key = await writes.commitLocalEdit(record(), entryInput());

    // THEN both legs landed and the key is the first autoIncrement
    // key (03 SY-1 — the key IS the drain order):
    expect(key).toBe(1);
    expect(await cache.loadSong(SONG_ID)).not.toBeNull();
    expect(await outbox.list()).toHaveLength(1);
  });

  it('rolls back the songs write when the outbox put fails', async () => {
    // GIVEN the fake failing the OUTBOX leg (quota-style) while the
    // songs leg completes:
    factory.interceptPut = (request, value) => {
      if (isOutboxEntry(value)) {
        __failRequestLater(request, 'QuotaExceededError');
      } else {
        __succeedRequestLater(request, request.result);
      }
    };

    // WHEN the composed write runs,
    // THEN it rejects AND the songs record is rolled back — never
    // a cached edit without its outbox entry (SR-2):
    await expect(
      writes.commitLocalEdit(record(), entryInput()),
    ).rejects.toThrow();
    expect(await cache.loadSong(SONG_ID)).toBeNull();
    expect(await outbox.list()).toHaveLength(0);
  });

  it('rolls back the outbox entry when the songs put fails', async () => {
    // GIVEN the fake failing the SONGS leg:
    factory.interceptPut = (request, value) => {
      if (isOutboxEntry(value)) {
        __succeedRequestLater(request, request.result);
      } else {
        __failRequestLater(request, 'QuotaExceededError');
      }
    };

    // WHEN the composed write runs,
    // THEN it rejects AND the entry is rolled back too — never an
    // entry without its cached song (the drain reads the record to
    // build the payload; a bare entry would push a stale snapshot):
    await expect(
      writes.commitLocalEdit(record(), entryInput()),
    ).rejects.toThrow();
    expect(await cache.loadSong(SONG_ID)).toBeNull();
    expect(await outbox.list()).toHaveLength(0);
  });
});

describe('commitDrainStamp (SR-2: stamp + entry drop in ONE transaction)', () => {
  it('stamps the record and drops the entry together', async () => {
    const key = await writes.commitLocalEdit(record(), entryInput());

    // WHEN the drain stamp runs:
    await writes.commitDrainStamp(
      record({ version: 2, serverUpdatedAt: '2026-01-02T00:00:00.000Z' }),
      key,
    );

    // THEN the record carries the server metadata AND the entry is
    // gone (a crash between the two would re-PUT a stale version —
    // the exact 409-vs-self the composition avoids):
    const stamped = await cache.loadSong(SONG_ID);
    expect(stamped?.version).toBe(2);
    expect(stamped?.serverUpdatedAt).toBe('2026-01-02T00:00:00.000Z');
    expect(await outbox.list()).toHaveLength(0);
  });

  it('rolls back the entry drop when the songs put fails', async () => {
    const key = await writes.commitLocalEdit(record(), entryInput());
    // GIVEN the songs leg fails (the entry leg is a DELETE — the
    // put-only intercept hook cannot fail it; the songs-put
    // direction pins the same abort-rollback machinery):
    factory.interceptPut = (request) =>
      __failRequestLater(request, 'QuotaExceededError');

    // WHEN the stamp runs,
    // THEN it rejects AND the entry SURVIVES with the record
    // unstamped — the pair stays consistent for the next pass:
    await expect(
      writes.commitDrainStamp(record({ version: 2 }), key),
    ).rejects.toThrow();
    expect(await outbox.list()).toHaveLength(1);
    expect((await cache.loadSong(SONG_ID))?.version).toBeUndefined();
  });
});

describe('commitLocalDelete (SR-2: record removal + delete entry)', () => {
  it('keeps the cached record when the entry put fails', async () => {
    await cache.saveSong(record());
    // GIVEN the outbox leg fails (the songs leg is a delete — the
    // only put in the transaction is the entry's):
    factory.interceptPut = (request) =>
      __failRequestLater(request, 'QuotaExceededError');

    // WHEN the delete commits,
    // THEN it rejects AND the record SURVIVES (the delete leg is
    // rolled back — the song is not gone while its delete entry is
    // not queued):
    await expect(
      writes.commitLocalDelete(SONG_ID, entryInput('delete')),
    ).rejects.toThrow();
    expect(await cache.loadSong(SONG_ID)).not.toBeNull();
    expect(await outbox.list()).toHaveLength(0);
  });

  it('removes the record and queues the delete entry together', async () => {
    await cache.saveSong(record());

    const key = await writes.commitLocalDelete(SONG_ID, entryInput('delete'));

    expect(key).toBe(1);
    expect(await cache.loadSong(SONG_ID)).toBeNull();
    const entries = await outbox.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      songId: SONG_ID,
      op: 'delete',
      payload: null,
    });
  });
});
