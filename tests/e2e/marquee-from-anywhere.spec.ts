/**
 * Marquee-from-anywhere lane e2e pins (default suite — `npm run
 * preview`, the prod build per playwright.config.ts).
 *
 * The owner report (verbatim): "works okay, but you have to have a
 * note to start the rectangle with which makes it a little awkward.
 * Can we make it so that you can draw the box from anywhere on the
 * canvas and it'll highlight the notes within the box rather than
 * having to have an existing note as a starting point?"
 *
 * The arming matrix moved to usePointerDrag's armedModeFor: EVERY
 * non-glyph landing arms the marquee (empty cell — unchanged;
 * covered cell + outside — new), the glyph row untouched. These pins
 * walk the NEW landings as real gestures and the PRESERVED click
 * semantics of the same landings (the shared threshold decides —
 * sub-threshold releases keep today's click per landing):
 *  - a drag from the TOP MARGIN (above the staff band, inside the
 *    canvas) across a 3-note group selects all three — the rect
 *    witnesses the gesture mid-drag — and REPLACES any prior
 *    selection;
 *  - a drag from a canvas-SIDE margin (the header gutter) likewise;
 *  - a drag starting on a COVERED cell (off the glyph — the OWNER
 *    ITEM 1 targeting surface, which used to stay a plain click)
 *    marquees too (the new cell's e2e witness);
 *  - an outside-band CLICK (sub-threshold) still does TODAY's thing:
 *    the documented deselect (the multi-note-selection.spec ruler-
 *    strip pin's cousin — that one lands on the wrapper outside the
 *    score svg and never arms at all);
 *  - a covered-cell CLICK (sub-threshold) still TARGETS (the cursor
 *    lands — the OWNER ITEM 1 semantics, unchanged by arming).
 *
 * The arming source itself (every landing × modifier posture) is
 * unit-pinned at the source in usePointerDrag.test.ts (mutation-
 * proof); the text-line consumer's first-wins exclusion (the
 * conflict audit — pointer capture retargets the trailing click, so
 * arming on a text line would kill P5.12 click-to-edit) is pinned by
 * text-sections.spec.ts's click-edit walk, re-walked unchanged.
 *
 * Determinism rides the seed song: m0 carries four quarters on
 * strings 5/4/3/2 (the 3-note group: n0..n2, the exclusion witness:
 * n3), m1 two quarters + an empty half, m2 a half + a half. All
 * coordinates derive from bounding boxes — zoom-independent. No FR
 * identifiers appear in assertions or comments that mirror
 * user-visible strings.
 */

import { expect, test } from '@playwright/test';
import { GLYPH_HIT_HALF_PX } from '../../src/app/edit/interaction';

const CANVAS_NOTE = '.canvas-zone [data-note=';
const OVERLAY_NOTE = '[data-overlay-note=';
const OVERLAY_RECTS = '.canvas-zone [data-overlay-note]';
const MARQUEE_RECT = '[data-testid="marquee-rect"]';
const SCORE_SVG = '.canvas-zone [data-testid="score-svg"]';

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

/** The score svg's box (the canvas the arming now covers end to end). */
async function scoreBox(page: Page) {
  const box = await page.locator(SCORE_SVG).boundingBox();
  if (box === null) {
    throw new Error('the score svg produced no bounding box');
  }
  return box;
}

/** Center x of a glyph box (the fret number centers on the onset). */
function centerX(box: { x: number; width: number }): number {
  return box.x + box.width / 2;
}

/** The top-margin arming point: halfway between the score svg's top
 *  edge and the staff band's top — inside the canvas, ABOVE every
 *  staff band (resolveCanvasTarget: outside). Box-derived, so the
 *  pin survives any zoom/viewport retune. */
async function topMarginPoint(page: Page, x: number) {
  const svg = await scoreBox(page);
  const band = await hitBox(page, 0);
  return { x, y: (svg.y + band.y) / 2 };
}

