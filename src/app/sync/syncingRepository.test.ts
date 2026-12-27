/**
 * SyncingRepository unit tests (P2.4; 02 §Sync model, 03 SY-1..7 +
 * SR-2..5). The task's required coverage: outbox enqueue/drain
 * ordering, delta apply/evict, conflict resolution paths, state
 * machine transitions, offline queue accumulation — plus the SY-7
 * failure matrix, boot/session reconciliation and SR-5 logout.
 *
 * Everything is injected: fake IDB, fake remote (contract-shaped),
 * fake localStorage, injectable probe/clock/online flag. No DOM, no
 * globals beyond the IDB fake.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createSyncingRepository,
  getSyncingRepository,
  isSyncableSongId,
  setSyncingRepository,
  type EvictionNote,
  type SyncingRepository,
} from './syncingRepository';
import {
  FakeRemoteRepository,
  FakeStorage,
  TEST_ACCOUNT,
  UUID_A,
  UUID_B,
  UUID_C,
  apiError,
  networkError,
  probeResult,
  songFixture,
  testDocument,
  type RemoteMethod,
} from './fakes';
import {
  createLocalOutboxMirror,
  createOutboxStore,
  type OutboxStore,
} from '../storage/outbox';
import { createIndexedDbSongCache, type SongCache } from '../storage/songCache';
import { createSessionStore } from '../storage/sessionStore';
import { createSyncWrites } from '../storage/syncWrites';
import { installFakeIndexedDb } from '../storage/fakeIndexedDb';
import type { SessionProbeResult } from '../storage/api';
import type { SyncStatusView } from './syncStatus';
import { LAST_SYNC_MARKER_KEY, META_STORE } from '../storage/idb';

const DOC = testDocument();

interface Harness {
  repo: SyncingRepository;
  remote: FakeRemoteRepository;
  cache: SongCache;
  outbox: OutboxStore;
  mirror: FakeStorage;
  statuses: SyncStatusView[];
  evictionNotes: EvictionNote[];
  sessionExpiredPrompts: { count: number };
  /** SR-2 mirror-degradation warnings (one-time per session). */
  mirrorDegradedPrompts: { count: number };
  /** Mutable injectable clock (the 429 Retry-After test advances it). */
  clock: { value: number };
  online: boolean;
  probe: { kind: SessionProbeResult['kind']; account?: typeof TEST_ACCOUNT };
  latestStatus(): SyncStatusView;
  writeSong(
    songId: string,
    overrides?: { title?: string; bpm?: number },
  ): Promise<void>;
  seedCachedSong(songId: string, version?: number): Promise<void>;
  outboxCount(): Promise<number>;
}

let restoreIdb: () => void;
let harness: Harness;

function buildHarness(): Harness {
  const remote = new FakeRemoteRepository();
  const cache = createIndexedDbSongCache();
  const outbox = createOutboxStore();
  const mirrorStorage = new FakeStorage();
  const mirror = createLocalOutboxMirror(mirrorStorage);
  const sessionStore = createSessionStore();
  const writes = createSyncWrites();

  const statuses: SyncStatusView[] = [];
  const evictionNotes: EvictionNote[] = [];
  const sessionExpiredPrompts = { count: 0 };
  const mirrorDegradedPrompts = { count: 0 };
  const clock = { value: 5000 };
  const online = { value: true };
  // LIVE probe state: tests mutate probe.kind between boot calls —
  // the probeSession closure must read the current values.
  const probe = {
    kind: 'anonymous' as SessionProbeResult['kind'],
    account: undefined as typeof TEST_ACCOUNT | undefined,
  };

  const repo = createSyncingRepository({
    remote,
    cache,
    outbox,
    mirror,
    sessionStore,
    writes,
    probeSession: async () => {
      if (probe.kind === 'authenticated' && probe.account !== undefined) {
        return { kind: 'authenticated', account: probe.account };
      }
      if (probe.kind === 'unreachable') {
        return { kind: 'unreachable', error: networkError() };
      }
      return { kind: 'anonymous' };
    },
    isOnline: () => online.value,
    publishStatus: (view) => statuses.push(view),
    now: () => clock.value,
    onEvicted: (note) => evictionNotes.push(note),
    onMirrorDegraded: () => {
      mirrorDegradedPrompts.count += 1;
    },
    onSessionExpired: () => {
      sessionExpiredPrompts.count += 1;
    },
  });

  return {
    repo,
    remote,
    cache,
    outbox,
    mirror: mirrorStorage,
    statuses,
    evictionNotes,
    sessionExpiredPrompts,
    mirrorDegradedPrompts,
    clock,
    get online() {
      return online.value;
    },
    set online(value: boolean) {
      online.value = value;
    },
    probe,
    latestStatus(): SyncStatusView {
      return statuses[statuses.length - 1];
    },
    async writeSong(songId, overrides = {}) {
      await repo.writeSong({
        id: songId,
        title: overrides.title ?? `Song ${songId.slice(0, 4)}`,
        document: testDocument(overrides.bpm ?? 120),
        updatedAt: 5000,
      });
    },
    async seedCachedSong(songId, version = 1) {
      await cache.saveSong({
        id: songId,
        title: `Song ${songId.slice(0, 4)}`,
        document: testDocument(),
        updatedAt: 4000,
        accountId: 'acct-test',
        version,
        serverUpdatedAt: '2026-01-01T00:00:00.000Z',
      });
    },
    async outboxCount() {
      return (await outbox.list()).length;
    },
  };
}

/** Minimal event-target fake for trigger arming (drainTriggers
 *  precedent). */
class FakeTriggerTarget {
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

/** Stalls the FIRST call of `method` until released — the callHook
 *  gate harness (the single-flight test's mechanism, factored out so
 *  the drain-stamp race regressions can stall a PUT/POST window and
 *  land a commit inside it). Later calls of the method pass through.
 *
 *  `reached` resolves once the stall is ENGAGED (the call was
 *  entered) — await it BEFORE landing the mid-window commit: the
 *  pushed state is resolved BEFORE the network call, so the stall
 *  guarantees the commit lands INSIDE the window. (The fake's IDB
 *  transactions complete via setTimeout TASKS, so every IDB read in
 *  the drain chain is a macrotask boundary — an ungated "write right
 *  after requestSync()" races the drain's own chain and can land the
 *  commit BEFORE the record load, defeating the test.) */
function gateFirstCall(
  h: Harness,
  method: RemoteMethod,
  /** Fail the Nth call of `method` instead of letting it proceed
   *  (thrown from the hook — the fake's gate runs BEFORE its
   *  failNext queue, so a queued failNext would be consumed by the
   *  stalled first call, not the one under test). */
  failOnCall?: { callNumber: number; error: Error },
): {
  release: () => void;
  reached: Promise<void>;
  callCount: () => number;
} {
  let calls = 0;
  let releaseGate: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });
  let markReached: (() => void) | undefined;
  const reached = new Promise<void>((resolve) => {
    markReached = resolve;
  });
  h.remote.callHook = async (calledMethod) => {
    if (calledMethod !== method) {
      return;
    }
    calls += 1;
    if (calls === 1) {
      markReached?.();
      await gate;
    }
    if (failOnCall !== undefined && calls === failOnCall.callNumber) {
      throw failOnCall.error;
    }
  };
  return {
    release: () => releaseGate?.(),
    reached,
    callCount: () => calls,
  };
}

/** Boot the harness with a live session (probe authenticated). */
async function bootSignedIn(h: Harness): Promise<void> {
  h.probe.kind = 'authenticated';
  h.probe.account = TEST_ACCOUNT;
  await h.repo.boot();
}

beforeEach(() => {
  ({ restore: restoreIdb } = installFakeIndexedDb());
  harness = buildHarness();
});

afterEach(() => {
  harness.repo.dispose();
  restoreIdb();
});

// ---------------------------------------------------------------------
// isSyncableSongId (the UUID gate)
// ---------------------------------------------------------------------

describe('isSyncableSongId', () => {
  it('accepts client-generated UUIDs and rejects everything else', () => {
    expect(isSyncableSongId(UUID_A)).toBe(true);
    expect(isSyncableSongId('seed-song-guitar-0001')).toBe(false);
    expect(isSyncableSongId('not-a-uuid')).toBe(false);
  });
});

// ---------------------------------------------------------------------
// writeSong — account gating + SR-2 enqueue
// ---------------------------------------------------------------------

