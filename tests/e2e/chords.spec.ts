/**
 * P3.3 chords e2e (06 Phase 3 exit: "FR-11.1–11.4 demoable").
 *
 * Runs against `npm run preview` (the PROD build) per
 * playwright.config.ts, on the deterministic seed song (m1: two
 * quarters + an empty half — the placement targets).
 *
 * Coverage (the task's e2e inventory):
 *  - insert a symbol via the measure context menu → it renders at the
 *    clicked position (the data-chord id encodes measure + position);
 *  - the built-in diagram library renders ≥ 20 shapes (FR-11.2) and
 *    click-to-insert arms + places (FR-12.3.1);
 *  - edit + remove through the same menu rows;
 *  - symbol validation rejects non-chord input;
 *  - undo/redo covers chord insert/edit/remove (UR-1..3).
 *
 * The TEF round-trip half of FR-11.4 lives in the sync suite
 * (tests/e2e-sync/tef-import-export.spec.ts — the real import/export
 * chain); the core-level pins live in src/core/tef/chord-roundtrip.
 * test.ts.
 */

import { expect, test, type Page } from '@playwright/test';

async function openEditor(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** Right-click an empty position of measure `measureIndex` at the
 *  given fraction of the measure width; the measure menu opens. */
async function rightClickEmptySlot(
  page: Page,
  measureIndex: number,
  widthFraction: number,
): Promise<void> {
  const hit = page.locator(`.canvas-zone [data-measure-hit="${measureIndex}"]`);
  const box = await hit.boundingBox();
  await hit.click({
    button: 'right',
    position: { x: box!.width * widthFraction, y: box!.height * 0.5 },
  });
  await expect(page.locator('[data-testid="context-menu"]')).toBeVisible();
}

/** Open the Chord ▸ family flyout (owner rework: the chord rows live
 *  ONE level deep — the family submenu; every traversal opens the
 *  family before its row). */
async function openChordFamily(page: Page): Promise<void> {
  await page
    .locator('[data-testid="context-menu"] button', { hasText: 'Chord ▸' })
    .click();
}

/** Left-click an empty position of measure `measureIndex` (the armed
 *  chord flow places there). */
async function leftClickEmptySlot(
  page: Page,
  measureIndex: number,
  widthFraction: number,
): Promise<void> {
  const hit = page.locator(`.canvas-zone [data-measure-hit="${measureIndex}"]`);
  const box = await hit.boundingBox();
  await hit.click({
    position: { x: box!.width * widthFraction, y: box!.height * 0.5 },
  });
}

test.describe('chord entry (P3.3, FR-11.1)', () => {
  test('insert via the measure menu renders the symbol at the clicked position', async ({
    page,
  }) => {
    await openEditor(page);
    // m1 slots 8..15 are empty; 0.9 of the width lands on slot 14.
    await rightClickEmptySlot(page, 4, 0.15625);
    await openChordFamily(page);
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu.locator('[data-action="chord-insert"]')).toBeVisible();
    await menu.locator('[data-action="chord-insert"]').click();

    const dialog = page.locator('[data-testid="chord-dialog"]');
    await expect(dialog).toBeVisible();
    await expect(
      page.locator('[data-testid="chord-dialog-position"]'),
    ).toContainText('Measure 5 · position 2 of 16');
    await page.locator('[data-testid="chord-dialog-input"]').fill('Am');
    // The library preview appears for a known shape (FR-11.2).
    await expect(
      page.locator('[data-testid="chord-dialog-preview"] svg'),
    ).toBeVisible();
    await page.locator('[data-testid="chord-dialog-ok"]').click();

    // The symbol renders in the chord band, anchored to the clicked
    // position (the data-chord id encodes measure + position + the
    // duplicate occurrence).
    const chord = page.locator('.canvas-zone [data-chord="c4p2i0"]');
    await expect(chord).toBeVisible();
    await expect(chord).toHaveText('Am');
  });

  test('edit + remove through the measure menu', async ({ page }) => {
    await openEditor(page);
    await rightClickEmptySlot(page, 4, 0.15625);
    await openChordFamily(page);
    await page
      .locator('[data-testid="context-menu"] [data-action="chord-insert"]')
      .click();
    await page.locator('[data-testid="chord-dialog-input"]').fill('Am');
    await page.locator('[data-testid="chord-dialog-ok"]').click();
    await expect(page.locator('.canvas-zone [data-chord="c4p2i0"]')).toHaveText(
      'Am',
    );

    // Edit: the row is enabled now that a chord sits at the position.
    await rightClickEmptySlot(page, 4, 0.15625);
    await openChordFamily(page);
    const editRow = page.locator(
      '[data-testid="context-menu"] [data-action="chord-edit"]',
    );
    await expect(editRow).toBeVisible();
    await expect(editRow).toBeEnabled();
    await editRow.click();
    await expect(
      page.locator('[data-testid="chord-dialog-input"]'),
    ).toHaveValue('Am');
    await page.locator('[data-testid="chord-dialog-input"]').fill('Dm');
    await page.locator('[data-testid="chord-dialog-ok"]').click();
    await expect(page.locator('.canvas-zone [data-chord="c4p2i0"]')).toHaveText(
      'Dm',
    );

    // Remove: the row is enabled, and the chord leaves the score.
    await rightClickEmptySlot(page, 4, 0.15625);
    await openChordFamily(page);
    await page
      .locator('[data-testid="context-menu"] [data-action="chord-remove"]')
      .click();
    await expect(
      page.locator('.canvas-zone [data-chord="c4p2i0"]'),
    ).toHaveCount(0);
  });

  test('the edit/remove rows state their condition when no chord is there (FR-12.8.2)', async ({
    page,
  }) => {
    await openEditor(page);
    await rightClickEmptySlot(page, 4, 0.15625);
    await openChordFamily(page);
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu.locator('[data-action="chord-edit"]')).toBeDisabled();
    await expect(menu.locator('[data-action="chord-remove"]')).toBeDisabled();
  });

  test('the dialog rejects non-chord symbols (basic grammar)', async ({
    page,
  }) => {
    await openEditor(page);
    await rightClickEmptySlot(page, 4, 0.15625);
    await openChordFamily(page);
    await page
      .locator('[data-testid="context-menu"] [data-action="chord-insert"]')
      .click();
    await page
      .locator('[data-testid="chord-dialog-input"]')
      .fill('not a chord');
    await expect(
      page.locator('[data-testid="chord-dialog-error"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-testid="chord-dialog-ok"]'),
    ).toBeDisabled();
    // A valid symbol re-enables it.
    await page.locator('[data-testid="chord-dialog-input"]').fill('F#m7');
    await expect(page.locator('[data-testid="chord-dialog-ok"]')).toBeEnabled();
    await page.locator('[data-testid="chord-dialog-cancel"]').click();
    await expect(page.locator('[data-testid="chord-dialog"]')).toHaveCount(0);
  });
});

