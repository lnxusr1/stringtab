/**
 * Library SMALL-SCREEN DESIGN pins (owner report lane: "adjust the
 * buttons to include icons to free up some horizontal space on
 * smaller screens" + "clean up the design for smaller screens ... a
 * lot of white space with text that's all the same size").
 *
 * Runs against the REAL backend like the other library proofs
 * (./helpers.ts + playwright.sync.config.ts): the library route is
 * account-gated (05 FR-1.1.4), so the pins live in the sync suite.
 *
 * What is pinned (the before/after evidence lives in
 * specs/screenshots/library-small-before|after/):
 *  1. ICON-ONLY BELOW THE BREAKPOINT — every row action carries an
 *     icon + label at comfortable widths and collapses to an
 *     icon-only square ≤900px (the toolbar's existing collapse
 *     line), with the accessible name (aria-label) and the tooltip
 *     (title) intact — the e2e locators ride data-testid, the a11y
 *     tree rides the label. Owner flyout lane: the download row is
 *     now the combined "Download" FLYOUT trigger (same testid, same
 *     icon vocabulary) — its icon-only square stays bounded (the
 *     caret hides with the label) and stays OPERABLE (the flyout
 *     opens with the owner vocabulary at phone width);
 *  2. TYPE HIERARCHY — the row title leads (15px semibold) over a
 *     muted 12px meta line (artist · updated) at the small
 *     breakpoint, instead of one uniform size;
 *  3. RHYTHM + NO OVERFLOW — the stacked phone row is a two-line
 *     card (height bounded), the action cluster never wraps past
 *     the icon squares, and neither small viewport scrolls
 *     horizontally; at 768 the icon-only actions give the title
 *     track its width back.
 */

import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import {
  BASE_URL,
  apiCreateSong,
  login,
  registerAndVerify,
  uniqueUsername,
} from './helpers';
import { testDocument } from '../../src/app/sync/fakes';

const ROW_ACTION_TESTIDS = [
  'library-row-open',
  'library-row-settings',
  'library-row-duplicate',
  'library-row-download',
  'library-row-delete',
] as const;

/** The song the pins read (one row: enough for every per-row pin
 *  without seeding a whole library). */
const PIN_SONG = { title: 'Pin Song', artist: 'Pin Artist' };

async function setupPinnedLibrary(
  browser: Browser,
): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  // Default prefix on purpose: the teardown LIKE list covers
  // 'e2esync%' — a bespoke prefix would leak accounts (the leak
  // class the teardown contract exists to prevent).
  const username = uniqueUsername();
  await registerAndVerify(context.request, username);
  await login(context.request, username);
  await apiCreateSong(context.request, {
    id: randomUUID(),
    title: PIN_SONG.title,
    artist: PIN_SONG.artist,
    document: testDocument(),
  });
  await page.goto(`${BASE_URL}/#/library`);
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
  await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(1);
  return { page, context };
}

/** Per-button geometry + a11y facts at the CURRENT viewport. */
function rowButtonFacts(page: Page) {
  return page.evaluate(
    (testIds: string[]) => {
      return testIds.map((testId) => {
        const button = document.querySelector(`[data-testid="${testId}"]`);
        if (button === null) {
          return { testId, missing: true };
        }
        const label = button.querySelector('.library-btn-label');
        const rect = button.getBoundingClientRect();
        return {
          testId,
          missing: false,
          width: Math.round(rect.width),
          hasIcon: button.querySelector('svg.ic') !== null,
          labelDisplay: label === null ? null : getComputedStyle(label).display,
          ariaLabel: button.getAttribute('aria-label'),
          title: button.getAttribute('title'),
        };
      });
    },
    [...ROW_ACTION_TESTIDS],
  );
}

