/**
 * SyncingRepository (P2.4; SR-1 composition; 02 §Sync model;
 * 03 SY-1..7 + SR-2..5).
 *
 * The app-layer composition of {@link RemoteSongRepository} (API,
 * primary), the IDB {@link SongCache} (local read path, Q5 cache-all)
 * and the outbox (whole-document snapshots, 03 Q6). Nothing in here
 * touches fetch or IndexedDB directly — SR-1 keeps both inside
 * src/app/storage/; this module orchestrates.
 *
 * Lifecycle:
 *   boot()    — restore the localStorage outbox mirror (SR-2: before
 *               any drain), read the session shadow, probe
 *               /api/auth/me, reconcile, arm the SR-3 drain
 *               triggers, then sync if online.
 *   writeSong — the autosave feed. Session active → SR-2
 *               transactional cache+outbox write; logged out →
 *               cache-only (P1 local-only mode preserved; 05 F1).
 *   requestSync — single-flight drain-then-pull on every trigger
 *               (online / focus / visibility / tick — SR-3).
 *
 * Drain semantics (SY-1/SY-7):
 *   - entries drain in autoIncrement (enqueue) order; per-song
 *     serialization is inherent to the sequential loop;
 *   - each PUT carries the client's CURRENT known version (re-stamped
 *     from the cache record at drain time — whole-document snapshots
 *     mean a later entry supersedes earlier ones, and re-stamping is
 *     what keeps a multi-entry drain from 409-ing against ITSELF);
 *   - drain-stamp race guard: a commit can land BETWEEN the network
 *     call and the stamp — the stamp RE-LOADS the record and, if the
 *     pushed state no longer matches, keeps the FRESH document +
 *     server metadata and HOLDS the entry for the next pass (never
 *     clobber a mid-window edit with the stale pre-PUT snapshot);
 *   - 401 → drain PAUSED, sessionExpired, outbox untouched (SY-7);
 *   - permanent 4xx → the op is quarantined (flag on the entry) so
 *     the in-order queue keeps flowing; a quarantined `create` HOLDS
 *     the song's later ops; discard/re-queue are explicit user
 *     actions (SY-7);
 *   - 404 → the op is dropped and the song evicted (SY-4 — a
 *     tombstoned song never resurrects); eviction drops the song's
 *     outbox entries and surfaces the "N unsynced edits discarded"
 *     note (SHOULD-toast, wired via onEvicted);
 *   - 429 / 5xx / network → retry on the next trigger (SY-7).
 *
 * Conflict semantics (SY-2): a 409 stale_version marks the song
 * `conflicted` (cache flag — survives reloads), holds its remaining
 * ops, and surfaces the two resolutions. "Keep server" discards the
 * song's outbox entries and refetches; "overwrite" re-stamps the
 * local document with the server's current version and re-PUTs (a
 * fresh 409 re-prompts). No silent resolution, ever.
 *
 * Delta pull (SY-3): on login and on every drain trigger, fetch the
 * list delta by the per-device marker (inclusive `>=` boundary —
 * boundary songs re-deliver and the apply is idempotent). Remote
 * changes apply to songs NOT dirty in the outbox (the dirty-skip);
 * tombstones evict even when dirty (SY-4). The marker advances to
 * the max `updatedAt` returned; an empty delta keeps the old marker.
 */

import { ApiError, NetworkError, type ProbedAccount } from '../storage/api';
import type {
  MirrorRecord,
  MirrorStore,
  OutboxEntry,
  OutboxEntryInput,
  OutboxOp,
  OutboxPayload,
  OutboxStore,
} from '../storage/outbox';
import { isQuotaError, restoreOutboxMirror } from '../storage/outbox';
import type {
  RemoteSong,
  RemoteSongListItem,
  RemoteSongRepository,
} from '../storage/remoteRepository';
import type { SessionStore } from '../storage/sessionStore';
import { toStoredSession } from '../storage/sessionStore';
import type { CachedSongRecord, SongCache } from '../storage/songCache';
import type { SyncWrites } from '../storage/syncWrites';
import type { SessionProbeResult } from '../storage/api';
import { songTagsEqual } from '../library/tags';
import type { DrainTriggerOptions, DrainTriggerTargets } from './drainTriggers';
import { armDrainTriggers } from './drainTriggers';
import { deriveSyncStatus, type SyncStatusView } from './syncStatus';

/** 03 SY-1: song ids are client-generated UUIDs (the server's
 *  UUID_PATTERN). Non-UUID ids (the P1 seed song, for instance) are
 *  LOCAL-ONLY by contract: they can never POST (id validation) nor
 *  PUT (no server counterpart). Judgment call, documented: their
 *  edits stay on the device; the sync status counts outbox entries,
 *  which these songs never enter. */
const UUID_SONG_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isSyncableSongId(songId: string): boolean {
  return UUID_SONG_ID_PATTERN.test(songId);
}

/** SY-4 eviction note ("X was deleted on another device; N
 *  unsynced edits discarded" — the SHOULD-toast). */
export interface EvictionNote {
  readonly songId: string;
  readonly title: string;
  /** Outbox entries dropped with the song (0 = nothing was pending). */
  readonly discardedOps: number;
  readonly at: number;
}

export interface ConflictedSongView {
  readonly songId: string;
  readonly title: string;
}

export interface QuarantinedOpView {
  readonly key: number;
  readonly songId: string;
  readonly title: string;
  readonly op: OutboxOp;
  readonly code?: string;
}

export type ConflictResolutionResult =
  | {
      readonly ok: true;
      readonly resolution: 'keep-server' | 'overwrite' | 'evicted';
      readonly discardedOps: number;
    }
  | {
      readonly ok: false;
      readonly reason:
        'not-conflicted' | 'session-expired' | 'unreachable' | 'stale-again';
    };

export type QuarantineDiscardResult =
  | { readonly ok: true; readonly songId: string; readonly droppedOps: number }
  | { readonly ok: false; readonly reason: 'not-found' };

export interface SignOutResult {
  /** SR-5: the outbox was not empty and the user did not confirm
   *  discarding — logout must not proceed. */
  readonly blocked: boolean;
  readonly pendingCount: number;
}

