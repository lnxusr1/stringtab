/**
 * Playhead auto-scroll e2e pins (P4 follow-up; owner: "the playhead
 * line works but the canvas doesn't follow it").
 *
 * Runs against the PROD build (same server as playback.spec.ts). The
 * PURE scroll math is unit-pinned in src/app/render/autoScroll.test.ts
 * — this suite pins the DOM contract: in a small viewport the scroller
 * actually follows the ticking playhead (scroll offsets move within a
 * bounded wait), the playhead x never paints outside the visible
 * window, and stopping ends the follow (the rAF loop dies with the
 * overlay mount).
 *
 * Determinism rides the seed song: 5 measures × 2 s at 120 BPM = 10 s,
 * one measure per system at the narrow width (5 systems ≈ 1860 px
 * wide) — both axes overflow a 420×320 viewport, so the horizontal
 * follow is guaranteed once the playhead leaves the lead-margin
 * window (~2.1 s into the pass).
 *
 * No FR identifiers appear in assertions or comments that mirror
 * user-visible strings — the transport controls are addressed by
 * their test ids, as the user's clicks resolve them.
 */

import { expect, test } from '@playwright/test';

const TRANSPORT_PLAY = '[data-testid="transport-play"]';
const TRANSPORT_STOP = '[data-testid="transport-stop"]';
const PLAYHEAD = '[data-testid="playhead"]';
/** The scrolling zone around the canvas wrapper (app.css). */
const SCROLLER = '.canvas-zone';

async function openEditor(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

interface ScrollState {
  readonly scrollLeft: number;
  readonly scrollTop: number;
}

async function scrollState(
  page: import('@playwright/test').Page,
): Promise<ScrollState> {
  return page.locator(SCROLLER).evaluate((el) => ({
    scrollLeft: el.scrollLeft,
    scrollTop: el.scrollTop,
  }));
}

test.describe('playhead auto-scroll (P4 follow-up)', () => {
  test('the scroller follows the playhead and stops when the transport does', async ({
    page,
  }) => {
    // GIVEN a phone-sized viewport (the narrow layout collapses the
    // sidebar to a drawer + shows the fret pad, leaving a small
    // canvas window) and the seed song (≈1860 px wide, 5 systems —
    // both axes overflow):
    await page.setViewportSize({ width: 420, height: 320 });
    await openEditor(page);
    const scroller = page.locator(SCROLLER);
    const playhead = page.locator(PLAYHEAD);

    // THEN the scroller starts still (no stray scroll on load):
    expect((await scrollState(page)).scrollLeft).toBe(0);

    // WHEN play is pressed,
    await page.locator(TRANSPORT_PLAY).click();
    await expect(playhead).toBeVisible();

    // THEN the scroller moves within a bounded wait: the playhead
    // leaves the 32px lead-margin window ~2.1 s into the 10 s song
    // (one measure ≈ 358 px vs a ~404 px window); the generous poll
    // timeout absorbs slow CI frames:
    await expect
      .poll(async () => (await scrollState(page)).scrollLeft, {
        timeout: 15_000,
        intervals: [200],
      })
      .toBeGreaterThan(0);

    // AND the playhead x stays inside the visible window across
    // samples — the follow is instant per frame, so no painted frame
    // leaves the line outside the scroller's client box:
    for (let sample = 0; sample < 4; sample += 1) {
      const box = await playhead.boundingBox();
      if (box === null) {
        throw new Error('the playhead lost its bounding box mid-play');
      }
      const zone = await scroller.evaluate((el) => ({
        left: el.getBoundingClientRect().left,
        clientWidth: el.clientWidth,
      }));
      const centerX = box.x + box.width / 2;
      expect(centerX).toBeGreaterThanOrEqual(zone.left);
      expect(centerX).toBeLessThanOrEqual(zone.left + zone.clientWidth);
      await page.waitForTimeout(250);
    }

    // WHEN stop is pressed,
    await page.locator(TRANSPORT_STOP).click();
    await expect(playhead).toHaveCount(0);

    // THEN the scroller stops moving: the overlay unmounted, the rAF
    // loop was cancelled, and nothing writes scroll offsets anymore:
    const stopped = await scrollState(page);
    await page.waitForTimeout(400);
    expect(await scrollState(page)).toEqual(stopped);
  });
});
