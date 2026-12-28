/**
 * P2.9 LIBRARY UI PROOFS (06 Phase 2 exit criteria: "Library:
 * FR-1.2.1–1.2.5 each demoable ... backup→restore cycle verified
 * (export, wipe account, restore, compare)").
 *
 * Runs against the REAL backend, same-origin (the harness module doc
 * in ./helpers.ts + playwright.sync.config.ts — the P2.4/P2.5 style
 * this chunk extends). The FR-1.2.6 cap-error path lives in
 * ./library-cap.spec.ts (it needs a DEDICATED server instance with a
 * lowered MAX_SONGS_PER_ACCOUNT — 06 exit: "demoable with a lowered
 * test limit").
 *
 * The headline proof is the P2.4 finding (docs/sync-layer.md
 * "Trailing debounce + song swap"): the library switcher flushes
 * before swapping, so an edit made inside the debounce window
 * survives the swap. The proof pins its premise (the swap lands
 * INSIDE the window) so it can never pass vacuously.
 */

import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  BASE_URL,
  apiCreateSong,
  apiDeleteSong,
  apiSong,
  apiSongs,
  createFirstSongViaLibrary,
  expectQueueDrained,
  login,
  registerAndVerify,
  setNavigatorOnline,
  triggerDrain,
  uniqueUsername,
  waitFor,
  waitForOutboxCount,
  expectSyncStatus,
  readCacheRecord,
  readOutboxEntries,
} from './helpers';
import { testDocument } from '../../src/app/sync/fakes';
import { AUTOSAVE_DEBOUNCE_MS } from '../../src/app/storage/autosave';
import { seededRecents, seedSongs } from '../e2e/seed-songs';

interface Setup {
  page: Page;
  username: string;
}

/** Register → verify → login via the API, then boot the app (the
 *  /api/auth/me probe picks the session up) and wait for the first
 *  sync to settle. */
async function setupLibraryPage(browser: Browser): Promise<Setup> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = uniqueUsername();
  await registerAndVerify(context.request, username);
  await login(context.request, username);
  await page.goto(`${BASE_URL}/`);
  // Fresh account → library landing — the suite's subject. The first
  // sync settles via the library's own load; the editor's sync-status
  // chrome is not on this surface.
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
  return { page, username };
}

/** Navigates to the library route (same-document hash navigation —
 *  the routing guard renders the view). */
async function goToLibrary(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.location.hash = '#/library';
  });
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
}

async function rowTitles(page: Page): Promise<string[]> {
  return page
    .locator('[data-testid="library-row-title"]')
    .allTextContents()
    .then((titles) => titles);
}

// ============================================================================
// 1. FR-1.2.1 — list / search / sort (cache-first rows: title, artist,
//    updated; search by title/artist; sort by updated/title).
// ============================================================================
test('library list, search and sort (FR-1.2.1)', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, username } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    // --- Seed the account server-side; the client learns the songs
    // through the sync layer's pull (the second-device path). The
    // 5ms gaps keep the DATETIME(3) stamps distinct so the updatedAt
    // sort has a deterministic order.
    await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Zephyr Song',
      artist: 'Z-Artist',
      document: testDocument(120),
    });
    await new Promise((r) => setTimeout(r, 5));
    await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Alpha Tune',
      artist: 'A-Artist',
      document: testDocument(120),
    });
    await new Promise((r) => setTimeout(r, 5));
    await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Middle',
      artist: null,
      document: testDocument(120),
    });
    await triggerDrain(page);
    await expectQueueDrained(page);

    // --- The list shows every song with its FR-1.2.1 fields.
    await goToLibrary(page);
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      3,
    );
    const titles = await rowTitles(page);
    expect(titles).toContain('Zephyr Song');
    expect(titles).toContain('Alpha Tune');
    expect(titles).toContain('Middle');
    // Artist renders (or the em-dash placeholder for the null artist).
    await expect(
      page.locator('[data-testid="library-row-artist"]').first(),
    ).not.toHaveText('');
    // The updated date renders as a date, never "Invalid Date".
    const updated = await page
      .locator('[data-testid="library-row-updated"]')
      .first()
      .textContent();
    expect(updated).not.toContain('Invalid');

    // --- Search by title (case-insensitive).
    await page.locator('[data-testid="library-search"]').fill('alpha');
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      1,
    );
    await expect(page.locator('[data-testid="library-row-title"]')).toHaveText(
      'Alpha Tune',
    );

    // --- Search by artist (the server mirror covers title+artist).
    await page.locator('[data-testid="library-search"]').fill('z-artist');
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      1,
    );
    await expect(page.locator('[data-testid="library-row-title"]')).toHaveText(
      'Zephyr Song',
    );

    // --- A query matching nothing → the empty state (not a blank
    // page — FR-1.2.1 honesty).
    await page.locator('[data-testid="library-search"]').fill('zzz-nothing');
    await expect(page.locator('[data-testid="library-empty"]')).toBeVisible();

    // --- Sort by title (ascending — deterministic regardless of
    // creation timing). P4 owner direction: the toolbar select is
    // REMOVED — the HEAD owns sorting at every width. Clicking a
    // DIFFERENT column switches the key with ASC.
    await page.locator('[data-testid="library-search"]').fill('');
    await page.locator('[data-testid="library-sort-head-title"]').click();
    expect(await rowTitles(page)).toEqual([
      'Alpha Tune',
      'Middle',
      'Zephyr Song',
    ]);

    // --- Sort by updated via the HEAD. The updated key's natural
    // ASC is OLDEST-first: the FIRST-created song fronts (newest-
    // first — the default — lives on the header's desc toggle).
    await page.locator('[data-testid="library-sort-head-updatedAt"]').click();
    expect((await rowTitles(page))[0]).toBe('Zephyr Song');

    void username;
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 1b. P4 OWNER DIRECTION — the toolbar sort select is REMOVED: the
// headers own sorting at EVERY width. The phones gap is the crux:
// at ≤700px the head USED to be display:none, so removing the select
// would have left phone users no sort control. The head now becomes
// a compact CONTROL STRIP there (prefix label + the three sort
// buttons + indicator glyphs). Honesty rule: no pin may operate a
// control that is hidden or absent — so the strip is pinned
// VISIBLE at phone width, the buttons CLICKABLE, and a head click
// re-sorts the stacked rows.
// ============================================================================
test('phone widths: the head control strip sorts the stacked rows (P4 owner direction)', async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  const username = uniqueUsername('libsortphone');
  await registerAndVerify(context.request, username);
  await login(context.request, username);
  await page.goto(`${BASE_URL}/`);
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
  await expectQueueDrained(page);

  try {
    // --- Three songs with deterministic age gaps (the 5ms creation
    // gaps keep the DATETIME(3) stamps distinct — the same recipe
    // the sort proof above uses): Alpha oldest, Middle newest. The
    // three expected orders below are pairwise distinct, so each
    // click visibly re-sorts (no vacuous "same order anyway" pass).
    await apiCreateSong(context.request, {
      id: crypto.randomUUID(),
      title: 'Alpha Tune',
      artist: 'A-Artist',
      document: testDocument(120),
    });
    await new Promise((r) => setTimeout(r, 5));
    await apiCreateSong(context.request, {
      id: crypto.randomUUID(),
      title: 'Zephyr Song',
      artist: 'Z-Artist',
      document: testDocument(120),
    });
    await new Promise((r) => setTimeout(r, 5));
    await apiCreateSong(context.request, {
      id: crypto.randomUUID(),
      title: 'Middle',
      artist: null,
      document: testDocument(120),
    });
    await triggerDrain(page);
    await expectQueueDrained(page);

    await page.evaluate(() => {
      window.location.hash = '#/library';
    });
    await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      3,
    );
    // Default order: updatedAt DESC (newest first) — the legacy
    // P2.9 order DEFAULT_LIBRARY_SORT preserves byte-for-byte.
    expect(await rowTitles(page)).toEqual([
      'Middle',
      'Zephyr Song',
      'Alpha Tune',
    ]);

    // --- Desktop width: the 'Sort:' prefix is display:none (the
    // column grid needs no label — the buttons' accessible names
    // carry the vocabulary).
    await expect(
      page.locator('[data-testid="library-sort-prefix"]'),
    ).toBeHidden();

    // --- PHONE width (≤700px): the head control row is VISIBLE —
    // with the 'Sort:' prefix, the three sort buttons, and the
    // actions-track mirror spacer HIDDEN (no columns to align on
    // phone — the spacer only measures the grid's `auto` track).
    await page.setViewportSize({ width: 600, height: 800 });
    await expect(page.locator('.library-table-head')).toBeVisible();
    await expect(
      page.locator('[data-testid="library-sort-prefix"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-testid="library-sort-prefix"]'),
    ).toHaveText('Sort:');
    for (const key of ['title', 'artist', 'updatedAt']) {
      await expect(
        page.locator(`[data-testid="library-sort-head-${key}"]`),
      ).toBeVisible();
    }
    const spacerDisplay = await page.evaluate(() => {
      const spacer = document.querySelector('.library-table-head-spacer')!;
      return getComputedStyle(spacer).display;
    });
    expect(spacerDisplay).toBe('none');

    // --- The three sort buttons are CLICKABLE and a head click
    // re-sorts the STACKED rows — the same {key, direction} state
    // the desktop grid writes (clicking a DIFFERENT column switches
    // the key with ASC: title ASC, then updated ASC = oldest-first).
    await page.locator('[data-testid="library-sort-head-title"]').click();
    expect(await rowTitles(page)).toEqual([
      'Alpha Tune',
      'Middle',
      'Zephyr Song',
    ]);
    await page.locator('[data-testid="library-sort-head-updatedAt"]').click();
    expect(await rowTitles(page)).toEqual([
      'Alpha Tune',
      'Zephyr Song',
      'Middle',
    ]);
    // The artist button is CLICKED on the phone too (review point:
    // until this step it was only proven visible). Ascending puts
    // the named artists A→Z with the null-artist song last on phone
    // as everywhere; the second click toggles descending.
    await page.locator('[data-testid="library-sort-head-artist"]').click();
    expect(await rowTitles(page)).toEqual([
      'Alpha Tune',
      'Zephyr Song',
      'Middle',
    ]);
    await page.locator('[data-testid="library-sort-head-artist"]').click();
    expect(await rowTitles(page)).toEqual([
      'Zephyr Song',
      'Alpha Tune',
      'Middle',
    ]);

    void username;
  } finally {
    await context.close();
  }
});

