/**
 * P5.7/P5.8 e2e (06 §P5.7 + §P5.8 — "clicking Download PDF in the
 * e2e context yields a download event with a .pdf filename +
 * non-empty body starting with %PDF", plus the P5.8 print-parity
 * pins) + the print-letter lane's owner-spec pins (US Letter
 * portrait, 4 measures per line, 7.5pt text floor — the owner spec
 * supersedes the A4 record BY DESIGN; every A4-era pin below was
 * read and updated honestly, not re-pinned to whatever the code
 * emits).
 *
 * Coverage map:
 *  - the header Download PDF slot is live and the export yields a
 *    REAL PDF: %PDF header, Letter (612 × 792pt) page count == the
 *    print DOM's page block count, one image XObject per print
 *    system (the pagination + rasterisation parity that makes
 *    "print CSS and PDF agree" observable, not aspirational);
 *  - the header download FLYOUT (owner lane): the combined trigger
 *    opens the two-row flyout (vocabulary + a11y contract —
 *    aria-expanded/Escape/outside-click/focus-to-first-row) and BOTH
 *    rows fire their exports (the testids moved onto the rows);
 *  - the print stylesheet's page blocks carry the repeated title
 *    header and the "Page n of m" footer (P5.8);
 *  - the VISUAL-CHECK pin for the rasteriser's font decision: a real
 *    print system is serialised with computed styles inlined (the
 *    rasterise.ts contract, replicated here — vitest runs node, the
 *    browser is the only place this can be observed), loaded through
 *    an Image and drawn to a canvas: ink must be present (the
 *    notation rasterises, it does not fall back to blank) and the
 *    font stacks must ride into the serialised SVG (the isolated
 *    document renders what was inlined — the project ships no
 *    webfonts, so the system stacks resolve there). The replica's
 *    property list is pinned a SUBSET of the product whitelist
 *    (RASTER_STYLE_PROPERTIES, imported at build time).
 *  - the P5.7/P5.8 review round's MULTI-MEASURE pins (~40 measures,
 *    the shared seed recipe — beyond N=1): page.pdf()'s page count
 *    equals planPrintPages(document).length computed in Node from
 *    the SAME pure modules the app runs; the download's page blocks
 *    == PDF pages and system count == image XObject count; and TWO
 *    in-session downloads are byte-identical (the real pipeline's
 *    determinism — the writer fixtures pin the writer alone).
 *  - the print-letter lane's LEGIBILITY ARTIFACT (gated —
 *    PDF_EXPORT_ARTIFACTS=1): a print sample of the seed + a dense
 *    song at the new geometry composited into
 *    specs/screenshots/print-letter-4up.png for the owner's eyeball
 *    (the 4-per-line packing, the floored text and the label
 *    condense posture, observed — not asserted).
 *
 * Artifacts (gated — PDF_EXPORT_ARTIFACTS=1): the downloaded PDF and
 * a print-media screenshot of the paginated score land in
 * specs/screenshots/ for the owner's eyeball pass.
 */

import { expect, test } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { layoutTrack } from '../../src/core/layout/layoutTrack';
import {
  planPrintPages,
  PRINT_CONTENT_WIDTH_PX,
  PRINT_PX_TO_PT,
  PRINT_TEXT_FONT_FLOOR_PX,
  solvePrintLayoutUnit,
} from '../../src/app/render/printPagination';
import { RASTER_STYLE_PROPERTIES } from '../../src/app/export/rasterise';
import {
  buildSeededDocument,
  DENSE_PRINT_SONG,
  seedSongs,
  type SeededSong,
} from './seed-songs';

const ARTIFACTS = process.env.PDF_EXPORT_ARTIFACTS === '1';
const SCREENSHOT_DIR = join('specs', 'screenshots');

