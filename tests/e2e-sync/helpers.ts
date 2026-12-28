/**
 * E2E helpers for the P2.4 sync proofs (tests/e2e-sync).
 *
 * The proofs run against the REAL backend (same-origin php -S —
 * tools/e2e/serve-real-backend.sh): register → verify (token parsed
 * from the MAIL_TRANSPORT=log capture — the auth-tests.sh precedent)
 * → login → the app's own /api/auth/me probe picks the session up.
 *
 * Network simulation, honestly: Playwright's context.setOffline
 * emulates the network but neither fires the browser's online/
 * offline events NOR flips navigator.onLine (it tracks the real OS
 * network state). A real browser DOES flip both on disconnect, so
 * the offline proof combines setOffline with setNavigatorOnline —
 * the same observable state a real disconnect produces. Drain
 * triggering likewise dispatches the real `online` event (the app's
 * REAL listener handles it; the wiring is unit-pinned in
 * drainTriggers.test.ts).
 */

import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const BASE_URL = 'http://127.0.0.1:8788';

const SERVER_LOG_PATH = fileURLToPath(
  new URL('../../tools/e2e/.server.log', import.meta.url),
);

/** Satisfies 05 FR-1.1.7 (≥ 12 chars) without composition rules. */
export const TEST_PASSWORD = 'correct-horse-battery-staple';

let sequence = 0;

/** Unique test username (05 FR-1.1.1a rules: starts with a letter,
 *  lowercase/digits/-/_, ≤ 32 chars). Namespaced 'e2esync-' so the
 *  global teardown can clean every run's accounts. */