describe('writeSong', () => {
  it('writes cache-only when logged out (P1 local-only mode preserved)', async () => {
    // GIVEN no session (P1 local-only):
    // WHEN an edit commits:
    await harness.writeSong(UUID_A);

    // THEN the cache gets the record, the outbox stays empty:
    const cached = await harness.cache.loadSong(UUID_A);
    expect(cached).not.toBeNull();
    expect(await harness.outboxCount()).toBe(0);
    expect(harness.mirror.raw('stringtab:outbox-mirror')).toBeNull();
  });

  it('enqueues a create entry + cache record + mirror when signed in (SR-2)', async () => {
    await bootSignedIn(harness);

    await harness.writeSong(UUID_A);

    const cached = await harness.cache.loadSong(UUID_A);
    expect(cached?.version ?? 0).toBe(0); // never pushed yet
    const entries = await harness.outbox.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      songId: UUID_A,
      op: 'create',
      quarantined: false,
    });
    expect(entries[0].payload?.document).toEqual(DOC);
    // The mirror carries the same entry (SR-2 durability).
    expect(harness.mirror.raw('stringtab:outbox-mirror')).toContain(UUID_A);
  });

  it('enqueues an update for a song the server already knows (version >= 1)', async () => {
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 3);

    await harness.writeSong(UUID_A);

    const entries = await harness.outbox.list();
    expect(entries[0].op).toBe('update');
  });

  it('keeps non-UUID songs local-only even with a session (contract gate)', async () => {
    // GIVEN a signed-in device and the P1 seed song (non-UUID id):
    await bootSignedIn(harness);

    // WHEN it is edited:
    await harness.writeSong('seed-song-guitar-0001');

    // THEN it caches but never queues — the server id contract
    // (03 SY-1) makes it unsyncable by construction.
    const cached = await harness.cache.loadSong('seed-song-guitar-0001');
    expect(cached).not.toBeNull();
    expect(await harness.outboxCount()).toBe(0);
  });

  it('adopts a logged-out local song as a create on the first sync write', async () => {
    // GIVEN a song created while logged out (cache record, version 0):
    await harness.writeSong(UUID_B);
    // THEN the user signs in:
    await bootSignedIn(harness);

    // WHEN the song is edited again:
    await harness.writeSong(UUID_B);

    // THEN the first sync write is a create (SY-6 — the create
    // happens while signed in; the id is a client UUID like any
    // other).
    const entries = await harness.outbox.list();
    expect(entries).toHaveLength(1);
    expect(entries[0].op).toBe('create');
  });
});

describe('slug plumbing (P2.9, FR-1.2.5)', () => {
  it('carries an explicit slug on the update payload', async () => {
    // GIVEN a signed-in device and a server-known song:
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 3);

    // WHEN the library writes the song with an edited slug:
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      updatedAt: 5000,
      slug: 'renamed-slug',
    });

    // THEN the update entry carries the slug (the drain PUTs it):
    const entries = await harness.outbox.list();
    expect(entries[0].op).toBe('update');
    expect(entries[0].payload?.slug).toBe('renamed-slug');
  });

  it('drains the slug edit to the server (the PUT carries the field)', async () => {
    // GIVEN a signed-in device, a server song, and a cache record:
    await bootSignedIn(harness);
    harness.remote.seed({
      id: UUID_A,
      accountId: 'acct-test',
      title: 'Song aaaa',
      slug: 'old-slug',
      artist: null,
      album: null,
      comments: null,
      copyright: null,
      tags: [],
      version: 3,
      document: testDocument(),
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    await harness.seedCachedSong(UUID_A, 3);

    // WHEN the slug edit is written and synced:
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      updatedAt: 5000,
      slug: 'new-slug',
    });
    await harness.repo.requestSync();

    // THEN the update call carried the slug and the server row has it:
    const updateCall = harness.remote.calls.find(
      (call) => call.method === 'update',
    );
    expect(updateCall?.slug).toBe('new-slug');
    expect(harness.remote.serverSong(UUID_A)?.slug).toBe('new-slug');
  });

  it('keeps a slug edit riding a pending create (coalescing re-snapshots from cache)', async () => {
    // GIVEN a signed-in device and a song with a PENDING create:
    await bootSignedIn(harness);
    await harness.writeSong(UUID_A);

    // WHEN the library edits its slug BEFORE the create drains:
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      updatedAt: 5001,
      slug: 'early-slug',
    });

    // THEN there is still ONE entry (whole-document coalescing) and
    // the cache record carries the slug:
    const entries = await harness.outbox.list();
    expect(entries).toHaveLength(1);
    expect(entries[0].op).toBe('create');
    const cached = await harness.cache.loadSong(UUID_A);
    expect(cached?.slug).toBe('early-slug');

    // WHEN the drain runs, the create pushes the cache's CURRENT
    // state — slug included (resolveLocalState: record wins):
    await harness.repo.requestSync();
    const createCall = harness.remote.calls.find(
      (call) => call.method === 'create',
    );
    expect(createCall?.slug).toBe('early-slug');
    expect(harness.remote.serverSong(UUID_A)?.slug).toBe('early-slug');
  });

  it('writes omitting the server-blessed fields preserve the cached values', async () => {
    // GIVEN a signed-in device and a cached record carrying server
    // fields (artist/album/slug):
    await bootSignedIn(harness);
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      updatedAt: 4000,
      version: 2,
      artist: 'The Artist',
      album: 'The Album',
      slug: 'server-slug',
    });

    // WHEN an autosave-feed write lands (the editor record carries
    // NO album/slug — buildRecord's shape; artist lane: the editor
    // state now owns the artist, so an AUTOSAVE write carries it —
    // this write omits it, which is the library-write posture):
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(130),
      updatedAt: 5000,
    });

    // THEN the server-blessed fields survive the merge:
    const cached = await harness.cache.loadSong(UUID_A);
    expect(cached?.artist).toBe('The Artist');
    expect(cached?.album).toBe('The Album');
    expect(cached?.slug).toBe('server-slug');
  });

  it('library writes with explicit artist/album/slug win over cached values', async () => {
    // GIVEN a signed-in device and a cached record with server fields:
    await bootSignedIn(harness);
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      updatedAt: 4000,
      version: 2,
      artist: 'Old Artist',
      slug: 'old-slug',
    });

    // WHEN a library write carries explicit values (rename / slug
    // edit shape):
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Renamed',
      document: testDocument(),
      updatedAt: 5000,
      artist: 'New Artist',
      slug: 'new-slug',
    });

    // THEN the explicit values win:
    const cached = await harness.cache.loadSong(UUID_A);
    expect(cached?.title).toBe('Renamed');
    expect(cached?.artist).toBe('New Artist');
    expect(cached?.slug).toBe('new-slug');
  });
});

// ---------------------------------------------------------------------
// Library-tags lane (05 FR-1.2 amendment): tags ride the outbox
// payload + the sync feed like every other song field.
// ---------------------------------------------------------------------