test.describe('marquee from anywhere on the canvas (owner report)', () => {
  test('a drag from the TOP MARGIN (above the staff) across a 3-note group selects all three, REPLACING any prior selection', async ({
    page,
  }) => {
    // GIVEN a prior selection OUTSIDE the target group (a plain
    // click on m2n0 — the replacement witness: the marquee must NOT
    // union it):
    await openEditor(page);
    await page.locator(`${CANVAS_NOTE}"m2n0"]`).click();
    await expect(page.locator(`${CANVAS_NOTE}"m2n0"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );

    // AND the group's geometry: m0's four quarters (the group is
    // n0..n2; n3 is the exclusion witness just past the rect's right
    // edge — the midpoint of n2/n3's onset columns, 8px of glyph-box
    // clearance each side at GLYPH_HIT_HALF_PX = 8):
    const first = await glyphBox(page, 'm0n0');
    const third = await glyphBox(page, 'm0n2');
    const fourth = await glyphBox(page, 'm0n3');
    const band = await hitBox(page, 0);
    const rightEdge = (centerX(third) + centerX(fourth)) / 2;

    // WHEN the pointer presses the TOP MARGIN — above the staff
    // band, inside the canvas (the from-anywhere ruling: the
    // rectangle needs no note, no empty cell, no staff band — just
    // the canvas) — and sweeps down across the group, stopping short
    // of m0n3:
    const start = await topMarginPoint(page, centerX(first));
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(rightEdge, band.y + band.height * 0.9, {
      steps: 8,
    });

    // THEN the rect rides the gesture from the arming point (the
    // owner's visual pin, mid-drag — the paint keys off the live
    // rect state, never off what armed the gesture):
    await expect(page.locator(MARQUEE_RECT)).toBeVisible();
    await page.mouse.up();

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
    // it (the commit semantics are unchanged by the arming lane):
    await expect(page.locator(`${CANVAS_NOTE}"m2n0"]`)).not.toHaveAttribute(
      'data-selected',
      'true',
    );

    // AND the rect is gone with the drag:
    await expect(page.locator(MARQUEE_RECT)).toHaveCount(0);
  });

  test('a drag from a canvas-SIDE margin (the header gutter) across the group selects all three', async ({
    page,
  }) => {
    // GIVEN the group's geometry and the gutter: the score svg's
    // left edge through the first measure's left edge (the header
    // gutter — canvas-side margin, OUTSIDE every measure box):
    await openEditor(page);
    const svg = await scoreBox(page);
    const band = await hitBox(page, 0);
    const third = await glyphBox(page, 'm0n2');
    const fourth = await glyphBox(page, 'm0n3');
    const gutterMidX = (svg.x + band.x) / 2;
    const rightEdge = (centerX(third) + centerX(fourth)) / 2;

    // WHEN the pointer presses the gutter at the staff band's top
    // (the side margin — resolveCanvasTarget: outside, x past every
    // measure) and sweeps right across the group, stopping short of
    // m0n3:
    await page.mouse.move(gutterMidX, band.y + 4);
    await page.mouse.down();
    await page.mouse.move(rightEdge, band.y + band.height * 0.9, {
      steps: 8,
    });

    // THEN the rect rides the gesture (mid-drag witness):
    await expect(page.locator(MARQUEE_RECT)).toBeVisible();
    await page.mouse.up();

    // THEN exactly the 3-note group is selected (the head + the two
    // overlay members; nothing else joined):
    await expect(page.locator(`${CANVAS_NOTE}"m0n0"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.locator(`${OVERLAY_NOTE}"m0n1"]`)).toBeVisible();
    await expect(page.locator(`${OVERLAY_NOTE}"m0n2"]`)).toBeVisible();
    await expect(page.locator(OVERLAY_RECTS)).toHaveCount(2);
    await expect(page.locator(`${CANVAS_NOTE}"m0n3"]`)).not.toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.locator(MARQUEE_RECT)).toHaveCount(0);
  });

  test('a drag starting on a COVERED cell (off the glyph) marquees — the plain-click landing now arms', async ({
    page,
  }) => {
    // GIVEN m0's covered cells: the onset midpoint of n2/n3 (slot 10
    // territory — 2 slots clear of BOTH glyph boxes, the span covers
    // it: a covered cell, the landing that used to stay a plain
    // click) at the staff band's top, and the release left of the
    // first measure (the rect sweeps the WHOLE group leftward):
    await openEditor(page);
    const third = await glyphBox(page, 'm0n2');
    const fourth = await glyphBox(page, 'm0n3');
    const band = await hitBox(page, 0);
    // The n2/n3 onset midpoint (slot 10): box-derived, 2 slots from
    // each glyph's center — off both glyph hit boxes at any zoom.
    const coveredX = (centerX(third) + centerX(fourth)) / 2;
    // Sanity: the start is genuinely OFF both glyph boxes (the
    // covered-cell landing, not a glyph one):
    // Review round 75d4b92: DERIVED, not mirrored — the constant moves
    // in interaction.ts and this witness follows.
    const glyphHalf = GLYPH_HIT_HALF_PX;
    expect(Math.abs(coveredX - centerX(third))).toBeGreaterThan(glyphHalf);
    expect(Math.abs(coveredX - centerX(fourth))).toBeGreaterThan(glyphHalf);

    // WHEN the pointer presses the covered cell and sweeps LEFT past
    // the first measure:
    await page.mouse.move(coveredX, band.y + 2);
    await page.mouse.down();
    await page.mouse.move(band.x - 5, band.y + band.height * 0.9, {
      steps: 8,
    });

    // THEN the rect rides the gesture (the covered-cell arming —
    // the new cell's e2e witness, mid-drag):
    await expect(page.locator(MARQUEE_RECT)).toBeVisible();
    await page.mouse.up();

    // THEN the rect (from the covered cell leftward across the whole
    // measure) selected the 3-note group:
    await expect(page.locator(`${CANVAS_NOTE}"m0n0"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.locator(`${OVERLAY_NOTE}"m0n1"]`)).toBeVisible();
    await expect(page.locator(`${OVERLAY_NOTE}"m0n2"]`)).toBeVisible();
    await expect(page.locator(OVERLAY_RECTS)).toHaveCount(2);
    await expect(page.locator(`${CANVAS_NOTE}"m0n3"]`)).not.toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.locator(MARQUEE_RECT)).toHaveCount(0);
  });

  test("an outside-band CLICK (sub-threshold) still DESELECTS — today's semantics, preserved", async ({
    page,
  }) => {
    // GIVEN a selection (m0n0 — the head):
    await openEditor(page);
    await page.locator(`${CANVAS_NOTE}"m0n0"]`).click();
    await expect(page.locator(`${CANVAS_NOTE}"m0n0"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );

    // WHEN the pointer CLICKS the top margin (sub-threshold — the
    // armed marquee never activates; the click path owns the
    // gesture). The landing now ARMS (the from-anywhere ruling) but
    // the threshold family is shared and untouched — the click
    // semantics must not drift:
    const start = await topMarginPoint(page, (await scoreBox(page)).x + 40);
    await page.mouse.click(start.x, start.y);

    // THEN the selection is cleared — the documented outside click
    // (the ruler-strip deselect pin's cousin in
    // multi-note-selection.spec.ts):
    await expect(page.locator(`${CANVAS_NOTE}"m0n0"]`)).not.toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.locator(OVERLAY_RECTS)).toHaveCount(0);
    // AND no rect stranded:
    await expect(page.locator(MARQUEE_RECT)).toHaveCount(0);
  });

  test('a covered-cell CLICK (sub-threshold) still TARGETS — the cursor lands, OWNER ITEM 1 semantics preserved', async ({
    page,
  }) => {
    // GIVEN a covered cell off the glyph: m0n0's span, 15px right of
    // its onset center (the glyph box is ±8px — the point is OFF the
    // glyph, inside the quarter's span: a covered cell):
    await openEditor(page);
    const first = await glyphBox(page, 'm0n0');
    const coveredX = centerX(first) + 15;
    const coveredY = first.y + first.height / 2;

    // WHEN the pointer CLICKS it (sub-threshold — the armed marquee
    // never activates),
    await page.mouse.click(coveredX, coveredY);

    // THEN the click still TARGETS: the edit cursor lands on the
    // cell (the OWNER ITEM 1 semantics — clicking is targeting, not
    // creating; arming changed the gesture's POTENTIAL, not the
    // sub-threshold release's outcome):
    await expect(page.locator('[data-testid="edit-cursor"]')).toBeVisible();
    await expect(page.locator(MARQUEE_RECT)).toHaveCount(0);
  });
});
