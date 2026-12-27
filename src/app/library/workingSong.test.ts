/**
 * Working-song navigation tests (P2.9; the P2.4 flush-before-swap
 * finding — docs/sync-layer.md "Trailing debounce + song swap").
 */

import { describe, expect, it } from 'vitest';
import { createSongNavigator, recordRecentSong } from './workingSong';
import { createIndexedDbSongCache } from '../storage/songCache';
import {
  META_STORE,
  RECENT_SONG_IDS_KEY,
  openDatabase,
  transactionAsPromise,
} from '../storage/idb';
import { installFakeIndexedDb } from '../storage/fakeIndexedDb';
import { SEED_SONG_ID } from '../state/seedEditorSong';
import { RECENT_SONG_LIMIT } from '../storage/idb';
import { testDocument, UUID_A, UUID_B, UUID_C } from '../sync/fakes';
import type { TabDocument } from '../../core/model/types';

interface Recorder {
  readonly events: string[];
  readonly hydrated: { id: string; title: string }[];
}

function makeRecorder(): Recorder {
  return { events: [], hydrated: [] };
}

function navigatorWith(
  recorder: Recorder,
  options: {
    readonly loadResult?: {
      id: string;
      title: string;
      document: TabDocument;
    } | null;
  } = {},
) {
  return createSongNavigator({
    flushPendingEdits: async () => {
      recorder.events.push('flush');
    },
    loadSong: async () => {
      recorder.events.push('load');
      return options.loadResult ?? null;
    },
    writeRecord: async (record) => {
      recorder.events.push(`write:${record.title}`);
    },
    editor: {
      hydrateSong: (song) => {
        recorder.events.push('hydrate');
        recorder.hydrated.push({ id: song.id, title: song.title });
      },
    },
    now: () => 5000,
  });
}

describe('openSongById (flush-before-swap)', () => {
  it('flushes BEFORE loading and hydrating the target song', async () => {
    // GIVEN the real flush ordering contract:
    const recorder = makeRecorder();
    const navigator = navigatorWith(recorder, {
      loadResult: { id: UUID_B, title: 'B', document: testDocument() },
    });

    // WHEN the song is opened:
    const opened = await navigator.openSongById(UUID_B);

    // THEN the flush lands FIRST (the P2.4 finding: the debounced
    // commit snapshots CURRENT state — a mid-window swap would drop
    // the previous song's uncommitted edit), and only then does the
    // target load + hydrate. The SECOND flush (P2.9 review: the
    // load is a network window on a cache miss — the editor is
    // interactive throughout) sits between the load and the hydrate:
    expect(opened).toBe(true);
    expect(recorder.events).toEqual(['flush', 'load', 'flush', 'hydrate']);
    expect(recorder.hydrated).toEqual([{ id: UUID_B, title: 'B' }]);
  });

  it('flushes a SECOND time before hydrating when the load window let edits through (P2.9 review)', async () => {
    // GIVEN a slow load (the network window on a cache miss) during
    // which the OUTGOING song picks up a keystroke:
    const recorder = makeRecorder();
    const navigator = createSongNavigator({
      flushPendingEdits: async () => {
        recorder.events.push('flush');
      },
      loadSong: async () => {
        recorder.events.push('load');
        recorder.events.push('edit'); // a keystroke lands in the window
        return { id: UUID_B, title: 'B', document: testDocument() };
      },
      writeRecord: async () => {
        recorder.events.push('write');
      },
      editor: {
        hydrateSong: () => {
          recorder.events.push('hydrate');
        },
      },
      now: () => 5000,
    });

    // WHEN the target is opened:
    await navigator.openSongById(UUID_B);

    // THEN the second flush sits BETWEEN the load and the hydrate —
    // the window's edit is committed BEFORE the store swaps. Without
    // it the keystroke would die with the outgoing song (the debounced
    // commit would snapshot the INCOMING song's state at fire time):
    expect(recorder.events).toEqual([
      'flush',
      'load',
      'edit',
      'flush',
      'hydrate',
    ]);
  });

  it('resolves false (and never hydrates) when the record is gone', async () => {
    // GIVEN a target whose cache record vanished:
    const recorder = makeRecorder();
    const navigator = navigatorWith(recorder, { loadResult: null });

    // WHEN it is opened:
    const opened = await navigator.openSongById(UUID_C);

    // THEN the flush still ran (harmless), but nothing hydrates —
    // and the second flush is pointless there (no swap follows):
    expect(opened).toBe(false);
    expect(recorder.events).toEqual(['flush', 'load']);
    expect(recorder.hydrated).toHaveLength(0);
  });
});

describe('createAndOpenSong', () => {
  it('flushes first, then writes the fresh song and hydrates it', async () => {
    // GIVEN the navigator:
    const recorder = makeRecorder();
    const navigator = navigatorWith(recorder);

    // WHEN a new song is created:
    const songId = await navigator.createAndOpenSong();

    // THEN the outgoing song flushed BEFORE the swap, the fresh song
    // (P1.11 builder) went to the sync write feed, the SECOND flush
    // (P2.9 review — the write window is interactive too) landed,
    // and only then did it hydrate:
    expect(recorder.events[0]).toBe('flush');
    expect(recorder.events[1]).toMatch(/^write:/);
    expect(recorder.events[2]).toBe('flush');
    expect(recorder.events[3]).toBe('hydrate');
    expect(songId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(recorder.hydrated[0].id).toBe(songId);
  });
});

describe('recordRecentSong (FR-12.1.3 recents)', () => {
  it('records newest-first, deduped, capped — and skips the seed', async () => {
    // GIVEN a fresh cache:
    const { restore } = installFakeIndexedDb();
    const cache = createIndexedDbSongCache();
    try {
      // WHEN swaps are recorded (including a duplicate and the seed):
      await recordRecentSong(cache, UUID_A);
      await recordRecentSong(cache, UUID_B);
      await recordRecentSong(cache, UUID_A); // dedupe → front
      await recordRecentSong(cache, SEED_SONG_ID); // excluded
      await recordRecentSong(cache, UUID_C);

      // THEN the list is newest-first, deduped, seed-free:
      expect(await cache.loadRecentSongIds()).toEqual([UUID_C, UUID_A, UUID_B]);

      // AND the cap holds (RECENT_SONG_LIMIT): the newest recorded
      // id fronts the list.
      for (let i = 0; i < RECENT_SONG_LIMIT + 3; i += 1) {
        await recordRecentSong(cache, `song-${i}`);
      }
      const recents = await cache.loadRecentSongIds();
      expect(recents).toHaveLength(RECENT_SONG_LIMIT);
      expect(recents[0]).toBe(`song-${RECENT_SONG_LIMIT + 2}`);
    } finally {
      restore();
    }
  });

  it('degrades to an empty list on a corrupt record (SR-4)', async () => {
    // GIVEN a meta record that is not a string array (written raw,
    // the songCache.test.ts corrupt-record pattern):
    const { restore } = installFakeIndexedDb();
    try {
      const db = await openDatabase();
      const tx = db.transaction(META_STORE, 'readwrite');
      tx.objectStore(META_STORE).put('not-an-array', RECENT_SONG_IDS_KEY);
      await transactionAsPromise(tx);

      // THEN the cache reads it as "no recents" — the switcher
      // shows the empty state, never a crash:
      const cache = createIndexedDbSongCache();
      expect(await cache.loadRecentSongIds()).toEqual([]);

      // AND a round trip works again on top of the corrupt record:
      await recordRecentSong(cache, UUID_A);
      expect(await cache.loadRecentSongIds()).toEqual([UUID_A]);
    } finally {
      restore();
    }
  });
});
