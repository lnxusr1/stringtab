/**
 * Auth API surface tests (P2.5; 02 §Backend contract shapes).
 *
 * The fetch implementation is injected — no global mocking, no DOM
 * (api.test.ts precedent). The suite pins the WIRE contract: paths,
 * methods, body shapes and payload narrowing — the same shapes the
 * real backend (src/server/AuthRoutes.php + AccountRoutes.php) and
 * the mock (docs/mock-server.md) answer.
 */

import { describe, expect, it } from 'vitest';
import { createApiClient, type ApiClient } from './api';
import { createAuthApi, getAuthApi, setAuthApi, type AuthApi } from './authApi';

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

const ACCOUNT_BODY = {
  id: 'acct-1',
  username: 'jane-q',
  email: 'jane@example.com',
  emailVerifiedAt: '2026-01-01T00:00:00.000Z',
  displayName: 'Jane Q.',
  createdAt: '2026-01-01T00:00:00.000Z',
  settings: { allowTefDownload: true, theme: 'dark' },
};

function authApiReturning(response: Response): {
  authApi: AuthApi;
  calls: Array<{ url: string; init?: RequestInit }>;
} {
  const { api, calls } = clientReturning(response);
  return { authApi: createAuthApi(api), calls };
}

function lastBody(calls: Array<{ url: string; init?: RequestInit }>): unknown {
  const raw = calls[calls.length - 1].init?.body;
  return typeof raw === 'string' ? JSON.parse(raw) : undefined;
}

