/**
 * RemoteRepository — the API side of SR-1 (P2.4; 02 §Backend +
 * §Sync model; 03 SY-1). A fetch wrapper over `/api/songs*` built on
 * the shared {@link ApiClient} (error mapping lives there — this
 * module only shapes requests and validates responses).
 *
 * Contract pins (docs/mock-server.md + src/server/SongsRoutes.php —
 * the real backend contract-matches the mock):
 *   - list: `{songs: [{id, title, artist, updatedAt, version}]}`;
 *     `?since=<marker>` switches to delta mode — INCLUSIVE `>=`
 *     boundary, tombstones included with `deletedAt` (03 SY-3/SY-4).
 *   - get/create/update: the full publicSong shape (document incl.).
 *   - update carries the client's known `version`; the server answers
 *     409 `stale_version` on mismatch (02 §Sync model — the conflict
 *     path is the sync layer's, not this module's).
 *   - delete tombstones; later GET/PUT/DELETE on the id → 404.
 *
 * Session auth is the httpOnly cookie — same-origin default fetch
 * behavior (see api.ts). No token ever touches JS.
 */

import type { TabDocument } from '../../core/model/types';
import { ApiError, type ApiClient } from './api';

/** List-item shape (metadata only — no document, no slug). */
export interface RemoteSongListItem {
  readonly id: string;
  readonly title: string;
  readonly artist: string | null;
  readonly updatedAt: string;
  readonly version: number;
  /** Present in delta mode only: the song is tombstoned (SY-4). */
  readonly deletedAt?: string;
}

/** The full publicSong shape (GET/POST/PUT responses). */
export interface RemoteSong {
  readonly id: string;
  readonly accountId: string;
  readonly title: string;
  readonly slug: string;
  readonly artist: string | null;
  readonly album: string | null;
  /** Comments/copyright lane (owner request): the header text fields
   *  the server carries — ALWAYS defined on the wire (the server
   *  serializes absent/legacy as null; toSong filters defensively for
   *  foreign servers — the artist/album posture, verbatim). null =
   *  the record carries no value (the export then falls back to the
   *  legacy import sidecar for sidecar-only songs — 04 precedence
   *  ruling). */
  readonly comments: string | null;
  /** Comments/copyright lane: the same family as {@link
   *  RemoteSong.comments} (the TEF header copyright field). */
  readonly copyright: string | null;
  /** Library-tags lane (05 FR-1.2 amendment): always an array on
   *  the wire (the server serializes absent/legacy as []; toSong
   *  filters defensively for foreign servers). */
  readonly tags: readonly string[];
  readonly version: number;
  readonly document: TabDocument;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly deletedAt?: string;
}

export interface CreateSongInput {
  /** Client-generated UUID — 03 SY-1/SY-6 (no server ids). */
  readonly id: string;
  readonly title: string;
  readonly document: TabDocument;
  readonly artist?: string | null;
  readonly album?: string | null;
  /** Comments/copyright lane: sent only when defined (absent = the
   *  server stores its empty default — the artist posture). */
  readonly comments?: string | null;
  /** Comments/copyright lane: the same family as {@link
   *  CreateSongInput.comments}. */
  readonly copyright?: string | null;
  /** Library-tags lane: sent only when defined (absent = the server
   *  stores its empty default). */
  readonly tags?: readonly string[];
  /** FR-1.2.5: explicit slug (a library slug edit riding a pending
   *  create). Absent → the server auto-derives from the title with
   *  the `-2`/`-3` collision suffixes (FR-1.2.2) — the duplicate and
   *  restore paths deliberately omit it. */
  readonly slug?: string;
}

export interface UpdateSongInput {
  /** The client's known version (03 SY-1 optimistic concurrency). */
  readonly version: number;
  readonly title: string;
  readonly document: TabDocument;
  readonly artist?: string | null;
  readonly album?: string | null;
  /** Comments/copyright lane: sent only when defined (absent = the
   *  server keeps the row's current value — the artist posture). */
  readonly comments?: string | null;
  /** Comments/copyright lane: the same family as {@link
   *  UpdateSongInput.comments}. */
  readonly copyright?: string | null;
  /** Library-tags lane: sent only when defined (absent = the server
   *  keeps the row's current tags). */
  readonly tags?: readonly string[];
  /** FR-1.2.5 slug edit (P2.9). Absent → the server keeps the row's
   *  current slug (SongService persistUpdate). */
  readonly slug?: string;
}

