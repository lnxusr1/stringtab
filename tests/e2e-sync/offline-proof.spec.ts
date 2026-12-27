/**
 * P2.4 OFFLINE PROOF (06 Phase 2 exit criteria, verbatim shape):
 *
 *   "disconnect network, edit + create songs, reload app offline,
 *    reconnect — outbox drains, no data loss, conflict path not
 *    triggered (SY-5 status UI visible throughout)" (e2e).
 *
 * The observable edit is the tempo stepper (document state, no extra
 * UI); the sync dot's status text carries the SY-5 states at every
 * phase. Songs are created through the REAL New Song action, so the
 * whole path (client UUID → outbox → drain) is product code.
 *
 * Runs against the REAL backend, same-origin (see the module doc of
 * ./helpers.ts and playwright.sync.config.ts).
 */

import { expect, test } from '@playwright/test';
import {
  BASE_URL,
  apiSong,
  apiSongs,
  expectSyncDotState,
  expectSyncStatus,
  login,
  readCurrentSongPointer,
  registerAndVerify,
  setNavigatorOnline,
  syncStatusText,
  triggerDrain,
  uniqueUsername,
  waitFor,
  waitForOutboxCount,
} from './helpers';

test('offline edit + create survive reload and reconnect, draining without loss', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = uniqueUsername();

  try {
    // --- Online setup: register + verify + login via the API; the
    // app's own /api/auth/me probe picks the session up on load.
    await registerAndVerify(context.request, username);
    await login(context.request, username);
    await page.goto(`${BASE_URL}/`);
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await expectSyncStatus(page, /Synced/);
    // FR-12.2.2 affordance per phase: the dot CLASS pins the state,
    // not just the text (every phase below carries the pair).
    await expectSyncDotState(page, 'synced');

    // --- Create song #1 through the real New Song action (the
    // confirm-on-swap guard fires: the seed carries notes).
    page.on('dialog', (dialog) => void dialog.accept());
    await page.locator('[data-testid="new-song"]').click();
    await waitForOutboxCount(page, 1); // the create entry commits
    await triggerDrain(page); // push it
    await expectSyncStatus(page, /Synced/);
    const song1Id = await readCurrentSongPointer(page);
    expect(song1Id).not.toBeNull();
    await waitFor(
      async () => {
        const songs = await apiSongs(context.request);
        return songs.length >= 1 ? songs : null;
      },
      (songs) => songs.length === 1,
      15_000,
      'song #1 reaches the server',
    );

    // --- Edit song #1 (tempo 120 → 130), commit, drain (v2).
    await page.locator('[aria-label="Increase tempo"]').click();
    await waitForOutboxCount(page, 1);
    await triggerDrain(page);
    await expectSyncStatus(page, /Synced/);
    let song1 = await apiSong(context.request, song1Id as string);
    expect(song1.version).toBe(2);
    expect(song1.document.tempo?.[0]?.bpm).toBe(130);

    // --- GO OFFLINE: edit song #1 (→ 140) AND create song #2
    // (edited to 130 — the edit rides song #2's pending create,
    // whole-document snapshots, 03 Q6). setOffline emulates the
    // network; setNavigatorOnline adds the onLine flip + event a
    // REAL disconnect produces (helpers.ts module doc).
    //
    // Sequencing note: song #1's edit is committed BEFORE the song
    // swap — the SR-3 trailing debounce commits the CURRENT state,
    // and a mid-window swap would drop the previous song's
    // uncommitted edit (P1 residual class, reported for P2.9's song
    // switcher). The guard dialog only covers songs WITH notes.
    await context.setOffline(true);
    await setNavigatorOnline(page, false);
    await page.locator('[aria-label="Increase tempo"]').click(); // song1 → 140
    await waitForOutboxCount(page, 1); // song1's edit commits first
    await page.locator('[data-testid="new-song"]').click(); // song #2 (no guard: song1 has no notes)
    await page.locator('[aria-label="Increase tempo"]').click(); // song2 → 130
    await waitForOutboxCount(page, 2); // song1 update + song2 create
    // SY-5 status UI visible throughout — the offline state with
    // the pending count (02 §PWA wording).
    await expectSyncStatus(page, /Offline/);
    await expectSyncStatus(page, /2 changes/);
    await expectSyncDotState(page, 'offline');

    // --- RELOAD OFFLINE: boot from cache; the session shadow keeps
    // sync armed; the working song (song #2) hydrates with its
    // committed edit. The onLine shadow does not survive the
    // reload (fresh document) — re-apply it.
    await page.reload();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await setNavigatorOnline(page, false);
    await expectSyncStatus(page, /Offline/);
    await expectSyncDotState(page, 'offline');
    await expect(page.locator('[data-testid="tempo-value"]')).toHaveText(
      '130 BPM',
    );

    // --- RECONNECT: the outbox drains — no loss, conflict path not
    // triggered.
    await context.setOffline(false);
    await setNavigatorOnline(page, true); // restores onLine + fires `online`
    await triggerDrain(page);
    await expectSyncStatus(page, /Synced/);
    await expectSyncDotState(page, 'synced');

    // Ground truth at the server (the API is the system of record):
    await waitFor(
      async () => {
        const songs = await apiSongs(context.request);
        return songs.length >= 2 ? songs : null;
      },
      (songs) => songs.length === 2,
      15_000,
      'both songs reach the server',
    );
    song1 = await apiSong(context.request, song1Id as string);
    expect(song1.version).toBe(3);
    expect(song1.document.tempo?.[0]?.bpm).toBe(140);
    const song2Id = (await apiSongs(context.request)).find(
      (song) => song.id !== song1Id,
    )?.id;
    expect(song2Id).toBeDefined();
    const song2 = await apiSong(context.request, song2Id as string);
    expect(song2.version).toBe(1);
    expect(song2.document.tempo?.[0]?.bpm).toBe(130);

    // Exit-criteria wording: "conflict path not triggered".
    const statusText = await syncStatusText(page);
    expect(statusText).not.toContain('Conflict');
    expect(statusText).toContain('Synced');
  } finally {
    await context.close();
  }
});
