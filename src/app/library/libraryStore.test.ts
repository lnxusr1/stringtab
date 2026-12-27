/**
 * Library store orchestration tests (P2.9; FR-1.2.x).
 *
 * The harness mirrors syncingRepository.test.ts: the REAL IDB-backed
 * cache over fakeIndexedDb, the FakeRemoteRepository for the export's
 * API side, and recording fakes for the sync repository / editor /
 * navigator / file writer (the store's dependency surface).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createLibraryStore,
  describeLandedRestoreWork,
  type LibraryStore,
} from './libraryStore';
import { BACKUP_VERSION } from './backup';
import { createIndexedDbSongCache, type SongCache } from '../storage/songCache';
import { installFakeIndexedDb } from '../storage/fakeIndexedDb';
import {
  FakeRemoteRepository,
  apiError,
  networkError,
  testDocument,
  UUID_A,
  UUID_B,
  UUID_C,
} from '../sync/fakes';
import { SEED_SONG_ID } from '../state/seedEditorSong';
import { NEW_SONG_TITLE } from '../state/newSong';
import type {
  ConflictedSongView,
  QuarantinedOpView,
  SyncingRepository,
} from '../sync/syncingRepository';
import type { PublicAccount } from '../storage/authApi';
import type { BackupFileWriter } from './backupFile';
import type { SongNavigator } from './workingSong';
import type { TabDocument } from '../../core/model/types';

const ACCOUNT: PublicAccount = {
  id: 'acct-test',
  username: 'lib-tester',
  email: 'lib-tester@example.com',
  emailVerifiedAt: '2026-01-01T00:00:00.000Z',
  displayName: 'Lib Tester',
  createdAt: '2026-01-01T00:00:00.000Z',
  settings: { allowTefDownload: true, theme: 'dark' },
};

/** Recording fake of the sync repository's surface the store uses.
 *  The fail* collections inject per-op failures (the restore-honesty
 *  pins — "inject a failing repo"): a title in failWriteTitles makes
 *  that song's writeSong throw; an id in failDeleteIds makes that
 *  song's requestSongDelete throw. The OTHER ops still land (the
 *  batch-continues posture is what's under test). */
class FakeSyncRepository implements SyncingRepository {
  readonly writes: {
    readonly id: string;
    readonly title: string;
    readonly document: TabDocument;
    readonly artist?: string | null;
    readonly album?: string | null;
    readonly tags?: readonly string[];
    readonly slug?: string;
    /** Comments/copyright lane: the record's header text (the fake
     *  mirrors the real write feed — the fields ride the commit). */
    readonly comments?: string | null;
    readonly copyright?: string | null;
  }[] = [];
  readonly deletes: string[] = [];
  quarantinedOps: QuarantinedOpView[] = [];
  readonly failWriteTitles = new Set<string>();
  readonly failDeleteIds = new Set<string>();

  constructor(private readonly cache: SongCache) {}

  async writeSong(record: {
    id: string;
    title: string;
    document: TabDocument;
    artist?: string | null;
    album?: string | null;
    tags?: readonly string[];
    slug?: string;
    comments?: string | null;
    copyright?: string | null;
    updatedAt: number;
  }): Promise<void> {
    if (this.failWriteTitles.has(record.title)) {
      throw new Error(`outbox rejected "${record.title}"`);
    }
    this.writes.push(record);
    // Mirrors the real commitLocalEdit: the record lands in cache
    // (so the store's reload sees it) — the outbox side is the sync
    // layer's concern, tested there.
    await this.cache.saveSong({
      id: record.id,
      title: record.title,
      document: record.document,
      updatedAt: record.updatedAt,
      artist: record.artist,
      album: record.album,
      comments: record.comments,
      copyright: record.copyright,
      tags: record.tags,
      slug: record.slug,
      version: 0,
    });
  }

  async requestSongDelete(songId: string): Promise<void> {
    if (this.failDeleteIds.has(songId)) {
      throw new Error(`outbox rejected delete of ${songId}`);
    }
    this.deletes.push(songId);
    await this.cache.deleteSong(songId);
  }

  async loadWorkingSong(songId: string) {
    return this.cache.loadSong(songId);
  }

  async getQuarantinedOps(): Promise<QuarantinedOpView[]> {
    return this.quarantinedOps;
  }

  // --- unused surface (no-op stubs) ---
  async boot(): Promise<void> {}
  async signIn(): Promise<void> {}
  async signOut(): Promise<{ blocked: boolean; pendingCount: number }> {
    return { blocked: false, pendingCount: 0 };
  }
  readonly syncRequests: number[] = [];
  async requestSync(): Promise<void> {
    this.syncRequests.push(Date.now());
  }
  async resolveConflict(): Promise<never> {
    throw new Error('not used');
  }
  async getConflictedSongs(): Promise<ConflictedSongView[]> {
    return [];
  }
  async getPendingChangeCount(): Promise<number> {
    return 0;
  }
  async discardQuarantinedOp(): Promise<never> {
    throw new Error('not used');
  }
  async requeueQuarantinedOp(): Promise<boolean> {
    return false;
  }
  async getHeldOpCountForSong(): Promise<number> {
    return 0;
  }
  dispose(): void {}
}

interface FakeEditor {
  songId: string;
  songTitle: string;
  readonly hydrated: { id: string; title: string }[];
  readonly renamed: string[];
  /** Library-tags lane: every setSongTags dispatch (the ONE store
   *  action the working-song route lands on). */
  readonly tagsSets: (readonly string[])[];
  /** Artist lane: every setSongArtist dispatch (the ONE store action
   *  the working-song route lands on). */
  readonly artistSets: (string | null)[];
  /** Comments/copyright lane: every setSongComments/setSongCopyright
   *  dispatch (the ONE store actions the working-song route lands
   *  on). */
  readonly commentsSets: (string | null)[];
  readonly copyrightSets: (string | null)[];
  /** Injected throw for the hydrate step (the mid-loop-throw pin —
   *  the swap runs AFTER the imports landed). */
  throwOnHydrate: boolean;
  getState(): { songId: string };
  hydrateSong(song: {
    id: string;
    title: string;
    document: TabDocument;
    tags?: readonly string[];
  }): void;
  renameCurrentSong(title: string): void;
  setSongTags(tags: readonly string[]): void;
  setSongArtist(artist: string | null): void;
  setSongComments(comments: string | null): void;
  setSongCopyright(copyright: string | null): void;
}

function fakeEditor(): FakeEditor {
  const editor: FakeEditor = {
    songId: UUID_A,
    songTitle: 'Working',
    hydrated: [],
    renamed: [],
    tagsSets: [],
    artistSets: [],
    commentsSets: [],
    copyrightSets: [],
    throwOnHydrate: false,
    getState() {
      return { songId: editor.songId };
    },
    hydrateSong(song) {
      if (editor.throwOnHydrate) {
        throw new Error('hydrate exploded mid-swap');
      }
      editor.hydrated.push({ id: song.id, title: song.title });
      editor.songId = song.id;
      editor.songTitle = song.title;
    },
    renameCurrentSong(title) {
      editor.renamed.push(title);
      editor.songTitle = title;
    },
    setSongTags(tags) {
      editor.tagsSets.push(tags);
    },
    setSongArtist(artist) {
      editor.artistSets.push(artist);
    },
    setSongComments(comments) {
      editor.commentsSets.push(comments);
    },
    setSongCopyright(copyright) {
      editor.copyrightSets.push(copyright);
    },
  };
  return editor;
}

