/**
 * P3.4 multi-track & song structure e2e — the EDITOR half (06 Phase 3
 * exit criterion: "renders all tracks, edits per-track" + the task's
 * e2e inventory: add track → mixed-instrument song → per-track edits
 * → solo/mute → instrument-change migration prompt → mid-song
 * ts/key change renders → undo coverage for each).
 *
 * Runs against `npm run preview` (the PROD build) per
 * playwright.config.ts.
 *
 * MATERIAL (recorded): the library is account-gated (App.tsx routing
 * guard — anonymous redirects, local-only collapses), so the IMPORT
 * half of the exit criterion ("imports from a corpus sample ... and
 * re-exports") runs in the sync suite (tests/e2e-sync/
 * multitrack-import-export.spec.ts — the real backend + library, the
 * established import/export-chain home); the corpus DECODE half is
 * pinned at the model level in src/core/tef/multitrack-decode.test.ts.
 * Here the mixed-instrument song is BUILT in the editor (seed guitar
 * + added mandolin/banjo tracks) — every multi-track CORPUS sample is
 * polyphonic anyway (tef-format-notes §18e: the overfull guard fails
 * loud by design; P3.4 must not paper over it — that path is
 * deliberately not exercised through this UI).
 */

import { expect, test, type Page } from '@playwright/test';

const SEED_GUITAR = 'seed-guitar';

