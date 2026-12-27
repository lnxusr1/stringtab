/**
 * Library download flyout pins (owner lane, verbatim: "On the editor,
 * can we combine the 'download .tef' and 'download pdf' header
 * buttons into one button with either menu or dialog options? Then
 * on the library, I'm thinking to change the 'Download .tef' to
 * follow same logic, but let me know if you disagree.").
 *
 * The library row's single "Download .tef" button became ONE
 * "Download" trigger with the SAME two-row flyout the editor header
 * carries (DownloadFlyout — one component, two chrome zones). Runs
 * against the REAL backend like the other library proofs
 * (./helpers.ts + playwright.sync.config.ts): the library route is
 * account-gated (05 FR-1.1.4).
 *
 * What is pinned:
 *  1. FLYOUT MECHANICS — the trigger opens the pop (aria-expanded
 *     contract), the rows carry the owner vocabulary EXACTLY
 *     ("Download .tef" / "Download PDF" — the unit pin in
 *     AppHeader.test.ts holds the shared constant, these exact-text
 *     pins hold the RENDERED rows on this surface), focus lands on
 *     the first row, Escape + outside-click close (the house
 *     useDismiss contract), and the measured placement keeps the pop
 *     inside the viewport (the row lives inside an overflow:hidden
 *     table — an absolute pop would clip).
 *  2. THE .tef ROW fires the .tef download (the UNCHANGED
 *     tefIo.exportSong handler — the flyout changed the chrome, not
 *     the export).
 *  3. THE PDF ROW fires the library's hidden-render export: the
 *     download is a real PDF (%PDF- header) named under the EDITOR's
 *     naming rule (pdfFilename's title slug + .pdf), and the
 *     HIDDEN-RENDER NODE-COUNT PARITY holds — the writer's
 *     systemNodes/layout.systems guard (exportSongPdf) is observed
 *     through the bytes: one image XObject per planned system, one
 *     page per planned page, the plan computed in NODE from the SAME
 *     pure modules the app runs over the SAME document the seeder
 *     wrote (the pdf-export.spec parity precedent — the library
 *     route has no print DOM to compare against, so the Node mirror
 *     IS the witness).
 *
 * RECORDED JUDGMENT CALL (visual screenshot pin — OPTIONAL per the
 * lane brief): SKIPPED. The bytes-parity pins above + the existing
 * print-letter artifact lane (PDF_EXPORT_ARTIFACTS=1) cover the
 * render's fidelity; a screenshot of the transient offscreen host
 * would race the unmount for no new signal. Recorded here instead of
 * silently omitted.
 */

import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import {
  BASE_URL,
  apiCreateSong,
  login,
  registerAndVerify,
  triggerDrain,
  uniqueUsername,
} from './helpers';
import { buildSeededDocument } from '../e2e/seed-songs';
import { layoutTrack } from '../../src/core/layout/layoutTrack';
import {
  planPrintPages,
  solvePrintLayoutUnit,
} from '../../src/app/render/printPagination';

const TRIGGER_TESTID = 'library-row-download';
const TEF_ROW_TESTID = 'library-row-download-tef';
const TRIGGER = `[data-testid="${TRIGGER_TESTID}"]`;
const POP = '[data-testid="library-download-flyout"]';
const TEF_ROW = `[data-testid="${TEF_ROW_TESTID}"]`;
const PDF_ROW = '[data-testid="library-row-download-pdf"]';

/** The pinned song (one row: enough for every per-row pin). The
 *  document is the shared seed recipe at 8 measures — two planned
 *  systems (the solver packs 4 per line), so the parity pins count
 *  MORE than one image/page worth of geometry without the dense
 *  sample's weight. The id is NOT fixed: the server's song-id gate
 *  is global (song_exists — existsById carries no user filter), and
 *  every test here runs a FRESH account, so a module-level id would
 *  collide on the second test (409). The TITLE stays fixed — the
 *  PDF filename pin keys on it (flyout-riff.pdf). */
