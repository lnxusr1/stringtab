/**
 * Autosave policy unit tests (P1.8; SR-3 + FR-12.2.2).
 *
 * Debounce timing via fake timers; the flush hooks run against a
 * hand-rolled event-target fake (the vitest env for src/app is node —
 * no DOM globals to dispatch real events on).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTOSAVE_DEBOUNCE_MS,
  attachFlushHooks,
  getAutosaveController,
  setAutosaveController,
  startAutosave,
  type EventTargetLike,
} from './autosave';
import { createEditorStore } from '../state/editorStore';
import { createIndexedDbSongCache } from './songCache';
import { installFakeIndexedDb, __failRequestLater } from './fakeIndexedDb';
import type { AutosaveTarget } from './autosave';
import type { CachedSongRecord } from './songCache';
import type { TabDocument } from '../../core/model/types';

class RecordingCache implements AutosaveTarget {
  readonly saves: CachedSongRecord[] = [];

  saveSong(record: CachedSongRecord): Promise<void> {
    this.saves.push(record);
    return Promise.resolve();
  }
}

class FakeEventTarget implements EventTargetLike {
  readonly listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener();
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

const DOC: TabDocument = {
  tempo: [{ measureIndex: 0, bpm: 120 }],
  timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
  tracks: [
    {
      id: 'track-1',
      name: 'Guitar',
      instrument: {
        kind: 'fretted',
        instrumentId: 'guitar',
        tuning: { strings: [40, 45, 50, 55, 59, 64] },
      },
      connected: true,
      measures: [],
    },
  ],
};

function storeWithDocument(): ReturnType<typeof createEditorStore> {
  const store = createEditorStore();
  store.getState().hydrateSong({
    id: 'song-x',
    title: 'X',
    document: DOC,
  });
  return store;
}

let cache: RecordingCache;
let clock: number;

beforeEach(() => {
  vi.useFakeTimers();
  cache = new RecordingCache();
  clock = 1_000_000;
});

afterEach(() => {
  vi.useRealTimers();
});

function start(store: ReturnType<typeof createEditorStore>) {
  return startAutosave(store, cache, { now: () => clock });
}

/** Yield to the microtask queue repeatedly so the fire-and-forget
 *  commit → reject → catch chain settles deterministically. The fake
 *  IDB completes via microtasks (no timers involved — fake timers
 *  stay out of the chain). */
async function flushMicrotaskQueue(): Promise<void> {
  for (let hop = 0; hop < 10; hop += 1) {
    await Promise.resolve();
  }
}

describe('debounced autosave (SR-3)', () => {
  it('does not write before the debounce window elapses', () => {
    const store = storeWithDocument();
    const controller = start(store);

    store.getState().setTempoBpm(130);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS - 1);
    expect(cache.saves).toHaveLength(0);

    vi.advanceTimersByTime(1);
    expect(cache.saves).toHaveLength(1);
    controller.stop();
  });

  it('commits the latest document state when the window elapses', () => {
    const store = storeWithDocument();
    const controller = start(store);

    store.getState().setTempoBpm(130);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);

    expect(cache.saves).toHaveLength(1);
    const saved = cache.saves[0];
    expect(saved.id).toBe('song-x');
    expect(saved.title).toBe('X');
    expect(saved.updatedAt).toBe(clock);
    expect(saved.document.tempo[0]?.bpm).toBe(130);
    controller.stop();
  });

  it('trailing debounce: continuous edits keep resetting the window', () => {
    const store = storeWithDocument();
    const controller = start(store);

    store.getState().setTempoBpm(130);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS - 500);
    store.getState().setTempoBpm(140);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS - 500);
    expect(cache.saves).toHaveLength(0);

    vi.advanceTimersByTime(500);
    expect(cache.saves).toHaveLength(1);
    expect(cache.saves[0]?.document.tempo[0]?.bpm).toBe(140);
    controller.stop();
  });

  it('ignores UI-only state changes (selection, zoom)', () => {
    const store = storeWithDocument();
    const controller = start(store);

    store.getState().selectNote({ measureIndex: 0, noteIndex: 0 });
    store.getState().zoomIn();
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS * 2);
    expect(cache.saves).toHaveLength(0);
    controller.stop();
  });

  it('flushNow commits immediately and cancels the pending timer', () => {
    const store = storeWithDocument();
    const controller = start(store);

    store.getState().setTempoBpm(130);
    controller.flushNow();
    expect(cache.saves).toHaveLength(1);

    // The cancelled timer must NOT fire a second save.
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS * 2);
    expect(cache.saves).toHaveLength(1);
    controller.stop();
  });

  it('stop() detaches the subscription and clears pending timers', () => {
    const store = storeWithDocument();
    const controller = start(store);

    store.getState().setTempoBpm(130);
    controller.stop();
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS * 2);
    expect(cache.saves).toHaveLength(0);
  });
});

