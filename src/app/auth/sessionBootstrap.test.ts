/**
 * Boot session probe classification tests (P2.5; sessionBootstrap.ts
 * — the routing guard's four-way answer).
 *
 * The fetch implementation is injected via the ApiClient (the
 * api.test.ts precedent) — no global mocking, no DOM.
 */

import { describe, expect, it } from 'vitest';
import { createApiClient } from '../storage/api';
import { createAuthApi } from '../storage/authApi';
import { bootstrapSession } from './sessionBootstrap';

const ACCOUNT_BODY = {
  id: 'acct-1',
  username: 'jane-q',
  email: 'jane@example.com',
  emailVerifiedAt: null,
  displayName: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  settings: { allowTefDownload: true, theme: 'dark' },
};

function apiAnswering(responder: () => Response | Promise<Response>) {
  return createAuthApi(
    createApiClient({
      baseUrl: '/api',
      fetchImpl: (async () => responder()) as unknown as typeof fetch,
    }),
  );
}

describe('bootstrapSession', () => {
  it('classifies a 200 account as authenticated', async () => {
    const authApi = apiAnswering(
      () =>
        new Response(JSON.stringify(ACCOUNT_BODY), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );

    const result = await bootstrapSession(authApi);

    expect(result.kind).toBe('authenticated');
    expect(result.kind === 'authenticated' && result.account.username).toBe(
      'jane-q',
    );
  });

  it('classifies a real 401 as anonymous (auth surface exists)', async () => {
    const authApi = apiAnswering(
      () =>
        new Response(
          JSON.stringify({
            error: { code: 'unauthenticated', message: 'login required' },
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        ),
    );

    const result = await bootstrapSession(authApi);

    expect(result.kind).toBe('anonymous');
  });

  it('classifies the SPA-fallback HTML answer as no-api (P1 local-only mode)', async () => {
    // Static preview: /api/auth/me falls through to index.html.
    const authApi = apiAnswering(
      () => new Response('<!doctype html><html></html>', { status: 200 }),
    );

    const result = await bootstrapSession(authApi);

    expect(result.kind).toBe('no-api');
  });

  it('classifies a plain 404 as no-api', async () => {
    const authApi = apiAnswering(
      () => new Response('not found', { status: 404 }),
    );

    const result = await bootstrapSession(authApi);

    expect(result.kind).toBe('no-api');
  });

  it('classifies network failure as unreachable (offline posture)', async () => {
    const authApi = apiAnswering(() => {
      throw new TypeError('Failed to fetch');
    });

    const result = await bootstrapSession(authApi);

    expect(result.kind).toBe('unreachable');
  });

  it('classifies server errors (5xx) as unreachable, not anonymous', async () => {
    const authApi = apiAnswering(
      () =>
        new Response(
          JSON.stringify({
            error: { code: 'internal_error', message: 'boom' },
          }),
          { status: 500, headers: { 'Content-Type': 'application/json' } },
        ),
    );

    const result = await bootstrapSession(authApi);

    expect(result.kind).toBe('unreachable');
  });

  it('never rejects — every outcome is classified (the boot path relies on it)', async () => {
    const authApi = apiAnswering(() => {
      throw new TypeError('Failed to fetch');
    });

    await expect(bootstrapSession(authApi)).resolves.toMatchObject({
      kind: 'unreachable',
    });
  });
});