async function openEditor(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

const SONG_SWITCHER_BUTTON = '[data-testid="song-switcher-button"]';
const SWITCHER_RECENT_SONG = '[data-testid="switcher-recent-song"]';
const SONG_TITLE = '[data-testid="song-title"]';
/* Owner flyout lane: the two download BUTTONS became ONE "Download"
   trigger + a two-row flyout — the format-specific testids moved
   ONTO THE ROWS (header-download-tef / header-download-pdf keep
   their identity, the trigger carries header-download). Every click
   site opens the trigger first. */
const DOWNLOAD_TRIGGER = '[data-testid="header-download"]';
const DOWNLOAD_PDF_ROW = '[data-testid="header-download-pdf"]';

/** The e2e's raster style-inlining replica list — the properties the
 *  visual-check pin below inlines by hand (the rasterise.ts
 *  contract replayed in the page). Pinned a SUBSET of the product's
 *  RASTER_STYLE_PROPERTIES by the superset test below (imported at
 *  build time — the e2e CAN import src; the seed-songs precedent). */
const E2E_RASTER_STYLE_PROPERTIES = [
  'fill',
  'stroke',
  'stroke-width',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
] as const;

/** The multi-measure seed (P5.7/P5.8 review round): ~40 measures
 *  force a MULTI-page print plan (the N=1 pins above cannot observe
 *  page parity). The shared recipe builds the record; the parity
 *  pins reuse the SAME builder in Node (seed-songs module doc). */
const MULTI_MEASURE_SONG: SeededSong = {
  id: 'e2e-pdf-multi-measure-song',
  title: 'Multi Measure Riff',
  measureCount: 40,
};

async function openMultiMeasureSong(
  page: import('@playwright/test').Page,
): Promise<void> {
  await openEditor(page);
  await seedSongs(page, [MULTI_MEASURE_SONG]);
  // Open through the REAL switcher route (dropdown → row →
  // hydrateSong — the product path, not a store poke):
  await page.locator(SONG_SWITCHER_BUTTON).click();
  await page
    .locator(SWITCHER_RECENT_SONG)
    .filter({ hasText: MULTI_MEASURE_SONG.title })
    .click();
  await expect(page.locator(SONG_TITLE)).toHaveText(MULTI_MEASURE_SONG.title);
}

/** The planner's page count for the multi-measure seed — computed
 *  in NODE from the SAME pure modules the app runs (layoutTrack +
 *  planPrintPages + the print unit solver; useSafeLayout's call
 *  shape mirrored), over the SAME document the seeder writes (the
 *  shared builder). The print-letter lane replaced the module
 *  constant with the document-adaptive solve — the mirror reads the
 *  solver too, or the parity pins would plan against a unit the app
 *  never uses. */
function plannedMultiMeasurePageCount(): number {
  const document = buildSeededDocument(MULTI_MEASURE_SONG.measureCount ?? 4);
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
    document.timeSignatures,
    document.chords ?? [],
    solve.layoutOptions,
    document.repeats ?? [],
    document.texts ?? [],
  );
  return planPrintPages(layout).pages.length;
}

/** One Download-PDF round trip: open the flyout → click the PDF row
 *  → download event → bytes. */
async function downloadPdfBytes(
  page: import('@playwright/test').Page,
): Promise<Buffer> {
  // The busy guard disables the ROW mid-export — wait for it to
  // re-arm before clicking (a second round trip in one session must
  // not race the guard). The row exists only while the flyout is
  // open, so the trigger click comes first (the row click closes the
  // flyout — every round trip re-opens it).
  await page.locator(DOWNLOAD_TRIGGER).click();
  await expect(page.locator(DOWNLOAD_PDF_ROW)).toBeEnabled();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator(DOWNLOAD_PDF_ROW).click(),
  ]);
  const downloadPath = await download.path();
  expect(downloadPath).not.toBeNull();
  return readFile(downloadPath!);
}