interface Harness {
  store: LibraryStore;
  cache: SongCache;
  remote: FakeRemoteRepository;
  sync: FakeSyncRepository;
  editor: FakeEditor;
  navigator: SongNavigator;
  readonly navigatorEvents: string[];
  readonly writtenFiles: { filename: string; text: string }[];
  online: boolean;
  state(): ReturnType<LibraryStore['getState']>;
  seedSong(
    id: string,
    overrides?: Partial<{
      title: string;
      artist: string | null;
      slug: string;
      version: number;
      bpm: number;
      serverUpdatedAt: string;
      tags: readonly string[];
      comments: string | null;
      copyright: string | null;
    }>,
  ): Promise<void>;
}

let restoreIdb: () => void;
let harness: Harness;

function buildHarness(): Harness {
  const cache = createIndexedDbSongCache();
  const remote = new FakeRemoteRepository();
  const sync = new FakeSyncRepository(cache);
  const editor = fakeEditor();
  const navigatorEvents: string[] = [];
  const writtenFiles: { filename: string; text: string }[] = [];
  const online = { value: true };

  const navigator: SongNavigator = {
    flushPendingEdits: async () => {
      navigatorEvents.push('flush');
    },
    openSongById: async (songId) => {
      navigatorEvents.push(`open:${songId}`);
      const record = await cache.loadSong(songId);
      if (record === null) {
        return false;
      }
      editor.hydrateSong(record);
      return true;
    },
    createAndOpenSong: async () => {
      navigatorEvents.push('create');
      const id = `new-song-${navigatorEvents.length}`;
      editor.hydrateSong({
        id,
        title: NEW_SONG_TITLE,
        document: testDocument(),
      });
      return id;
    },
  };

  const fileWriter: BackupFileWriter = {
    async write(filename, text) {
      writtenFiles.push({ filename, text });
    },
  };

  const store = createLibraryStore({
    cache,
    remote,
    getRepository: () => sync,
    getAccount: () => ACCOUNT,
    fileWriter,
    editor,
    navigator,
    isOnline: () => online.value,
    now: () => Date.parse('2026-01-15T12:00:00.000Z'),
  });

  return {
    store,
    cache,
    remote,
    sync,
    editor,
    navigator,
    navigatorEvents,
    writtenFiles,
    get online() {
      return online.value;
    },
    set online(value: boolean) {
      online.value = value;
    },
    state: () => store.getState(),
    async seedSong(id, overrides = {}) {
      await cache.saveSong({
        id,
        title: overrides.title ?? `Song ${id.slice(0, 4)}`,
        document: testDocument(overrides.bpm ?? 120),
        updatedAt: Date.parse('2026-01-10T00:00:00.000Z'),
        version: overrides.version ?? 1,
        artist: overrides.artist ?? null,
        // Comments/copyright lane: the seed carries the fields only
        // when the override asks (absent = the legacy record shape —
        // the sidecar fallback's home, 04 precedence ruling).
        ...(overrides.comments !== undefined
          ? { comments: overrides.comments }
          : {}),
        ...(overrides.copyright !== undefined
          ? { copyright: overrides.copyright }
          : {}),
        tags: overrides.tags,
        slug: overrides.slug ?? `slug-${id.slice(0, 4)}`,
        serverUpdatedAt:
          overrides.serverUpdatedAt ?? '2026-01-10T00:00:00.000Z',
      });
    },
  };
}

beforeEach(() => {
  ({ restore: restoreIdb } = installFakeIndexedDb());
  harness = buildHarness();
});

afterEach(() => {
  restoreIdb();
});

describe('load (FR-1.2.1 cache-first list)', () => {
  it('lists the cached library EXCLUDING the P1 seed record', async () => {
    // GIVEN cached songs plus the seed demo record:
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.seedSong(UUID_B, { title: 'Beta' });
    await harness.cache.saveSong({
      id: SEED_SONG_ID,
      title: 'Seed song',
      document: testDocument(),
      updatedAt: 1000,
    });

    // WHEN the store loads:
    await harness.store.getState().load();

    // THEN the seed is excluded (demo content, not a user song —
    // judgment call, reported):
    const items = harness.state().items;
    expect(items.map((i) => i.id)).toContain(UUID_A);
    expect(items.map((i) => i.id)).toContain(UUID_B);
    expect(items.map((i) => i.id)).not.toContain(SEED_SONG_ID);
  });

  it('projects list fields (title, artist, updated, slug, localOnly)', async () => {
    // GIVEN a server-known song and a local-only song:
    await harness.seedSong(UUID_A, { title: 'Alpha', artist: 'The Artist' });
    await harness.cache.saveSong({
      id: UUID_C,
      title: 'Local only',
      document: testDocument(),
      updatedAt: 2000,
    });

    // WHEN the store loads:
    await harness.store.getState().load();

    // THEN the row fields follow FR-1.2.1 (title, artist, updated):
    const alpha = harness.state().items.find((i) => i.id === UUID_A);
    const local = harness.state().items.find((i) => i.id === UUID_C);
    expect(alpha).toMatchObject({
      title: 'Alpha',
      artist: 'The Artist',
      slug: 'slug-aaaa',
      localOnly: false,
    });
    expect(alpha?.serverUpdatedAt).toBe('2026-01-10T00:00:00.000Z');
    expect(local?.localOnly).toBe(true); // version 0 — never pushed
  });

  it('resolves recents and drops ids whose record is gone', async () => {
    // GIVEN recents naming a live song and a vanished one:
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.cache.saveRecentSongIds([UUID_A, UUID_B]);

    // WHEN the store loads:
    await harness.store.getState().load();

    // THEN only the resolvable recent survives:
    expect(harness.state().recents).toEqual([{ id: UUID_A, title: 'Alpha' }]);
  });

  it('projects the tag list onto the row (library-tags lane)', async () => {
    // GIVEN a cached song carrying tags (and a legacy record without
    // the field):
    await harness.seedSong(UUID_A, { title: 'Alpha', tags: ['rock'] });
    await harness.cache.saveSong({
      id: UUID_B,
      title: 'Legacy',
      document: testDocument(),
      updatedAt: 2000,
      version: 1,
    });

    // WHEN the store loads:
    await harness.store.getState().load();

    // THEN the row wears the normalized list and the legacy record
    // degrades to untagged (the SR-4 posture):
    const alpha = harness.state().items.find((i) => i.id === UUID_A);
    const legacy = harness.state().items.find((i) => i.id === UUID_B);
    expect(alpha?.tags).toEqual(['rock']);
    expect(legacy?.tags).toEqual([]);
  });

  it('the tag filter state rides the store (dropdown + badges write it)', () => {
    // GIVEN the default state (null = All):
    expect(harness.state().tagFilter).toBeNull();

    // WHEN the dropdown lands a tag (or a badge click does):
    harness.store.getState().setTagFilter('rock');
    expect(harness.state().tagFilter).toBe('rock');

    // WHEN "All" clears it:
    harness.store.getState().setTagFilter(null);
    expect(harness.state().tagFilter).toBeNull();
  });
});

describe('createSong / openSong', () => {
  it('createSong delegates to the navigator (flush-first) and returns the id', async () => {
    // WHEN the library creates a song:
    const songId = await harness.store.getState().createSong();

    // THEN the navigator ran (it owns the flush-first discipline —
    // workingSong.test.ts) and the store reloaded:
    expect(songId).toBe('new-song-1');
    expect(harness.navigatorEvents).toContain('create');
  });

  it('openSong surfaces the gone-record error and reloads', async () => {
    // GIVEN the working song points at a record that no longer exists:
    harness.editor.songId = UUID_C;

    // WHEN it is opened:
    const opened = await harness.store.getState().openSong(UUID_C);

    // THEN the failure is honest (no silent hydrate):
    expect(opened).toBe(false);
    expect(harness.state().error).toBe('That song is no longer available.');
  });
});

