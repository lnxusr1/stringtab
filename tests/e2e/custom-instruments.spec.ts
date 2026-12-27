/**
 * P5.15 custom instruments e2e pin (the task's inventory):
 * "add a custom instrument, see it in inventory + Add-track list,
 * delete it, gone."
 *
 * Runs against `npm run preview` (the PROD build) per
 * playwright.config.ts, on the deterministic seed song. The custom
 * instrument rides the registry (customInstrumentsStore), so the
 * Add-track dialog lists it with no dialog-specific logic — the pin
 * proves that chain end to end.
 */

import { expect, test, type Locator, type Page } from '@playwright/test';

async function openEditor(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** Add a custom instrument through the dialog form (the seed tuning —
 *  the add/delete test retunes it; the geometry pin only needs a row). */
async function addCustomInstrument(
  inventory: Locator,
  name: string,
): Promise<void> {
  await inventory.locator('[data-testid="inventory-custom-add"]').click();
  await inventory.locator('[data-testid="inventory-custom-name"]').fill(name);
  await inventory.locator('[data-testid="inventory-custom-save"]').click();
}

test.describe('Manage Instruments — custom instruments (P5.15)', () => {
  test('add a custom instrument: inventory + Add-track list; delete: gone', async ({
    page,
  }) => {
    await openEditor(page);

    // --- ADD via the inventory dialog -----------------------------
    await page.locator('[data-testid="manage-instruments-button"]').click();
    const inventory = page.locator('[data-testid="instrument-inventory"]');
    await expect(inventory).toBeVisible();
    // Built-ins are read-only: no edit/delete affordances exist for
    // them (only the custom section renders row actions).
    await expect(inventory).toContainText('Banjo');
    await expect(
      inventory.locator('[data-testid^="inventory-custom-remove-"]'),
    ).toHaveCount(0);
    await expect(
      inventory.locator('[data-testid="inventory-custom-empty"]'),
    ).toBeVisible();

    await inventory.locator('[data-testid="inventory-custom-add"]').click();
    await inventory
      .locator('[data-testid="inventory-custom-name"]')
      .fill('Test Tabber');
    // Per-string tunings via the shared tuning editor: retune string
    // 1 and drop the count to 4 strings (the seed is the guitar box).
    await inventory
      .locator('[data-testid="tuning-string-0"]')
      .selectOption('43');
    await inventory.locator('[data-testid="tuning-strings-minus"]').click();
    await inventory.locator('[data-testid="tuning-strings-minus"]').click();
    await inventory.locator('[data-testid="inventory-custom-save"]').click();

    // The inventory list reflects the store:
    const customRow = inventory.locator('.inventory-custom-row', {
      hasText: 'Test Tabber',
    });
    await expect(customRow).toHaveCount(1);
    await expect(customRow).toContainText('4 strings');

    // --- ADD TRACK sees it (the registry chain) --------------------
    await inventory
      .locator('[data-testid="instrument-inventory-close"]')
      .click();
    await expect(inventory).toHaveCount(0);
    await page.locator('[data-testid="add-track-button"]').click();
    const addDialog = page.locator('[data-testid="add-track-dialog"]');
    await expect(addDialog).toBeVisible();
    await expect(
      addDialog.locator('[data-testid="add-track-instrument"] option', {
        hasText: 'Test Tabber',
      }),
    ).toHaveCount(1);
    await addDialog
      .locator('[data-testid="add-track-instrument"]')
      .selectOption({ label: 'Test Tabber' });
    // The custom instrument carries its single "Default" preset.
    await expect(
      addDialog.locator('[data-testid="add-track-tuning"] option'),
    ).toHaveCount(1);
    await addDialog.locator('[data-testid="add-track-confirm"]').click();
    await expect(addDialog).toHaveCount(0);
    // The new track exists (the store's name convention).
    await expect(
      page.locator('.track-row', { hasText: 'Test Tabber (Default)' }),
    ).toHaveCount(1);
    // Capture the track's custom instrument id (custom-<uuid>) — the
    // unknown-id fallback pin below re-binds to it after the delete
    // (the new track becomes selected on add, FR-12.3.3):
    const customInstrumentId = await page
      .locator('[data-testid="track-instrument-select"]')
      .inputValue();

    // --- DELETE (confirm step) -------------------------------------
    // The view owns window.confirm (the sidebar precedent): accept.
    page.on('dialog', (dialog) => void dialog.accept());
    await page.locator('[data-testid="manage-instruments-button"]').click();
    await expect(inventory).toBeVisible();
    await inventory
      .locator('[data-testid^="inventory-custom-remove-"]')
      .click();
    // Gone from the inventory:
    await expect(
      inventory.locator('[data-testid="inventory-custom-empty"]'),
    ).toBeVisible();
    await expect(customRow).toHaveCount(0);
    await inventory
      .locator('[data-testid="instrument-inventory-close"]')
      .click();

    // Gone from the Add-track list:
    await page.locator('[data-testid="add-track-button"]').click();
    await expect(
      addDialog.locator('[data-testid="add-track-instrument"] option', {
        hasText: 'Test Tabber',
      }),
    ).toHaveCount(0);

    // --- UNKNOWN-ID FALLBACK (roster-lane pin) ----------------------
    // The deleted custom instrument was IN USE — the track keeps its
    // captured ref (the P5.15 posture: "they keep their captured
    // tuning but lose the registry entry"). The sidebar instrument
    // select must still REFLECT the instrument instead of binding a
    // value with no matching option (the blank-select degradation the
    // roster lane's disabled fallback row fixes — the same class as a
    // saved song carrying a retired built-in id like twelve-string):
    await addDialog.locator('[data-testid="add-track-cancel"]').click();
    await expect(addDialog).toHaveCount(0);
    await page
      .locator('.track-row', { hasText: 'Test Tabber (Default)' })
      .click();
    const instrumentSelect = page.locator(
      '[data-testid="track-instrument-select"]',
    );
    await expect(instrumentSelect).toHaveValue(customInstrumentId);
    await expect(
      instrumentSelect.locator('option', { hasText: '(unavailable)' }),
    ).toHaveCount(1);
    // The tuning select degrades to the established "Custom
    // (imported)" row (the preset lookup finds no definition):
    await expect(
      page.locator('[data-testid="track-tuning-select"]'),
    ).toHaveValue('custom');
  });

  test('the edit flow CLICKS end to end (review round 5822ed0: the pencil was measured, never pressed)', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator('[data-testid="manage-instruments-button"]').click();
    const inventory = page.locator('[data-testid="instrument-inventory"]');
    await addCustomInstrument(inventory, 'Edit Flow Probe');

    const row = inventory
      .locator('.inventory-custom-row')
      .filter({ hasText: 'Edit Flow Probe' });
    await expect(row).toHaveCount(1);
    await row.locator('[data-testid^="inventory-custom-edit-"]').click();

    // The form seeds with the row's CURRENT name (the seeded-form
    // contract the geometry pin only measured):
    await expect(
      page.locator('[data-testid="inventory-custom-name"]'),
    ).toHaveValue('Edit Flow Probe');
    await page
      .locator('[data-testid="inventory-custom-name"]')
      .fill('Edit Flow Renamed');
    await page.locator('[data-testid="inventory-custom-save"]').click();

    // Save updates the ROW (the regression this pin catches:
    // editing the form without the row following):
    const renamed = inventory
      .locator('.inventory-custom-row')
      .filter({ hasText: 'Edit Flow Renamed' });
    await expect(renamed).toHaveCount(1);
    await expect(row).toHaveCount(0);
    // And the count survives the rename on its own nowrap span:
    await expect(renamed.locator('.inventory-custom-count')).toContainText(
      'strings',
    );
  });

  test('custom row geometry at a constrained viewport: actions inline-right, never full-width, divider clear', async ({
    page,
  }) => {
    await openEditor(page);
    // The owner's popup is small (verbatim report: the custom section
    // crowded at ~1280×620) — the pin runs THERE, where the card
    // scrolls and the old defect was worst.
    await page.setViewportSize({ width: 1280, height: 620 });
    await page.locator('[data-testid="manage-instruments-button"]').click();
    const inventory = page.locator('[data-testid="instrument-inventory"]');
    await expect(inventory).toBeVisible();
    await addCustomInstrument(inventory, 'Geometry Probe');

    const customRow = inventory.locator('.inventory-custom-row');
    await expect(customRow).toHaveCount(1);
    const cardBox = await inventory
      .locator('.settings-card.inventory-card')
      .boundingBox();
    const rowBox = await customRow.boundingBox();
    const actionsBox = await customRow
      .locator('.inventory-custom-actions')
      .boundingBox();
    const editBox = await customRow
      .locator('[data-testid^="inventory-custom-edit-"]')
      .boundingBox();
    const removeBox = await customRow
      .locator('[data-testid^="inventory-custom-remove-"]')
      .boundingBox();
    const sectionBox = await inventory
      .locator('.inventory-custom')
      .boundingBox();
    if (
      cardBox === null ||
      rowBox === null ||
      actionsBox === null ||
      editBox === null ||
      removeBox === null ||
      sectionBox === null
    ) {
      throw new Error('geometry pin: a bounding box resolved to null');
    }

    // NEVER full-width: the action cluster stays well under half the
    // card (the pre-fix .track-row-actions reuse stretched it to 100%
    // and space-between spread the pair across the popup).
    expect(actionsBox.width).toBeLessThan(cardBox.width / 2);
    // INLINE RIGHT of the name: the cluster sits in the row's right
    // half — compact, breathing room beside it.
    expect(actionsBox.x).toBeGreaterThan(rowBox.x + rowBox.width / 2);
    // Compact icon buttons, side by side — not stretched apart.
    expect(editBox.width).toBeLessThanOrEqual(32);
    expect(removeBox.width).toBeLessThanOrEqual(32);
    expect(removeBox.x).toBeGreaterThan(editBox.x + editBox.width);
    // The divider never crosses interactive content: the custom
    // section's top rule sits ABOVE the row, and the action cluster
    // carries no rule of its own (the pre-fix border-top drew OVER the
    // pair — the owner's "top line over the edit/delete buttons").
    expect(sectionBox.y).toBeLessThan(rowBox.y);
    const actionsBorderTop = await customRow
      .locator('.inventory-custom-actions')
      .evaluate((el) => getComputedStyle(el).borderTopWidth);
    expect(actionsBorderTop).toBe('0px');
    // Structural: the sidebar's stacked action class is NOT reused
    // here (it carries the width:100% + border-top that caused this).
    await expect(customRow.locator('.track-row-actions')).toHaveCount(0);
  });

  test('a duplicate custom name is refused (the form stays open)', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator('[data-testid="manage-instruments-button"]').click();
    const inventory = page.locator('[data-testid="instrument-inventory"]');
    await inventory.locator('[data-testid="inventory-custom-add"]').click();
    await inventory
      .locator('[data-testid="inventory-custom-name"]')
      .fill('Twin');
    await inventory.locator('[data-testid="inventory-custom-save"]').click();
    await expect(inventory.locator('.inventory-custom-row')).toHaveCount(1);

    // Second attempt with the same name: the store refuses; the
    // dialog shows the reason and keeps the entry list at one (no
    // silent duplicate, no silent no-op).
    await inventory.locator('[data-testid="inventory-custom-add"]').click();
    await inventory
      .locator('[data-testid="inventory-custom-name"]')
      .fill('Twin');
    await inventory.locator('[data-testid="inventory-custom-save"]').click();
    await expect(inventory.locator('.inventory-custom-row')).toHaveCount(1);
    await expect(
      inventory.locator('[data-testid="inventory-custom-error"]'),
    ).toContainText('duplicates');
  });

  test('nested dismiss gating: outside press keeps the draft; form Escape closes the form only; parent Escape closes the parent', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator('[data-testid="manage-instruments-button"]').click();
    const inventory = page.locator('[data-testid="instrument-inventory"]');
    await expect(inventory).toBeVisible();

    // Form open with a typed draft:
    await inventory.locator('[data-testid="inventory-custom-add"]').click();
    const form = inventory.locator('[data-testid="inventory-custom-form"]');
    await expect(form).toBeVisible();
    await inventory
      .locator('[data-testid="inventory-custom-name"]')
      .fill('draft pin');

    // An outside press (the dialog title — inside the parent card,
    // OUTSIDE the form card) does NOT silently discard the draft
    // (the recorded decision — inline forms have no window-level
    // outside-click dismissal; clicking anywhere mid-edit would lose
    // the typed name):
    await inventory.locator('h2', { hasText: 'Instruments' }).click();
    await expect(form).toBeVisible();
    await expect(
      inventory.locator('[data-testid="inventory-custom-name"]'),
    ).toHaveValue('draft pin');

    // Form open + Escape → the FORM closes, the parent stays (the
    // parent's useDismiss is gated on formMode === null — one Escape
    // must not close both surfaces; window-level capture listeners
    // all fire on the same keypress):
    await page.keyboard.press('Escape');
    await expect(form).toHaveCount(0);
    await expect(inventory).toBeVisible();

    // Parent open (no form) + Escape → the parent closes:
    await page.keyboard.press('Escape');
    await expect(inventory).toHaveCount(0);
  });
});