test.describe('PDF export + print pagination (P5.7/P5.8)', () => {
  test('Download PDF yields a real PDF whose pages and images match the print pagination', async ({
    page,
  }) => {
    await openEditor(page);
    // The seed song ("Seed Riff") renders its systems into the print
    // path immediately — the plan is computed from the layout, so
    // the DOM already carries the page blocks (screen-hidden).

    // --- The print DOM side (P5.8): page blocks, header, footer.
    await page.emulateMedia({ media: 'print' });
    const pageCount = await page.locator('.print-score .print-page').count();
    expect(pageCount).toBeGreaterThanOrEqual(1);
    const systemCount = await page
      .locator('.print-score svg.print-system')
      .count();
    expect(systemCount).toBeGreaterThanOrEqual(1);
    // The title header REPEATS on every page (recorded judgment):
    await expect(page.locator('.print-page-header').first()).toHaveText(
      'Seed Riff',
    );
    // The footer numbers the pages:
    await expect(page.locator('.print-page-footer').first()).toHaveText(
      `Page 1 of ${pageCount}`,
    );
    // No system splits across pages: every system lives inside
    // exactly one page block (the DOM structure IS the guarantee —
    // the browser fragments the fixed-height blocks, never the
    // systems inside them).
    for (let index = 0; index < pageCount; index++) {
      const block = page.locator(`.print-page[data-page="${index + 1}"]`);
      await expect(block.locator('svg.print-system')).not.toHaveCount(0);
    }
    if (ARTIFACTS) {
      // The page block is 958px tall on the Letter sheet (the A4-era
      // 1024px changed BY DESIGN with the paper) — the default
      // viewport clips it inside #app's scroll container (the capture
      // would miss the pinned footer). A tall viewport lets the
      // element screenshot carry the whole page.
      await page.setViewportSize({ width: 1280, height: 1100 });
      await mkdir(SCREENSHOT_DIR, { recursive: true });
      await page
        .locator('.print-score')
        .screenshot({ path: join(SCREENSHOT_DIR, 'p58-print-pagination.png') });
    }
    await page.emulateMedia({ media: null });

    // --- The export side (P5.7): the click yields a download.
    // Owner flyout lane: the PDF testid moved onto the FLYOUT ROW —
    // open the trigger first.
    await page.locator(DOWNLOAD_TRIGGER).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator(DOWNLOAD_PDF_ROW).click(),
    ]);
    // The filename is the song-title slug + .pdf:
    expect(download.suggestedFilename()).toBe('seed-riff.pdf');

    const downloadPath = await download.path();
    expect(downloadPath).not.toBeNull();
    const pdf = await readFile(downloadPath!);
    // Non-empty body starting with %PDF:
    expect(pdf.length).toBeGreaterThan(1024);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    if (ARTIFACTS) {
      await mkdir(SCREENSHOT_DIR, { recursive: true });
      await writeFile(
        join(SCREENSHOT_DIR, 'p58-pdf-export-seed-riff.pdf'),
        pdf,
      );
    }

    // --- THE PARITY PINS: the PDF's page count equals the print
    // DOM's page-block count, and its image XObject count equals the
    // print system count — the same plan + the same systems fed both
    // paths (06 §P5.8: "screen-print and PDF agree").
    const text = pdf.toString('latin1');
    const pdfPageCount = (text.match(/\/Type\s*\/Page(?!s)/g) ?? []).length;
    expect(pdfPageCount).toBe(pageCount);
    const imageCount = (text.match(/\/Subtype\s*\/Image/g) ?? []).length;
    expect(imageCount).toBe(systemCount);
    // The payloads are real JPEGs (SOI marker) — DCTDecode streams:
    expect(text).toContain('\u00FF\u00D8\u00FF');
    // Letter MediaBox (the owner-spec paper — the A4 pin changed BY
    // DESIGN with the printPagination constants; the writer's
    // formatPt rounds to 2 decimals, so 612/792 land clean):
    expect(text).toContain('/MediaBox [0 0 612 792]');
    // The page dictionaries carry their Resources (the malformed-
    // Page-dict regression net — pdftoppm rejects the file without
    // it; the specs/screenshots artifact render is the eyeball half):
    expect(text).toContain('/Resources << /Font << /F1 3 0 R >>');
  });

  test('the header Print slot still prints the paginated score (P3.6 pins hold)', async ({
    page,
  }) => {
    await openEditor(page);
    await expect(page.locator('[data-testid="header-print"]')).toBeEnabled();
    await expect(page.locator('[data-testid="print-score"]')).toBeHidden();
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('[data-testid="print-score"]')).toBeVisible();
    // The page blocks are visible under the print medium:
    await expect(page.locator('.print-page').first()).toBeVisible();
    await page.emulateMedia({ media: null });
  });

  test('print systems rasterise with ink — the isolated SVG honours the inlined font stacks', async ({
    page,
  }) => {
    await openEditor(page);
    // The visual-check pin for the rasteriser's font decision
    // (rasterise.ts module doc): replicate the serialise-with-
    // computed-styles contract in the page, rasterise through an
    // Image at 2x, and count ink. The notation must NOT rasterise
    // blank (the font fallback failure mode), and the serialised
    // markup must carry the font stacks (the isolated SVG document
    // renders only what was inlined).
    await page.emulateMedia({ media: 'print' });
    const result = await page.evaluate(
      async (properties: readonly string[]) => {
        const svg = document.querySelector('.print-score svg.print-system');
        if (svg === null) {
          return null;
        }
        const clone = svg.cloneNode(true) as SVGSVGElement;
        const inline = (source: Element, target: Element): void => {
          const computed = getComputedStyle(source);
          for (const property of properties) {
            const value = computed.getPropertyValue(property);
            if (value !== '') {
              target.setAttribute(property, value);
            }
          }
          Array.from(source.children).forEach((child, index) => {
            const childTarget = target.children[index];
            if (childTarget !== undefined) {
              inline(child, childTarget);
            }
          });
        };
        inline(svg, clone);
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        const markup = new XMLSerializer().serializeToString(clone);

        const width = Number(svg.getAttribute('width'));
        const height = Number(svg.getAttribute('height'));
        const image = new Image();
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(width * 2);
        canvas.height = Math.ceil(height * 2);
        const context = canvas.getContext('2d');
        if (context === null) {
          return null;
        }
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.setTransform(2, 0, 0, 2, 0, 0);
        context.drawImage(image, 0, 0, width, height);
        const pixels = context.getImageData(
          0,
          0,
          canvas.width,
          canvas.height,
        ).data;
        let inkPixels = 0;
        for (let index = 0; index < pixels.length; index += 4) {
          if (
            pixels[index] < 200 ||
            pixels[index + 1] < 200 ||
            pixels[index + 2] < 200
          ) {
            inkPixels += 1;
          }
        }
        return {
          inkPixels,
          fontStacksInlined: markup.includes('font-family'),
          canvasWidth: canvas.width,
          svgWidth: width,
        };
      },
      E2E_RASTER_STYLE_PROPERTIES,
    );
    await page.emulateMedia({ media: null });

    expect(result).not.toBeNull();
    // Ink present: string lines, bar lines and fret digits rasterise
    // (a blank canvas is the font/style fallback failure mode):
    expect(result!.inkPixels).toBeGreaterThan(500);
    // The font stacks rode into the serialised SVG (the isolated
    // document renders them — no webfonts are bundled to embed):
    expect(result!.fontStacksInlined).toBe(true);
    // The 2x raster scale (the canvas size is the CEIL of 2× the
    // fractional svg width — fractional print px are real):
    expect(result!.canvasWidth).toBe(Math.ceil(result!.svgWidth * 2));
  });

  test('the e2e style-inlining list stays a subset of the product whitelist', () => {
    // GIVEN the e2e's replica list (the rasterise contract replayed
    // in the page above):
    // THEN every property rides RASTER_STYLE_PROPERTIES — imported
    // at build time (the e2e CAN import src; the seed-songs
    // precedent): the replica never drifts ahead of the whitelist
    // it mirrors.
    const missing = E2E_RASTER_STYLE_PROPERTIES.filter(
      (property) => !RASTER_STYLE_PROPERTIES.includes(property),
    );
    expect(missing).toEqual([]);
  });
});