describe('renameSong (FR-1.2.2)', () => {
  it('routes the WORKING song through the editor store + flush', async () => {
    // GIVEN the working song is UUID_A:
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.store.getState().load();

    // WHEN it is renamed:
    const ok = await harness.store.getState().renameSong(UUID_A, 'Renamed');

    // THEN the editor store carried the title (single source of
    // truth — the autosave commit takes it from there) and the
    // pending commit flushed immediately:
    expect(ok).toBe(true);
    expect(harness.editor.renamed).toEqual(['Renamed']);
    expect(harness.navigatorEvents).toContain('flush');
  });

  it('routes a NON-working song through the cache write feed', async () => {
    // GIVEN UUID_B is not the working song:
    await harness.seedSong(UUID_B, { title: 'Beta' });
    await harness.store.getState().load();

    // WHEN it is renamed:
    const ok = await harness.store
      .getState()
      .renameSong(UUID_B, 'Renamed Beta');

    // THEN the write feed got the record with the new title:
    expect(ok).toBe(true);
    expect(harness.sync.writes.at(-1)?.title).toBe('Renamed Beta');
    const cached = await harness.cache.loadSong(UUID_B);
    expect(cached?.title).toBe('Renamed Beta');
  });

  it('refuses an invalid title with the mirror error (no write)', async () => {
    // GIVEN a non-working song:
    await harness.seedSong(UUID_B, { title: 'Beta' });

    // WHEN the rename target is empty:
    const ok = await harness.store.getState().renameSong(UUID_B, '   ');

    // THEN the mirror rejects it before any write:
    expect(ok).toBe(false);
    expect(harness.state().error).toBe('Title cannot be empty.');
    expect(harness.sync.writes).toHaveLength(0);
  });
});