describe('library-tags lane (the tag list rides the autosave record)', () => {
  it('a tag edit schedules a commit and the record carries the list', () => {
    // GIVEN a working song with the autosave subscription armed:
    const store = storeWithDocument();
    const controller = start(store);

    // WHEN the sidebar/dialog tag action lands (the ONE store action):
    store.getState().setSongTags(['  rock  ', 'rock', 'jazz']);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);

    // THEN the debounced commit carried the NORMALIZED list like any
    // other song field (the editor state is the single source of
    // truth — the sync feed's merge takes it from here):
    expect(cache.saves).toHaveLength(1);
    expect(cache.saves[0]?.tags).toEqual(['rock', 'jazz']);
    controller.stop();
  });

  it('an identical tag list does NOT schedule a commit', () => {
    // GIVEN the subscription compares the list by value (the
    // songTagsEqual gate in storage/autosave.ts):
    const store = storeWithDocument();
    store.getState().setSongTags(['rock']);
    const controller = start(store);

    // WHEN the same list (differently padded) is dispatched:
    store.getState().setSongTags([' rock ']);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS * 2);

    // THEN nothing was scheduled (the store action's no-op gate and
    // the subscription's value comparison agree):
    expect(cache.saves).toHaveLength(0);
    controller.stop();
  });

  it('hydrating a record seeds the field the commit carries', () => {
    // GIVEN a library record WITH tags hydrating in (the boot/open
    // path — hydrateSong carries the record's tags):
    const store = createEditorStore();
    store.getState().hydrateSong({
      id: 'song-x',
      title: 'X',
      document: DOC,
      tags: ['western'],
    });
    const controller = start(store);

    // WHEN a document edit commits:
    store.getState().setTempoBpm(130);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);

    // THEN the record carries the hydrated tags (the commit must not
    // silently drop the song's tag list):
    expect(cache.saves[0]?.tags).toEqual(['western']);
    controller.stop();
  });
});

describe('artist lane (the artist field rides the autosave record)', () => {
  it('an artist edit schedules a commit and the record carries it', () => {
    // GIVEN a working song with the autosave subscription armed:
    const store = storeWithDocument();
    const controller = start(store);

    // WHEN the settings dialog's artist lands (the ONE store action):
    store.getState().setSongArtist('  Eagles  ');
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);

    // THEN the debounced commit carried the NORMALIZED artist like
    // any other song field (the editor state is the single source of
    // truth — the sync feed's merge takes it from here):
    expect(cache.saves).toHaveLength(1);
    expect(cache.saves[0]?.artist).toBe('Eagles');
    controller.stop();
  });

  it('an identical artist does NOT schedule a commit', () => {
    // GIVEN the subscription compares songArtist by equality (the
    // store action's no-op gate and the comparison agree):
    const store = storeWithDocument();
    store.getState().setSongArtist('Eagles');
    const controller = start(store);

    // WHEN the same artist (differently padded) is dispatched:
    store.getState().setSongArtist('  Eagles  ');
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS * 2);

    // THEN nothing was scheduled (the padded re-save queues nothing):
    expect(cache.saves).toHaveLength(0);
    controller.stop();
  });

  it('hydrating a record seeds the artist the commit carries', () => {
    // GIVEN a library record WITH an artist hydrating in (the boot/
    // open path — hydrateSong carries the record's artist):
    const store = createEditorStore();
    store.getState().hydrateSong({
      id: 'song-x',
      title: 'X',
      document: DOC,
      artist: 'Fleetwood Mac',
    });
    const controller = start(store);

    // WHEN a document edit commits:
    store.getState().setTempoBpm(130);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);

    // THEN the record carries the hydrated artist (the commit must
    // not silently drop the song's attribution):
    expect(cache.saves[0]?.artist).toBe('Fleetwood Mac');
    controller.stop();
  });

  it('clearing the artist commits the unattributed value (null)', () => {
    // GIVEN a working song attributed through hydration:
    const store = createEditorStore();
    store.getState().hydrateSong({
      id: 'song-x',
      title: 'X',
      document: DOC,
      artist: 'Eagles',
    });
    const controller = start(store);

    // WHEN the settings dialog clears the field:
    store.getState().setSongArtist('');
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);

    // THEN the commit carries null (unattributed — a VALUE the merge
    // carries, the server's explicit-null clear posture):
    expect(cache.saves[0]?.artist).toBeNull();
    controller.stop();
  });
});