test.describe('chord diagram library (P3.3, FR-11.2/FR-12.3.1)', () => {
  test('renders ≥ 20 diagram shapes and click-to-insert places the symbol', async ({
    page,
  }) => {
    await openEditor(page);
    // The section starts collapsed (FR-12.3.1) — expand it.
    const toggle = page.locator(
      '[data-section="chord-library"] .section-toggle',
    );
    await toggle.click();
    const grid = page.locator('[data-testid="chord-library-grid"]');
    await expect(grid).toBeVisible();
    const items = grid.locator('button.chord-library-item');
    // FR-11.2 / 06 P3 exit: ≥ 20 common shapes, each an SVG glyph.
    expect(await items.count()).toBeGreaterThanOrEqual(20);
    for (const testId of [
      'chord-library-C',
      'chord-library-Am',
      'chord-library-F',
    ]) {
      await expect(page.locator(`[data-testid="${testId}"] svg`)).toBeVisible();
    }

    // Click-to-insert: arm C, then click an empty slot of the empty
    // measure m4 (0.5 of the minimal span = slot 2).
    await page.locator('[data-testid="chord-library-C"]').click();
    await expect(
      page.locator('[data-testid="chord-library-armed"]'),
    ).toContainText('Armed: C');
    await expect(
      page.locator('[data-testid="chord-library-C"]'),
    ).toHaveAttribute('aria-pressed', 'true');
    await leftClickEmptySlot(page, 4, 0.15625);
    await expect(page.locator('.canvas-zone [data-chord="c4p2i0"]')).toHaveText(
      'C',
    );
    // The arm is consumed by the placing click.
    await expect(
      page.locator('[data-testid="chord-library-armed"]'),
    ).toHaveCount(0);
  });

  test('Escape cancels the arm FIRST — the chrome hide does not stack (the role ladder)', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN a selected note (the chrome visible) and an armed symbol:
    await page.locator('.canvas-zone [data-note="m0n0"]').click();
    await expect(page.locator('[data-testid="edit-cursor"]')).toHaveCount(1);
    await page
      .locator('[data-section="chord-library"] .section-toggle')
      .click();
    await page.locator('[data-testid="chord-library-Am"]').click();
    await expect(
      page.locator('[data-testid="chord-library-armed"]'),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(
      page.locator('[data-testid="chord-library-armed"]'),
    ).toHaveCount(0);
    await expect(
      page.locator('[data-testid="chord-library-Am"]'),
    ).toHaveAttribute('aria-pressed', 'false');
    // THEN the arm claimed the keypress (P3.3's first rung) — the
    // hide fallback did NOT stack on it (owner item 2's ladder: the
    // roles never share one keypress).
    await expect(page.locator('[data-testid="edit-cursor"]')).toHaveCount(1);
  });
});