describe('setSongTags (library-tags lane — the ONE store action routing)', () => {
  it('routes the WORKING song through the editor store action + flush', async () => {
    // GIVEN the working song is UUID_A:
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.store.getState().load();

    // WHEN the settings dialog dispatches a (messy) tag list:
    const ok = await harness.store
      .getState()
      .setSongTags(UUID_A, ['  rock  ', 'rock', 'jazz']);

    // THEN the editor store's ONE action carried the NORMALIZED list
    // (the sidebar dispatches the same action — one action, two
    // surfaces) and the pending commit flushed immediately (the
    // renameSong discipline):
    expect(ok).toBe(true);
    expect(harness.editor.tagsSets).toEqual([['rock', 'jazz']]);
    expect(harness.navigatorEvents).toContain('flush');
    // The non-working route was NOT taken (no cache write):
    expect(harness.sync.writes).toHaveLength(0);
  });

  it('routes a NON-working song through the cache write feed', async () => {
    // GIVEN UUID_B is not the working song:
    await harness.seedSong(UUID_B, { title: 'Beta' });
    await harness.store.getState().load();

    // WHEN it is tagged:
    const ok = await harness.store
      .getState()
      .setSongTags(UUID_B, ['western', ' western ']);

    // THEN the write feed got the record with the normalized tags
    // (and the cache reflects them on the reload):
    expect(ok).toBe(true);
    expect(harness.sync.writes.at(-1)?.tags).toEqual(['western']);
    const cached = await harness.cache.loadSong(UUID_B);
    expect(cached?.tags).toEqual(['western']);
    // The editor action was NOT touched (no editor state exists for
    // a non-working song):
    expect(harness.editor.tagsSets).toHaveLength(0);
  });

  it('an identical tag list is a no-op (nothing queued)', async () => {
    // GIVEN a non-working song already carrying 'rock':
    await harness.seedSong(UUID_B, { title: 'Beta', tags: ['rock'] });

    // WHEN the same list (differently padded) is saved:
    const ok = await harness.store.getState().setSongTags(UUID_B, [' rock ']);

    // THEN nothing was queued:
    expect(ok).toBe(true);
    expect(harness.sync.writes).toHaveLength(0);
  });

  it('removing a tag never removes the song (semantics pin)', async () => {
    // GIVEN a tagged song:
    await harness.seedSong(UUID_B, { title: 'Beta', tags: ['rock'] });
    await harness.store.getState().load();

    // WHEN its only tag is removed (empty list):
    const ok = await harness.store.getState().setSongTags(UUID_B, []);

    // THEN the song SURVIVES, untagged — removing a tag never deletes
    // the song (owner semantics):
    expect(ok).toBe(true);
    expect(harness.state().items.some((item) => item.id === UUID_B)).toBe(true);
    const cached = await harness.cache.loadSong(UUID_B);
    expect(cached?.tags).toEqual([]);
    expect(harness.sync.deletes).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Artist lane (05 FR-1.2 amendment): the routing wrapper around the
// editor store's ONE action (owner report: "I don't see a way to edit
// the Artist entry.") — renameSong's shape, verbatim.
// ---------------------------------------------------------------------------

describe('setSongArtist (artist lane — the routing wrapper)', () => {
  it('routes the WORKING song through the editor store action + flush', async () => {
    // GIVEN the working song is UUID_A:
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.store.getState().load();

    // WHEN the settings dialog dispatches a (padded) artist:
    const ok = await harness.store
      .getState()
      .setSongArtist(UUID_A, '  Eagles  ');

    // THEN the editor store's ONE action carried the NORMALIZED value
    // and the pending commit flushed immediately (the renameSong
    // discipline):
    expect(ok).toBe(true);
    expect(harness.editor.artistSets).toEqual(['Eagles']);
    expect(harness.navigatorEvents).toContain('flush');
    // The non-working route was NOT taken (no cache write):
    expect(harness.sync.writes).toHaveLength(0);
  });

  it('routes a NON-working song through the cache write feed', async () => {
    // GIVEN UUID_B is not the working song:
    await harness.seedSong(UUID_B, { title: 'Beta' });
    await harness.store.getState().load();

    // WHEN it is attributed:
    const ok = await harness.store
      .getState()
      .setSongArtist(UUID_B, ' Fleetwood Mac ');

    // THEN the write feed got the record with the normalized artist
    // (and the cache reflects it on the reload):
    expect(ok).toBe(true);
    expect(harness.sync.writes.at(-1)?.artist).toBe('Fleetwood Mac');
    const cached = await harness.cache.loadSong(UUID_B);
    expect(cached?.artist).toBe('Fleetwood Mac');
    // The editor action was NOT touched (no editor state exists for
    // a non-working song):
    expect(harness.editor.artistSets).toHaveLength(0);
  });

  it('an identical artist is a no-op (nothing queued)', async () => {
    // GIVEN a non-working song already attributed:
    await harness.seedSong(UUID_B, { title: 'Beta', artist: 'Eagles' });

    // WHEN the same artist (differently padded) is saved:
    const ok = await harness.store
      .getState()
      .setSongArtist(UUID_B, '  Eagles  ');

    // THEN nothing was queued:
    expect(ok).toBe(true);
    expect(harness.sync.writes).toHaveLength(0);
  });

  it("empty clears the attribution (unattributed — null, never '')", async () => {
    // GIVEN an attributed non-working song:
    await harness.seedSong(UUID_B, { title: 'Beta', artist: 'Eagles' });
    await harness.store.getState().load();

    // WHEN its artist field is cleared (whitespace-only):
    const ok = await harness.store.getState().setSongArtist(UUID_B, '   ');

    // THEN the record is UNATTRIBUTED — null rides the feed (the
    // server's explicit-null clear posture) and the song SURVIVES:
    expect(ok).toBe(true);
    expect(harness.sync.writes.at(-1)?.artist).toBeNull();
    const cached = await harness.cache.loadSong(UUID_B);
    expect(cached?.artist).toBeNull();
    expect(harness.state().items.some((item) => item.id === UUID_B)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Comments/copyright lane (owner request: "and I think there should be
// comments and perhaps copyright as well."): the routing wrappers
// around the editor store's ONE actions — setSongArtist's shape,
// verbatim (the fields graduated from the device-local import sidecar
// to the song record; 04 §header mapping).
// ---------------------------------------------------------------------------

describe('setSongComments / setSongCopyright (comments/copyright lane — the routing wrappers)', () => {
  it('routes the WORKING song through the editor store actions + flush', async () => {
    // GIVEN the working song is UUID_A:
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.store.getState().load();

    // WHEN the settings dialog dispatches (padded) header text:
    const commentsOk = await harness.store
      .getState()
      .setSongComments(
        UUID_A,
        '  Basic Banjo,Key of D, Drop C Tuning- Capo 2  ',
      );
    const copyrightOk = await harness.store
      .getState()
      .setSongCopyright(UUID_A, '  CC0  ');

    // THEN the editor store's ONE actions carried the NORMALIZED
    // values and the pending commits flushed immediately (the
    // renameSong discipline):
    expect(commentsOk).toBe(true);
    expect(copyrightOk).toBe(true);
    expect(harness.editor.commentsSets).toEqual([
      'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
    ]);
    expect(harness.editor.copyrightSets).toEqual(['CC0']);
    expect(harness.navigatorEvents).toContain('flush');
    // The non-working route was NOT taken (no cache write):
    expect(harness.sync.writes).toHaveLength(0);
  });

  it('routes a NON-working song through the cache write feed', async () => {
    // GIVEN UUID_B is not the working song:
    await harness.seedSong(UUID_B, { title: 'Beta' });
    await harness.store.getState().load();

    // WHEN its header text is edited:
    const ok = await harness.store
      .getState()
      .setSongComments(UUID_B, ' Capo 2 ');
    const copyrightOk = await harness.store
      .getState()
      .setSongCopyright(UUID_B, ' CC0 ');

    // THEN the write feed got the record with the normalized values
    // (and the cache reflects them on the reload):
    expect(ok).toBe(true);
    expect(copyrightOk).toBe(true);
    expect(harness.sync.writes.at(-1)?.copyright).toBe('CC0');
    const cached = await harness.cache.loadSong(UUID_B);
    expect(cached?.comments).toBe('Capo 2');
    expect(cached?.copyright).toBe('CC0');
    // The editor actions were NOT touched (no editor state exists
    // for a non-working song):
    expect(harness.editor.commentsSets).toHaveLength(0);
    expect(harness.editor.copyrightSets).toHaveLength(0);
  });

  it('an identical value is a no-op (nothing queued)', async () => {
    // GIVEN a non-working song already carrying header text:
    await harness.seedSong(UUID_B, {
      title: 'Beta',
      comments: 'Capo 2',
      copyright: 'CC0',
    });

    // WHEN the same values (differently padded) are saved:
    const ok = await harness.store
      .getState()
      .setSongComments(UUID_B, '  Capo 2  ');
    const copyrightOk = await harness.store
      .getState()
      .setSongCopyright(UUID_B, ' CC0 ');

    // THEN nothing was queued:
    expect(ok).toBe(true);
    expect(copyrightOk).toBe(true);
    expect(harness.sync.writes).toHaveLength(0);
  });

  it("empty clears the fields (absent — null, never '')", async () => {
    // GIVEN a non-working song carrying header text:
    await harness.seedSong(UUID_B, {
      title: 'Beta',
      comments: 'Capo 2',
      copyright: 'CC0',
    });
    await harness.store.getState().load();

    // WHEN both fields are cleared (whitespace-only):
    const ok = await harness.store.getState().setSongComments(UUID_B, '   ');
    const copyrightOk = await harness.store
      .getState()
      .setSongCopyright(UUID_B, '');

    // THEN the record carries NO VALUE — null rides the feed (the
    // server's explicit-null clear posture) and the song SURVIVES:
    expect(ok).toBe(true);
    expect(copyrightOk).toBe(true);
    expect(harness.sync.writes.at(-1)?.copyright).toBeNull();
    const cached = await harness.cache.loadSong(UUID_B);
    expect(cached?.comments).toBeNull();
    expect(cached?.copyright).toBeNull();
    expect(harness.state().items.some((item) => item.id === UUID_B)).toBe(true);
  });
});

describe('editSlug (FR-1.2.5)', () => {
  it('queues the slug edit through the write feed', async () => {
    // GIVEN a non-working song with a slug:
    await harness.seedSong(UUID_B, { title: 'Beta', slug: 'beta-slug' });

    // WHEN its slug is edited:
    const ok = await harness.store.getState().editSlug(UUID_B, 'new-slug');

    // THEN the record rides the feed with the new slug:
    expect(ok).toBe(true);
    expect(harness.sync.writes.at(-1)?.slug).toBe('new-slug');
  });

  it("shows the slug_taken error state for another song's slug", async () => {
    // GIVEN two songs (UUID_A holds 'slug-aaaa'):
    await harness.seedSong(UUID_A, { title: 'Alpha', slug: 'slug-aaaa' });
    await harness.seedSong(UUID_B, { title: 'Beta', slug: 'slug-bbbb' });
    await harness.store.getState().load();

    // WHEN UUID_B tries to take UUID_A's slug:
    const ok = await harness.store.getState().editSlug(UUID_B, 'slug-aaaa');

    // THEN the mirror surfaces the FR-1.2.5 error state:
    expect(ok).toBe(false);
    expect(harness.state().error).toBe(
      'That slug is already in use (slug_taken).',
    );
    expect(harness.sync.writes).toHaveLength(0);
  });

  it('a no-op slug (unchanged) queues nothing', async () => {
    // GIVEN a song whose slug is already 'keep-me':
    await harness.seedSong(UUID_B, { slug: 'keep-me' });

    // WHEN the same slug is saved:
    const ok = await harness.store.getState().editSlug(UUID_B, 'keep-me');

    // THEN nothing was queued:
    expect(ok).toBe(true);
    expect(harness.sync.writes).toHaveLength(0);
  });

  it('rejects an invalid slug shape (FR-1.2.5 mirror)', async () => {
    // GIVEN a song:
    await harness.seedSong(UUID_B, { slug: 'slug-bbbb' });

    // WHEN an invalid slug is saved:
    const ok = await harness.store.getState().editSlug(UUID_B, 'Not Valid!');

    // THEN the shape mirror rejects it:
    expect(ok).toBe(false);
    expect(harness.state().error).toContain('Slug must be 3-64 characters');
  });
});

describe('duplicateSong (FR-1.2.2)', () => {
  it('creates "<title> (copy)" with a fresh id and a document copy', async () => {
    // GIVEN a source song:
    await harness.seedSong(UUID_A, { title: 'Alpha', artist: 'The Artist' });

    // WHEN it is duplicated:
    const ok = await harness.store.getState().duplicateSong(UUID_A);

    // THEN the copy rides the feed: fresh UUID, " (copy)" title,
    // cloned document, artist carried, NO slug (the server
    // auto-derives with the -2/-3 rule):
    expect(ok).toBe(true);
    const write = harness.sync.writes.at(-1);
    expect(write?.title).toBe('Alpha (copy)');
    expect(write?.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(write?.id).not.toBe(UUID_A);
    expect(write?.artist).toBe('The Artist');
    expect(write?.slug).toBeUndefined();
    expect(write?.document).toEqual(testDocument());
    // The copy does NOT open (the library stays put):
    expect(harness.editor.songId).toBe(UUID_A);
  });

  it('carries the tag list (a duplicate copies the SONG — library-tags lane)', async () => {
    // GIVEN a source song with tags:
    await harness.seedSong(UUID_A, { title: 'Alpha', tags: ['rock', 'jazz'] });

    // WHEN it is duplicated:
    await harness.store.getState().duplicateSong(UUID_A);

    // THEN the copy rides the feed WITH the tags (the
    // copy-the-song judgment call folds tags in with artist/album):
    expect(harness.sync.writes.at(-1)?.tags).toEqual(['rock', 'jazz']);
  });

  it('flushes first when the SOURCE is the working song', async () => {
    // GIVEN the working song is the source:
    await harness.seedSong(UUID_A, { title: 'Alpha' });

    // WHEN it is duplicated:
    await harness.store.getState().duplicateSong(UUID_A);

    // THEN the flush landed BEFORE the copy read the record (the
    // uncommitted edits must ride the copy):
    expect(harness.navigatorEvents[0]).toBe('flush');
  });
});

describe('editSlug flush ordering (the duplicateSong/renameSong parity — P2.9 review item 5)', () => {
  it('flushes first when the TARGET is the working song', async () => {
    // GIVEN the working song is UUID_B:
    harness.editor.songId = UUID_B;
    await harness.seedSong(UUID_B, { title: 'Beta', slug: 'slug-bbbb' });

    // WHEN its slug is edited:
    const ok = await harness.store.getState().editSlug(UUID_B, 'new-slug');

    // THEN the flush landed BEFORE the record read/write — the
    // record we rewrite must carry the FRESH document (the
    // debounced commit snapshots CURRENT state):
    expect(ok).toBe(true);
    expect(harness.navigatorEvents[0]).toBe('flush');
    expect(harness.sync.writes.at(-1)?.slug).toBe('new-slug');
  });
});

describe('deleteSong (FR-1.2.2 + working-song swap)', () => {
  it('enqueues the delete and drops the row', async () => {
    // GIVEN two songs, neither working:
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.seedSong(UUID_B, { title: 'Beta' });
    harness.editor.songId = UUID_C;
    await harness.store.getState().load();

    // WHEN UUID_B is deleted:
    await harness.store.getState().deleteSong(UUID_B);

    // THEN the delete rode the feed and the row is gone:
    expect(harness.sync.deletes).toEqual([UUID_B]);
    expect(harness.state().items.map((i) => i.id)).not.toContain(UUID_B);
  });

  it('swaps the working song to the next song when it is deleted', async () => {
    // GIVEN the working song (UUID_A) plus a remaining song (UUID_B):
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.seedSong(UUID_B, { title: 'Beta' });
    await harness.store.getState().load();

    // WHEN the working song is deleted:
    await harness.store.getState().deleteSong(UUID_A);

    // THEN the editor swapped to the next song (no flush — the
    // deleted song's edits die with it, by confirmed choice):
    expect(harness.editor.songId).toBe(UUID_B);
    expect(harness.navigatorEvents).not.toContain('flush');
  });

  it('creates a fresh working song when the last song is deleted', async () => {
    // GIVEN one song, which is the working song:
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.store.getState().load();

    // WHEN it is deleted:
    await harness.store.getState().deleteSong(UUID_A);

    // THEN a fresh song took over the editor (write feed + hydrate):
    expect(harness.sync.deletes).toEqual([UUID_A]);
    expect(harness.editor.songId).not.toBe(UUID_A);
    expect(harness.sync.writes).toHaveLength(1);
    expect(harness.sync.writes[0].title).toBe(NEW_SONG_TITLE);
  });

  it('the swap takes the first song of the CURRENT sort, not the raw IDB key order (P2.9 review footnote)', async () => {
    // GIVEN a working song (UUID_A, oldest) and two survivors with
    // DISTINCT server timestamps — the raw IDB key order would pick
    // UUID_B ('bbbb...' < 'cccc...'), the sort must not:
    await harness.seedSong(UUID_A, {
      title: 'Zulu',
      serverUpdatedAt: '2026-01-01T00:00:00.000Z',
    });
    await harness.seedSong(UUID_B, {
      title: 'Mike',
      serverUpdatedAt: '2026-01-02T00:00:00.000Z',
    });
    await harness.seedSong(UUID_C, {
      title: 'Alpha',
      serverUpdatedAt: '2026-01-03T00:00:00.000Z',
    });
    await harness.store.getState().load();

    // WHEN the working song (the oldest) is deleted (default sort:
    // updatedAt DESC — newest first):
    await harness.store.getState().deleteSong(UUID_A);

    // THEN the editor took the NEWEST survivor (UUID_C) — not the
    // UUID-lexicographic first (UUID_B):
    expect(harness.editor.songId).toBe(UUID_C);
  });

  it('the swap honors the title sort as well', async () => {
    // GIVEN the same shape, sorted by title (A–Z):
    await harness.seedSong(UUID_A, {
      title: 'Zulu',
      serverUpdatedAt: '2026-01-01T00:00:00.000Z',
    });
    await harness.seedSong(UUID_B, {
      title: 'Mike',
      serverUpdatedAt: '2026-01-02T00:00:00.000Z',
    });
    await harness.seedSong(UUID_C, {
      title: 'Alpha',
      serverUpdatedAt: '2026-01-03T00:00:00.000Z',
    });
    // P4 sort model: {key, direction} — the title sort is ASC.
    harness.store.getState().setSort({ key: 'title', direction: 'asc' });
    await harness.store.getState().load();

    // WHEN the working song is deleted:
    await harness.store.getState().deleteSong(UUID_A);

    // THEN the alphabetically-first survivor wins ('Alpha' UUID_C
    // before 'Mike' UUID_B — the raw IDB key order would say UUID_B):
    expect(harness.editor.songId).toBe(UUID_C);
  });
});

describe('exportBackup (FR-1.2.4)', () => {
  it('unions the server full list with the cache (cache documents win)', async () => {
    // GIVEN a cache song with an UNSYNCED edit (bpm 130) that the
    // server knows at bpm 120, plus a server-only song (cache
    // evicted):
    await harness.seedSong(UUID_A, { title: 'Alpha', bpm: 130, version: 2 });
    harness.remote.seed({
      id: UUID_A,
      accountId: 'acct-test',
      title: 'Alpha',
      slug: 'slug-aaaa',
      artist: null,
      album: null,
      comments: null,
      copyright: null,
      tags: [],
      version: 2,
      document: testDocument(120),
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-10T00:00:00.000Z',
    });
    harness.remote.seed({
      id: UUID_C,
      accountId: 'acct-test',
      title: 'Server only',
      slug: 'server-only',
      artist: 'Someone',
      album: null,
      comments: null,
      copyright: null,
      tags: [],
      version: 1,
      document: testDocument(90),
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-10T00:00:00.000Z',
    });

    // WHEN the export runs:
    const count = await harness.store.getState().exportBackup();

    // THEN both songs are in the file, and the cache's fresher
    // document won for UUID_A (a backup captures what the user HAS):
    expect(count).toBe(2);
    expect(harness.writtenFiles).toHaveLength(1);
    const file = harness.writtenFiles[0];
    expect(file.filename).toBe('stringtab-backup-lib-tester-2026-01-15.json');
    const envelope = JSON.parse(file.text) as {
      format: string;
      songs: { title: string; document: { tempo: { bpm: number }[] } }[];
    };
    expect(envelope.format).toBe('stringtab-backup');
    const alpha = envelope.songs.find((s) => s.title === 'Alpha');
    expect(alpha?.document.tempo[0].bpm).toBe(130);
    expect(envelope.songs.some((s) => s.title === 'Server only')).toBe(true);
  });

  it('carries the tag list in the envelope (version 2 — library-tags lane)', async () => {
    // GIVEN a cache song with tags and a server-only song with tags:
    await harness.seedSong(UUID_A, { title: 'Alpha', tags: ['rock'] });
    harness.remote.seed({
      id: UUID_C,
      accountId: 'acct-test',
      title: 'Server only',
      slug: 'server-only',
      artist: null,
      album: null,
      comments: null,
      copyright: null,
      tags: ['western'],
      version: 1,
      document: testDocument(),
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-10T00:00:00.000Z',
    });

    // WHEN the export runs:
    await harness.store.getState().exportBackup();

    // THEN the envelope carries both tag lists (the cache's AND the
    // server's — the union captures what the user HAS):
    const envelope = JSON.parse(harness.writtenFiles[0].text) as {
      version: number;
      songs: { title: string; tags?: string[] }[];
    };
    expect(envelope.version).toBe(BACKUP_VERSION);
    expect(envelope.songs.find((s) => s.title === 'Alpha')?.tags).toEqual([
      'rock',
    ]);
    expect(envelope.songs.find((s) => s.title === 'Server only')?.tags).toEqual(
      ['western'],
    );
  });

  it('carries comments/copyright in the envelope (version 3 — comments/copyright lane)', async () => {
    // GIVEN a cache song with header text and a server-only song
    // with header text:
    await harness.seedSong(UUID_A, {
      title: 'Alpha',
      comments: 'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
      copyright: 'CC0',
    });
    harness.remote.seed({
      id: UUID_C,
      accountId: 'acct-test',
      title: 'Server only',
      slug: 'server-only',
      artist: null,
      album: null,
      comments: 'Capo 2',
      copyright: null,
      tags: [],
      version: 1,
      document: testDocument(),
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-10T00:00:00.000Z',
    });

    // WHEN the export runs:
    await harness.store.getState().exportBackup();

    // THEN the envelope carries both header texts (the cache's AND
    // the server's — the union captures what the user HAS; the
    // fields ride like every other song field — version 3):
    const envelope = JSON.parse(harness.writtenFiles[0].text) as {
      version: number;
      songs: {
        title: string;
        comments?: string | null;
        copyright?: string | null;
      }[];
    };
    expect(envelope.version).toBe(BACKUP_VERSION);
    const alpha = envelope.songs.find((s) => s.title === 'Alpha');
    expect(alpha?.comments).toBe('Basic Banjo,Key of D, Drop C Tuning- Capo 2');
    expect(alpha?.copyright).toBe('CC0');
    const serverOnly = envelope.songs.find((s) => s.title === 'Server only');
    expect(serverOnly?.comments).toBe('Capo 2');
    expect(serverOnly?.copyright).toBeNull();
  });

  it('falls back to the cache with a notice when the server is unreachable', async () => {
    // GIVEN the network is down:
    harness.online = false;
    await harness.seedSong(UUID_A, { title: 'Alpha' });

    // WHEN the export runs:
    const count = await harness.store.getState().exportBackup();

    // THEN the cache-only fallback produced the file + honest notice:
    expect(count).toBe(1);
    expect(harness.state().notice).toContain('local cache');
    expect(harness.writtenFiles).toHaveLength(1);
  });

  it('treats a NetworkError from the server list as unreachable (the offline classification)', async () => {
    // GIVEN the server list call dies with a network-shaped error
    // (the ONLINE branch — navigator.onLine lied, the socket did not):
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    harness.remote.failNext('list', networkError());

    // WHEN the export runs:
    const count = await harness.store.getState().exportBackup();

    // THEN the cache-only fallback ships with the honest notice
    // (the NetworkError message branch of errorMessage included):
    expect(count).toBe(1);
    expect(harness.state().notice).toContain('local cache');
  });

  it('surfaces a server failure that is not an offline answer', async () => {
    // GIVEN the list call fails with a contract-shaped error (400):
    harness.remote.failNext('list', apiError(400, 'validation_error'));

    // WHEN the export runs:
    const count = await harness.store.getState().exportBackup();

    // THEN the failure surfaces (a silent partial export is worse):
    expect(count).toBeNull();
    expect(harness.state().error).toContain('Backup export failed');
  });

  it('requires an account for provenance', async () => {
    // GIVEN no account shadow:
    const store = createLibraryStore({
      cache: harness.cache,
      remote: harness.remote,
      getRepository: () => harness.sync,
      getAccount: () => null,
      fileWriter: { write: async () => {} },
      editor: harness.editor,
      navigator: {
        flushPendingEdits: async () => {},
        openSongById: async () => false,
        createAndOpenSong: async () => 'x',
      },
      isOnline: () => true,
    });

    // WHEN the export runs:
    const count = await store.getState().exportBackup();

    // THEN it refuses honestly:
    expect(count).toBeNull();
    expect(store.getState().error).toContain('Sign in to export');
  });

  it('ships the cache-side union with an honest notice when a mid-loop fetch fails (429 — P2.9 review footnote)', async () => {
    // GIVEN a cache song (UUID_A) + three server songs (A, B, C) —
    // the per-song fetch for UUID_C fails with a 429 (rate limiting:
    // transient, NOT an envelope-integrity failure):
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    const serverSong = (id: string, title: string) => ({
      id,
      accountId: 'acct-test',
      title,
      slug: `slug-${title.toLowerCase()}`,
      artist: null,
      album: null,
      comments: null,
      copyright: null,
      tags: [],
      version: 1,
      document: testDocument(),
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-10T00:00:00.000Z',
    });
    harness.remote.seed(serverSong(UUID_A, 'Alpha'));
    harness.remote.seed(serverSong(UUID_B, 'Beta'));
    harness.remote.seed(serverSong(UUID_C, 'Gamma'));
    harness.remote.callHook = async (method, call) => {
      if (method === 'get' && call.songId === UUID_C) {
        throw apiError(429, 'rate_limited');
      }
    };

    // WHEN the export runs:
    const count = await harness.store.getState().exportBackup();

    // THEN the mostly-built envelope ships (cache UUID_A + the
    // already-fetched UUID_B) with an honest notice — NOT discarded,
    // NOT silently partial (UUID_A wins from the cache; UUID_C never
    // made it into the file):
    expect(count).toBe(2);
    expect(harness.state().error).toBeNull();
    const file = JSON.parse(harness.writtenFiles[0].text) as {
      songs: { title: string }[];
    };
    expect(file.songs.map((s) => s.title).sort()).toEqual(['Alpha', 'Beta']);
    expect(harness.state().notice).toContain('may be missing');
  });
});

describe('restoreBackup (FR-1.2.4 + 03 merge/replace)', () => {
  function backupText(
    songs: {
      title: string;
      bpm?: number;
      tags?: readonly string[];
      comments?: string | null;
      copyright?: string | null;
    }[],
  ): string {
    return JSON.stringify({
      format: 'stringtab-backup',
      version: BACKUP_VERSION,
      account: {
        username: 'other-user',
        displayName: null,
        email: 'other@example.com',
        exportedAt: '2026-01-01T00:00:00.000Z',
      },
      songs: songs.map((song) => ({
        title: song.title,
        ...(song.tags !== undefined ? { tags: song.tags } : {}),
        ...(song.comments !== undefined ? { comments: song.comments } : {}),
        ...(song.copyright !== undefined ? { copyright: song.copyright } : {}),
        document: testDocument(song.bpm ?? 120),
      })),
    });
  }

  it('merge imports with fresh ids and collision-suffixed titles', async () => {
    // GIVEN an existing 'Alpha' in the library:
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.store.getState().load();

    // WHEN a backup containing 'Alpha' + 'Fresh' is merged in:
    const count = await harness.store
      .getState()
      .restoreBackup(
        backupText([{ title: 'Alpha', bpm: 90 }, { title: 'Fresh' }]),
        'merge',
      );

    // THEN both imported (existing kept), the collision suffixed,
    // fresh UUIDs, documents carried:
    expect(count).toBe(2);
    const titles = harness.sync.writes.map((w) => w.title);
    expect(titles).toContain('Alpha (imported)');
    expect(titles).toContain('Fresh');
    expect(harness.sync.deletes).toEqual([]);
    const importedAlpha = harness.sync.writes.find(
      (w) => w.title === 'Alpha (imported)',
    );
    expect(importedAlpha?.id).not.toBe(UUID_A);
    expect(importedAlpha?.document.tempo[0].bpm).toBe(90);
    // Ownership follows the CURRENT account (03 — the backup's
    // username is provenance only): nothing rewrote identity.
    // Restore honesty (batch-scale lane): the ratio leads.
    expect(harness.state().notice).toContain('Restored 2 of 2 songs');
  });

  it('carries the tag list through restore (library-tags lane)', async () => {
    // GIVEN a backup whose songs carry tags (one normalized messy,
    // one absent):
    await harness.seedSong(UUID_C, { title: 'Other' });

    // WHEN the backup is merged in:
    const count = await harness.store
      .getState()
      .restoreBackup(
        backupText([
          { title: 'Tagged', tags: ['  rock  ', 'rock', 'jazz'] },
          { title: 'Untagged' },
        ]),
        'merge',
      );

    // THEN both landed and the writes carried the normalized tags
    // (the parse normalizes; the write feed carries it like every
    // other song field):
    expect(count).toBe(2);
    const tagged = harness.sync.writes.find((w) => w.title === 'Tagged');
    const untagged = harness.sync.writes.find((w) => w.title === 'Untagged');
    expect(tagged?.tags).toEqual(['rock', 'jazz']);
    expect(untagged?.tags).toEqual([]);
  });

  it('carries comments/copyright through restore (comments/copyright lane)', async () => {
    // GIVEN a backup whose songs carry header text (one messy — the
    // parse normalizes; one absent — a version-2-era entry shape):
    await harness.seedSong(UUID_C, { title: 'Other' });

    // WHEN the backup is merged in:
    const count = await harness.store
      .getState()
      .restoreBackup(
        backupText([
          { title: 'Headered', comments: '  Capo 2  ', copyright: 'CC0' },
          { title: 'No Header' },
        ]),
        'merge',
      );

    // THEN both landed and the writes carried the normalized header
    // text (the parse normalizes like every write surface; the
    // write feed carries it like every other song field — a
    // version-2-era entry restores without it):
    expect(count).toBe(2);
    const headered = harness.sync.writes.find((w) => w.title === 'Headered');
    const noHeader = harness.sync.writes.find((w) => w.title === 'No Header');
    expect(headered?.comments).toBe('Capo 2');
    expect(headered?.copyright).toBe('CC0');
    expect(noHeader?.comments).toBeNull();
    expect(noHeader?.copyright).toBeNull();
  });

  it('replace deletes the current library first, then imports', async () => {
    // GIVEN two existing songs (the working song is OUTSIDE them —
    // the swap path has its own test below):
    harness.editor.songId = UUID_C;
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.seedSong(UUID_B, { title: 'Beta' });
    await harness.store.getState().load();

    // WHEN a replace restore runs:
    const count = await harness.store
      .getState()
      .restoreBackup(backupText([{ title: 'Gamma' }]), 'replace');

    // THEN both current songs were deleted and Gamma imported:
    expect(count).toBe(1);
    expect(harness.sync.deletes.sort()).toEqual([UUID_A, UUID_B]);
    expect(harness.sync.writes.map((w) => w.title)).toEqual(['Gamma']);
    expect(harness.state().notice).toContain('Replaced 2 existing songs');
  });

  it('replace swaps the working song out when it is among the deleted — and the library becomes EXACTLY the backup (P2.9 review MUST-FIX)', async () => {
    // GIVEN the working song is UUID_A (in the library — the fake
    // editor starts on UUID_A):
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.seedSong(UUID_B, { title: 'Beta' });
    await harness.store.getState().load();

    // WHEN a replace restore runs with a two-song backup:
    const count = await harness.store
      .getState()
      .restoreBackup(
        backupText([{ title: 'Gamma' }, { title: 'Delta' }]),
        'replace',
      );

    // THEN the cache holds EXACTLY the backup's songs — count AND
    // titles (the pre-fix shape minted an extra "Untitled song" onto
    // the sync feed BEFORE the imports: the library was empty at
    // that moment, so the fresh-song swap branch always fired):
    expect(count).toBe(2);
    const records = await harness.cache.listSongs();
    expect(records).toHaveLength(2); // no seed record, no "Untitled song"
    expect(records.map((r) => r.title).sort()).toEqual(['Delta', 'Gamma']);
    expect(harness.sync.writes.map((w) => w.title)).toEqual(['Gamma', 'Delta']);
    expect(
      harness.sync.writes.some((w) => w.title === NEW_SONG_TITLE),
      'no fresh "Untitled song" may ride the sync feed',
    ).toBe(false);

    // AND the editor took the FIRST IMPORTED song as its replacement
    // (the backup's order is deterministic — not the raw IDB key
    // order, not a fresh song):
    expect(harness.editor.songId).not.toBe(UUID_A);
    expect(harness.editor.songTitle).toBe('Gamma');
  });

  it('replace with an EMPTY backup falls the working song back to a fresh one', async () => {
    // GIVEN the working song is UUID_A and the backup holds nothing:
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.store.getState().load();

    // WHEN a replace restore runs:
    const count = await harness.store
      .getState()
      .restoreBackup(backupText([]), 'replace');

    // THEN nothing imported and the working song swapped to a fresh
    // one (the delete-the-last-song posture — the library is empty,
    // so there is no imported song to take):
    expect(count).toBe(0);
    expect(harness.editor.songId).not.toBe(UUID_A);
    expect(harness.editor.songTitle).toBe(NEW_SONG_TITLE);
    expect(harness.sync.writes).toHaveLength(1);
    expect(harness.sync.writes[0].title).toBe(NEW_SONG_TITLE);
  });

  it('a malformed file fails with the parse error (no partial import)', async () => {
    // GIVEN a foreign JSON file:
    await harness.seedSong(UUID_A, { title: 'Alpha' });

    // WHEN the restore runs:
    const count = await harness.store
      .getState()
      .restoreBackup('{"hello": "world"}', 'merge');

    // THEN nothing imported and the error is honest:
    expect(count).toBeNull();
    expect(harness.state().error).toContain('not a StringTab backup');
    expect(harness.sync.writes).toHaveLength(0);
    expect(harness.sync.deletes).toHaveLength(0);
  });

  // --- RESTORE HONESTY (library batch-scale lane; 05 FR-1.2.4
  // amendment): per-song outcomes enumerated in the completion
  // notice; a failing repo is INJECTED (failWriteTitles / failDeleteIds).

  it('all-landed restore: the notice reads "Restored N of N songs"', async () => {
    // GIVEN an empty library and a two-song backup:
    await harness.store.getState().load();

    // WHEN the restore runs (nothing fails):
    const count = await harness.store
      .getState()
      .restoreBackup(
        backupText([{ title: 'Alpha' }, { title: 'Beta' }]),
        'merge',
      );

    // THEN the count AND the ratio notice agree (the honest ratio):
    expect(count).toBe(2);
    expect(harness.state().error).toBeNull();
    expect(harness.state().notice).toContain('Restored 2 of 2 songs');
    expect(harness.state().notice).toContain(
      'They sync to your account like any other song.',
    );
  });

  it('partial failure: the notice enumerates the failed titles and the landed songs STAY enqueued', async () => {
    // GIVEN a repo that rejects ONE import (injected failure):
    harness.sync.failWriteTitles.add('Beta');

    // WHEN a two-song restore runs:
    const count = await harness.store
      .getState()
      .restoreBackup(
        backupText([{ title: 'Alpha' }, { title: 'Beta' }]),
        'merge',
      );

    // THEN the batch CONTINUED (Alpha landed — its write is on the
    // feed, the outbox semantics: nothing rolls back), the notice
    // enumerates the failure with the ratio:
    expect(count).toBe(1);
    expect(harness.sync.writes.map((w) => w.title)).toEqual(['Alpha']);
    expect(harness.state().error).toBeNull();
    expect(harness.state().notice).toContain('Restored 1 of 2 songs');
    expect(harness.state().notice).toContain('failed: Beta');
  });

  it('the working-song swap takes the FIRST LANDED import (review round b29c478)', async () => {
    // GIVEN a replace restore whose FIRST import fails (the swap
    // decision runs after the imports — the head of the backup is
    // NOT the swap target when it did not land):
    harness.sync.failWriteTitles.add('Alpha');
    // GIVEN the working song exists in the library (replace DELETES
    // it — the swap only rides a landed delete of the working song):
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Working Old',
      document: testDocument(),
      updatedAt: 1000,
      version: 1,
    });
    await harness.store.getState().load();

    // WHEN the replace restore runs:
    await harness.store
      .getState()
      .restoreBackup(
        backupText([{ title: 'Alpha' }, { title: 'Second' }]),
        'replace',
      );

    // THEN the working song took the first LANDED import:
    expect(harness.editor.hydrated.map((entry) => entry.title)).toEqual([
      'Second',
    ]);
    expect(harness.state().notice).toContain('Restored 1 of 2 songs');
    expect(harness.state().notice).toContain('failed: Alpha');
  });

  it('the failed-title list is BOUNDED: 5 listed + "and N more"', async () => {
    // GIVEN a repo that rejects seven of eight imports:
    const failingTitles = [
      'Song 1',
      'Song 2',
      'Song 3',
      'Song 4',
      'Song 5',
      'Song 6',
      'Song 7',
    ];
    for (const title of failingTitles) {
      harness.sync.failWriteTitles.add(title);
    }

    // WHEN an eight-song restore runs:
    await harness.store
      .getState()
      .restoreBackup(
        backupText([
          { title: 'Song 1' },
          { title: 'Song 2' },
          { title: 'Song 3' },
          { title: 'Song 4' },
          { title: 'Song 5' },
          { title: 'Song 6' },
          { title: 'Song 7' },
          { title: 'Song 8' },
        ]),
        'merge',
      );

    // THEN the notice lists the first five and counts the rest
    // (MAX_LISTED_RESTORE_FAILURES — no 200-title notice dump):
    expect(harness.state().notice).toContain('Restored 1 of 8 songs');
    expect(harness.state().notice).toContain(
      'failed: Song 1, Song 2, Song 3, Song 4, Song 5 and 2 more.',
    );
  });

  it('replace with a failing delete: the notice names what stayed, imports continue', async () => {
    // GIVEN two existing songs, one of which the repo rejects for
    // deletion (injected failure):
    harness.editor.songId = UUID_C;
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.seedSong(UUID_B, { title: 'Beta' });
    await harness.store.getState().load();
    harness.sync.failDeleteIds.add(UUID_A);

    // WHEN a replace restore runs:
    const count = await harness.store
      .getState()
      .restoreBackup(backupText([{ title: 'Gamma' }]), 'replace');

    // THEN Beta was deleted, Gamma imported, and the notice says
    // Alpha STAYED (a replace that silently kept a song is a lie):
    expect(count).toBe(1);
    expect(harness.sync.deletes).toEqual([UUID_B]);
    expect(harness.state().notice).toContain('Restored 1 of 1 song');
    expect(harness.state().notice).toContain('Replaced 1 existing song');
    expect(harness.state().notice).toContain(
      '1 existing song could not be deleted (still in your library).',
    );
  });

  it('a mid-loop throw past the per-op guards enumerates what landed', async () => {
    // GIVEN a replace restore whose WORKING-song swap throws (the
    // hydrate step runs AFTER the imports landed):
    harness.editor.songId = UUID_A;
    await harness.seedSong(UUID_A, { title: 'Alpha' });
    await harness.store.getState().load();
    harness.editor.throwOnHydrate = true;

    // WHEN the restore runs:
    const count = await harness.store
      .getState()
      .restoreBackup(backupText([{ title: 'Gamma' }]), 'replace');

    // THEN the error is honest about the landed work (the imports
    // enqueued BEFORE the throw STAY enqueued — outbox semantics):
    expect(count).toBeNull();
    expect(harness.sync.writes.map((w) => w.title)).toEqual(['Gamma']);
    expect(harness.state().error).toContain(
      'Backup restore failed after landing 1 imported song and 1 deleted song',
    );
    expect(harness.state().error).toContain('hydrate exploded mid-swap');
  });
});

describe('describeLandedRestoreWork (the honesty-error phrase)', () => {
  it('joins the landed counts with the plural helper', () => {
    // GIVEN landed work in every combination:
    // WHEN described:
    // THEN the phrase is honest (and empty when nothing landed):
    expect(describeLandedRestoreWork(0, 0)).toBe('');
    expect(describeLandedRestoreWork(0, 1)).toBe('1 imported song');
    expect(describeLandedRestoreWork(2, 0)).toBe('2 deleted songs');
    expect(describeLandedRestoreWork(3, 199)).toBe(
      '199 imported songs and 3 deleted songs',
    );
  });
});

describe('refreshCapErrors (FR-1.2.6)', () => {
  it('surfaces quarantined creates with song_limit_reached only', async () => {
    // GIVEN the quarantine holds a cap create + an unrelated op:
    harness.sync.quarantinedOps = [
      {
        key: 1,
        songId: UUID_A,
        title: 'Alpha',
        op: 'create',
        code: 'song_limit_reached',
      },
      {
        key: 2,
        songId: UUID_B,
        title: 'Beta',
        op: 'update',
        code: 'document_too_large',
      },
    ];

    // WHEN the cap errors are derived:
    await harness.store.getState().refreshCapErrors();

    // THEN only the cap create surfaces (the create UI's error
    // state — the sync panel carries the rest, P2.4):
    expect(harness.state().capErrors).toEqual([
      { songId: UUID_A, title: 'Alpha' },
    ]);
  });
});

describe('syncNow (appbar "Sync now" trigger)', () => {
  it('triggers the repository drain once per call when a repository is present', async () => {
    // GIVEN a store wired to a live sync repository:
    const store = harness.store.getState();

    // WHEN syncNow() is invoked twice:
    await store.syncNow();
    await store.syncNow();

    // THEN the repository's trigger entry point fired per call (the
    // drain itself is single-flight INSIDE the repository — the
    // store never doubles it up):
    expect(harness.sync.syncRequests).toHaveLength(2);
  });

  it('stays a silent no-op when no repository exists (local-only boot)', async () => {
    // GIVEN a store built WITHOUT a sync repository:
    const localOnly = createLibraryStore({
      cache: harness.cache,
      remote: harness.remote,
      getRepository: () => null,
      getAccount: () => ACCOUNT,
      fileWriter: { write: async () => undefined },
      editor: harness.editor,
      navigator: harness.navigator,
      isOnline: () => true,
      now: () => Date.parse('2026-01-15T12:00:00.000Z'),
    });

    // WHEN syncNow() runs, THEN it resolves without throwing (the
    // optional chain on getRepository() — no crash, no queue):
    await expect(localOnly.getState().syncNow()).resolves.toBeUndefined();
  });
});