describe('comments/copyright lane (the header fields ride the autosave record)', () => {
  it('a comments edit schedules a commit and the record carries it', () => {
    // GIVEN a working song with the autosave subscription armed:
    const store = storeWithDocument();
    const controller = start(store);

    // WHEN the settings dialog's comments land (the ONE store action):
    store
      .getState()
      .setSongComments('  Basic Banjo,Key of D, Drop C Tuning- Capo 2  ');
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);

    // THEN the debounced commit carried the NORMALIZED comments like
    // any other song field (the editor state is the single source of
    // truth — the sync feed's merge takes it from here):
    expect(cache.saves).toHaveLength(1);
    expect(cache.saves[0]?.comments).toBe(
      'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
    );
    controller.stop();
  });

  it('an identical value does NOT schedule a commit', () => {
    // GIVEN the subscription compares the fields by equality (the
    // store actions' no-op gates and the comparison agree):
    const store = storeWithDocument();
    store.getState().setSongComments('Capo 2');
    store.getState().setSongCopyright('CC0');
    const controller = start(store);

    // WHEN the same values (differently padded) are dispatched:
    store.getState().setSongComments('  Capo 2  ');
    store.getState().setSongCopyright(' CC0 ');
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS * 2);

    // THEN nothing was scheduled (the padded re-save queues nothing):
    expect(cache.saves).toHaveLength(0);
    controller.stop();
  });

  it('hydrating a record seeds the header text the commit carries', () => {
    // GIVEN a library record WITH header text hydrating in (the boot/
    // open path — hydrateSong carries the record's fields):
    const store = createEditorStore();
    store.getState().hydrateSong({
      id: 'song-x',
      title: 'X',
      document: DOC,
      comments: 'Basic Banjo',
      copyright: 'CC0',
    });
    const controller = start(store);

    // WHEN a document edit commits:
    store.getState().setTempoBpm(130);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);

    // THEN the record carries the hydrated header text (the commit
    // must not silently drop the song's fields):
    expect(cache.saves[0]?.comments).toBe('Basic Banjo');
    expect(cache.saves[0]?.copyright).toBe('CC0');
    controller.stop();
  });

  it('clearing the fields commits the absent value (null)', () => {
    // GIVEN a working song carrying header text through hydration:
    const store = createEditorStore();
    store.getState().hydrateSong({
      id: 'song-x',
      title: 'X',
      document: DOC,
      comments: 'Capo 2',
      copyright: 'CC0',
    });
    const controller = start(store);

    // WHEN the settings dialog clears both fields:
    store.getState().setSongComments('');
    store.getState().setSongCopyright('');
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS);

    // THEN the commit carries null (absent — a VALUE the merge
    // carries, the server's explicit-null clear posture):
    expect(cache.saves[0]?.comments).toBeNull();
    expect(cache.saves[0]?.copyright).toBeNull();
    controller.stop();
  });
});

describe('flush hooks (SR-3 unload/visibility)', () => {
  it('flushes on visibilitychange only while hidden', () => {
    const store = storeWithDocument();
    const controller = start(store);
    const visibility = new FakeEventTarget();
    const unload = new FakeEventTarget();
    let hidden = false;
    const detach = attachFlushHooks(controller, {
      visibility,
      unload: [unload],
      isHidden: () => hidden,
    });

    store.getState().setTempoBpm(130);

    // Visible → no flush; the debounce stays armed.
    visibility.dispatch('visibilitychange');
    expect(cache.saves).toHaveLength(0);

    hidden = true;
    visibility.dispatch('visibilitychange');
    expect(cache.saves).toHaveLength(1);
    detach();
    controller.stop();
  });

  it('flushes on beforeunload and pagehide', () => {
    const store = storeWithDocument();
    const controller = start(store);
    const visibility = new FakeEventTarget();
    const unload = new FakeEventTarget();
    const detach = attachFlushHooks(controller, {
      visibility,
      unload: [unload],
      isHidden: () => false,
    });

    store.getState().setTempoBpm(130);
    unload.dispatch('beforeunload');
    expect(cache.saves).toHaveLength(1);

    store.getState().setTempoBpm(140);
    unload.dispatch('pagehide');
    expect(cache.saves).toHaveLength(2);
    detach();
    controller.stop();
  });

  it('detach removes every hook listener', () => {
    const store = storeWithDocument();
    const controller = start(store);
    const visibility = new FakeEventTarget();
    const unload = new FakeEventTarget();
    const detach = attachFlushHooks(controller, {
      visibility,
      unload: [unload],
      isHidden: () => true,
    });

    detach();
    expect(visibility.listenerCount('visibilitychange')).toBe(0);
    expect(unload.listenerCount('beforeunload')).toBe(0);
    expect(unload.listenerCount('pagehide')).toBe(0);
    controller.stop();
  });
});

