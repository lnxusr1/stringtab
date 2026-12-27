/**
 * Selection-gesture + group-menu lane e2e pins (default suite —
 * `npm run preview`, the prod build per playwright.config.ts).
 *
 * The owner report (verbatim): "When I want to select multiple notes
 * right now I have to click the first note and then hold SHIFT and
 * click the last note in my group. If I click and drag it just moves
 * the note I clicked. I still need to be able to move notes by
 * dragging them around but the select could be done via drawing a
 * rectangle that selects all the items within its boundaries and
 * then right-clicking any of the selected notes should give a
 * context menu for the note group (thinking specifically things like
 * copy/cut)."
 *
 * The pins the lane demands (specs/05 FR-3.2.1 + FR-12.8.2
 * amendments; the arming matrix itself is unit-pinned at the source
 * in usePointerDrag.test.ts):
 *  - shift+drag ON a glyph draws the marquee (the rect witnesses the
 *    live gesture) and its commit REPLACES the selection (the prior
 *    set is gone — the owner ruling);
 *  - a plain drag on a note still MOVES it (the P5.4 arming is
 *    unchanged — the move is the document change, not a snap-back);
 *  - shift+click still extends and ctrl+click still toggles (the
 *    click-selection gestures ride the sub-threshold path — the
 *    armed-but-inactive marquee never fires);
 *  - right-clicking a GROUP MEMBER opens the GROUP's menu: header
 *    "Note — 3 selected", rows "Cut 3 notes" / "Copy 3 notes" /
 *    "Delete 3 notes", the Paste row unchanged, the technique row
 *    gated (the store action is primary-only — the recorded
 *    verdict), and the selection SURVIVES the right-click.
 *
 * Determinism rides the seed song: m0 carries four quarters (the
 * 3-note group: n0..n2, the exclusion witness: n3), m1 carries two
 * quarters + an empty half (the move target), m2 carries a half +
 * half. No FR identifiers appear in assertions or comments that
 * mirror user-visible strings — the menu rows are addressed by their
 * data-action ids, as the user's clicks resolve them.
 */

import { expect, test } from '@playwright/test';

/** Locators are scoped to the canvas zone: the hidden PRINT score
 *  renders its own copy of every note id (the editor.spec.ts
 *  scoping precedent). */
const CANVAS_NOTE = '.canvas-zone [data-note=';
const MEASURE_NOTES = '.canvas-zone [data-measure=';
const OVERLAY_NOTE = '[data-overlay-note=';
const OVERLAY_RECTS = '.canvas-zone [data-overlay-note]';
const MARQUEE_RECT = '[data-testid="marquee-rect"]';
const MENU = '[data-testid="context-menu"]';

type Page = import('@playwright/test').Page;

async function openEditor(page: Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** A glyph's bounding box or a loud failure (the playback-start
 *  precedent — a missing box is a test error, not an expectation). */
async function glyphBox(page: Page, noteId: string) {
  const box = await page.locator(`${CANVAS_NOTE}"${noteId}"]`).boundingBox();
  if (box === null) {
    throw new Error(`note ${noteId} produced no bounding box`);
  }
  return box;
}

/** The measure-hit box (the staff band's stable surface). */
async function hitBox(page: Page, measureIndex: number) {
  const box = await page
    .locator(`.canvas-zone [data-measure-hit="${measureIndex}"]`)
    .boundingBox();
  if (box === null) {
    throw new Error(`measure ${measureIndex} produced no hit box`);
  }
  return box;
}

/** Center x of a glyph box (the fret number centers on the onset). */
function centerX(box: { x: number; width: number }): number {
  return box.x + box.width / 2;
}