// ============================================================================
// 2. THE P2.4 FINDING — flush-before-swap: edit song A, switch to song
//    B INSIDE the debounce window, return: A's edit survives (cache +
//    server). The premise guard (swap inside the window) keeps the
//    proof honest — a vacuous pass (timer fired pre-swap) fails loudly.
// ============================================================================
test('flush-before-swap: an edit inside the debounce window survives the song switch (P2.4 finding)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    // --- Two songs in the library.
    const songA = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Flush Proof',
      document: testDocument(120),
    });
    await new Promise((r) => setTimeout(r, 5));
    const songB = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Switch Target',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await expectQueueDrained(page);

    // --- Open song A from the library (row action → flush-first
    // navigation → it becomes the working song).
    await goToLibrary(page);
    await page
      .locator(`[data-song-id="${songA.id}"] [data-testid="library-row-open"]`)
      .click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      'Flush Proof',
    );

    // --- EDIT song A (tempo 120 → 130) — the SR-3 trailing debounce
    // now has ≤2 s before it commits CURRENT state.
    const editStartedAt = Date.now();
    await page.locator('[aria-label="Increase tempo"]').click();
    await expect(page.locator('[data-testid="tempo-value"]')).toHaveValue(
      '130',
    );

    // --- SWITCH to song B immediately — inside the debounce window
    // (the premise: the swap must land before the 2 s commit fires).
    await goToLibrary(page);
    await page
      .locator(`[data-song-id="${songB.id}"] [data-testid="library-row-open"]`)
      .click();
    // Measured AT the click: the flush runs inside the open handler,
    // so the click dispatch marks the swap instant (the visibility
    // assertions below must not inflate the premise measurement).
    const swapElapsed = Date.now() - editStartedAt;
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      'Switch Target',
    );
    expect(
      swapElapsed,
      `the swap must land inside the ${AUTOSAVE_DEBOUNCE_MS} ms debounce ` +
        `window (took ${swapElapsed} ms — the proof's premise broke; the ` +
        'edit would survive WITHOUT the flush and prove nothing)',
    ).toBeLessThan(AUTOSAVE_DEBOUNCE_MS);

    // --- THE PROOF: song A's uncommitted edit was flushed by the
    // swap (the P2.4 discipline) — the outbox entry exists NOW. Without
    // the flush, the swap's store change would have rescheduled the
    // debounce onto song B and song A's entry would NEVER appear.
    await waitForOutboxCount(page, 1);
    const cachedA = await readCacheRecord(page, songA.id);
    expect(cachedA?.bpm, "song A's cache record carries the flushed edit").toBe(
      130,
    );

    // --- Return to song A (header switcher recents — FR-12.1.3: the
    // swap recorded both songs) and assert the edit is the working
    // copy again.
    await page.locator('[data-testid="song-switcher-button"]').click();
    await expect(
      page.locator('[data-testid="song-switcher-pop"]'),
    ).toBeVisible();
    await page
      .locator(
        `[data-testid="switcher-recent-song"][data-song-id="${songA.id}"]`,
      )
      .click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      'Flush Proof',
    );
    await expect(page.locator('[data-testid="tempo-value"]')).toHaveValue(
      '130',
    );

    // --- The flushed edit reaches the server on the next drain.
    await triggerDrain(page);
    await expectSyncStatus(page, /Synced/);
    const serverA = await apiSong(request, songA.id);
    expect(serverA.document.tempo?.[0]?.bpm).toBe(130);
    expect(serverA.version).toBe(2);
    void songB;
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 3. FR-1.2.2 rename + FR-1.2.5 slug edit — including the slug_taken
//    error state (the client mirror; 06 exit: "demoable at P2").
// ============================================================================
test('rename, slug edit and the slug_taken error state (FR-1.2.2/FR-1.2.5)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    const songA = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Alpha Song',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await expectQueueDrained(page);
    await goToLibrary(page);

    // --- The settings dialog opens with the current title + the
    // server-derived slug prefilled.
    await page
      .locator(
        `[data-song-id="${songA.id}"] [data-testid="library-row-settings"]`,
      )
      .click();
    await expect(
      page.locator('[data-testid="song-settings-dialog"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-testid="song-settings-title-input"]'),
    ).toHaveValue('Alpha Song');
    await expect(
      page.locator('[data-testid="song-settings-slug-input"]'),
    ).toHaveValue('alpha-song');

    // --- RENAME (FR-1.2.2): the title rides the sync feed; the
    // library reflects it immediately, the server on the next drain.
    await page
      .locator('[data-testid="song-settings-title-input"]')
      .fill('Renamed Alpha');
    await page.locator('[data-testid="song-settings-save"]').click();
    await expect(
      page.locator('[data-testid="song-settings-dialog"]'),
    ).toBeHidden();
    await expect(page.locator('[data-testid="library-row-title"]')).toHaveText(
      'Renamed Alpha',
    );
    // (The drain runs route-independently; the sync-status UI assert
    // stays on the editor-route proofs — the library route has no
    // status bar, FR-12.2.2. Server state is the ground truth here.)
    await triggerDrain(page);
    const renamed = await waitFor(
      async () => {
        const song = await apiSong(request, songA.id).catch(() => null);
        return song !== null && song.title === 'Renamed Alpha' ? song : null;
      },
      (song) => song !== null && song.title === 'Renamed Alpha',
      15_000,
      'the renamed title reaches the server',
    );
    expect(renamed.title).toBe('Renamed Alpha');
    // Rename does NOT touch the slug (the PUT omits it — the server
    // keeps the row's slug).
    expect(renamed.slug).toBe('alpha-song');

    // --- A second song gives the slug_taken mirror something to bite.
    await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Beta Song',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await waitFor(
      async () => {
        const songs = await apiSongs(request);
        return songs.length === 2 ? songs : null;
      },
      (songs) => songs.length === 2,
      15_000,
      'the second song reaches the server',
    );
    await goToLibrary(page);
    // The dialog's slug_taken mirror reads the library items (cache)
    // — wait for Beta's row (the server-side wait above can resolve
    // pre-pull).
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      2,
    );

    // --- SLUG SHAPE mirror (FR-1.2.5): an invalid slug errors before
    // any write.
    await page
      .locator(
        `[data-song-id="${songA.id}"] [data-testid="library-row-settings"]`,
      )
      .click();
    await page.locator('[data-testid="song-settings-slug-input"]').fill('AB');
    await expect(
      page.locator('[data-testid="song-settings-slug-error"]'),
    ).toContainText('Slug must be 3-64 characters');
    await expect(
      page.locator('[data-testid="song-settings-save"]'),
    ).toBeDisabled();

    // --- THE slug_taken ERROR STATE (FR-1.2.5): another song's slug
    // is refused by the mirror (the server stays authoritative — a
    // race would land as drain-time slug_taken → quarantine, SY-7).
    await page
      .locator('[data-testid="song-settings-slug-input"]')
      .fill('beta-song');
    await expect(
      page.locator('[data-testid="song-settings-slug-error"]'),
    ).toContainText('slug_taken');
    await expect(
      page.locator('[data-testid="song-settings-slug-error"]'),
    ).toHaveAttribute('data-slug-taken', 'true');
    await expect(
      page.locator('[data-testid="song-settings-save"]'),
    ).toBeDisabled();

    // --- A free slug saves; the server blesses it on the drain.
    await page
      .locator('[data-testid="song-settings-slug-input"]')
      .fill('alpha-renamed');
    await expect(
      page.locator('[data-testid="song-settings-slug-error"]'),
    ).toBeHidden();
    await page.locator('[data-testid="song-settings-save"]').click();
    await expect(
      page.locator('[data-testid="song-settings-dialog"]'),
    ).toBeHidden();
    await triggerDrain(page);
    const slugEdited = await waitFor(
      async () => {
        const song = await apiSong(request, songA.id).catch(() => null);
        return song !== null && song.slug === 'alpha-renamed' ? song : null;
      },
      (song) => song !== null && song.slug === 'alpha-renamed',
      15_000,
      'the slug edit reaches the server',
    );
    expect(slugEdited.slug).toBe('alpha-renamed');
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 3b. Artist lane (05 FR-1.2 amendment; owner report, verbatim: "I
//     don't see a way to edit the Artist entry.") — the settings
//     dialog SURFACE: the row cell updates on save (the row already
//     displayed the field — nothing wrote it, until now), the edit
//     rides exactly ONE undo entry, and an identical (padded)
//     re-save mints NO undo entry (the store's no-op gate).
// ============================================================================
test('artist editing in the settings dialog — row cell, one undo entry, identical re-save', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    const song = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Artist Surface',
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
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      1,
    );

    // --- Make the song the WORKING song: the dialog's artist save
    // routes through the editor store's ONE action for the working
    // song — the undo-entry pins below need that route.
    await page
      .locator(`[data-song-id="${song.id}"] [data-testid="library-row-title"]`)
      .click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await goToLibrary(page);

    // --- OPEN: the artist field starts EMPTY (the song is
    // unattributed — nothing hardcoded into the field).
    await page
      .locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-settings"]`,
      )
      .click();
    await expect(
      page.locator('[data-testid="song-settings-artist-input"]'),
    ).toHaveValue('');

    // --- EDIT → SAVE: the row cell updates immediately (the
    // flush-before-reflect discipline — the library reflects the
    // artist without waiting out the debounce window).
    await page
      .locator('[data-testid="song-settings-artist-input"]')
      .fill('Eagles');
    await page.locator('[data-testid="song-settings-save"]').click();
    await expect(
      page.locator('[data-testid="song-settings-dialog"]'),
    ).toBeHidden();
    await expect(
      page.locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-artist"]`,
      ),
    ).toHaveText('Eagles');

    // --- The edit rides ONE undo entry (the settings dialog is the
    // editing surface; the editor toolbar is where the entry shows).
    await page.evaluate(() => {
      window.location.hash = '';
    });
    await expect(page.locator('[data-testid="undo"]')).toBeEnabled();

    // --- IDENTICAL RE-SAVE (padded): the dialog's raw gate lets it
    // through; the store's no-op gate mints NO undo entry — ONE undo
    // click empties the stack (a second entry would keep it armed).
    await goToLibrary(page);
    await page
      .locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-settings"]`,
      )
      .click();
    await expect(
      page.locator('[data-testid="song-settings-artist-input"]'),
    ).toHaveValue('Eagles');
    await page
      .locator('[data-testid="song-settings-artist-input"]')
      .fill('Eagles ');
    await page.locator('[data-testid="song-settings-save"]').click();
    await expect(
      page.locator('[data-testid="song-settings-dialog"]'),
    ).toBeHidden();
    // The row is UNCHANGED (the padded value normalized to the
    // identical one — nothing was written):
    await expect(
      page.locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-artist"]`,
      ),
    ).toHaveText('Eagles');

    await page.evaluate(() => {
      window.location.hash = '';
    });
    await page.locator('[data-testid="undo"]').click();
    // The stack is EMPTY after one undo (canUndo false — the padded
    // re-save minted nothing; had it minted, one undo would leave
    // the button armed):
    await expect(page.locator('[data-testid="undo"]')).toBeDisabled();

    // --- The undo actually restored the STORED attribution: the
    // debounced commit carries the unattributed value (null), then
    // the row shows the em-dash placeholder.
    await page.waitForTimeout(AUTOSAVE_DEBOUNCE_MS + 500);
    await goToLibrary(page);
    await expect(
      page.locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-artist"]`,
      ),
    ).toHaveText('—');
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 3c. Artist lane — the SERVER round trip (mirrors the title/settings
// round trip in section 3): the dialog's artist rides the sync feed to
// the server like any other song field, and clearing it rides the
// explicit-null clear (songs-tests.sh §update pins the server doing
// exactly that). The MOCK backend implements the same contract
// (docs/mock-server.md — artist/album on create/update,
// string-or-null), so the two backends agree by construction.
// ============================================================================
test('artist edit rides the sync feed to the server (settings dialog round-trip)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    // --- A song born WITH an artist: the dialog field PREFILLS from
    // the pulled record (the field is not hardcoded empty).
    const song = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Artist Round Trip',
      document: testDocument(120),
      artist: 'Pre-filled Artist',
    });
    await triggerDrain(page);
    await waitFor(
      () => apiSongs(request),
      (songs) => songs.length === 1,
      15_000,
      'the song reaches the client cache',
    );
    await goToLibrary(page);
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      1,
    );
    await page
      .locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-settings"]`,
      )
      .click();
    await expect(
      page.locator('[data-testid="song-settings-artist-input"]'),
    ).toHaveValue('Pre-filled Artist');

    // --- EDIT: the new artist rides the sync feed; the server
    // carries it on the drain (the title round trip's mirror).
    await page
      .locator('[data-testid="song-settings-artist-input"]')
      .fill('The Eagles');
    await page.locator('[data-testid="song-settings-save"]').click();
    await expect(
      page.locator('[data-testid="song-settings-dialog"]'),
    ).toBeHidden();
    await expect(
      page.locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-artist"]`,
      ),
    ).toHaveText('The Eagles');
    await triggerDrain(page);
    const attributed = await waitFor(
      async () => {
        const fetched = await apiSong(request, song.id).catch(() => null);
        return fetched !== null && fetched.artist === 'The Eagles'
          ? fetched
          : null;
      },
      (fetched) => fetched !== null && fetched.artist === 'The Eagles',
      15_000,
      'the edited artist reaches the server',
    );
    expect(attributed.artist).toBe('The Eagles');

    // --- CLEAR: empty = unattributed — the explicit-null clear rides
    // the feed like any other song field.
    await page
      .locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-settings"]`,
      )
      .click();
    await page.locator('[data-testid="song-settings-artist-input"]').fill('');
    await page.locator('[data-testid="song-settings-save"]').click();
    await expect(
      page.locator('[data-testid="song-settings-dialog"]'),
    ).toBeHidden();
    await expect(
      page.locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-artist"]`,
      ),
    ).toHaveText('—');
    await triggerDrain(page);
    const unattributed = await waitFor(
      async () => {
        const fetched = await apiSong(request, song.id).catch(() => null);
        return fetched !== null && fetched.artist === null ? fetched : null;
      },
      (fetched) => fetched !== null && fetched.artist === null,
      15_000,
      'the cleared artist reaches the server',
    );
    expect(unattributed.artist).toBeNull();
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 3d. Comments/copyright lane (owner request: "and I think there
// should be comments and perhaps copyright as well.") — the SERVER
// round trip, mirroring the artist test above: the dialog's header-
// text edits ride the sync feed to the server like any other song
// field, and clearing them rides the explicit-null clear
// (songs-tests.sh §18 pins the server doing exactly that). The MOCK
// backend implements the same contract (docs/mock-server.md —
// comments/copyright on create/update, string-or-null + the width
// caps), so the two backends agree by construction.
// ============================================================================
test('comments/copyright edits ride the sync feed to the server (settings dialog round-trip)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    // --- A song born WITH header text: the dialog fields PREFILL
    // from the pulled record (the fields are not hardcoded empty).
    const song = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Header Round Trip',
      document: testDocument(120),
      comments: 'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
      copyright: 'CC0',
    });
    await triggerDrain(page);
    await waitFor(
      () => apiSongs(request),
      (songs) => songs.length === 1,
      15_000,
      'the song reaches the client cache',
    );
    await goToLibrary(page);
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      1,
    );
    await page
      .locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-settings"]`,
      )
      .click();
    await expect(
      page.locator('[data-testid="song-settings-comments-input"]'),
    ).toHaveValue('Basic Banjo,Key of D, Drop C Tuning- Capo 2');
    await expect(
      page.locator('[data-testid="song-settings-copyright-input"]'),
    ).toHaveValue('CC0');

    // --- EDIT: the new comments ride the sync feed; the server
    // carries them on the drain (the title round trip's mirror).
    await page
      .locator('[data-testid="song-settings-comments-input"]')
      .fill('Drop C Tuning- Capo 3');
    await page.locator('[data-testid="song-settings-save"]').click();
    await expect(
      page.locator('[data-testid="song-settings-dialog"]'),
    ).toBeHidden();
    await triggerDrain(page);
    const commented = await waitFor(
      async () => {
        const fetched = await apiSong(request, song.id).catch(() => null);
        return fetched !== null && fetched.comments === 'Drop C Tuning- Capo 3'
          ? fetched
          : null;
      },
      (fetched) =>
        fetched !== null && fetched.comments === 'Drop C Tuning- Capo 3',
      15_000,
      'the edited comments reach the server',
    );
    expect(commented.comments).toBe('Drop C Tuning- Capo 3');
    // The untouched copyright kept its value (absent keeps the row —
    // the array_key_exists posture):
    expect(commented.copyright).toBe('CC0');

    // --- CLEAR: empty = absent — the explicit-null clear rides the
    // feed like any other song field.
    await page
      .locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-settings"]`,
      )
      .click();
    await page
      .locator('[data-testid="song-settings-copyright-input"]')
      .fill('');
    await page.locator('[data-testid="song-settings-save"]').click();
    await expect(
      page.locator('[data-testid="song-settings-dialog"]'),
    ).toBeHidden();
    await triggerDrain(page);
    const uncredited = await waitFor(
      async () => {
        const fetched = await apiSong(request, song.id).catch(() => null);
        return fetched !== null && fetched.copyright === null ? fetched : null;
      },
      (fetched) => fetched !== null && fetched.copyright === null,
      15_000,
      'the cleared copyright reaches the server',
    );
    expect(uncredited.copyright).toBeNull();
    // The edited comments survived the clear of the OTHER field:
    expect(uncredited.comments).toBe('Drop C Tuning- Capo 3');
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 4. FR-1.2.2 duplicate — new client UUID, "<title> (copy)", document
//    copy; the SERVER derives the slug with the -2/-3 auto-suffix rule.
// ============================================================================
test('duplicate: fresh id, (copy) title, server slug auto-suffix (FR-1.2.2)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    const source = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Dup Source',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await expectQueueDrained(page);
    await goToLibrary(page);

    // --- First duplicate: "<title> (copy)", fresh id.
    await page
      .locator(
        `[data-song-id="${source.id}"] [data-testid="library-row-duplicate"]`,
      )
      .click();
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      2,
    );
    expect(await rowTitles(page)).toContain('Dup Source (copy)');

    // --- Second duplicate of the SAME source: the derived slug
    // collides — the server auto-suffixes (-2), the FR-1.2.2 rule.
    await page
      .locator(
        `[data-song-id="${source.id}"] [data-testid="library-row-duplicate"]`,
      )
      .click();
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      3,
    );

    await triggerDrain(page);
    const songs = await waitFor(
      async () => {
        const list = await apiSongs(request);
        return list.length === 3 ? list : null;
      },
      (list) => list.length === 3,
      15_000,
      'all three songs reach the server',
    );
    expect(songs).toHaveLength(3);

    // The list shape is metadata-only (02 §Backend — no slug); the
    // slug assertions need the full shape per song.
    const fullSongs = await Promise.all(
      songs.map((s) => apiSong(request, s.id)),
    );
    const copyOne = fullSongs.find(
      (s) => s.id !== source.id && s.slug === 'dup-source-copy',
    );
    const copyTwo = fullSongs.find((s) => s.slug === 'dup-source-copy-2');
    expect(copyOne, 'the first copy took the derived slug').toBeTruthy();
    expect(copyTwo, 'the second copy auto-suffixed (-2)').toBeTruthy();
    expect(copyOne?.id).not.toBe(source.id);
    expect(copyTwo?.id).not.toBe(source.id);

    // --- The copies carry the SOURCE document (a duplicate is a copy
    // of the song).
    const sourceDoc = await apiSong(request, source.id);
    const copyDoc = await apiSong(request, copyOne!.id);
    expect(copyDoc.document).toEqual(sourceDoc.document);
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 5. FR-1.2.2 delete — the confirm dialog gates the work (dismiss
//    keeps the song), and the tombstone evicts from the list (cache
//    eviction on enqueue + the idempotent delta eviction on top).
// ============================================================================
test('delete: confirm dialog gates the work; tombstone evicts from the list (FR-1.2.2)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    const doomed = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Doomed Song',
      document: testDocument(120),
    });
    await new Promise((r) => setTimeout(r, 5));
    const survivor = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Survivor',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await expectQueueDrained(page);
    await goToLibrary(page);
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      2,
    );

    // --- DISMISS the confirm: the song stays (the dialog is the gate,
    // not a formality).
    page.once('dialog', (dialog) => void dialog.dismiss());
    await page
      .locator(
        `[data-song-id="${doomed.id}"] [data-testid="library-row-delete"]`,
      )
      .click();
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      2,
    );

    // --- ACCEPT: the row vanishes immediately (the cache record
    // leaves on enqueue — the delete rides the outbox).
    const dialogMessages: string[] = [];
    page.on('dialog', (dialog) => {
      dialogMessages.push(dialog.message());
      void dialog.accept();
    });
    await page
      .locator(
        `[data-song-id="${doomed.id}"] [data-testid="library-row-delete"]`,
      )
      .click();
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      1,
    );
    await expect(page.locator('[data-testid="library-row-title"]')).toHaveText(
      'Survivor',
    );
    // The confirm copy names the song (judgment call on the spec's
    // "confirm dialog" — the consequence is stated too).
    expect(dialogMessages.join('\n')).toContain('Doomed Song');

    // --- The drain tombstones server-side; the normal list excludes
    // tombstones and the id reads 404 (the single 404 gate).
    await triggerDrain(page);
    const remaining = await waitFor(
      async () => {
        const list = await apiSongs(request);
        return list.length === 1 ? list : null;
      },
      (list) => list.length === 1,
      15_000,
      'the tombstoned song leaves the server list',
    );
    expect(remaining.map((s) => s.id)).toEqual([survivor.id]);
    const goneRes = await request.get(`${BASE_URL}/api/songs/${doomed.id}`);
    expect(goneRes.status()).toBe(404);

    // --- The delta tombstone eviction is idempotent on top: another
    // drain re-delivers the tombstone, the (already gone) record stays
    // gone, and no error surfaces.
    await triggerDrain(page);
    await waitFor(
      async () => {
        const list = await apiSongs(request);
        return list.length === 1 ? list : null;
      },
      (list) => list.length === 1,
      15_000,
      'the list stays stable through the idempotent eviction',
    );
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      1,
    );
    await expect(page.locator('[data-testid="library-error"]')).toBeHidden();
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 6. Offline library (02 §PWA): the cached library opens and edits
//    offline; the queue drains on reconnect.
// ============================================================================
test('offline library: edits queue locally and sync on reconnect (02 §PWA)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = uniqueUsername();

  try {
    await registerAndVerify(context.request, username);
    await login(context.request, username);
    await page.goto(`${BASE_URL}/`);
    await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
    await expectQueueDrained(page);

    const song = await apiCreateSong(context.request, {
      id: crypto.randomUUID(),
      title: 'Offline Edit',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await expectQueueDrained(page);

    // --- GO OFFLINE (the honest pair: setOffline + the onLine flip
    // + event a real disconnect produces — helpers.ts).
    await context.setOffline(true);
    await setNavigatorOnline(page, false);
    await expect(page.locator('[data-testid="library-offline-note"]')).toBeVisible();

    // --- The cached library opens offline: the row + the open.
    await goToLibrary(page);
    await expect(
      page.locator('[data-testid="library-offline-note"]'),
    ).toBeVisible();
    await page
      .locator(`[data-song-id="${song.id}"] [data-testid="library-row-open"]`)
      .click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

    // --- Edit it (tempo 120 → 130) and create a second song offline.
    await page.locator('[aria-label="Increase tempo"]').click();
    await goToLibrary(page);
    await page.locator('[data-testid="library-new-song"]').click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

    // --- SY-5: the status carries the queue (the create enqueued
    // immediately; the edit rides the debounce — wait for both).
    await waitForOutboxCount(page, 2);
    await expectSyncStatus(page, /Offline/);
    await expectSyncStatus(page, /2 changes/);

    // --- RECONNECT: the online event drains; both changes land.
    await setNavigatorOnline(page, true);
    await context.setOffline(false);
    await expectSyncStatus(page, /Synced/);

    const serverSong = await apiSong(context.request, song.id);
    expect(serverSong.document.tempo?.[0]?.bpm).toBe(130);
    expect(serverSong.version).toBe(2);
    const serverSongs = await apiSongs(context.request);
    expect(serverSongs).toHaveLength(2);
  } finally {
    await context.close();
  }
});

// ============================================================================
// 7. FR-1.2.4 — the backup→restore cycle (06 exit wording: "export,
//    wipe account, restore, compare"). "Wipe account" = empty the
//    account's library (delete-account would kill the session the
//    restore needs; the songs ARE the account's library data).
// ============================================================================
test('backup → wipe → restore → compare cycle (FR-1.2.4)', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = uniqueUsername();

  try {
    await registerAndVerify(context.request, username);
    await login(context.request, username);
    await page.goto(`${BASE_URL}/`);
    await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
    await expectQueueDrained(page);

    // --- Two songs with DISTINCT documents (the comparison targets).
    const alpha = await apiCreateSong(context.request, {
      id: crypto.randomUUID(),
      title: 'Cycle Alpha',
      document: testDocument(130),
    });
    await new Promise((r) => setTimeout(r, 5));
    const beta = await apiCreateSong(context.request, {
      id: crypto.randomUUID(),
      title: 'Cycle Beta',
      document: testDocument(90),
    });
    await triggerDrain(page);
    await expectQueueDrained(page);

    // --- EXPORT: force the baseline download path (FR-2.2.2: the
    // save dialog is progressive enhancement; headless Chromium has
    // no picker UI — the test seam deletes the API so the anchor/Blob
    // fallback runs, the product path untouched).
    await goToLibrary(page);
    await page.evaluate(() => {
      delete (globalThis as { showSaveFilePicker?: unknown })
        .showSaveFilePicker;
    });
    const downloadPromise = page.waitForEvent('download');
    await page.locator('[data-testid="library-export"]').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(
      new RegExp(`stringtab-backup-${username}-\\d{4}-\\d{2}-\\d{2}\\.json`),
    );
    const backupPath = await download.path();
    expect(backupPath).not.toBeNull();
    const backupText = await readFile(backupPath!, 'utf8');
    await expect(page.locator('[data-testid="library-notice"]')).toContainText(
      'Exported 2 songs',
    );

    // --- The envelope is the 03 shape: format/version/account/
    // songs (the songs entries carry title+document — the reported
    // judgment call on the spec's TabDocument[] wording). The
    // library-tags lane bumped the envelope to version 2 (the songs
    // entries gained the tags field) and the comments/copyright lane
    // bumped it to version 3 (the entries gained the header text —
    // the version ruling + round-trip pins in backup.test.ts own the
    // story).
    const envelope = JSON.parse(backupText) as {
      format: string;
      version: number;
      account: { username: string; exportedAt: string };
      songs: { title: string; document: { tempo: { bpm: number }[] } }[];
    };
    expect(envelope.format).toBe('stringtab-backup');
    // The literal pins the ruling's OUTCOME (version 3 — backup.test
    //.ts owns the constant + the version-gate pins):
    expect(envelope.version).toBe(3);
    expect(envelope.account.username).toBe(username);
    expect(envelope.songs.map((s) => s.title).sort()).toEqual([
      'Cycle Alpha',
      'Cycle Beta',
    ]);

    // --- WIPE ACCOUNT: tombstone both songs through the API; the
    // client learns via the delta pull (tombstone eviction).
    await apiDeleteSong(context.request, alpha.id);
    await apiDeleteSong(context.request, beta.id);
    await triggerDrain(page);
    // The delta pull evicts both tombstones from the cache; the
    // library re-reads on the sync-status transition.
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      0,
    );
    await expect(page.locator('[data-testid="library-empty"]')).toBeVisible();

    // --- RESTORE (merge — the library is empty, so no title
    // collisions; the mode chooser is still exercised).
    await page
      .locator('[data-testid="library-restore-input"]')
      .setInputFiles(backupPath!);
    await expect(page.locator('[data-testid="restore-choice"]')).toBeVisible();
    await expect(page.locator('[data-testid="restore-choice"]')).toContainText(
      '2 songs',
    );
    await page.locator('[data-testid="restore-mode-merge"]').click();
    await expect(page.locator('[data-testid="library-notice"]')).toContainText(
      'Restored 2 of 2 songs',
    );
    // The imported songs show up immediately (cache-first) with the
    // unsynced badge until the drain lands them.
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      2,
    );
    await expect(
      page.locator('[data-testid="library-row-badge-unsynced"]').first(),
    ).toBeVisible();

    // --- COMPARE: the drain lands both songs; documents match the
    // backup byte-for-byte (tempo included), ids are fresh, slugs
    // server-derived.
    await triggerDrain(page);
    const restored = await waitFor(
      async () => {
        const list = await apiSongs(context.request);
        return list.length === 2 ? list : null;
      },
      (list) => list.length === 2,
      15_000,
      'both restored songs reach the server',
    );
    expect(restored).toHaveLength(2);

    const restoredAlpha = restored.find((s) => s.title === 'Cycle Alpha');
    const restoredBeta = restored.find((s) => s.title === 'Cycle Beta');
    expect(restoredAlpha).toBeTruthy();
    expect(restoredBeta).toBeTruthy();
    // Fresh ids (03 SY-1 — restore mints new client UUIDs).
    expect(restoredAlpha!.id).not.toBe(alpha.id);
    expect(restoredBeta!.id).not.toBe(beta.id);

    const alphaDoc = await apiSong(context.request, restoredAlpha!.id);
    const betaDoc = await apiSong(context.request, restoredBeta!.id);
    expect(alphaDoc.document.tempo?.[0]?.bpm).toBe(130);
    expect(betaDoc.document.tempo?.[0]?.bpm).toBe(90);
    // Full-document equality against the backup entries.
    expect(alphaDoc.document).toEqual(
      envelope.songs.find((s) => s.title === 'Cycle Alpha')!.document,
    );
    expect(betaDoc.document).toEqual(
      envelope.songs.find((s) => s.title === 'Cycle Beta')!.document,
    );
    // Slugs derived from the titles (wiped library → no collision).
    expect(alphaDoc.slug).toBe('cycle-alpha');
    expect(betaDoc.slug).toBe('cycle-beta');
  } finally {
    await context.close();
  }
});