export function uniqueUsername(prefix = 'e2esync'): string {
  sequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${sequence}`;
}

export async function registerAndVerify(
  request: APIRequestContext,
  username: string,
  baseUrl: string = BASE_URL,
): Promise<void> {
  const email = `${username}@example.com`;
  const register = await request.post(`${baseUrl}/api/auth/register`, {
    data: { username, password: TEST_PASSWORD, email, seed_demo: false },
  });
  expect(
    register.ok(),
    `register should succeed for ${username} (got ${register.status()})`,
  ).toBeTruthy();

  // Login is blocked until the email is verified (05 FR-1.1.1); the
  // verification link rides in the server log (MAIL_TRANSPORT=log).
  const token = await waitForVerifyToken(email);
  const verify = await request.get(`${baseUrl}/api/auth/verify?token=${token}`);
  expect(verify.ok(), 'the verify link should consume').toBeTruthy();
}

/** Registers WITHOUT verifying — the unverified-gating setup (05
 *  FR-1.1.1: login stays blocked until the link is consumed). */
export async function registerUnverified(
  request: APIRequestContext,
  username: string,
): Promise<string> {
  const email = `${username}@example.com`;
  const register = await request.post(`${BASE_URL}/api/auth/register`, {
    data: { username, password: TEST_PASSWORD, email, seed_demo: false },
  });
  expect(
    register.ok(),
    `register should succeed for ${username} (got ${register.status()})`,
  ).toBeTruthy();
  return email;
}

/** Polls the MAIL_TRANSPORT=log capture until a line for `email`
 *  carrying `marker` yields `pattern` (the auth-tests.sh grep
 *  precedent). A mid-write truncated line keeps polling (P2.9 fix: the
 *  old message fired even with NO matching line, sending the cap-spec
 *  failure hunt in the wrong direction) — a line only counts once the
 *  payload it carries is actually extractable. */
async function pollMailLine(
  email: string,
  marker: string,
  pattern: RegExp,
): Promise<RegExpExecArray> {
  const deadline = Date.now() + 10_000;
  let reason = 'server log not present yet';
  while (Date.now() < deadline) {
    if (existsSync(SERVER_LOG_PATH)) {
      const log = readFileSync(SERVER_LOG_PATH, 'utf8');
      const line = log
        .split('\n')
        .filter(
          (candidate) =>
            candidate.includes(`to=${email}`) && candidate.includes(marker),
        )
        .pop();
      if (line !== undefined) {
        const match = pattern.exec(line);
        if (match !== null) {
          return match;
        }
        reason = `log line present but nothing matched ${pattern}`;
      }
    } else {
      reason =
        'server log missing — the backend must be started via ' +
        'tools/e2e/serve-real-backend.sh (it captures the mail log)';
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(
    `mail capture (${marker}) not found for ${email}: ${reason} — the ` +
      'server that processed the registration may not be capturing its ' +
      "mail log (check the dedicated-instance specs' log wiring)",
  );
}

/** Shared capture parser: extracts the raw token from the last line
 *  for `email` carrying `marker`. */
async function waitForMailToken(
  email: string,
  marker: string,
): Promise<string> {
  const match = await pollMailLine(email, marker, /token=([0-9a-f]+)/);
  return match[1];
}

/** BOTH mailed links are SPA landing routes (AuthMailer pins the
 *  shape): <APP_URL>/#/verify?token= / <APP_URL>/#/reset?token=. The
 *  landing views consume the token via the unchanged /api/auth/*
 *  endpoints; this extracts the FULL link so the e2e opens it exactly
 *  as a user would. */
async function waitForMailLink(email: string, marker: string): Promise<string> {
  const linkPattern = new RegExp(`${marker}: (https?://\\S+)`);
  const match = await pollMailLine(email, marker, linkPattern);
  return match[1];
}

/** The verify-link capture (exported: the accounts suite drives the
 *  UI landing with it). */
export async function waitForVerifyToken(email: string): Promise<string> {
  return waitForMailToken(email, 'verify-link');
}

/** The mailed verification link — the landing route a browser click
 *  lands on. */
export async function waitForVerifyLink(email: string): Promise<string> {
  return waitForMailLink(email, 'verify-link');
}

/** The mailed password-reset link — the landing route a browser click
 *  lands on. */
export async function waitForResetLink(email: string): Promise<string> {
  return waitForMailLink(email, 'reset-link');
}

export async function login(
  request: APIRequestContext,
  username: string,
  baseUrl: string = BASE_URL,
): Promise<void> {
  const res = await request.post(`${baseUrl}/api/auth/login`, {
    data: { username, password: TEST_PASSWORD },
  });
  expect(
    res.ok(),
    `login should succeed for ${username} (got ${res.status()})`,
  ).toBeTruthy();
}

// ---------------------------------------------------------------------
// IndexedDB access (same in-page pattern as persistence.spec.ts)
// ---------------------------------------------------------------------

const DB_NAME = 'stringtab';
const DB_VERSION = 2; // P2.4 schema (outbox + session stores)

export interface OutboxEntryView {
  key: number;
  songId: string;
  op: string;
}

export async function readOutboxEntries(
  page: Page,
): Promise<OutboxEntryView[]> {
  return page.evaluate(
    async ({ dbName, dbVersion }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName, dbVersion);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const transaction = db.transaction('outbox', 'readonly');
        const store = transaction.objectStore('outbox');
        const values = await new Promise<unknown[]>((resolve, reject) => {
          const request = store.getAll();
          request.onsuccess = () => resolve(request.result as unknown[]);
          request.onerror = () => reject(request.error);
        });
        const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
          const request = store.getAllKeys();
          request.onsuccess = () => resolve(request.result as IDBValidKey[]);
          request.onerror = () => reject(request.error);
        });
        return keys.map((key, index) => ({
          key: Number(key),
          songId: String((values[index] as { songId?: unknown })?.songId ?? ''),
          op: String((values[index] as { op?: unknown })?.op ?? ''),
        }));
      } finally {
        db.close();
      }
    },
    { dbName: DB_NAME, dbVersion: DB_VERSION },
  );
}

