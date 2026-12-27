/**
 * Playhead e2e pins (P4.2) — the score-canvas position indicator's
 * contract: present and ticking ONLY while the transport plays,
 * absent otherwise (owner: "a position indicator ticking along in
 * time with the playing audio... only present/visible while actively
 * playing").
 *
 * Runs against the PROD build (same server as playback.spec.ts).
 * Determinism rides the seed song: 5 measures × 2 s at 120 BPM = 10 s,
 * and all five measures fit ONE system, so short sample windows never
 * straddle a system break.
 *
 * No FR identifiers appear in assertions or comments that mirror
 * user-visible strings — the transport controls are addressed by
 * their test ids, as the user's clicks resolve them.
 */

import { expect, test } from '@playwright/test';

const TRANSPORT_PLAY = '[data-testid="transport-play"]';
const TRANSPORT_STOP = '[data-testid="transport-stop"]';
const TRANSPORT_LOOP = '[data-testid="transport-loop"]';
const PLAYHEAD = '[data-testid="playhead"]';

async function openEditor(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

test.describe('score playhead (P4.2)', () => {
  test('absent while stopped, ticks while playing, absent again on stop', async ({
    page,
  }) => {
    // GIVEN the editor is open with the transport stopped:
    await openEditor(page);
    const playhead = page.locator(PLAYHEAD);

    // THEN no playhead element exists at all (the visibility gate is
    // structural — the mount is withheld, not a hidden element):
    await expect(playhead).toHaveCount(0);

    // WHEN play is pressed,
    await page.locator(TRANSPORT_PLAY).click();

    // THEN the playhead appears and ticks along with the audio: two
    // samples ~300 ms apart land on different x positions (a seed
    // measure is 2 s, so 300 ms moves the line ~15% of a measure —
    // well inside one system, no break between the samples):
    await expect(playhead).toBeVisible();
    const first = await playhead.boundingBox();
    await page.waitForTimeout(300);
    const second = await playhead.boundingBox();
    if (first === null || second === null) {
      throw new Error('the playhead produced no bounding box while visible');
    }
    expect(second.x).toBeGreaterThan(first.x);

    // WHEN stop is pressed,
    await page.locator(TRANSPORT_STOP).click();

    // THEN the element is gone from the DOM again:
    await expect(playhead).toHaveCount(0);
  });

  test('snaps back inside the looped measure on a loop wrap', async ({
    page,
  }) => {
    // GIVEN a selection in measure 0 (the loop bounds are that
    // measure — "loop the current measure"). The locator is scoped to
    // the canvas zone: the hidden PRINT score renders its own copy of
    // every note id (the editor.spec.ts scoping precedent):
    await openEditor(page);
    await page.locator('.canvas-zone [data-note="m0n0"]').click();
    await page.locator(TRANSPORT_LOOP).click();
    const playhead = page.locator(PLAYHEAD);

    // WHEN play starts,
    await page.locator(TRANSPORT_PLAY).click();
    await expect(playhead).toBeVisible();

    // GIVEN a sample mid-measure (measure 0 = 2 s at 120 BPM):
    await page.waitForTimeout(700);
    const midMeasure = await playhead.boundingBox();

    // WHEN the loop wraps at 2.0 s and ~0.5 s more elapses, the
    // playhead is back inside measure 0 — LEFT of the mid-measure
    // sample (the mapping follows time: the scheduler wrapped the
    // playhead time, so the line snapped back with it):
    await page.waitForTimeout(1500);
    const afterWrap = await playhead.boundingBox();
    if (midMeasure === null || afterWrap === null) {
      throw new Error('the playhead lost its bounding box mid-loop');
    }
    expect(afterWrap.x).toBeLessThan(midMeasure.x);

    // AND stopping removes the element:
    await page.locator(TRANSPORT_STOP).click();
    await expect(playhead).toHaveCount(0);
  });
});