describe('tag plumbing (library-tags lane)', () => {
  it('carries the tag list on the update payload', async () => {
    // GIVEN a signed-in device and a server-known song:
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 3);

    // WHEN the library writes the song with a tag list:
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      tags: ['rock', 'jazz'],
      updatedAt: 5000,
    });

    // THEN the update entry carries the tags (the drain PUTs them):
    const entries = await harness.outbox.list();
    expect(entries[0].op).toBe('update');
    expect(entries[0].payload?.tags).toEqual(['rock', 'jazz']);
  });

  it('drains the tag edit to the server (the PUT carries the field)', async () => {
    // GIVEN a signed-in device, a server song, and a cache record:
    await bootSignedIn(harness);
    harness.remote.seed(songFixture(UUID_A, { version: 3 }));
    await harness.seedCachedSong(UUID_A, 3);

    // WHEN the tag edit is written and synced:
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      tags: ['bluegrass'],
      updatedAt: 5000,
    });
    await harness.repo.requestSync();

    // THEN the server row carries the tags:
    expect(harness.remote.serverSong(UUID_A)?.tags).toEqual(['bluegrass']);
  });

  it('the autosave feed carries the editor tag list (the record always has the field)', async () => {
    // GIVEN a signed-in device and a cached record with a stale tag
    // list (the editor state is the single source of truth for the
    // working song's tags — buildRecord's shape):
    await bootSignedIn(harness);
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      updatedAt: 4000,
      version: 2,
      tags: ['stale'],
    });

    // WHEN an autosave-feed write lands (the editor record carries
    // the CURRENT tag list):
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(130),
      tags: ['fresh'],
      updatedAt: 5000,
    });

    // THEN the editor's list wins the merge (the songTitle rule):
    const cached = await harness.cache.loadSong(UUID_A);
    expect(cached?.tags).toEqual(['fresh']);
  });

  it('a write WITHOUT the tags field keeps the cached values', async () => {
    // GIVEN a signed-in device and a cached record carrying tags:
    await bootSignedIn(harness);
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      updatedAt: 4000,
      version: 2,
      tags: ['kept'],
    });

    // WHEN a write omits the field entirely:
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(130),
      updatedAt: 5000,
    });

    // THEN the cached tags survive the merge (the artist/album
    // fall-through rule, verbatim):
    const cached = await harness.cache.loadSong(UUID_A);
    expect(cached?.tags).toEqual(['kept']);
  });

  it('keeps a mid-window tag edit when the drain stamp lands (the race guard)', async () => {
    // GIVEN a queued update carrying 'old' on a server-known song:
    await bootSignedIn(harness);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.seedCachedSong(UUID_A, 1);
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      tags: ['old'],
      updatedAt: 5000,
    });

    // GIVEN a drain that stalls inside the PUT:
    const gate = gateFirstCall(harness, 'update');
    const sync = harness.repo.requestSync();

    // WHEN a tag edit commits INSIDE the PUT window:
    await gate.reached; // the stall is engaged — the pushed state is pinned
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      tags: ['new'],
      updatedAt: 6000,
    });
    gate.release();
    await sync;

    // THEN the mid-window tag edit SURVIVED — it reached the server
    // via the held entry's next pass (the race guard compares the
    // tag list like title/document/slug), NOT clobbered by the stale
    // pre-PUT stamp:
    expect(harness.remote.serverSong(UUID_A)?.tags).toEqual(['new']);
    expect((await harness.cache.loadSong(UUID_A))?.tags).toEqual(['new']);
    expect(await harness.outboxCount()).toBe(0);
    harness.remote.callHook = null;
  });

  it('carries comments/copyright on the update payload', async () => {
    // GIVEN a signed-in device and a server-known song:
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 3);

    // WHEN the library writes the song with header text:
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      comments: 'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
      copyright: 'CC0',
      updatedAt: 5000,
    });

    // THEN the update entry carries the fields (the drain PUTs them):
    const entries = await harness.outbox.list();
    expect(entries[0].op).toBe('update');
    expect(entries[0].payload?.comments).toBe(
      'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
    );
    expect(entries[0].payload?.copyright).toBe('CC0');
  });

  it('drains the comments edit to the server (the PUT carries the field)', async () => {
    // GIVEN a signed-in device, a server song, and a cache record:
    await bootSignedIn(harness);
    harness.remote.seed(songFixture(UUID_A, { version: 3 }));
    await harness.seedCachedSong(UUID_A, 3);

    // WHEN the comments edit is written and synced:
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      comments: 'Drop C, Capo 2',
      updatedAt: 5000,
    });
    await harness.repo.requestSync();

    // THEN the server row carries the comments (and the copyright
    // clear rides the explicit-null posture — the fake mirrors the
    // real backend's array_key_exists rule):
    expect(harness.remote.serverSong(UUID_A)?.comments).toBe('Drop C, Capo 2');
    expect(harness.remote.serverSong(UUID_A)?.copyright).toBeNull();
  });

  it('a write WITHOUT the comments field keeps the cached values', async () => {
    // GIVEN a signed-in device and a cached record carrying header
    // text:
    await bootSignedIn(harness);
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      updatedAt: 4000,
      version: 2,
      comments: 'kept',
      copyright: 'CC0',
    });

    // WHEN a write omits the fields entirely (the library-write
    // posture for a legacy record):
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(130),
      updatedAt: 5000,
    });

    // THEN the cached values survive the merge (the artist/album
    // fall-through rule, verbatim):
    const cached = await harness.cache.loadSong(UUID_A);
    expect(cached?.comments).toBe('kept');
    expect(cached?.copyright).toBe('CC0');
  });

  it('keeps a mid-window comments edit when the drain stamp lands (the race guard)', async () => {
    // GIVEN a queued update carrying the OLD comments on a
    // server-known song:
    await bootSignedIn(harness);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.seedCachedSong(UUID_A, 1);
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      comments: 'Capo 1',
      updatedAt: 5000,
    });

    // GIVEN a drain that stalls inside the PUT:
    const gate = gateFirstCall(harness, 'update');
    const sync = harness.repo.requestSync();

    // WHEN a comments edit commits INSIDE the PUT window:
    await gate.reached; // the stall is engaged — the pushed state is pinned
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(),
      comments: 'Capo 2',
      updatedAt: 6000,
    });
    gate.release();
    await sync;

    // THEN the mid-window edit SURVIVED — it reached the server via
    // the held entry's next pass (the race guard compares the header
    // text like title/document/tags), NOT clobbered by the stale
    // pre-PUT stamp:
    expect(harness.remote.serverSong(UUID_A)?.comments).toBe('Capo 2');
    expect((await harness.cache.loadSong(UUID_A))?.comments).toBe('Capo 2');
    expect(await harness.outboxCount()).toBe(0);
    harness.remote.callHook = null;
  });

  it('the conflict overwrite re-PUT carries the local header text', async () => {
    // GIVEN a conflicted song whose LOCAL state carries comments
    // (the overwrite resolution re-PUTs the FULL local state — the
    // header text rides like every other field):
    await bootSignedIn(harness);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.seedCachedSong(UUID_A, 1);
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(150),
      comments: 'Local capo notes',
      updatedAt: 5000,
    });
    // The server moves on (another device) — the local PUT 409s:
    harness.remote.seed(
      songFixture(UUID_A, { version: 2, comments: 'Server-side notes' }),
    );
    harness.remote.failNext('update', apiError(409, 'stale_version'));
    await harness.repo.requestSync();

    // WHEN the user chooses "overwrite server":
    const result = await harness.repo.resolveConflict(UUID_A, 'overwrite');

    // THEN the re-PUT carried the LOCAL header text (the local state
    // wins the overwrite — the server's concurrent comments are
    // superseded by the user's choice):
    expect(result.ok).toBe(true);
    expect(harness.remote.serverSong(UUID_A)?.comments).toBe(
      'Local capo notes',
    );
  });

  it('the delta pull applies the server header text to clean songs', async () => {
    // GIVEN a signed-in device that established its marker with a
    // song carrying NO header text:
    await bootSignedIn(harness);
    harness.remote.seed(
      songFixture(UUID_A, { updatedAt: '2026-01-02T00:00:00.000Z' }),
    );
    await harness.repo.requestSync();

    // GIVEN the song changed server-side WITH header text (another
    // device edited it — the pull is clean, no queued edits):
    harness.remote.seed(
      songFixture(UUID_A, {
        updatedAt: '2026-01-05T00:00:00.000Z',
        version: 2,
        comments: 'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
        copyright: 'CC0',
      }),
    );

    // WHEN the pull applies:
    await harness.repo.requestSync();

    // THEN the cache record carries the server's header text (the
    // pull/apply path — toCachedRecord rides the fields like every
    // other song field):
    const cached = await harness.cache.loadSong(UUID_A);
    expect(cached?.comments).toBe(
      'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
    );
    expect(cached?.copyright).toBe('CC0');
  });
});

// ---------------------------------------------------------------------
// Drain ordering + per-song serialization + version re-stamping
// ---------------------------------------------------------------------