export interface SyncingRepositoryDeps {
  readonly remote: RemoteSongRepository;
  readonly cache: SongCache;
  readonly outbox: OutboxStore;
  readonly mirror: MirrorStore;
  readonly sessionStore: SessionStore;
  readonly writes: SyncWrites;
  readonly probeSession: () => Promise<SessionProbeResult>;
  readonly isOnline: () => boolean;
  readonly publishStatus: (view: SyncStatusView) => void;
  readonly now?: () => number;
  /** SY-7: session expired — the app prompts re-login (the P2.5
   *  account UI wires the actual prompt; the status bar carries the
   *  state meanwhile). */
  readonly onSessionExpired?: () => void;
  /** SY-4: eviction note surfacing (toast). */
  readonly onEvicted?: (note: EvictionNote) => void;
  /** SR-2/NFR-6: the mirror hit QuotaExceededError — one-time
   *  warning in the status UI. */
  readonly onMirrorDegraded?: () => void;
  /** 02 §Sync model: navigator.storage.persist() after login. */
  readonly persistStorage?: () => void;
  /** Trigger targets (window/document in the browser). Absent →
   *  triggers stay unarmed (unit tests drive requestSync directly). */
  readonly triggerTargets?: DrainTriggerTargets;
  readonly triggerOptions?: DrainTriggerOptions;
}

type DrainOutcome = 'done' | 'blocked' | 'retry';

type EntryOutcome =
  | { readonly kind: 'done' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'quarantined' }
  | { readonly kind: 'blocked' }
  | { readonly kind: 'retry' };

/** Best-available local state for an op: the cache record wins (it
 *  is written on EVERY commit), the entry's whole-document snapshot
 *  (03 Q6) is the durability fallback when the cache record was lost
 *  (NFR-6 iOS eviction — the mirror restored the entry, not the
 *  record). Version comes from the record only (the payload carries
 *  none); a version-0 update PUT 409s into the conflict path, which
 *  is exactly right. */
interface LocalState {
  readonly title: string;
  readonly document: CachedSongRecord['document'];
  readonly artist: string | null | undefined;
  readonly album: string | null | undefined;
  /** Comments/copyright lane (owner request): the record's header
   *  text when it carries the fields — rides the payload like every
   *  other song field (absent = "the server keeps its own", the
   *  artist/album posture). */
  readonly comments: string | null | undefined;
  readonly copyright: string | null | undefined;
  /** Library-tags lane (05 FR-1.2 amendment): the record's tags when
   *  it carries the field — rides the payload like every other song
   *  field (absent = "the server keeps its own", the artist/album
   *  posture). */
  readonly tags: readonly string[] | undefined;
  /** FR-1.2.5 (P2.9): the record's slug when it carries one —
   *  undefined = "no slug yet / keep the server's" (the drained
   *  request omits the field). */
  readonly slug: string | undefined;
  readonly version: number;
}

function localStateFromRecord(record: CachedSongRecord): LocalState {
  return {
    title: record.title,
    document: record.document,
    artist: record.artist,
    album: record.album,
    comments: record.comments,
    copyright: record.copyright,
    tags: record.tags,
    slug: record.slug,
    version: record.version ?? 0,
  };
}

function localStateFromEntry(entry: OutboxEntry): LocalState | null {
  if (entry.payload === null) {
    return null;
  }
  return {
    title: entry.payload.title,
    document: entry.payload.document,
    artist: entry.payload.artist,
    album: entry.payload.album,
    comments: entry.payload.comments,
    copyright: entry.payload.copyright,
    tags: entry.payload.tags,
    slug: entry.payload.slug,
    version: 0,
  };
}

function resolveLocalState(
  entry: OutboxEntry,
  record: CachedSongRecord | null,
): LocalState | null {
  return record !== null
    ? localStateFromRecord(record)
    : localStateFromEntry(entry);
}

/** Order-insensitive JSON for the pushed-vs-fresh document check:
 *  IDB clones can reshuffle object key order (same content,
 *  different stringify); ARRAY order is semantic (document order)
 *  and stays significant. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : 1))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
    return `{${entries.join(',')}}`;
  }
  if (value === undefined) {
    return 'null';
  }
  return JSON.stringify(value);
}

/** Does the cached record still match what the network call carried
 *  (title + metadata + whole document)? A mismatch at stamp time
 *  means a commit landed mid-window — see stampDrainResult. */
function localStatesMatch(
  pushed: LocalState,
  record: CachedSongRecord,
): boolean {
  return (
    pushed.title === record.title &&
    (pushed.artist ?? null) === (record.artist ?? null) &&
    (pushed.album ?? null) === (record.album ?? null) &&
    // Comments/copyright lane: the header text rides the same race
    // guard — a comments edit landing mid-PUT must HOLD the entry,
    // not get stamped over (null/undefined agree — "the record
    // carries no value", the artist posture).
    (pushed.comments ?? null) === (record.comments ?? null) &&
    (pushed.copyright ?? null) === (record.copyright ?? null) &&
    // Library-tags lane: tags ride the same race guard — a tag edit
    // landing mid-PUT must HOLD the entry, not get stamped over.
    songTagsEqual(pushed.tags, record.tags) &&
    // Slug rides the same race guard (P2.9 FR-1.2.5): a slug edit
    // landing mid-PUT must HOLD the entry, not get stamped over.
    (pushed.slug ?? null) === (record.slug ?? null) &&
    canonicalJson(pushed.document) === canonicalJson(record.document)
  );
}

/** The cache record after a server round trip (PULL / resolution
 *  refetch): the server's document, title and metadata replace the
 *  local ones — this is the "apply remote state" path. */
function toCachedRecord(
  song: RemoteSong,
  now: number,
  base?: CachedSongRecord,
): CachedSongRecord {
  return {
    id: song.id,
    title: song.title,
    document: song.document,
    updatedAt: now,
    accountId: song.accountId !== '' ? song.accountId : base?.accountId,
    version: song.version,
    artist: song.artist,
    album: song.album,
    // Comments/copyright lane: the server's values replace the local
    // ones (the pull/keep-server apply path — song.comments is
    // always defined on the wire; null = no record value, and the
    // export's sidecar fallback still speaks for legacy songs —
    // the 04 precedence ruling keeps sidecar-only fidelity alive
    // through pulls).
    comments: song.comments,
    copyright: song.copyright,
    // Library-tags lane: the server's tag list replaces the local one
    // (the pull/keep-server apply path — song.tags is always an array).
    tags: song.tags,
    slug: song.slug,
    serverUpdatedAt: song.updatedAt,
    conflicted: false,
  };
}

/** The cache record after a successful PUSH (drain stamp): METADATA
 *  only — version/timestamps/account/slug from the server's answer,
 *  the local document/title/artist/album KEPT. Judgment call with a
 *  reason: the push carried the cache's CURRENT document, but more
 *  commits can land between the PUT and the stamp — replacing the
 *  document with the server's echo (an OLDER snapshot of the same
 *  song) would silently regress the working copy. The document stays
 *  local until a PULL applies it (delta) or a resolution refetches
 *  it (keep-server). */
function stampAfterPush(
  record: CachedSongRecord,
  song: RemoteSong,
  now: number,
): CachedSongRecord {
  return {
    ...record,
    updatedAt: now,
    accountId: song.accountId !== '' ? song.accountId : record.accountId,
    version: song.version,
    slug: song.slug !== '' ? song.slug : record.slug,
    serverUpdatedAt: song.updatedAt,
    conflicted: false,
  };
}

