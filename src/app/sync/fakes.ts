/**
 * Test-support fakes for the sync layer (P2.4 unit tests).
 *
 * Judgment call (same as fakeIndexedDb.ts): hand-rolled, no test
 * libraries — the surface is tiny and the semantics must match the
 * REAL backend contract (docs/mock-server.md + src/server/
 * SongsRoutes.php), not a loose stub: version-gated updates,
 * tombstones, inclusive delta boundaries, 409/404 shapes.
 *
 * Not product code — excluded from the coverage gate.
 */

import { ApiError, NetworkError, type ProbedAccount } from '../storage/api';
import type {
  CreateSongInput,
  RemoteSong,
  RemoteSongListItem,
  RemoteSongRepository,
  UpdateSongInput,
} from '../storage/remoteRepository';
import type { StorageLike } from '../storage/outbox';
import type { SessionProbeResult } from '../storage/api';
import type { TabDocument } from '../../core/model/types';

/** Minimal valid TabDocument fixture (same shape the cache guard
 *  accepts — songCache.test.ts uses the same one). */
export function testDocument(bpm = 120): TabDocument {
  return {
    tempo: [{ measureIndex: 0, bpm }],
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
}

export type RemoteMethod =
  'list' | 'delta' | 'get' | 'create' | 'update' | 'delete';

export interface RemoteCall {
  readonly method: RemoteMethod;
  readonly songId?: string;
  readonly version?: number;
  readonly marker?: string;
  /** create/update only (P2.9 FR-1.2.5): the slug the request
   *  carried — undefined = the field was omitted (server derives on
   *  create, keeps its current slug on update). */
  readonly slug?: string;
  /** create/update only: the title the request carried. */
  readonly title?: string;
}

interface ServerRow {
  song: RemoteSong;
  tombstoned: boolean;
}

/** Controllable server clock: ISO stamps increment 1 ms per
 *  mutation, so delta windows are deterministic. */
class ServerClock {
  private millis = Date.parse('2026-01-01T00:00:00.000Z');

  next(): string {
    this.millis += 1;
    return new Date(this.millis).toISOString();
  }
}

export class FakeRemoteRepository implements RemoteSongRepository {
  readonly calls: RemoteCall[] = [];
  private readonly rows = new Map<string, ServerRow>();
  private readonly clock = new ServerClock();
  private readonly failQueues = new Map<RemoteMethod, Error[]>();
  /** Test hook: awaited before every call (single-flight / timing
   *  tests). Set to null to detach. */
  callHook: ((method: RemoteMethod, call: RemoteCall) => Promise<void>) | null =
    null;

  /** Queue a failure for the next call of `method` (consumed once). */
  failNext(method: RemoteMethod, error: Error): void {
    const queue = this.failQueues.get(method) ?? [];
    queue.push(error);
    this.failQueues.set(method, queue);
  }

  private async gate(method: RemoteMethod, call: RemoteCall): Promise<void> {
    if (this.callHook !== null) {
      await this.callHook(method, call);
    }
  }

  /** Seed a server-side song (active, version as given). */
  seed(song: RemoteSong): void {
    this.rows.set(song.id, { song, tombstoned: false });
  }

  serverSong(songId: string): RemoteSong | null {
    const row = this.rows.get(songId);
    return row?.tombstoned === false ? row.song : null;
  }

  serverVersion(songId: string): number {
    return this.rows.get(songId)?.song.version ?? -1;
  }

  private take(method: RemoteMethod): Error | null {
    const queue = this.failQueues.get(method);
    if (queue !== undefined && queue.length > 0) {
      return queue.shift() ?? null;
    }
    return null;
  }

  private activeRow(songId: string): ServerRow {
    const row = this.rows.get(songId);
    if (row === undefined || row.tombstoned) {
      throw new ApiError(404, 'song_not_found', 'song not found');
    }
    return row;
  }

  async listSongs(): Promise<RemoteSongListItem[]> {
    const call: RemoteCall = { method: 'list' };
    this.calls.push(call);
    await this.gate('list', call);
    const failure = this.take('list');
    if (failure !== null) {
      throw failure;
    }
    return [...this.rows.values()]
      .filter((row) => !row.tombstoned)
      .map((row) => this.toListItem(row.song));
  }

  async listDeltaSince(marker: string): Promise<RemoteSongListItem[]> {
    const call: RemoteCall = { method: 'delta', marker };
    this.calls.push(call);
    await this.gate('delta', call);
    const failure = this.take('delta');
    if (failure !== null) {
      throw failure;
    }
    // Inclusive >= boundary (02 §Backend) — tombstones included.
    return [...this.rows.values()]
      .filter((row) => row.song.updatedAt >= marker)
      .map((row) =>
        this.toListItem(
          row.song,
          row.tombstoned ? row.song.deletedAt : undefined,
        ),
      );
  }

  async getSong(songId: string): Promise<RemoteSong> {
    const call: RemoteCall = { method: 'get', songId };
    this.calls.push(call);
    await this.gate('get', call);
    const failure = this.take('get');
    if (failure !== null) {
      throw failure;
    }
    return this.activeRow(songId).song;
  }

  async createSong(input: CreateSongInput): Promise<RemoteSong> {
    const call: RemoteCall = {
      method: 'create',
      songId: input.id,
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      title: input.title,
    };
    this.calls.push(call);
    await this.gate('create', call);
    const failure = this.take('create');
    if (failure !== null) {
      throw failure;
    }
    const existing = this.rows.get(input.id);
    if (existing !== undefined && !existing.tombstoned) {
      throw new ApiError(409, 'song_exists', 'song already exists');
    }
    const now = this.clock.next();
    const song: RemoteSong = {
      id: input.id,
      accountId: 'acct-test',
      title: input.title,
      // Explicit slug wins (FR-1.2.5 edit riding the create); the
      // mock-style derivation stands in for the server's auto-derive.
      slug: input.slug ?? input.id.slice(0, 8),
      artist: input.artist ?? null,
      album: input.album ?? null,
      // Comments/copyright lane: create-on-use — absent = no record
      // value (the server stores its NULL default, same as artist).
      comments: input.comments ?? null,
      copyright: input.copyright ?? null,
      // Library-tags lane: create-on-use — absent = untagged (the
      // server stores its empty default).
      tags: input.tags ?? [],
      version: 1,
      document: input.document,
      createdAt: now,
      updatedAt: now,
    };
    this.rows.set(input.id, { song, tombstoned: false });
    return song;
  }

  async updateSong(
    songId: string,
    input: UpdateSongInput,
  ): Promise<RemoteSong> {
    const call: RemoteCall = {
      method: 'update',
      songId,
      version: input.version,
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      title: input.title,
    };
    this.calls.push(call);
    await this.gate('update', call);
    const failure = this.take('update');
    if (failure !== null) {
      throw failure;
    }
    const row = this.activeRow(songId);
    if (input.version !== row.song.version) {
      throw new ApiError(
        409,
        'stale_version',
        `server version is ${row.song.version}, your write targeted ${input.version}`,
      );
    }
    const song: RemoteSong = {
      ...row.song,
      title: input.title,
      document: input.document,
      artist: input.artist ?? row.song.artist,
      album: input.album ?? row.song.album,
      // Comments/copyright lane: PRESENT-but-null CLEARS (the real
      // backend's array_key_exists posture — songs-tests.sh §update
      // pins it); absent keeps the row's value. (The artist line's
      // `??` conflates null with absent — a pre-existing fake
      // imprecision outside this lane; the header fields get the
      // honest posture.)
      comments:
        input.comments !== undefined ? input.comments : row.song.comments,
      copyright:
        input.copyright !== undefined ? input.copyright : row.song.copyright,
      // Library-tags lane: absent keeps the row's tags (SongService
      // persistUpdate); an explicit [] clears.
      tags: input.tags ?? row.song.tags,
      // Absent slug keeps the row's current one (SongService
      // persistUpdate); a present slug replaces it.
      slug: input.slug ?? row.song.slug,
      version: row.song.version + 1,
      updatedAt: this.clock.next(),
    };
    this.rows.set(songId, { song, tombstoned: false });
    return song;
  }

  async deleteSong(songId: string): Promise<void> {
    const call: RemoteCall = { method: 'delete', songId };
    this.calls.push(call);
    await this.gate('delete', call);
    const failure = this.take('delete');
    if (failure !== null) {
      throw failure;
    }
    const row = this.activeRow(songId);
    const song: RemoteSong = {
      ...row.song,
      version: row.song.version + 1,
      updatedAt: this.clock.next(),
      deletedAt: this.clock.next(),
    };
    this.rows.set(songId, { song, tombstoned: true });
  }

  /** Tombstone a seeded song directly (another device deleted it). */
  tombstone(songId: string): void {
    const row = this.rows.get(songId);
    if (row === undefined) {
      return;
    }
    const stamp = this.clock.next();
    this.rows.set(songId, {
      song: {
        ...row.song,
        version: row.song.version + 1,
        updatedAt: stamp,
        deletedAt: stamp,
      },
      tombstoned: true,
    });
  }

  private toListItem(song: RemoteSong, deletedAt?: string): RemoteSongListItem {
    return {
      id: song.id,
      title: song.title,
      artist: song.artist,
      updatedAt: song.updatedAt,
      version: song.version,
      ...(deletedAt !== undefined ? { deletedAt } : {}),
    };
  }
}

/** localStorage fake with a quota-failure hook (SR-2 degradation). */
export class FakeStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  /** When true, the next setItem throws QuotaExceededError. */
  failNextSetWithQuota = false;

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failNextSetWithQuota) {
      this.failNextSetWithQuota = false;
      const error = new Error('quota exceeded');
      error.name = 'QuotaExceededError';
      throw error;
    }
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  /** Test inspection: the raw stored value. */
  raw(key: string): string | null {
    return this.map.get(key) ?? null;
  }
}

