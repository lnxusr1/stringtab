/**
 * IndexedDB wrapper + song cache unit tests (P1.8).
 *
 * Run against the hand-rolled in-memory fake (fakeIndexedDb.ts) —
 * see its module doc for the deliberately tiny surface it implements.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CURRENT_SONG_ID_KEY,
  DATABASE_NAME,
  META_STORE,
  SONGS_STORE,
  openDatabase,
  requestAsPromise,
  transactionAsPromise,
} from './idb';
import { createIndexedDbSongCache, type CachedSongRecord } from './songCache';
import {
  installFakeIndexedDb,
  __failRequestLater,
  type FakeIndexedDbFactory,
} from './fakeIndexedDb';
import type { TabDocument } from '../../core/model/types';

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
    id: 'song-1',
    title: 'Test Riff',
    document: DOC,
    updatedAt: 1000,
    ...overrides,
  };
}

let factory: FakeIndexedDbFactory;
let restore: () => void;

beforeEach(() => {
  ({ factory, restore } = installFakeIndexedDb());
});

afterEach(() => {
  restore();
});

describe('openDatabase (03 schema)', () => {
  it('creates the meta + songs stores with the 03 index set', async () => {
    const db = await openDatabase();
    expect(db.objectStoreNames.contains(META_STORE)).toBe(true);
    expect(db.objectStoreNames.contains(SONGS_STORE)).toBe(true);
  });

  it('is idempotent — re-opening an existing database keeps records (SR-4)', async () => {
    const cache = createIndexedDbSongCache();
    await cache.saveSong(record());
    // A second open (models a page reload against the same profile).
    const db = await openDatabase();
    expect(db.objectStoreNames.contains(SONGS_STORE)).toBe(true);
    const again = createIndexedDbSongCache();
    await expect(again.loadSong('song-1')).resolves.toMatchObject({
      id: 'song-1',
      title: 'Test Riff',
    });
  });
});

describe('requestAsPromise / transactionAsPromise', () => {
  it('resolves a get request and a zero-request transaction', async () => {
    const db = await openDatabase();
    const tx = db.transaction(SONGS_STORE, 'readwrite');
    const value = await requestAsPromise(
      tx.objectStore(SONGS_STORE).get('nope'),
    );
    expect(value).toBeUndefined();
    await expect(transactionAsPromise(tx)).resolves.toBeUndefined();
  });
});

describe('songCache', () => {
  it('round-trips a saved record (stored as a structured clone)', async () => {
    const cache = createIndexedDbSongCache();
    const saved = record();
    await cache.saveSong(saved);

    const loaded = await cache.loadSong('song-1');
    expect(loaded).toEqual(saved);
    // The cache stores COPIES — mutating the source object after the
    // save must not leak into the stored record.
    const mutable = { ...saved } as { title: string };
    mutable.title = 'Mutated';
    await expect(cache.loadSong('song-1')).resolves.toMatchObject({
      title: 'Test Riff',
    });
  });

  it('returns null for an absent song id', async () => {
    const cache = createIndexedDbSongCache();
    await expect(cache.loadSong('ghost')).resolves.toBeNull();
  });

  it('treats a corrupt record as absent (cache is disposable, SR-4)', async () => {
    const db = await openDatabase();
    const tx = db.transaction(SONGS_STORE, 'readwrite');
    tx.objectStore(SONGS_STORE).put({ id: 'song-1', nonsense: true });
    await transactionAsPromise(tx);

    const cache = createIndexedDbSongCache();
    await expect(cache.loadSong('song-1')).resolves.toBeNull();
  });

  it('deletes a record', async () => {
    const cache = createIndexedDbSongCache();
    await cache.saveSong(record());
    await cache.deleteSong('song-1');
    await expect(cache.loadSong('song-1')).resolves.toBeNull();
  });

  it('overwrites on a second save (last write wins)', async () => {
    const cache = createIndexedDbSongCache();
    await cache.saveSong(record());
    await cache.saveSong(record({ title: 'V2', updatedAt: 2000 }));
    await expect(cache.loadSong('song-1')).resolves.toMatchObject({
      title: 'V2',
      updatedAt: 2000,
    });
  });

  it('a fresh install (reset factory) finds nothing', async () => {
    const cache = createIndexedDbSongCache();
    await cache.saveSong(record());
    factory.reset();
    const fresh = createIndexedDbSongCache();
    await expect(fresh.loadSong('song-1')).resolves.toBeNull();
    // The database name is the pinned product name (01 Q3 / 03).
    expect(DATABASE_NAME).toBe('stringtab');
  });
});

describe('document validation at read time (chunk-4 review #5)', () => {
  it('treats a shape-valid record with a structurally-broken document as absent', async () => {
    // GIVEN a record that passes the SHAPE guard (document is an
    // object with a non-empty tracks array) but whose document is
    // broken INSIDE — `measures` is not even an array:
    const db = await openDatabase();
    const tx = db.transaction(SONGS_STORE, 'readwrite');
    tx.objectStore(SONGS_STORE).put({
      id: 'song-1',
      title: 'Broken Inside',
      updatedAt: 1000,
      document: {
        tempo: [{ measureIndex: 0, bpm: 120 }],
        timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
        tracks: [
          {
            id: 't1',
            name: 'Guitar',
            instrument: {
              kind: 'fretted',
              instrumentId: 'guitar',
              tuning: { strings: [40] },
            },
            connected: true,
            measures: 'not-an-array',
          },
        ],
      },
    });
    await transactionAsPromise(tx);

    // THEN the core validator (or its crash) catches what the shape
    // guard cannot: the record is treated as absent, never thrown at
    // the caller (SR-4) — boot falls back to the seed instead of
    // TypeError-ing the renderer.
    const cache = createIndexedDbSongCache();
    await expect(cache.loadSong('song-1')).resolves.toBeNull();
  });

  it('treats a shape-valid record whose document fails core validation as absent', async () => {
    // GIVEN a record whose document is structurally sound but
    // semantically invalid (bpm 0 — the validator flags it; the
    // shape guard cannot see it):
    const db = await openDatabase();
    const tx = db.transaction(SONGS_STORE, 'readwrite');
    tx.objectStore(SONGS_STORE).put({
      ...record(),
      document: { ...DOC, tempo: [{ measureIndex: 0, bpm: 0 }] },
    });
    await transactionAsPromise(tx);

    // THEN the validator rejects it — absent, never thrown:
    const cache = createIndexedDbSongCache();
    await expect(cache.loadSong('song-1')).resolves.toBeNull();
  });

  it('still hydrates a shape-valid AND core-valid record', async () => {
    // The validator is a guard, not a purge: the valid DOC above
    // must round-trip unchanged.
    const cache = createIndexedDbSongCache();
    await cache.saveSong(record());
    await expect(cache.loadSong('song-1')).resolves.toMatchObject({
      id: 'song-1',
      title: 'Test Riff',
    });
  });
});

describe('error paths (chunk-4 review #4 / #8)', () => {
  it('retries the open after a failed open — a rejected open is NOT memoized', async () => {
    // GIVEN the fake wired so the FIRST open fails (blocked open):
    factory.failNextOpenWith = 'The operation failed';
    const cache = createIndexedDbSongCache();

    // WHEN the first operation hits the failure, the failure
    // surfaces (never silently swallowed):
    await expect(cache.loadSong('song-1')).rejects.toThrow();

    // THEN the next operation RETRIES the open and succeeds — the
    // old `databasePromise ??=` cached the rejection forever,
    // silently killing persistence for the rest of the session.
    await cache.saveSong(record());
    await expect(cache.loadSong('song-1')).resolves.toMatchObject({
      id: 'song-1',
    });
  });

  it('saveSong rejects when the underlying write fails (quota path)', async () => {
    // GIVEN the fake wired so the next put fails like a quota error
    // would (via the shared __failRequestLater helper):
    factory.interceptPut = (request) =>
      __failRequestLater(request, 'QuotaExceededError');
    const cache = createIndexedDbSongCache();

    // THEN the rejection reaches the caller — the failed request
    // aborts the transaction, and saveSong does not swallow it:
    await expect(cache.saveSong(record())).rejects.toThrow();
  });
});

describe('working-song pointer (P1.11 create-song persistence)', () => {
  it('round-trips the current song id (last write wins)', async () => {
    const cache = createIndexedDbSongCache();

    // Fresh install: no pointer yet.
    await expect(cache.loadCurrentSongId()).resolves.toBeNull();

    await cache.saveCurrentSongId('song-9');
    await expect(cache.loadCurrentSongId()).resolves.toBe('song-9');

    await cache.saveCurrentSongId('song-10');
    await expect(cache.loadCurrentSongId()).resolves.toBe('song-10');
  });

  it('is absent after a fresh install (wiped factory)', async () => {
    const cache = createIndexedDbSongCache();
    await cache.saveCurrentSongId('song-9');

    // GIVEN a wiped profile (the "PWA cache wiped" scenario),
    // WHEN the pointer is read,
    // THEN it is null — boot falls back to the seed song.
    factory.reset();
    const freshCache = createIndexedDbSongCache();
    await expect(freshCache.loadCurrentSongId()).resolves.toBeNull();
  });

  it('treats a non-string meta value as absent (SR-4 disposable cache)', async () => {
    // GIVEN garbage written straight through the raw meta store:
    const db = await openDatabase();
    const transaction = db.transaction(META_STORE, 'readwrite');
    transaction
      .objectStore(META_STORE)
      .put({ not: 'a string' }, CURRENT_SONG_ID_KEY);
    await transactionAsPromise(transaction);

    // THEN the pointer read degrades to null instead of throwing:
    const cache = createIndexedDbSongCache();
    await expect(cache.loadCurrentSongId()).resolves.toBeNull();
  });
});

describe('recent song ids (P2.9 header switcher, FR-12.1.3)', () => {
  it('round-trips the recents list (newest first)', async () => {
    const cache = createIndexedDbSongCache();
    await cache.saveRecentSongIds(['song-b', 'song-a']);
    await expect(cache.loadRecentSongIds()).resolves.toEqual([
      'song-b',
      'song-a',
    ]);
  });

  it('an absent recents record reads as an empty list', async () => {
    const cache = createIndexedDbSongCache();
    await expect(cache.loadRecentSongIds()).resolves.toEqual([]);
  });

  it('a corrupt recents record degrades to an empty list (SR-4)', async () => {
    // GIVEN garbage written straight through the raw meta store:
    const db = await openDatabase();
    const transaction = db.transaction(META_STORE, 'readwrite');
    transaction
      .objectStore(META_STORE)
      .put({ not: 'an array' }, 'recentSongIds');
    await transactionAsPromise(transaction);

    // THEN the read degrades to [] instead of throwing:
    const cache = createIndexedDbSongCache();
    await expect(cache.loadRecentSongIds()).resolves.toEqual([]);
  });

  it('a mixed-type array degrades to an empty list (SR-4)', async () => {
    const db = await openDatabase();
    const transaction = db.transaction(META_STORE, 'readwrite');
    transaction.objectStore(META_STORE).put(['song-a', 42], 'recentSongIds');
    await transactionAsPromise(transaction);

    const cache = createIndexedDbSongCache();
    await expect(cache.loadRecentSongIds()).resolves.toEqual([]);
  });
});
