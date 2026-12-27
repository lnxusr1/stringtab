/**
 * P3.4 multi-track import/export chain proof (06 Phase 3 exit
 * criterion: "a mixed-instrument song (e.g. guitar + mandolin +
 * banjo) imports ..., renders all tracks, edits per-track, and
 * re-exports (FR-5/FR-8.4 evidence)").
 *
 * Runs against the REAL backend (the tef-import-export.spec.ts
 * pattern — register → verify → login → boot → sync settle), so the
 * library is reachable (the editor-only suite cannot reach it: the
 * library is account-gated — App.tsx routing guard).
 *
 * MATERIAL (recorded, mirrors the P3.3 precedent): the fixture is
 * synthetic/synthetic-multitrack-v3.tef — grid-legal by construction.
 * EVERY multi-track CORPUS sample is polyphonic (tef-format-notes
 * §18e — the overfull guard fails loud by design; P3.4 keeps that
 * behavior); the corpus decode half is pinned at the model level in
 * src/core/tef/multitrack-decode.test.ts + corpus-sweep.
 *
 * The chain: import the fixture → 3 tracks render (per-track string
 * lines) → a per-track edit → export .tef → re-import the export →
 * the tracks + the edit survive. The re-imported document's equality
 * with the exported one is pinned at the core level (the serializer
 * round-trip suites); this spec proves the USER-VISIBLE half through
 * the whole UI chain.
 */

import { expect, test, type Browser, type Page } from '@playwright/test';
import { copyFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { DEFAULT_SLOT_WIDTH_PX } from '../../src/core/layout/metrics';
import { parseTef } from '../../src/core/tef';
import {
  BASE_URL,
  expectSyncStatus,
  login,
  registerAndVerify,
  triggerDrain,
  uniqueUsername,
} from './helpers';

const FIXTURES = fileURLToPath(
  new URL('../../specs/fixtures/tef-samples', import.meta.url),
);
const MULTITRACK_FIXTURE = join(
  FIXTURES,
  'synthetic/synthetic-multitrack-v3.tef',
);

const GUITAR = 'tef-track-0';
const MANDOLIN = 'tef-track-1';
const BANJO = 'tef-track-2';

interface Setup {
  page: Page;
  username: string;
}

/** Register → verify → login → boot → sync settle (the
 *  tef-import-export.spec.ts pattern). */
async function setupTefPage(browser: Browser): Promise<Setup> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = uniqueUsername('mtrk');
  await registerAndVerify(context.request, username);
  await login(context.request, username);
  await page.goto(`${BASE_URL}/`);
  // Fresh account → library landing (goToLibrary below is a no-op).
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
  return { page, username };
}

async function goToLibrary(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.location.hash = '#/library';
  });
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
}