describe('drain ordering', () => {
  it('drains entries in enqueue (autoIncrement) order', async () => {
    await bootSignedIn(harness);
    // GIVEN entries enqueued create(B), update(A), create(C):
    await harness.seedCachedSong(UUID_A, 1);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.writeSong(UUID_B); // create
    await harness.writeSong(UUID_A); // update
    await harness.writeSong(UUID_C); // create

    // WHEN the drain runs:
    await harness.repo.requestSync();

    // THEN the call order matches the enqueue order:
    const mutations = harness.remote.calls.filter((call) =>
      ['create', 'update'].includes(call.method),
    );
    expect(mutations.map((call) => [call.method, call.songId])).toEqual([
      ['create', UUID_B],
      ['update', UUID_A],
      ['create', UUID_C],
    ]);
    expect(await harness.outboxCount()).toBe(0);
  });

  it("re-stamps each PUT with the client's CURRENT known version (no 409-vs-self)", async () => {
    // GIVEN a server-known song with TWO queued updates (whole-doc
    // snapshots, 03 Q6):
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 1);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.writeSong(UUID_A, { bpm: 130 });
    await harness.writeSong(UUID_A, { bpm: 140 });

    // WHEN the drain runs:
    await harness.repo.requestSync();

    // THEN the first PUT targets version 1; after the server bumps
    // to 2 the second PUT targets 2 — re-stamping from the cache,
    // NOT the (stale) enqueue-time version.
    const updates = harness.remote.calls.filter((c) => c.method === 'update');
    expect(updates.map((c) => c.version)).toEqual([1, 2]);
    expect(harness.remote.serverVersion(UUID_A)).toBe(3);
  });

  it('drains a create plus later edits as ONE create carrying the latest snapshot', async () => {
    // GIVEN a brand-new song created and then edited offline:
    await bootSignedIn(harness);
    await harness.writeSong(UUID_A); // create
    await harness.writeSong(UUID_A, { bpm: 150 }); // rides the create

    // WHEN the drain runs:
    await harness.repo.requestSync();

    // THEN whole-document snapshots (03 Q6) mean one POST carries
    // the song's CURRENT state — no second entry, no 409-vs-self:
    const mutations = harness.remote.calls.filter((c) =>
      ['create', 'update'].includes(c.method),
    );
    expect(mutations.map((c) => c.method)).toEqual(['create']);
    expect(harness.remote.serverVersion(UUID_A)).toBe(1);
    expect(harness.remote.serverSong(UUID_A)?.document.tempo[0].bpm).toBe(150);
    expect(await harness.outboxCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------
// Drain depth (library batch-scale lane — the "Syncing k of N…"
// surface: the repository publishes the counters; syncStatus.ts owns
// the wording; the library pill + the editor status render it).
// ---------------------------------------------------------------------

describe('drain depth publishing', () => {
  it('publishes per-entry depth during a multi-entry drain, retired at the end', async () => {
    // GIVEN a signed-in device with THREE pending creates:
    await bootSignedIn(harness);
    await harness.writeSong(UUID_A);
    await harness.writeSong(UUID_B);
    await harness.writeSong(UUID_C);
    expect(await harness.outboxCount()).toBe(3);

    // Stall the FIRST create so the drain's chain is observable
    // mid-flight (the gate harness's mechanism — the callHook runs
    // BEFORE the fake's network work):
    const gate = gateFirstCall(harness, 'create');

    // WHEN the sync runs and the first POST is engaged:
    const syncPromise = harness.repo.requestSync();
    await gate.reached;

    // THEN the drain is marked in flight (the opening publish —
    // total 0 until drain() lists the outbox: the plain "Syncing…"):
    const opening = harness.statuses.at(-1);
    expect(opening?.state).toBe('syncing');

    // WHEN the gate releases (all three creates drain):
    gate.release();
    await syncPromise;

    // THEN the published sequence carried the depth — per-entry
    // counts over the run's total (the invariant the pill reads):
    const syncingViews = harness.statuses.filter(
      (view) => view.state === 'syncing',
    );
    const depths = syncingViews
      .map((view) => view.drainProgress)
      .filter(
        (progress): progress is { done: number; total: number } =>
          progress !== null && progress.total > 0,
      );
    expect(depths).toContainEqual({ done: 1, total: 3 });
    expect(depths).toContainEqual({ done: 2, total: 3 });
    expect(depths).toContainEqual({ done: 3, total: 3 });

    // AND the final status retired the depth (the queue drained +
    // the pull settled: no counters leak into the resting state):
    const final = harness.latestStatus();
    expect(final.drainProgress).toBeNull();
    expect(await harness.outboxCount()).toBe(0);
  });

  it('keeps the depth honest when entries enqueue mid-drain (the restore race)', async () => {
    // GIVEN a signed-in device, ONE pending create, and a drain
    // stalled on its POST:
    await bootSignedIn(harness);
    await harness.writeSong(UUID_A);
    const gate = gateFirstCall(harness, 'create');
    const syncPromise = harness.repo.requestSync();
    await gate.reached;

    // WHEN a SECOND song enqueues mid-drain (the batch-scale
    // restore racing its own drain — writeSong does not re-trigger
    // the single-flight run; the drain's re-list picks it up):
    await harness.writeSong(UUID_B);
    gate.release();
    await syncPromise;

    // THEN the total grew to cover the discovered work (the max()
    // stamp — "Syncing k of N…" never reads past its total) and
    // BOTH entries landed:
    const depths = harness.statuses
      .map((view) => view.drainProgress)
      .filter(
        (progress): progress is { done: number; total: number } =>
          progress !== null && progress.total > 0,
      );
    const totals = depths.map((progress) => progress.total);
    expect(Math.max(...totals)).toBe(2);
    expect(
      harness.statuses.every(
        (view) =>
          view.drainProgress === null ||
          view.drainProgress.done <= view.drainProgress.total,
      ),
    ).toBe(true);
    expect(await harness.outboxCount()).toBe(0);
    expect(harness.remote.serverSong(UUID_B)).not.toBeNull();
  });
});

// ---------------------------------------------------------------------
// Offline queue accumulation (task requirement + SY-5)
// ---------------------------------------------------------------------

describe('offline queue accumulation', () => {
  it('queues edits offline and pushes them on the next online sync', async () => {
    // GIVEN a signed-in device that goes OFFLINE:
    await bootSignedIn(harness);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.seedCachedSong(UUID_A, 1);
    harness.online = false;

    // WHEN two edits commit offline:
    await harness.writeSong(UUID_A, { bpm: 130 });
    await harness.writeSong(UUID_A, { bpm: 140 });

    // THEN the status is offline with the pending count (SY-5 —
    // never a silent failure):
    expect(harness.latestStatus().state).toBe('offline');
    expect(harness.latestStatus().pendingCount).toBe(2);
    expect(await harness.outboxCount()).toBe(2);

    // WHEN the device reconnects and syncs:
    harness.online = true;
    await harness.repo.requestSync();

    // THEN the outbox drains with no loss:
    expect(await harness.outboxCount()).toBe(0);
    expect(harness.remote.serverVersion(UUID_A)).toBe(3);
    expect(harness.latestStatus().state).toBe('synced');
  });

  it('does not pull while offline (the marker and cache stay put)', async () => {
    await bootSignedIn(harness);
    harness.online = false;
    const callsBefore = harness.remote.calls.length;

    await harness.repo.requestSync();

    // THEN no list/delta call was made beyond what boot did:
    expect(harness.remote.calls.length).toBe(callsBefore);
  });
});

// ---------------------------------------------------------------------
// SY-7 failure matrix
// ---------------------------------------------------------------------

describe('drain failure handling (SY-7)', () => {
  it('pauses on 401, preserves the outbox, and surfaces the re-login prompt', async () => {
    // GIVEN a signed-in device with a queued update:
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 1);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.writeSong(UUID_A);
    harness.remote.failNext('update', apiError(401, 'unauthenticated'));

    // WHEN the drain hits the 401:
    await harness.repo.requestSync();

    // THEN the session-expired state shows, the prompt fired, the
    // outbox is untouched, and further syncs are paused:
    expect(harness.latestStatus().state).toBe('error');
    expect(harness.sessionExpiredPrompts.count).toBe(1);
    expect(await harness.outboxCount()).toBe(1);

    const callsBefore = harness.remote.calls.length;
    await harness.repo.requestSync();
    expect(harness.remote.calls.length).toBe(callsBefore); // paused
  });

  it('drops the op and evicts the song on 404 (SY-4), with the discard note', async () => {
    // GIVEN a queued update whose song is tombstoned server-side:
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 1);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.seedCachedSong(UUID_B, 1); // healthy sibling song
    harness.remote.seed(songFixture(UUID_B, { version: 1 }));
    await harness.writeSong(UUID_A);
    await harness.writeSong(UUID_B);
    // The server-side truth for a 404: the song IS tombstoned (a
    // bare injected 404 would let the same sync's pull legitimately
    // re-apply the song — the simulation must be consistent).
    harness.remote.tombstone(UUID_A);

    // WHEN the drain hits the 404:
    await harness.repo.requestSync();

    // THEN the 404'd song is evicted with its queued entry (the
    // note names the discarded edit count)...
    expect(await harness.cache.loadSong(UUID_A)).toBeNull();
    expect(harness.evictionNotes).toHaveLength(1);
    expect(harness.evictionNotes[0].songId).toBe(UUID_A);
    expect(harness.evictionNotes[0].discardedOps).toBe(1);
    // ...and the healthy sibling drained normally (the 404 did not
    // poison the in-order queue):
    expect(harness.remote.serverVersion(UUID_B)).toBe(2);
    expect(await harness.outboxCount()).toBe(0);
  });

  it('quarantines a permanent 4xx and keeps the queue flowing (SY-7)', async () => {
    // GIVEN a create that will hit song_limit_reached:
    await bootSignedIn(harness);
    harness.remote.failNext('create', apiError(400, 'song_limit_reached'));
    await harness.writeSong(UUID_A); // will quarantine
    await harness.writeSong(UUID_B); // must still flow

    // WHEN the drain runs:
    await harness.repo.requestSync();

    // THEN the failing op is quarantined (surfaced, not dropped),
    // the healthy op drained, and the status carries the count:
    const entries = await harness.outbox.list();
    const quarantined = entries.filter((e) => e.quarantined);
    expect(quarantined).toHaveLength(1);
    expect(quarantined[0].songId).toBe(UUID_A);
    expect(quarantined[0].quarantineCode).toBe('song_limit_reached');
    expect(harness.remote.serverVersion(UUID_B)).toBe(1);
    expect(harness.latestStatus().quarantinedCount).toBe(1);

    // AND the user can see the quarantined op named:
    const views = await harness.repo.getQuarantinedOps();
    expect(views).toHaveLength(1);
    expect(views[0].code).toBe('song_limit_reached');
  });

  it("holds the song's later ops behind a quarantined create (SY-7)", async () => {
    await bootSignedIn(harness);
    harness.remote.failNext('create', apiError(400, 'song_limit_reached'));
    await harness.writeSong(UUID_A); // create — quarantines
    // A later op for the same song (a delete via the P2.9 wiring):
    await harness.repo.requestSongDelete(UUID_A);
    await harness.writeSong(UUID_B); // other song — flows

    await harness.repo.requestSync();

    // THEN the held op never reached the server...
    expect(
      harness.remote.calls.some(
        (c) => c.songId === UUID_A && c.method !== 'create',
      ),
    ).toBe(false);
    expect(harness.remote.serverVersion(UUID_B)).toBe(1);

    // ...and discarding the quarantined create drops the held ops
    // behind explicit confirmation (the count names them):
    const quarantined = (await harness.outbox.list()).find(
      (e) => e.quarantined,
    );
    expect(quarantined).toBeDefined();
    const held = await harness.repo.getHeldOpCountForSong(UUID_A);
    expect(held).toBe(2); // the quarantined create + the held delete

    const discard = await harness.repo.discardQuarantinedOp(quarantined!.key);
    if (!discard.ok) {
      throw new Error('expected the discard to succeed');
    }
    expect(discard.droppedOps).toBe(2);
    expect(await harness.outboxCount()).toBe(0);
  });

  it('re-queues a quarantined create with a fresh cache snapshot (edits survive)', async () => {
    await bootSignedIn(harness);
    harness.remote.failNext('create', apiError(400, 'song_limit_reached'));
    await harness.writeSong(UUID_A, { bpm: 120 });

    await harness.repo.requestSync();
    const quarantined = (await harness.outbox.list()).find(
      (e) => e.quarantined,
    );

    // The user frees library space AND edits the song meanwhile:
    await harness.writeSong(UUID_A, { bpm: 160 });

    // WHEN the op is re-queued:
    await harness.repo.requeueQuarantinedOp(quarantined!.key);

    // THEN the re-queued payload is the song's CURRENT cache state:
    const entries = await harness.outbox.list();
    const requeued = entries.find((e) => e.key === quarantined!.key);
    expect(requeued?.quarantined).toBe(false);
    expect(requeued?.payload?.document.tempo[0].bpm).toBe(160);
  });

  it('retries on 429 / 5xx / network without dropping anything', async () => {
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 1);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.writeSong(UUID_A);

    // GIVEN each transient failure in turn:
    for (const failure of [
      apiError(429, 'rate_limited'),
      apiError(503, 'service_unavailable'),
      networkError(),
    ]) {
      harness.remote.failNext('update', failure);
      // WHEN the drain hits it:
      await harness.repo.requestSync();
      // THEN nothing is lost and the op is still queued:
      expect(await harness.outboxCount()).toBe(1);
      expect(harness.latestStatus().state).not.toBe('error');
    }

    // WHEN the network recovers and the drain runs clean:
    await harness.repo.requestSync();
    expect(await harness.outboxCount()).toBe(0);
    expect(harness.remote.serverVersion(UUID_A)).toBe(2);
  });
});

// ---------------------------------------------------------------------
// Conflict resolution (SY-2)
// ---------------------------------------------------------------------

describe('conflict resolution (SY-2)', () => {
  /** Sets up: signed-in, song A on the server at version 1 with a
   *  queued local update that will 409. */
  async function setupConflict(h: Harness): Promise<void> {
    await bootSignedIn(h);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.seedCachedSong(UUID_A, 1);
    await harness.writeSong(UUID_A, { bpm: 150 });
    // The server moves on (another device) — the local PUT 409s:
    harness.remote.seed(songFixture(UUID_A, { version: 2 }));
    harness.remote.failNext('update', apiError(409, 'stale_version'));
    await harness.repo.requestSync();
  }

  it('marks the song conflicted, holds its ops, and surfaces the conflict state', async () => {
    await setupConflict(harness);

    // THEN the status is conflict (not pending/synced):
    expect(harness.latestStatus().state).toBe('conflict');
    expect(harness.latestStatus().conflictedCount).toBe(1);
    // AND the cache carries the conflicted flag (survives reload):
    const cached = await harness.cache.loadSong(UUID_A);
    expect(cached?.conflicted).toBe(true);
    // AND the queued op is held, not dropped:
    expect(await harness.outboxCount()).toBe(1);
    // AND the conflicted song is listed for the UI:
    const songs = await harness.repo.getConflictedSongs();
    expect(songs.map((s) => s.songId)).toEqual([UUID_A]);
  });

  it('keeps server version: discards the local outbox and refetches', async () => {
    await setupConflict(harness);

    // WHEN the user chooses "keep server version":
    const result = await harness.repo.resolveConflict(UUID_A, 'keep-server');

    // THEN the resolution reports the discarded count...
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.resolution).toBe('keep-server');
    expect(result.discardedOps).toBe(1);
    // ...the local outbox is empty...
    expect(await harness.outboxCount()).toBe(0);
    // ...the cache now holds the SERVER's record (version 2)...
    const cached = await harness.cache.loadSong(UUID_A);
    expect(cached?.version).toBe(2);
    expect(cached?.conflicted).toBe(false);
    // ...and the status is no longer conflict:
    expect(harness.latestStatus().state).toBe('synced');
  });

  it('overwrites: re-stamps with the server version and re-PUTs the local doc', async () => {
    await setupConflict(harness);
    // The server's current state for the re-stamp:
    const serverSong = harness.remote.serverSong(UUID_A);
    expect(serverSong?.version).toBe(2);

    // WHEN the user chooses "overwrite server":
    const result = await harness.repo.resolveConflict(UUID_A, 'overwrite');

    // THEN the re-PUT targeted the server's CURRENT version (2)...
    expect(result.ok).toBe(true);
    const lastUpdate = [...harness.remote.calls]
      .reverse()
      .find((c) => c.method === 'update');
    expect(lastUpdate?.version).toBe(2);
    // ...the server now holds the LOCAL document (bpm 150, version 3)...
    expect(harness.remote.serverVersion(UUID_A)).toBe(3);
    const serverDoc = harness.remote.serverSong(UUID_A)?.document;
    expect(serverDoc?.tempo[0].bpm).toBe(150);
    // ...the queue is clear and the conflict is gone:
    expect(await harness.outboxCount()).toBe(0);
    expect((await harness.cache.loadSong(UUID_A))?.conflicted).toBe(false);
    expect(harness.latestStatus().state).toBe('synced');
  });

  it('re-prompts on a fresh 409 during overwrite (no silent resolution)', async () => {
    await setupConflict(harness);
    // The server moves AGAIN before the overwrite lands:
    harness.remote.seed(songFixture(UUID_A, { version: 5 }));
    harness.remote.failNext('update', apiError(409, 'stale_version'));

    // WHEN the overwrite re-PUT hits the fresh 409:
    const result = await harness.repo.resolveConflict(UUID_A, 'overwrite');

    // THEN the song stays conflicted and the user is re-prompted:
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('stale-again');
    expect((await harness.cache.loadSong(UUID_A))?.conflicted).toBe(true);
    expect(harness.latestStatus().state).toBe('conflict');
  });

  it("holds a conflicted song's later ops while other songs drain", async () => {
    await setupConflict(harness);
    // GIVEN a second queued update for the conflicted song + one
    // for a healthy song:
    await harness.writeSong(UUID_A, { bpm: 160 }); // held (conflicted)
    await harness.writeSong(UUID_B); // flows

    // WHEN the drain runs:
    await harness.repo.requestSync();

    // THEN the healthy song synced, the conflicted song's ops wait:
    expect(harness.remote.serverVersion(UUID_B)).toBe(1);
    const aEntries = (await harness.outbox.list()).filter(
      (e) => e.songId === UUID_A,
    );
    expect(aEntries).toHaveLength(2); // held update + the 409'd one
  });

  it('hydrates the conflict state from cache flags at boot', async () => {
    // GIVEN a reload with a conflicted cache record (flag persisted):
    await bootSignedIn(harness);
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: DOC,
      updatedAt: 4000,
      version: 1,
      conflicted: true,
    });

    // WHEN the app boots again:
    await bootSignedIn(harness);

    // THEN the conflict state is back (SY-2: no silent resolution):
    expect(harness.latestStatus().state).toBe('conflict');
    const songs = await harness.repo.getConflictedSongs();
    expect(songs.map((s) => s.songId)).toEqual([UUID_A]);
  });
});

