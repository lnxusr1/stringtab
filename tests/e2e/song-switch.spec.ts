/**
 * Song-switch playback pins — switching songs WHILE PLAYING must
 * STOP the transport and reset everything (owner contract: "switching
 * songs must STOP playback and reset everything so the next play
 * starts from the beginning").
 *
 * The bug this pins: every UI switch route (the header's recent-song
 * dropdown, the library's open button, the create-song swap) funnels
 * through the editor store's hydrateSong, and the playback controller
 * used to ride the same resync path a document edit takes — the
 * transport kept running and carried the playhead/time position into
 * the NEW song ("it just keeps playing from the same measure in the
 * new song"). The controller now detects the songId flip and stops
 * instead; these pins prove the contract end-to-end.
 *
 * Runs against the PROD build (same server as playback.spec.ts).
 * Determinism rides the seed song (5 measures × 2 s at 120 BPM) plus
 * a second song seeded straight into the cache — the switch target is
 * a real cached record, so the dropdown open → openSongById →
 * hydrateSong path is the REAL product route, not a stub.
 *
 * The P4 recents scroll-window pins live here too (seeding shared via
 * ./seed-songs): NINE recents seeded straight into the cache prove
 * the switcher's visible window (7 rows) forces a scroll WITHOUT
 * truncating the list, with EXACT row arithmetic (the pinned line
 * box + the --switcher-row-height variable the CSS cap consumes),
 * and a short-viewport probe pins the MEASURED guard (the window's
 * bottom edge stays inside the viewport; #app never becomes the
 * scroll container). The browse-row sibling geometry pin lives in
 * the SIGNED-IN sync suite (tests/e2e-sync/library.spec.ts) — the
 * session-gated browse row never renders in this local-only suite.
 */

import { expect, test } from '@playwright/test';
import { seededRecents, seedSongs } from './seed-songs';

const TRANSPORT_PLAY = '[data-testid="transport-play"]';
const PLAYHEAD = '[data-testid="playhead"]';
const SONG_SWITCHER_BUTTON = '[data-testid="song-switcher-button"]';
const SWITCHER_RECENT_SONG = '[data-testid="switcher-recent-song"]';
const SWITCHER_RECENTS_WINDOW = '[data-testid="song-switcher-recents"]';
const SONG_TITLE = '[data-testid="song-title"]';

/** The seeded switch target — identity the test controls end to end. */
const SWITCH_TARGET_ID = 'e2e-switch-target-song';
const SWITCH_TARGET_TITLE = 'Switch Target';

/** The recents scroll-window pin: the visible window shows 7 rows
 *  (the pinned row metric: 29px/row — app.css), so the seed must
 *  OVERFLOW it — nine recents make the scroll unavoidable. */
const RECENTS_SEED_COUNT = 9;
const VISIBLE_RECENT_ROWS = 7;

/** The short-viewport probe's height (px) — the review's probe size:
 *  low enough that the pop's measured cap BINDS (the window shrinks
 *  under its 7-row max), high enough that the header still renders. */
const SHORT_VIEWPORT_HEIGHT_PX = 240;

