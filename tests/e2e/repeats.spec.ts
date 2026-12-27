/**
 * P5.11 (06 §P5.11) repeating sections — the e2e pin.
 *
 * THE TASK PIN: toggle a 2x repeat via the measure menu, the barline
 * glyph appears, undo removes it. Plus the print-path parity note:
 * PrintScore renders the SAME SystemView per system, so the glyphs
 * flow to print without extra work — asserted here against the
 * (display:none on screen) print DOM so the claim stays honest.
 *
 * The seed song stages it: m1 = two quarters + a free half (a bare
 * cell for the right-click), m2 = half + half (the closing measure —
 * the repeat rows are not coverage-gated, unlike Insert rest).
 */

import { expect, test } from '@playwright/test';

async function openEditor(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

test('toggle a 2x repeat via the measure menu: glyphs appear, undo removes them', async ({
  page,
}) => {
  await openEditor(page);

  // Baseline: the seed carries no repeat glyphs. The on-screen
  // assertions scope to .canvas-zone — PrintScore renders the same
  // SystemView into a sibling print block (display:none on screen),
  // and an unscoped locator would double-count.
  const screenGlyphs = page.locator(
    '.canvas-zone [data-testid="repeat-barline"]',
  );
  await expect(screenGlyphs).toHaveCount(0);

  // 1. OPEN the repeat at m1: right-click a bare cell (mid-slot-11 of
  //    the 16-slot grid — the insert-rest e2e's proven free cell),
  //    open the Repeat ▸ family (owner rework — the rows live one
  //    level deep) and take "Start here".
  const startHit = page.locator('.canvas-zone [data-measure-hit="1"]');
  const startBox = await startHit.boundingBox();
  if (startBox === null) {
    throw new Error('unreachable');
  }
  await startHit.click({
    button: 'right',
    position: { x: startBox.width * (11.5 / 16), y: startBox.height * 0.5 },
  });
  let menu = page.locator('[data-testid="context-menu"]');
  await expect(menu).toBeVisible();
  await menu.locator('button', { hasText: 'Repeat ▸' }).click();
  await menu.locator('[data-action="repeat-insert-start"]').click();

  // THEN the start glyph appears immediately (the marker is the
  // glyph — no dialog, no commit step):
  await expect(screenGlyphs).toHaveCount(1);
  await expect(
    page.locator('.canvas-zone [data-repeat-kind="start"]'),
  ).toHaveCount(1);

  // 2. CLOSE the repeat at m2 (half + half): right-click the measure
  //    mid-box — off both glyph hit boxes (a covered cell still opens
  //    the MEASURE menu; the repeat rows are not coverage-gated) —
  //    open the Repeat ▸ family and take "End here". The count
  //    defaults to the standard repeat: 2x.
  const endHit = page.locator('.canvas-zone [data-measure-hit="2"]');
  const endBox = await endHit.boundingBox();
  if (endBox === null) {
    throw new Error('unreachable');
  }
  await endHit.click({
    button: 'right',
    position: { x: endBox.width * 0.5, y: endBox.height * 0.5 },
  });
  menu = page.locator('[data-testid="context-menu"]');
  await expect(menu).toBeVisible();
  await menu.locator('button', { hasText: 'Repeat ▸' }).click();
  await menu.locator('[data-action="repeat-insert-end"]').click();

  // 3. THE 2x REPEAT: both glyphs present, the end marker carries the
  //    default count (the implicit 2 prints no count digit — the
  //    renderer's convention).
  await expect(screenGlyphs).toHaveCount(2);
  await expect(
    page.locator('.canvas-zone [data-repeat-kind="end"]'),
  ).toHaveCount(1);
  await expect(
    page.locator(
      '.canvas-zone [data-testid="repeat-barline"][data-repeat-kind="end"]',
    ),
  ).toHaveAttribute('data-repeat-count', '2');

  // 4. PRINT PARITY: PrintScore renders the same SystemView per
  //    system — the glyphs flow to the print path without extra work
  //    (the print block is display:none on screen; the DOM claim is
  //    what this asserts).
  await expect(
    page.locator('[data-testid="print-score"] [data-testid="repeat-barline"]'),
  ).toHaveCount(2);

  // 5. UNDO removes the repeat (newest first — the end marker, then
  //    the start): two entries, zero glyphs.
  await page.locator('[data-testid="undo"]').click();
  await expect(screenGlyphs).toHaveCount(1);
  await page.locator('[data-testid="undo"]').click();
  await expect(screenGlyphs).toHaveCount(0);
  await expect(
    page.locator('[data-testid="print-score"] [data-testid="repeat-barline"]'),
  ).toHaveCount(0);
});