// ============================================================================
// 8. 03 replace mode — "replaces (user chooses)": the confirm names
//    both counts, the current library goes, the backup's songs stay.
// ============================================================================
test('restore replace mode: the library becomes exactly the backup (03)', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = uniqueUsername();

  try {
    await registerAndVerify(context.request, username);
    await login(context.request, username);
    await page.goto(`${BASE_URL}/`);
    await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
    await expectQueueDrained(page);

    // --- A two-song library → export it → add a third song →
    // restore the backup in REPLACE mode.
    const first = await apiCreateSong(context.request, {
      id: crypto.randomUUID(),
      title: 'Replace One',
      document: testDocument(120),
    });
    await new Promise((r) => setTimeout(r, 5));
    await apiCreateSong(context.request, {
      id: crypto.randomUUID(),
      title: 'Replace Two',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await expectQueueDrained(page);

    await goToLibrary(page);
    await page.evaluate(() => {
      delete (globalThis as { showSaveFilePicker?: unknown })
        .showSaveFilePicker;
    });
    const downloadPromise = page.waitForEvent('download');
    await page.locator('[data-testid="library-export"]').click();
    const download = await downloadPromise;
    const backupPath = await download.path();

    const extra = await apiCreateSong(context.request, {
      id: crypto.randomUUID(),
      title: 'Extra Song',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await waitFor(
      async () => {
        const list = await apiSongs(context.request);
        return list.length === 3 ? list : null;
      },
      (list) => list.length === 3,
      15_000,
      'the third song reaches the server',
    );
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      3,
    );

    // --- THE STRENGTHENING (P2.9 review): open one of the doomed
    // songs FIRST — the working song must be AMONG the deleted, or
    // the replace-mode swap path never runs and this proof passes
    // VACUOUSLY (the pre-fix shape minted an extra "Untitled song"
    // onto the sync feed exactly on this path: the swap decision ran
    // before the imports, against an empty library).
    await page
      .locator(`[data-song-id="${first.id}"] [data-testid="library-row-open"]`)
      .click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      'Replace One',
    );
    await goToLibrary(page);

    // --- REPLACE: the confirm dialog names both counts (03 SR-5
    // discipline) and the current library goes.
    const confirmMessages: string[] = [];
    page.once('dialog', (dialog) => {
      confirmMessages.push(dialog.message());
      void dialog.accept();
    });
    await page
      .locator('[data-testid="library-restore-input"]')
      .setInputFiles(backupPath!);
    await expect(page.locator('[data-testid="restore-choice"]')).toBeVisible();
    await page.locator('[data-testid="restore-mode-replace"]').click();
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      2,
    );
    expect(confirmMessages.join('\n')).toContain('Replace your library');
    expect(confirmMessages.join('\n')).toContain('2 songs');
    expect(confirmMessages.join('\n')).toContain('3 songs');

    // --- The library is EXACTLY the backup — no "Untitled song"
    // row (the pre-fix mint), and the working song is one of the
    // IMPORTED songs (the swap takes the first imported song, not a
    // fresh one). The editor is not rendered on #/library, so the
    // working-song proof goes back to it.
    expect(await rowTitles(page)).not.toContain('Untitled song');
    await page.locator('[data-testid="library-back"]').click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      /^(Replace One|Replace Two)$/,
    );

    // --- The extra song is gone server-side; the backup's songs stay.
    await triggerDrain(page);
    const songs = await waitFor(
      async () => {
        const list = await apiSongs(context.request);
        return list.length === 2 ? list : null;
      },
      (list) => list.length === 2,
      15_000,
      'the replaced library lands on the server',
    );
    expect(songs.map((s) => s.title).sort()).toEqual([
      'Replace One',
      'Replace Two',
    ]);
    const extraRes = await context.request.get(
      `${BASE_URL}/api/songs/${extra.id}`,
    );
    expect(extraRes.status()).toBe(404);
    // The surviving songs are NOT the same rows: replace deletes ALL
    // current songs and imports the backup's — fresh ids throughout
    // (03 SY-1), even for the titles that "survived".
    expect(songs.some((s) => s.id === first.id)).toBe(false);
  } finally {
    await context.close();
  }
});

