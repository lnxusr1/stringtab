/**
 * P5.1 multi-note selection e2e pins (default suite — `npm run
 * preview`, the prod build per playwright.config.ts).
 *
 * The pins the lane spec demands:
 *  - ctrl+click ADDS a second note and BOTH highlight (the head
 *    keeps the renderer's data-selected highlight; the second note
 *    rides the selection overlay — the render lane owns glyph
 *    painting, the overlay mirrors it);
 *  - shift+click EXTENDS the range from the anchor (onset-ordered,
 *    across measures);
 *  - a marquee drag on empty staff selects EXACTLY the enclosed
 *    notes;
 *  - delete removes every selected note in ONE undoable command;
 *  - play with a selection starts at the selection's HEAD (the
 *    contract the controller settles: loop region = the selection's
 *    measure span, start = the head note's onset — the unit pins in
 *    controller.test.ts hold the region side);
 *  - a drag starting ON a glyph never arms the marquee (the arming
 *    rule: only an EMPTY staff cell starts one);
 *  - the loop button's accessible name carries the ACTIVE region
 *    (bar-number span) and reverts to the generic name when the
 *    selection clears (P5.1 review round).
 *
 * The measuring instrument for the transport pins is the playhead
 * overlay (the playback-start.spec.ts precedent — no production test
 * hooks). Determinism rides the seed song: 5 measures × 2 s at
 * 120 BPM. NOTE: at the default viewport the measures WRAP across
 * systems (m0+m1 on system 1, m2+m3 on system 2 — m1 and m3 share
 * an x column), so the transport pin checks the playhead's system
 * ROW as well as its column.
 *
 * No FR identifiers appear in assertions or comments that mirror
 * user-visible strings — the transport controls are addressed by
 * their test ids, as the user's clicks resolve them.
 */

import { expect, test } from '@playwright/test';

const TRANSPORT_PLAY = '[data-testid="transport-play"]';
const TRANSPORT_STOP = '[data-testid="transport-stop"]';
const PLAYHEAD = '[data-testid="playhead"]';
/** Locators are scoped to the canvas zone: the hidden PRINT score
 *  renders its own copy of every note id (the editor.spec.ts
 *  scoping precedent). */
const CANVAS_NOTE = '.canvas-zone [data-note=';
const OVERLAY_NOTE = '[data-overlay-note=';
const OVERLAY_RECTS = '.canvas-zone [data-overlay-note]';

async function openEditor(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** A glyph's bounding box or a loud failure (the playback-start
 *  precedent — a missing box is a test error, not an expectation). */
async function glyphBox(page: import('@playwright/test').Page, noteId: string) {
  const box = await page.locator(`${CANVAS_NOTE}"${noteId}"]`).boundingBox();
  if (box === null) {
    throw new Error(`note ${noteId} produced no bounding box`);
  }
  return box;
}