// ---------------------------------------------------------------------
// Delta pull (SY-3 / SY-4)
// ---------------------------------------------------------------------

describe('delta pull', () => {
  it('first login fetches full, applies songs, and stores the max updatedAt', async () => {
    // GIVEN a server library of two songs:
    harness.remote.seed(
      songFixture(UUID_A, { updatedAt: '2026-01-02T00:00:00.000Z' }),
    );
    harness.remote.seed(
      songFixture(UUID_B, { updatedAt: '2026-01-03T00:00:00.000Z' }),
    );

    // WHEN the first signed-in boot runs:
    await bootSignedIn(harness);

    // THEN a FULL list (no marker yet) applied both songs...
    expect(harness.remote.calls.some((c) => c.method === 'list')).toBe(true);
    expect(await harness.cache.loadSong(UUID_A)).not.toBeNull();
    expect(await harness.cache.loadSong(UUID_B)).not.toBeNull();
    // ...and the marker holds the max updatedAt (SY-3).
    const marker = await readMarker();
    expect(marker).toBe('2026-01-03T00:00:00.000Z');
  });

  it('applies clean remote changes and dirty-skip protects queued edits', async () => {
    await bootSignedIn(harness);
    // GIVEN a first sync that established the marker:
    harness.remote.seed(
      songFixture(UUID_A, { updatedAt: '2026-01-02T00:00:00.000Z' }),
    );
    harness.remote.seed(
      songFixture(UUID_B, { updatedAt: '2026-01-02T00:00:00.000Z' }),
    );
    await harness.repo.requestSync();

    // GIVEN both songs changed server-side, and a LOCAL queued edit
    // on song A (dirty). The queued update is made to FAIL transiently
    // so the entry stays queued through the pull (the dirty-skip is
    // what's under test, not the conflict path):
    harness.remote.seed(
      songFixture(UUID_A, {
        updatedAt: '2026-01-05T00:00:00.000Z',
        version: 2,
      }),
    );
    harness.remote.seed(
      songFixture(UUID_B, {
        updatedAt: '2026-01-05T00:00:00.000Z',
        version: 2,
      }),
    );
    await harness.writeSong(UUID_A, { bpm: 150 }); // dirty — queued
    harness.remote.failNext('update', networkError());

    // WHEN the sync runs (drain retries, pull applies):
    await harness.repo.requestSync();

    // THEN song B (clean) was re-fetched in full...
    const songB = await harness.cache.loadSong(UUID_B);
    expect(songB?.version).toBe(2);
    // ...while song A (dirty) kept its local document (SY-3
    // dirty-skip — the queued edit is untouched):
    const songA = await harness.cache.loadSong(UUID_A);
    expect(songA?.document.tempo[0].bpm).toBe(150);
    // AND the queued entry is still queued for the next trigger:
    expect(await harness.outboxCount()).toBe(1);
  });

  it('evicts tombstoned songs even when dirty, dropping their entries (SY-4)', async () => {
    await bootSignedIn(harness);
    // The server song's updatedAt must stay INSIDE the delta window
    // the tombstone bump lands in (tombstones bump updatedAt —
    // 02 §Backend): seed at the clock's base stamp.
    harness.remote.seed(songFixture(UUID_A));
    await harness.repo.requestSync(); // establish marker + cache

    // GIVEN the song is tombstoned server-side AND dirty locally:
    harness.remote.tombstone(UUID_A);
    await harness.writeSong(UUID_A, { bpm: 150 }); // queued edit

    // WHEN the sync runs:
    await harness.repo.requestSync();

    // THEN the song is evicted EVEN THOUGH dirty (resurrection is
    // forbidden), the queued entries are dropped, and the note
    // names the discarded edits:
    expect(await harness.cache.loadSong(UUID_A)).toBeNull();
    expect(await harness.outboxCount()).toBe(0);
    expect(harness.evictionNotes).toHaveLength(1);
    expect(harness.evictionNotes[0].discardedOps).toBe(1);
  });

  it('the pull window never carries drain depth (review round b29c478)', async () => {
    // GIVEN a signed-in device with ONE pending create and the pull
    // phase stalled inside its list call:
    await bootSignedIn(harness);
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Pending',
      document: testDocument(),
      updatedAt: 5000,
    });
    const gate = gateFirstCall(harness, 'list');

    // WHEN the sync runs (drain stamps its depth, then pull starts):
    const syncPromise = harness.repo.requestSync();
    await gate.reached;

    // THEN the drain's depth DID ride the run (the stamp happened)…
    expect(
      harness.statuses.some(
        (view) => view.drainProgress !== null && view.drainProgress.total === 1,
      ),
    ).toBe(true);
    // …AND the status the pill paints MID-PULL carries no depth (the
    // pull reset is observed, not folklore: a stuck "1 of 1…" through
    // the pull window would read as a drain that never finishes).
    // (the reset publishes with draining still true across
    // drain-then-pull, so the mid-window view carries total 0 — the
    // plain "Syncing…" — never a stale depth:)
    expect(harness.statuses.at(-1)?.drainProgress?.total ?? 0).toBe(0);

    gate.release();
    await syncPromise;
    expect(harness.latestStatus().drainProgress).toBeNull();
  });

  it('keeps the marker when the pull fails (retry next trigger)', async () => {
    await bootSignedIn(harness);
    harness.remote.seed(
      songFixture(UUID_A, { updatedAt: '2026-01-02T00:00:00.000Z' }),
    );
    await harness.repo.requestSync();
    const markerBefore = await readMarker();

    harness.remote.failNext('delta', networkError());
    harness.remote.seed(
      songFixture(UUID_A, { updatedAt: '2026-01-06T00:00:00.000Z' }),
    );
    await harness.repo.requestSync();

    // THEN the failed pull did NOT advance the marker:
    expect(await readMarker()).toBe(markerBefore);
  });

  it('keeps the marker null on an empty first-login library', async () => {
    // GIVEN an empty server library:
    await bootSignedIn(harness);

    // WHEN the first sync runs:
    await harness.repo.requestSync();

    // THEN there is no max updatedAt to store — the next login
    // fetches full again (02 §Sync model).
    expect(await readMarker()).toBeNull();
  });
});