// ============================================================================
// N. P4 MOCKUP PASS — the library screen chrome: the appbar (shared
//    account menu + pending pill + "Sync now"), the "My Library"
//    heading, the bare toolbar (search/sort placement + labels), the
//    empty-state CTA, the footnote and the dropzone. These pins are
//    NEW chrome only — every pre-existing testid keeps proving the
//    FR-1.2.x behavior above.
// ============================================================================
test('library screen chrome: appbar account menu, toolbar, empty state, dropzone (P4 mockup pass)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);

  try {
    await goToLibrary(page);

    // --- Heading + toolbar (mockup: "My Library" above a bare
    // libtoolbar; the search placeholder — the mockup's sort select
    // was REMOVED at owner direction: the headers own sorting at
    // every width, the phone head becoming the control strip).
    await expect(page.locator('[data-testid="library-title"]')).toHaveText(
      'My Library',
    );
    await expect(
      page.locator('[data-testid="library-search"]'),
    ).toHaveAttribute('placeholder', 'Search by title, artist or tag…');
    await expect(page.locator('[data-testid="library-new-song"]')).toHaveText(
      'New song',
    );

    // --- Appbar: "Sync now" present; the pending pill stays hidden
    // while the queue is empty (the synced account). P4 review item
    // 3: the pill NODE stays mounted (a live region must pre-exist
    // its content) — the idle pill takes no visual space, so it
    // reads HIDDEN, not absent.
    await expect(
      page.locator('[data-testid="library-sync-now"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-testid="library-sync-pill"]'),
    ).toBeHidden();

    // --- The shared account menu (mockup acctpop): identity row +
    // the settings/sign-out entries; the theme section's explicit
    // choices — STABLE testids (P4 review item 4 retired the
    // "toggle rides the inactive choice" trick; the flip itself is
    // proven by p36-polish/accounts).
    await page.locator('[data-testid="account-menu-button"]').click();
    await expect(page.locator('[data-testid="account-menu"]')).toBeVisible();
    await expect(
      page.locator('[data-testid="account-identity-email"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-testid="account-settings-entry"]'),
    ).toHaveText('Account settings…');
    await expect(page.locator('[data-testid="sign-out"]')).toHaveText(
      'Sign out',
    );
    await expect(page.locator('[data-testid="theme-set-dark"]')).toBeVisible();
    await expect(page.locator('[data-testid="theme-set-light"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="account-menu"]')).toHaveCount(0);

    // --- Empty state (fresh account — no songs): the copy + the
    // primary CTA; the CTA creates (the editor lands).
    await expect(page.locator('[data-testid="library-empty"]')).toBeVisible();
    await expect(
      page.locator('[data-testid="library-empty-new-song"]'),
    ).toBeVisible();

    // --- The pending pill (mockup appbar) — the deterministic
    // route: GO OFFLINE FIRST, then take the empty-state CTA (the
    // only create). The sync status is EDITOR chrome, so the
    // offline read rides the post-create editor landing.
    //
    // Why ONE create and a settle wait: the editor's hydrate swaps
    // the document reference, which schedules a debounced no-op
    // commit (pre-existing autosave behavior — the sync layer's
    // territory, not this lane's). While the create sits PENDING,
    // that commit is cache-only (hasPendingCreate — no entry);
    // letting its 2s window fire BEFORE the reconnect keeps the
    // outbox at exactly ONE entry, so the pill's count is honest
    // and race-free.
    const context = page.context();
    await context.setOffline(true);
    await setNavigatorOnline(page, false);
    await page.locator('[data-testid="library-empty-new-song"]').click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await expectSyncStatus(page, /Offline/);

    await goToLibrary(page);
    await expect(page.locator('[data-testid="library-sync-pill"]')).toHaveText(
      '1 change pending',
    );

    // --- The dropzone (mockup): dragover arms the full-page dashed
    // overlay; the drop retires it (empty transfer — no import).
    await page.evaluate(() => {
      const zone = document.querySelector('[data-testid="library-view"]');
      zone?.dispatchEvent(
        new DragEvent('dragover', { bubbles: true, cancelable: true }),
      );
    });
    await expect(
      page.locator('[data-testid="library-dropzone"]'),
    ).toBeVisible();
    await page.evaluate(() => {
      const zone = document.querySelector('[data-testid="library-view"]');
      zone?.dispatchEvent(
        new DragEvent('drop', {
          bubbles: true,
          cancelable: true,
          dataTransfer: new DataTransfer(),
        }),
      );
    });
    await expect(page.locator('[data-testid="library-dropzone"]')).toHaveCount(
      0,
    );

    // --- P4 review item 5: consume the phantom DETERMINISTICALLY
    // instead of sleeping a fixed 2500 ms (poll the state, not the
    // clock). The CTA's editor landing armed a debounced no-op
    // commit (~2 s); fire the app's REAL unload-family flush hook
    // (SR-3 — the same listener a real tab close runs): flushNow
    // commits the pending document NOW (the pending-create guard in
    // syncingRepository.commitLocalEdit makes it cache-only) and
    // CANCELS the debounce timer, so no phantom can fire later.
    // Then pin the EXACT outbox state with the polling helpers:
    // exactly the one create entry, no more.
    await page.evaluate(() => {
      window.dispatchEvent(new Event('beforeunload'));
    });
    await waitForOutboxCount(page, 1);
    expect(
      await readOutboxEntries(page),
      'the outbox holds exactly the pending create — no phantom entry',
    ).toHaveLength(1);

    // --- Reconnect: the online event is itself a drain trigger; the
    // status read rides the editor, the SERVER proves the create
    // landed, and the footnote counts it.
    await setNavigatorOnline(page, true);
    await context.setOffline(false);
    await page.evaluate(() => {
      window.location.hash = '';
    });
    await expectSyncStatus(page, /Synced/);
    await waitFor(
      async () => (await apiSongs(context.request)).length,
      (count) => count === 1,
      15_000,
      'the offline create lands on the server after reconnect',
    );
    await goToLibrary(page);
    // --- P4 review item 6: EXACT text on the count span — the old
    // footnote toContainText('1 song') substring-matched "11 songs".
    await expect(
      page.locator('[data-testid="library-footnote-count"]'),
    ).toHaveText('1 song');
    await expect(
      page.locator('[data-testid="library-footnote"]'),
    ).toContainText('Drag & drop');
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// N2. P4 REVIEW ITEM 7 — the appbar "Sync now" button is a live
// control, not furniture: online with a pending change, one click
// drains the outbox — the pill retires, the outbox empties, the
// status reads Synced, and the server proves the change landed.
// The pending change comes from a library-row DUPLICATE: the route
// stays on #/library (no editor landing, no autosave phantom to
// race the drain).
// ============================================================================
test('library-sync-now: the appbar button drains the pending outbox (P4 review item 7)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    // --- Seed one song server-side; the drain pulls it into the
    // cache (the setup's first sync already settled Synced).
    const song = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Sync Now Source',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await expectQueueDrained(page);

    // --- ONLINE with a PENDING change: duplicate from the row —
    // the create feed enqueues while the route stays put. The
    // automatic drain triggers (03 SR-3) are event/tick-driven, so
    // the entry waits for the MANUAL trigger under test (the 30 s
    // tick is the backstop; the proof completes well inside it).
    await goToLibrary(page);
    await page
      .locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-duplicate"]`,
      )
      .click();
    await waitForOutboxCount(page, 1);
    await expect(page.locator('[data-testid="library-sync-pill"]')).toHaveText(
      '1 change pending',
    );

    // --- THE CLICK: libraryStore.syncNow rides the repository's
    // trigger entry point (requestSync — the same single-flight
    // drain the automatic triggers run).
    await page.locator('[data-testid="library-sync-now"]').click();

    // --- The pill retires (the mounted idle node reads hidden —
    // P4 review item 3) and the outbox drains to EXACTLY zero
    // (poll the state, not the clock).
    await expect(
      page.locator('[data-testid="library-sync-pill"]'),
    ).toBeHidden();
    await expect
      .poll(async () => (await readOutboxEntries(page)).length, {
        timeout: 15_000,
        message: 'the manual drain empties the outbox',
      })
      .toBe(0);

    // --- The status reads Synced (editor chrome — the library
    // route has no status bar), and the server proves the
    // duplicate landed. Open the source song to get there: this
    // flow never put a REAL song in the editor, and a fresh
    // account's back-exit resolves to the library, not the editor.
    await page
      .locator(`[data-song-id="${song.id}"] [data-testid="library-row-open"]`)
      .click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await expectSyncStatus(page, /Synced/);
    await waitFor(
      async () => (await apiSongs(request)).length,
      (count) => count === 2,
      15_000,
      'the duplicate lands on the server after the manual drain',
    );
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// N2b. DRAIN DEPTH (library batch-scale lane — option 3): the appbar
// pill carries "Syncing k of N…" WHILE a drain runs — the route has
// no status bar, so the pill is this route's queue-state surface.
// The drain is THROTTLED at the network boundary (context.route
// delays each songs-API call, then forwards to the REAL backend): the
// per-entry window is wide enough to OBSERVE the depth instead of
// racing a 10ms drain.
// ============================================================================
test('drain depth: the appbar pill carries "Syncing k of N…" during a throttled drain', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const context = page.context();
  const request = context.request;

  try {
    // --- Seed one song server-side; the first sync settles Synced.
    const song = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Depth Source',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await expectQueueDrained(page);

    // --- THREE pending creates: duplicate the row three times (each
    // duplicate = one create entry; the route stays on #/library).
    // The button disables while the store is busy — each click waits
    // for its outbox entry (poll the state, not the clock).
    await goToLibrary(page);
    const duplicateButton = page.locator(
      `[data-song-id="${song.id}"] [data-testid="library-row-duplicate"]`,
    );
    for (const expected of [1, 2, 3]) {
      await duplicateButton.click();
      await waitForOutboxCount(page, expected);
    }
    await expect(page.locator('[data-testid="library-sync-pill"]')).toHaveText(
      '3 changes pending',
    );

    // --- THROTTLE the songs API: every drain call stalls 300ms
    // before forwarding (the real backend still answers — only the
    // observation window widens).
    await context.route('**/api/songs*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      await route.continue();
    });

    // --- THE CLICK: libraryStore.syncNow rides the repository's
    // trigger entry point.
    await page.locator('[data-testid="library-sync-now"]').click();

    // --- THEN the pill carries the drain depth DURING the drain
    // (each throttled entry owns a ~300ms observation window; the
    // regex rides the k-of-N shape, not one exact step).
    await expect(
      page.locator('[data-testid="library-sync-pill"]'),
    ).toContainText(/Syncing \d+ of \d+…/, { timeout: 30_000 });

    // --- Let the drain finish at full speed, then prove the queue
    // emptied and the resting state returned (the depth retires).
    await context.unroute('**/api/songs*');
    await expect
      .poll(async () => (await readOutboxEntries(page)).length, {
        timeout: 30_000,
        message: 'the throttled drain empties the outbox',
      })
      .toBe(0);
    await expect(page.locator('[data-testid="library-sync-pill"]')).toBeHidden({
      timeout: 15_000,
    });
    await waitFor(
      async () => (await apiSongs(request)).length,
      (count) => count === 4,
      15_000,
      'the source song + three duplicates land on the server',
    );
  } finally {
    await page.context().close();
  }
});

