/**
 * OWNER BUG REPORT PIN (rest selection chrome — specs/screenshots/
 * rest_error.png, verbatim: "I don't think the highlight bar is
 * needed for a rest."): his measure carries TWO half rests; clicking
 * the SECOND one highlighted in orange the timing that rest covers
 * ("which is not needed"), and clicking anywhere inside that
 * highlight (e.g. beat 4) "selects the box at the bottom of the
 * rest" — the stray outlined square below the staff.
 *
 * The lane's three kills, each pinned here at the painted DOM:
 *  - the renderer's span-wide note-highlight band over a rest's
 *    covered timing is GONE (SystemView's rest branch no longer
 *    paints it);
 *  - the covering-SELECTION predicate excludes rests (interaction.ts
 *    cell path): a cell in a rest's span is a plain cell — the
 *    covering rest is never addressed by a span click;
 *  - the stray square died at its SOURCE: the cursor sync parked the
 *    marker on a rest's STORED string (0 — the display bottom line,
 *    because a rest spans every string); both rest consumers (the
 *    click fast path, the drag arm) now land it on the pointer's
 *    row, so no box ever appears below the staff.
 *
 * Column math (the e2e house rule, RE-DERIVED under the region
 * origin, shared with editor.spec): measure.width = 16 slots and
 * the drawn cell-family box for slot k spans [box.x + k·slotWidth,
 * box.x + (k + 1)·slotWidth), so region k's CENTRE is
 * hitBox.x + slotWidth * (k + 0.5) — v = k + 0.5 region units, the
 * region-floor mapping's robust interior. (The pre-fix house rule
 * said (k + 1): the tick-grid column's centre — which is the
 * BOUNDARY between drawn regions k and k+1 under the origin fix,
 * the owner's half-cell root cause.)
 */

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/** The painted staff lines' vertical bounds (page px) of the
 *  string-line group overlapping the measure — the band a marker
 *  may NEVER leave (the owner's square lived below it). */
async function staffLineBoundsForMeasure(
  page: Page,
  measureIndex: number,
): Promise<{ firstY: number; lastY: number }> {
  const measureBox = await page
    .locator(`.canvas-zone [data-measure="${measureIndex}"]`)
    .boundingBox();
  if (measureBox === null) {
    throw new Error('unreachable: measure without a box');
  }
  const groups = page.locator('.canvas-zone g.string-lines');
  for (let g = 0; g < (await groups.count()); g += 1) {
    const lines = groups.nth(g).locator('line');
    if ((await lines.count()) < 2) {
      continue;
    }
    const first = await lines.nth(0).boundingBox();
    const last = await lines.nth((await lines.count()) - 1).boundingBox();
    if (first === null || last === null) {
      continue;
    }
    const overlaps =
      first.y - 2 <= measureBox.y + measureBox.height &&
      last.y + 2 >= measureBox.y;
    if (overlaps) {
      return { firstY: first.y, lastY: last.y };
    }
  }
  throw new Error('unreachable: no string-line group overlaps the measure');
}

/** Build the owner's shape on the empty m4: a rest at column 0
 *  fills the measure as ONE whole rest; a second rest at column 8
 *  truncates it to a half and the freed span lands a second half
 *  (store-level: insertRestAt(4, 0) then insertRestAt(4, 8)). */
