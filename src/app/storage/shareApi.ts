/**
 * Share/public API surface (P3.5; 02 §Backend share/public contract;
 * 05 F10; SR-1 — the only fetch calls for this surface live here).
 *
 * Two families:
 *   - OWNER management (/api/songs/{id}/share*) — rides the shared
 *     ApiClient (JSON, same-origin cookie posture, 02 Q4).
 *   - PUBLIC learn + viewer .tef (/api/public/@username/slug) — the
 *     learn payload is JSON (ApiClient); the .tef download is BINARY,
 *     so fetchPublicTef uses raw fetch with the same error mapping
 *     (ApiError/NetworkError — the sync layer's two shapes; the
 *     envelope parser is shared with api.ts).
 *
 * Wire shapes are pinned in docs/mock-server.md (P3.5 section) and
 * proven by tools/server/share-tests.sh against the real backend.
 */

import {
  ApiError,
  NetworkError,
  errorFromResponse,
  retryAfterMsFrom,
  type ApiClient,
} from './api';
import type { TabDocument } from '../../core/model/types';

// ---------------------------------------------------------------------------
// Wire shapes (02 contract — pinned in docs/mock-server.md)
// ---------------------------------------------------------------------------

export interface ShareGrantPublic {
  readonly kind: 'public';
}

export interface ShareGrantUser {
  readonly kind: 'user';
  readonly username: string;
  readonly displayName: string;
}

export type ShareGrant = ShareGrantPublic | ShareGrantUser;

/** One grant (03 Share): the public badge or a named user, the
 *  per-grant download override (null = account default), created-at. */
export interface ShareView {
  readonly id: string;
  readonly grant: ShareGrant;
  readonly allowDownload: boolean | null;
  readonly createdAt: string;
}

/** The learn endpoint's access block: how the viewer got in + the
 *  EFFECTIVE download permission (override else account default —
 *  05 FR-10.1.3/FR-10.2.3: the learn view hides the affordance when
 *  false). */
export interface PublicAccess {
  readonly kind: 'public' | 'user';
  readonly allowDownload: boolean;
}

export interface PublicSongPayload {
  readonly song: {
    readonly id: string;
    readonly title: string;
    readonly slug: string;
    readonly artist: string | null;
    readonly album: string | null;
    readonly version: number;
    readonly document: TabDocument;
    readonly updatedAt: string;
  };
  readonly owner: {
    readonly username: string;
    readonly displayName: string;
  };
  readonly access: PublicAccess;
}

/** The viewer .tef download result (FR-10.2.3). */
export interface PublicTefDownload {
  readonly bytes: Uint8Array;
  /** From Content-Disposition when the server sent one; the slug
   *  stem otherwise (the server's documented fallback). */
  readonly filename: string;
}

// ---------------------------------------------------------------------------
// The API
// ---------------------------------------------------------------------------

export interface ShareApi {
  /** GET /api/songs/{id} — the server-fresh identity the share URL
   *  needs (slug + title). The working song's cache copy may lag
   *  another device's rename, and a never-synced song 404s honestly
   *  (the dialog says so). */
  getOwnedSong(songId: string): Promise<{
    id: string;
    title: string;
    slug: string;
  }>;
  /** GET /api/songs/{id}/shares — the owner grants view (FR-10.1.4). */
  listShares(songId: string): Promise<ShareView[]>;
  /** POST /api/songs/{id}/share — public grant (idempotent: 201 new /
   *  200 existing). */
  grantPublic(songId: string): Promise<ShareView>;
  /** POST /api/songs/{id}/share — user grant by username (FR-10.1.2;
   *  unknown username → ApiError user_not_found). */
  grantUser(songId: string, username: string): Promise<ShareView>;
  /** PUT /api/songs/{id}/share/{shareId} — set/clear the download
   *  override (null clears — falls back to the account default). */
  setShareOverride(
    songId: string,
    shareId: string,
    allowDownload: boolean | null,
  ): Promise<ShareView>;
  /** DELETE /api/songs/{id}/share/{shareId} — revoke (FR-10.1.2). */
  revokeShare(songId: string, shareId: string): Promise<void>;
  /** GET /api/public/@{username}/{songSlug} — the learn payload
   *  (anonymous or session; the server resolves the grant rules). */
  fetchPublicSong(username: string, slug: string): Promise<PublicSongPayload>;
  /** GET /api/public/@{username}/{songSlug}/tef — the viewer download
   *  (binary; disabled → ApiError download_disabled, 403). */
  fetchPublicTef(username: string, slug: string): Promise<PublicTefDownload>;
}

