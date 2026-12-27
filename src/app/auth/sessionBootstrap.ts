/**
 * Boot session probe (P2.5) — classifies `GET /api/auth/me` for the
 * ROUTING guard, which needs a finer answer than the sync layer's
 * probeSession (api.ts):
 *
 *   authenticated — live session → editor + account menu.
 *   anonymous     — a REAL 401 from an auth surface that exists →
 *                   the login/register views are the landing.
 *   no-api        — no API surface on this origin (static preview,
 *                   SPA fallback HTML): P1 local-only mode — the
 *                   editor stays the default view (P1 suites and
 *                   offline-first posture depend on this).
 *   unreachable   — offline / server error: keep the local-only
 *                   posture (02 §PWA: cached content stays usable);
 *                   the sync layer's session shadow decides the rest.
 *
 * The sync layer runs its own probe internally (syncingRepository
 * boot) — two cheap, unthrottled GETs at boot (02 Q7 exempts
 * /api/auth/me). Judgment call, reported: the alternative is a
 * memoized shared probe feeding both consumers, which couples the
 * sync composition to the UI's routing needs for one request.
 */

import { ApiError, NetworkError } from '../storage/api';
import type { AuthApi, PublicAccount } from '../storage/authApi';

export type SessionBootstrapResult =
  | { readonly kind: 'authenticated'; readonly account: PublicAccount }
  | { readonly kind: 'anonymous' }
  | { readonly kind: 'no-api' }
  | { readonly kind: 'unreachable'; readonly error: unknown };

export async function bootstrapSession(
  authApi: AuthApi,
): Promise<SessionBootstrapResult> {
  try {
    const account = await authApi.me();
    return { kind: 'authenticated', account };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 401) {
        // The auth surface answered — no live session.
        return { kind: 'anonymous' };
      }
      if (error.code === 'invalid_response' || error.status === 404) {
        // 2xx-with-HTML (SPA fallback) or a plain 404: there is no
        // API here to show auth views against.
        return { kind: 'no-api' };
      }
    }
    if (!(error instanceof NetworkError)) {
      console.error('Session bootstrap probe failed unexpectedly', error);
    }
    // NetworkError, 5xx, anything else: degraded posture.
    return { kind: 'unreachable', error };
  }
}
