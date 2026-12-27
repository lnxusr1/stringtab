/**
 * Transport start position e2e pins (P4 follow-up — owner: "shouldn't
 * we be able to start playing for a selected position as well?").
 *
 * The measuring instrument is the playhead overlay (P4.2): it maps
 * timeline seconds onto score x, so "play begins at the selection" is
 * observable as WHERE the line FIRST appears — no production test
 * hooks needed (the contract's explicit rule). Determinism rides the
 * seed song: 5 measures × 2 s at 120 BPM = 10 s, all five measures fit
 * ONE system (the playhead.spec.ts precedent), so short sample windows
 * never straddle a system break.
 *
 * Seed m3 is 4 eighths + 2 quarters (legacy cumulative → the shared
 * normalization lands onsets 0/2/4/6/8/12): note m3n4 is the first of
 * the last two quarters — onset 8 slots = 1.0 s into the measure, and
 * m3 starts at 6.0 s, so the transport must begin at 7.0 s: the
 * MIDDLE of the measure, unambiguous against both the transport start
 * (0 s) and the measure's start (6.0 s).
 *
 * No FR identifiers appear in assertions or comments that mirror
 * user-visible strings — the transport controls are addressed by
 * their test ids, as the user's clicks resolve them.
 */

import { expect, test } from '@playwright/test';

const TRANSPORT_PLAY = '[data-testid="transport-play"]';
const TRANSPORT_STOP = '[data-testid="transport-stop"]';
const PLAYHEAD = '[data-testid="playhead"]';
/** The locator is scoped to the canvas zone: the hidden PRINT score
 *  renders its own copy of every note id (the editor.spec.ts
 *  scoping precedent). */
const CANVAS_NOTE = '.canvas-zone [data-note=';

async function openEditor(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** A glyph's bounding box or a loud failure (the playhead.spec.ts
 *  precedent — a missing box is a test error, not an expectation). */
async function glyphX(page: import('@playwright/test').Page, noteId: string) {
  const box = await page.locator(`${CANVAS_NOTE}"${noteId}"]`).boundingBox();
  if (box === null) {
    throw new Error(`note ${noteId} produced no bounding box`);
  }
  return box.x;
}

test.describe('play starts at the selected position (P4 follow-up)', () => {
  test('a selected note mid-measure-3 anchors the playhead at its onset', async ({
    page,
  }) => {
    // GIVEN the editor is open:
    await openEditor(page);

    // WHEN a note mid-measure-3 is selected (m3n4 — onset 8 slots =
    // 7.0 s on the timeline):
    const target = page.locator(`${CANVAS_NOTE}"m3n4"]`);
    await target.click();
    await expect(target).toHaveAttribute('data-selected', 'true');

    // AND measure 3's left edge is anchored by its first glyph (m3n0
    // sits ON the measure's onset tick):
    const measureThreeX = await glyphX(page, 'm3n0');

    // WHEN play is pressed,
    await page.locator(TRANSPORT_PLAY).click();
    await expect(page.locator(TRANSPORT_PLAY)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const playhead = page.locator(PLAYHEAD);
    await expect(playhead).toBeVisible();

    // THEN the first samples already sit clearly INSIDE measure 3 —
    // right of the measure's left edge by roughly half a measure
    // (the start is 7.0 s = 50% of the measure past m3's edge; the
    // 20 px floor absorbs the glyph's own half-width and sampling
    // jitter). The transport did NOT begin at 0 nor at the measure's
    // start:
    const first = await playhead.boundingBox();
    if (first === null) {
      throw new Error('the playhead produced no bounding box while visible');
    }
    expect(first.x).toBeGreaterThanOrEqual(measureThreeX + 20);

    // WHEN stop is pressed,
    await page.locator(TRANSPORT_STOP).click();

    // THEN the playhead is gone (stop semantics unchanged — the next
    // play re-reads the selection):
    await expect(playhead).toHaveCount(0);
  });

  test('without a selection play still begins at the score start', async ({
    page,
  }) => {
    // GIVEN the editor is open with nothing selected (the fresh seed
    // hydrates with selection null):
    await openEditor(page);
    await expect(page.locator(`${CANVAS_NOTE}"m0n0"]`)).not.toHaveAttribute(
      'data-selected',
      'true',
    );

    // AND measure 1's first glyph anchors the measure boundary:
    const measureOneX = await glyphX(page, 'm1n0');

    // WHEN play is pressed,
    await page.locator(TRANSPORT_PLAY).click();
    const playhead = page.locator(PLAYHEAD);
    await expect(playhead).toBeVisible();

    // THEN the first samples are still inside measure 0 (the start
    // is 0 s + a few frames — a WHOLE measure left of m1; the 8 px
    // floor absorbs the glyph's own half-width):
    const first = await playhead.boundingBox();
    if (first === null) {
      throw new Error('the playhead produced no bounding box while visible');
    }
    expect(first.x).toBeLessThan(measureOneX - 8);

    // AND stopping removes the element:
    await page.locator(TRANSPORT_STOP).click();
    await expect(playhead).toHaveCount(0);
  });
});
