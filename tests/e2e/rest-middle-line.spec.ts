import { middleStringLineIndex } from '../../src/core/layout/metrics';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * OWNER v4 REPORT PIN (rest glyphs): "a whole note rest should be
 * below the middle string line and a 1/2 note rest should be above
 * the middle string line. I think the alignment is off on those two."
 *
 * The anchor lives at the SystemView call site (restAnchorY = the
 * middle string line derived from the staff's string lines), not in
 * the glyph math — so the pin is RENDER-LEVEL: the bar's ink must
 * touch the middle string line in the painted SVG, whole hanging
 * below it / half sitting above it.
 *
 * Two recorded mirrors of the app's own rules, read off the PAINTED
 * geometry only (no second formula for the glyph math):
 *  - the middle line: odd line counts the exact middle; even counts
 *    the LOWER of the two middle lines (y-down) — SystemView's
 *    recorded choice. Read off the rendered line boxes (page space —
 *    the bar pin compares against boundingBox()), + half the 1px
 *    stroke to land on the line's center. The seed song breaks into
 *    SEVERAL systems, so the group is the one whose lines overlap
 *    the measure's own vertical band, never `.first()`.
 *  - the bar: the rest whose path ink is ~barHeight tall (7.2px at
 *    the default unit) — the decomposition's head rest, identified
 *    by silhouette so the pin does not gamble on column arithmetic.
 * Onset-column alignment stays pinned in editor.spec.ts (the v3
 * contract); this file pins the ANCHOR only.
 *
 * The owner-semantics lane (rest-within-rest truncation) rides the
 * SAME silhouette vocabulary: the owner's flow (a whole rest at beat
 * 1, then a rest at beat 3) proves the truncated whole RE-RENDERS as
 * a half bar — the image adjusts with the recomputed duration.
 */

const MIDDLE_TOLERANCE_PX = 0.6;
const BAR_INK_PX = 10;

async function middleStringLineYForMeasure(
  page: Page,
  measureIndex: number,
): Promise<number> {
  const measureBox = await page
    .locator(`.canvas-zone [data-measure="${measureIndex}"]`)
    .boundingBox();
  if (measureBox === null) {
    throw new Error('unreachable: measure without a box');
  }
  const groups = page.locator('.canvas-zone g.string-lines');
  const groupCount = await groups.count();
  for (let g = 0; g < groupCount; g += 1) {
    const lines = groups.nth(g).locator('line');
    const count = await lines.count();
    if (count < 2) {
      continue;
    }
    const first = await lines.nth(0).boundingBox();
    const last = await lines.nth(count - 1).boundingBox();
    if (first === null || last === null) {
      continue;
    }
    const overlaps =
      first.y - 2 <= measureBox.y + measureBox.height &&
      last.y + 2 >= measureBox.y;
    if (!overlaps) {
      continue;
    }
    // Single-source index rule (review round): the e2e used to MIRROR
    // the formula and would false-green if SystemView's rule ever
    // moved; both ride middleStringLineIndex now.
    const middleIndex = middleStringLineIndex(count);
    const middleBox = await lines.nth(middleIndex).boundingBox();
    if (middleBox === null) {
      throw new Error('unreachable: middle line without a box');
    }
    return middleBox.y + 0.5;
  }
  throw new Error(
    'unreachable: no string-line group overlaps the measure band',
  );
}

async function barInkBox(
  page: Page,
  measureIndex: number,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const rests = page.locator(
    `.canvas-zone [data-measure="${measureIndex}"] .rest`,
  );
  const count = await rests.count();
  let bar: { x: number; y: number; width: number; height: number } | null =
    null;
  for (let i = 0; i < count; i += 1) {
    const box = await rests.nth(i).locator('path').first().boundingBox();
    if (box !== null && box.height < BAR_INK_PX) {
      expect(bar, 'one bar in the rest run').toBeNull();
      bar = box;
    }
  }
  if (bar === null) {
    throw new Error('unreachable: no bar in the rest run');
  }
  return bar;
}

/** EVERY rest's ink box in a measure (the owner-semantics lane: a
 *  truncated run can carry SEVERAL bars — barInkBox's single-bar
 *  contract does not fit it). */
async function restInkBoxes(
  page: Page,
  measureIndex: number,
): Promise<{ x: number; y: number; width: number; height: number }[]> {
  const rests = page.locator(
    `.canvas-zone [data-measure="${measureIndex}"] .rest`,
  );
  const count = await rests.count();
  const boxes: { x: number; y: number; width: number; height: number }[] = [];
  for (let i = 0; i < count; i += 1) {
    const box = await rests.nth(i).locator('path').first().boundingBox();
    if (box === null) {
      throw new Error('unreachable: rest without a box');
    }
    boxes.push(box);
  }
  return boxes;
}