/** Polls the outbox until at least `min` entries are committed
 *  (the SR-3 debounce makes commits asynchronous — persistence.spec
 *  precedent). */
export async function waitForOutboxCount(
  page: Page,
  min: number,
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let entries = await readOutboxEntries(page);
  while (entries.length < min && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    entries = await readOutboxEntries(page);
  }
  expect(
    entries.length,
    `outbox should hold ≥ ${min} entries (got ${entries.length})`,
  ).toBeGreaterThanOrEqual(min);
}

export interface CachedSongView {
  id: string;
  title: string;
  version?: number;
  bpm: number | null;
  /** Sidebar song-metadata lane: the record's artist (null =
   *  unattributed) — additive projection for the cross-surface pin
   *  (field-level consumers keep their existing assertions). */
  artist: string | null;
  /** Sidebar song-metadata lane: the record's copyright (null =
   *  absent) — same additive posture as artist. */
  copyright: string | null;
}

export async function readCacheRecord(
  page: Page,
  songId: string,
): Promise<CachedSongView | null> {
  return page.evaluate(
    async ({ dbName, dbVersion, id }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName, dbVersion);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const record = await new Promise<unknown>((resolve, reject) => {
          const transaction = db.transaction('songs', 'readonly');
          const request = transaction.objectStore('songs').get(id);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        if (record === undefined || record === null) {
          return null;
        }
        const candidate = record as {
          id?: string;
          title?: string;
          version?: number;
          artist?: string | null;
          copyright?: string | null;
          document?: { tempo?: { bpm?: number }[] };
        };
        return {
          id: String(candidate.id ?? id),
          title: String(candidate.title ?? ''),
          version: candidate.version,
          bpm: candidate.document?.tempo?.[0]?.bpm ?? null,
          artist: candidate.artist ?? null,
          copyright: candidate.copyright ?? null,
        };
      } finally {
        db.close();
      }
    },
    { dbName: DB_NAME, dbVersion: DB_VERSION, id: songId },
  );
}

export async function readCurrentSongPointer(
  page: Page,
): Promise<string | null> {
  return page.evaluate(
    async ({ dbName, dbVersion }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName, dbVersion);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const value = await new Promise<unknown>((resolve, reject) => {
          const transaction = db.transaction('meta', 'readonly');
          const request = transaction.objectStore('meta').get('currentSongId');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        return typeof value === 'string' ? value : null;
      } finally {
        db.close();
      }
    },
    { dbName: DB_NAME, dbVersion: DB_VERSION },
  );
}

/** Sets the working-song pointer — the P1.11 mechanism the boot
 *  hydration keys on. The P2.9 library UI will own song opening;
 *  until then this is the honest seam for "open song X" (documented
 *  in the chunk report). */
export async function setCurrentSongPointer(
  page: Page,
  songId: string,
): Promise<void> {
  await page.evaluate(
    async ({ dbName, dbVersion, id }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName, dbVersion);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const transaction = db.transaction('meta', 'readwrite');
          transaction.objectStore('meta').put(id, 'currentSongId');
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error);
        });
      } finally {
        db.close();
      }
    },
    { dbName: DB_NAME, dbVersion: DB_VERSION, id: songId },
  );
}

// ---------------------------------------------------------------------
// Drain triggering + status assertions
// ---------------------------------------------------------------------

/** Fires the app's real `online` trigger listener (see module doc). */
export async function triggerDrain(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'));
  });
}

/** Library-surface settle point: the appbar pill goes idle — queue
 * empty and no drain running. The editor's sync-status text surface is
 * not mounted on #/library, so landing-surface tests settle on the
 * pill instead of expectSyncStatus. */
export async function expectQueueDrained(page: Page): Promise<void> {
  await expect(
    page.locator('[data-testid="library-sync-pill"]'),
  ).toHaveClass(/library-sync-pill-idle/);
}