test.describe('header download flyout (owner lane)', () => {
  test('the Download trigger opens a two-row flyout with the owner vocabulary + the a11y contract', async ({
    page,
  }) => {
    await openEditor(page);

    // GIVEN the combined trigger (the two old buttons retired into
    // one): it carries the icon, the label and the collapsed state:
    const trigger = page.locator(DOWNLOAD_TRIGGER);
    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');

    // WHEN the trigger is clicked,
    // THEN the flyout opens with EXACTLY the two rows in the fixed
    // order (the vocabulary pin — the labels have no second copy:
    // both surfaces render through downloadFlyoutRows, the unit pin
    // in AppHeader.test.ts holds the constant):
    await trigger.click();
    const pop = page.locator('[data-testid="header-download-flyout"]');
    await expect(pop).toBeVisible();
    await expect(pop.locator('[role="menuitem"]')).toHaveCount(2);
    await expect(pop.locator('[data-testid="header-download-tef"]')).toHaveText(
      'Download .tef',
    );
    await expect(pop.locator('[data-testid="header-download-pdf"]')).toHaveText(
      'Download PDF',
    );
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    // AND focus lands on the first row (the lane's a11y addition —
    // the house menus leave focus on the trigger). Tolerance
    // bracketed at (16ms, 200ms] (review round 00320eb): the read
    // catches ABSENT focus management (a 200ms-deferred mutation
    // reddens it) but cannot discriminate useLayoutEffect from
    // useEffect — a synchronous click+read was tried and REJECTED:
    // preact's flush does not complete inside the dispatched
    // click's task, so it false-reds on real code. The layout
    // choice stands on the useDismiss doc's house rationale.
    expect(
      await page.evaluate(
        () => document.activeElement?.getAttribute('data-testid') ?? null,
      ),
    ).toBe('header-download-tef');

    // WHEN Escape fires,
    // THEN the flyout closes (the house useDismiss contract):
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    // AND focus RETURNS to the trigger (review round 00320eb: the
    // close path strands keyboard users on <body> otherwise):
    expect(
      await page.evaluate(
        () => document.activeElement?.getAttribute('data-testid') ?? null,
      ),
    ).toBe('header-download');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');

    // WHEN the trigger re-opens it and a click lands OUTSIDE,
    // THEN the flyout closes (the other half of useDismiss):
    await trigger.click();
    await expect(pop).toBeVisible();
    await page.locator('.appbar-logo').click();
    await expect(pop).toHaveCount(0);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  test('both rows fire their exports — the existing handlers ride unchanged', async ({
    page,
  }) => {
    await openEditor(page);

    // GIVEN the seed working song (Seed Riff):
    await expect(page.locator(SONG_TITLE)).toHaveText('Seed Riff');

    // WHEN the .tef row fires,
    // THEN the .tef download arrives (the tefIo handler — unchanged;
    // the exact .tef naming lane stays pinned by tef-import-export):
    await page.locator(DOWNLOAD_TRIGGER).click();
    const [tefDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-testid="header-download-tef"]').click(),
    ]);
    expect(tefDownload.suggestedFilename()).toMatch(/\.tef$/);

    // WHEN the PDF row fires (the flyout re-opened — the row click
    // closed it),
    // THEN the PDF download arrives under the editor's naming rule:
    await page.locator(DOWNLOAD_TRIGGER).click();
    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator(DOWNLOAD_PDF_ROW).click(),
    ]);
    expect(pdfDownload.suggestedFilename()).toBe('seed-riff.pdf');
  });
});

