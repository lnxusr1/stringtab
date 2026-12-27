/**
 * Auth + account API surface (P2.5; SR-1 — the fetch calls live in
 * src/app/storage/ like every other one; 02 §Backend contract).
 *
 * Wire shapes are pinned by docs/mock-server.md + the real backend's
 * src/server/AuthRoutes.php and AccountRoutes.php (they mirror each
 * other — the UI swaps between them via VITE_API_BASE alone). The
 * error channel is the 02 contract envelope: every method rejects
 * with ApiError (stable code) or NetworkError — the views map codes
 * onto messages via auth/messages.ts, they never parse bodies here.
 *
 * The login wire field is `username` but the value may be a username
 * OR an email address (the real backend's findByIdentifier superset of
 * the mock — reported in AuthRoutes' header; FR-1.1.x identifier
 * semantics).
 */

import { ApiError, type ApiClient } from './api';
import type { ThemeName } from '../state/themeStore';

/** The publicAccount shape (docs/mock-server.md — the wire contract). */
export interface PublicAccount {
  readonly id: string;
  readonly username: string;
  readonly email: string;
  readonly emailVerifiedAt: string | null;
  readonly displayName: string | null;
  readonly createdAt: string;
  readonly settings: {
    readonly allowTefDownload: boolean;
    /** FR-7.3 (P3.6): the account theme — 02 §Backend: "theme joins
     *  when themes land". Absent/unknown on the wire degrades to
     *  'dark' (the app's historic look). */
    readonly theme: ThemeName;
  };
}

export interface RegisterInput {
  readonly username: string;
  readonly email: string;
  readonly password: string;
  /** Optional — the server defaults it to the username. */
  readonly displayName?: string;
}

export interface LoginInput {
  /** Username OR email (the server accepts both — one code either
   *  way, no enumeration surface). */
  readonly username: string;
  readonly password: string;
  /** FR-1.1.1: ~30-day sliding session (REMEMBER_ME_DAYS). */
  readonly rememberMe?: boolean;
}

/** The anti-enumeration answer shape (resend-verification,
 *  password-reset): identical for match/no-match — the `message` is
 *  the generic copy the server pins (02 §Backend). */
export interface GenericMailResponse {
  readonly ok: boolean;
  readonly message: string;
}

export interface AuthApi {
  /** POST /api/auth/register → 201 publicAccount. Relay failure:
   *  502 email_send_failed (the account persists unverified —
   *  FR-1.1.1; the recovery is resendVerification). */
  register(input: RegisterInput): Promise<PublicAccount>;
  /** POST /api/auth/login → 200 publicAccount + session cookie.
   *  401 invalid_credentials / 403 email_unverified (FR-1.1.1 gating). */
  login(input: LoginInput): Promise<PublicAccount>;
  /** POST /api/auth/logout — revokes the session, clears the cookie. */
  logout(): Promise<void>;
  /** GET /api/auth/me — the live session's account. */
  me(): Promise<PublicAccount>;
  /** GET /api/auth/verify?token= — consumes the registration
   *  verification link (single use; 400 verification_token_invalid
   *  when expired/used/unknown). */
  verifyEmail(token: string): Promise<GenericMailResponse>;
  /** POST /api/auth/resend-verification — anti-enumeration: identical
   *  response for unregistered/already-verified emails (FR-1.1.1). */
  resendVerification(email: string): Promise<GenericMailResponse>;
  /** POST /api/auth/password-reset — anti-enumeration (FR-1.1.6). */
  requestPasswordReset(email: string): Promise<GenericMailResponse>;
  /** POST /api/auth/password-reset/confirm — {token, newPassword};
   *  400 reset_token_invalid / password_too_weak (FR-1.1.6/1.1.7). */
  confirmPasswordReset(token: string, newPassword: string): Promise<void>;
  /** POST /api/auth/password-change (authenticated) — regenerates the
   *  session server-side; wrong current password → 401
   *  invalid_credentials (pinned mapping; FR-1.1.3). */
  changePassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<PublicAccount>;
  /** PUT /api/account/settings — at least one field (FR-1.1.3). */
  updateAccountSettings(input: {
    displayName?: string;
    allowTefDownload?: boolean;
    theme?: ThemeName;
  }): Promise<PublicAccount>;
  /** DELETE /api/account — permanent (03 SR-5); requires the current
   *  password; wrong password → 401 invalid_credentials (pinned). */
  deleteAccount(password: string): Promise<void>;
}