/**
 * Pairs context.setOffline with the navigator.onLine flip + event a
 * REAL disconnect produces (Playwright's emulation provides neither
 * — see module doc). `false` shadows the getter with an offline
 * value and fires `offline`; `true` restores the native getter and
 * fires `online` (which is itself a drain trigger).
 *
 * NOTE: the shadow does NOT survive page reloads (fresh document) —
 * re-apply it after reloading while offline.
 */
export async function setNavigatorOnline(
  page: Page,
  online: boolean,
): Promise<void> {
  await page.evaluate((value: boolean) => {
    const navigatorRecord = navigator as unknown as Record<string, unknown>;
    if (value) {
      // Restore the native prototype getter (delete the instance
      // shadow) so the app reads the REAL network state again.
      delete navigatorRecord.onLine;
    } else {
      Object.defineProperty(navigator, 'onLine', {
        get: () => false,
        configurable: true,
      });
    }
    window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  }, online);
}

export async function expectSyncStatus(
  page: Page,
  pattern: RegExp,
  timeoutMs = 15_000,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const text = await page
          .locator('[data-testid="sync-status"]')
          .textContent();
        return text ?? '';
      },
      { timeout: timeoutMs, message: `sync status matching ${pattern}` },
    )
    .toMatch(pattern);
}

export async function syncStatusText(page: Page): Promise<string> {
  return (
    (await page.locator('[data-testid="sync-status"]').textContent()) ?? ''
  );
}

/** Pins the FR-12.2.2 dot affordance per phase: the dot's CLASS
 *  carries the sync state (`.sync-dot--offline` etc., SyncIndicator),
 *  not just the text — the color/shape affordance is part of the
 *  proof. Polls: the status store updates asynchronously relative to
 *  the action that caused it. */
export async function expectSyncDotState(
  page: Page,
  state: string,
  timeoutMs = 15_000,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const className = await page
          .locator('[data-testid="sync-dot"] .sync-dot')
          .getAttribute('class');
        return className ?? '';
      },
      {
        timeout: timeoutMs,
        message: `sync dot class .sync-dot--${state}`,
      },
    )
    .toContain(`sync-dot--${state}`);
}

// ---------------------------------------------------------------------
// API assertions (cookie-shared request contexts)
// ---------------------------------------------------------------------

export interface ApiSongItem {
  id: string;
  title: string;
  version: number;
  updatedAt: string;
  slug?: string;
  deletedAt?: string;
  /** Artist lane (05 FR-1.2 amendment): the server always serializes
   *  the artist field (null = unattributed) — optional here so the
   *  list-item shape stays assignable. */
  artist?: string | null;
  /** Library-tags lane (05 FR-1.2 amendment): the server always
   *  serializes the tag list as an array — optional here so the
   *  list-item shape (metadata-only, no tags) stays assignable. */
  tags?: string[];
  /** Comments/copyright lane (owner request): the server always
   *  serializes the header text fields (null = the record carries no
   *  value) — optional here so the list-item shape stays assignable. */
  comments?: string | null;
  copyright?: string | null;
}

export async function apiSongs(
  request: APIRequestContext,
  baseUrl: string = BASE_URL,
): Promise<ApiSongItem[]> {
  const res = await request.get(`${baseUrl}/api/songs`);
  expect(
    res.ok(),
    `song list should be readable (${res.status()})`,
  ).toBeTruthy();
  const body = (await res.json()) as { songs: ApiSongItem[] };
  return body.songs;
}

export async function apiSong(
  request: APIRequestContext,
  songId: string,
  baseUrl: string = BASE_URL,
): Promise<ApiSongItem & { document: { tempo?: { bpm?: number }[] } }> {
  const res = await request.get(`${baseUrl}/api/songs/${songId}`);
  expect(
    res.ok(),
    `song ${songId} should be readable (${res.status()})`,
  ).toBeTruthy();
  return (await res.json()) as ApiSongItem & {
    document: { tempo?: { bpm?: number }[] };
  };
}