function payloadFromState(state: LocalState): OutboxPayload {
  return {
    title: state.title,
    document: state.document,
    ...(state.artist !== undefined ? { artist: state.artist } : {}),
    ...(state.album !== undefined ? { album: state.album } : {}),
    ...(state.comments !== undefined ? { comments: state.comments } : {}),
    ...(state.copyright !== undefined ? { copyright: state.copyright } : {}),
    ...(state.tags !== undefined ? { tags: state.tags } : {}),
    ...(state.slug !== undefined ? { slug: state.slug } : {}),
  };
}

export function createSyncingRepository(
  deps: SyncingRepositoryDeps,
): SyncingRepository {
  const now = deps.now ?? (() => Date.now());

  // --- internal state (the status store mirrors this) -----------
  let sessionActive = false;
  let sessionExpired = false;
  let draining = false;
  let drainRequested = false;
  /** Drain depth (library batch-scale lane — the "Syncing k of N…"
   *  surface): entries consumed so far in THIS drain run + the run's
   *  discovered total (the pending count when the drain started,
   *  grown when a later pass finds freshly-enqueued work — a restore
   *  landing mid-drain). Reset per drain() call; published only
   *  while draining (deriveSyncStatus gates on it). */
  let drainDone = 0;
  let drainTotal = 0;
  let mirrorDegraded = false;
  /** 429 Retry-After suppression (02 error contract): epoch ms until
   *  which the drain phase is skipped. Reset on signIn/signOut. */
  let drainSuppressedUntil = 0;
  let disarmTriggers: (() => void) | null = null;
  /** SY-2 conflicted songs (ids). Hydrated from cache flags at
   *  boot; maintained in memory for status + panel rendering. */
  const conflictedSongIds = new Set<string>();

  async function refreshStatus(): Promise<void> {
    const entries = await deps.outbox.list();
    let pendingCount = 0;
    let quarantinedCount = 0;
    for (const entry of entries) {
      if (entry.quarantined) {
        quarantinedCount += 1;
      } else {
        pendingCount += 1;
      }
    }
    deps.publishStatus(
      deriveSyncStatus({
        sessionActive,
        sessionExpired,
        online: deps.isOnline(),
        draining,
        drainProgress: draining ? { done: drainDone, total: drainTotal } : null,
        pendingCount,
        quarantinedCount,
        conflictedCount: conflictedSongIds.size,
        mirrorDegraded,
      }),
    );
  }

  function armTriggerListeners(): void {
    if (disarmTriggers !== null || deps.triggerTargets === undefined) {
      return;
    }
    disarmTriggers = armDrainTriggers(
      () => {
        void repo.requestSync();
      },
      () => {
        void refreshStatus();
      },
      deps.triggerTargets,
      deps.triggerOptions,
    );
  }

  function disarmTriggerListeners(): void {
    disarmTriggers?.();
    disarmTriggers = null;
  }

  // --- mirror helpers (best-effort; SR-2) ------------------------

  function mirrorWrite(entry: OutboxEntry): void {
    const record: MirrorRecord = {
      key: entry.key,
      songId: entry.songId,
      op: entry.op,
      payload: entry.payload,
      createdAt: entry.createdAt,
    };
    try {
      deps.mirror.write(record);
    } catch (error) {
      // The IDB write already committed — the mirror never blocks an
      // edit (SR-2). Quota → degrade to IDB-only durability with the
      // one-time status warning; anything else → log and move on.
      // (Shared predicate: outbox.ts isQuotaError — ONE definition
      // of the quota family for the whole layer.)
      if (isQuotaError(error)) {
        if (!mirrorDegraded) {
          mirrorDegraded = true;
          deps.onMirrorDegraded?.();
          void refreshStatus();
        }
        // Already degraded: the one-time warning already fired —
        // repeated quota hits stay silent (no log spam per edit).
      } else {
        console.error('Outbox mirror write failed', error);
      }
    }
  }

  function mirrorPurge(key: number): void {
    try {
      deps.mirror.remove(key);
    } catch (error) {
      console.error('Outbox mirror purge failed', error);
    }
  }

  // --- eviction / entry dropping (SY-4) --------------------------

  /** Drops the song's outbox entries (mirror-purging each key FIRST
   *  — a crash between the two leaves IDB entries without mirrors,
   *  and IDB is authoritative, so nothing is lost) and returns
   *  their keys + the dropped count. */
  async function dropEntriesForSong(
    songId: string,
  ): Promise<{ keys: number[]; count: number }> {
    const entries = (await deps.outbox.list()).filter(
      (entry) => entry.songId === songId,
    );
    for (const entry of entries) {
      mirrorPurge(entry.key);
    }
    const count = await deps.outbox.removeForSong(songId);
    return { keys: entries.map((entry) => entry.key), count };
  }

  /** SY-4: evict the cached song + drop its outbox entries. A
   *  tombstoned song never resurrects from a stale cache; unsynced
   *  edits riding the entries are discarded WITH the song (the
   *  server copy is gone — resurrection is forbidden). The note
   *  fires only when edits were actually discarded (N > 0) — a
   *  clean song vanishing is normal library hygiene, not news. */
  async function evictSong(
    songId: string,
    options: { note: boolean },
  ): Promise<number> {
    const record = await deps.cache.loadSong(songId);
    const { count } = await dropEntriesForSong(songId);
    await deps.writes.commitSongEviction(songId);
    conflictedSongIds.delete(songId);
    if (options.note && count > 0) {
      deps.onEvicted?.({
        songId,
        title: record?.title ?? songId,
        discardedOps: count,
        at: now(),
      });
    }
    await refreshStatus();
    return count;
  }

  async function dropEntry(key: number): Promise<void> {
    mirrorPurge(key);
    await deps.outbox.remove(key);
  }

  /** Drain-stamp race guard (silent-data-loss fix): the record
   *  loaded BEFORE the network call can be STALE by stamp time —
   *  commits land on the editor's schedule and the PUT window is
   *  unbounded. Stamping the stale record would clobber the fresh
   *  edit in cache, and removing the entry would lose it outright
   *  (whole-document snapshots: an edit riding a pending create has
   *  NO entry of its own). So the stamp RE-LOADS the record: if the
   *  pushed state no longer matches, a commit landed mid-window —
   *  stamp the FRESH document with the server's metadata and HOLD
   *  the entry for the next pass (which re-pushes the fresh state at
   *  the server's version; a held create entry becomes that update
   *  via the delegation in processCreate).
   *  @returns true when the entry was consumed (nothing landed
   *    mid-window), false when the entry must stay queued. */
  async function stampDrainResult(
    entry: OutboxEntry,
    pushed: LocalState,
    song: RemoteSong,
  ): Promise<boolean> {
    const fresh = await deps.cache.loadSong(entry.songId);
    if (fresh === null) {
      // The record was lost mid-push (NFR-6 eviction — the mirror
      // restored the entry, not the record): the push succeeded, so
      // RESTORE the cached record from the server's answer.
      await deps.cache.saveSong(toCachedRecord(song, now()));
      return true;
    }
    if (!localStatesMatch(pushed, fresh)) {
      // Record-only write ON PURPOSE: commitDrainStamp would drop
      // the entry in the same transaction — the held entry IS the
      // no-loss guarantee. No atomicity gap: the entry is simply
      // not part of this write.
      await deps.cache.saveSong(stampAfterPush(fresh, song, now()));
      return false;
    }
    await deps.writes.commitDrainStamp(
      stampAfterPush(fresh, song, now()),
      entry.key,
    );
    return true;
  }

  // --- the drain (SY-1 / SY-7) -----------------------------------

  async function processEntry(entry: OutboxEntry): Promise<EntryOutcome> {
    switch (entry.op) {
      case 'create':
        return processCreate(entry);
      case 'update':
        return processUpdate(entry);
      case 'delete':
        return processDelete(entry);
    }
  }

  async function processCreate(entry: OutboxEntry): Promise<EntryOutcome> {
    const record = await deps.cache.loadSong(entry.songId);
    if ((record?.version ?? 0) > 0) {
      // The song already exists server-side (a previous pass's POST
      // landed; the entry stayed queued because a mid-window commit
      // made the pushed snapshot stale — see stampDrainResult). The
      // remaining work is exactly an update at the now-known
      // version, so the held create carries the fresh edit to the
      // server instead of dying in a bare song_exists recovery.
      return processUpdate(entry);
    }
    const state = resolveLocalState(entry, record);
    if (state === null) {
      // Nothing to push and no snapshot to fall back on — drop.
      await dropEntry(entry.key);
      return { kind: 'done' };
    }
    try {
      const song = await deps.remote.createSong({
        id: entry.songId,
        title: state.title,
        document: state.document,
        artist: state.artist,
        album: state.album,
        comments: state.comments,
        copyright: state.copyright,
        tags: state.tags,
        slug: state.slug,
      });
      const consumed = await stampDrainResult(entry, state, song);
      if (consumed) {
        mirrorPurge(entry.key);
        await deps.outbox.remove(entry.key);
      }
      await refreshStatus();
      return { kind: 'done' };
    } catch (error) {
      return drainErrorOutcome(error, entry, 'create');
    }
  }

  async function processUpdate(entry: OutboxEntry): Promise<EntryOutcome> {
    const record = await deps.cache.loadSong(entry.songId);
    const state = resolveLocalState(entry, record);
    if (state === null) {
      await dropEntry(entry.key);
      return { kind: 'done' };
    }
    try {
      const song = await deps.remote.updateSong(entry.songId, {
        version: state.version,
        title: state.title,
        document: state.document,
        artist: state.artist,
        album: state.album,
        comments: state.comments,
        copyright: state.copyright,
        tags: state.tags,
        slug: state.slug,
      });
      const consumed = await stampDrainResult(entry, state, song);
      if (consumed) {
        mirrorPurge(entry.key);
        await deps.outbox.remove(entry.key);
      }
      await refreshStatus();
      return { kind: 'done' };
    } catch (error) {
      return drainErrorOutcome(error, entry, 'update');
    }
  }

  async function processDelete(entry: OutboxEntry): Promise<EntryOutcome> {
    try {
      await deps.remote.deleteSong(entry.songId);
      // Tombstoned server-side: the local record goes with it (no
      // note — the user made this delete here, not another device).
      await evictSong(entry.songId, { note: false });
      return { kind: 'done' };
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        // Already tombstoned/unknown server-side (SY-4): drop the
        // op, evict, and note it if unsynced edits rode along.
        await evictSong(entry.songId, { note: true });
        return { kind: 'done' };
      }
      return drainErrorOutcome(error, entry, 'delete');
    }
  }

  /** Maps a drain failure onto the SY-7 policy. */
  async function drainErrorOutcome(
    error: unknown,
    entry: OutboxEntry,
    op: OutboxOp,
  ): Promise<EntryOutcome> {
    if (error instanceof NetworkError) {
      // 5xx/network: retry on the next drain trigger (SY-7). The
      // pending/syncing indicator covers the user view.
      return { kind: 'retry' };
    }
    if (error instanceof ApiError) {
      if (error.status === 401) {
        // SY-7: session expired mid-offline session — pause the
        // drain, preserve the outbox untouched, prompt re-login.
        sessionExpired = true;
        deps.onSessionExpired?.();
        await refreshStatus();
        return { kind: 'blocked' };
      }
      if (
        op === 'update' &&
        error.status === 409 &&
        error.code === 'stale_version'
      ) {
        // SY-2: conflict — mark, hold the song's remaining ops, and
        // let the UI offer the two resolutions.
        await markConflict(entry.songId);
        return { kind: 'conflict' };
      }
      if (
        op === 'create' &&
        error.status === 409 &&
        error.code === 'song_exists'
      ) {
        // "No realistic 409 path" (SY-1) — reached only by a
        // crashed re-drain (the POST landed, the entry removal did
        // not) or a UUID collision. Recovery: the id exists — stamp
        // the cache with the server's version and drop the create;
        // the song's edits ride its next update.
        return recoverExistingCreate(entry);
      }
      if (error.status === 404) {
        // SY-4: tombstoned/unknown id — drop the queued op.
        await evictSong(entry.songId, { note: true });
        return { kind: 'done' };
      }
      if (error.status === 429) {
        // Honor Retry-After (02 error contract): suppress the drain
        // until the server's window elapses. Without it, the 30 s
        // tick re-PUTs into the same window and re-429s (burning
        // rate budget + stretching the penalty). Entries stay queued
        // — the pending status carries the count (SY-7).
        if (error.retryAfterMs !== undefined) {
          drainSuppressedUntil = now() + error.retryAfterMs;
        }
        return { kind: 'retry' };
      }
      if (error.status >= 400 && error.status < 500) {
        // SY-7 permanent 4xx (song_limit_reached, document_too_large,
        // validation_error, ...): quarantine so the in-order queue
        // keeps flowing; surface in the status UI; the user discards
        // or resolves + re-queues explicitly.
        await deps.outbox.setQuarantined(entry, error.code);
        await refreshStatus();
        return { kind: 'quarantined' };
      }
    }
    // Unknown shape (5xx already covered by the ApiError range
    // checks above falling through): retry — never drop on a guess.
    return { kind: 'retry' };
  }

  async function recoverExistingCreate(
    entry: OutboxEntry,
  ): Promise<EntryOutcome> {
    try {
      const song = await deps.remote.getSong(entry.songId);
      const record = await deps.cache.loadSong(entry.songId);
      if (record !== null) {
        await deps.writes.commitDrainStamp(
          stampAfterPush(record, song, now()),
          entry.key,
        );
      }
      mirrorPurge(entry.key);
      await deps.outbox.remove(entry.key);
      await refreshStatus();
      return { kind: 'done' };
    } catch (inner) {
      if (inner instanceof ApiError) {
        if (inner.status === 401) {
          // SY-7 like every other 401 path — pause + prompt. (The
          // loop inconsistency this replaces: a bare 'retry' re-hit
          // the 401 on every trigger, never pausing or prompting.)
          sessionExpired = true;
          deps.onSessionExpired?.();
          await refreshStatus();
          return { kind: 'blocked' };
        }
        if (inner.status === 404) {
          await evictSong(entry.songId, { note: true });
          return { kind: 'done' };
        }
      }
      return { kind: 'retry' };
    }
  }

  async function markConflict(songId: string): Promise<void> {
    const record = await deps.cache.loadSong(songId);
    if (record !== null && !record.conflicted) {
      await deps.cache.saveSong({ ...record, conflicted: true });
    }
    conflictedSongIds.add(songId);
    await refreshStatus();
  }

  /** One drain pass over the queue. Returns the blocking outcome. */
  async function drain(): Promise<DrainOutcome> {
    let entries = await deps.outbox.list();
    const heldConflicted = new Set(conflictedSongIds);
    // Depth stamp (library batch-scale lane): the pending count when
    // THIS drain starts (the number the pill showed the user); the
    // per-pass max() below grows it when the re-list discovers work
    // enqueued mid-drain (a 200-song restore racing its own drain).
    drainDone = 0;
    drainTotal = entries.filter((entry) => !entry.quarantined).length;

    for (;;) {
      const quarantinedCreateSongs = new Set(
        entries
          .filter((entry) => entry.quarantined && entry.op === 'create')
          .map((entry) => entry.songId),
      );
      const runnable = entries.filter(
        (entry) =>
          !entry.quarantined &&
          // SY-7: a quarantined create HOLDS the song's later ops
          // (their 404 would come from the quarantine, not a
          // tombstone) — hold, never drop.
          !quarantinedCreateSongs.has(entry.songId) &&
          // SY-2: a conflicted song's remaining ops wait for the
          // user's resolution.
          !heldConflicted.has(entry.songId),
      );
      if (runnable.length === 0) {
        return 'done';
      }
      // The total covers everything the drain has scheduled so far
      // (the invariant drainDone <= drainTotal is what keeps
      // "Syncing k of N…" from ever reading "205 of 200").
      drainTotal = Math.max(drainTotal, drainDone + runnable.length);

      let progressed = false;
      for (const entry of runnable) {
        // Existence re-check: an earlier op in this pass may have
        // dropped this entry (eviction drops the whole song's
        // entries).
        const current = await deps.outbox.get(entry.key);
        if (current === null) {
          progressed = true;
          continue;
        }
        if (
          quarantinedCreateSongs.has(current.songId) ||
          heldConflicted.has(current.songId)
        ) {
          continue;
        }
        // Depth BEFORE the process call: the per-entry refreshStatus
        // inside the process functions publishes THIS entry's count
        // ("Syncing 1 of 3…" while entry 1 is in flight).
        drainDone += 1;
        const outcome = await processEntry(current);
        if (outcome.kind === 'blocked') {
          return 'blocked';
        }
        if (outcome.kind === 'retry') {
          return 'retry';
        }
        if (outcome.kind === 'conflict') {
          heldConflicted.add(current.songId);
        }
        if (outcome.kind === 'quarantined' && current.op === 'create') {
          // Hold the song's LATER ops for the rest of this pass: the
          // hold set above was computed before the quarantine
          // happened, and SY-7 says a quarantined create holds its
          // song's subsequent ops (their 404 would come from the
          // quarantine, not a tombstone).
          quarantinedCreateSongs.add(current.songId);
        }
        progressed = true;
      }
      if (!progressed) {
        // Everything runnable is held (quarantine/conflict) — the
        // drain is done what it can; resolution/trigger re-runs it.
        return 'done';
      }
      entries = await deps.outbox.list();
    }
  }

  // --- the delta pull (SY-3 / SY-4) -------------------------------

  async function pull(): Promise<void> {
    // Depth honesty: the pull phase is NOT a drain — the last drain's
    // counters must not ride the status text through it ("Syncing 3
    // of 3…" while pulling reads as a stuck drain). Reset: the plain
    // "Syncing…" owns the pull window; a second drain() re-stamps.
    drainDone = 0;
    drainTotal = 0;
    // Review round b29c478: PUBLISH the reset. Without it the last
    // drain stamp ("Syncing 1 of 1…") rides the WHOLE pull window —
    // draining stays true across drain-then-pull — and reads as a
    // stuck drain. The reset only took effect on the next publish,
    // which was the loop's finally: folklore without this line.
    await refreshStatus();
    if (!sessionActive || sessionExpired) {
      return;
    }
    const marker = await deps.cache.loadSyncMarker();
    let items: RemoteSongListItem[];
    try {
      // Inclusive >= boundary (02 §Backend): boundary song(s) may
      // re-deliver; the apply is idempotent (whole-document
      // snapshots, dirty-skip, idempotent eviction).
      items =
        marker !== null
          ? await deps.remote.listDeltaSince(marker)
          : await deps.remote.listSongs();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired = true;
        deps.onSessionExpired?.();
        await refreshStatus();
      }
      // Network/5xx/other: the next trigger retries; the marker is
      // NOT advanced on a failed pull.
      return;
    }

    const dirtySongIds = new Set(
      (await deps.outbox.list()).map((entry) => entry.songId),
    );
    let newestMarker = marker;

    for (const item of items) {
      if (newestMarker === null || item.updatedAt > newestMarker) {
        newestMarker = item.updatedAt;
      }
      if (item.deletedAt !== undefined) {
        // SY-4: tombstones evict EVEN WHEN DIRTY — the song is gone
        // server-side; resurrection is forbidden.
        await evictSong(item.id, { note: true });
        continue;
      }
      if (dirtySongIds.has(item.id)) {
        // SY-3 dirty-skip: unsynced local edits protect the cached
        // song; the push path (or the conflict UX) owns it.
        continue;
      }
      try {
        const song = await deps.remote.getSong(item.id);
        await deps.cache.saveSong(toCachedRecord(song, now()));
        conflictedSongIds.delete(item.id);
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.status === 401) {
            sessionExpired = true;
            deps.onSessionExpired?.();
            await refreshStatus();
            return;
          }
          if (error.status === 404) {
            // Tombstoned between the list and the get — evict.
            await evictSong(item.id, { note: true });
            continue;
          }
        }
        // Network/5xx: abort the pull (marker stays); retry next
        // trigger. Partial applies are fine — the pull is idempotent.
        return;
      }
    }

    if (items.length > 0 && newestMarker !== null) {
      await deps.cache.saveSyncMarker(newestMarker);
    }
    // Empty delta on a first login keeps the marker null → the next
    // login fetches full again (02 §Sync model: "stores the current
    // max updatedAt" — an empty library has no max).
    await refreshStatus();
  }

  // --- the public surface -----------------------------------------

  const repo: SyncingRepository = {
    async boot(): Promise<void> {
      // SR-4 posture: the cache is disposable — a storage hiccup
      // must never wedge the app (main.tsx fires boot() fire-and-
      // forget; an unhandled rejection here would be silent noise).
      try {
        // SR-2: restore mirrored entries missing from IDB BEFORE any
        // drain runs.
        const restored = await restoreOutboxMirror(deps.mirror, deps.outbox);
        if (restored.length > 0) {
          console.info(
            `Outbox mirror restore: ${restored.length} entries recovered`,
          );
        }

        // Session shadow: was this device signed in at the end of the
        // last session? (Offline boot keeps cached content usable —
        // 02 §PWA.)
        const stored = await deps.sessionStore.read();
        if (stored !== null) {
          sessionActive = true;
          await hydrateConflictState();
        }

        const probe = await deps.probeSession();
        if (probe.kind === 'authenticated') {
          sessionExpired = false;
          sessionActive = true;
          await deps.sessionStore.save(
            toStoredSession(probe.account, stored?.rememberMe ?? false, now()),
          );
          await hydrateConflictState();
          deps.persistStorage?.();
        } else if (probe.kind === 'anonymous') {
          if (sessionActive) {
            // SY-7: the session died during the offline window —
            // pause the drain, keep the outbox, prompt re-login.
            sessionExpired = true;
            deps.onSessionExpired?.();
          }
          // else: never signed in (or signed out) — P1 local-only.
        }
        // 'unreachable': keep the shadow state; the offline posture
        // covers it (drain/pull attempts degrade to retry).

        // Arm the drain triggers for ANY active session — including
        // the unreachable-probe boot (an offline reload keeps the
        // session shadow; WITHOUT arming here, the reconnect's
        // `online` event would have no listener and the outbox would
        // sit until the next focus/tick — e2e-caught bug).
        if (sessionActive) {
          armTriggerListeners();
        }

        await refreshStatus();

        if (sessionActive && !sessionExpired && deps.isOnline()) {
          // Awaited inside boot() so tests can observe the first sync
          // deterministically; main.tsx fires boot() after render and
          // never blocks the shell on it (`void repo.boot()`).
          await repo.requestSync();
        }
      } catch (error) {
        console.error('Sync boot failed — continuing without sync', error);
        await refreshStatus().catch(() => undefined);
      }
    },
    async signIn(
      account: ProbedAccount & { rememberMe?: boolean },
    ): Promise<void> {
      await deps.sessionStore.save(
        toStoredSession(account, account.rememberMe ?? false, now()),
      );
      deps.persistStorage?.();
      sessionActive = true;
      sessionExpired = false;
      drainSuppressedUntil = 0; // a fresh session earns a fresh budget
      await hydrateConflictState();
      armTriggerListeners();
      await refreshStatus();
      await repo.requestSync();
    },

    async signOut(options: {
      discardUnsynced?: boolean;
    }): Promise<SignOutResult> {
      const entries = await deps.outbox.list();
      if (entries.length > 0 && options.discardUnsynced !== true) {
        // SR-5: logout is blocked until the outbox drains, unless
        // the user explicitly confirms discarding (the confirmation
        // copy names the count — the P2.5 UI owns the dialog).
        return { blocked: true, pendingCount: entries.length };
      }
      disarmTriggerListeners();
      deps.mirror.clear();
      for (const entry of entries) {
        await deps.outbox.remove(entry.key);
      }
      await deps.cache.purgeSongs();
      await deps.cache.clearSyncMarker();
      await deps.sessionStore.clear();
      sessionActive = false;
      sessionExpired = false;
      mirrorDegraded = false;
      drainSuppressedUntil = 0;
      conflictedSongIds.clear();
      await refreshStatus();
      return { blocked: false, pendingCount: entries.length };
    },

    async writeSong(record: CachedSongRecord): Promise<void> {
      if (!sessionActive) {
        // Account-gated (05 F1.1.4 / task): no session → P1
        // local-only mode — cache-only writes, no outbox, no sync.
        await deps.cache.saveSong(record);
        return;
      }
      if (!isSyncableSongId(record.id)) {
        // Local-only song (the P1 seed id is deliberately not a
        // UUID): it can never reach the server — see the pattern
        // doc above. Cache-only, by contract.
        await deps.cache.saveSong(record);
        return;
      }

      const existing = await deps.cache.loadSong(record.id);
      // Server fields ride along (the autosave record carries only
      // the editor's view); version 0/absent → the first sync write
      // is a `create` (SY-6 — including adopted local-only songs
      // created while logged out: the create happens while signed
      // in, and the id is a client UUID like any other).
      //
      // P2.9 library writes carry explicit artist/album/slug (rename,
      // FR-1.2.5 slug edit) and tags (library-tags lane) — those WIN
      // over the cached values. Artist lane (05 FR-1.2 amendment):
      // the editor state OWNS the working song's artist too (the
      // settings dialog routes through editorStore.setSongArtist), so
      // the autosave record ALWAYS carries the artist field and the
      // debounce path is its source of truth — the
      // single-source-of-truth rule, same as songTitle and tags.
      // ALBUM/SLUG remain editor-external (`undefined` from the
      // autosave feed), so the debounce path keeps falling through to
      // the server-blessed values for them.
      // Comments/copyright lane (owner request): the editor state
      // OWNS the working song's header text too (the settings dialog
      // routes through editorStore.setSongComments/setSongCopyright),
      // so the autosave record ALWAYS carries the fields and the
      // debounce path is its source of truth — same rule as songArtist.
      // Import writes carry them for non-working songs (the file's
      // header text graduates onto the RECORD — 04 precedence
      // ruling).
      const merged: CachedSongRecord = {
        ...record,
        accountId: existing?.accountId,
        version: existing?.version ?? 0,
        artist: record.artist !== undefined ? record.artist : existing?.artist,
        album: record.album !== undefined ? record.album : existing?.album,
        // Comments/copyright lane: the merge rule verbatim — a write
        // that carries the field WINS (the editor feed / the import
        // feed); a write that omits it keeps the cached values.
        comments:
          record.comments !== undefined ? record.comments : existing?.comments,
        copyright:
          record.copyright !== undefined
            ? record.copyright
            : existing?.copyright,
        // Library-tags lane: the autosave feed carries the editor's
        // CURRENT tag list (the record always has the field for the
        // working song); a library write that omits it keeps the
        // cached values — the artist/album merge rule, verbatim.
        tags: record.tags !== undefined ? record.tags : existing?.tags,
        slug: record.slug !== undefined ? record.slug : existing?.slug,
        serverUpdatedAt: existing?.serverUpdatedAt,
        conflicted: existing?.conflicted ?? false,
      };

      // Whole-document snapshots (03 Q6) + drain-time cache reads:
      // a song with a PENDING create needs no further entries — the
      // drain pushes the cache's CURRENT state through the create
      // entry, so later commits only refresh the cache. (A
      // quarantined create counts too: its re-queue re-snapshots
      // from cache — SY-7 — and its discard drops the song behind
      // explicit confirmation.)
      const pending = await deps.outbox.list();
      const hasPendingCreate = pending.some(
        (entry) => entry.songId === record.id && entry.op === 'create',
      );
      if (hasPendingCreate) {
        await deps.cache.saveSong(merged);
        await refreshStatus();
        return;
      }

      const op: OutboxOp = (existing?.version ?? 0) === 0 ? 'create' : 'update';
      const state = localStateFromRecord(merged);
      const entry: OutboxEntryInput = {
        songId: record.id,
        op,
        payload: payloadFromState(state),
        createdAt: now(),
      };
      // SR-2: cached song + outbox entry in ONE transaction.
      const key = await deps.writes.commitLocalEdit(merged, entry);
      mirrorWrite({ ...entry, key, quarantined: false });
      await refreshStatus();
    },

    async requestSongDelete(songId: string): Promise<void> {
      if (!sessionActive || !isSyncableSongId(songId)) {
        // Local-only delete (no session, or a song that can never
        // sync): the record simply goes.
        await deps.cache.deleteSong(songId);
        return;
      }
      const entry: OutboxEntryInput = {
        songId,
        op: 'delete',
        // 03: delete ops carry no payload — the server tombstones
        // by songId.
        payload: null,
        createdAt: now(),
      };
      const key = await deps.writes.commitLocalDelete(songId, entry);
      mirrorWrite({ ...entry, key, quarantined: false });
      await refreshStatus();
    },

    async loadWorkingSong(songId: string): Promise<CachedSongRecord | null> {
      // Cache-first (Q5: cache all of a user's songs); the server
      // fills the gap only when a session is active and the network
      // is there.
      const cached = await deps.cache.loadSong(songId);
      if (cached !== null) {
        return cached;
      }
      if (!sessionActive || !isSyncableSongId(songId) || !deps.isOnline()) {
        return null;
      }
      try {
        const song = await deps.remote.getSong(songId);
        const record = toCachedRecord(song, now());
        await deps.cache.saveSong(record);
        return record;
      } catch (error) {
        // SR-4 posture: the cache is disposable; a failed fetch
        // degrades to "no record" (the caller falls back to seed).
        console.error('Working-song fetch failed', error);
        return null;
      }
    },

    async requestSync(): Promise<void> {
      // Triggers fire-and-forget (void requestSync()); an unexpected
      // storage/IDB failure must surface as a log line, never an
      // unhandled rejection. The SY-7 error classes
      // (401/404/409/429/5xx/network) are handled inside drain/
      // pull — anything reaching here is not contract traffic.
      try {
        if (!sessionActive || sessionExpired) {
          await refreshStatus();
          return;
        }
        if (draining) {
          // Single-flight: a trigger landing mid-drain coalesces into
          // one more pass after the current one (storm-proofing the
          // online+focus+tick pile-up).
          drainRequested = true;
          return;
        }
        draining = true;
        // Depth counters reset per run (drain() re-stamps the total
        // from its first listing; the opening refresh publishes the
        // plain "Syncing…" until then — total 0).
        drainDone = 0;
        drainTotal = 0;
        await refreshStatus();
        try {
          for (;;) {
            // Drain first (push local intent), THEN pull (refresh
            // from the server). Order matters: a dirty song's push
            // must not race its own pull-apply. Retry-After
            // suppression (429) skips the drain phase until the
            // server's window elapses — the pull (reads, a different
            // budget) keeps running, and the tick re-checks.
            if (now() >= drainSuppressedUntil) {
              const outcome = await drain();
              if (outcome === 'blocked') {
                break; // SY-7: session expired — everything pauses.
              }
            }
            if (deps.isOnline()) {
              await pull();
            }
            if (!drainRequested) {
              break;
            }
            // A trigger landed mid-sync: consume the coalesced
            // request and run one more pass. (Consuming here — not at
            // the top of the loop — is what keeps a trigger arriving
            // during the opening awaits from being swallowed.)
            drainRequested = false;
          }
        } finally {
          draining = false;
          await refreshStatus();
        }
      } catch (error) {
        console.error('Sync run failed', error);
        await refreshStatus().catch(() => undefined);
      }
    },

    async resolveConflict(
      songId: string,
      resolution: 'keep-server' | 'overwrite',
    ): Promise<ConflictResolutionResult> {
      if (!conflictedSongIds.has(songId)) {
        return { ok: false, reason: 'not-conflicted' };
      }
      // Both resolutions need the server's current state (SY-2:
      // overwrite re-stamps with the server's CURRENT version).
      let song: RemoteSong;
      try {
        song = await deps.remote.getSong(songId);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          // Gone server-side mid-conflict — evict (SY-4).
          await evictSong(songId, { note: true });
          return { ok: true, resolution: 'evicted', discardedOps: 0 };
        }
        if (error instanceof ApiError && error.status === 401) {
          sessionExpired = true;
          deps.onSessionExpired?.();
          await refreshStatus();
          return { ok: false, reason: 'session-expired' };
        }
        // Offline/unreachable: the conflict stays flagged — the
        // user resolves it when the network is back. No silent
        // resolution, in either direction.
        return { ok: false, reason: 'unreachable' };
      }

      const record = await deps.cache.loadSong(songId);

      if (resolution === 'keep-server') {
        // Discard the local outbox for the song + refetch (task
        // wording: "keep server = discard local + refetch").
        await deps.writes.commitServerRecord(
          toCachedRecord(song, now(), record ?? undefined),
        );
        const { count } = await dropEntriesForSong(songId);
        conflictedSongIds.delete(songId);
        await refreshStatus();
        return { ok: true, resolution: 'keep-server', discardedOps: count };
      }

      // Overwrite: re-stamp the local document with the server's
      // current version and re-PUT (02 §Sync model).
      const localState = resolveLocalState(
        await latestEntryForSong(songId),
        record,
      );
      if (localState === null) {
        // No local state anywhere (cache gone, no snapshot) — the
        // only honest resolution left is the server's.
        await deps.writes.commitServerRecord(
          toCachedRecord(song, now(), record ?? undefined),
        );
        const { count } = await dropEntriesForSong(songId);
        conflictedSongIds.delete(songId);
        await refreshStatus();
        return { ok: true, resolution: 'keep-server', discardedOps: count };
      }
      try {
        const updated = await deps.remote.updateSong(songId, {
          version: song.version,
          title: localState.title,
          document: localState.document,
          artist: localState.artist,
          album: localState.album,
          comments: localState.comments,
          copyright: localState.copyright,
          tags: localState.tags,
        });
        // The re-PUT carried the song's FULL latest state, so the
        // whole song's queue (held entries included) is superseded:
        // stamp the cache, then drop every entry for the song.
        if (record !== null) {
          await deps.writes.commitServerRecord(
            stampAfterPush(record, updated, now()),
          );
        }
        const { count } = await dropEntriesForSong(songId);
        conflictedSongIds.delete(songId);
        await refreshStatus();
        return { ok: true, resolution: 'overwrite', discardedOps: count };
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.status === 409) {
            // SY-2: "a fresh 409 re-prompts" — the song stays
            // conflicted; the UI offers the choice again.
            await refreshStatus();
            return { ok: false, reason: 'stale-again' };
          }
          if (error.status === 404) {
            await evictSong(songId, { note: true });
            return { ok: true, resolution: 'evicted', discardedOps: 0 };
          }
          if (error.status === 401) {
            sessionExpired = true;
            deps.onSessionExpired?.();
            await refreshStatus();
            return { ok: false, reason: 'session-expired' };
          }
        }
        return { ok: false, reason: 'unreachable' };
      }
    },

    async getQuarantinedOps(): Promise<QuarantinedOpView[]> {
      const entries = await deps.outbox.list();
      const views: QuarantinedOpView[] = [];
      for (const entry of entries) {
        if (!entry.quarantined) {
          continue;
        }
        const record = await deps.cache.loadSong(entry.songId);
        views.push({
          key: entry.key,
          songId: entry.songId,
          title: record?.title ?? entry.songId,
          op: entry.op,
          ...(entry.quarantineCode !== undefined
            ? { code: entry.quarantineCode }
            : {}),
        });
      }
      return views;
    },

    async getConflictedSongs(): Promise<ConflictedSongView[]> {
      const views: ConflictedSongView[] = [];
      for (const songId of conflictedSongIds) {
        const record = await deps.cache.loadSong(songId);
        views.push({ songId, title: record?.title ?? songId });
      }
      return views;
    },

    async getPendingChangeCount(): Promise<number> {
      const entries = await deps.outbox.list();
      return entries.length;
    },

    async discardQuarantinedOp(key: number): Promise<QuarantineDiscardResult> {
      const entry = await deps.outbox.get(key);
      if (entry === null) {
        return { ok: false, reason: 'not-found' };
      }
      if (entry.op === 'create') {
        // SY-7: discarding a quarantined create drops the held ops
        // behind it (the caller's confirmation names the song +
        // count — getHeldOpCountForSong feeds the copy).
        const songId = entry.songId;
        const { count } = await dropEntriesForSong(songId);
        await refreshStatus();
        return { ok: true, songId, droppedOps: count };
      }
      await dropEntry(key);
      await refreshStatus();
      return { ok: true, songId: entry.songId, droppedOps: 1 };
    },

    async requeueQuarantinedOp(key: number): Promise<boolean> {
      const entry = await deps.outbox.get(key);
      if (entry === null) {
        return false;
      }
      let payload = entry.payload;
      if (entry.op === 'create') {
        // SY-7: re-queuing a create re-snapshots the song's current
        // cache state (edits survive).
        const record = await deps.cache.loadSong(entry.songId);
        if (record !== null) {
          payload = payloadFromState(localStateFromRecord(record));
        }
      }
      await deps.outbox.clearQuarantine(entry, payload);
      await refreshStatus();
      return true;
    },

    async getHeldOpCountForSong(songId: string): Promise<number> {
      const entries = await deps.outbox.list();
      return entries.filter((entry) => entry.songId === songId).length;
    },

    dispose(): void {
      disarmTriggerListeners();
    },
  };

  async function hydrateConflictState(): Promise<void> {
    conflictedSongIds.clear();
    const records = await deps.cache.listSongs();
    for (const record of records) {
      if (record.conflicted) {
        conflictedSongIds.add(record.id);
      }
    }
  }

  async function latestEntryForSong(songId: string): Promise<OutboxEntry> {
    const entries = (await deps.outbox.list()).filter(
      (entry) => entry.songId === songId,
    );
    // Whole-document snapshots (Q6): the highest key is the latest
    // state. The cache record normally wins anyway (resolveLocalState).
    return entries.length > 0
      ? entries.reduce((latest, entry) =>
          entry.key > latest.key ? entry : latest,
        )
      : {
          key: -1,
          songId,
          op: 'update',
          payload: null,
          createdAt: now(),
          quarantined: false,
        };
  }

  return repo;
}