async function twoHalfRestsInM4(page: Page): Promise<void> {
  const hitBox = await page
    .locator('.canvas-zone [data-measure-hit="4"]')
    .boundingBox();
  if (hitBox === null) {
    throw new Error('unreachable');
  }
  const slotWidth = hitBox.width / 16;
  for (const column of [0, 8]) {
    await page.locator('.canvas-zone [data-measure-hit="4"]').click({
      button: 'right',
      position: { x: slotWidth * (column + 0.5), y: hitBox.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-rest"]').click();
  }
}

async function openEditor(page: Page): Promise<void> {
  await page.goto('/#/');
  await expect(page.locator('.canvas-zone')).toBeVisible();
}

test.describe('rest selection chrome (owner bug report — rest_error.png)', () => {
  test('clicking the second of two half rests selects it with NO span band (the highlight bar is gone)', async ({
    page,
  }) => {
    await openEditor(page);
    await twoHalfRestsInM4(page);
    // The shape: two half rests (m4n0 + m4n1).
    await expect(
      page.locator('.canvas-zone [data-measure="4"] .rest'),
    ).toHaveCount(2);

    // WHEN the owner clicks the SECOND rest's ink ...
    await page.locator('.canvas-zone [data-note="m4n1"] path').first().click();

    // THEN the rest is selected (the state marker stands — the
    // menu/keyboard paths read selection through the store ...
    await expect(
      page.locator('.canvas-zone [data-note="m4n1"]'),
    ).toHaveAttribute('data-selected', 'true');
    // ... BUT no span band paints over the covered timing: neither
    // inside the rest's own group, nor anywhere in the measure, nor
    // as a multi-selection overlay entry.
    await expect(
      page.locator('.canvas-zone [data-note="m4n1"] rect.note-highlight'),
    ).toHaveCount(0);
    await expect(
      page.locator('[data-measure="4"] rect.note-highlight'),
    ).toHaveCount(0);
    await expect(page.locator('[data-overlay-note="m4n1"]')).toHaveCount(0);
  });

  test('clicking beat 4 inside the rest span lands the cursor on the cell — NO below-staff square', async ({
    page,
  }) => {
    await openEditor(page);
    await twoHalfRestsInM4(page);
    // His flow: first click the second rest (the click that used to
    // paint the band), THEN click inside the covered timing.
    await page.locator('.canvas-zone [data-note="m4n1"] path').first().click();

    const hitBox = await page
      .locator('.canvas-zone [data-measure-hit="4"]')
      .boundingBox();
    if (hitBox === null) {
      throw new Error('unreachable');
    }
    const slotWidth = hitBox.width / 16;
    // Beat 4 of the measure = region 13's centre (measure.x +
    // 13.5·slotWidth — the pre-fix 14 was the tick-grid column's
    // centre = the boundary between drawn regions 13 and 14, which
    // the origin fix floors to 14 with dust deciding); y mid-staff —
    // inside the span the half rest covers (slots 8..16).
    const beat4X = hitBox.x + slotWidth * 13.5;
    const midY = hitBox.y + hitBox.height * 0.5;
    await page.mouse.click(beat4X, midY);

    // THEN no band paints anywhere in the measure ...
    await expect(
      page.locator('[data-measure="4"] rect.note-highlight'),
    ).toHaveCount(0);
    // ... and NO square below the staff: the only cell-family box
    // on the overlay is the cursor marker, and it sits ON the
    // clicked row inside the staff band (the owner's square lived
    // below the bottom line, centred on the rest's onset column).
    const bounds = await staffLineBoundsForMeasure(page, 4);
    const cursor = page.locator('[data-testid="edit-cursor"]');
    await expect(cursor).toBeVisible();
    const cursorBox = await cursor.boundingBox();
    if (cursorBox === null) {
      throw new Error('unreachable: cursor without a box');
    }
    expect(cursorBox.y).toBeGreaterThanOrEqual(bounds.firstY - 2);
    expect(cursorBox.y + cursorBox.height).toBeLessThanOrEqual(
      bounds.lastY + 2,
    );
    // ... the cursor lands ON the clicked cell: its centre rides
    // column 13, and the plain cell click cleared the single-note
    // selection (the arrow-landing semantics — a rest span is a
    // cell now, not a covering target).
    // The marker centres on the column's LEFT tick (house rule
    // from the drag-move lane): column 13's tick sits at
    // box.x + 13.5 slots (gridX = box.x + half a slot).
    expect(
      Math.abs(
        cursorBox.x + cursorBox.width / 2 - (hitBox.x + slotWidth * 13.5),
      ),
    ).toBeLessThan(slotWidth / 2);
    await expect(
      page.locator('.canvas-zone [data-note="m4n1"]'),
    ).not.toHaveAttribute('data-selected', 'true');
    // Belt and braces: no overlay rect of any family escapes the
    // staff band (the stray square's home).
    const overlayRects = page.locator('[data-testid="selection-overlay"] rect');
    for (let i = 0; i < (await overlayRects.count()); i += 1) {
      const box = await overlayRects.nth(i).boundingBox();
      if (box === null) {
        continue;
      }
      expect(box.y + box.height).toBeLessThanOrEqual(bounds.lastY + 2);
    }
  });

  test('ctrl+click inside a rest span does NOT select the covering rest (covering-selection excludes rests)', async ({
    page,
  }) => {
    await openEditor(page);
    await twoHalfRestsInM4(page);
    const hitBox = await page
      .locator('.canvas-zone [data-measure-hit="4"]')
      .boundingBox();
    if (hitBox === null) {
      throw new Error('unreachable');
    }
    const slotWidth = hitBox.width / 16;
    // Start from an EMPTY selection (review round): the build leaves
    // m4n1 selected (insert-rest selects what it inserts), and a
    // toggle pin that starts toggled-on passes under the mutation
    // too. A plain left click at the same region (13's centre —
    // inside the second rest's span 8..16) clears it under BOTH
    // mutants (cursorToCell), so the ctrl+click below is the only
    // gesture that can re-select anything.
    await page.mouse.click(
      hitBox.x + slotWidth * 13.5,
      hitBox.y + hitBox.height * 0.5,
    );
    // House rule: the modifier state rides REAL key events — the
    // mouse.click `modifiers` option never reaches the click event
    // (the dbg lane caught a silent ctrl-less click).
    await page.keyboard.down('Control');
    await page.mouse.click(
      hitBox.x + slotWidth * 13.5,
      hitBox.y + hitBox.height * 0.5,
    );
    await page.keyboard.up('Control');
    // The covering rest is NEVER addressed by a span click — with
    // or without modifiers (the predicate excludes rests entirely).
    await expect(
      page.locator('.canvas-zone [data-note="m4n1"]'),
    ).not.toHaveAttribute('data-selected', 'true');
    await expect(
      page.locator('.canvas-zone [data-note="m4n0"]'),
    ).not.toHaveAttribute('data-selected', 'true');
  });

  test('a ctrl+click inside a NOTE span still selects the covering note (the exclusion is rests-only)', async ({
    page,
  }) => {
    await openEditor(page);
    // Seed m2 = half + half: region 4's centre (measure.x +
    // 4.5·slotWidth — the pre-fix 5 was the tick-grid column's
    // centre = the boundary between regions 4 and 5) sits inside
    // the first note's span (slots 0..8), clear of its glyph box.
    const hitBox = await page
      .locator('.canvas-zone [data-measure-hit="2"]')
      .boundingBox();
    if (hitBox === null) {
      throw new Error('unreachable');
    }
    const slotWidth = hitBox.width / 16;
    await page.keyboard.down('Control');
    await page.mouse.click(
      hitBox.x + slotWidth * 4.5,
      hitBox.y + hitBox.height * 0.5,
    );
    await page.keyboard.up('Control');
    await expect(
      page.locator('.canvas-zone [data-note="m2n0"]'),
    ).toHaveAttribute('data-selected', 'true');
  });

  test('insert-rest truncation still works on a note-covered cell (9e80476 regression in the rest lane)', async ({
    page,
  }) => {
    await openEditor(page);
    // m2 region 4 (centre measure.x + 4.5·slotWidth) — INSIDE the
    // first half's span: the placement covering (planRestInsertion's
    // noteSpanCoversSlot) keeps counting, so the row enables and the
    // run truncates exactly like it did before the selection-side
    // exclusion.
    const hitBox = await page
      .locator('.canvas-zone [data-measure-hit="2"]')
      .boundingBox();
    if (hitBox === null) {
      throw new Error('unreachable');
    }
    const slotWidth = hitBox.width / 16;
    await page.locator('.canvas-zone [data-measure-hit="2"]').click({
      button: 'right',
      position: { x: slotWidth * 4.5, y: hitBox.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    const row = menu.locator('[data-action="insert-rest"]');
    await expect(row).toBeEnabled();
    await row.click();
    // The half at onset 0 truncates to a quarter and the rest run
    // fills [4, 8): ONE rest in the measure, the note survives.
    await expect(
      page.locator('.canvas-zone [data-measure="2"] .rest'),
    ).toHaveCount(1);
    await expect(page.locator('.canvas-zone [data-note="m2n0"]')).toBeVisible();
    await page.locator('[data-testid="undo"]').click();
    await expect(
      page.locator('.canvas-zone [data-measure="2"] .rest'),
    ).toHaveCount(0);
  });
});
