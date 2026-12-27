/**
 * P4 LIBRARY SORT pins — the table head's column headers sort on
 * click (owner: "allow clicking on a header to re-sort via that
 * column (e.g. clicking on Title sorts by the song title)").
 *
 * PLACEMENT judgment call (reported): the task asked for the DEFAULT
 * suite, but the library route is ACCOUNT-GATED (05 FR-1.1.4 — the
 * routing guard collapses #/library to the editor in local-only
 * mode; the default suite's session state has no API surface). The
 * library e2e therefore lives HERE, signed-in — exactly like every
 * other library pin (the same precedent the song-switch spec
 * documents for the session-gated browse row). The premise itself
 * is pinned in tests/e2e/library-gating.spec.ts, so the reason this
 * spec cannot live in the default suite stays true.
 *
 * The songs are seeded straight into the REAL cache (../e2e/
 * seed-songs) with DISTINCT titles, artists and explicit cache-write
 * epochs, so every expected order is exact — no timing races. The
 * head buttons write the store's ONE {key, direction} state — they
 * are the sort surface at EVERY width: P4 owner direction REMOVED
 * the toolbar select ("not sure we still need the sort button if
 * the headers do the same thing"), and at ≤700px the head becomes
 * the phone's CONTROL STRIP instead of hiding — phones keep the
 * same sorting vocabulary (the head row there is a control strip,
 * not column headers).
 *
 * The click rule (songList.sortStateAfterHeaderClick): clicking a
 * DIFFERENT column switches the key with ASC; clicking the SAME
 * column toggles the direction.
 *
 * Review round (accessible sort state): the direction is NO LONGER
 * pinned through an aria-sort attribute — aria-sort is valid ARIA
 * only on columnheader/rowheader (axe-core's ARIA data), and on a
 * BUTTON NVDA/JAWS/VoiceOver ignore it; a toHaveAttribute pin would
 * pin the DOM chrome, not the exposed state (false confidence).
 * The pins now assert the EXPOSED state: the ACTIVE column's
 * accessible name ("Sort by Title, sorted ascending") + the polite
 * live region's text ("Sorted by Title, ascending"), with a
 * regression guard that no head button carries aria-sort.
 *
 * Judgment call (documented in songList.ts + the commit body):
 * 'asc' means the key's NATURAL order for EVERY key — for Updated
 * that is OLDEST-first (the legacy default 'updatedAt' was newest-
 * first = desc). So "click Updated" after Artist lands on ASCENDING
 * (oldest first), and one more click toggles back to the default
 * newest-first order. BOTH are pinned here, so neither reading of
 * "back to updated order" can regress silently.
 */

import { expect, test, type Page } from '@playwright/test';
import {
  BASE_URL,
  expectSyncStatus,
  login,
  registerAndVerify,
  uniqueUsername,
} from './helpers';
import { seedSongs } from '../e2e/seed-songs';

const sortHead = (key: string) => `[data-testid="library-sort-head-${key}"]`;
const sortIndicator = (key: string) =>
  `[data-testid="library-sort-indicator-${key}"]`;
/** The polite sort announcement (keep-mounted role=status region —
 *  house live-region pattern, the sync pill's precedent). */
const SORT_ANNOUNCEMENT = '[data-testid="library-sort-announcement"]';

/** Distinct, explicit epochs — the updated-order pins are exact (a
 *  ms collision would make them flaky; seed-songs carries them).
 *  The seeded records are LOCAL-ONLY (version 0, never on the
 *  server): the sort keys the cache-write epoch — deterministic. */
const EPOCH = Date.parse('2026-03-01T00:00:00.000Z');

/** Five songs: distinct titles, four distinct artists + one null
 *  (the '—' row — nulls-last under the artist key), five distinct
 *  epochs. Titles are single-case so localeCompare ordering is
 *  unambiguous (the collation footnote in songList.ts). */