export interface SyncingRepository {
  boot(): Promise<void>;
  signIn(account: ProbedAccount & { rememberMe?: boolean }): Promise<void>;
  signOut(options: { discardUnsynced?: boolean }): Promise<SignOutResult>;
  /** The sync write feed: SR-3 debounce commits (P2.4) AND the P2.9
   *  library mutations (new song, rename, duplicate, slug edit) land
   *  here — same create/update decision, same SR-2 transaction, same
   *  drain. */
  writeSong(record: CachedSongRecord): Promise<void>;
  /** P2.9 library delete wiring: enqueue the delete + evict. */
  requestSongDelete(songId: string): Promise<void>;
  /** Cache-first read path (Q5/SY-3): cache → server when possible. */
  loadWorkingSong(songId: string): Promise<CachedSongRecord | null>;
  /** Drain-then-pull, single-flight. Trigger entry point. */
  requestSync(): Promise<void>;
  resolveConflict(
    songId: string,
    resolution: 'keep-server' | 'overwrite',
  ): Promise<ConflictResolutionResult>;
  getQuarantinedOps(): Promise<QuarantinedOpView[]>;
  getConflictedSongs(): Promise<ConflictedSongView[]>;
  getPendingChangeCount(): Promise<number>;
  discardQuarantinedOp(key: number): Promise<QuarantineDiscardResult>;
  requeueQuarantinedOp(key: number): Promise<boolean>;
  /** Confirmation-copy support (SY-7: "names the song + op count"). */
  getHeldOpCountForSong(songId: string): Promise<number>;
  /** Clears trigger timers/listeners (test teardown). */
  dispose(): void;
}

// --- app singleton (main.tsx sets it; the status-panel UI reads it) --

let appRepository: SyncingRepository | null = null;

export function setSyncingRepository(
  repository: SyncingRepository | null,
): void {
  appRepository = repository;
}

export function getSyncingRepository(): SyncingRepository | null {
  return appRepository;
}
