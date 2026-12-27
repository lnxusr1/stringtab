/**
 * API fetch wrapper (P2.4; SR-1 — no fetch calls outside
 * src/app/storage/; 02 §Backend error contract).
 *
 * Same-origin story (02 Q4): the app and `/api` share one origin
 * (php -S serves dist/ + /api on 8788 — docs/development-setup.md
 * addendum), so the session cookie (httpOnly, SameSite=Lax) rides
 * along with DEFAULT fetch cookie behavior — no `credentials:
 * "include"`, no CORS, nowhere. `VITE_API_BASE` overrides the base
 * (defaults to same-origin `/api`; a Vite dev proxy or the mock keep
 * the same-origin property — docs/mock-server.md).
 *
 * Error mapping (02 §Backend): every failure surfaces as either an
 * {@link ApiError} (the server answered with the contract envelope
 * `{error: {code, message}}`) or a {@link NetworkError} (the server
 * never answered — offline, DNS, refused). The sync layer branches on
 * exactly those two shapes (SY-7: 401 pauses the drain, permanent 4xx
 * quarantines, 5xx/network retries).
 */

/** The fetch never completed (offline, DNS, refused connection...).
 *  Distinct from an HTTP answer — the sync layer retries these on the
 *  next drain trigger (03 SY-7). */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super(
      `network request failed: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
    this.name = 'NetworkError';
  }
}

/** A server answer outside the 2xx range, carrying the 02 contract
 *  code (`stale_version`, `song_limit_reached`, ...). `retryAfterMs`
 *  is populated from `Retry-After` on 429 responses. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiClientOptions {
  /** Base URL (no trailing slash). Defaults to `VITE_API_BASE` or
   *  same-origin `/api`. */
  readonly baseUrl?: string;
  /** Injected fetch (tests); defaults to `globalThis.fetch`. */
  readonly fetchImpl?: typeof fetch;
}

export interface RequestOptions {
  readonly query?: Readonly<Record<string, string | undefined>>;
  readonly body?: unknown;
}

export interface ApiClient {
  /** Performs the request and resolves the parsed JSON body.
   *  @throws ApiError | NetworkError */
  request<T>(
    method: string,
    path: string,
    options?: RequestOptions,
  ): Promise<T>;
  readonly baseUrl: string;
}

/** .env.example default (02 §Backend assumes `/api` same-origin). */
const DEFAULT_BASE_URL = '/api';

function resolveBaseUrl(): string {
  const configured = import.meta.env?.VITE_API_BASE;
  const base =
    typeof configured === 'string' && configured !== ''
      ? configured
      : DEFAULT_BASE_URL;
  return base.replace(/\/+$/, '');
}

function buildUrl(
  baseUrl: string,
  path: string,
  query?: Readonly<Record<string, string | undefined>>,
): string {
  let url = `${baseUrl}${path}`;
  if (query) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        params.append(key, value);
      }
    }
    const search = params.toString();
    if (search !== '') {
      url += `?${search}`;
    }
  }
  return url;
}

/** Parses the 02 error envelope; falls back to a status-derived code
 *  when the body is missing/unparseable (a proxy error page, not the
 *  contract — the status is still the truth).
 *
 *  EXPORTED since P3.5: shareApi's BINARY .tef fetch cannot ride
 *  ApiClient.request (JSON-only) and must map failures onto the same
 *  two shapes — one parser, no fork. */
export function errorFromResponse(
  status: number,
  body: unknown,
  retryAfterMs?: number,
): ApiError {
  const envelope = (body as { error?: { code?: unknown; message?: unknown } })
    ?.error;
  const code =
    typeof envelope?.code === 'string' && envelope.code !== ''
      ? envelope.code
      : `http_${status}`;
  const message =
    typeof envelope?.message === 'string' && envelope.message !== ''
      ? envelope.message
      : `request failed with status ${status}`;
  return new ApiError(status, code, message, retryAfterMs);
}

/** EXPORTED since P3.5 — see errorFromResponse (the binary .tef
 *  fetch shares the mapping). */
export function retryAfterMsFrom(headers: Headers): number | undefined {
  const raw = headers.get('Retry-After');
  if (raw === null) {
    return undefined;
  }
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 0
    ? Math.round(seconds * 1000)
    : undefined;
}

export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const baseUrl = options.baseUrl ?? resolveBaseUrl();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  return {
    baseUrl,

    async request<T>(
      method: string,
      path: string,
      requestOptions: RequestOptions = {},
    ): Promise<T> {
      const url = buildUrl(baseUrl, path, requestOptions.query);
      const init: RequestInit = { method };
      if (requestOptions.body !== undefined) {
        init.headers = { 'Content-Type': 'application/json' };
        init.body = JSON.stringify(requestOptions.body);
      }

      let response: Response;
      try {
        response = await fetchImpl(url, init);
      } catch (error) {
        throw new NetworkError(error);
      }

      let parsed: unknown;
      try {
        parsed = await response.json();
      } catch {
        parsed = null;
      }

      if (!response.ok) {
        throw errorFromResponse(
          response.status,
          parsed,
          retryAfterMsFrom(response.headers),
        );
      }
      if (parsed === null) {
        // 2xx with a body that is not JSON — an API surface that is
        // not there (e.g. an SPA fallback answering /api). Not a
        // contract error; the session probe maps it to "anonymous"
        // (local-only mode) rather than wedging the boot.
        throw new ApiError(
          response.status,
          'invalid_response',
          'response body is not JSON',
        );
      }
      return parsed as T;
    },
  };
}

/** The minimal account facts the app needs from `GET /api/auth/me`
 *  (02 §Backend; the full account shape is the P2.5 UI's business). */
export interface ProbedAccount {
  readonly id: string;
  readonly username: string;
  readonly email: string | null;
  readonly displayName: string | null;
}

export type SessionProbeResult =
  /** The cookie's session is live — sync machinery activates. */
  | { readonly kind: 'authenticated'; readonly account: ProbedAccount }
  /** No live session (401), or no API surface on this origin at all
   *  (a 200 HTML shell from a static preview): local-only mode. */
  | { readonly kind: 'anonymous' }
  /** The server could not be reached or errored — the caller keeps
   *  any cached session state and degrades to the offline posture
   *  (02 §PWA: auth offline stays usable for cached content). */
  | { readonly kind: 'unreachable'; readonly error: unknown };

function toProbedAccount(value: unknown): ProbedAccount | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.id !== 'string' ||
    typeof candidate.username !== 'string'
  ) {
    return null;
  }
  return {
    id: candidate.id,
    username: candidate.username,
    email: typeof candidate.email === 'string' ? candidate.email : null,
    displayName:
      typeof candidate.displayName === 'string' ? candidate.displayName : null,
  };
}

/** Probes the session (`GET /api/auth/me`). Never throws — the boot
 *  path maps the result onto session states (SY-7's 401 handling
 *  starts here). */
export async function probeSession(
  api: ApiClient,
): Promise<SessionProbeResult> {
  let body: unknown;
  try {
    body = await api.request<unknown>('GET', '/auth/me');
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 401) {
        return { kind: 'anonymous' };
      }
      // A 2xx-with-non-JSON answer surfaces as a status-bearing
      // ApiError too: no API surface here → local-only, not an error
      // state (static preview serving dist/ without a backend).
      if (error.code === 'invalid_response' || error.status === 404) {
        return { kind: 'anonymous' };
      }
    }
    return { kind: 'unreachable', error };
  }
  const account = toProbedAccount(body);
  if (account === null) {
    // 200 JSON that is not an account — not the contract surface we
    // expect; treat as no session rather than wedging the boot.
    return { kind: 'anonymous' };
  }
  return { kind: 'authenticated', account };
}