const SEEDED_SONGS = [
  {
    id: 'e2e-sort-zephyr',
    title: 'Zephyr Song',
    artist: 'Zeta',
    updatedAt: EPOCH + 5000,
  },
  {
    id: 'e2e-sort-alpha',
    title: 'Alpha Tune',
    artist: 'Alpha',
    updatedAt: EPOCH + 4000,
  },
  {
    id: 'e2e-sort-middle',
    title: 'Middle Song',
    artist: 'Mid',
    updatedAt: EPOCH + 3000,
  },
  {
    id: 'e2e-sort-bridge',
    title: 'Bridge Pass',
    artist: null,
    updatedAt: EPOCH + 2000,
  },
  {
    id: 'e2e-sort-coda',
    title: 'Coda Light',
    artist: 'Beta',
    updatedAt: EPOCH + 1000,
  },
];

// Every expected order, derived once (the assertions stay honest —
// they compare against these, never re-derive them):
const UPDATED_DESC = [
  'Zephyr Song',
  'Alpha Tune',
  'Middle Song',
  'Bridge Pass',
  'Coda Light',
];
const TITLE_ASC = [
  'Alpha Tune',
  'Bridge Pass',
  'Coda Light',
  'Middle Song',
  'Zephyr Song',
];
const TITLE_DESC = [...TITLE_ASC].reverse();
const UPDATED_ASC = [...UPDATED_DESC].reverse();
/** Artist ASC: Alpha, Beta, Mid, Zeta — then the '—' row LAST
 *  (the nulls-last rule, both directions). */
const ARTIST_ASC = [
  'Alpha Tune',
  'Coda Light',
  'Middle Song',
  'Zephyr Song',
  'Bridge Pass',
];

/** Registers → verifies → logs in, boots the app and waits for the
 *  first sync to settle (the sync suite's setup recipe), then seeds
 *  the five sort songs and opens the library (the view's mount
 *  re-reads the cache — the seeded rows render; a fresh account has
 *  no server songs, so the list is EXACTLY the seed). */
async function openSeededLibrary(page: Page): Promise<void> {
  const username = uniqueUsername('libsort');
  await registerAndVerify(page.context().request, username);
  await login(page.context().request, username);
  await page.goto(`${BASE_URL}/`);
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  await expectSyncStatus(page, /Synced/);
  await seedSongs(page, SEEDED_SONGS);
  await page.evaluate(() => {
    window.location.hash = '#/library';
  });
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
  await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(
    SEEDED_SONGS.length,
  );
}

async function rowTitles(page: Page): Promise<string[]> {
  return page
    .locator('[data-testid="library-row-title"]')
    .allTextContents()
    .then((titles) => titles);
}