test.describe('multi-note selection (P5.1)', () => {
  test('ctrl+click adds a second note and both highlight', async ({ page }) => {
    // GIVEN m0's first note selected by a plain click (the head —
    // the renderer paints its data-selected highlight):
    await openEditor(page);
    const first = page.locator(`${CANVAS_NOTE}"m0n0"]`);
    await first.click();
    await expect(first).toHaveAttribute('data-selected', 'true');

    // WHEN ctrl+click adds the neighbour (m0n1),
    await page
      .locator(`${CANVAS_NOTE}"m0n1"]`)
      .click({ modifiers: ['Control'] });

    // THEN BOTH highlight: the head keeps the renderer's highlight
    // AND the second note rides the selection overlay (the render
    // lane owns glyph painting — the overlay mirrors it; the e2e
    // pins the overlay's per-note identifier).
    await expect(first).toHaveAttribute('data-selected', 'true');
    await expect(page.locator(`${OVERLAY_NOTE}"m0n1"]`)).toBeVisible();
    // AND the overlay carries EXACTLY the extra note (nothing else
    // joined the selection):
    await expect(page.locator(OVERLAY_RECTS)).toHaveCount(1);
  });

  test('shift+click extends the range from the anchor across measures', async ({
    page,
  }) => {
    // GIVEN the anchor: a plain click on m1n0 (the selection's head):
    await openEditor(page);
    await page.locator(`${CANVAS_NOTE}"m1n0"]`).click();
    await expect(page.locator(`${CANVAS_NOTE}"m1n0"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );

    // WHEN shift+click extends to m2n1 (a DIFFERENT measure — the
    // range is onset-ordered and crosses the bar line),
    await page.locator(`${CANVAS_NOTE}"m2n1"]`).click({ modifiers: ['Shift'] });

    // THEN the range covers m1n0..m2n1: m1 (2 notes) + m2 (2 notes)
    // = 4 selected — the head keeps data-selected and the other
    // THREE ride the overlay.
    await expect(page.locator(`${CANVAS_NOTE}"m1n0"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.locator(OVERLAY_RECTS)).toHaveCount(3);
    await expect(page.locator(`${OVERLAY_NOTE}"m1n1"]`)).toBeVisible();
    await expect(page.locator(`${OVERLAY_NOTE}"m2n0"]`)).toBeVisible();
    await expect(page.locator(`${OVERLAY_NOTE}"m2n1"]`)).toBeVisible();
  });

  test('a marquee drag on empty staff selects exactly the enclosed notes', async ({
    page,
  }) => {
    // GIVEN m1's empty half (two quarters, then bare staff — the
    // seed's click-place target):
    await openEditor(page);
    const hit = page.locator('.canvas-zone [data-measure-hit="1"]');
    const hitBox = await hit.boundingBox();
    expect(hitBox).not.toBeNull();
    const firstGlyph = await glyphBox(page, 'm1n0');

    // WHEN a drag starts in the empty cells (right of both notes),
    // sweeps left across them and releases near the staff top (the
    // rect spans the full string band):
    await page.mouse.move(
      hitBox!.x + hitBox!.width * 0.75,
      hitBox!.y + hitBox!.height * 0.9,
    );
    await page.mouse.down();
    await page.mouse.move(firstGlyph.x - 5, hitBox!.y + 1, { steps: 8 });
    // The rect is live during the drag (the owner's visual pin):
    await expect(page.locator('[data-testid="marquee-rect"]')).toBeVisible();
    await page.mouse.up();

    // THEN exactly m1n0 + m1n1 are selected: the head keeps
    // data-selected, m1n1 rides the overlay, and NOTHING else joined
    // (the overlay carries exactly one rect — a too-wide rect would
    // have pulled m0's or m2's notes in).
    await expect(page.locator(`${CANVAS_NOTE}"m1n0"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.locator(`${OVERLAY_NOTE}"m1n1"]`)).toBeVisible();
    await expect(page.locator(OVERLAY_RECTS)).toHaveCount(1);
    // AND the rect is gone with the drag:
    await expect(page.locator('[data-testid="marquee-rect"]')).toHaveCount(0);
  });

  test('a drag starting ON a glyph never arms the marquee — it arms the MOVE (P5.4)', async ({
    page,
  }) => {
    // GIVEN m0's glyphs (the arming rule under test: a marquee drag
    // arms ONLY from an EMPTY staff cell — a gesture that starts on a
    // note arms the P5.4 MOVE drag instead, whatever it travels over):
    await openEditor(page);
    const start = await glyphBox(page, 'm0n0');
    const release = await glyphBox(page, 'm0n2');
    // The press lands on m0n0's STRING ROW — the glyph-hit band hugs
    // the fret number and the measure-hit box is the stable surface
    // (the drag-move spec's row precedent: the band is exactly five
    // line spacings; m0n0 is string 5 = display line 0, the top).
    const band = await page
      .locator('.canvas-zone [data-measure-hit="0"]')
      .boundingBox();
    if (band === null) {
      throw new Error('measure 0 produced no hit box');
    }

    // WHEN the pointer presses m0n0, sweeps past the drag threshold
    // across the neighbour and releases ON m0n2,
    await page.mouse.move(start.x + start.width / 2, band.y);
    await page.mouse.down();
    await page.mouse.move(
      release.x + release.width / 2,
      release.y + release.height / 2,
      { steps: 8 },
    );

    // THEN no marquee rect ever appeared — checked MID-gesture,
    // while the pointer is still down (the arming rule pinned
    // directly: the gesture never became a marquee).
    await expect(page.locator('[data-testid="marquee-rect"]')).toHaveCount(0);
    await page.mouse.up();

    // AND the gesture was the MOVE it is: the PRESS glyph became the
    // selection when the drag armed ("drag selects +drags"), and the
    // drop onto m0n2's OCCUPIED onset is an invalid target — the
    // silent snap-back leaves the document untouched and the release
    // glyph never joined the selection.
    await expect(page.locator(`${CANVAS_NOTE}"m0n0"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.locator(`${CANVAS_NOTE}"m0n2"]`)).not.toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.locator(OVERLAY_RECTS)).toHaveCount(0);
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(4);
  });

  test('delete removes every selected note in ONE undoable command', async ({
    page,
  }) => {
    // GIVEN m0's first two notes selected (ctrl+click pair):
    await openEditor(page);
    await page.locator(`${CANVAS_NOTE}"m0n0"]`).click();
    await page
      .locator(`${CANVAS_NOTE}"m0n1"]`)
      .click({ modifiers: ['Control'] });
    await expect(page.locator(`${OVERLAY_NOTE}"m0n1"]`)).toBeVisible();

    // WHEN Delete runs,
    await page.keyboard.press('Delete');

    // THEN BOTH notes are gone (m0 dropped from 4 to 2 — the
    // freed cells absorbed by timing, the owner's re-time rule):
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(2);

    // AND ONE undo restores BOTH (the multi-measure-capable delete
    // is a single undoable command — two entries would restore one
    // note at a time):
    await page.keyboard.press('Control+z');
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(4);
  });

  test('play with a multi-selection starts at the selection head', async ({
    page,
  }) => {
    // GIVEN a ctrl+click pair straddling measures: m3n4 clicked
    // FIRST, then m1n0 toggled in — the canonical head is m1n0
    // (measure 1 starts at 2.0 s on the timeline):
    await openEditor(page);
    await page.locator(`${CANVAS_NOTE}"m3n4"]`).click();
    await page
      .locator(`${CANVAS_NOTE}"m1n0"]`)
      .click({ modifiers: ['Control'] });
    await expect(page.locator(`${CANVAS_NOTE}"m1n0"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );

    // AND m1's anchor glyph — the head's onset column AND system
    // row (the measures wrap across systems at the default viewport:
    // m1 and m3 share an x COLUMN, so the row is what proves WHICH
    // system the transport opened on):
    const head = await glyphBox(page, 'm1n0');

    // WHEN play is pressed,
    await page.locator(TRANSPORT_PLAY).click();
    await expect(page.locator(TRANSPORT_PLAY)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const playhead = page.locator(PLAYHEAD);
    await expect(playhead).toBeVisible();

    // THEN the first samples sit at m1's edge ON m1's system row —
    // the selection's HEAD (2.0 s). A start at the last-clicked
    // note (m3n4 = 7.0 s) would sit on m3's ROW (same column as
    // m1 — the row check catches it); a start at the transport
    // start (0 s) sits at m0's column, far left (the x floor
    // catches it). The 25 px floor / 150 px ceiling absorb the
    // glyph's half-width and the playhead's tick between
    // visibility and the sample (~2 px per frame at this tempo).
    const first = await playhead.boundingBox();
    if (first === null) {
      throw new Error('the playhead produced no bounding box while visible');
    }
    expect(first.x).toBeGreaterThanOrEqual(head.x - 25);
    expect(first.x).toBeLessThan(head.x + 150);
    expect(Math.abs(first.y - head.y)).toBeLessThan(30);

    // WHEN stop is pressed,
    await page.locator(TRANSPORT_STOP).click();
    await expect(playhead).toHaveCount(0);
  });

  test('the loop button names the active region and reverts when cleared', async ({
    page,
  }) => {
    // GIVEN the editor's default state (no selection — the generic
    // name stands):
    await openEditor(page);
    const loop = page.locator('[data-testid="transport-loop"]');
    await expect(loop).toHaveAttribute('aria-label', 'Loop');
    await expect(loop).toHaveAttribute('title', 'Loop selection');

    // WHEN a note in measure 1 is selected (the span is ONE measure
    // — singular bar number, 1-based as the ruler shows it),
    await page.locator(`${CANVAS_NOTE}"m0n0"]`).click();

    // THEN the loop button's accessible name AND title carry the
    // active region honestly:
    await expect(loop).toHaveAttribute('aria-label', 'Loop measure 1');
    await expect(loop).toHaveAttribute('title', 'Loop measure 1');

    // WHEN a ctrl+click extension reaches measure 3 (the span is
    // now measures 1–3),
    await page
      .locator(`${CANVAS_NOTE}"m2n1"]`)
      .click({ modifiers: ['Control'] });

    // THEN the name carries the SPAN:
    await expect(loop).toHaveAttribute('aria-label', 'Loop measures 1–3');
    await expect(loop).toHaveAttribute('title', 'Loop measures 1–3');

    // WHEN the selection is cleared (a click in the ruler strip —
    // above every staff band, OUTSIDE any measure: the documented
    // deselect. Escape no longer clears the selection — owner item 2
    // made hiding the active-state chrome its fallback role, and the
    // state must stand),
    const zoneBox = await page.locator('[data-zone="canvas"]').boundingBox();
    expect(zoneBox).not.toBeNull();
    await page.mouse.click(zoneBox!.x + 40, zoneBox!.y + 4);

    // THEN the button reverts to the generic name:
    await expect(loop).toHaveAttribute('aria-label', 'Loop');
    await expect(loop).toHaveAttribute('title', 'Loop selection');
  });
});