/** Creates a song through the REAL API (the P2.9 library proofs seed
 *  the account server-side; the client learns the songs through the
 *  sync layer's pull — same path a second device takes). The caller
 *  supplies a document that passes the cache-grade validator (the
 *  restore path runs the same guard on imported documents). */
export async function apiCreateSong(
  request: APIRequestContext,
  input: {
    id: string;
    title: string;
    document: unknown;
    artist?: string | null;
    /** Library-tags lane: create-on-use — the wire carries the raw
     *  list (the server normalizes on write). */
    tags?: string[];
    /** Comments/copyright lane: create-on-use — the wire carries the
     *  header text (the server stores it verbatim; the client's
     *  normalizer owns the trim/empty rule on write surfaces). */
    comments?: string;
    copyright?: string;
  },
  baseUrl: string = BASE_URL,
): Promise<ApiSongItem & { slug: string }> {
  const res = await request.post(`${baseUrl}/api/songs`, {
    data: {
      id: input.id,
      title: input.title,
      document: input.document,
      ...(input.artist !== undefined ? { artist: input.artist } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
      ...(input.comments !== undefined ? { comments: input.comments } : {}),
      ...(input.copyright !== undefined ? { copyright: input.copyright } : {}),
    },
  });
  expect(
    res.ok(),
    `song create should succeed for "${input.title}" (got ${res.status()})`,
  ).toBeTruthy();
  return (await res.json()) as ApiSongItem & { slug: string };
}

/** Tombstones a song through the REAL API (the backup-cycle proof's
 *  "wipe account" step — 06 exit wording). */
export async function apiDeleteSong(
  request: APIRequestContext,
  songId: string,
  baseUrl: string = BASE_URL,
): Promise<void> {
  const res = await request.delete(`${baseUrl}/api/songs/${songId}`);
  expect(
    res.ok(),
    `song delete should succeed for ${songId} (got ${res.status()})`,
  ).toBeTruthy();
}

/** Polls the server until `condition` holds (drain completion is
 *  asynchronous — the UI status is the fast signal, the API is the
 *  ground truth). */
export async function waitFor<T>(
  probe: () => Promise<T | null>,
  condition: (value: T) => boolean,
  timeoutMs = 15_000,
  description = 'condition',
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let value = await probe();
  while ((value === null || !condition(value)) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    value = await probe();
  }
  expect(
    value !== null && condition(value),
    `server state: ${description}`,
  ).toBeTruthy();
  return value as T;
}

/** Polls the device cache until the song record lands (waitForOutboxCount
 *  pattern — the boot full-fetch is fire-and-forget and the FR-1.2.3
 *  status vocabulary carries no "booting" state, so "Synced" can render
 *  while the first-login pull is still in flight; P3.8 triage: the
 *  one-shot reads raced it in the full-suite context — cross-browser-
 *  proof, sharing, conflict-proof). Use as the precondition before
 *  setCurrentSongPointer + reload: hydration keys on the cache record.
 *  A real regression (the record never landing) fails loudly at the
 *  timeout — the poll asserts the same contract, minus the race. */
export async function waitForSongInCache(
  page: Page,
  songId: string,
  timeoutMs = 15_000,
): Promise<CachedSongView> {
  const deadline = Date.now() + timeoutMs;
  let record = await readCacheRecord(page, songId);
  while (record === null && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    record = await readCacheRecord(page, songId);
  }
  expect(
    record !== null,
    `song ${songId} should land in the device cache (boot full-fetch)`,
  ).toBeTruthy();
  return record as CachedSongView;
}

/** A fresh account lands on the LIBRARY with the seeded demo song as
 *  its first row (owner decision 2026-12-28) — the creation path is
 *  the persistent toolbar button. Asserts the landing, takes the
 *  button, and confirms the editor. */
export async function createFirstSongViaLibrary(page: Page): Promise<void> {
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
  await page.locator('[data-testid="library-new-song"]').click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}