test('library column headers sort on click (P4 owner contract)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    // GIVEN the library open with the five seeded songs — the
    // default order is updatedAt DESC (newest first), the legacy
    // P2.9 order the DEFAULT_LIBRARY_SORT state preserves
    // byte-for-byte:
    await openSeededLibrary(page);
    expect(await rowTitles(page)).toEqual(UPDATED_DESC);
    // The exposed state on load (review round): the DEFAULT's
    // active column carries its direction in the ACCESSIBLE NAME,
    // the live region is EMPTY (keep-mounted region, injected only
    // on change — a pre-filled region is not reliably announced),
    // and NO head button carries aria-sort — invalid on a button
    // (axe-core's ARIA data: columnheader/rowheader only). The
    // regression guard keeps it from coming back:
    await expect(
      page.getByRole('button', {
        name: 'Sort by Updated, sorted descending',
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator(SORT_ANNOUNCEMENT)).toHaveText('');
    for (const key of ['title', 'artist', 'updatedAt']) {
      await expect(page.locator(sortHead(key))).not.toHaveAttribute(
        'aria-sort',
      );
    }

    // --- Click Title (a DIFFERENT column): the key switches with
    // ASC. Clicked by ROLE + accessible name — the a11y contract
    // ("Sort by Title") is part of the pin, not an afterthought.
    await page.getByRole('button', { name: 'Sort by Title' }).click();
    expect(await rowTitles(page)).toEqual(TITLE_ASC);
    // The active column's accessible NAME carries the direction
    // (the aria-sort replacement — review round); the indicator
    // glyph stays the visible affordance:
    await expect(
      page.getByRole('button', {
        name: 'Sort by Title, sorted ascending',
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator(sortIndicator('title'))).toHaveText('▲');
    // Inactive columns keep the PLAIN name (no direction suffix):
    await expect(
      page.getByRole('button', { name: 'Sort by Artist', exact: true }),
    ).toBeVisible();
    // The polite live region announced the change:
    await expect(page.locator(SORT_ANNOUNCEMENT)).toHaveText(
      'Sorted by Title, ascending',
    );

    // --- Click Title AGAIN (the SAME column): the direction
    // toggles, the key stays.
    await page.locator(sortHead('title')).click();
    expect(await rowTitles(page)).toEqual(TITLE_DESC);
    await expect(
      page.getByRole('button', {
        name: 'Sort by Title, sorted descending',
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator(sortIndicator('title'))).toHaveText('▼');
    await expect(page.locator(SORT_ANNOUNCEMENT)).toHaveText(
      'Sorted by Title, descending',
    );

    // --- Click Artist (a DIFFERENT column): artist ASC — named
    // artists A-to-Z, the '—' row LAST (nulls-last, both
    // directions).
    await page.locator(sortHead('artist')).click();
    expect(await rowTitles(page)).toEqual(ARTIST_ASC);
    await expect(
      page.getByRole('button', {
        name: 'Sort by Artist, sorted ascending',
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator(sortIndicator('artist'))).toHaveText('▲');
    // The '—' row really is last — the artist CELL renders it:
    await expect(
      page.locator('[data-testid="library-row-artist"]').last(),
    ).toHaveText('—');
    await expect(page.locator(SORT_ANNOUNCEMENT)).toHaveText(
      'Sorted by Artist, ascending',
    );

    // --- Click Updated (a DIFFERENT column): the key switches
    // with ASC — the updated key's natural order is OLDEST-first
    // (the documented judgment call: one direction meaning across
    // keys).
    await page.locator(sortHead('updatedAt')).click();
    expect(await rowTitles(page)).toEqual(UPDATED_ASC);
    await expect(
      page.getByRole('button', {
        name: 'Sort by Updated, sorted ascending',
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator(sortIndicator('updatedAt'))).toHaveText('▲');
    await expect(page.locator(SORT_ANNOUNCEMENT)).toHaveText(
      'Sorted by Updated, ascending',
    );

    // --- Click Updated AGAIN (same column): toggles back to DESC
    // — the default newest-first order ("back to updated order" in
    // its original sense; pinned so the toggle can never regress).
    await page.locator(sortHead('updatedAt')).click();
    expect(await rowTitles(page)).toEqual(UPDATED_DESC);
    await expect(
      page.getByRole('button', {
        name: 'Sort by Updated, sorted descending',
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator(sortIndicator('updatedAt'))).toHaveText('▼');
    await expect(page.locator(SORT_ANNOUNCEMENT)).toHaveText(
      'Sorted by Updated, descending',
    );

    // --- Phone widths (≤700px): the head is NO LONGER hidden —
    // P4 owner direction removed the toolbar select (the headers
    // own sorting at every width), so the head becomes the phone's
    // CONTROL STRIP: visible and clickable, riding the SAME
    // {key, direction} state. A head click here re-sorts the
    // stacked rows (honesty rule: no pin operates a hidden control).
    await page.setViewportSize({ width: 600, height: 800 });
    await expect(page.locator('.library-table-head')).toBeVisible();
    await page.locator(sortHead('title')).click();
    expect(await rowTitles(page)).toEqual(TITLE_ASC);
    // The strip carries the synced state through the SAME exposed
    // vocabulary as desktop — the accessible name + the indicator
    // glyph (the name is pinned through its aria-label SOURCE; no
    // aria-sort attribute anywhere, review round):
    await expect(page.locator(sortHead('title'))).toHaveAttribute(
      'aria-label',
      'Sort by Title, sorted ascending',
    );
    await expect(page.locator(sortIndicator('title'))).toHaveText('▲');
    // The head-driven change announced itself too (the region
    // rides the STATE, not the control that changed it):
    await expect(page.locator(SORT_ANNOUNCEMENT)).toHaveText(
      'Sorted by Title, ascending',
    );
  } finally {
    await context.close();
  }
});
