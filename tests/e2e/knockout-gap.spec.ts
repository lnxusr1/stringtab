import { expect, test } from '@playwright/test';

/**
 * Knockout gap (owner report: "the background around each of the fret
 * numbers is a little too much. If you have fret numbers on multiple
 * strings on the same note then they overlap just slightly.") — the
 * digit knockouts are unit-scaled (min(base, lineSpacing − gap)); on
 * screen the reduced base keeps a wide gap, and the PRINT spacing
 * case (where the fixed 15px height used to overlap) is unit-pinned
 * through knockoutHeightPx in fretLabelBox.test.ts — print DOM is
 * display:none outside print media, so the e2e witnesses the screen
 * wiring (class + geometry) and the unit carries the print scale.
 */

const openEditor = async (page: import('@playwright/test').Page) => {
  await page.goto('/#/');
  await expect(page.locator('.canvas-zone')).toBeVisible();
};

test('stacked knockouts keep a gap on screen (the overlap report)', async ({
  page,
}) => {
  await openEditor(page);
  // Build a chord stack in m1 (the drag spec's pattern: leader at
  // onset 0 string 5, member stacked via the "Insert note ▸" flyout).
  const hit = page.locator('.canvas-zone [data-measure-hit="1"]');
  const box = await hit.boundingBox();
  expect(box).not.toBeNull();
  const slotWidth = box!.width / 16;
  await hit.click({
    button: 'right',
    position: { x: slotWidth * 1.5, y: box!.height * 0.5 },
  });
  const menu = page.locator('[data-testid="context-menu"]');
  await expect(menu).toBeVisible();
  await menu.locator('[data-action="insert-fret"]').click();
  await menu.locator('[data-action="set-fret-2"]').click();

  const gaps = await page.evaluate(() => {
    const notes = Array.from(
      document.querySelectorAll('.canvas-zone [data-measure="1"] .note'),
    );
    const knockouts = notes.flatMap((note) =>
      Array.from(note.querySelectorAll('.note-knockout')).map((rect) => {
        const r = rect.getBoundingClientRect();
        return { y: r.y, h: r.height };
      }),
    );
    knockouts.sort((a, b) => a.y - b.y);
    const out: number[] = [];
    for (let i = 0; i + 1 < knockouts.length; i++) {
      out.push(knockouts[i + 1].y - (knockouts[i].y + knockouts[i].h));
    }
    return out;
  });
  // The stack's two knockouts are vertically adjacent: the gap must
  // be positive (the fixed-15 era overlapped at print spacing; the
  // unit-scaled cap guarantees it at every scale).
  expect(gaps.length).toBeGreaterThan(0);
  for (const gap of gaps) {
    expect(gap).toBeGreaterThanOrEqual(1);
  }
});
