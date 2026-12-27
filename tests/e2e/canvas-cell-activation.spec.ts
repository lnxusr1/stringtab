/**
 * OWNER SELECTION REPORT (both items, verbatim):
 *  1. "When clicking on the canvas in the editor if your click (right
 *     or left click) targets a cell then it should activate that
 *     cell. Right now only the left click activates the cell."
 *  2. "If your left or right click targets an area that isn't a cell
 *     (say the vertical space between the measures as an example or
 *     somewhere in the margin) then the activated cell should have its
 *     square highlight hidden (same as 'esc' would do). It's not
 *     intuitive how it works right now in that if you click anywhere
 *     on the canvas that isn't a targetable cell that it activates the
 *     last selected cell."
 *
 * The pins, at the painted DOM (the cursor marker is the square):
 *  - a RIGHT click on a cell ACTIVATES it: the edit cursor lands on
 *    the clicked cell and the chrome shows (the menu rides on top);
 *    selection is UNTOUCHED on a cell right-click (the group-menu
 *    ruling owns selection; a right click is a menu gesture);
 *  - a RIGHT click on a note lands the cursor on the clicked note's
 *    cell (the shared landing) while KEEPING the group when the
 *    clicked note is already selected;
 *  - an OUTSIDE landing (top margin — above the staff band, the
 *    chord-band strip) HIDES the chrome like Escape, on BOTH
 *    buttons: the pre-fix behaviour re-showed (left) or left visible
 *    (right) the stale square on the last cell — the complaint.
 *
 * Column math: the e2e house rule (shared with rest-selection-chrome /
 * editor.spec): measure width = 16 slots, drawn region k spans
 * [box.x + k·slotWidth, box.x + (k+1)·slotWidth), so region k's
 * centre is box.x + slotWidth·(k + 0.5).
 */

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function openEditor(page: Page): Promise<void> {
  await page.goto('/#/');
  await expect(page.locator('.canvas-zone')).toBeVisible();
}

/** Region k's centre inside measure m0, mid-staff (page px). */
async function regionCenter(
  page: Page,
  measureIndex: number,
  slot: number,
): Promise<{ x: number; y: number }> {
  const hitBox = await page
    .locator(`.canvas-zone [data-measure-hit="${measureIndex}"]`)
    .boundingBox();
  if (hitBox === null) {
    throw new Error('unreachable: measure without a hit box');
  }
  const slotWidth = hitBox.width / 16;
  return {
    x: hitBox.x + slotWidth * (slot + 0.5),
    y: hitBox.y + hitBox.height * 0.5,
  };
}

/** An OUTSIDE landing: the strip above the first staff band (the
 *  chord-band top margin) over measure 0 — resolveCanvasTarget reads
 *  it as 'outside' on both buttons. */
async function topMarginPoint(
  page: Page,
  measureIndex: number,
): Promise<{ x: number; y: number }> {
  const svgBox = await page
    .locator('.canvas-zone [data-testid="score-svg"]')
    .boundingBox();
  if (svgBox === null) {
    throw new Error('unreachable: score svg without a box');
  }
  const centre = await regionCenter(page, measureIndex, 4);
  return { x: centre.x, y: svgBox.y + 3 };
}

const cursor = (page: Page) => page.locator('[data-testid="edit-cursor"]');

test.describe('canvas cell activation (owner selection report)', () => {
  test('item 1: a right click on a cell ACTIVATES it (cursor + chrome, menu rides)', async ({
    page,
  }) => {
    await openEditor(page);
    // Fresh boot: no cursor yet (the square stands only after an
    // acting click).
    await expect(cursor(page)).toHaveCount(0);

    const point = await regionCenter(page, 0, 5);
    await page.mouse.click(point.x, point.y, { button: 'right' });

    // The cell is activated: the cursor marker is up …
    await expect(cursor(page)).toBeVisible();
    // … on the CLICKED cell (its centre rides region 5's column) …
    const cursorBox = await cursor(page).boundingBox();
    if (cursorBox === null) {
      throw new Error('unreachable: cursor without a box');
    }
    expect(Math.abs(cursorBox.x + cursorBox.width / 2 - point.x)).toBeLessThan(
      20,
    );
    // … and the cell menu opened over it.
    await expect(page.locator('[data-testid="context-menu"]')).toBeVisible();
  });

  test('item 1: a right click on a note lands the cursor and KEEPS the group', async ({
    page,
  }) => {
    await openEditor(page);
    // ctrl+click builds a two-note group (m0n0 + m0n1). The PRIMARY
    // carries data-selected; the second member rides the overlay
    // ([data-overlay-note]) — the multi-selection paint contract.
    await page.locator('.canvas-zone [data-note="m0n0"]').click();
    await page.locator('.canvas-zone [data-note="m0n1"]').click({
      modifiers: ['Control'],
    });
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"]'),
    ).toHaveAttribute('data-selected', 'true');
    await expect(page.locator('[data-overlay-note="m0n1"]')).toHaveCount(1);

    // Right-click a GROUP MEMBER: the group stands (the owner's
    // group-menu ruling) AND the cursor activates the clicked cell.
    await page
      .locator('.canvas-zone [data-note="m0n0"]')
      .click({ button: 'right' });
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"]'),
    ).toHaveAttribute('data-selected', 'true');
    await expect(page.locator('[data-overlay-note="m0n1"]')).toHaveCount(1);
    await expect(cursor(page)).toBeVisible();
    await expect(page.locator('[data-testid="context-menu"]')).toBeVisible();
  });

  test("item 2: a LEFT click outside hides the chrome (Esc's role, not a re-show)", async ({
    page,
  }) => {
    await openEditor(page);
    const point = await regionCenter(page, 0, 5);
    await page.mouse.click(point.x, point.y);
    await expect(cursor(page)).toBeVisible();

    // The stray click on the top margin: the square HIDES — the
    // pre-fix path re-showed it on the last cell (the complaint).
    const margin = await topMarginPoint(page, 0);
    await page.mouse.click(margin.x, margin.y);
    await expect(cursor(page)).toHaveCount(0);
  });

  test('item 2: a RIGHT click outside hides the chrome too', async ({
    page,
  }) => {
    await openEditor(page);
    const point = await regionCenter(page, 0, 5);
    await page.mouse.click(point.x, point.y);
    await expect(cursor(page)).toBeVisible();

    const margin = await topMarginPoint(page, 0);
    await page.mouse.click(margin.x, margin.y, { button: 'right' });
    await expect(cursor(page)).toHaveCount(0);
  });
});