async function readMarker(): Promise<string | null> {
  const { openDatabase, requestAsPromise, transactionAsPromise } =
    await import('../storage/idb');
  const db = await openDatabase();
  const transaction = db.transaction(META_STORE, 'readonly');
  const value = await requestAsPromise(
    transaction.objectStore(META_STORE).get(LAST_SYNC_MARKER_KEY),
  );
  await transactionAsPromise(transaction);
  return typeof value === 'string' ? value : null;
}

// ---------------------------------------------------------------------
// Boot / session reconciliation
// ---------------------------------------------------------------------

describe('boot', () => {
  it('activates sync when the probe finds a live session (no shadow record)', async () => {
    // GIVEN no IDB session shadow but a live cookie:
    harness.probe.kind = 'authenticated';
    harness.probe.account = TEST_ACCOUNT;

    // WHEN the app boots:
    await harness.repo.boot();

    // THEN sync is active and writes queue:
    expect(harness.latestStatus().state).not.toBe('local');
    await harness.writeSong(UUID_A);
    expect(await harness.outboxCount()).toBe(1);
  });

  it('restores mirrored outbox entries before draining (SR-2)', async () => {
    // GIVEN a mirror record whose IDB entry was lost (eviction):
    harness.probe.kind = 'authenticated';
    harness.probe.account = TEST_ACCOUNT;
    const mirrorStorage = new FakeStorage();
    // Simulate the disaster: the entry is MISSING from IDB but
    // present in the mirror:
    mirrorStorage.setItem(
      'stringtab:outbox-mirror',
      JSON.stringify([
        {
          key: 4,
          songId: UUID_A,
          op: 'create',
          payload: { title: 'Song aaaa', document: DOC },
          createdAt: 1000,
        },
      ]),
    );
    const repo = createSyncingRepository({
      remote: harness.remote,
      cache: harness.cache,
      outbox: harness.outbox,
      mirror: createLocalOutboxMirror(mirrorStorage),
      sessionStore: createSessionStore(),
      writes: createSyncWrites(),
      probeSession: probeResult('authenticated', TEST_ACCOUNT),
      isOnline: () => true,
      publishStatus: () => undefined,
      now: () => 5000,
    });

    // WHEN the app boots:
    await repo.boot();
    await repo.requestSync();

    // THEN the mirrored entry was restored and pushed:
    expect(harness.remote.serverVersion(UUID_A)).toBe(1);
    expect((await harness.outbox.list()).length).toBe(0);
    repo.dispose();
  });

  it('flags session expiry when the shadow session probes 401 (SY-7)', async () => {
    // GIVEN a signed-in shadow record... (sign in first, then the
    // session dies server-side):
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 1);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.writeSong(UUID_A); // queued, undrained

    // GIVEN a fresh boot where the probe now answers 401:
    const repo2 = createSyncingRepository({
      remote: harness.remote,
      cache: harness.cache,
      outbox: harness.outbox,
      mirror: createLocalOutboxMirror(harness.mirror),
      sessionStore: createSessionStore(),
      writes: createSyncWrites(),
      probeSession: probeResult('anonymous'),
      isOnline: () => true,
      publishStatus: () => undefined,
      now: () => 6000,
    });

    // WHEN the app boots:
    await repo2.boot();

    // THEN the drain is paused in the error state and the outbox
    // survives untouched (SY-7):
    expect(await harness.outboxCount()).toBe(1);
    expect(
      harness.remote.calls.filter((c) => c.method === 'update'),
    ).toHaveLength(0);
    repo2.dispose();
  });

  it('keeps the cached session when the probe is unreachable (offline boot)', async () => {
    // GIVEN a signed-in shadow:
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 1);

    // WHEN a fresh boot cannot reach the server:
    const repo2 = createSyncingRepository({
      remote: harness.remote,
      cache: harness.cache,
      outbox: harness.outbox,
      mirror: createLocalOutboxMirror(harness.mirror),
      sessionStore: createSessionStore(),
      writes: createSyncWrites(),
      probeSession: probeResult('unreachable'),
      isOnline: () => false,
      publishStatus: () => undefined,
      now: () => 6000,
    });

    // WHEN the app boots:
    await repo2.boot();

    // THEN sync stays armed (offline posture — cached content
    // usable, 02 §PWA) and edits still queue:
    await repo2.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(130),
      updatedAt: 5000,
    });
    expect(await harness.outboxCount()).toBe(1);
    repo2.dispose();
  });

  it('arms the drain triggers on an unreachable-probe boot (e2e-caught regression)', async () => {
    // GIVEN a session shadow and a boot that cannot reach the server
    // (the offline-reload case): the triggers MUST still arm — the
    // reconnect's `online` event is what drains the outbox.
    await bootSignedIn(harness);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.seedCachedSong(UUID_A, 1);
    await harness.writeSong(UUID_A); // queued offline

    const network = new FakeTriggerTarget();
    const focus = new FakeTriggerTarget();
    const visibility = new FakeTriggerTarget();
    harness.online = false;
    const repo2 = createSyncingRepository({
      remote: harness.remote,
      cache: harness.cache,
      outbox: harness.outbox,
      mirror: createLocalOutboxMirror(harness.mirror),
      sessionStore: createSessionStore(),
      writes: createSyncWrites(),
      probeSession: probeResult('unreachable'),
      isOnline: () => harness.online,
      publishStatus: () => undefined,
      now: () => 6000,
      triggerTargets: {
        network,
        focus,
        visibility,
        isHidden: () => false,
      },
      triggerOptions: { tickMs: 0 }, // no tick noise in this test
    });

    // WHEN the app boots offline:
    await repo2.boot();

    // THEN the online listener is armed...
    expect(network.listenerCount('online')).toBe(1);

    // ...and the reconnect's online event drains the queued edit
    // (the trigger callback is fire-and-forget — poll for the drain):
    harness.online = true;
    network.dispatch('online');
    const deadline = Date.now() + 5000;
    while ((await harness.outboxCount()) > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(await harness.outboxCount()).toBe(0);
    expect(harness.remote.serverVersion(UUID_A)).toBe(2);
    repo2.dispose();
  });

  it('stays local-only when there is no shadow and the probe 401s', async () => {
    // GIVEN a fresh device (no shadow) and no live session:
    harness.probe.kind = 'anonymous';

    // WHEN the app boots:
    await harness.repo.boot();

    // THEN P1 local-only mode is preserved:
    expect(harness.latestStatus().state).toBe('local');
    await harness.writeSong(UUID_A);
    expect(await harness.outboxCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------
// signOut (SR-5)
// ---------------------------------------------------------------------

describe('signOut', () => {
  it('blocks while the outbox is not empty, naming the pending count', async () => {
    await bootSignedIn(harness);
    await harness.writeSong(UUID_A);
    await harness.writeSong(UUID_B);

    // WHEN logout is attempted without the discard confirmation:
    const result = await harness.repo.signOut({});

    // THEN it is blocked with the count for the confirmation copy:
    expect(result.blocked).toBe(true);
    expect(result.pendingCount).toBe(2);
  });

  it('purges cache + marker + mirror + session when discarding is confirmed', async () => {
    await bootSignedIn(harness);
    harness.remote.seed(
      songFixture(UUID_A, { updatedAt: '2026-01-02T00:00:00.000Z' }),
    );
    await harness.repo.requestSync(); // pull applies the song + marker
    await harness.writeSong(UUID_B); // pending entry

    // WHEN logout proceeds with explicit discard:
    const result = await harness.repo.signOut({ discardUnsynced: true });

    // THEN everything account-scoped is gone (SR-5):
    expect(result.blocked).toBe(false);
    expect(await harness.outboxCount()).toBe(0);
    expect(await harness.cache.loadSong(UUID_A)).toBeNull();
    expect(await readMarker()).toBeNull();
    expect(harness.mirror.raw('stringtab:outbox-mirror')).toBeNull();
    expect(harness.latestStatus().state).toBe('local');
  });

  it('purges by default once the outbox drained on its own', async () => {
    await bootSignedIn(harness);

    // WHEN the outbox is empty, logout needs no confirmation:
    const result = await harness.repo.signOut({});

    expect(result.blocked).toBe(false);
    expect(result.pendingCount).toBe(0);
  });
});

// ---------------------------------------------------------------------
// loadWorkingSong + requestSongDelete + single-flight
// ---------------------------------------------------------------------

describe('loadWorkingSong', () => {
  it('reads cache-first without touching the network', async () => {
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 2);

    const record = await harness.repo.loadWorkingSong(UUID_A);

    expect(record?.version).toBe(2);
    expect(harness.remote.calls.some((c) => c.method === 'get')).toBe(false);
  });

  it('fills the gap from the server when online and cached-miss', async () => {
    await bootSignedIn(harness);
    harness.remote.seed(songFixture(UUID_A, { version: 3 }));

    const record = await harness.repo.loadWorkingSong(UUID_A);

    expect(record?.version).toBe(3);
    // ...and the fetch repopulated the cache:
    expect(await harness.cache.loadSong(UUID_A)).not.toBeNull();
  });

  it('returns null offline on a cache miss (no silent hangs)', async () => {
    await bootSignedIn(harness);
    harness.online = false;

    expect(await harness.repo.loadWorkingSong(UUID_A)).toBeNull();
  });
});

describe('requestSongDelete', () => {
  it('enqueues a payload-free delete and tombstones on drain (SY-1/SY-4)', async () => {
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 1);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));

    await harness.repo.requestSongDelete(UUID_A);

    const entries = await harness.outbox.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      songId: UUID_A,
      op: 'delete',
      payload: null,
    });
    // The local record is already gone (commitLocalDelete).
    expect(await harness.cache.loadSong(UUID_A)).toBeNull();

    await harness.repo.requestSync();
    expect(harness.remote.serverSong(UUID_A)).toBeNull(); // tombstoned
    expect(await harness.outboxCount()).toBe(0);
  });
});