test.describe('chord undo/redo (UR-1..3)', () => {
  test('insert, edit and remove all undo/redo', async ({ page }) => {
    await openEditor(page);
    await rightClickEmptySlot(page, 4, 0.15625);
    await openChordFamily(page);
    await page
      .locator('[data-testid="context-menu"] [data-action="chord-insert"]')
      .click();
    await page.locator('[data-testid="chord-dialog-input"]').fill('Am');
    await page.locator('[data-testid="chord-dialog-ok"]').click();
    await expect(
      page.locator('.canvas-zone [data-chord="c4p2i0"]'),
    ).toBeVisible();

    // Undo the insert.
    await page.keyboard.press('Control+z');
    await expect(
      page.locator('.canvas-zone [data-chord="c4p2i0"]'),
    ).toHaveCount(0);

    // Redo it.
    await page.keyboard.press('Control+Shift+z');
    await expect(page.locator('.canvas-zone [data-chord="c4p2i0"]')).toHaveText(
      'Am',
    );

    // Edit + undo restores the previous symbol.
    await rightClickEmptySlot(page, 4, 0.15625);
    await openChordFamily(page);
    await page
      .locator('[data-testid="context-menu"] [data-action="chord-edit"]')
      .click();
    await page.locator('[data-testid="chord-dialog-input"]').fill('G7');
    await page.locator('[data-testid="chord-dialog-ok"]').click();
    await expect(page.locator('.canvas-zone [data-chord="c4p2i0"]')).toHaveText(
      'G7',
    );
    await page.keyboard.press('Control+z');
    await expect(page.locator('.canvas-zone [data-chord="c4p2i0"]')).toHaveText(
      'Am',
    );

    // Remove + undo restores the chord.
    await rightClickEmptySlot(page, 4, 0.15625);
    await openChordFamily(page);
    await page
      .locator('[data-testid="context-menu"] [data-action="chord-remove"]')
      .click();
    await expect(
      page.locator('.canvas-zone [data-chord="c4p2i0"]'),
    ).toHaveCount(0);
    await page.keyboard.press('Control+z');
    await expect(
      page.locator('.canvas-zone [data-chord="c4p2i0"]'),
    ).toBeVisible();
  });
});