test.describe('P3.4 multi-track import → render → edit → export → re-import', () => {
  test('the mixed-instrument song survives the whole UI chain', async ({
    browser,
  }) => {
    const { page } = await setupTefPage(browser);

    // ---- Import the fixture (library intake → working song) ----
    await goToLibrary(page);
    await page
      .locator('[data-testid="library-import-input"]')
      .setInputFiles(MULTITRACK_FIXTURE);
    await expect(
      page.locator('[data-testid="tef-import-dialog"]'),
    ).toBeVisible();
    await expect(page.locator('[data-testid="tef-import-row"]')).toHaveCount(1);
    await page.locator('[data-testid="tef-import-confirm"]').click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

    // ---- All three tracks render (FR-8.4.1 / FR-12.3.4) ----
    await expect(
      page.locator(`[data-testid="track-row-${GUITAR}"]`),
    ).toBeVisible();
    await expect(
      page.locator(`[data-testid="track-row-${MANDOLIN}"]`),
    ).toBeVisible();
    await expect(
      page.locator(`[data-testid="track-row-${BANJO}"]`),
    ).toBeVisible();
    const firstSystem = page.locator('.canvas-zone g.system').first();
    // Guitar: 6 string lines.
    await expect(firstSystem.locator('[data-string-line]')).toHaveCount(6);
    // Mandolin: 8 (4 courses).
    await page.locator(`[data-testid="track-row-${MANDOLIN}"]`).click();
    await expect(firstSystem.locator('[data-string-line]')).toHaveCount(8);
    // Banjo: 5 + the drone line (FR-8.2.2).
    await page.locator(`[data-testid="track-row-${BANJO}"]`).click();
    await expect(firstSystem.locator('[data-string-line]')).toHaveCount(5);
    await expect(firstSystem.locator('[data-drone="true"]')).toHaveCount(1);
    // The corpus-standard key annotation imported (FR-3.1.2).
    await expect(page.locator('[data-testid="song-key"]')).toHaveValue('G');

    // ---- Per-track edit (m7's second half is the fixture's empty half) ----
    // Owner item 1 (specs/05 FR-3.2.1): the entry is explicit — a
    // click only TARGETS the cell; the measure menu's fret flyout
    // places at the clicked cell.
    const banjoHit = page.locator('.canvas-zone [data-measure-hit="7"]');
    const box = await banjoHit.boundingBox();
    // Slot-based right-click at slot 12's centre (the fixture's empty
    // half starts at 8; inserting 12 leaves the preceding quarter
    // untouched — span to the measure end is the placed note). A
    // WIDTH FRACTION drifts with the slot pitch, which moved when the
    // owner tightened it 20%.
    const clickX = 12 * DEFAULT_SLOT_WIDTH_PX + DEFAULT_SLOT_WIDTH_PX / 2;
    await banjoHit.click({
      button: 'right',
      position: { x: clickX, y: box!.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-fret"]').click();
    await menu.locator('[data-action="set-fret-3"]').click();
    await expect(
      page.locator('.canvas-zone [data-measure="7"] .note'),
    ).toHaveCount(3);

    // ---- Export .tef (the header action; anchor-Blob delivery) ----
    // Owner flyout lane: the .tef testid moved onto the FLYOUT ROW —
    // open the trigger first.
    await page.locator('[data-testid="header-download"]').click();
    const download = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-testid="header-download-tef"]').click(),
    ]).then(([download]) => download);
    const downloadedPath = await download.path();
    expect(downloadedPath).not.toBeNull();
    // Playwright's blob-download temp path carries NO extension — and
    // setInputFiles derives the filename from the path basename, which
    // the intake gate (FR-2.1.1: ".tef only") would honestly reject.
    // Copy to a stable temp path WITH the extension before the
    // re-import (the suggested filename is the app's own anchor
    // naming — asserted separately below).
    expect(download.suggestedFilename()).toMatch(/\.tef$/);
    const reimportPath = join(
      tmpdir(),
      `stringtab-multitrack-export-${Date.now()}.tef`,
    );
    await copyFile(downloadedPath!, reimportPath);

    // The exported bytes carry the full multi-track document (the
    // core-level pin: re-parse the export, deep-compare the document
    // with the working song's — the serializer round-trip contract
    // through the WHOLE UI chain).
    const exportedBytes = new Uint8Array(await readFile(downloadedPath!));
    const reimported = parseTef(exportedBytes);
    expect(reimported.document.tracks).toHaveLength(3);
    expect(reimported.document.tracks.map((t) => t.name)).toEqual([
      'Guitar (Standard E)',
      'Mandolin (Standard GDAE)',
      'Banjo (Open G)',
    ]);
    const banjoTrack = reimported.document.tracks[2];
    const banjoM7 = banjoTrack.measures[7].voices[0].notes;
    // The per-track edit survived the export: three notes, no rests —
    // the menu insert placed a quarter at slot 12 (span to the
    // measure end) and NOTHING re-timed (owner review: timing changes
    // never move notes; the cells between the preceding quarter and
    // the placed note stay a bare-staff hole).
    expect(banjoM7).toHaveLength(3);
    expect(banjoM7.map((n) => n.duration.base)).toEqual([
      'quarter',
      'quarter',
      'quarter',
    ]);
    expect(banjoM7[2].fret).not.toBe(-1);
    // The key annotation survived too.
    expect(reimported.document.keySignatures).toEqual([
      { measureIndex: 0, key: 'G' },
    ]);

    // ---- Re-import the export through the library ----
    await goToLibrary(page);
    await page
      .locator('[data-testid="library-import-input"]')
      .setInputFiles(reimportPath);
    await page.locator('[data-testid="tef-import-confirm"]').click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

    // The re-imported song keeps all three tracks + the edit.
    await expect(
      page.locator(`[data-testid="track-row-${GUITAR}"]`),
    ).toBeVisible();
    await expect(
      page.locator(`[data-testid="track-row-${MANDOLIN}"]`),
    ).toBeVisible();
    await expect(
      page.locator(`[data-testid="track-row-${BANJO}"]`),
    ).toBeVisible();
    await page.locator(`[data-testid="track-row-${BANJO}"]`).click();
    await expect(
      page.locator('.canvas-zone [data-measure="7"] .note'),
    ).toHaveCount(3);
    await expect(page.locator('[data-testid="song-key"]')).toHaveValue('G');

    // ---- Sync settles (the edits ride the document-level feed) ----
    await triggerDrain(page);
    await expectSyncStatus(page, /Synced/);
  });
});