test.describe('selection gesture + group menu (owner ruling)', () => {
  test('shift+drag across a 3-note group selects all three, REPLACING any prior selection', async ({
    page,
  }) => {
    // GIVEN a prior selection OUTSIDE the target group (ctrl+click
    // m2n0 — the replacement witness: the marquee must NOT union it):
    await openEditor(page);
    await page.locator(`${CANVAS_NOTE}"m2n0"]`).click();
    await expect(page.locator(`${CANVAS_NOTE}"m2n0"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );

    // AND the group's geometry: m0's four quarters (the group is
    // n0..n2; n3 is the exclusion witness just past the rect's right
    // edge — the midpoint of n2/n3's onset columns, 8px of glyph-box
    // clearance each side at GLYPH_HIT_HALF_PX = 8).
    const start = await glyphBox(page, 'm0n0');
    const third = await glyphBox(page, 'm0n2');
    const fourth = await glyphBox(page, 'm0n3');
    const band = await hitBox(page, 0);
    const rightEdge = (centerX(third) + centerX(fourth)) / 2;

    // WHEN the pointer presses m0n0's glyph WITH SHIFT held and
    // sweeps right/down across the group, stopping short of m0n3:
    await page.keyboard.down('Shift');
    await page.mouse.move(centerX(start), start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(rightEdge, band.y + band.height * 0.9, {
      steps: 8,
    });

    // THEN the rect rides the gesture — the live feedback paints for
    // the glyph-armed-shift gesture too (the rect is NOT gated on
    // the arming mode; the owner's visual pin, mid-drag):
    await expect(page.locator(MARQUEE_RECT)).toBeVisible();
    await page.mouse.up();
    await page.keyboard.up('Shift');

    // THEN exactly m0n0 + m0n1 + m0n2 are selected: the head keeps
    // data-selected and the other TWO ride the overlay:
    await expect(page.locator(`${CANVAS_NOTE}"m0n0"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.locator(`${OVERLAY_NOTE}"m0n1"]`)).toBeVisible();
    await expect(page.locator(`${OVERLAY_NOTE}"m0n2"]`)).toBeVisible();
    await expect(page.locator(OVERLAY_RECTS)).toHaveCount(2);

    // AND m0n3 was NOT caught (the rect stopped short of its glyph
    // box — the horizontal boundary did the work):
    await expect(page.locator(`${CANVAS_NOTE}"m0n3"]`)).not.toHaveAttribute(
      'data-selected',
      'true',
    );

    // AND the PRIOR selection (m2n0) is GONE — the marquee REPLACED
    // it (the owner ruling: "a marquee rectangle REPLACES the current
    // selection"; a union would have carried m2n0 as a THIRD overlay
    // rect):
    await expect(page.locator(`${CANVAS_NOTE}"m2n0"]`)).not.toHaveAttribute(
      'data-selected',
      'true',
    );

    // AND the rect is gone with the drag:
    await expect(page.locator(MARQUEE_RECT)).toHaveCount(0);
  });

  test('a plain drag on a note still MOVES it (the P5.4 glyph arming is unchanged)', async ({
    page,
  }) => {
    // GIVEN m0's first note (string 5, onset 0) and m1's empty half
    // (two quarters at onsets 0/4 — slots 8-15 bare; m0 and m1 share
    // system 1, so the drag stays on one staff row):
    await openEditor(page);
    const leader = await glyphBox(page, 'm0n0');
    const band = await hitBox(page, 1);
    const m1Leader = await glyphBox(page, 'm1n0');
    const m1Second = await glyphBox(page, 'm1n1');
    // One slot of m1's grid, derived from the two onsets (0 → 4);
    // the drop rides slot 8's CENTRE (the drawn-region origin
    // precedent — the centre is tick-exact, dust-proof).
    const slotWidth = (centerX(m1Second) - centerX(m1Leader)) / 4;
    const targetX = centerX(m1Leader) + 8 * slotWidth;

    // WHEN the pointer presses m0n0 BARE (no modifiers) and drops it
    // on m1's empty slot 8,
    await page.mouse.move(centerX(leader), leader.y + leader.height / 2);
    await page.mouse.down();
    await page.mouse.move(targetX, band.y + band.height / 2, { steps: 8 });

    // THEN no marquee rect ever appeared — the plain gesture is the
    // MOVE, checked MID-gesture while the pointer is still down:
    await expect(page.locator(MARQUEE_RECT)).toHaveCount(0);
    await page.mouse.up();

    // AND the note MOVED (the document changed, not a snap-back —
    // the drop target was empty): m0 dropped from four notes to
    // three, m1 gained the fourth:
    await expect(page.locator(`${MEASURE_NOTES}"0"] .note`)).toHaveCount(3);
    await expect(page.locator(`${MEASURE_NOTES}"1"] .note`)).toHaveCount(3);
  });

  test('shift+click still extends and ctrl+click still toggles (the click gestures ride the sub-threshold path)', async ({
    page,
  }) => {
    // GIVEN the anchor: a plain click on m1n0:
    await openEditor(page);
    await page.locator(`${CANVAS_NOTE}"m1n0"]`).click();

    // WHEN shift+click extends to m1n1 (a sub-threshold release —
    // the machine never activates the armed marquee, the click path
    // owns the gesture: the range extend survives the glyph arming),
    await page.locator(`${CANVAS_NOTE}"m1n1"]`).click({ modifiers: ['Shift'] });

    // THEN the range extends — two selected, one overlay rect:
    await expect(page.locator(`${CANVAS_NOTE}"m1n0"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.locator(`${OVERLAY_NOTE}"m1n1"]`)).toBeVisible();
    await expect(page.locator(OVERLAY_RECTS)).toHaveCount(1);

    // WHEN ctrl+click toggles m2n0 IN (the toggle gesture),
    await page
      .locator(`${CANVAS_NOTE}"m2n0"]`)
      .click({ modifiers: ['Control'] });

    // THEN three notes ride the selection (two overlay rects):
    await expect(page.locator(OVERLAY_RECTS)).toHaveCount(2);
    await expect(page.locator(`${OVERLAY_NOTE}"m2n0"]`)).toBeVisible();
  });

  test('right-clicking a GROUP MEMBER opens the group menu — header, counts, gated technique, selection kept', async ({
    page,
  }) => {
    // GIVEN a 3-note selection (click m0n0, shift+click m0n2 — the
    // range n0..n2; the head is m0n0, the right-click target m0n1 is
    // a MEMBER but NOT the head):
    await openEditor(page);
    await page.locator(`${CANVAS_NOTE}"m0n0"]`).click();
    await page.locator(`${CANVAS_NOTE}"m0n2"]`).click({ modifiers: ['Shift'] });
    await expect(page.locator(OVERLAY_RECTS)).toHaveCount(2);

    // WHEN a group member is right-clicked,
    await page.locator(`${CANVAS_NOTE}"m0n1"]`).click({ button: 'right' });

    // THEN the menu is the GROUP's — the header carries the size and
    // the clipboard/delete rows carry the counts:
    const menu = page.locator(MENU);
    await expect(menu).toBeVisible();
    await expect(menu.locator('[data-scope-header="note"]')).toHaveText(
      'Note — 3 selected',
    );
    await expect(
      menu.locator('[data-action="cut"][data-scope="note"]'),
    ).toContainText('Cut 3 notes');
    await expect(
      menu.locator('[data-action="copy"][data-scope="note"]'),
    ).toContainText('Copy 3 notes');
    await expect(
      menu.locator('[data-action="delete-note"][data-scope="note"]'),
    ).toContainText('Delete 3 notes');

    // AND the Paste row is UNCHANGED (the owner ruling: "one simple
    // 'Paste' is good enough"):
    await expect(menu.locator('[data-action="paste"]')).toContainText('Paste');

    // AND the technique row GATES with its condition title (the
    // store action is primary-only — the recorded verdict):
    const technique = menu.locator('[data-action="technique"]');
    await expect(technique).toBeDisabled();
    await expect(technique).toHaveAttribute(
      'title',
      'Techniques apply to one note at a time — select a single note',
    );

    // AND the right-click KEPT the selection — the group survives
    // the menu open (the overlay still carries the two non-head
    // members; a collapsing right-click would have emptied it):
    await expect(page.locator(OVERLAY_RECTS)).toHaveCount(2);
  });
});
