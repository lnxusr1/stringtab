import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * OWNER BUG REPORT PIN (canvas overflow — the footer-overlap lane):
 * "it works as expected so long as long as I'm not seleting a cell
 * touching the middle string. If I try to insert a rest on the cells
 * touching the middle string the 'insert rest' option isn't available
 * in the right-click menu."
 *
 * Root cause (probe-verified — the full numbers live in the
 * app.css .canvas-zone comment): NOT rest-specific and NOT
 * middle-string-specific — a CANVAS OVERFLOW bug. The seed score svg
 * is content-driven (639px tall, bottom at page y 750); at a
 * 720px-tall viewport the in-flow status bar (footer at y 681-720)
 * occupies the screen region of the bottom staff rows (lines 4-5 at
 * page y 691/711): elementFromPoint there returns FOOTER.statusbar,
 * the right-click never reaches the canvas handler and no menu
 * opens. At 800+ viewport nothing is covered (svg bottom 750 <
 * footer top 761) — which is why every existing full-viewport pin
 * passes regardless; this file is ADDITIVE and pins the
 * short-viewport contract at 1280×720 (the probe geometry: the seed
 * lays out as 3 systems / 5 measures; the last measure's hit box
 * spans y 611-711 at rest, so its bottom two rows sit under the
 * footer until the zone scrolls).
 *
 * The two tests:
 *  1. THE FLEX/SCROLL CONTRACT — the canvas zone IS the score's
 *     scroll container at a short viewport: scrollHeight >
 *     clientHeight (the score overflows — the condition that
 *     produced the report), the zone is the nearest scrollable
 *     ancestor of the score svg (not #app, not the document), and
 *     the scroll posture is explicit on both axes with the zone
 *     opted out of the flexbox content-based minimum (min-height:
 *     0 — the min-height:auto trap class the lane hardened against;
 *     the chain was probed healthy at the report's head, but the
 *     computed minimum was "auto", one flex-direction refactor away
 *     from silently inflating the zone around the score).
 *  2. THE OWNER FLOW — after the zone scrolls, the bottom staff row
 *     is REACHABLE (the zone actually scrolled; elementFromPoint at
 *     the row hits the canvas, not the footer) and right-clicking
 *     its cell opens the measure menu with the insert-rest row,
 *     which inserts the rest.
 */

const SHORT_VIEWPORT = { width: 1280, height: 720 };

async function openEditor(page: Page): Promise<void> {
  await page.goto('/#/');
  await expect(page.locator('[data-testid="score-svg"]')).toBeVisible();
}

test.describe('canvas zone at a short viewport (owner bug report — footer overlap)', () => {
  test.use({ viewport: SHORT_VIEWPORT });

  test('the zone is the score scroll container: explicit overflow both axes + min-height 0 + it actually scrolls', async ({
    page,
  }) => {
    await openEditor(page);

    const contract = await page.evaluate(() => {
      const zone = document.querySelector('.canvas-zone');
      const svg = document.querySelector('[data-testid="score-svg"]');
      if (zone === null || svg === null) {
        return null;
      }
      const cs = getComputedStyle(zone);
      // The nearest scrollable ANCESTOR of the score svg — the pin's
      // "the zone is the scroll parent" half: if the flex chain ever
      // inflates the zone around the content (the min-height:auto
      // trap), the zone stops being the scroller and this goes null
      // (or lands on #app).
      let scroller: Element | null = svg.parentElement;
      while (scroller !== null && scroller !== document.documentElement) {
        const o = getComputedStyle(scroller);
        if (
          /(auto|scroll)/.test(o.overflowY) &&
          scroller.scrollHeight > scroller.clientHeight
        ) {
          break;
        }
        scroller = scroller.parentElement;
      }
      return {
        overflowX: cs.overflowX,
        overflowY: cs.overflowY,
        minHeight: cs.minHeight,
        scrollHeight: zone.scrollHeight,
        clientHeight: zone.clientHeight,
        zoneIsScroller: scroller === zone,
      };
    });
    if (contract === null) {
      throw new Error('unreachable: the zone + score svg are mounted');
    }
    // PRECONDITION: the score overflows the zone at this viewport —
    // the exact condition that produced the owner's report. A future
    // layout change that makes the seed fit at 720 fails here LOUDLY
    // (the pin's meaning would drift) instead of passing vacuously.
    expect(contract.scrollHeight).toBeGreaterThan(contract.clientHeight);
    // The scroll posture is EXPLICIT on both axes: vertical is the
    // score's scroll window; horizontal keeps the narrow-width
    // overflow posture (FR-12.4.4) — the fix must not regress it.
    expect(contract.overflowY).toBe('auto');
    expect(contract.overflowX).toBe('auto');
    // The zone opts out of the flexbox content-based minimum (the
    // trap hardening): computed "0px", never "auto".
    expect(contract.minHeight).toBe('0px');
    // The zone IS the scroll parent of the score.
    expect(contract.zoneIsScroller).toBe(true);
  });

  test('the bottom staff row is reachable after the zone scrolls and its right-click opens the measure menu with insert-rest', async ({
    page,
  }) => {
    await openEditor(page);

    // Scroll the zone to the bottom — and PROVE it scrolled: the
    // owner's rows were dead at rest (the footer swallowed the
    // right-click), so "the zone actually scrolled" is half the pin.
    const scroll = await page.evaluate(() => {
      const zone = document.querySelector('.canvas-zone');
      if (zone === null) {
        return null;
      }
      zone.scrollTop = zone.scrollHeight; // clamped to the max
      return {
        scrollTop: zone.scrollTop,
        max: zone.scrollHeight - zone.clientHeight,
      };
    });
    if (scroll === null) {
      throw new Error('unreachable: the canvas zone is mounted');
    }
    expect(scroll.max).toBeGreaterThan(0); // precondition (as above)
    expect(scroll.scrollTop).toBeGreaterThan(0);

    // The bottom staff row's page position AFTER the scroll, plus
    // its reachability: elementFromPoint must land inside the canvas
    // zone — at rest it returned FOOTER.statusbar (the bug's
    // signature); after the scroll the row is above the footer line.
    const row = await page.evaluate(() => {
      const groups = document.querySelectorAll('.canvas-zone g.string-lines');
      const lastGroup = groups[groups.length - 1];
      if (lastGroup === undefined) {
        return null;
      }
      const lines = lastGroup.querySelectorAll('line');
      const lastLine = lines[lines.length - 1];
      const lineBox = lastLine.getBoundingClientRect();
      // The click x rides the LAST measure's hit box (the bottom row
      // belongs to the last system — the probe geometry: measure 4
      // of the seed); the y is the bottom string line itself.
      const hits = document.querySelectorAll('.canvas-zone [data-measure-hit]');
      const lastHit = hits[hits.length - 1];
      const hitBox = lastHit.getBoundingClientRect();
      const x = Math.round(hitBox.x + hitBox.width / 2);
      const y = Math.round(lineBox.y + lineBox.height / 2);
      const hit = document.elementFromPoint(x, y);
      return {
        x,
        y,
        measure: lastHit.getAttribute('data-measure-hit'),
        reachable: hit !== null && hit.closest('.canvas-zone') !== null,
        footerHit: hit !== null && hit.closest('.statusbar') !== null,
      };
    });
    if (row === null) {
      throw new Error('unreachable: the score rendered string-line groups');
    }
    expect(
      row.footerHit,
      'the footer must NOT cover the row after the scroll',
    ).toBe(false);
    expect(row.reachable, 'elementFromPoint must reach the canvas zone').toBe(
      true,
    );

    // THE OWNER FLOW: right-click the bottom row's cell → the
    // measure menu opens with the insert-rest row (the row the owner
    // reported missing — its absence was the menu never opening).
    await page.mouse.click(row.x, row.y, { button: 'right' });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    const insertRest = menu.locator('[data-action="insert-rest"]');
    await expect(insertRest).toBeEnabled();

    // And the row ACTS: the rest lands in the right-clicked measure
    // (the owner's goal — not just the menu's presence).
    await insertRest.click();
    await expect(
      page
        .locator(`.canvas-zone [data-measure="${row.measure}"] .rest`)
        .first(),
    ).toBeVisible();
  });
});