test.describe('library small-screen design (owner report lane)', () => {
  test('row actions carry icons + labels at width and collapse icon-only below the breakpoint with names intact', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const { page, context } = await setupPinnedLibrary(browser);
    try {
      // GIVEN a comfortable desktop width: icon + label on every row
      // action (the label VISIBLE — the collapse only lives below
      // the breakpoint):
      await page.setViewportSize({ width: 1280, height: 900 });
      const desktop = await rowButtonFacts(page);
      for (const fact of desktop) {
        expect(fact.missing, `${fact.testId} missing`).toBe(false);
        expect(fact.hasIcon, `${fact.testId} lost its icon`).toBe(true);
        expect(fact.labelDisplay).not.toBe('none');
        expect(fact.width).toBeGreaterThan(40);
      }

      // WHEN the viewport drops below the small breakpoint (480),
      // THEN every row action is an icon-only square: the label
      // hides, the width stays bounded, the icon stays, and BOTH
      // accessible-name carriers survive (aria-label names the
      // song; title is the tooltip fallback):
      await page.setViewportSize({ width: 480, height: 800 });
      await page.waitForTimeout(150);
      const phone = await rowButtonFacts(page);
      for (const fact of phone) {
        expect(fact.missing, `${fact.testId} missing`).toBe(false);
        expect(fact.hasIcon, `${fact.testId} lost its icon`).toBe(true);
        expect(fact.labelDisplay).toBe('none');
        expect(fact.width).toBeLessThanOrEqual(40);
        expect(fact.ariaLabel).toContain(PIN_SONG.title);
        expect(fact.title).toBeTruthy();
      }

      // AND at the tablet small width (768 — the grid layout, not
      // the stacked card) the same icon-only rule holds:
      await page.setViewportSize({ width: 768, height: 1024 });
      await page.waitForTimeout(150);
      const tablet = await rowButtonFacts(page);
      for (const fact of tablet) {
        expect(fact.missing, `${fact.testId} missing`).toBe(false);
        expect(fact.labelDisplay).toBe('none');
        expect(fact.width).toBeLessThanOrEqual(40);
      }

      // AND the icon-only button is still OPERABLE: Settings at
      // 480 opens the dialog (the click target is the icon square):
      await page.setViewportSize({ width: 480, height: 800 });
      await page.locator('[data-testid="library-row-settings"]').click();
      await expect(
        page.locator('[data-testid="song-settings-dialog"]'),
      ).toBeVisible();
      await page.locator('[data-testid="song-settings-cancel"]').click();
      await expect(
        page.locator('[data-testid="song-settings-dialog"]'),
      ).toBeHidden();

      // AND the icon-only DOWNLOAD trigger is still OPERABLE (owner
      // flyout lane): at phone width it opens the two-row flyout —
      // the caret hides with the label (the icon square stays
      // bounded), the rows keep the owner vocabulary:
      await page.locator('[data-testid="library-row-download"]').click();
      const flyoutPop = page.locator('[data-testid="library-download-flyout"]');
      await expect(flyoutPop).toBeVisible();
      await expect(
        flyoutPop.locator('[data-testid="library-row-download-tef"]'),
      ).toHaveText('Download .tef');
      await expect(
        flyoutPop.locator('[data-testid="library-row-download-pdf"]'),
      ).toHaveText('Download PDF');
      await page.keyboard.press('Escape');
      await expect(flyoutPop).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test('stacked phone rows carry a type hierarchy and a tight two-line rhythm', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const { page, context } = await setupPinnedLibrary(browser);
    try {
      await page.setViewportSize({ width: 480, height: 800 });
      await page.waitForTimeout(150);

      const facts = await page.evaluate(() => {
        const row = document.querySelector('.library-row')!;
        const title = row.querySelector('.library-row-title')!;
        const artist = row.querySelector('.library-row-artist')!;
        const updated = row.querySelector('.library-row-updated')!;
        const actions = Array.from(
          row.querySelectorAll('.library-cell-actions button'),
        ).map((button) => Math.round(button.getBoundingClientRect().y));
        return {
          titleFont: parseFloat(getComputedStyle(title).fontSize),
          artistFont: parseFloat(getComputedStyle(artist).fontSize),
          updatedFont: parseFloat(getComputedStyle(updated).fontSize),
          titleWeight: getComputedStyle(title).fontWeight,
          rowHeight: Math.round(row.getBoundingClientRect().height),
          actionRows: new Set(actions).size,
          docScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      });

      // HIERARCHY: the title leads over the meta line (the owner:
      // "text that's all the same size" — no longer true):
      expect(facts.titleFont).toBeGreaterThan(facts.artistFont);
      expect(facts.titleFont).toBeGreaterThan(facts.updatedFont);
      expect(facts.titleWeight).toBe('600');

      // RHYTHM: the two-line card (before-evidence: 124px of stacked
      // same-size cells) stays bounded; the icon-only actions never
      // wrap to a second line at phone width. SCOPE (review round
      // 551de88): the bound measures the PINNED fixture's row — a
      // wrapped long-title card legitimately rides taller (~93px in
      // the after-evidence); a per-row bound would need a wrapping
      // fixture row, recorded here instead of silently overclaiming:
      expect(facts.rowHeight).toBeLessThanOrEqual(90);
      expect(facts.actionRows).toBe(1);

      // NO horizontal overflow at the small viewport:
      expect(facts.docScrollWidth).toBeLessThanOrEqual(facts.viewportWidth);
    } finally {
      await context.close();
    }
  });

  test('grid width at 768 gives the title track its width back (icon-only actions)', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const { page, context } = await setupPinnedLibrary(browser);
    try {
      await page.setViewportSize({ width: 768, height: 1024 });
      await page.waitForTimeout(150);

      const facts = await page.evaluate(() => {
        const row = document.querySelector('.library-row')!;
        const titleCell = row.querySelector('.library-cell-title')!;
        const actions = Array.from(
          row.querySelectorAll('.library-cell-actions button'),
        ).map((button) => button.getBoundingClientRect().width);
        return {
          titleCellWidth: Math.round(titleCell.getBoundingClientRect().width),
          actionsTotalWidth: Math.round(
            actions.reduce((sum, width) => sum + width, 0),
          ),
          docScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      });

      // The icon-only cluster stays compact (five 32px squares +
      // gutters) and the title track keeps a readable band (the
      // before-evidence: five TEXT buttons ate ~380px of 768):
      expect(facts.actionsTotalWidth).toBeLessThanOrEqual(200);
      expect(facts.titleCellWidth).toBeGreaterThanOrEqual(220);
      expect(facts.docScrollWidth).toBeLessThanOrEqual(facts.viewportWidth);
    } finally {
      await context.close();
    }
  });
});