test('row text cells open the song and head columns align with the rows', async ({
  page,
  context,
}) => {
  const username = uniqueUsername('libopen');
  await registerAndVerify(context.request, username);
  await login(context.request, username);
  await page.goto('/#/library');
  await page.locator('[data-testid="library-new-song"]').click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  await goToLibrary(page);
  // The head's columns sit exactly on the row's columns: grid
  // elements size their OWN tracks, so the head carries a hidden
  // mirror of the action group and its `auto` track measures the
  // same width on both (owner report: misaligned headers).
  // The 'Sort:' prefix is display:none at this width (phone-only
  // chrome) — it is NOT a column, so it drops out of the
  // comparison instead of shifting every track.
  const alignment = await page.evaluate(() => {
    const head = document.querySelector('.library-table-head')!;
    const row = document.querySelector('.library-row')!;
    const xs = (el: Element) =>
      Array.from(el.children)
        .filter((child) => getComputedStyle(child).display !== 'none')
        .map((c) => Math.round(c.getBoundingClientRect().x));
    return { head: xs(head), row: xs(row) };
  });
  expect(alignment.head).toEqual(alignment.row);
  // Owner review: the row's TEXT cells open the song like Edit does
  // — the title cell first, then artist and date (same button).
  for (const cell of [
    'library-row-title',
    'library-row-artist',
    'library-row-updated',
  ]) {
    await page.locator(`.library-row [data-testid="${cell}"]`).click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await goToLibrary(page);
  }
  // WHOLE cell, not just the text (owner review rounds 2-3): the
  // button IS the grid item — clicks at the cell's right edge AND at
  // its top/bottom padding bands (the row's whitespace) open too.
  const artistCell = page.locator('.library-row .library-cell-artist');
  const cellBox = (await artistCell.boundingBox())!;
  await artistCell.click({
    position: { x: cellBox.width - 3, y: cellBox.height / 2 },
  });
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  await goToLibrary(page);
  const titleCell = page.locator('.library-row .library-cell-title');
  const titleBox = (await titleCell.boundingBox())!;
  await titleCell.click({
    position: { x: titleBox.width / 2, y: 2 },
  });
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
});

