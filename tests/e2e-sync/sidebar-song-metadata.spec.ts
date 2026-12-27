/**
 * Sidebar song-metadata lane — the CROSS-SURFACE proofs (05 FR-12.3
 * amendment; owner ruling verbatim: "should the artist and perhaps
 * other fields also be on the sidebar in the editor?" — approved
 * "ok, make it so.").
 *
 * The sidebar Song section's Artist + Copyright inputs dispatch the
 * SAME editor store actions the settings dialog routes the working
 * song through (editorStore.setSongArtist / setSongCopyright). These
 * pins prove the ONE-SOURCE-OF-TRUTH claim ACROSS SURFACES: a
 * sidebar edit lands on the record, the library row reflects it, and
 * the dialog prefills the SAME value — the two surfaces can never
 * disagree because there is only one action.
 *
 * Runs against the REAL backend, same-origin (the harness module doc
 * in ./helpers.ts): the library view is ACCOUNT-GATED (05 FR-1.1.4)
 * and never renders in the local-only suite, so the row-cell +
 * dialog pins live HERE (the library-tags lane's precedent). The
 * SURFACE pins (commit posture, one undo entry, narrow-column
 * layout) live in tests/e2e/sidebar-song-metadata.spec.ts.
 *
 * POSTURE NOTE: the sidebar route rides the DEBOUNCED autosave like
 * every record field (the ruling: "autosave rides like every record
 * field"); the dialog route flushes before reflecting. The pins wait
 * out the commit by polling the CACHE record (the write's landing
 * place) before navigating — the honest sequence, not a blind sleep.
 */

import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  BASE_URL,
  apiCreateSong,
  apiSongs,
  login,
  registerAndVerify,
  readCacheRecord,
  triggerDrain,
  uniqueUsername,
  waitFor,
} from './helpers';
import { testDocument } from '../../src/app/sync/fakes';
import { AUTOSAVE_DEBOUNCE_MS } from '../../src/app/storage/autosave';

interface Setup {
  page: Page;
  username: string;
}

/** Register → verify → login via the API, then boot the app (the
 *  /api/auth/me probe picks the session up) and wait for the first
 *  sync to settle (library.spec.ts pattern). */
async function setupLibraryPage(browser: Browser): Promise<Setup> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = uniqueUsername('sidebar-meta');
  await registerAndVerify(context.request, username);
  await login(context.request, username);
  await page.goto(`${BASE_URL}/`);
  // Fresh account → library landing; the suite opens a song as the
  // working song itself (openSongAsWorking).
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
  return { page, username };
}

/** Navigates to the library route (same-document hash navigation —
 *  the routing guard renders the view; library.spec.ts pattern). */
async function goToLibrary(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.location.hash = '#/library';
  });
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
}

/** Opens the song as the WORKING song (the sidebar edits the working
 *  song — the library row's title click is the open entry). */
async function openSongAsWorking(page: Page, songId: string): Promise<void> {
  await page
    .locator(`[data-song-id="${songId}"] [data-testid="library-row-title"]`)
    .click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

// ============================================================================
// 1. The artist lane — sidebar edit → library row cell → dialog
//    prefill (ONE source of truth across surfaces: the row cell and
//    the dialog field read the record the sidebar action landed on).
// ============================================================================
test('sidebar artist edit reaches the library row and the dialog prefill (one source of truth)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    // --- A song born UNATTRIBUTED (the record carries no artist):
    const song = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Sidebar Attribution',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await waitFor(
      () => apiSongs(request),
      (songs) => songs.length === 1,
      15_000,
      'the song reaches the client cache',
    );
    await goToLibrary(page);
    await expect(
      page.locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-artist"]`,
      ),
    ).toHaveText('—');

    // --- Make the song the WORKING song (the sidebar edits it):
    await openSongAsWorking(page, song.id);

    // --- EDIT IN THE SIDEBAR (the SAME store action the dialog
    // routes the working song through — empty posture: absent
    // renders as '', never 'null'):
    const artistInput = page.locator(
      '[data-testid="sidebar-song-artist-input"]',
    );
    await expect(artistInput).toHaveValue('');
    await artistInput.fill('The Eagles');
    await artistInput.press('Enter');
    await expect(artistInput).toHaveValue('The Eagles');

    // --- The debounced autosave carries the artist to the RECORD
    // (the sidebar route's posture — the dialog route flushes; the
    // ruling: "autosave rides like every record field"). Poll the
    // cache record (the write's landing place) rather than sleep
    // blind on the debounce window.
    const attributed = await waitFor(
      async () => {
        const record = await readCacheRecord(page, song.id);
        return record !== null && record.artist === 'The Eagles'
          ? record
          : null;
      },
      (record) => record !== null,
      AUTOSAVE_DEBOUNCE_MS + 10_000,
      'the record carries the sidebar-edited artist',
    );
    expect(attributed.artist).toBe('The Eagles');

    // --- The library row reflects it (the row reads the record the
    // action landed on — flush-before-reflect via the view's load):
    await goToLibrary(page);
    await expect(
      page.locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-artist"]`,
      ),
    ).toHaveText('The Eagles');

    // --- The DIALOG shows the SAME value (one source of truth
    // across surfaces — the dialog prefills from the record; had
    // the sidebar dispatched a DIFFERENT action or semantics, this
    // pin and the row pin above would disagree — the mutation-proof
    // the lane's ask):
    await page
      .locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-settings"]`,
      )
      .click();
    await expect(
      page.locator('[data-testid="song-settings-artist-input"]'),
    ).toHaveValue('The Eagles');
    await page.locator('[data-testid="song-settings-cancel"]').click();
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 2. The copyright lane — sidebar edit → the RECORD carries it + the
//    dialog prefills the SAME value (light: the TEF export's record
//    → header mapping is unit-pinned in tefExport.test.ts; the
//    surface proof is the record field + the prefill equality).
// ============================================================================
test('sidebar copyright edit lands on the record and prefills the dialog (same value)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    // --- A song born WITHOUT copyright (absent = no record value):
    const song = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Sidebar Copyright',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await waitFor(
      () => apiSongs(request),
      (songs) => songs.length === 1,
      15_000,
      'the song reaches the client cache',
    );
    await goToLibrary(page);
    await openSongAsWorking(page, song.id);

    // --- EDIT IN THE SIDEBAR (absent renders as ''; the store's
    // normalizer owns the trim/empty rule — trim on write):
    const copyrightInput = page.locator(
      '[data-testid="sidebar-song-copyright-input"]',
    );
    await expect(copyrightInput).toHaveValue('');
    await copyrightInput.fill('CC0 2026');
    await copyrightInput.press('Enter');
    await expect(copyrightInput).toHaveValue('CC0 2026');

    // --- The debounced autosave carries it to the RECORD field:
    const credited = await waitFor(
      async () => {
        const record = await readCacheRecord(page, song.id);
        return record !== null && record.copyright === 'CC0 2026'
          ? record
          : null;
      },
      (record) => record !== null,
      AUTOSAVE_DEBOUNCE_MS + 10_000,
      'the record carries the sidebar-edited copyright',
    );
    expect(credited.copyright).toBe('CC0 2026');

    // --- The DIALOG prefills the SAME value (record → dialog; the
    // export's record → TEF header mapping is unit-pinned — the
    // light surface proof stops here):
    await goToLibrary(page);
    await page
      .locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-settings"]`,
      )
      .click();
    await expect(
      page.locator('[data-testid="song-settings-copyright-input"]'),
    ).toHaveValue('CC0 2026');
    await page.locator('[data-testid="song-settings-cancel"]').click();
  } finally {
    await page.context().close();
  }
});