async function openEditor(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** The nine seeded recents for the scroll-window pin — distinct
 *  titles, newest first (array order = dropdown order). */
const SEEDED_RECENTS = seededRecents(RECENTS_SEED_COUNT);

test.describe('song switch while playing (owner contract)', () => {
  test('switching songs stops the transport; the next play starts at the beginning', async ({
    page,
  }) => {
    // GIVEN the editor open on the seed song, plus the switch target
    // in the cache + recents:
    await openEditor(page);
    await seedSongs(page, [
      { id: SWITCH_TARGET_ID, title: SWITCH_TARGET_TITLE },
    ]);
    const play = page.locator(TRANSPORT_PLAY);
    const playhead = page.locator(PLAYHEAD);

    // WHEN the seed song is played and the playhead travels well
    // into measure 0 (1.2 s of a 2 s measure — a carried position
    // would be unmistakable),
    await play.click();
    await expect(play).toHaveAttribute('aria-pressed', 'true');
    await expect(playhead).toBeVisible();
    await page.waitForTimeout(1200);

    // AND the user switches songs via the header's recent-song
    // dropdown,
    await page.locator(SONG_SWITCHER_BUTTON).click();
    const recent = page
      .locator(SWITCHER_RECENT_SONG)
      .filter({ hasText: SWITCH_TARGET_TITLE });
    await expect(recent).toBeVisible();
    await recent.click();

    // THEN the switch actually happened (the header names the new
    // song) AND the transport STOPPED: the play button is not
    // pressed and the playhead is unmounted (the store's gate —
    // the position reset to the beginning, not carried over):
    await expect(page.locator(SONG_TITLE)).toHaveText(SWITCH_TARGET_TITLE);
    await expect(play).toHaveAttribute('aria-pressed', 'false');
    await expect(playhead).toHaveCount(0);

    // WHEN play is pressed again in the new song,
    await play.click();
    await expect(play).toHaveAttribute('aria-pressed', 'true');
    await expect(playhead).toBeVisible();

    // THEN the first playhead sample sits inside measure 0's START
    // band — at the beginning, not the carried position: the line's
    // x is within the measure-0 box's left edge plus a fraction of
    // the measure width (the sample lands well inside the first
    // beat; a carried position would sit ~60% into the measure):
    const firstSample = await playhead.boundingBox();
    const measure0 = await page
      .locator('.canvas-zone [data-measure="0"]')
      .boundingBox();
    if (firstSample === null || measure0 === null) {
      throw new Error('the playhead or measure 0 produced no bounding box');
    }
    expect(firstSample.x).toBeGreaterThanOrEqual(measure0.x - 8);
    expect(firstSample.x).toBeLessThanOrEqual(
      measure0.x + measure0.width * 0.45,
    );

    // AND it ticks forward from there (the pass really runs from
    // the beginning — bounded sanity sample):
    await page.waitForTimeout(300);
    const secondSample = await playhead.boundingBox();
    if (secondSample === null) {
      throw new Error('the playhead lost its bounding box mid-pass');
    }
    expect(secondSample.x).toBeGreaterThan(firstSample.x);
  });
});

test.describe('song-switcher recents scroll window (P4 owner review)', () => {
  test('nine recents overflow a 7-row window: the scroll is forced, the list is NOT truncated', async ({
    page,
  }) => {
    // GIVEN the editor open plus NINE distinct recents seeded straight
    // into the cache (the app's write-path cap is 5 — seeding the meta
    // list directly is how a pin exceeds it on purpose):
    await openEditor(page);
    const seeded = SEEDED_RECENTS;
    await seedSongs(page, seeded);

    // WHEN the switcher is opened, the recents window mounts:
    await page.locator(SONG_SWITCHER_BUTTON).click();
    const window_ = page.locator(SWITCHER_RECENTS_WINDOW);
    await expect(window_).toBeVisible();
    const rows = page.locator(SWITCHER_RECENT_SONG);
    // AND every seeded recent is reachable — the cap is a visible
    // window, not a list limit (the LIST itself is never truncated):
    await expect(rows).toHaveCount(RECENTS_SEED_COUNT);

    // THEN the window FORCES a scroll: its content is taller than its
    // box (scrollHeight > clientHeight):
    const geometry = await window_.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      boxHeight: el.getBoundingClientRect().height,
      rowHeight: el.firstElementChild?.getBoundingClientRect().height ?? 0,
    }));
    expect(geometry.scrollHeight).toBeGreaterThan(geometry.clientHeight);

    // AND the row/window arithmetic is EXACT — no tolerance class
    // (P4 review round): the line box is PINNED (line-height: 15px,
    // app.css), so the row cannot ride the platform font stack (the
    // normal line box measured 29/30/32px depending on which font
    // the stack resolved to), and the row metric rides
    // --switcher-row-height — the SAME variable that feeds the CSS
    // max-height (calc(7 * var(...))). The pin reads the variable
    // from the page itself, so pin and product arithmetic can never
    // drift apart:
    const rowMetric = await window_.evaluate((el) =>
      getComputedStyle(el).getPropertyValue('--switcher-row-height').trim(),
    );
    expect(rowMetric, '--switcher-row-height must be a px value').toMatch(
      /^\d+px$/,
    );
    const rowHeightPx = Number.parseFloat(rowMetric);
    // The rendered row IS the pinned metric (7 + 15 + 7 = 29 exact):
    expect(geometry.rowHeight).toBe(rowHeightPx);
    // AND the window box is EXACTLY the visible count: 7 × 29 = 203:
    expect(geometry.boxHeight).toBe(VISIBLE_RECENT_ROWS * rowHeightPx);

    // AND the FIRST seeded row is visible at the TOP of the window
    // (no phantom scroll offset on open):
    const firstRow = rows.first();
    await expect(firstRow).toContainText(seeded[0].title);
    const firstBox = await firstRow.boundingBox();
    const windowBox = await window_.boundingBox();
    if (firstBox === null || windowBox === null) {
      throw new Error('the first row or window produced no bounding box');
    }
    expect(Math.abs(firstBox.y - windowBox.y)).toBeLessThanOrEqual(1);

    // WHEN the window is scrolled to the very bottom,
    await window_.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });

    // THEN the LAST seeded title is visible (flush with the window's
    // bottom edge — every recent stays reachable by scrolling):
    const lastRow = rows.last();
    await expect(lastRow).toContainText(seeded[seeded.length - 1].title);
    const lastBox = await lastRow.boundingBox();
    const scrolledWindowBox = await window_.boundingBox();
    if (lastBox === null || scrolledWindowBox === null) {
      throw new Error('the last row or window produced no bounding box');
    }
    expect(lastBox.y).toBeGreaterThanOrEqual(scrolledWindowBox.y - 1);
    expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(
      scrolledWindowBox.y + scrolledWindowBox.height + 1,
    );

    // NOTE (P4 review round): the browse-row sibling geometry pin —
    // the browse row sits OUTSIDE the scroll window, below it, fixed
    // at the pop's bottom — LIVES IN THE SIGNED-IN SYNC SUITE
    // (tests/e2e-sync/library.spec.ts). The library entry is
    // session-gated (P2.9: signed-in only) and this suite runs
    // local-only, where the row never renders; an `if (count() > 0)`
    // branch here was dead code — the review's finding.
  });

  test('the recents window stays inside a short viewport: the measured guard binds and #app never scrolls', async ({
    page,
  }) => {
    // GIVEN the editor open plus NINE recents (at full height the
    // window would be the full 7-row 203px — the guard MUST bind at
    // the short viewport), seeded straight into the cache:
    await openEditor(page);
    await seedSongs(page, SEEDED_RECENTS);
    await page.setViewportSize({
      width: 1280,
      height: SHORT_VIEWPORT_HEIGHT_PX,
    });

    // WHEN the switcher opens on the short screen (the pop's cap is
    // measured from the trigger's LIVE bottom edge at open — the
    // toolbar pop's useToolbarPop posture; no static anchor
    // constant):
    await page.locator(SONG_SWITCHER_BUTTON).click();
    const window_ = page.locator(SWITCHER_RECENTS_WINDOW);
    await expect(window_).toBeVisible();

    // THEN the window's bottom edge stays INSIDE the viewport, the
    // window still FORCES a scroll (the cap bound — the box shrank
    // under the 7-row max instead of spilling), and #app did NOT
    // become the scroll container the pre-fix pop overflowed (the
    // review's symptom: 254.5px of scrollable content at a 240px
    // viewport):
    const geometry = await window_.evaluate((el) => {
      const app = document.getElementById('app');
      if (app === null) {
        throw new Error('the #app mount point is missing');
      }
      return {
        windowBottom: el.getBoundingClientRect().bottom,
        viewportHeight: window.innerHeight,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        appScrollHeight: app.scrollHeight,
        appClientHeight: app.clientHeight,
      };
    });
    expect(geometry.windowBottom).toBeLessThanOrEqual(geometry.viewportHeight);
    expect(geometry.scrollHeight).toBeGreaterThan(geometry.clientHeight);
    expect(geometry.appScrollHeight).toBeLessThanOrEqual(
      geometry.appClientHeight,
    );
  });
});