test.describe('multi-measure print parity + pipeline determinism (P5.7/P5.8 review round)', () => {
  test('page.pdf() page count equals the planner plan on the multi-measure song', async ({
    page,
  }) => {
    await openMultiMeasureSong(page);

    // GIVEN the planner's plan for the seeded song, computed in Node
    // from the SAME pure modules the app runs over the SAME
    // document the seeder wrote (plannedMultiMeasurePageCount):
    const plannedPageCount = plannedMultiMeasurePageCount();
    // THEN the pin must be MULTI-page (an N=1 plan observes nothing):
    expect(plannedPageCount).toBeGreaterThan(1);

    // WHEN the browser print pipeline renders the page (the print
    // stylesheet's fixed-height blocks — one per planned page;
    // format Letter — the owner-spec stock, mirroring @page):
    const pdf = await page.pdf({
      format: 'Letter',
      margin: {
        top: '12.7mm',
        right: '12.7mm',
        bottom: '12.7mm',
        left: '12.7mm',
      },
      printBackground: true,
    });

    // THEN the emitted page count equals the plan EXACTLY (the
    // block's 2px safety margin holds — no stray fragmentation
    // page, no swallowed page):
    const pdfPageCount = (
      pdf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) ?? []
    ).length;
    expect(pdfPageCount).toBe(plannedPageCount);
  });

  test('the multi-measure download carries every planned page and every system image', async ({
    page,
  }) => {
    await openMultiMeasureSong(page);

    // The print DOM side — beyond N=1 (the seed-riff pin above):
    await page.emulateMedia({ media: 'print' });
    const pageCount = await page.locator('.print-score .print-page').count();
    const systemCount = await page
      .locator('.print-score svg.print-system')
      .count();
    await page.emulateMedia({ media: null });
    expect(pageCount).toBeGreaterThan(1);

    // The export side — same plan, same systems (the hand-rolled
    // writer's pages and image XObjects match the print DOM):
    const pdf = await downloadPdfBytes(page);
    const text = pdf.toString('latin1');
    const pdfPageCount = (text.match(/\/Type\s*\/Page(?!s)/g) ?? []).length;
    expect(pdfPageCount).toBe(pageCount);
    const imageCount = (text.match(/\/Subtype\s*\/Image/g) ?? []).length;
    expect(imageCount).toBe(systemCount);
  });

  test('two in-session exports are byte-identical (the real pipeline is deterministic)', async ({
    page,
  }) => {
    await openMultiMeasureSong(page);

    // GIVEN two consecutive exports in the SAME session (the writer
    // fixtures pin byte-determinism of the WRITER alone; this pins
    // the REAL pipeline — rasterisation + placement + assembly —
    // end to end in the browser):
    const first = await downloadPdfBytes(page);
    const second = await downloadPdfBytes(page);

    // THEN the bytes are identical (the JPEG encode is
    // deterministic per browser build for identical pixels — the
    // rasterise module doc's determinism claim, observed on the
    // real pipeline, not just the writer fixtures):
    expect(first.equals(second)).toBe(true);
  });
});