describe('create-recovery (the unrealistic 409, SY-1)', () => {
  it('treats song_exists on a create as "already there": stamps and drops', async () => {
    // GIVEN a crashed re-drain: the POST landed earlier, the entry
    // removal did not — the id exists server-side, and the queue
    // carries a create entry (cache record at version 0):
    await bootSignedIn(harness);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(130),
      updatedAt: 5000,
    }); // no cache record yet → create entry
    // The server says the id exists (the collision the spec calls
    // unrealistic — reached only by a crashed re-drain):
    harness.remote.failNext('create', apiError(409, 'song_exists'));

    // WHEN the drain hits it:
    await harness.repo.requestSync();

    // THEN the recovery stamped the cache with the server's version
    // and dropped the entry — no conflict UX for creates (SY-1):
    expect(await harness.outboxCount()).toBe(0);
    expect((await harness.cache.loadSong(UUID_A))?.version).toBe(1);
    expect(harness.latestStatus().state).not.toBe('conflict');
  });

  it('maps a 401 during create recovery to the pause + prompt (SY-7 loop consistency)', async () => {
    // GIVEN a create entry whose song_exists recovery GET hits a
    // dead session:
    await bootSignedIn(harness);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.repo.writeSong({
      id: UUID_A,
      title: 'Song aaaa',
      document: testDocument(130),
      updatedAt: 5000,
    }); // create entry (cache record at version 0)
    harness.remote.failNext('create', apiError(409, 'song_exists'));
    harness.remote.failNext('get', apiError(401, 'unauthenticated'));

    // WHEN the drain hits it:
    await harness.repo.requestSync();

    // THEN the 401 pauses + prompts like EVERY other path (the old
    // bare 'retry' re-hit the 401 on every trigger — never pausing,
    // never prompting) and the entry stays queued:
    expect(harness.latestStatus().state).toBe('error');
    expect(harness.sessionExpiredPrompts.count).toBe(1);
    expect(await harness.outboxCount()).toBe(1);

    // AND the loop stays paused — no retry storm against the 401:
    const callsBefore = harness.remote.calls.length;
    await harness.repo.requestSync();
    expect(harness.remote.calls.length).toBe(callsBefore);
  });
});

// ---------------------------------------------------------------------
// Mirror degradation (SR-2: the quota path — IDB write proceeds, the
// edit survives, ONE warning; onMirrorDegraded + status flag)
// ---------------------------------------------------------------------

describe('mirror degradation (SR-2 quota path)', () => {
  it('degrades to IDB-only durability on quota, edit survives, warning fires once', async () => {
    await bootSignedIn(harness);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.seedCachedSong(UUID_A, 1);

    // GIVEN the mirror storage hits quota on the next write:
    harness.mirror.failNextSetWithQuota = true;

    // WHEN the edit commits:
    await harness.writeSong(UUID_A, { bpm: 130 });

    // THEN the IDB write proceeded (the mirror never blocks an
    // edit — SR-2) and the edit is queued:
    expect(await harness.outboxCount()).toBe(1);
    expect((await harness.cache.loadSong(UUID_A))?.document.tempo[0].bpm).toBe(
      130,
    );
    // AND the ONE-TIME degradation warning fired + the status
    // carries the flag (the SyncIndicator panel renders it):
    expect(harness.mirrorDegradedPrompts.count).toBe(1);
    expect(harness.latestStatus().mirrorDegraded).toBe(true);

    // WHEN the queue drains anyway (IDB is authoritative):
    await harness.repo.requestSync();
    expect(harness.remote.serverVersion(UUID_A)).toBe(2);
    expect(await harness.outboxCount()).toBe(0);

    // WHEN ANOTHER quota hit lands while already degraded:
    harness.mirror.failNextSetWithQuota = true;
    await harness.writeSong(UUID_A, { bpm: 140 });

    // THEN no second warning (one-time — no per-edit spam) and the
    // edit STILL commits (IDB-first durability):
    expect(harness.mirrorDegradedPrompts.count).toBe(1);
    expect(await harness.outboxCount()).toBe(1);
  });
});

// ---------------------------------------------------------------------
// Session expiry recovery (SY-7 re-login: the 401 PAUSE is tested in
// the SY-7 matrix — this is the RECOVERY arm. signIn/signOut have no
// app callers yet (P2.5 account UI) — the repository API path is the
// contract under test.)
// ---------------------------------------------------------------------

describe('session expiry recovery (SY-7 re-login)', () => {
  it('signIn clears the expired state — the drain resumes and edits made while expired still drain', async () => {
    // GIVEN a queued update that hits a dead session mid-drain:
    await bootSignedIn(harness);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.seedCachedSong(UUID_A, 1);
    await harness.writeSong(UUID_A, { bpm: 130 });
    harness.remote.failNext('update', apiError(401, 'unauthenticated'));
    await harness.repo.requestSync();
    expect(harness.latestStatus().state).toBe('error');
    expect(await harness.outboxCount()).toBe(1);

    // GIVEN edits made WHILE the session is expired (sessionActive
    // stays true — only the DRAIN is paused, so they queue):
    await harness.writeSong(UUID_A, { bpm: 140 });
    expect(await harness.outboxCount()).toBe(2);
    const callsWhileExpired = harness.remote.calls.length;
    await harness.repo.requestSync();
    expect(harness.remote.calls.length).toBe(callsWhileExpired); // still paused

    // WHEN the user signs in again (repository API path):
    await harness.repo.signIn(TEST_ACCOUNT);

    // THEN the drain resumed: BOTH queued edits reached the server,
    // the outbox is empty, and the status is synced again:
    expect(await harness.outboxCount()).toBe(0);
    expect(harness.remote.serverVersion(UUID_A)).toBe(3);
    expect(harness.remote.serverSong(UUID_A)?.document.tempo[0].bpm).toBe(140);
    expect(harness.latestStatus().state).toBe('synced');
    // AND the expired prompt did not fire again:
    expect(harness.sessionExpiredPrompts.count).toBe(1);
  });
});