test('a long song title ellipsizes in the header on small screens', async ({
  page,
  context,
}) => {
  const username = uniqueUsername('longtitle');
  await registerAndVerify(context.request, username);
  await login(context.request, username);
  await page.goto('/#/library');
  await page.locator('[data-testid="library-new-song"]').click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  await goToLibrary(page);
  // Rename to something deliberately too long for a phone header.
  await page.locator('[data-testid="library-row-settings"]').first().click();
  await page
    .locator('[data-testid="song-settings-title-input"]')
    .fill('A Very Long Song Title That Will Not Fit Any Header Anywhere');
  // The derived slug would overflow the 64-char bound from a title
  // this long — pin a valid slug so Save enables.
  await page
    .locator('[data-testid="song-settings-slug-input"]')
    .fill('long-title-pin');
  await page.locator('[data-testid="song-settings-save"]').click();
  await expect(
    page.locator('[data-testid="song-settings-dialog"]'),
  ).toBeHidden();
  await page.locator('[data-testid="library-row-open"]').first().click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  await page.setViewportSize({ width: 420, height: 800 });
  await page.waitForTimeout(200);
  const m = await page.evaluate(() => {
    const title = document.querySelector('.song-title')!;
    const trigger = title.closest('button')!;
    const header = document.querySelector('.app-header')!;
    return {
      overflow: getComputedStyle(title).textOverflow,
      truncated: title.scrollWidth > title.clientWidth,
      headerH: header.getBoundingClientRect().height,
      triggerRight: trigger.getBoundingClientRect().right,
      vw: window.innerWidth,
      tooltip: trigger.getAttribute('title'),
    };
  });
  expect(m.overflow).toBe('ellipsis');
  expect(m.truncated).toBe(true);
  // The header stays a couple of rows at most and the trigger never
  // escapes the viewport (the old layout pushed actions off-screen).
  expect(m.headerH).toBeLessThanOrEqual(100);
  expect(m.triggerRight).toBeLessThanOrEqual(m.vw);
  // The full title stays reachable via the native tooltip.
  expect(m.tooltip).toBe(
    'A Very Long Song Title That Will Not Fit Any Header Anywhere',
  );
});