describe('createAuthApi', () => {
  it('register POSTs the FR-1.1.1 body and narrows the publicAccount', async () => {
    const { authApi, calls } = authApiReturning(
      jsonResponse(201, ACCOUNT_BODY),
    );

    const account = await authApi.register({
      username: 'jane-q',
      email: 'jane@example.com',
      password: 'correct-horse-battery',
    });

    expect(calls[0].url).toBe('http://test.local/api/auth/register');
    expect(calls[0].init?.method).toBe('POST');
    expect(lastBody(calls)).toEqual({
      username: 'jane-q',
      email: 'jane@example.com',
      password: 'correct-horse-battery',
    });
    expect(account).toEqual({
      id: 'acct-1',
      username: 'jane-q',
      email: 'jane@example.com',
      emailVerifiedAt: '2026-01-01T00:00:00.000Z',
      displayName: 'Jane Q.',
      createdAt: '2026-01-01T00:00:00.000Z',
      settings: { allowTefDownload: true, theme: 'dark' },
    });
  });

  it('register omits displayName when not provided (server defaults it)', async () => {
    const { authApi, calls } = authApiReturning(
      jsonResponse(201, ACCOUNT_BODY),
    );

    await authApi.register({
      username: 'jane-q',
      email: 'jane@example.com',
      password: 'correct-horse-battery',
    });

    expect(lastBody(calls)).not.toHaveProperty('displayName');
  });

  it('login sends the identifier in the `username` field + rememberMe', async () => {
    const { authApi, calls } = authApiReturning(
      jsonResponse(200, ACCOUNT_BODY),
    );

    await authApi.login({
      username: 'jane@example.com',
      password: 'correct-horse-battery',
      rememberMe: true,
    });

    expect(calls[0].url).toBe('http://test.local/api/auth/login');
    expect(lastBody(calls)).toEqual({
      username: 'jane@example.com',
      password: 'correct-horse-battery',
      rememberMe: true,
    });
  });

  it('login omits rememberMe when not provided (wire stays minimal)', async () => {
    const { authApi, calls } = authApiReturning(
      jsonResponse(200, ACCOUNT_BODY),
    );

    await authApi.login({ username: 'jane-q', password: 'x' });

    expect(lastBody(calls)).toEqual({ username: 'jane-q', password: 'x' });
  });

  it('logout POSTs /auth/logout with no body', async () => {
    const { authApi, calls } = authApiReturning(
      jsonResponse(200, { ok: true }),
    );

    await authApi.logout();

    expect(calls[0].url).toBe('http://test.local/api/auth/logout');
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].init?.body).toBeUndefined();
  });

  it('me GETs /auth/me', async () => {
    const { authApi, calls } = authApiReturning(
      jsonResponse(200, ACCOUNT_BODY),
    );

    const account = await authApi.me();

    expect(calls[0].url).toBe('http://test.local/api/auth/me');
    expect(account.username).toBe('jane-q');
  });

  it('verifyEmail rides the token in the query string (GET)', async () => {
    const { authApi, calls } = authApiReturning(
      jsonResponse(200, {
        ok: true,
        message: 'Email verified. You can log in now.',
      }),
    );

    const response = await authApi.verifyEmail('deadbeef');

    expect(calls[0].url).toBe(
      'http://test.local/api/auth/verify?token=deadbeef',
    );
    expect(calls[0].init?.method).toBe('GET');
    expect(response).toEqual({
      ok: true,
      message: 'Email verified. You can log in now.',
    });
  });

  it('resendVerification POSTs {email}', async () => {
    const { authApi, calls } = authApiReturning(
      jsonResponse(200, { ok: true, message: 'generic' }),
    );

    await authApi.resendVerification('jane@example.com');

    expect(calls[0].url).toBe('http://test.local/api/auth/resend-verification');
    expect(lastBody(calls)).toEqual({ email: 'jane@example.com' });
  });

  it('requestPasswordReset POSTs {email}', async () => {
    const { authApi, calls } = authApiReturning(
      jsonResponse(200, { ok: true, message: 'generic' }),
    );

    await authApi.requestPasswordReset('jane@example.com');

    expect(calls[0].url).toBe('http://test.local/api/auth/password-reset');
    expect(lastBody(calls)).toEqual({ email: 'jane@example.com' });
  });

  it('confirmPasswordReset POSTs {token, newPassword}', async () => {
    const { authApi, calls } = authApiReturning(
      jsonResponse(200, { ok: true }),
    );

    await authApi.confirmPasswordReset('tok', 'correct-horse-battery');

    expect(calls[0].url).toBe(
      'http://test.local/api/auth/password-reset/confirm',
    );
    expect(lastBody(calls)).toEqual({
      token: 'tok',
      newPassword: 'correct-horse-battery',
    });
  });

  it('changePassword POSTs current + new and returns the account', async () => {
    const { authApi, calls } = authApiReturning(
      jsonResponse(200, ACCOUNT_BODY),
    );

    const account = await authApi.changePassword(
      'old-pass',
      'new-pass-12chars',
    );

    expect(calls[0].url).toBe('http://test.local/api/auth/password-change');
    expect(lastBody(calls)).toEqual({
      currentPassword: 'old-pass',
      newPassword: 'new-pass-12chars',
    });
    expect(account.id).toBe('acct-1');
  });

  it('updateAccountSettings PUTs only the provided fields', async () => {
    const { authApi, calls } = authApiReturning(
      jsonResponse(200, ACCOUNT_BODY),
    );

    await authApi.updateAccountSettings({ displayName: 'J. Doe' });

    expect(calls[0].url).toBe('http://test.local/api/account/settings');
    expect(calls[0].init?.method).toBe('PUT');
    expect(lastBody(calls)).toEqual({ displayName: 'J. Doe' });
  });

  it('deleteAccount sends the RAW password (no trim — mock parity)', async () => {
    const { authApi, calls } = authApiReturning(
      jsonResponse(200, { ok: true }),
    );

    await authApi.deleteAccount(' spaced-password ');

    expect(calls[0].url).toBe('http://test.local/api/account');
    expect(calls[0].init?.method).toBe('DELETE');
    expect(lastBody(calls)).toEqual({ password: ' spaced-password ' });
  });

  it('propagates the 02 error envelope (ApiError with the stable code)', async () => {
    const { authApi } = authApiReturning(
      jsonResponse(409, {
        error: {
          code: 'username_taken',
          message: 'that username is already taken',
        },
      }),
    );

    await expect(
      authApi.register({
        username: 'taken',
        email: 'x@example.com',
        password: 'correct-horse-battery',
      }),
    ).rejects.toMatchObject({ code: 'username_taken', status: 409 });
  });

  it('rejects a 2xx body that is not the publicAccount shape', async () => {
    const { authApi } = authApiReturning(jsonResponse(200, { nope: true }));

    await expect(authApi.me()).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });

  it('defaults allowTefDownload to true when the settings field is absent', async () => {
    const { authApi } = authApiReturning(
      jsonResponse(200, { ...ACCOUNT_BODY, settings: {} }),
    );

    const account = await authApi.me();

    expect(account.settings.allowTefDownload).toBe(true);
  });

  it('defaults the theme to dark when the settings field is absent (FR-7.3)', async () => {
    const { authApi } = authApiReturning(
      jsonResponse(200, { ...ACCOUNT_BODY, settings: {} }),
    );

    const account = await authApi.me();

    expect(account.settings.theme).toBe('dark');
  });

  it.each([
    ['light', 'light'],
    ['dark', 'dark'],
    // An unknown wire value degrades to the default (the app's
    // historic look) — never a crash, never an oddity.
    ['sepia', 'dark'],
  ])('parses the wire theme %s as %s', async (wire, expected) => {
    const { authApi } = authApiReturning(
      jsonResponse(200, { ...ACCOUNT_BODY, settings: { theme: wire } }),
    );

    const account = await authApi.me();

    expect(account.settings.theme).toBe(expected);
  });

  it('updateAccountSettings PUTs the theme when provided (FR-7.3)', async () => {
    const { authApi, calls } = authApiReturning(
      jsonResponse(200, ACCOUNT_BODY),
    );

    await authApi.updateAccountSettings({ theme: 'light' });

    expect(lastBody(calls)).toEqual({ theme: 'light' });
  });
});

describe('auth API singleton (app-wiring holder)', () => {
  it('setAuthApi/getAuthApi round-trip (the syncingRepository pattern)', () => {
    const { authApi } = authApiReturning(jsonResponse(200, ACCOUNT_BODY));

    setAuthApi(authApi);
    expect(getAuthApi()).toBe(authApi);

    setAuthApi(null);
    expect(getAuthApi()).toBeNull();
  });
});