// ---------------------------------------------------------------------
// 429 Retry-After suppression (02 error contract: honor the server's
// window instead of re-PUTing into it every tick)
// ---------------------------------------------------------------------

describe('429 Retry-After suppression', () => {
  it('skips the drain until the server window elapses, then drains', async () => {
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 1);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.writeSong(UUID_A);

    // GIVEN a 429 carrying Retry-After: 30s:
    harness.remote.failNext('update', apiError(429, 'rate_limited', 30_000));
    await harness.repo.requestSync();
    expect(await harness.outboxCount()).toBe(1); // queued, pending

    // WHEN the drain re-triggers INSIDE the window (the 30 s tick):
    harness.clock.value += 29_000;
    await harness.repo.requestSync();
    // THEN no re-PUT lands in the same window:
    expect(
      harness.remote.calls.filter((c) => c.method === 'update'),
    ).toHaveLength(1);

    // WHEN the window elapses:
    harness.clock.value += 2_000;
    await harness.repo.requestSync();
    // THEN the drain runs and the entry pushes:
    expect(
      harness.remote.calls.filter((c) => c.method === 'update'),
    ).toHaveLength(2);
    expect(await harness.outboxCount()).toBe(0);
    expect(harness.remote.serverVersion(UUID_A)).toBe(2);
  });

  it('retries immediately when the 429 carries no Retry-After', async () => {
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 1);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.writeSong(UUID_A);

    harness.remote.failNext('update', apiError(429, 'rate_limited'));
    await harness.repo.requestSync();
    expect(await harness.outboxCount()).toBe(1);

    // No suppression window → the very next trigger retries (and
    // the second attempt succeeds — no failNext queued):
    await harness.repo.requestSync();
    expect(
      harness.remote.calls.filter((c) => c.method === 'update'),
    ).toHaveLength(2);
    expect(await harness.outboxCount()).toBe(0);
  });
});

describe('quarantine action edge paths', () => {
  it('reports not-found when discarding an already-gone op', async () => {
    await bootSignedIn(harness);

    const result = await harness.repo.discardQuarantinedOp(999);

    expect(result.ok).toBe(false);
  });

  it('reports false when re-queuing an already-gone op', async () => {
    await bootSignedIn(harness);

    expect(await harness.repo.requeueQuarantinedOp(999)).toBe(false);
  });
});

describe('resolveConflict guards', () => {
  it('refuses to resolve a song that is not conflicted', async () => {
    await bootSignedIn(harness);

    const result = await harness.repo.resolveConflict(UUID_A, 'keep-server');

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('not-conflicted');
  });
});

describe('app singleton', () => {
  it('set/get round-trips the repository instance (UI wiring)', () => {
    // The status-panel UI reads the repository through the singleton
    // (main.tsx sets it at boot).
    setSyncingRepository(harness.repo);
    expect(getSyncingRepository()).toBe(harness.repo);
    setSyncingRepository(null);
    expect(getSyncingRepository()).toBeNull();
  });
});

describe('requestSync single-flight', () => {
  it('coalesces a mid-drain trigger WITHOUT losing the mid-window edit', async () => {
    await bootSignedIn(harness);
    await harness.seedCachedSong(UUID_A, 1);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.writeSong(UUID_A, { bpm: 130 });

    // GIVEN a drain that stalls inside the first update call:
    const gate = gateFirstCall(harness, 'update');

    // WHEN a second trigger lands while the first drain is stuck,
    // WITH a new edit committing mid-window (draining is set
    // synchronously, so the second call coalesces regardless of how
    // far the first drain got):
    const first = harness.repo.requestSync();
    await gate.reached; // the stall is engaged — the pushed state is pinned
    await harness.writeSong(UUID_A, { bpm: 140 }); // new entry mid-drain
    const second = harness.repo.requestSync(); // coalesced

    // AND the gate opens:
    gate.release();
    await Promise.all([first, second]);

    // THEN nothing was lost: BOTH entries drained and the mid-window
    // edit (bpm 140) reached the server. (The old assertion —
    // outbox empty + serverVersion >= 2 — was vacuous: the FIRST
    // pass alone already reached version 2+ while silently clobbering
    // the mid-window edit with the stale pre-PUT stamp. The exact
    // version count (4 = three re-stamped PUTs) + the surviving bpm
    // pin the no-loss property.)
    expect(await harness.outboxCount()).toBe(0);
    expect(harness.remote.serverVersion(UUID_A)).toBe(4);
    expect(harness.remote.serverSong(UUID_A)?.document.tempo[0].bpm).toBe(140);
    expect((await harness.cache.loadSong(UUID_A))?.document.tempo[0].bpm).toBe(
      140,
    );
    harness.remote.callHook = null;
  });
});

// ---------------------------------------------------------------------
// Drain-stamp race (P2.4 review must-fix: a commit landing INSIDE the
// PUT window must survive — the stamp re-loads the record and holds
// the entry instead of clobbering with the stale pre-PUT snapshot)
// ---------------------------------------------------------------------

describe('drain-stamp race (mid-window commits survive)', () => {
  it('keeps a mid-window UPDATE edit when the drain stamp lands (update-clobber variant)', async () => {
    // GIVEN a queued update on a server-known song:
    await bootSignedIn(harness);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.seedCachedSong(UUID_A, 1);
    await harness.writeSong(UUID_A, { bpm: 130 });

    // GIVEN a drain that stalls inside the PUT:
    const gate = gateFirstCall(harness, 'update');
    const sync = harness.repo.requestSync();

    // WHEN another edit commits INSIDE the PUT window (the entry
    // queues and the cache record takes the fresh document):
    await gate.reached; // the stall is engaged — the pushed state is pinned
    await harness.writeSong(UUID_A, { bpm: 140 });
    gate.release();
    await sync;

    // THEN the mid-window edit SURVIVED — it reached the server via
    // the next drain pass (the held entry re-PUT the fresh doc at
    // the server's version), NOT clobbered by the stale stamp:
    expect(harness.remote.serverSong(UUID_A)?.document.tempo[0].bpm).toBe(140);
    expect((await harness.cache.loadSong(UUID_A))?.document.tempo[0].bpm).toBe(
      140,
    );
    expect(await harness.outboxCount()).toBe(0);
    harness.remote.callHook = null;
  });

  it('keeps a mid-window CREATE edit when the drain stamp lands (create-clobber variant)', async () => {
    // GIVEN a brand-new song (no cache record yet → the edit queues
    // a create; later commits RIDE it — whole-document snapshots,
    // 03 Q6 — so a mid-window edit has NO entry of its own):
    await bootSignedIn(harness);
    await harness.writeSong(UUID_A, { bpm: 130 });

    // GIVEN a drain that stalls inside the POST:
    const gate = gateFirstCall(harness, 'create');
    const sync = harness.repo.requestSync();

    // WHEN another edit commits INSIDE the POST window — the worse
    // variant: a stale stamp + entry removal would lose the edit
    // OUTRIGHT (present in NO entry and NO record):
    await gate.reached; // the stall is engaged — the pushed state is pinned
    await harness.writeSong(UUID_A, { bpm: 140 });
    gate.release();
    await sync;

    // THEN the mid-window edit SURVIVED — the held create entry
    // re-processed as an update at the server's version (the song
    // exists by then), so the edit reached the server on the next
    // drain pass:
    expect(harness.remote.serverSong(UUID_A)?.document.tempo[0].bpm).toBe(140);
    expect(harness.remote.serverVersion(UUID_A)).toBe(2);
    expect((await harness.cache.loadSong(UUID_A))?.document.tempo[0].bpm).toBe(
      140,
    );
    expect(await harness.outboxCount()).toBe(0);
    harness.remote.callHook = null;
  });

  it('holds the entry for the next pass when the re-PUT also fails (stays queued, never silently dropped)', async () => {
    // The "stays queued" arm of the no-loss property: the mid-window
    // commit is held, and the held entry's re-PUT ALSO fails
    // transiently — both entries must remain queued (mirror + IDB)
    // for the next trigger, with the fresh document intact.
    await bootSignedIn(harness);
    harness.remote.seed(songFixture(UUID_A, { version: 1 }));
    await harness.seedCachedSong(UUID_A, 1);
    await harness.writeSong(UUID_A, { bpm: 130 });

    const gate = gateFirstCall(harness, 'update', {
      callNumber: 2,
      error: networkError(),
    });
    const sync = harness.repo.requestSync();
    await gate.reached; // the stall is engaged — the pushed state is pinned
    await harness.writeSong(UUID_A, { bpm: 140 }); // mid-window commit
    gate.release();
    await sync;

    // THEN both entries are STILL queued (the hold + the transient
    // failure of the held entry's re-PUT — nothing silently dropped)
    // and the cache kept the fresh document (the stamp did not
    // clobber it):
    expect(await harness.outboxCount()).toBe(2);
    expect((await harness.cache.loadSong(UUID_A))?.document.tempo[0].bpm).toBe(
      140,
    );

    // WHEN the network recovers and the next trigger drains:
    await harness.repo.requestSync();
    expect(await harness.outboxCount()).toBe(0);
    expect(harness.remote.serverSong(UUID_A)?.document.tempo[0].bpm).toBe(140);
    harness.remote.callHook = null;
  });
});
