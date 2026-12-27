/**
 * P5 LIBRARY-TAGS LANE PROOFS (05 FR-1.2 amendment; 06 Phase 5
 * ledger line).
 *
 * Runs against the REAL backend, same-origin (the harness module doc
 * in ./helpers.ts — the P2.4/P2.5/P2.9 style this chunk extends). The
 * sync suite owns the SERVER round-trip pins (the task's ruling:
 * "settings dialog add/remove rides the sync feed — sync suite for
 * the server round-trip").
 *
 * The proofs (owner rulings, verbatim in 05 FR-1.2 amendment):
 *  1. the settings dialog's chip field rides the sync feed end to
 *     end (add → server, remove → server);
 *  2. library rows wear muted clickable badges — click = filter;
 *  2b. the extreme-tag badge wraps inside its chip at phone width
 *      (the 085e5a4 geometry claim — RELOCATED from the local
 *      suite, where its premise could never hold: the library is
 *      account-gated; recorded in 06);
 *  3. the toolbar dropdown lists EVERY tag SORTED (plain string
 *     order) and filters single-active;
 *  4. the search box matches tag NAMES (title/artist/tags
 *     predicate — mutation-proofed: the tag word sits in no other
 *     field);
 *  5. the import panel's ONE batch field lands on the WHOLE set.
 *
 * Grouping-by-tag sections are DEFERRED (recorded in 06, not built) —
 * nothing here pins them.
 */

import { expect, test, type Browser, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  apiCreateSong,
  apiSong,
  apiSongs,
  login,
  registerAndVerify,
  triggerDrain,
  uniqueUsername,
  waitFor,
} from './helpers';
import { testDocument } from '../../src/app/sync/fakes';

