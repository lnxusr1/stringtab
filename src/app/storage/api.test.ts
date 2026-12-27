/**
 * API client + session probe tests (P2.4; 02 §Backend error contract,
 * 03 SY-7 mapping shapes).
 *
 * The fetch implementation is injected — no global mocking, no DOM.
 */

import { describe, expect, it } from 'vitest';
import {
  ApiError,
  NetworkError,
  createApiClient,
  probeSession,
  type ApiClient,
} from './api';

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

function jsonResponse(
  status: number,
  body: unknown,
  headers?: HeadersInit,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('createApiClient', () => {
  it('GETs JSON and returns the parsed body', async () => {
    const { api, calls } = clientReturning(jsonResponse(200, { songs: [] }));

    const body = await api.request<unknown>('GET', '/songs');

    expect(body).toEqual({ songs: [] });
    expect(calls[0].url).toBe('http://test.local/api/songs');
  });

  it('builds encoded query strings (delta markers carry ISO stamps)', async () => {
    const { api, calls } = clientReturning(jsonResponse(200, { songs: [] }));

    await api.request('GET', '/songs', {
      query: { since: '2026-01-01T00:00:00.000Z' },
    });

    expect(calls[0].url).toBe(
      'http://test.local/api/songs?since=2026-01-01T00%3A00%3A00.000Z',
    );
  });

  it('sends JSON bodies with the content type on mutations', async () => {
    const { api, calls } = clientReturning(jsonResponse(201, { id: 'x' }));

    await api.request('POST', '/songs', { body: { id: 'x', title: 'T' } });

    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].init?.headers).toEqual({
      'Content-Type': 'application/json',
    });
    expect(calls[0].init?.body).toBe('{"id":"x","title":"T"}');
  });

  it('maps the 02 error envelope to ApiError (status + stable code)', async () => {
    const { api } = clientReturning(
      jsonResponse(409, {
        error: { code: 'stale_version', message: 'server version is 3' },
      }),
    );

    const error = await api.request('PUT', '/songs/x').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).code).toBe('stale_version');
    expect((error as ApiError).message).toBe('server version is 3');
  });

  it('falls back to a status-derived code when the body is not the envelope', async () => {
    const { api } = clientReturning(
      new Response('<html>proxy error</html>', { status: 502 }),
    );

    const error = await api.request('GET', '/songs').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(502);
    expect((error as ApiError).code).toBe('http_502');
  });

  it('captures Retry-After on 429 responses', async () => {
    const { api } = clientReturning(
      jsonResponse(
        429,
        { error: { code: 'rate_limited', message: 'slow' } },
        {
          'Retry-After': '30',
        },
      ),
    );

    const error = await api.request('GET', '/songs').catch((e: unknown) => e);

    expect((error as ApiError).code).toBe('rate_limited');
    expect((error as ApiError).retryAfterMs).toBe(30_000);
  });

  it('wraps a failed fetch in NetworkError (the retry-on-trigger class)', async () => {
    const api = createApiClient({
      baseUrl: '/api',
      fetchImpl: (async () => {
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof fetch,
    });

    const error = await api.request('GET', '/songs').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NetworkError);
  });

  it('flags 2xx-with-non-JSON as invalid_response (SPA fallback guard)', async () => {
    const { api } = clientReturning(
      new Response('<!doctype html><div id="app"></div>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
    );

    const error = await api.request('GET', '/auth/me').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('invalid_response');
  });
});

describe('probeSession', () => {
  const account = {
    id: 'acct-1',
    username: 'jane',
    email: 'jane@example.com',
    displayName: 'Jane',
  };

  it('maps a live session to authenticated', async () => {
    const { api } = clientReturning(jsonResponse(200, account));

    const result = await probeSession(api);

    expect(result.kind).toBe('authenticated');
  });

  it('maps 401 to anonymous (no session)', async () => {
    const { api } = clientReturning(
      jsonResponse(401, { error: { code: 'unauthenticated', message: 'no' } }),
    );

    expect((await probeSession(api)).kind).toBe('anonymous');
  });

  it('maps a non-JSON 200 (static preview serving the SPA shell) to anonymous', async () => {
    const { api } = clientReturning(
      new Response('<!doctype html>', { status: 200 }),
    );

    expect((await probeSession(api)).kind).toBe('anonymous');
  });

  it('maps 5xx to unreachable (keep the cached session posture)', async () => {
    const { api } = clientReturning(
      jsonResponse(500, { error: { code: 'internal_error', message: 'boom' } }),
    );

    expect((await probeSession(api)).kind).toBe('unreachable');
  });

  it('maps a network failure to unreachable', async () => {
    const api = createApiClient({
      baseUrl: '/api',
      fetchImpl: (async () => {
        throw new TypeError('offline');
      }) as unknown as typeof fetch,
    });

    expect((await probeSession(api)).kind).toBe('unreachable');
  });

  it('maps a 200 that is not an account to anonymous', async () => {
    const { api } = clientReturning(jsonResponse(200, { hello: 'world' }));

    expect((await probeSession(api)).kind).toBe('anonymous');
  });
});