const FLYOUT_SONG = {
  title: 'Flyout Riff',
  artist: 'Flyout Artist',
  measureCount: 8,
};

/** The Node-side mirror of the app's hidden-render layout inputs
 *  (LibraryView's exportLibrarySongPdf — the editor print lane's
 *  call shape): solve the print unit, lay out track 0, plan the
 *  pages. The parity pins compare the download's bytes against this
 *  — one recipe, no drift between the seeded record and the pin's
 *  layout input (the seed-songs module doc's precedent). */
function plannedLibraryPdfGeometry(): {
  readonly systemCount: number;
  readonly pageCount: number;
} {
  const document = buildSeededDocument(FLYOUT_SONG.measureCount);
  const track = document.tracks[0];
  if (track === undefined) {
    throw new Error('the seeded recipe must carry one track');
  }
  const solve = solvePrintLayoutUnit(
    document.timeSignatures ?? [],
    track.measures.length,
  );
  const layout = layoutTrack(
    track,
    document.timeSignatures ?? [],
    document.chords ?? [],
    solve.layoutOptions,
    document.repeats ?? [],
    document.texts ?? [],
  );
  return {
    systemCount: layout.systems.length,
    pageCount: planPrintPages(layout).pages.length,
  };
}

async function setupFlyoutLibrary(
  browser: Browser,
): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  // Default prefix on purpose: the teardown LIKE list covers
  // 'e2esync%' — a bespoke prefix would leak accounts.
  const username = uniqueUsername();
  await registerAndVerify(context.request, username);
  await login(context.request, username);
  await page.goto(`${BASE_URL}/`);
  // Fresh account → library landing — the flyout's home surface.
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
  // Seed the song server-side; the client learns it through the
  // sync layer's pull (the second-device path — library.spec.ts).
  // Fresh id per test (the module doc: the id gate is global).
  await apiCreateSong(context.request, {
    id: randomUUID(),
    title: FLYOUT_SONG.title,
    artist: FLYOUT_SONG.artist,
    document: buildSeededDocument(FLYOUT_SONG.measureCount),
  });
  await triggerDrain(page);
  // No sync-status assertion here: that chrome is the EDITOR's — the
  // flyout's home surface is the library (the row wait settles).
  await page.evaluate(() => {
    window.location.hash = '#/library';
  });
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
  await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(1);
  return { page, context };
}

