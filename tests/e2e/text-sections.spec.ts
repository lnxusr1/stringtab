/**
 * P5.12 (06 §P5.12) text sections in the app — the e2e pin.
 *
 * THE TASK PINS:
 *  - a text line renders ABOVE the staff (the geometry assertion: the
 *    line's box sits above the measure hit band);
 *  - click → edit → commit → re-render (the inline contract);
 *  - the print DOM contains the line (PrintScore renders the same
 *    SystemView — the claim asserted against the display:none print
 *    block, the repeats-spec precedent);
 *  - the pinned UX edges: Esc cancels, an empty commit DELETES the
 *    line, undo restores;
 *  - THE ROW MODEL (owner ruling, §22f): an embedded linebreak (the
 *    inline editor's Shift+Enter) adds a SECOND row — the band grows
 *    by exactly one row (the row spacing + the staff shift pins).
 *
 * The local-only suite has no API surface (the library import route is
 * account-gated — library-gating.spec.ts), so the CORPUS-FIXTURE half
 * of the task (Ban-AngelineBaker-Bas.tef's v2-text carry rendering
 * above the staff) is pinned at the CORE level instead:
 * text-sections.test.ts parses the fixture and layoutTrack's textLines
 * land above every staff. This spec pins the interactive flow on the
 * seed song (m1's free half is the proven right-click target).
 *
 * THE NULL-ANCHOR CLOSE has no e2e line (recorded, review round): when
 * an open session's anchor resolves null (the anchored section's
 * measure lives on no system / the layout is degraded), the textarea
 * never mounts — EditorCanvas's belt-and-braces effect cancels the
 * session (its anchor-null leg). An e2e line is unreachable by
 * construction: a healthy layout places EVERY measure on a system, so
 * a rendered, clickable line always resolves its anchor. The
 * store-level pin for the door the effect rides (cancelTextEdit ends
 * the session while the section still stands) lives in
 * editorStore.test.ts.
 */

import { expect, test, type Locator, type Page } from '@playwright/test';
import { TEXT_LINE_HEIGHT_PX } from '../../src/core/layout/metrics';

async function openEditor(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** Wait for the page to flush its pending renders — one animation
 *  frame; every microtask lands before it. */
async function drainFlush(editor: Locator): Promise<void> {
  await editor.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      }),
  );
}

/** Fill the inline editor, THEN drain the flush before the next key
 *  event. The textarea is controlled (the draft is component state);
 *  Preact flushes its re-renders on a microtask — under parallel-suite
 *  CPU load a keypress can land between the input event and the
 *  flush, and the commit reads the PRE-fill draft (observed once:
 *  the empty-commit test's Enter committed the stale 'Verse' and the
 *  line survived). The drain makes the fill→Enter sequence
 *  deterministic; the pinned UX contract is untouched. */
async function fillEditor(editor: Locator, text: string): Promise<void> {
  await editor.fill(text);
  await drainFlush(editor);
}

/** Right-click m1's free half (the insert-rest/repeats-spec target:
 *  mid-slot-11.5 of the 16-slot grid — a bare cell), open the family
 *  flyout `family` (owner rework — the rows live ONE level deep in
 *  their family submenu) and take the menu row `action`. */
async function rightClickMeasureAndAct(
  page: Page,
  measureIndex: number,
  family: string,
  action: string,
): Promise<void> {
  const hit = page.locator(`.canvas-zone [data-measure-hit="${measureIndex}"]`);
  const box = await hit.boundingBox();
  if (box === null) {
    throw new Error('unreachable');
  }
  await hit.click({
    button: 'right',
    position: { x: box.width * (11.5 / 16), y: box.height * 0.5 },
  });
  const menu = page.locator('[data-testid="context-menu"]');
  await expect(menu).toBeVisible();
  await menu.locator('button', { hasText: family }).click();
  await menu.locator(`[data-action="${action}"]`).click();
}