async function openEditor(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** The sidebar track rows (uuid ids make testids unstable for added
 *  tracks — position + content is the stable handle). */
function trackRows(page: Page) {
  return page.locator('[data-zone="sidebar"] .track-row-wrap');
}

/** Right-click an empty position of measure `measureIndex`. */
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

test.describe('mixed-instrument song (P3.4, FR-8.4.1)', () => {
  test('add-track builds a guitar + mandolin + banjo song; each track renders its own lines', async ({
    page,
  }) => {
    await openEditor(page);
    await expect(trackRows(page)).toHaveCount(1);

    // Add the mandolin (FR-12.3.3: instrument first, tuning driven).
    await page.locator('[data-testid="add-track-button"]').click();
    const dialog = page.locator('[data-testid="add-track-dialog"]');
    await expect(dialog).toBeVisible();
    await dialog
      .locator('[data-testid="add-track-instrument"]')
      .selectOption('mandolin');
    await expect(
      dialog.locator('[data-testid="add-track-tuning"]'),
    ).toContainText('Standard GDAE');
    await dialog.locator('[data-testid="add-track-confirm"]').click();
    await expect(dialog).toHaveCount(0);
    await expect(trackRows(page)).toHaveCount(2);
    // The new track becomes selected (FR-12.3.3) — 8 string lines.
    await expect(trackRows(page).nth(1)).toHaveClass(/active/);
    await expect(
      page
        .locator('.canvas-zone g.system')
        .first()
        .locator('[data-string-line]'),
    ).toHaveCount(8);
    // Owner review: mandolin chord diagrams show ONE column per
    // course (4), not all 8 strings.
    await page
      .locator('[data-section="chord-library"] .section-toggle')
      .click();
    const verticalCount = async (): Promise<number> =>
      page
        .locator('[data-testid="chord-library-Am"] svg')
        .evaluate(
          (svg) =>
            [...svg.querySelectorAll('line')].filter(
              (line) => line.getAttribute('x1') === line.getAttribute('x2'),
            ).length,
        );
    expect(await verticalCount()).toBe(4);

    // Add the banjo — 5 lines + the drone data attribute (FR-8.2.2).
    await page.locator('[data-testid="add-track-button"]').click();
    await page
      .locator(
        '[data-testid="add-track-dialog"] [data-testid="add-track-instrument"]',
      )
      .selectOption('banjo');
    await expect(
      page.locator(
        '[data-testid="add-track-dialog"] [data-testid="add-track-tuning"]',
      ),
    ).toContainText('Open G');
    await page
      .locator(
        '[data-testid="add-track-dialog"] [data-testid="add-track-confirm"]',
      )
      .click();
    await expect(trackRows(page)).toHaveCount(3);
    await expect(trackRows(page).nth(2)).toHaveClass(/active/);
    const firstSystem = page.locator('.canvas-zone g.system').first();
    await expect(firstSystem.locator('[data-string-line]')).toHaveCount(5);
    // Owner review: the chord library follows the selected track's
    // instrument + tuning — the section states what it diagrams for
    // AND the banjo convention omits the 5th (drone) string. (The
    // section was opened during the mandolin phase and stays open.)
    await expect(
      page.locator('[data-testid="chord-library-tuning"]'),
    ).toContainText('Banjo');
    const verticalStrings = async (): Promise<number> =>
      page
        .locator('[data-testid="chord-library-Am"] svg')
        .evaluate(
          (svg) =>
            [...svg.querySelectorAll('line')].filter(
              (line) => line.getAttribute('x1') === line.getAttribute('x2'),
            ).length,
        );
    expect(await verticalStrings()).toBe(4);
    // Layout-order listings: the drone reads beside the low D.
    await expect(
      page.locator('[data-testid="track-strings-names"]'),
    ).toHaveText('D B G D g');
    await expect(firstSystem.locator('[data-drone="true"]')).toHaveCount(1);

    // Switching back to the seed guitar: 6 lines (FR-12.3.4 row
    // switching — the song keeps all tracks).
    await page.locator(`[data-testid="track-row-${SEED_GUITAR}"]`).click();
    await expect(firstSystem.locator('[data-string-line]')).toHaveCount(6);

    // The Song section counts the tracks.
    await expect(page.locator('[data-section="song"]')).toContainText('3');
  });
});

test.describe('per-track editing (P3.4, FR-12.3.4)', () => {
  test('a note placed on one track stays on that track', async ({ page }) => {
    await openEditor(page);
    // Add the banjo; place a note in its empty m1 second half.
    await page.locator('[data-testid="add-track-button"]').click();
    await page
      .locator(
        '[data-testid="add-track-dialog"] [data-testid="add-track-instrument"]',
      )
      .selectOption('banjo');
    await page
      .locator(
        '[data-testid="add-track-dialog"] [data-testid="add-track-confirm"]',
      )
      .click();

    // Owner item 1: the entry is explicit — the measure menu's fret
    // flyout places at the clicked cell (a plain click only targets).
    const banjoHit = page.locator('.canvas-zone [data-measure-hit="1"]');
    const box = await banjoHit.boundingBox();
    await banjoHit.click({
      button: 'right',
      position: { x: box!.width * 0.75, y: box!.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-fret"]').click();
    await menu.locator('[data-action="set-fret-3"]').click();
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(1);

    // The seed guitar's m1 is untouched (two quarters).
    await page.locator(`[data-testid="track-row-${SEED_GUITAR}"]`).click();
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(2);

    // Undo covers the placement (UR-1..3).
    await page.locator('[data-testid="undo"]').click();
    await page.locator('[data-zone="sidebar"] .track-row-wrap').nth(1).click();
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(0);
  });
});

test.describe('solo/mute (P3.4, FR-5.1 — visual only in P3)', () => {
  test('S/M toggle per track; a muted visible track dims its score', async ({
    page,
  }) => {
    await openEditor(page);

    const solo = page.locator(`[data-testid="track-solo-${SEED_GUITAR}"]`);
    const mute = page.locator(`[data-testid="track-mute-${SEED_GUITAR}"]`);
    await expect(solo).toHaveAttribute('aria-pressed', 'false');
    await expect(mute).toHaveAttribute('aria-pressed', 'false');

    await solo.click();
    await expect(solo).toHaveAttribute('aria-pressed', 'true');
    await solo.click();
    await expect(solo).toHaveAttribute('aria-pressed', 'false');

    // Mute the VISIBLE track: the score dims (the mockup's
    // .mutedtrack treatment — FR-5.1 "mute = visual only in P3").
    const canvas = page.locator('[data-zone="canvas"]');
    await expect(canvas).not.toHaveClass(/score-dimmed/);
    await mute.click();
    await expect(mute).toHaveAttribute('aria-pressed', 'true');
    await expect(canvas).toHaveClass(/score-dimmed/);
    await expect(canvas).toHaveAttribute('data-track-muted', 'true');

    // Untoggling restores the score.
    await mute.click();
    await expect(canvas).not.toHaveClass(/score-dimmed/);

    // Solo/mute are SESSION UI state (not document state): no undo
    // entry is burned by toggling them.
    await expect(page.locator('[data-testid="undo"]')).toBeDisabled();
  });
});

test.describe('track management (P3.4, FR-5.1/FR-5.2)', () => {
  test('rename commits inline and undo restores', async ({ page }) => {
    await openEditor(page);

    await page.locator(`[data-testid="track-rename-${SEED_GUITAR}"]`).click();
    const input = page.locator(
      `[data-testid="track-rename-input-${SEED_GUITAR}"]`,
    );
    await expect(input).toBeVisible();
    await input.fill('Lead Guitar');
    await input.press('Enter');
    await expect(
      page.locator(`[data-testid="track-row-${SEED_GUITAR}"]`),
    ).toContainText('Lead Guitar');

    await page.locator('[data-testid="undo"]').click();
    await expect(
      page.locator(`[data-testid="track-row-${SEED_GUITAR}"]`),
    ).toContainText('Guitar (Standard E)');
  });

  test('remove asks for confirmation and undo restores', async ({ page }) => {
    await openEditor(page);
    // Add a throwaway track first (the last track cannot be removed).
    await page.locator('[data-testid="add-track-button"]').click();
    await page
      .locator(
        '[data-testid="add-track-dialog"] [data-testid="add-track-confirm"]',
      )
      .click();
    await expect(trackRows(page)).toHaveCount(2);

    // Accept the confirm dialog (the view owns window.confirm — the
    // library precedent).
    page.once('dialog', (dialog) => void dialog.accept());
    await trackRows(page)
      .nth(1)
      .locator('[data-testid^="track-remove-"]')
      .click();
    await expect(trackRows(page)).toHaveCount(1);

    await page.locator('[data-testid="undo"]').click();
    await expect(trackRows(page)).toHaveCount(2);
  });

  test('the last track cannot be removed (condition-disabled row)', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator('[data-testid="add-track-button"]').click();
    await page
      .locator(
        '[data-testid="add-track-dialog"] [data-testid="add-track-confirm"]',
      )
      .click();
    page.on('dialog', (dialog) => void dialog.accept());
    await trackRows(page)
      .nth(1)
      .locator('[data-testid^="track-remove-"]')
      .click();
    await expect(trackRows(page)).toHaveCount(1);
    // The remaining row's remove button is disabled with its condition.
    const remove = trackRows(page)
      .first()
      .locator('[data-testid^="track-remove-"]');
    await expect(remove).toBeDisabled();
    await expect(remove).toHaveAttribute(
      'title',
      'A song needs at least one track',
    );
  });
});

test.describe('instrument-change migration (P3.4, FR-8.4.2)', () => {
  test('guitar → bass with orphans prompts; keep-as-written drops them; undo restores', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator(`[data-testid="track-row-${SEED_GUITAR}"]`).click();

    const notesBefore = await page
      .locator('.canvas-zone g.system [data-measure] .note')
      .count();
    expect(notesBefore).toBe(14); // the seed's 4+2+2+6.

    // The seed carries notes on strings 4-5 (m0 ×2, m1 ×2, m3 ×2 =
    // 6) that a 4-string bass cannot hold → the migration prompt.
    await page
      .locator('[data-testid="track-instrument-select"]')
      .selectOption('bass');
    const dialog = page.locator('[data-testid="migration-dialog"]');
    await expect(dialog).toBeVisible();
    await expect(
      dialog.locator('[data-testid="migration-orphan-count"]'),
    ).toContainText('6 notes');

    await dialog.locator('[data-testid="migration-keep"]').click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.locator('[data-testid="track-instrument-select"]'),
    ).toHaveValue('bass');
    // The orphans are gone; the rest stay as written (8 remain).
    // Direct assertion (P3.4 review nit): the store commit + Preact
    // render are synchronous with the click — expect.poll was retry
    // ceremony for a DOM update that is already settled.
    await expect(
      page.locator('.canvas-zone g.system [data-measure] .note'),
    ).toHaveCount(8);

    // One undo entry covers the whole migration (instrument + notes).
    await page.locator('[data-testid="undo"]').click();
    await expect(
      page.locator('[data-testid="track-instrument-select"]'),
    ).toHaveValue('guitar');
    await expect(
      page.locator('.canvas-zone g.system [data-measure] .note'),
    ).toHaveCount(14);
  });

  test('a same-string-count tuning change applies WITHOUT a prompt', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator(`[data-testid="track-row-${SEED_GUITAR}"]`).click();

    const notesBefore = await page
      .locator('.canvas-zone g.system [data-measure] .note')
      .count();

    // Standard E → Drop D: same 6 strings — nothing is at risk, so
    // the positional posture applies the change directly (no prompt).
    await page
      .locator('[data-testid="track-tuning-select"]')
      .selectOption('drop-d');
    await expect(page.locator('[data-testid="migration-dialog"]')).toHaveCount(
      0,
    );
    await expect(
      page.locator('[data-testid="track-tuning-select"]'),
    ).toHaveValue('drop-d');
    // The notes stay as written (positional — FR-3.3.3 posture).
    // Direct assertion (P3.4 review nit — synchronous DOM update).
    await expect(
      page.locator('.canvas-zone g.system [data-measure] .note'),
    ).toHaveCount(notesBefore);

    await page.locator('[data-testid="undo"]').click();
    await expect(
      page.locator('[data-testid="track-tuning-select"]'),
    ).toHaveValue('standard-e');
  });
});