async function insertRestAtColumn(
  page: Page,
  measureIndex: number,
  column: number,
): Promise<void> {
  const measureHit = page.locator(
    `.canvas-zone [data-measure-hit="${measureIndex}"]`,
  );
  const hitBox = await measureHit.boundingBox();
  if (hitBox === null) {
    throw new Error('unreachable');
  }
  const slotWidth = hitBox.width / 16;
  await measureHit.click({
    button: 'right',
    position: { x: slotWidth / 2 + column * slotWidth, y: hitBox.height * 0.5 },
  });
  const menu = page.locator('[data-testid="context-menu"]');
  await expect(menu).toBeVisible();
  await menu.locator('[data-action="insert-rest"]').click();
}

test.describe('rest bar anchors (owner v4 report — middle string line)', () => {
  test('the whole rest bar hangs BELOW the middle string line (bar top on the line)', async ({
    page,
  }) => {
    // Column 0 of an empty 4/4 measure = a 16-slot span = ONE whole
    // rest (the decomposition's greedy largest-first head).
    await page.goto('/#/');
    await expect(page.locator('.canvas-zone')).toBeVisible();
    await insertRestAtColumn(page, 4, 0);
    const middleY = await middleStringLineYForMeasure(page, 4);
    const bar = await barInkBox(page, 4);
    // Bar TOP edge sits ON the middle line; the bar body hangs below
    // it (a 0.36u bar at the default 20px unit = 7.2px of ink under
    // the line).
    expect(Math.abs(bar.y - middleY)).toBeLessThanOrEqual(MIDDLE_TOLERANCE_PX);
    expect(bar.y + bar.height).toBeGreaterThan(middleY + 4);
  });

  test('the half rest bar sits ABOVE the middle string line (bar bottom on the line)', async ({
    page,
  }) => {
    // Column 8 of an empty 4/4 measure decomposes greedy-largest-first
    // around the 8-slot mark; whichever run lands there, its HEAD bar
    // is the half rest — the pin is the anchor, not the column
    // arithmetic (that is editor.spec's onset pin's job).
    await page.goto('/#/');
    await expect(page.locator('.canvas-zone')).toBeVisible();
    await insertRestAtColumn(page, 4, 8);
    const middleY = await middleStringLineYForMeasure(page, 4);
    const bar = await barInkBox(page, 4);
    // Bar BOTTOM edge sits ON the middle line; the bar body sits
    // above it.
    expect(Math.abs(bar.y + bar.height - middleY)).toBeLessThanOrEqual(
      MIDDLE_TOLERANCE_PX,
    );
    expect(bar.y).toBeLessThan(middleY - 4);
  });

  // Disclosure (review round): the straddle pin below pins a
  // RELATIONSHIP (both bars meet one line), not WHICH line — moving
  // both bars together keeps it green. The line-contact pins above
  // are what bite an anchor regression.
  test('the bar pair straddles ONE line: whole top and half bottom share the anchor', async ({
    page,
  }) => {
    // The owner's sentence is a PAIR relationship ("below ... / above
    // ... the middle string line"): the whole bar's TOP and the half
    // bar's BOTTOM must land on the SAME line. Pinned as a mutual
    // comparison across two runs (column 0 = whole, column 8 = a run
    // whose head is the half bar — the columns are empirical inputs,
    // the anchor is the pin; onset alignment stays editor.spec's).
    await page.goto('/#/');
    await expect(page.locator('.canvas-zone')).toBeVisible();
    await insertRestAtColumn(page, 4, 0);
    const wholeBar = await barInkBox(page, 4);
    // A SECOND PAGE, not a second goto: the store auto-saves to
    // IndexedDB, so a re-goto in the same context restores the first
    // run's rest and the second insert would hit an occupied measure.
    const secondPage = await page.context().newPage();
    await secondPage.goto('/#/');
    await expect(secondPage.locator('.canvas-zone')).toBeVisible();
    await insertRestAtColumn(secondPage, 4, 8);
    const halfBar = await barInkBox(secondPage, 4);
    await secondPage.close();
    expect(
      Math.abs(wholeBar.y - (halfBar.y + halfBar.height)),
    ).toBeLessThanOrEqual(MIDDLE_TOLERANCE_PX);
    // And the pair straddles it: whole ink below the shared line, half
    // ink above.
    expect(wholeBar.y + wholeBar.height).toBeGreaterThan(halfBar.y);
    expect(halfBar.y + halfBar.height).toBeLessThan(
      wholeBar.y + wholeBar.height,
    );
  });

  // OWNER SEMANTICS REPORT PIN (verbatim): "one more fix, the way
  // rests are applied seems like they follow a much earlier version of
  // our cell processing. If I add a whole rest at the first beat of a
  // 4/4 measure then I cannot add another rest within that measure. If
  // we follow the notes logic then I should be able to add a rest
  // anywhere else and it would recalculate the rest length (and need
  // to adjust the image) based on the music as written." The covering
  // rest truncates like a covering note — and the IMAGE adjusts with
  // it: the truncated whole re-renders as a HALF bar (anchor ABOVE the
  // middle line, not below) beside the new half. The silhouette
  // vocabulary is the anchor's own: a whole bar's TOP rides the line
  // (ink below), a half bar's BOTTOM rides it (ink above).
  test('the owner rest-within-rest flow: whole rest at beat 1 + rest at beat 3 reads HALF + HALF; undo restores the whole', async ({
    page,
  }) => {
    await page.goto('/#/');
    await expect(page.locator('.canvas-zone')).toBeVisible();

    // Beat 1 (column 0) of the empty 4/4 measure m4: ONE whole rest —
    // the bar hangs BELOW the middle string line.
    await insertRestAtColumn(page, 4, 0);
    const middleY = await middleStringLineYForMeasure(page, 4);
    let bars = await restInkBoxes(page, 4);
    expect(bars).toHaveLength(1);
    expect(Math.abs(bars[0].y - middleY)).toBeLessThanOrEqual(
      MIDDLE_TOLERANCE_PX,
    );

    // Beat 3 (column 8): the row ENABLES over the rest-covered cell
    // (the gate and the action read the SAME planner — the pre-fix
    // 'rest-at-cell' refusal is dead), and the insert TRUNCATES: the
    // covering whole rest recalculates its length (width 8 - 0 = an
    // exact half) and the new rest fills [8, 16) as a half.
    // Click vocabulary, RE-DERIVED under the region origin: fraction
    // (8 + 0.5)/16 lands at drawn region 8's CENTRE (v = 8.5 — the
    // region-floor mapping's robust interior, a full half slot from
    // both region boundaries). This is the SAME coordinate the
    // insertRestAtColumn helper rides (slotWidth/2 + 8*slotWidth —
    // the tick, which is each region's centre under the new origin);
    // the pin keeps the manual click only to assert the row's
    // ENABLED state before the action. The pre-fix story is retired:
    // the tick-grid origin made this coordinate a floor BOUNDARY
    // (v = 8.0 — the debug probe measured the dust landing at 7 — a
    // truncation at 7 decomposes differently: dotted-quarter + half
    // + sixteenth), which is why the pin once rode fraction 9/16
    // (the tick-grid column's centre) instead. Under region-floor
    // 9/16 is the boundary between drawn regions 8 and 9 — it
    // floors to 9, not 8.
    const measureHit = page.locator('.canvas-zone [data-measure-hit="4"]');
    const hitBox = await measureHit.boundingBox();
    if (hitBox === null) {
      throw new Error('unreachable');
    }
    await measureHit.click({
      button: 'right',
      position: { x: hitBox.width * (8.5 / 16), y: hitBox.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    const row = menu.locator('[data-action="insert-rest"]');
    await expect(row).toBeEnabled();
    await row.click();

    // TWO rest glyphs — and BOTH are half bars: the bottom edge sits
    // ON the middle line with the ink ABOVE it. The whole bar's
    // silhouette (top on the line, ink below) is GONE — the truncated
    // whole DID become the half (the image adjusted with the
    // recomputed duration), and the new rest landed as its own half.
    bars = await restInkBoxes(page, 4);
    expect(bars).toHaveLength(2);
    for (const bar of bars) {
      expect(Math.abs(bar.y + bar.height - middleY)).toBeLessThanOrEqual(
        MIDDLE_TOLERANCE_PX,
      );
      expect(bar.y).toBeLessThan(middleY - 4);
    }

    // ONE undo restores the whole rest byte-exact (the command
    // snapshots the pre-edit sequence wholesale): the bar is back to
    // hanging BELOW the middle line.
    await page.locator('[data-testid="undo"]').click();
    bars = await restInkBoxes(page, 4);
    expect(bars).toHaveLength(1);
    expect(Math.abs(bars[0].y - middleY)).toBeLessThanOrEqual(
      MIDDLE_TOLERANCE_PX,
    );
    expect(bars[0].y + bars[0].height).toBeGreaterThan(middleY + 4);
  });
});
