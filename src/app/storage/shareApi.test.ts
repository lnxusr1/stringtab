/**
 * Share API surface tests (P3.5; 02 §Backend share/public contract).
 *
 * The authApi.test.ts pattern: injected fetch, no global mocking, no
 * DOM. The suite pins the WIRE contract — paths, methods, body shapes,
 * the payload narrowing, and the binary .tef download's error mapping
 * (ApiError download_disabled / NetworkError) — the same shapes the
 * real backend (ShareRoutes.php + PublicRoutes.php) answers and
 * tools/server/share-tests.sh proves.
 */

import { describe, expect, it } from 'vitest';
import { NetworkError, createApiClient, type ApiClient } from './api';
import {
  createShareApi,
  getShareApi,
  setShareApi,
  type ShareApi,
} from './shareApi';

const SONG_ID = '11111111-2222-3333-4444-555555555555';

function clientReturning(response: Response): {
  api: ApiClient;
  calls: Array<{ url: string; init?: RequestInit }>;
} {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const api = createApiClient({
    baseUrl: 'http://test.local/api',
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return response;
    }) as unknown as typeof fetch,
  });
  return { api, calls };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function shareApiReturning(response: Response): {
  shareApi: ShareApi;
  calls: Array<{ url: string; init?: RequestInit }>;
} {
  const { api, calls } = clientReturning(response);
  return { shareApi: createShareApi(api), calls };
}

const SHARE_BODY = {
  id: 'share-1',
  grant: { kind: 'user', username: 'bob', displayName: 'Bob' },
  allowDownload: null,
  createdAt: '2026-12-21T00:00:00.000Z',
};

describe('createShareApi — owner management', () => {
  it('getOwnedSong GETs /songs/{id} and narrows to the share-URL identity', async () => {
    const { shareApi, calls } = shareApiReturning(
      jsonResponse(200, {
        id: SONG_ID,
        title: 'Shared Song',
        slug: 'shared-song',
        document: { tracks: [] },
        version: 2,
      }),
    );

    const meta = await shareApi.getOwnedSong(SONG_ID);

    expect(calls[0].url).toBe(`http://test.local/api/songs/${SONG_ID}`);
    expect(calls[0].init?.method).toBe('GET');
    expect(meta).toEqual({
      id: SONG_ID,
      title: 'Shared Song',
      slug: 'shared-song',
    });
  });

  it('getOwnedSong propagates song_not_found (never-synced / deleted)', async () => {
    const { shareApi } = shareApiReturning(
      jsonResponse(404, {
        error: { code: 'song_not_found', message: 'no such song' },
      }),
    );

    await expect(shareApi.getOwnedSong(SONG_ID)).rejects.toMatchObject({
      status: 404,
      code: 'song_not_found',
    });
  });

  it('listShares GETs /songs/{id}/shares and narrows the envelope', async () => {
    const { shareApi, calls } = shareApiReturning(
      jsonResponse(200, { shares: [SHARE_BODY] }),
    );

    const shares = await shareApi.listShares(SONG_ID);

    expect(calls[0].url).toBe(`http://test.local/api/songs/${SONG_ID}/shares`);
    expect(calls[0].init?.method).toBe('GET');
    expect(shares).toEqual([SHARE_BODY]);
  });

  it('listShares rejects a malformed envelope (no shares array)', async () => {
    const { shareApi } = shareApiReturning(jsonResponse(200, { nope: true }));

    await expect(shareApi.listShares(SONG_ID)).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });

  it('grantPublic POSTs {grant:{kind:public}}', async () => {
    const { shareApi, calls } = shareApiReturning(
      jsonResponse(201, { ...SHARE_BODY, grant: { kind: 'public' } }),
    );

    await shareApi.grantPublic(SONG_ID);

    expect(calls[0].url).toBe(`http://test.local/api/songs/${SONG_ID}/share`);
    expect(calls[0].init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      grant: { kind: 'public' },
    });
  });

  it('grantUser POSTs {grant:{kind:user, username}}', async () => {
    const { shareApi, calls } = shareApiReturning(
      jsonResponse(201, SHARE_BODY),
    );

    await shareApi.grantUser(SONG_ID, 'bob');

    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      grant: { kind: 'user', username: 'bob' },
    });
  });

  it('grantUser propagates user_not_found (ApiError, stable code)', async () => {
    const { shareApi } = shareApiReturning(
      jsonResponse(404, {
        error: {
          code: 'user_not_found',
          message: 'no account with that username',
        },
      }),
    );

    await expect(shareApi.grantUser(SONG_ID, 'ghost')).rejects.toMatchObject({
      status: 404,
      code: 'user_not_found',
    });
  });

  it('setShareOverride PUTs {allowDownload} — including an explicit null clear', async () => {
    const { shareApi, calls } = shareApiReturning(
      jsonResponse(200, SHARE_BODY),
    );

    await shareApi.setShareOverride(SONG_ID, 'share-1', null);

    expect(calls[0].url).toBe(
      `http://test.local/api/songs/${SONG_ID}/share/share-1`,
    );
    expect(calls[0].init?.method).toBe('PUT');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      allowDownload: null,
    });
  });

  it('revokeShare DELETEs the share path', async () => {
    const { shareApi, calls } = shareApiReturning(
      jsonResponse(200, { ok: true, id: 'share-1' }),
    );

    await shareApi.revokeShare(SONG_ID, 'share-1');

    expect(calls[0].url).toBe(
      `http://test.local/api/songs/${SONG_ID}/share/share-1`,
    );
    expect(calls[0].init?.method).toBe('DELETE');
  });
});