test.describe('mid-song structure changes (P3.4, FR-3.1.2)', () => {
  test('a time-signature change renders its marker and undoes', async ({
    page,
  }) => {
    await openEditor(page);
    // Use an ADDED (empty) track: a change governs every measure from
    // the change point, and the seed's later measures do not fit a
    // compound grid — the empty track keeps the demo grid-legal.
    await page.locator('[data-testid="add-track-button"]').click();
    await page
      .locator(
        '[data-testid="add-track-dialog"] [data-testid="add-track-confirm"]',
      )
      .click();
    const newTrackRow = trackRows(page).nth(1);
    await newTrackRow.click();

    await rightClickEmptySlot(page, 2, 0.5);
    // The ts rows ride the Signature ▸ family (owner rework).
    await page
      .locator('[data-testid="context-menu"] button', {
        hasText: 'Signature ▸',
      })
      .click();
    await page
      .locator('[data-testid="context-menu"] [data-action="ts-change"]')
      .click();
    const dialog = page.locator('[data-testid="time-signature-dialog"]');
    await expect(dialog).toBeVisible();
    await dialog
      .locator('[data-testid="ts-dialog-numerator"]')
      .selectOption('6');
    await dialog
      .locator('[data-testid="ts-dialog-denominator"]')
      .selectOption('8');
    await dialog.locator('[data-testid="ts-dialog-confirm"]').click();
    await expect(dialog).toHaveCount(0);

    // The change marker renders at measure 2 (0-based index 2).
    const marker = page.locator('.canvas-zone [data-change-marker="2"]');
    await expect(marker).toBeVisible();
    await expect(marker).toContainText('6/8');
    // The opening signature is untouched (the Song section keeps 4/4).
    await expect(
      page.locator('[data-testid="song-time-signature"]'),
    ).toHaveValue('4/4');

    await page.locator('[data-testid="undo"]').click();
    await expect(marker).toHaveCount(0);
  });

  test('the remove row states its condition when no change sits at the measure', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator(`[data-testid="track-row-${SEED_GUITAR}"]`).click();

    // The seed's empty measure (m4) is the right-click target; no ts
    // change sits there → the remove row is condition-disabled
    // (FR-12.8.2). The measure-0 variant ("the opening signature
    // cannot be removed") is pinned in the menuItems unit tests.
    await rightClickEmptySlot(page, 4, 0.5);
    // The remove rows ride the Signature ▸ family (owner rework).
    await page
      .locator('[data-testid="context-menu"] button', {
        hasText: 'Signature ▸',
      })
      .click();
    const removeRow = page.locator(
      '[data-testid="context-menu"] [data-action="ts-change-remove"]',
    );
    await expect(removeRow).toBeDisabled();
    await expect(removeRow).toHaveAttribute(
      'title',
      'No time-signature change at this measure',
    );
    await page.keyboard.press('Escape');
  });

  test('a key change renders its marker and undoes', async ({ page }) => {
    await openEditor(page);
    await page.locator(`[data-testid="track-row-${SEED_GUITAR}"]`).click();

    // Keys do not touch the grid — the seed's empty measure (m4) is
    // a safe right-click target.
    await rightClickEmptySlot(page, 4, 0.5);
    // The key rows ride the Signature ▸ family (owner rework).
    await page
      .locator('[data-testid="context-menu"] button', {
        hasText: 'Signature ▸',
      })
      .click();
    await page
      .locator('[data-testid="context-menu"] [data-action="key-change"]')
      .click();
    const dialog = page.locator('[data-testid="key-signature-dialog"]');
    await expect(dialog).toBeVisible();
    // The seed carries no key → the dialog starts at "No key".
    await expect(
      dialog.locator('[data-testid="key-dialog-select"]'),
    ).toContainText('No key signature');
    // P3.4 review guards: no key event is anchored at m1 → the
    // removal option is disabled (nothing to remove — the effective
    // key comes from an earlier event or nowhere) and the unchanged
    // submit cannot burn an undo entry on a no-op.
    await expect(
      dialog.locator('[data-testid="key-dialog-select"] option').first(),
    ).toBeDisabled();
    await expect(
      dialog.locator('[data-testid="key-dialog-confirm"]'),
    ).toBeDisabled();
    await expect(
      dialog.locator('[data-testid="key-dialog-no-event-note"]'),
    ).toBeVisible();
    await dialog.locator('[data-testid="key-dialog-select"]').selectOption('D');
    await expect(
      dialog.locator('[data-testid="key-dialog-confirm"]'),
    ).toBeEnabled();
    await dialog.locator('[data-testid="key-dialog-confirm"]').click();
    await expect(dialog).toHaveCount(0);

    const marker = page.locator('.canvas-zone [data-change-marker="4"]');
    await expect(marker).toBeVisible();
    await expect(marker).toContainText('D');

    await page.locator('[data-testid="undo"]').click();
    await expect(marker).toHaveCount(0);

    // Reopen at m1: the event is gone again — the removal option is
    // disabled once more, and picking a key re-anchors it.
    await rightClickEmptySlot(page, 4, 0.5);
    await page
      .locator('[data-testid="context-menu"] button', {
        hasText: 'Signature ▸',
      })
      .click();
    await page
      .locator('[data-testid="context-menu"] [data-action="key-change"]')
      .click();
    await expect(dialog).toBeVisible();
    await expect(
      dialog.locator('[data-testid="key-dialog-select"] option').first(),
    ).toBeDisabled();
    await dialog.locator('[data-testid="key-dialog-select"]').selectOption('D');
    await dialog.locator('[data-testid="key-dialog-confirm"]').click();
    await expect(dialog).toHaveCount(0);
    await expect(marker).toBeVisible();

    // Now the event IS anchored at m1: reopening pre-fills D, the
    // unchanged submit is disabled (no redundant-event undo burn),
    // and "No key signature" is enabled — the removal path applies
    // when there is an event here to remove.
    await rightClickEmptySlot(page, 4, 0.5);
    await page
      .locator('[data-testid="context-menu"] button', {
        hasText: 'Signature ▸',
      })
      .click();
    await page
      .locator('[data-testid="context-menu"] [data-action="key-change"]')
      .click();
    await expect(dialog).toBeVisible();
    await expect(
      dialog.locator('[data-testid="key-dialog-confirm"]'),
    ).toBeDisabled();
    await expect(
      dialog.locator('[data-testid="key-dialog-confirm"]'),
    ).toHaveAttribute('title', 'The measure already carries this key');
    await dialog
      .locator('[data-testid="key-dialog-select"]')
      .selectOption('__no_key__');
    await expect(
      dialog.locator('[data-testid="key-dialog-confirm"]'),
    ).toBeEnabled();
    await dialog.locator('[data-testid="key-dialog-confirm"]').click();
    await expect(dialog).toHaveCount(0);
    await expect(marker).toHaveCount(0);
  });
});