test.describe('print-letter lane — legibility artifact (owner eyeball)', () => {
  test('the seed + a dense song composite into specs/screenshots/print-letter-4up.png', async ({
    page,
  }) => {
    // GATED like every other capture (module doc): the artifact is
    // the owner's eyeball pass, not a suite assertion — without the
    // env gate the test skips and the suite stays fast.
    test.skip(
      !ARTIFACTS,
      'gated — run with PDF_EXPORT_ARTIFACTS=1 to render the artifact',
    );

    // --- Sample 1: the product seed (Seed Riff — five 4/4 measures:
    // the solver packs 4 + 1 across two systems, one Letter page).
    await openEditor(page);
    // The viewport follows the P5.8 capture precedent (1280 × 1100):
    // the tall block fits the element capture. NOTE (measured, pre-
    // existing, NOT this lane's): below ~920px the header's action
    // cluster crushes the song-switcher trigger to ZERO width — the
    // switcher is unusable at narrow viewports regardless of the
    // print path (probed: 912px → 0px, 1000px → 41px, 1280px →
    // 92px); the artifact therefore keeps the wide viewport. The
    // crush is ledgered as an open P5 follow-up.
    await page.setViewportSize({ width: 1280, height: 1100 });
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('[data-testid="print-score"]')).toBeVisible();
    const seedShot = await page.locator('.print-score').screenshot();
    await page.emulateMedia({ media: null });

    // --- Sample 2: the dense print sample (eight full 4/4 measures
    // of 16ths — adjacent two-digit labels, the condense posture's
    // worst case; chords + a text line ride the floored classes).
    await seedSongs(page, [DENSE_PRINT_SONG]);
    await page.locator(SONG_SWITCHER_BUTTON).click();
    await page
      .locator(SWITCHER_RECENT_SONG)
      .filter({ hasText: DENSE_PRINT_SONG.title })
      .click();
    await expect(page.locator(SONG_TITLE)).toHaveText(DENSE_PRINT_SONG.title);
    await page.emulateMedia({ media: 'print' });
    const denseShot = await page.locator('.print-score').screenshot();
    await page.emulateMedia({ media: null });

    // --- Composite: the two samples side by side with captions,
    // drawn through the page's own canvas (the project ships no
    // image deps) and written as ONE PNG.
    const dataUrl = await page.evaluate(
      async ({ seed, dense }) => {
        const load = (base64: string): Promise<HTMLImageElement> =>
          new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () =>
              reject(new Error('artifact image failed to load'));
            image.src = `data:image/png;base64,${base64}`;
          });
        const [seedImage, denseImage] = await Promise.all([
          load(seed),
          load(dense),
        ]);
        const captionHeight = 32;
        const gap = 16;
        const canvas = document.createElement('canvas');
        canvas.width = seedImage.width + gap + denseImage.width;
        canvas.height =
          captionHeight + Math.max(seedImage.height, denseImage.height);
        const context = canvas.getContext('2d');
        if (context === null) {
          throw new Error('no canvas 2d context for the composite');
        }
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = '#1c2430';
        context.font = '600 15px system-ui, sans-serif';
        context.textBaseline = 'middle';
        context.fillText(
          'Seed Riff — 4/4, 4 measures per line (US Letter portrait)',
          4,
          captionHeight / 2,
        );
        context.fillText(
          'Dense sample — 16ths, two-digit labels (condense posture)',
          seedImage.width + gap + 4,
          captionHeight / 2,
        );
        context.drawImage(seedImage, 0, captionHeight);
        context.drawImage(denseImage, seedImage.width + gap, captionHeight);
        return canvas.toDataURL('image/png');
      },
      {
        seed: seedShot.toString('base64'),
        dense: denseShot.toString('base64'),
      },
    );
    await mkdir(SCREENSHOT_DIR, { recursive: true });
    await writeFile(
      join(SCREENSHOT_DIR, 'print-letter-4up.png'),
      Buffer.from(dataUrl.split(',')[1], 'base64'),
    );
  });
});