/** Narrows an unvalidated JSON body onto the publicAccount shape. */
function toPublicAccount(value: unknown): PublicAccount {
  const candidate = value as Record<string, unknown> | null;
  if (
    typeof candidate !== 'object' ||
    candidate === null ||
    typeof candidate.id !== 'string' ||
    typeof candidate.username !== 'string' ||
    typeof candidate.email !== 'string'
  ) {
    throw new ApiError(
      200,
      'invalid_response',
      'unexpected account payload from the API',
    );
  }
  const settings = candidate.settings as
    { allowTefDownload?: unknown; theme?: unknown } | null | undefined;
  return {
    id: candidate.id,
    username: candidate.username,
    email: candidate.email,
    emailVerifiedAt:
      typeof candidate.emailVerifiedAt === 'string'
        ? candidate.emailVerifiedAt
        : null,
    displayName:
      typeof candidate.displayName === 'string' ? candidate.displayName : null,
    createdAt:
      typeof candidate.createdAt === 'string' ? candidate.createdAt : '',
    settings: {
      allowTefDownload: settings?.allowTefDownload !== false,
      theme: settings?.theme === 'light' ? 'light' : 'dark',
    },
  };
}

function toGenericMailResponse(value: unknown): GenericMailResponse {
  const candidate = value as { ok?: unknown; message?: unknown } | null;
  return {
    ok: candidate?.ok === true,
    message: typeof candidate?.message === 'string' ? candidate.message : '',
  };
}

/**
 * App-wiring singleton (the syncingRepository setSyncingRepository/
 * getSyncingRepository precedent): main.tsx sets the instance at
 * boot; the views read it. Absent → the views degrade to honest
 * no-ops rather than crashing (chrome must never wedge).
 */
let currentAuthApi: AuthApi | null = null;

export function setAuthApi(api: AuthApi | null): void {
  currentAuthApi = api;
}

export function getAuthApi(): AuthApi | null {
  return currentAuthApi;
}

export function createAuthApi(api: ApiClient): AuthApi {
  return {
    async register(input: RegisterInput): Promise<PublicAccount> {
      const body = await api.request<unknown>('POST', '/auth/register', {
        body: {
          username: input.username,
          email: input.email,
          password: input.password,
          ...(input.displayName !== undefined
            ? { displayName: input.displayName }
            : {}),
        },
      });
      return toPublicAccount(body);
    },

    async login(input: LoginInput): Promise<PublicAccount> {
      const body = await api.request<unknown>('POST', '/auth/login', {
        body: {
          username: input.username,
          password: input.password,
          ...(input.rememberMe !== undefined
            ? { rememberMe: input.rememberMe }
            : {}),
        },
      });
      return toPublicAccount(body);
    },

    async logout(): Promise<void> {
      await api.request<unknown>('POST', '/auth/logout');
    },

    async me(): Promise<PublicAccount> {
      const body = await api.request<unknown>('GET', '/auth/me');
      return toPublicAccount(body);
    },

    async verifyEmail(token: string): Promise<GenericMailResponse> {
      const body = await api.request<unknown>('GET', '/auth/verify', {
        query: { token },
      });
      return toGenericMailResponse(body);
    },

    async resendVerification(email: string): Promise<GenericMailResponse> {
      const body = await api.request<unknown>(
        'POST',
        '/auth/resend-verification',
        { body: { email } },
      );
      return toGenericMailResponse(body);
    },

    async requestPasswordReset(email: string): Promise<GenericMailResponse> {
      const body = await api.request<unknown>('POST', '/auth/password-reset', {
        body: { email },
      });
      return toGenericMailResponse(body);
    },

    async confirmPasswordReset(
      token: string,
      newPassword: string,
    ): Promise<void> {
      await api.request<unknown>('POST', '/auth/password-reset/confirm', {
        body: { token, newPassword },
      });
    },

    async changePassword(
      currentPassword: string,
      newPassword: string,
    ): Promise<PublicAccount> {
      const body = await api.request<unknown>('POST', '/auth/password-change', {
        body: { currentPassword, newPassword },
      });
      return toPublicAccount(body);
    },

    async updateAccountSettings(input: {
      displayName?: string;
      allowTefDownload?: boolean;
      theme?: ThemeName;
    }): Promise<PublicAccount> {
      const body = await api.request<unknown>('PUT', '/account/settings', {
        body: {
          ...(input.displayName !== undefined
            ? { displayName: input.displayName }
            : {}),
          ...(input.allowTefDownload !== undefined
            ? { allowTefDownload: input.allowTefDownload }
            : {}),
          ...(input.theme !== undefined ? { theme: input.theme } : {}),
        },
      });
      return toPublicAccount(body);
    },

    async deleteAccount(password: string): Promise<void> {
      // Sent as typed — the SERVER is authoritative on trimming: the
      // real backend trims here (trim-everywhere: register/login/
      // password-change all trim via requireString, so no stored hash
      // can end in whitespace); the mock still verifies raw (wire
      // divergence reported — reachable only for a trailing-space
      // registrant, since the mock trims at register too).
      await api.request<unknown>('DELETE', '/account', {
        body: { password },
      });
    },
  };
}