describe('createShareApi — public learn surface', () => {
  const LEARN_BODY = {
    song: {
      id: SONG_ID,
      title: 'Shared Song',
      slug: 'shared-song',
      artist: null,
      album: null,
      version: 3,
      document: { tracks: [] },
      updatedAt: '2026-12-21T00:00:00.000Z',
    },
    owner: { username: 'jane', displayName: 'Jane' },
    access: { kind: 'public', allowDownload: true },
  };

  it('fetchPublicSong GETs the /@username/slug path (encoded)', async () => {
    const { shareApi, calls } = shareApiReturning(
      jsonResponse(200, LEARN_BODY),
    );

    const payload = await shareApi.fetchPublicSong('jane', 'shared-song');

    expect(calls[0].url).toBe('http://test.local/api/public/@jane/shared-song');
    expect(payload.access.allowDownload).toBe(true);
    expect(payload.song.slug).toBe('shared-song');
  });

  it('fetchPublicSong propagates song_not_found (404)', async () => {
    const { shareApi } = shareApiReturning(
      jsonResponse(404, {
        error: { code: 'song_not_found', message: 'no such song' },
      }),
    );

    await expect(
      shareApi.fetchPublicSong('jane', 'secret-song'),
    ).rejects.toMatchObject({ status: 404, code: 'song_not_found' });
  });
});

describe('createShareApi — binary .tef download', () => {
  /** The binary endpoint needs its OWN fetch stub (the ApiClient one
   *  answers JSON): raw fetch + arrayBuffer. */
  function tefApi(fetchImpl: typeof fetch): {
    shareApi: ShareApi;
    calls: Array<{ url: string }>;
  } {
    const { api } = clientReturning(jsonResponse(200, {}));
    const calls: Array<{ url: string }> = [];
    const wrapped = (async (
      url: string | URL | Request,
      init?: RequestInit,
    ) => {
      calls.push({ url: String(url) });
      return fetchImpl(url, init);
    }) as typeof fetch;

    return { shareApi: createShareApi(api, { fetchImpl: wrapped }), calls };
  }

  it('fetchPublicTef GETs the /tef path and returns bytes + disposition filename', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const { shareApi, calls } = tefApi(
      async () =>
        new Response(bytes, {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': 'attachment; filename="shared-song.tef"',
          },
        }),
    );

    const download = await shareApi.fetchPublicTef('jane', 'shared-song');

    expect(calls[0].url).toBe(
      'http://test.local/api/public/@jane/shared-song/tef',
    );
    expect(Array.from(download.bytes)).toEqual([1, 2, 3, 4]);
    expect(download.filename).toBe('shared-song.tef');
  });

  it('fetchPublicTef falls back to the slug stem when no disposition rides along', async () => {
    const { shareApi } = tefApi(
      async () => new Response(new Uint8Array([9]), { status: 200 }),
    );

    const download = await shareApi.fetchPublicTef('jane', 'shared-song');

    expect(download.filename).toBe('shared-song.tef');
  });

  it('fetchPublicTef maps download_disabled to ApiError (403)', async () => {
    const { shareApi } = tefApi(async () =>
      jsonResponse(403, {
        error: {
          code: 'download_disabled',
          message: 'downloads are disabled for this song',
        },
      }),
    );

    await expect(
      shareApi.fetchPublicTef('jane', 'shared-song'),
    ).rejects.toMatchObject({ status: 403, code: 'download_disabled' });
  });

  it('fetchPublicTef maps a network failure to NetworkError', async () => {
    const { shareApi } = tefApi(async () => {
      throw new Error('offline');
    });

    await expect(
      shareApi.fetchPublicTef('jane', 'shared-song'),
    ).rejects.toBeInstanceOf(NetworkError);
  });
});

describe('share API singleton (app-wiring holder)', () => {
  it('setShareApi/getShareApi round-trip (the syncingRepository pattern)', () => {
    const { api } = clientReturning(jsonResponse(200, {}));
    const shareApi = createShareApi(api);

    setShareApi(shareApi);
    expect(getShareApi()).toBe(shareApi);
    setShareApi(null);
    expect(getShareApi()).toBeNull();
  });
});