test.describe('print-floor literal — the owner 7.5pt spec observed on BOTH output paths', () => {
  test('the browser-print path renders the floor text at the literal 7.5pt paper (the cap never binds — observed in Chromium)', async ({
    page,
  }) => {
    await openEditor(page);
    await page.emulateMedia({ media: 'print' });

    // GIVEN the live print DOM at @media print: the svg's RENDERED
    // box (whatever the stylesheet's max-width:100% actually does to
    // it) against its viewBox — the observed user-unit→px scale —
    // and the floor text class's font-size attribute (the owner's
    // list: fret digits, chord/text glyphs, measure numbers; the
    // time-signature digits are NOT on the floor list):
    const probe = await page.evaluate((floorPx: number) => {
      const svg = document.querySelector<SVGSVGElement>(
        '.print-score svg.print-system',
      );
      if (svg === null) {
        return null;
      }
      const rect = svg.getBoundingClientRect();
      const scale = rect.width / svg.viewBox.baseVal.width;
      let floorNodes = 0;
      for (const text of svg.querySelectorAll('text')) {
        const fontSize = Number.parseFloat(
          text.getAttribute('font-size') ?? '',
        );
        if (Number.isFinite(fontSize) && Math.abs(fontSize - floorPx) < 1e-6) {
          floorNodes += 1;
        }
      }
      return { scale, floorNodes };
    }, PRINT_TEXT_FONT_FLOOR_PX);
    await page.emulateMedia({ media: null });

    expect(probe).not.toBeNull();
    // THEN the floor class IS on the svg at the floor px (the print
    // lane's font override rides — no zero-node vacuous pass):
    expect(probe!.floorNodes).toBeGreaterThan(0);
    // AND the observed scale is the full print scale (the cap does
    // NOT bind — the reservation fold keeps the natural width at or
    // under the content width, so max-width:100% never shrinks):
    expect(probe!.scale).toBeCloseTo(0.8, 6);
    // AND the floor text's paper pt is the chain LITERAL: 12.5
    // layout px × 0.8 scale × 0.75 px→pt = 7.5pt (the owner's second
    // floor ruling) — the pre-fold code
    // landed ~7.94pt here (725.6px of natural width against the
    // 720px cap):
    const floorPt = probe!.scale * PRINT_TEXT_FONT_FLOOR_PX * PRINT_PX_TO_PT;
    expect(floorPt).toBeGreaterThanOrEqual(7.5);
  });

  test('the PDF writer places the system at the natural width × 0.75 — the cap never binds on the writer path (observed in the bytes)', async ({
    page,
  }) => {
    await openEditor(page);

    // GIVEN the writer's placement operators (q w 0 0 h x y cm /Im0
    // Do Q — pdfWriter.ts; the ONLY q…cm site in the stream, text
    // rides BT/Tf/Td): the first image placement's width IS the
    // placed system width in pt:
    const pdf = await downloadPdfBytes(page);
    const match = pdf
      .toString('latin1')
      .match(/q ([\d.]+) 0 0 [\d.]+ [\d.-]+ [\d.-]+ cm/);
    expect(match).not.toBeNull();
    const placedWidthPt = Number.parseFloat(match![1]);

    // THEN the placed width is the NATURAL width × px→pt (720 ×
    // 0.75 = 540 — the Letter content width in pt: 612 − 2×36
    // margin), NOT a shrunken one: the raster draws the svg at its
    // width attribute (layout.width × PRINT_SCALE) and the
    // placement scales it by placed/attribute = 1, so the floor
    // chain (12.5 × 0.8 × 0.75 = 7.5pt — pinned in
    // printPagination.test.ts) lands at its literal 7.5pt on paper
    // too, not just the browser path:
    expect(placedWidthPt).toBeCloseTo(
      PRINT_CONTENT_WIDTH_PX * PRINT_PX_TO_PT,
      6,
    );
  });
});