describe('write failures + double unload (chunk-4 review #8)', () => {
  it('logs via console.error when the cache write fails (quota path)', async () => {
    // GIVEN the real IDB-backed cache over the fake, wired so the
    // next put fails like a quota error would (the shared
    // __failRequestLater helper — previously exported but used by
    // nobody):
    const { factory, restore } = installFakeIndexedDb();
    factory.interceptPut = (request) =>
      __failRequestLater(request, 'QuotaExceededError');
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const store = storeWithDocument();
      const controller = startAutosave(store, createIndexedDbSongCache(), {
        now: () => clock,
      });

      // WHEN a document edit is flushed NOW (flushNow — no timers
      // involved):
      store.getState().setTempoBpm(130);
      controller.flushNow();

      // THEN the fire-and-forget commit's rejection surfaces as
      // console.error — editing itself is unaffected (SR-4: the
      // cache is disposable; the next edit re-attempts).
      await flushMicrotaskQueue();
      expect(consoleSpy).toHaveBeenCalledWith(
        'Autosave: cache write failed',
        expect.any(DOMException),
      );
      controller.stop();
    } finally {
      consoleSpy.mockRestore();
      restore();
    }
  });

  it('does not double-commit when the unload family fires twice', () => {
    // GIVEN autosave with one edit pending and the unload hooks
    // attached (a normal browser close fires beforeunload AND
    // pagehide — both):
    const store = storeWithDocument();
    const controller = start(store);
    const visibility = new FakeEventTarget();
    const unload = new FakeEventTarget();
    const detach = attachFlushHooks(controller, {
      visibility,
      unload: [unload],
      isHidden: () => false,
    });
    store.getState().setTempoBpm(130);

    // WHEN both unload events fire with no edit in between:
    unload.dispatch('beforeunload');
    unload.dispatch('pagehide');

    // THEN the identical record is committed exactly ONCE — the
    // dirty flag makes the second flushNow a no-op:
    expect(cache.saves).toHaveLength(1);
    detach();
    controller.stop();
  });

  it('flushNow is a no-op when nothing is pending', () => {
    const store = storeWithDocument();
    const controller = start(store);

    controller.flushNow();
    expect(cache.saves).toHaveLength(0);
    controller.stop();
  });
});

describe('flush contract + controller holder (P2.9 flush-before-swap)', () => {
  it('flushNow resolves only after the commit save has settled', async () => {
    // GIVEN a target whose save settles on an explicit signal (the
    // flush-before-swap discipline awaits the outbox enqueue, so the
    // promise must not resolve early):
    const store = storeWithDocument();
    let releaseSave: (() => void) | null = null;
    let saveSettled = false;
    const target: AutosaveTarget = {
      saveSong: () =>
        new Promise<void>((resolve) => {
          releaseSave = () => {
            saveSettled = true;
            resolve();
          };
        }),
    };
    const controller = startAutosave(store, target);

    // WHEN an edit is flushed:
    store.getState().setTempoBpm(130);
    let flushResolved = false;
    const flush = controller.flushNow().then(() => {
      flushResolved = true;
    });

    // THEN the flush promise stays pending while the save is in
    // flight, and resolves only once the save settles:
    await Promise.resolve();
    expect(flushResolved).toBe(false);
    expect(saveSettled).toBe(false);
    (releaseSave as unknown as () => void)();
    await flush;
    expect(flushResolved).toBe(true);
    expect(saveSettled).toBe(true);
    controller.stop();
  });

  it('flushNow with nothing pending resolves immediately', async () => {
    // GIVEN a fresh controller with no edits:
    const store = storeWithDocument();
    const cache = new RecordingCache();
    const controller = startAutosave(store, cache);

    // WHEN flushNow is called:
    // THEN it resolves without writing anything:
    await controller.flushNow();
    expect(cache.saves).toHaveLength(0);
    controller.stop();
  });

  it('the controller holder round-trips set/get (app singleton pattern)', () => {
    // GIVEN the holder at its default:
    setAutosaveController(null);
    expect(getAutosaveController()).toBeNull();

    // WHEN a controller is registered:
    const store = storeWithDocument();
    const controller = startAutosave(store, new RecordingCache());

    // THEN the holder hands it back (and clears on null):
    setAutosaveController(controller);
    expect(getAutosaveController()).toBe(controller);
    setAutosaveController(null);
    expect(getAutosaveController()).toBeNull();
    controller.stop();
  });
});
