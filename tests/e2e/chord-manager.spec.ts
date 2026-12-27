/**
 * P5.16 Chord Manager e2e pin (the task's inventory): "create custom
 * chord, appears in chord dialog palette, diagram renders, delete
 * removes."
 *
 * Runs against `npm run preview` (the PROD build) per
 * playwright.config.ts, on the deterministic seed song. The chord
 * dialog opens from the measure-scope context menu (the P3.3 entry
 * the manager hangs off); the palette + preview + sidebar library all
 * consume the MERGED library (built-ins + custom).
 */

import { expect, test, type Locator, type Page } from '@playwright/test';

async function openEditor(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** Right-click an empty position of measure `measureIndex` at the
 *  given fraction of the measure width; the measure menu opens
 *  (the chords.spec.ts helper). */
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

/** Open the manager's ADD form — the neck editor's surface (the six
 *  per-string dropdowns are retired; owner request). */
async function openAddForm(page: Page): Promise<Locator> {
  await openEditor(page);
  await openChordDialog(page);
  await page.locator('[data-testid="chord-dialog-manage"]').click();
  const manager = page.locator('[data-testid="chord-manager"]');
  await manager.locator('[data-testid="chord-manager-add"]').click();
  await expect(
    manager.locator('[data-testid="chord-manager-form"]'),
  ).toBeVisible();
  return manager;
}

/** Open the chord dialog from the measure menu (m5, an empty slot). */
async function openChordDialog(page: Page): Promise<void> {
  await rightClickEmptySlot(page, 4, 0.15625);
  // The chord rows ride the Chord ▸ family (owner rework).
  await page
    .locator('[data-testid="context-menu"] button', { hasText: 'Chord ▸' })
    .click();
  await page
    .locator('[data-testid="context-menu"] [data-action="chord-insert"]')
    .click();
  await expect(page.locator('[data-testid="chord-dialog"]')).toBeVisible();
}

test.describe('Chord Manager (P5.16)', () => {
  test('create a custom chord: palette + diagram render; delete removes it', async ({
    page,
  }) => {
    await openEditor(page);
    await openChordDialog(page);
    const dialog = page.locator('[data-testid="chord-dialog"]');

    // The palette carries the merged library — built-ins first
    // (the FR-11.2 inventory is ≥ 20 shapes; 'Am' is a stable pin).
    const palette = dialog.locator('[data-testid="chord-dialog-palette"]');
    const builtInCount = await palette.locator('[data-chord-shape]').count();
    expect(builtInCount).toBeGreaterThanOrEqual(20);
    await expect(palette.locator('[data-chord-shape="Am"]')).toHaveCount(1);

    // --- MANAGER: add a custom chord -------------------------------
    await dialog.locator('[data-testid="chord-dialog-manage"]').click();
    const manager = page.locator('[data-testid="chord-manager"]');
    await expect(manager).toBeVisible();
    // Search filters the merged list:
    await manager.locator('[data-testid="chord-manager-search"]').fill('Am');
    await expect(
      manager.locator('[data-testid="chord-manager-item-Am"]'),
    ).toBeVisible();
    await manager.locator('[data-testid="chord-manager-search"]').fill('');
    // Built-ins are read-only: only custom rows carry edit/delete.
    await expect(
      manager.locator('[data-testid^="chord-manager-edit-"]'),
    ).toHaveCount(0);

    await manager.locator('[data-testid="chord-manager-add"]').click();
    await manager.locator('[data-testid="chord-manager-name"]').fill('Cadd9');
    // The default box is a valid diagram; nudge one fret so the edit
    // path is exercised too (the A string to fret 2). The nudge rides
    // the neck editor's cell click (the dropdowns are retired) and
    // the stop's aria-label states the resulting state:
    await manager.locator('[data-testid="chord-neck-cell-1-2"]').click();
    await expect(
      manager.locator('[data-testid="chord-neck-stop-1"]'),
    ).toHaveAttribute('aria-label', 'String A — fret 2');
    await manager.locator('[data-testid="chord-manager-save"]').click();

    // It lands in the manager's list, badged custom:
    const item = manager.locator('[data-testid="chord-manager-item-Cadd9"]');
    await expect(item).toBeVisible();
    await expect(item).toContainText('custom');
    await expect(
      manager.locator('[data-testid^="chord-manager-edit-"]'),
    ).toHaveCount(1);

    // --- NESTED-DIALOG GATING (review-round pin) ------------------
    // An inline form does NOT silently discard its draft on an
    // outside press (the recorded decision — Escape/Cancel/Submit
    // own inline-form dismissal; the parent gate handles Escape):
    // clicking the search box mid-edit keeps the typed draft.
    await manager.locator('[data-testid="chord-manager-add"]').click();
    await manager
      .locator('[data-testid="chord-manager-name"]')
      .fill('draft pin');
    await manager.locator('[data-testid="chord-manager-search"]').click();
    await expect(
      manager.locator('[data-testid="chord-manager-name"]'),
    ).toHaveValue('draft pin');
    // Form open + Escape → the FORM closes, the parent stays (the
    // parent's useDismiss is gated on formMode === null — one Escape
    // must not close both surfaces; window-level capture listeners
    // all fire on the same keypress):
    await page.keyboard.press('Escape');
    await expect(
      manager.locator('[data-testid="chord-manager-form"]'),
    ).toHaveCount(0);
    await expect(manager).toBeVisible();
    // Parent open (no form) + Escape → the parent closes; the chord
    // dialog stays open underneath (its dismissal is gated on the
    // manager being open):
    await page.keyboard.press('Escape');
    await expect(manager).toHaveCount(0);
    await expect(dialog).toBeVisible();
    // The palette grew by one and shows the custom shape:
    await expect(palette.locator('[data-chord-shape]')).toHaveCount(
      builtInCount + 1,
    );
    const paletteItem = palette.locator('[data-chord-shape="Cadd9"]');
    await expect(paletteItem).toHaveCount(1);

    // Clicking the palette shape fills the symbol AND the preview
    // renders its diagram (the merged lookup):
    await paletteItem.click();
    await expect(
      dialog.locator('[data-testid="chord-dialog-input"]'),
    ).toHaveValue('Cadd9');
    await expect(
      dialog.locator('[data-testid="chord-dialog-preview"] svg'),
    ).toBeVisible();
    await expect(
      dialog.locator('[data-testid="chord-dialog-ok"]'),
    ).toBeEnabled();

    // --- DELETE removes it -----------------------------------------
    await dialog.locator('[data-testid="chord-dialog-manage"]').click();
    await expect(manager).toBeVisible();
    // The view owns window.confirm (the sidebar precedent): accept.
    page.on('dialog', (dlg) => void dlg.accept());
    await manager.locator('[data-testid^="chord-manager-remove-"]').click();
    await expect(item).toHaveCount(0);
    await manager.locator('[data-testid="chord-manager-close"]').click();
    await expect(manager).toHaveCount(0);
    await expect(palette.locator('[data-chord-shape="Cadd9"]')).toHaveCount(0);
  });

  test('a custom chord shows in the sidebar chord library (merged)', async ({
    page,
  }) => {
    await openEditor(page);
    // The sidebar library section starts collapsed (FR-12.3.1).
    const toggle = page.locator(
      '[data-section="chord-library"] .section-toggle',
    );
    await toggle.click();
    const grid = page.locator('[data-testid="chord-library-grid"]');
    const builtInCount = await grid.locator('.chord-library-item').count();
    expect(builtInCount).toBeGreaterThanOrEqual(20);

    // Add a custom chord through the chord dialog's manager:
    await openChordDialog(page);
    const dialog = page.locator('[data-testid="chord-dialog"]');
    await dialog.locator('[data-testid="chord-dialog-manage"]').click();
    const manager = page.locator('[data-testid="chord-manager"]');
    await manager.locator('[data-testid="chord-manager-add"]').click();
    await manager.locator('[data-testid="chord-manager-name"]').fill('Gsus9');
    await manager.locator('[data-testid="chord-manager-save"]').click();
    await manager.locator('[data-testid="chord-manager-close"]').click();
    await dialog.locator('[data-testid="chord-dialog-cancel"]').click();
    await expect(dialog).toHaveCount(0);

    // The sidebar grid grew by one (the merged library):
    await expect(
      grid.locator('[data-testid="chord-library-Gsus9"]'),
    ).toHaveCount(1);
    await expect(grid.locator('.chord-library-item')).toHaveCount(
      builtInCount + 1,
    );
  });

  // --- THE NECK EDITOR (owner request: click-to-fret, cap toggle,
  // dot release, keyboard ladder — the dropdowns are retired) -------

  test('neck editor: a cell click sets the fret and the preview glyph follows', async ({
    page,
  }) => {
    // GIVEN the add form's default box ([-1, 0, 2, 2, 1, 0] — three
    // fretted strings):
    const manager = await openAddForm(page);
    const form = manager.locator('[data-testid="chord-manager-form"]');
    const previewDots = manager.locator(
      '[data-testid="chord-manager-preview"] svg circle[fill="currentColor"]',
    );
    await expect(previewDots).toHaveCount(3);

    // WHEN the E string's fret-3 cell is clicked,
    // THEN the stop states the new state and the preview glyph
    // (live from the same frets array) gains a dot:
    await form.locator('[data-testid="chord-neck-cell-0-3"]').click();
    await expect(
      form.locator('[data-testid="chord-neck-stop-0"]'),
    ).toHaveAttribute('aria-label', 'String E — fret 3');
    await expect(previewDots).toHaveCount(4);
  });

  test('neck editor: the cap marker toggles muted and open', async ({
    page,
  }) => {
    const manager = await openAddForm(page);
    const form = manager.locator('[data-testid="chord-manager-form"]');
    const stop = (index: number): Locator =>
      form.locator(`[data-testid="chord-neck-stop-${index}"]`);

    // GIVEN string 5 (e) starts open and string 0 (E) starts muted
    // (the labels ride the authoring reference — the track's own
    // names, E A D G B e on the seed guitar track):
    // WHEN each one's cap zone is clicked,
    // THEN the cap toggles X ⇄ O:
    await form.locator('[data-testid="chord-neck-cap-5"]').click();
    await expect(stop(5)).toHaveAttribute('aria-label', 'String e — muted');
    await form.locator('[data-testid="chord-neck-cap-5"]').click();
    await expect(stop(5)).toHaveAttribute('aria-label', 'String e — open');
    await form.locator('[data-testid="chord-neck-cap-0"]').click();
    await expect(stop(0)).toHaveAttribute('aria-label', 'String E — open');
  });

  test('neck editor: double-click and shift+click release a fretted dot', async ({
    page,
  }) => {
    const manager = await openAddForm(page);
    const form = manager.locator('[data-testid="chord-manager-form"]');
    const stop = (index: number): Locator =>
      form.locator(`[data-testid="chord-neck-stop-${index}"]`);
    const previewDots = manager.locator(
      '[data-testid="chord-manager-preview"] svg circle[fill="currentColor"]',
    );

    // GIVEN strings 4 (B, fret 1) and 3 (G, fret 2) carry dots:
    // WHEN the dot is double-clicked / shift+clicked,
    // THEN the string releases to open (both gestures — the owner's
    // "maybe doubleclick or shift+click?" honoured in full):
    await form.locator('[data-testid="chord-neck-dot-4"]').dblclick();
    await expect(stop(4)).toHaveAttribute('aria-label', 'String B — open');
    await form
      .locator('[data-testid="chord-neck-dot-3"]')
      .click({ modifiers: ['Shift'] });
    await expect(stop(3)).toHaveAttribute('aria-label', 'String G — open');
    // The preview lost exactly those two dots:
    await expect(previewDots).toHaveCount(1);
  });

  test('neck editor: a SINGLE click on a dot does not release it (review round afdd9b8)', async ({
    page,
  }) => {
    const manager = await openAddForm(page);
    const form = manager.locator('[data-testid="chord-manager-form"]');
    const stop = (index: number): Locator =>
      form.locator(`[data-testid="chord-neck-stop-${index}"]`);

    // GIVEN string 4 (B, fret 1) carries a dot in the default box:
    await expect(stop(4)).toHaveAttribute('aria-label', 'String B — fret 1');
    // WHEN the dot is clicked ONCE,
    await form.locator('[data-testid="chord-neck-dot-4"]').click();
    // THEN the string stays fretted — release rides dblclick /
    // shift+click ONLY (the e2e half of the reviewer's gap list:
    // the unit suite cannot see a DOM click sequence):
    await expect(stop(4)).toHaveAttribute('aria-label', 'String B — fret 1');
  });

  test('neck editor: Tab walks the six stops in string order (review round afdd9b8)', async ({
    page,
  }) => {
    const manager = await openAddForm(page);
    const form = manager.locator('[data-testid="chord-manager-form"]');
    await form
      .locator('[data-testid="chord-neck-stop-0"]')
      .evaluate((el) => (el as HTMLElement).focus());
    const walked: string[] = [];
    for (let step = 0; step < 5; step += 1) {
      await page.keyboard.press('Tab');
      walked.push(
        await page.evaluate(
          () => document.activeElement?.getAttribute('data-testid') ?? 'other',
        ),
      );
    }
    expect(walked).toEqual([
      'chord-neck-stop-1',
      'chord-neck-stop-2',
      'chord-neck-stop-3',
      'chord-neck-stop-4',
      'chord-neck-stop-5',
    ]);
  });

  test('neck editor: the keyboard ladder walks live and clamps at the ends', async ({
    page,
  }) => {
    const manager = await openAddForm(page);
    const form = manager.locator('[data-testid="chord-manager-form"]');
    const stop0 = form.locator('[data-testid="chord-neck-stop-0"]');
    const stop5 = form.locator('[data-testid="chord-neck-stop-5"]');

    // GIVEN string 0 starts at the ladder's bottom (muted):
    await stop0.focus();
    // WHEN ArrowUp rides it,
    // THEN it clamps (no wrap — recorded):
    await page.keyboard.press('ArrowUp');
    await expect(stop0).toHaveAttribute('aria-label', 'String E — muted');
    // WHEN ArrowDown walks,
    // THEN the value follows live (set on arrow, no commit key):
    await page.keyboard.press('ArrowDown');
    await expect(stop0).toHaveAttribute('aria-label', 'String E — open');
    await page.keyboard.press('ArrowDown');
    await expect(stop0).toHaveAttribute('aria-label', 'String E — fret 1');
    await page.keyboard.press('ArrowDown');
    await expect(stop0).toHaveAttribute('aria-label', 'String E — fret 2');
    await page.keyboard.press('ArrowUp');
    await expect(stop0).toHaveAttribute('aria-label', 'String E — fret 1');

    // GIVEN a second string (the brief's two-string walk):
    await stop5.focus();
    await page.keyboard.press('ArrowUp');
    await expect(stop5).toHaveAttribute('aria-label', 'String e — muted');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(stop5).toHaveAttribute('aria-label', 'String e — fret 1');

    // WHEN the walk reaches the store's bound,
    // THEN the display window grows with it (the headroom row above
    // the highest used fret, clamped at CUSTOM_CHORD_MAX_FRET):
    await stop0.focus();
    for (let step = 0; step < 11; step += 1) {
      await page.keyboard.press('ArrowDown');
    }
    await expect(stop0).toHaveAttribute('aria-label', 'String E — fret 12');
    await expect(
      form.locator('[data-testid="chord-neck-cell-0-12"]'),
    ).toHaveCount(1);
  });

  test('neck editor: submit carries the frets through the store (edit round-trip)', async ({
    page,
  }) => {
    const manager = await openAddForm(page);
    const form = manager.locator('[data-testid="chord-manager-form"]');

    // GIVEN a distinctive box authored through the neck (D string to
    // fret 5 via the ladder, G fret 2→muted via the DOCUMENTED TWO-
    // STEP path — release the dot, then toggle the cap — B fret 1→open
    // via the dot release). The name is symbol-valid (root A–G):
    await form.locator('[data-testid="chord-neck-stop-2"]').focus();
    for (let step = 0; step < 3; step += 1) {
      await page.keyboard.press('ArrowDown');
    }
    await expect(
      form.locator('[data-testid="chord-neck-stop-2"]'),
    ).toHaveAttribute('aria-label', 'String D — fret 5');
    await form.locator('[data-testid="chord-neck-dot-3"]').dblclick();
    await expect(
      form.locator('[data-testid="chord-neck-stop-3"]'),
    ).toHaveAttribute('aria-label', 'String G — open');
    await form.locator('[data-testid="chord-neck-cap-3"]').click();
    await expect(
      form.locator('[data-testid="chord-neck-stop-3"]'),
    ).toHaveAttribute('aria-label', 'String G — muted');
    await form.locator('[data-testid="chord-neck-dot-4"]').dblclick();
    await form.locator('[data-testid="chord-manager-name"]').fill('Fret5');
    await form.locator('[data-testid="chord-manager-save"]').click();
    await expect(
      manager.locator('[data-testid="chord-manager-item-Fret5"]'),
    ).toBeVisible();

    // WHEN the edit form reopens,
    // THEN the neck re-hydrates from the store (the round trip):
    await manager.locator('[data-testid^="chord-manager-edit-"]').click();
    await expect(
      form.locator('[data-testid="chord-neck-stop-2"]'),
    ).toHaveAttribute('aria-label', 'String D — fret 5');
    await expect(
      form.locator('[data-testid="chord-neck-stop-3"]'),
    ).toHaveAttribute('aria-label', 'String G — muted');
    await expect(
      form.locator('[data-testid="chord-neck-stop-4"]'),
    ).toHaveAttribute('aria-label', 'String B — open');
    // The window shows the headroom row above fret 5:
    await expect(
      form.locator('[data-testid="chord-neck-cell-2-6"]'),
    ).toHaveCount(1);
  });
});
