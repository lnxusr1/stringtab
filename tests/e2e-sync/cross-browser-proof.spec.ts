/**
 * P2.4 CROSS-BROWSER PROOF (06 Phase 2 exit criteria, verbatim shape):
 *
 *   "register on browser A, create song; log in on browser B
 *    (different profile/device) — song present, editable, and
 *    changes propagate back to A after sync" (e2e).
 *
 * "Browser" = an isolated Playwright browser context (fresh profile:
 * separate IndexedDB + cookie jar — the persistence.spec.ts precedent
 * for profile isolation). Both contexts log into the SAME account
 * (FR-1.1.2: logging in from any browser/device shows the same
 * library; per-device cache).
 *
 * The proof walks the whole loop: A registers + creates + edits +
 * syncs; B logs in fresh (first login = full fetch — song PRESENT),
 * opens it, edits it, syncs (EDITABLE); A's next sync pulls B's
 * change and the editor shows it after a reload (PROPAGATES BACK).
 */

import { expect, test } from '@playwright/test';
import {
  BASE_URL,
  apiSong,
  expectSyncStatus,
  login,
  readCacheRecord,
  readCurrentSongPointer,
  registerAndVerify,
  setCurrentSongPointer,
  triggerDrain,
  uniqueUsername,
  waitFor,
  waitForOutboxCount,
  createFirstSongViaLibrary,
} from './helpers';

test('cross-browser: register on A + create; log in on B — present, editable, changes propagate back', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const username = uniqueUsername('e2esyncx');

  // --- Browser A: register + verify + login + app.
  const contextA = await browser.newContext();
  const pageA = await contextA.newPage();
  await registerAndVerify(contextA.request, username);
  await login(contextA.request, username);
  await pageA.goto(`${BASE_URL}/`);
  // Fresh account → library landing → the CTA creates the song; the
  // post-drain Synced assertion is the sync proof.
  await createFirstSongViaLibrary(pageA);

  // --- A edits the song (130), syncing it through the outbox.
  pageA.on('dialog', (dialog) => void dialog.accept());
  await waitForOutboxCount(pageA, 1);
  await triggerDrain(pageA);
  await expectSyncStatus(pageA, /Synced/);
  const songId = await readCurrentSongPointer(pageA);
  expect(songId).not.toBeNull();

  await pageA.locator('[aria-label="Increase tempo"]').click(); // 120 → 130
  await waitForOutboxCount(pageA, 1);
  await triggerDrain(pageA);
  await expectSyncStatus(pageA, /Synced/);
  let song = await apiSong(contextA.request, songId as string);
  expect(song.version).toBe(2);
  expect(song.document.tempo?.[0]?.bpm).toBe(130);

  // --- Browser B: a FRESH profile logging into the SAME account.
  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  await login(contextB.request, username);
  await pageB.goto(`${BASE_URL}/`);
  // B lands on the library (fresh cache); the SONG PRESENT cache
  // wait below is the sync proof.

  // SONG PRESENT: B's first login has no marker → full fetch → the
  // song lands in B's device cache with A's edit. POLLED, not one-shot
  // (P3.8 triage): boot() is fire-and-forget (main.tsx never blocks
  // the shell) and the status vocabulary carries no "booting" state —
  // "Synced" can render while the full fetch is still in flight, so
  // the one-shot read raced it in the full-suite context (the A-side
  // of this same test already polls — symmetric robustness; a real
  // regression still fails loudly at the timeout).
  await waitFor(
    () => readCacheRecord(pageB, songId as string),
    (record) => record.bpm === 130,
    15_000,
    "B's cache holds A's song with A's edit",
  );

  // EDITABLE: open it in B's editor (the working-song pointer seam —
  // the P2.9 library UI will own song opening; helpers.ts) and edit.
  await setCurrentSongPointer(pageB, songId as string);
  // Fresh load with an EMPTY hash: the landing URL is #library, and a
  // reload re-resolves the guard against that explicit route — the
  // editor default only resolves from the root.
  await pageB.goto(`${BASE_URL}/`);
  await expect(pageB.locator('[data-testid="editor-shell"]')).toBeVisible();
  await expect(pageB.locator('[data-testid="tempo-value"]')).toHaveText(
    '130 BPM',
  );
  await pageB.locator('[aria-label="Increase tempo"]').click(); // 130 → 140
  await waitForOutboxCount(pageB, 1);
  await triggerDrain(pageB);
  await expectSyncStatus(pageB, /Synced/);

  // The server holds B's edit (v3, 140)...
  song = await apiSong(contextB.request, songId as string);
  expect(song.version).toBe(3);
  expect(song.document.tempo?.[0]?.bpm).toBe(140);

  // ...and CHANGES PROPAGATE BACK TO A: A's next sync delta-pulls
  // B's change; the editor shows it after a reload.
  await triggerDrain(pageA);
  await waitFor(
    async () => {
      const record = await readCacheRecord(pageA, songId as string);
      return record?.version === 3 ? record : null;
    },
    (record) => record.bpm === 140,
    15_000,
    "A's cache reflects B's edit",
  );
  await pageA.reload();
  await expect(pageA.locator('[data-testid="tempo-value"]')).toHaveText(
    '140 BPM',
  );

  await contextA.close();
  await contextB.close();
});