test.describe('song-wide measure operations (P3.4 review — §19c decision)', () => {
  test('deleting a measure removes it from EVERY track; undo restores all', async ({
    page,
  }) => {
    await openEditor(page);
    // Add a second track (it spans the song's 4 measures).
    await page.locator('[data-testid="add-track-button"]').click();
    await page
      .locator(
        '[data-testid="add-track-dialog"] [data-testid="add-track-confirm"]',
      )
      .click();
    await expect(trackRows(page)).toHaveCount(2);

    // The new (selected) track gets a note in m1 — visible evidence
    // of the song-wide delete (owner item 1: the measure menu's fret
    // flyout places at the clicked cell — a plain click only targets).
    const newTrackHit = page.locator('.canvas-zone [data-measure-hit="1"]');
    const box = await newTrackHit.boundingBox();
    await newTrackHit.click({
      button: 'right',
      position: { x: box!.width * 0.75, y: box!.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-fret"]').click();
    await menu.locator('[data-action="set-fret-3"]').click();
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(1);

    // Delete m1 from the SEED track's menu — the op is song-wide.
    // The seed's m1 holds notes, so the right-click lands on a note:
    // the note menu carries the measure families too (owner rework —
    // the symmetry builder; the old "mockup parity" foot group is
    // gone).
    await page.locator(`[data-testid="track-row-${SEED_GUITAR}"]`).click();
    const seedHit = page.locator('.canvas-zone [data-measure-hit="1"]');
    const seedBox = await seedHit.boundingBox();
    expect(seedBox).not.toBeNull();
    await seedHit.click({
      button: 'right',
      position: { x: seedBox!.width * 0.25, y: seedBox!.height * 0.5 },
    });
    await page
      .locator('[data-testid="context-menu"] button', {
        hasText: 'Measure ▸',
      })
      .click();
    await page.locator('[data-action="delete-measure"]').click();

    // EVERY track lost the measure (the grid is the song's, not one
    // track's — the serializer requires all tracks to agree):
    await expect(page.locator('.canvas-zone g.measure')).toHaveCount(4);
    // The seed's old m2 (half + half) is now m1:
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(2);
    // The other track's view agrees (its m1 note went with the
    // deleted measure):
    await trackRows(page).nth(1).click();
    await expect(page.locator('.canvas-zone g.measure')).toHaveCount(4);
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(0);

    // Undo restores every track.
    await page.locator('[data-testid="undo"]').click();
    await expect(page.locator('.canvas-zone g.measure')).toHaveCount(5);
    await page.locator(`[data-testid="track-row-${SEED_GUITAR}"]`).click();
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(2);
    await trackRows(page).nth(1).click();
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(1);
  });
});

test.describe('export (P3.4, FR-2.2.1)', () => {
  test('the working song downloads as .tef', async ({ page }) => {
    await openEditor(page);
    // A multi-track edit makes the export meaningful.
    await page.locator('[data-testid="add-track-button"]').click();
    await page
      .locator(
        '[data-testid="add-track-dialog"] [data-testid="add-track-confirm"]',
      )
      .click();

    // Owner flyout lane: the .tef testid moved onto the FLYOUT ROW —
    // open the trigger first.
    await page.locator('[data-testid="header-download"]').click();
    const download = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-testid="header-download-tef"]').click(),
    ]).then(([download]) => download);
    // The filename derives from the song title (FR-2.1.2 family).
    expect(download.suggestedFilename()).toMatch(/\.tef$/);
  });
});