test('library header buttons carry icons and collapse to them', async ({
  page,
  context,
}) => {
  const username = uniqueUsername('libicons');
  await registerAndVerify(context.request, username);
  await login(context.request, username);
  await page.goto('/#/library');
  await page.locator('.library-toolbar').waitFor();
  const ids = [
    'library-new-song',
    'library-import',
    'library-export-all',
    'library-export',
    'library-restore',
    'library-sync-now',
  ];
  const missingIcon = await page.evaluate(
    (testIds: string[]) =>
      testIds.filter((id) => {
        const btn = document.querySelector(`[data-testid="${id}"]`);
        return btn !== null && btn.querySelector('svg.ic') === null;
      }),
    ids,
  );
  expect(missingIcon).toEqual([]);
  await page.setViewportSize({ width: 420, height: 800 });
  await page.waitForTimeout(150);
  const labelDisplay = await page
    .locator('[data-testid="library-import"] .header-btn-label')
    .evaluate((el) => getComputedStyle(el).display);
  expect(labelDisplay).toBe('none');
  // Icon-only still works: New song reaches the editor.
  await page.locator('[data-testid="library-new-song"]').click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
});

test('navigation exits live in the header, not floating footers', async ({
  page,
  context,
}) => {
  const username = uniqueUsername('navexit');
  await registerAndVerify(context.request, username);
  await login(context.request, username);
  await page.goto('/#/library');
  await page.locator('[data-testid="library-view"]').waitFor();
  // The library's way back rides the appbar; the shortcuts button is
  // gone (no shortcut applies on the library screen — the global
  // "?" key remains).
    // A working song so the header exits below resolve to the EDITOR —
  // a fresh account's default landing is the library.
  await createFirstSongViaLibrary(page);
  await page.goto('/#/library');
  await page.locator('[data-testid="library-view"]').waitFor();
await expect(
    page.locator('.library-appbar [data-testid="library-back"]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-testid="library-shortcuts-help"]'),
  ).toHaveCount(0);
  await page.locator('[data-testid="library-back"]').click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  // The account settings screen follows the same rule.
  await page.goto('/#/account');
  await expect(
    page.locator('.app-header [data-testid="settings-back-to-editor"]'),
  ).toBeVisible();
  await page.locator('[data-testid="settings-back-to-editor"]').click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
});

