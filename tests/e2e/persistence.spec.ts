/**
 * P1.8 persistence e2e (06 Phase 1 exit criteria, persistence bullet).
 *
 * Runs against `npm run preview` (PROD build) per playwright.config.ts.
 * Playwright context isolation gives every test a fresh browser
 * profile — IndexedDB does NOT leak between tests (verified by test
 * (c), which also exercises an explicit cache wipe). WITHIN one test,
 * closing the page and opening a new one in the SAME context keeps the
 * profile — that is the "reopen the tab" simulation.
 *
 * The three protocol variants (06 wording):
 *  (a) last edit made → SR-3 ≥2 s debounce window elapses (the write
 *      is COMMITTED — verified by reading IndexedDB directly) → tab
 *      killed → reopen → edit present;
 *  (b) graceful-close variant: kill right AFTER the visibilitychange
 *      flush hook fires. The "hook, not timer" proof is anchored to
 *      the EDIT timestamp, not to the poll start: the poll deadline
 *      is tEdit + debounce − margin, so whatever the round-trips
 *      cost, the commit must land ≥ margin ms before the debounce
 *      could have fired — machine-speed-independent (chunk-4
 *      review #4);
 *  (c) fresh install (cleared IDB) → seed loads.
 *
 * The observable edit is the tempo stepper (document state, no extra
 * UI needed): seed 120 BPM → +10 → 130 BPM.
 */

import { expect, test } from '@playwright/test';
import { AUTOSAVE_DEBOUNCE_MS } from '../../src/app/storage/autosave';

const DB_NAME = 'stringtab';
// P2.4 bumped the schema to v2 (outbox + session stores — idb.ts).
// Opening a lower version against a v2 database is a VersionError,
// so the reader must ask for the CURRENT version.
const DB_VERSION = 2;
const SONGS_STORE = 'songs';
const SEED_SONG_ID = 'seed-song-guitar-0001';

/** Reads the cached tempo BPM straight from IndexedDB (null = no
 *  record / not committed). Used to prove WHEN the write committed. */
function readCachedTempoBpm(page: import('@playwright/test').Page) {
  return page.evaluate(
    async ({ dbName, dbVersion, storeName, songId }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName, dbVersion);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const record = await new Promise<unknown>((resolve, reject) => {
          const transaction = db.transaction(storeName, 'readonly');
          const request = transaction.objectStore(storeName).get(songId);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        if (!record || typeof record !== 'object') {
          return null;
        }
        const document = (
          record as { document?: { tempo?: { bpm?: number }[] } }
        ).document;
        return document?.tempo?.[0]?.bpm ?? null;
      } finally {
        db.close();
      }
    },
    {
      dbName: DB_NAME,
      dbVersion: DB_VERSION,
      storeName: SONGS_STORE,
      songId: SEED_SONG_ID,
    },
  );
}

async function openEditor(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** Clicks +10 on the tempo stepper and returns the epoch-ms timestamp
 *  captured just BEFORE the click — the moment the document mutation
 *  (and thus the SR-3 debounce window) starts. */
async function bumpTempo(
  page: import('@playwright/test').Page,
): Promise<number> {
  const editedAtMs = Date.now();
  await page
    .locator(
      '[data-testid="tempo-stepper"] button[aria-label="Increase tempo"]',
    )
    .click();
  await expect(page.locator('[data-testid="tempo-value"]')).toHaveText(
    '130 BPM',
  );
  return editedAtMs;
}

test.describe('local persistence (P1.8 / SR-3)', () => {
  test('(a) edit + debounce elapse + hard tab kill survives reopen', async ({
    page,
    context,
  }) => {
    await openEditor(page);
    await bumpTempo(page);

    // The SR-3 ≥2 s debounce window must elapse BEFORE the kill —
    // poll IDB until the write is committed (06 exit-criteria wording).
    await expect
      .poll(() => readCachedTempoBpm(page), { timeout: 8000 })
      .toBe(130);

    // Hard kill AFTER the commit: page.close() without
    // runBeforeUnload runs no flush hooks — the reopen must still
    // see the edit because the debounced write already landed.
    await page.close();

    const reopened = await context.newPage();
    await openEditor(reopened);
    await expect(reopened.locator('[data-testid="tempo-value"]')).toHaveText(
      '130 BPM',
    );
    await expect(reopened.locator('[data-testid="song-title"]')).toHaveText(
      'Seed Riff',
    );
  });

  test('(b) graceful close: kill right after the visibilitychange flush', async ({
    page,
    context,
  }) => {
    await openEditor(page);
    const editedAtMs = await bumpTempo(page);

    // Fire the flush hook well inside the debounce window, then
    // require the commit to land BEFORE the debounce could.
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => true,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // The "hook, not timer" proof, machine-speed-independent
    // (chunk-4 review #6): the poll deadline is anchored to the EDIT,
    // not to the poll start. Absolute deadline = tEdit + debounce −
    // margin: whatever the round-trips above cost, the commit must
    // land ≥ margin ms before the 2 s debounce could have fired. A
    // slow machine shrinks the poll window — it cannot make the
    // window vacuous (a fixed 1500 ms poll starting late could run
    // PAST the debounce and prove nothing).
    const marginMs = 800;
    const elapsedSinceEditMs = Date.now() - editedAtMs;
    await expect
      .poll(() => readCachedTempoBpm(page), {
        timeout: Math.max(
          1,
          AUTOSAVE_DEBOUNCE_MS - elapsedSinceEditMs - marginMs,
        ),
      })
      .toBe(130);

    // Graceful-close path proven; now kill the tab (the browser would
    // suspend/close here) and reopen.
    await page.close();
    const reopened = await context.newPage();
    await openEditor(reopened);
    await expect(reopened.locator('[data-testid="tempo-value"]')).toHaveText(
      '130 BPM',
    );
  });

  test('(c) fresh install (empty IDB) falls back to the seed song', async ({
    page,
  }) => {
    // Playwright context isolation = the "cleared IDB" scenario (task
    // wording): every test gets a fresh browser profile, so this page
    // starts with NO StringTab database. (An in-context wipe cannot
    // simulate it: the SR-3 pagehide flush rewrites the current
    // document on reload — by design.)
    await openEditor(page);

    // Verify the isolation: the app opened its DB on load, but the
    // songs store is empty (null = no record for the working song).
    await expect.poll(() => readCachedTempoBpm(page)).toBe(null);

    // …and the seed is the fallback hydration shows:
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      'Seed Riff',
    );
    await expect(page.locator('[data-testid="tempo-value"]')).toHaveText(
      '120 BPM',
    );

    // Contrast with tests (a)/(b): the SAME cache layer hydrates the
    // edited record when one exists — the seed here is a fallback,
    // not the only path.
  });
});