test.describe('text sections (P5.12, 06 §P5.12)', () => {
  test('insert → render above the staff → click-edit → commit → re-render', async ({
    page,
  }) => {
    await openEditor(page);

    // Baseline: the seed carries no text lines (screen-scoped — the
    // print block doubles the count otherwise, the repeats-spec
    // precedent).
    const screenLines = page.locator('.canvas-zone [data-text-line]');
    await expect(screenLines).toHaveCount(0);

    // 1. INSERT via the measure menu: the Text ▸ family row anchors
    //    the section at the right-clicked measure and opens the
    //    inline editor.
    await rightClickMeasureAndAct(page, 1, 'Text ▸', 'text-insert');
    const editor = page.locator('[data-testid="text-line-editor"]');
    await expect(editor).toBeVisible();

    // 2. TYPE + ENTER commits: the line renders above the staff.
    await fillEditor(editor, 'Intro');
    await editor.press('Enter');
    await expect(screenLines).toHaveCount(1);
    await expect(screenLines.first()).toHaveText('Intro');

    // THE ABOVE-THE-STAFF GEOMETRY: the line's box sits above the
    // measure's staff band (the hit rect spans the staff).
    const lineBox = await page
      .locator('.canvas-zone [data-text-line] text')
      .boundingBox();
    const staffBox = await page
      .locator('.canvas-zone [data-measure-hit="1"]')
      .boundingBox();
    expect(lineBox).not.toBeNull();
    expect(staffBox).not.toBeNull();
    expect(lineBox!.y + lineBox!.height).toBeLessThanOrEqual(staffBox!.y + 1);

    // 3. CLICK → EDIT → COMMIT → RE-RENDER: clicking the line's hit
    //    surface re-opens the editor at its position (the draft is
    //    the stored raw text); committing replaces it.
    await page.locator('.canvas-zone [data-text-hit]').click();
    await expect(editor).toBeVisible();
    await expect(editor).toHaveValue('Intro');
    await fillEditor(editor, 'Intro riff');
    await editor.press('Enter');
    await expect(screenLines.first()).toHaveText('Intro riff');

    // 4. PRINT PARITY: PrintScore renders the same SystemView per
    //    system — the line flows to the print DOM without extra work.
    await expect(
      page.locator('[data-testid="print-score"] [data-text-line]'),
    ).toHaveCount(1);
    await expect(
      page.locator('[data-testid="print-score"] [data-text-line] text'),
    ).toHaveText('Intro riff');

    // 5. UNDO restores the previous text (the commit is one undoable
    //    operation): the line comes back as "Intro".
    await page.locator('[data-testid="undo"]').click();
    await expect(screenLines.first()).toHaveText('Intro');
  });

  test('an embedded linebreak adds a second row — the band grows by exactly one row (owner ruling, §22f)', async ({
    page,
  }) => {
    await openEditor(page);

    // GIVEN a single-line text anchored at m1 (the band reserves ONE
    // row — the shared baseline of the row model):
    await rightClickMeasureAndAct(page, 1, 'Text ▸', 'text-insert');
    const editor = page.locator('[data-testid="text-line-editor"]');
    await fillEditor(editor, 'Intro');
    await editor.press('Enter');
    const screenLines = page.locator('.canvas-zone [data-text-line]');
    await expect(screenLines).toHaveCount(1);

    // The system's staff top in viewBox units (zoom-independent — the
    // band height pushes the staff down; that shift is the observable
    // "band grows"): system 0's top string line.
    const readStaffTopY = (): Promise<number> =>
      page.evaluate(() =>
        Number(
          document
            .querySelector('.canvas-zone [data-string-line="0"]')!
            .getAttribute('y1'),
        ),
      );
    const staffTopBefore = await readStaffTopY();

    // WHEN we reopen the line and add an EMBEDDED LINEBREAK through
    // the inline editor (Shift+Enter inserts the '\n' — the model's
    // raw text carries it; the section edits WHOLE):
    await page.locator('.canvas-zone [data-text-hit]').click();
    await expect(editor).toBeVisible();
    await editor.press('Shift+Enter');
    await editor.type('Chorus');
    await drainFlush(editor);
    await editor.press('Enter');

    // THEN the section renders as TWO rows — the shared baseline at
    // row 0 ('Intro') and the linebreak's segment at row 1 ('Chorus'):
    await expect(screenLines).toHaveCount(2);
    await expect(screenLines.nth(0)).toHaveText('Intro');
    await expect(screenLines.nth(1)).toHaveText('Chorus');
    const firstBox = await screenLines.nth(0).locator('text').boundingBox();
    const secondBox = await screenLines.nth(1).locator('text').boundingBox();
    expect(firstBox).not.toBeNull();
    expect(secondBox).not.toBeNull();
    // Row 1 sits exactly ONE row-height below row 0 (the segment k at
    // row k contract, screen space at the default 1× zoom):
    expect(secondBox!.y - firstBox!.y).toBeCloseTo(TEXT_LINE_HEIGHT_PX, 0);

    // AND the BAND grew by exactly one row: the staff (everything
    // below the band) shifted down by one row height — the band
    // reserves the linebreak's row, never more:
    const staffTopAfter = await readStaffTopY();
    expect(staffTopAfter - staffTopBefore).toBeCloseTo(TEXT_LINE_HEIGHT_PX, 0);

    // Both rows stay INSIDE the band (above the staff — the band
    // grew, the notation did not move into it):
    const staffBox = await page
      .locator('.canvas-zone [data-measure-hit="1"]')
      .boundingBox();
    expect(staffBox).not.toBeNull();
    expect(secondBox!.y + secondBox!.height).toBeLessThanOrEqual(
      staffBox!.y + 1,
    );
  });

  test('the pinned UX edges: Esc cancels, an empty commit deletes, undo restores', async ({
    page,
  }) => {
    await openEditor(page);

    await rightClickMeasureAndAct(page, 1, 'Text ▸', 'text-insert');
    const editor = page.locator('[data-testid="text-line-editor"]');
    await fillEditor(editor, 'Verse');
    await editor.press('Enter');
    const screenLines = page.locator('.canvas-zone [data-text-line]');
    await expect(screenLines).toHaveCount(1);

    // ESC cancels: the draft changes, Esc leaves the stored text
    // standing (no store mutation).
    await page.locator('.canvas-zone [data-text-hit]').click();
    await expect(editor).toBeVisible();
    await fillEditor(editor, 'SCRAPPED');
    await editor.press('Escape');
    await expect(editor).toHaveCount(0);
    await expect(screenLines.first()).toHaveText('Verse');

    // AN EMPTY COMMIT DELETES the line (the pinned contract): reopen,
    // clear the draft, Enter — the line goes.
    await page.locator('.canvas-zone [data-text-hit]').click();
    await expect(editor).toBeVisible();
    await fillEditor(editor, '');
    await editor.press('Enter');
    await expect(screenLines).toHaveCount(0);

    // UNDO restores the deleted line.
    await page.locator('[data-testid="undo"]').click();
    await expect(screenLines).toHaveCount(1);
    await expect(screenLines.first()).toHaveText('Verse');
    // The print DOM tracks the same state.
    await expect(
      page.locator('[data-testid="print-score"] [data-text-line]'),
    ).toHaveCount(1);
  });

  test('the menu rows gate on a measure-anchored line (the §18e first-wins target)', async ({
    page,
  }) => {
    await openEditor(page);

    // GIVEN the measure menu over m1 (no text line anchored there):
    const hit = page.locator('.canvas-zone [data-measure-hit="1"]');
    const box = await hit.boundingBox();
    if (box === null) {
      throw new Error('unreachable');
    }
    await hit.click({
      button: 'right',
      position: { x: box.width * (11.5 / 16), y: box.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    // The text rows ride the Text ▸ family (owner rework — the rows
    // live ONE level deep).
    await menu.locator('button', { hasText: 'Text ▸' }).click();

    // THEN the insert row is live and the edit/remove rows state
    // their condition (FR-12.8.2 wording).
    await expect(menu.locator('[data-action="text-insert"]')).toBeEnabled();
    await expect(menu.locator('[data-action="text-edit"]')).toBeDisabled();
    await expect(menu.locator('[data-action="text-remove"]')).toContainText(
      'Remove text line',
    );

    // The rows go live once a line is anchored at the measure:
    await menu.locator('[data-action="text-insert"]').click();
    const editor = page.locator('[data-testid="text-line-editor"]');
    await fillEditor(editor, 'Chorus');
    await editor.press('Enter');

    await hit.click({
      button: 'right',
      position: { x: box.width * (11.5 / 16), y: box.height * 0.5 },
    });
    await expect(menu).toBeVisible();
    await menu.locator('button', { hasText: 'Text ▸' }).click();
    await expect(menu.locator('[data-action="text-edit"]')).toBeEnabled();
    await expect(menu.locator('[data-action="text-remove"]')).toBeEnabled();
  });

  test('blur COMMITS: an uncommitted draft rides a click-away on the canvas (the pinned judgment call)', async ({
    page,
  }) => {
    await openEditor(page);

    // GIVEN an open session holding an uncommitted draft (insert
    // opens the editor on a fresh line — no Enter yet):
    await rightClickMeasureAndAct(page, 1, 'Text ▸', 'text-insert');
    const editor = page.locator('[data-testid="text-line-editor"]');
    await expect(editor).toBeVisible();
    await fillEditor(editor, 'Blur commit');

    // WHEN focus leaves the editor through a canvas click elsewhere
    // (a note glyph in m0 — selection-only, no document mutation):
    await page
      .locator('.canvas-zone [data-testid="score-svg"] [data-note]')
      .first()
      .click();

    // THEN the draft committed (blur COMMITS — losing typed work to
    // an accidental click-away is worse than committing) and the
    // session ended (the textarea unmounted):
    await expect(editor).toHaveCount(0);
    await expect(page.locator('.canvas-zone [data-text-line] text')).toHaveText(
      'Blur commit',
    );
  });
});