export interface ShareApiOptions {
  /** Injected fetch for the BINARY .tef endpoint (tests); the JSON
   *  family rides the ApiClient's own fetch. Defaults to
   *  globalThis.fetch. */
  readonly fetchImpl?: typeof fetch;
}

export function createShareApi(
  api: ApiClient,
  options: ShareApiOptions = {},
): ShareApi {
  const rawFetch = options.fetchImpl ?? globalThis.fetch;

  const sharePath = (songId: string): string =>
    `/songs/${encodeURIComponent(songId)}/share`;

  /** The raw-fetch error mapping (binary endpoint — ApiClient.request
   *  is JSON-only). Same two shapes as every other surface. */
  const rawRequest = async (
    url: string,
  ): Promise<{ ok: boolean; status: number; response: Response }> => {
    let response: Response;
    try {
      response = await rawFetch(url);
    } catch (error) {
      throw new NetworkError(error);
    }

    return { ok: response.ok, status: response.status, response };
  };

  return {
    async getOwnedSong(songId) {
      const body = await api.request<Record<string, unknown>>(
        'GET',
        `/songs/${encodeURIComponent(songId)}`,
      );
      const id = body.id;
      const title = body.title;
      const slug = body.slug;
      if (
        typeof id !== 'string' ||
        typeof title !== 'string' ||
        typeof slug !== 'string'
      ) {
        throw new ApiError(200, 'invalid_response', 'song shape is unexpected');
      }

      return { id, title, slug };
    },

    async listShares(songId) {
      const body = await api.request<{ shares?: unknown }>(
        'GET',
        `/songs/${encodeURIComponent(songId)}/shares`,
      );
      if (!Array.isArray(body.shares)) {
        throw new ApiError(200, 'invalid_response', 'shares list is missing');
      }

      return body.shares as ShareView[];
    },

    async grantPublic(songId) {
      const body = await api.request<unknown>('POST', sharePath(songId), {
        body: { grant: { kind: 'public' } },
      });
      return body as ShareView;
    },

    async grantUser(songId, username) {
      const body = await api.request<unknown>('POST', sharePath(songId), {
        body: { grant: { kind: 'user', username } },
      });
      return body as ShareView;
    },

    async setShareOverride(songId, shareId, allowDownload) {
      const body = await api.request<unknown>(
        'PUT',
        `${sharePath(songId)}/${encodeURIComponent(shareId)}`,
        { body: { allowDownload } },
      );
      return body as ShareView;
    },

    async revokeShare(songId, shareId) {
      await api.request<unknown>(
        'DELETE',
        `${sharePath(songId)}/${encodeURIComponent(shareId)}`,
      );
    },

    async fetchPublicSong(username, slug) {
      return api.request<PublicSongPayload>(
        'GET',
        `/public/@${encodeURIComponent(username)}/${encodeURIComponent(slug)}`,
      );
    },

    async fetchPublicTef(username, slug) {
      const url = `${api.baseUrl}/public/@${encodeURIComponent(username)}/${encodeURIComponent(slug)}/tef`;
      const { ok, status, response } = await rawRequest(url);

      if (!ok) {
        let parsed: unknown = null;
        try {
          parsed = await response.json();
        } catch {
          parsed = null;
        }
        throw errorFromResponse(
          status,
          parsed,
          retryAfterMsFrom(response.headers),
        );
      }

      const bytes = new Uint8Array(await response.arrayBuffer());
      return { bytes, filename: filenameFromDisposition(response, slug) };
    },
  };
}

/**
 * The download filename: Content-Disposition's filename when the
 * server sent one (the real backend sends the slug stem —
 * PublicRoutes), the slug stem otherwise (the documented fallback —
 * a proxy stripping the header must not yield a nameless blob).
 */
function filenameFromDisposition(response: Response, slug: string): string {
  const disposition = response.headers.get('Content-Disposition');
  if (disposition !== null) {
    const match = /filename="([^"]+)"/.exec(disposition);
    if (match !== null && match[1] !== '') {
      return match[1];
    }
  }

  return `${slug}.tef`;
}

// ---------------------------------------------------------------------------
// App-wiring singleton (the authApi/setAuthApi pattern — main.tsx
// composes it once; views read it through the holder).
// ---------------------------------------------------------------------------

let shareApi: ShareApi | null = null;

export function setShareApi(api: ShareApi | null): void {
  shareApi = api;
}

export function getShareApi(): ShareApi | null {
  return shareApi;
}