export function networkError(): NetworkError {
  return new NetworkError(new Error('offline'));
}

export function apiError(
  status: number,
  code: string,
  retryAfterMs?: number,
): ApiError {
  return new ApiError(status, code, `${code} (test)`, retryAfterMs);
}

export function probeResult(
  kind: SessionProbeResult['kind'],
  account?: ProbedAccount,
): () => Promise<SessionProbeResult> {
  return async () => {
    if (kind === 'authenticated' && account !== undefined) {
      return { kind, account };
    }
    if (kind === 'unreachable') {
      return { kind, error: networkError() };
    }
    return { kind: 'anonymous' };
  };
}

export const TEST_ACCOUNT: ProbedAccount = {
  id: 'acct-test',
  username: 'sync-tester',
  email: 'sync-tester@example.com',
  displayName: 'Sync Tester',
};

export function songFixture(
  id: string,
  overrides: Partial<RemoteSong> = {},
): RemoteSong {
  const now = '2026-01-01T00:00:00.000Z';
  return {
    id,
    accountId: 'acct-test',
    title: `Song ${id.slice(0, 4)}`,
    slug: id.slice(0, 8),
    artist: null,
    album: null,
    comments: null,
    copyright: null,
    tags: [],
    version: 1,
    document: testDocument(),
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

export const UUID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const UUID_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const UUID_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