test.describe('library download flyout (owner lane)', () => {
  test('the row trigger opens the two-row flyout with the owner vocabulary + the a11y contract', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const { page, context } = await setupFlyoutLibrary(browser);
    try {
      const trigger = page.locator(TRIGGER);
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');

      // WHEN the trigger is clicked,
      // THEN the flyout opens with EXACTLY the two rows in the fixed
      // order (the rendered-vocabulary half of the mutation-proof —
      // the unit pin holds the shared constant):
      await trigger.click();
      const pop = page.locator(POP);
      await expect(pop).toBeVisible();
      await expect(pop.locator('[role="menuitem"]')).toHaveCount(2);
      await expect(pop.locator(TEF_ROW)).toHaveText('Download .tef');
      await expect(pop.locator(PDF_ROW)).toHaveText('Download PDF');
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      // AND focus lands on the first row (tolerance bracketed at
      // (16ms, 200ms] — review round 00320eb: catches ABSENT focus
      // management, cannot discriminate useLayoutEffect from
      // useEffect; the synchronous click+read was tried and
      // REJECTED because preact's flush does not complete inside
      // the dispatched click's task).
      expect(
        await page.evaluate(
          () => document.activeElement?.getAttribute('data-testid') ?? null,
        ),
      ).toBe(TEF_ROW_TESTID);
      // AND the measured placement keeps the pop inside the viewport
      // (the row lives inside an overflow:hidden table — the whole
      // point of the fixed-measured posture):
      const popBox = await pop.boundingBox();
      const viewport = page.viewportSize();
      expect(popBox).not.toBeNull();
      expect(popBox!.x).toBeGreaterThanOrEqual(0);
      expect(popBox!.y).toBeGreaterThanOrEqual(0);
      expect(popBox!.x + popBox!.width).toBeLessThanOrEqual(
        viewport?.width ?? Number.MAX_SAFE_INTEGER,
      );
      expect(popBox!.y + popBox!.height).toBeLessThanOrEqual(
        viewport?.height ?? Number.MAX_SAFE_INTEGER,
      );

      // AND focus RETURNS to the trigger (review round 00320eb —
      // the close path strands keyboard users on <body> otherwise):
      // (asserted after the Escape below; the pop is gone by then.)

      // WHEN Escape fires,
      // THEN the flyout closes (the house useDismiss contract):
      await page.keyboard.press('Escape');
      await expect(pop).toHaveCount(0);
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect(
        await page.evaluate(
          () => document.activeElement?.getAttribute('data-testid') ?? null,
        ),
      ).toBe(TRIGGER_TESTID);

      // WHEN the trigger re-opens it and a click lands OUTSIDE,
      // THEN the flyout closes (the other half of useDismiss):
      await trigger.click();
      await expect(pop).toBeVisible();
      await page.locator('[data-testid="library-title"]').click();
      await expect(pop).toHaveCount(0);
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    } finally {
      await context.close();
    }
  });

  test('the .tef row fires the unchanged tefIo export', async ({ browser }) => {
    test.setTimeout(180_000);
    const { page, context } = await setupFlyoutLibrary(browser);
    try {
      // GIVEN the flyout opened:
      await page.locator(TRIGGER).click();
      // WHEN the .tef row fires,
      // THEN the .tef download arrives (the UNCHANGED handler — the
      // flyout changed the chrome, not the export; the exact ER-4
      // naming lane stays pinned by tef-import-export.spec.ts):
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.locator(TEF_ROW).click(),
      ]);
      expect(download.suggestedFilename()).toMatch(/\.tef$/);
      // AND the flyout closed on the row click (the row's action
      // never rides along):
      await expect(page.locator(POP)).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test('the PDF row fires the hidden-render export — real PDF, editor naming rule, node-count parity', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const { page, context } = await setupFlyoutLibrary(browser);
    try {
      // GIVEN the Node-side plan for the seeded song (the mirror of
      // the app's hidden-render layout inputs):
      const planned = plannedLibraryPdfGeometry();
      // THEN the plan must be non-vacuous (a zero-system layout
      // would pass the parity pins without observing anything):
      expect(planned.systemCount).toBeGreaterThan(0);

      // WHEN the PDF row fires,
      // THEN a REAL PDF download arrives (the hidden-render path:
      // cache record → print layout → offscreen-mounted PrintScore →
      // the SAME exportSongPdf writer):
      await page.locator(TRIGGER).click();
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.locator(PDF_ROW).click(),
      ]);
      // The filename rides the EDITOR's naming rule (pdfFilename's
      // title slug + .pdf — the lane's "named like the editor's"):
      expect(download.suggestedFilename()).toBe('flyout-riff.pdf');
      const downloadPath = await download.path();
      expect(downloadPath).not.toBeNull();
      const pdf = await readFile(downloadPath!);
      expect(pdf.length).toBeGreaterThan(1024);
      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');

      // AND THE PARITY PINS: the writer's node-count guard
      // (systemNodes.length === layout.systems.length) is observed
      // through the bytes — one image XObject per planned system,
      // one page per planned page:
      const text = pdf.toString('latin1');
      const imageCount = (text.match(/\/Subtype\s*\/Image/g) ?? []).length;
      expect(imageCount).toBe(planned.systemCount);
      const pdfPageCount = (text.match(/\/Type\s*\/Page(?!s)/g) ?? []).length;
      expect(pdfPageCount).toBe(planned.pageCount);
      // The payloads are real JPEGs (SOI marker) — DCTDecode streams:
      expect(text).toContain('\u00FF\u00D8\u00FF');
    } finally {
      await context.close();
    }
  });
});