export interface RemoteSongRepository {
  /** Normal list (tombstones excluded). */
  listSongs(): Promise<RemoteSongListItem[]>;
  /** Delta list: `updatedAt >= marker`, tombstones included (SY-3). */
  listDeltaSince(marker: string): Promise<RemoteSongListItem[]>;
  getSong(songId: string): Promise<RemoteSong>;
  createSong(input: CreateSongInput): Promise<RemoteSong>;
  updateSong(songId: string, input: UpdateSongInput): Promise<RemoteSong>;
  deleteSong(songId: string): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function toListItem(value: unknown): RemoteSongListItem | null {
  if (!isRecord(value)) {
    return null;
  }
  if (
    typeof value.id !== 'string' ||
    typeof value.title !== 'string' ||
    typeof value.updatedAt !== 'string' ||
    typeof value.version !== 'number'
  ) {
    return null;
  }
  return {
    id: value.id,
    title: value.title,
    artist: typeof value.artist === 'string' ? value.artist : null,
    updatedAt: value.updatedAt,
    version: value.version,
    ...(typeof value.deletedAt === 'string'
      ? { deletedAt: value.deletedAt }
      : {}),
  };
}

function toSongList(body: unknown): RemoteSongListItem[] {
  if (!isRecord(body) || !Array.isArray(body.songs)) {
    throw new ApiError(
      200,
      'invalid_response',
      'song list response is missing the {songs: [...]} envelope',
    );
  }
  const items: RemoteSongListItem[] = [];
  for (const entry of body.songs) {
    const item = toListItem(entry);
    if (item !== null) {
      items.push(item);
    }
  }
  return items;
}

function toSong(body: unknown): RemoteSong {
  if (!isRecord(body)) {
    throw new ApiError(
      200,
      'invalid_response',
      'song response is not a JSON object',
    );
  }
  const document = body.document;
  if (
    typeof body.id !== 'string' ||
    typeof body.title !== 'string' ||
    typeof body.version !== 'number' ||
    typeof body.updatedAt !== 'string' ||
    !isRecord(document) ||
    !Array.isArray(document.tracks)
  ) {
    throw new ApiError(
      200,
      'invalid_response',
      'song response does not match the publicSong shape',
    );
  }
  return {
    id: body.id,
    accountId: typeof body.accountId === 'string' ? body.accountId : '',
    title: body.title,
    slug: typeof body.slug === 'string' ? body.slug : '',
    artist: typeof body.artist === 'string' ? body.artist : null,
    album: typeof body.album === 'string' ? body.album : null,
    // Comments/copyright lane: defensive parse — the real backend
    // always sends the fields (null for absent); a foreign/malformed
    // response degrades to "no record value" rather than throwing
    // (the SR-4 posture — same as the tags leg).
    comments: typeof body.comments === 'string' ? body.comments : null,
    copyright: typeof body.copyright === 'string' ? body.copyright : null,
    // Library-tags lane: defensive parse — the real backend always
    // sends an array; a foreign/malformed response degrades to
    // untagged rather than throwing (the SR-4 posture).
    tags: Array.isArray(body.tags)
      ? body.tags.filter((tag): tag is string => typeof tag === 'string')
      : [],
    version: body.version,
    document: document as unknown as TabDocument,
    createdAt: typeof body.createdAt === 'string' ? body.createdAt : '',
    updatedAt: body.updatedAt,
    ...(typeof body.deletedAt === 'string'
      ? { deletedAt: body.deletedAt }
      : {}),
  };
}

function encodeSongPath(songId: string): string {
  return `/songs/${encodeURIComponent(songId)}`;
}

export function createRemoteRepository(api: ApiClient): RemoteSongRepository {
  return {
    async listSongs(): Promise<RemoteSongListItem[]> {
      return toSongList(await api.request<unknown>('GET', '/songs'));
    },

    async listDeltaSince(marker: string): Promise<RemoteSongListItem[]> {
      return toSongList(
        await api.request<unknown>('GET', '/songs', {
          query: { since: marker },
        }),
      );
    },

    async getSong(songId: string): Promise<RemoteSong> {
      return toSong(await api.request<unknown>('GET', encodeSongPath(songId)));
    },

    async createSong(input: CreateSongInput): Promise<RemoteSong> {
      return toSong(
        await api.request<unknown>('POST', '/songs', {
          body: {
            id: input.id,
            title: input.title,
            document: input.document,
            ...(input.artist !== undefined ? { artist: input.artist } : {}),
            ...(input.album !== undefined ? { album: input.album } : {}),
            ...(input.comments !== undefined
              ? { comments: input.comments }
              : {}),
            ...(input.copyright !== undefined
              ? { copyright: input.copyright }
              : {}),
            ...(input.tags !== undefined ? { tags: input.tags } : {}),
            ...(input.slug !== undefined ? { slug: input.slug } : {}),
          },
        }),
      );
    },

    async updateSong(
      songId: string,
      input: UpdateSongInput,
    ): Promise<RemoteSong> {
      return toSong(
        await api.request<unknown>('PUT', encodeSongPath(songId), {
          body: {
            version: input.version,
            title: input.title,
            document: input.document,
            ...(input.artist !== undefined ? { artist: input.artist } : {}),
            ...(input.album !== undefined ? { album: input.album } : {}),
            ...(input.comments !== undefined
              ? { comments: input.comments }
              : {}),
            ...(input.copyright !== undefined
              ? { copyright: input.copyright }
              : {}),
            ...(input.tags !== undefined ? { tags: input.tags } : {}),
            ...(input.slug !== undefined ? { slug: input.slug } : {}),
          },
        }),
      );
    },

    async deleteSong(songId: string): Promise<void> {
      // 200 `{ok: true, id}` on success; 404 when the song is already
      // tombstoned/unknown (SY-4 drop path — the caller's business).
      await api.request<unknown>('DELETE', encodeSongPath(songId));
    },
  };
}