const FIXTURES = fileURLToPath(
  new URL('../../specs/fixtures/tef-samples', import.meta.url),
);
const GT_GUITAR = join(FIXTURES, 'gt-guitar.tef');
const GT_BANJO = join(FIXTURES, 'gt-banjo.tef');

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
  const username = uniqueUsername('tags');
  await registerAndVerify(context.request, username);
  await login(context.request, username);
  await page.goto('http://127.0.0.1:8788/');
  // Fresh account → library landing — the suite's subject.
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
// 1. The settings dialog's chip field RIDES THE SYNC FEED — the
//    server round-trip (add → server, remove → server).
// ============================================================================
test('settings dialog tag add/remove rides the sync feed (server round-trip)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    const song = await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Tag Round Trip',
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

    // --- ADD: open the settings dialog, type the tag + Enter (the
    // chip field creates it on the song), Save.
    await page
      .locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-settings"]`,
      )
      .click();
    await expect(
      page.locator('[data-testid="song-settings-dialog"]'),
    ).toBeVisible();
    await page
      .locator('[data-testid="song-settings-tag-input"]')
      .fill('bluegrass');
    await page.keyboard.press('Enter');
    await expect(
      page.locator('[data-testid="song-settings-tag-chip-bluegrass"]'),
    ).toBeVisible();
    await page.locator('[data-testid="song-settings-save"]').click();
    await expect(
      page.locator('[data-testid="song-settings-dialog"]'),
    ).toBeHidden();
    // The library reflects it immediately (the flush-before-reflect
    // discipline): the row wears the badge.
    await expect(
      page.locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-tag-bluegrass"]`,
      ),
    ).toBeVisible();

    // --- The SERVER carries it on the drain (the round trip).
    await triggerDrain(page);
    const tagged = await waitFor(
      async () => {
        const fetched = await apiSong(request, song.id).catch(() => null);
        return fetched !== null && fetched.tags?.includes('bluegrass')
          ? fetched
          : null;
      },
      (fetched) =>
        fetched !== null && fetched.tags?.includes('bluegrass') === true,
      15_000,
      'the added tag reaches the server',
    );
    expect(tagged.tags).toEqual(['bluegrass']);

    // --- REMOVE: reopen the dialog, ✕ the chip, Save. The song
    // survives — removing a tag never removes the song.
    await page
      .locator(
        `[data-song-id="${song.id}"] [data-testid="library-row-settings"]`,
      )
      .click();
    await page
      .locator(
        '[data-testid="song-settings-tag-chip-bluegrass"] [data-testid="song-settings-tag-remove"]',
      )
      .click();
    await page.locator('[data-testid="song-settings-save"]').click();
    await expect(
      page.locator('[data-testid="song-settings-dialog"]'),
    ).toBeHidden();

    await triggerDrain(page);
    const untagged = await waitFor(
      async () => {
        const fetched = await apiSong(request, song.id).catch(() => null);
        return fetched !== null && (fetched.tags ?? []).length === 0
          ? fetched
          : null;
      },
      (fetched) => fetched !== null && (fetched.tags ?? []).length === 0,
      15_000,
      'the removed tag leaves the server record',
    );
    expect(untagged.tags).toEqual([]);
    // The row still exists (untagged — the song survives):
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      1,
    );
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 2. Row badges — muted, clickable, click = filter by that tag.
// ============================================================================
test('library row tag badge click filters the list (and All restores it)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Bluegrass Anthem',
      document: testDocument(120),
      tags: ['bluegrass'],
    });
    await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Plain Song',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await waitFor(
      () => apiSongs(request),
      (songs) => songs.length === 2,
      15_000,
      'both songs reach the client cache',
    );
    await goToLibrary(page);
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      2,
    );

    // --- The tagged row wears the badge; the untagged row does not.
    await expect(
      page.locator('[data-testid="library-row-tag-bluegrass"]'),
    ).toBeVisible();

    // --- Click = filter by that tag: the list narrows to the carrier.
    await page.locator('[data-testid="library-row-tag-bluegrass"]').click();
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      1,
    );
    expect(await rowTitles(page)).toEqual(['Bluegrass Anthem']);
    // The dropdown agrees (single-active filter — one field):
    await expect(
      page.locator('[data-testid="library-tag-filter"]'),
    ).toHaveValue('bluegrass');

    // --- "All tags" restores the full list.
    await page.locator('[data-testid="library-tag-filter"]').selectOption('');
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      2,
    );
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 2b. Row badges at PHONE width — the 085e5a4 geometry claim,
//     RELOCATED from tests/e2e/song-tags-sidebar.spec.ts (the local
//     pin was born red: it clicked a `back-to-library-button` testid
//     that never existed, and the library is account-gated so the
//     row badge never renders in the local-only suite — the claim
//     lives where its premise holds; recorded in 06).
// ============================================================================
test('an extreme tag badge wraps inside its chip and never leaks the row at 480', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    // --- A song born with an EXTREME (64-char) tag:
    const extreme = 'x'.repeat(64);
    await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Extreme Badge',
      document: testDocument(120),
      tags: [extreme],
    });
    await triggerDrain(page);
    await waitFor(
      () => apiSongs(request),
      (songs) => songs.length === 1,
      15_000,
      'the song reaches the client cache',
    );
    await goToLibrary(page);

    // --- The row wears the extreme tag's badge:
    const badge = page.locator(`[data-testid="library-row-tag-${extreme}"]`);
    await expect(badge).toBeVisible();

    // --- At phone width the document never overflows horizontally
    // (the badge WRAPS inside its own chip — .library-row-badge's
    // min-width/overflow-wrap rule):
    await page.setViewportSize({ width: 480, height: 800 });
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // --- AND the actions column never intersects the badge's box
    // (the stacked row's line-one geometry — title + actions share
    // the line; the badge must stay inside the title track):
    const badgeBox = await badge.boundingBox();
    const actionsBox = await page
      .locator('.library-cell-actions')
      .first()
      .boundingBox();
    expect(badgeBox).not.toBeNull();
    expect(actionsBox).not.toBeNull();
    const intersects =
      badgeBox!.x < actionsBox!.x + actionsBox!.width &&
      actionsBox!.x < badgeBox!.x + badgeBox!.width &&
      badgeBox!.y < actionsBox!.y + actionsBox!.height &&
      actionsBox!.y < badgeBox!.y + badgeBox!.height;
    expect(intersects).toBe(false);
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 3. The toolbar dropdown — EVERY tag in the library, SORTED (plain
//    string order), single-active + "All". MUTATION-PROOF: the tags
//    are minted OUT of order and mixed-case, so an unsorted render
//    (insertion order) or a locale comparator reddens this pin.
// ============================================================================
test('the tag dropdown lists every library tag sorted and filters', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    // Minted deliberately out of alphabetical order, mixed case:
    await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Zeta Song',
      document: testDocument(120),
      tags: ['zephyr'],
    });
    await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Alpha Song',
      document: testDocument(120),
      tags: ['apple'],
    });
    await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Mid Song',
      document: testDocument(120),
      tags: ['Mandolin'],
    });
    await triggerDrain(page);
    await waitFor(
      () => apiSongs(request),
      (songs) => songs.length === 3,
      15_000,
      'the three songs reach the client cache',
    );
    await goToLibrary(page);
    // The SERVER count above can resolve pre-pull — the dropdown's
    // vocabulary is the CACHE projection, so gate on the rendered
    // rows first (the auto-retrying expect gives the pull the window
    // it needs; the flake this replaces read the options mid-pull).
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      3,
    );

    // --- The option list: "All" first, then EVERY tag in PLAIN
    // string order (code units: 'M' < 'a' < 'z' — a locale
    // comparator would order 'apple' before 'Mandolin').
    const options = await page
      .locator('[data-testid="library-tag-filter"] option')
      .allTextContents();
    expect(options).toEqual(['All tags', 'Mandolin', 'apple', 'zephyr']);

    // --- Selecting a tag filters single-active.
    await page
      .locator('[data-testid="library-tag-filter"]')
      .selectOption('apple');
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      1,
    );
    expect(await rowTitles(page)).toEqual(['Alpha Song']);

    // --- "All tags" restores.
    await page.locator('[data-testid="library-tag-filter"]').selectOption('');
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      3,
    );
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 4. The search box matches TAG NAMES (title/artist/tags predicate).
//    MUTATION-PROOF: the tag word sits in NO other field of the song
//    — dropping the tags leg from the predicate empties the result.
// ============================================================================
test('search matches a tag name the title and artist do not contain', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Plain Title',
      document: testDocument(120),
      tags: ['zephyrtag'],
    });
    await apiCreateSong(request, {
      id: crypto.randomUUID(),
      title: 'Other Song',
      document: testDocument(120),
    });
    await triggerDrain(page);
    await waitFor(
      () => apiSongs(request),
      (songs) => songs.length === 2,
      15_000,
      'both songs reach the client cache',
    );
    await goToLibrary(page);

    // --- Searching the TAG word finds the carrier (and only it):
    await page.locator('[data-testid="library-search"]').fill('zephyrtag');
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      1,
    );
    expect(await rowTitles(page)).toEqual(['Plain Title']);

    // --- A word in no field matches nothing (the empty state + the
    // clear-filters action both stay honest):
    await page.locator('[data-testid="library-search"]').fill('zzz-nothing');
    await expect(page.locator('[data-testid="library-empty"]')).toBeVisible();
    await page.locator('[data-testid="library-clear-search"]').click();
    await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
      2,
    );
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 5. The import panel's ONE batch field — "Tag this import as…"
//    lands on the WHOLE ready set (create-on-use; per-file inputs
//    were rejected as noise).
// ============================================================================
test('the import batch tag lands on the whole imported set', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupLibraryPage(browser);
  const request = page.context().request;

  try {
    await goToLibrary(page);
    await page
      .locator('[data-testid="library-import-input"]')
      .setInputFiles([GT_GUITAR, GT_BANJO]);

    // --- The panel carries the ONE optional batch field.
    const batchInput = page.locator('[data-testid="tef-import-batch-tag"]');
    await expect(batchInput).toBeVisible();
    await batchInput.fill('session-tune');
    await page.locator('[data-testid="tef-import-confirm"]').click();

    // --- The batch stayed on the library; both songs exist.
    await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
    await expect(page.locator('[data-testid="library-row-title"]')).toHaveCount(
      2,
    );

    // --- BOTH songs carry the tag on the server (the whole set —
    // not the first file, not a per-file input):
    await triggerDrain(page);
    const songs = await waitFor(
      () => apiSongs(request),
      (listed) => listed.length === 2,
      15_000,
      'both imported songs reach the server',
    );
    for (const item of songs) {
      const fetched = await apiSong(request, item.id);
      expect(fetched.tags).toEqual(['session-tune']);
    }

    // --- The panel reset: a fresh drop starts untagged (the draft
    // rode the consumed batch).
    await page
      .locator('[data-testid="library-import-input"]')
      .setInputFiles(GT_GUITAR);
    await expect(
      page.locator('[data-testid="tef-import-batch-tag"]'),
    ).toHaveValue('');
    await page.locator('[data-testid="tef-import-cancel"]').click();
  } finally {
    await page.context().close();
  }
});