// ============================================================================
// N3. P4 REVIEW ROUND — the browse-row sibling geometry pin, MOVED here
// from tests/e2e/song-switch.spec.ts: the "Browse library…" row is
// session-gated (P2.9: signed-in only), so the default local-only suite
// never renders it — an `if (count() > 0)` branch there was dead code
// (the review's finding: that is how dead assertions die). This suite
// opens the switcher pop AUTHENTICATED, so the assertion bites. It runs
// at the review's short viewport (240px — the size at which the pre-fix
// static guard spilled the pop 14.5px past the viewport bottom and
// turned #app into a scroll container) WITH the browse row present:
// the window's bottom edge must stay inside the viewport AND the browse
// row must stay visible below it. The recents ride the shared IDB
// seeder (tests/e2e/seed-songs) — the recents meta list is client-local
// UI state (idb.ts), the same recipe the local-only suite uses.
// ============================================================================
test('song-switcher pop (signed in): the browse row is a live sibling below the recents window, inside a short viewport (P4 review round)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);

  try {
    // --- GIVEN a signed-in session plus NINE recents seeded straight
    // into the cache (the app's write-path cap is 5 — the pin exceeds
    // it on purpose so the scroll is unavoidable and the cap BINDS
    // at the short viewport):
    await seedSongs(page, seededRecents(9));
    // The seed writes IDB directly — reload so the library list picks
    // the rows up, then open one: the song-switcher is EDITOR chrome
    // (a fresh account's landing is the library).
    await page.reload();
    await page.locator('[data-testid="library-view"]').waitFor();
    await page
      .locator('[data-testid="library-row-open"]')
      .first()
      .click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

    // AND the review's short viewport — the pop's cap is measured
    // from the trigger's LIVE bottom edge AT OPEN, so the viewport
    // must already be short when the switcher opens:
    await page.setViewportSize({ width: 1280, height: 240 });

    // WHEN the switcher is opened (authenticated — the browse row
    // renders; library.load() on open picks up the seeded recents):
    await page.locator('[data-testid="song-switcher-button"]').click();
    await expect(
      page.locator('[data-testid="song-switcher-pop"]'),
    ).toBeVisible();
    const window_ = page.locator('[data-testid="song-switcher-recents"]');
    await expect(window_).toBeVisible();
    await expect(
      window_.locator('[data-testid="switcher-recent-song"]'),
    ).toHaveCount(9);
    // THEN the browse row is VISIBLE (the signed-in gate — the
    // assertion the local-only suite could never make):
    const browse = page.locator('[data-testid="switcher-browse-library"]');
    await expect(browse).toBeVisible();

    // --- The geometry, measured in one pass: the window's bottom
    // edge stays INSIDE the viewport (the measured guard — no static
    // anchor constant), the cap bound (the window shrank under its
    // 7-row max and the scroll is still forced), the browse row sits
    // OUTSIDE the window BELOW it (a sibling, not a row inside the
    // scroll area), fully inside the viewport, and #app did NOT
    // become the scroll container (the pre-fix spill symptom).
    const geometry = await page.evaluate(() => {
      const pick = (testId: string): HTMLElement => {
        const el = document.querySelector(`[data-testid="${testId}"]`);
        if (el === null) {
          throw new Error(`missing element: ${testId}`);
        }
        return el as HTMLElement;
      };
      const windowEl = pick('song-switcher-recents');
      const browseEl = pick('switcher-browse-library');
      const popEl = pick('song-switcher-pop');
      const app = document.getElementById('app');
      if (app === null) {
        throw new Error('missing element: #app');
      }
      return {
        viewportHeight: window.innerHeight,
        windowBottom: windowEl.getBoundingClientRect().bottom,
        windowScrollHeight: windowEl.scrollHeight,
        windowClientHeight: windowEl.clientHeight,
        browseTop: browseEl.getBoundingClientRect().top,
        browseBottom: browseEl.getBoundingClientRect().bottom,
        browseInsideWindow: windowEl.contains(browseEl),
        popBottom: popEl.getBoundingClientRect().bottom,
        appScrollHeight: app.scrollHeight,
        appClientHeight: app.clientHeight,
      };
    });

    // The window's bottom edge stays INSIDE the viewport, and so
    // does the pop frame (measured cap, border-box):
    expect(geometry.windowBottom).toBeLessThanOrEqual(geometry.viewportHeight);
    expect(geometry.popBottom).toBeLessThanOrEqual(geometry.viewportHeight);
    // The cap BOUND: nine rows scroll inside the shrunken window:
    expect(geometry.windowScrollHeight).toBeGreaterThan(
      geometry.windowClientHeight,
    );
    // The browse row is a SIBLING of the window, below it — not a
    // row inside the scroll area:
    expect(geometry.browseInsideWindow).toBe(false);
    expect(geometry.browseTop).toBeGreaterThanOrEqual(
      geometry.windowBottom - 1,
    );
    // AND it is fully visible inside the viewport (the pre-fix
    // spill: browse row + padding ran past the bottom edge):
    expect(geometry.browseBottom).toBeLessThanOrEqual(geometry.viewportHeight);
    // #app did NOT become the scroll container (the review
    // measured 254.5px of scrollable content at a 240px viewport):
    expect(geometry.appScrollHeight).toBeLessThanOrEqual(
      geometry.appClientHeight,
    );
  } finally {
    await page.context().close();
  }
});

// Owner report (2026-12-28): the ±10-only stepper quantized the
// reachable tempos (from 1 BPM: 1, 11, 21, … — 2–10 unreachable) and
// the display-only readout offered no exact entry. The readout is now
// an editable number input; this pin is the feature's proof.
test('the tempo readout is directly editable — any BPM is reachable', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    const song = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Tempo Input',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await goToLibrary(page);
    await page
      .locator(`[data-song-id="${song.id}"] [data-testid="library-row-open"]`)
      .click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

    const tempo = page.locator('[data-testid="tempo-value"]');
    await expect(tempo).toHaveValue('120');

    // Typing reaches what ±10 stepping could never land on.
    await tempo.fill('45');
    await tempo.press('Tab');
    await expect(tempo).toHaveValue('45');

    // The buttons still step ±10 FROM the entered value.
    await page.locator('[aria-label="Increase tempo"]').click();
    await expect(tempo).toHaveValue('55');

    // The store clamps out-of-range entry (TEMPO_MIN_BPM).
    await tempo.fill('0');
    await tempo.press('Enter');
    await expect(tempo).toHaveValue('1');
  } finally {
    await page.context().close();
  }
});
