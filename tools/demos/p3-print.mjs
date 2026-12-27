/**
 * P3.6 phase-record capture: the print evidence (06 Phase 3 exit
 * criterion "print stylesheet produces a sane PDF via browser print";
 * FR-7.2/FR-7.3 + FR-12.1.2 Print slot + FR-3.4.3).
 *
 * WHAT THIS PRODUCES:
 *  - `song-print.pdf` — a REAL headless-Chromium print-to-pdf of the
 *    prod build's editor (the seed song): the print stylesheet's
 *    chrome-hide list + the per-system print render path (PrintScore)
 *    produce the document. Assertions in-script: non-trivial size,
 *    ≥1 page object, the print-media chrome is actually hidden (a
 *    computed-style probe under emulateMedia('print')), and the print
 *    medium forces the light color scheme (P3.6 review item 2 — the
 *    "dark margin ring" fix).
 *  - `p3-print-media.png` — the print-media SCREENSHOT (the visual
 *    check: chrome gone, score alone, systems stacked per page break).
 *
 * "Sane" is a visual judgment — the PNG is the human-checkable half;
 * the script pins the mechanical half. Re-runnable: fixed fixture,
 * fixed viewport, deterministic overwrite.
 *
 * Usage:  npm run demo:p3print   # builds if dist/ is missing
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { expect } from '@playwright/test';

const REPO_ROOT = path.resolve(
  fileURLToPath(new URL('../..', import.meta.url)),
);
const OUT_DIR = path.join(
  REPO_ROOT,
  'specs',
  'fixtures',
  'demos',
  'p3',
  'print',
);
const DIST_INDEX = path.join(REPO_ROOT, 'dist', 'index.html');
const PREVIEW_URL = 'http://localhost:4173';

async function waitForHttp(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return;
      }
    } catch {
      // Server not up yet — keep polling.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Server at ${url} did not become ready in ${timeoutMs}ms`);
}

async function isReachable(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

function ensureProdBuild() {
  if (existsSync(DIST_INDEX)) {
    return;
  }
  console.log('dist/ missing — running `npm run build` first…');
  const result = spawnSync('npm', ['run', 'build'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error('npm run build failed — cannot capture the prod build');
  }
}

async function startPreviewIfNeeded() {
  if (await isReachable(PREVIEW_URL)) {
    console.log(`Reusing the preview server already at ${PREVIEW_URL}`);
    return null;
  }
  const child = spawn(
    'npm',
    ['run', 'preview', '--', '--port', '4173', '--strictPort'],
    {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      detached: true,
    },
  );
  await waitForHttp(PREVIEW_URL);
  return child;
}

async function main() {
  ensureProdBuild();
  await mkdir(OUT_DIR, { recursive: true });
  const preview = await startPreviewIfNeeded();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(PREVIEW_URL);
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    // The Print slot is live (FR-12.1.2).
    await expect(page.locator('[data-testid="header-print"]')).toBeEnabled();

    // --- The mechanical half: print-media chrome is hidden.
    await page.emulateMedia({ media: 'print' });
    const chromeHidden = await page.evaluate(() => {
      const zones = [
        '[data-zone="header"]',
        '[data-zone="toolbar"]',
        '[data-zone="statusbar"]',
        '[data-zone="sidebar"]',
      ];
      return zones.every(
        (selector) =>
          getComputedStyle(document.querySelector(selector)).display === 'none',
      );
    });
    expect(chromeHidden, 'print media hides the chrome zones').toBe(true);
    // P3.6 review item 2: the print medium forces the LIGHT color
    // scheme — :root's dark value painted the page-margin canvas dark
    // around the white page (the "dark margin ring").
    const printColorScheme = await page.evaluate(
      () => getComputedStyle(document.documentElement).colorScheme,
    );
    expect(printColorScheme, 'print media forces the light color scheme').toBe(
      'light',
    );
    // The print render path is the visible score in print media.
    await expect(page.locator('[data-testid="print-score"]')).toBeVisible();
    const systemCount = await page
      .locator('[data-testid="print-score"] svg.print-system')
      .count();
    expect(systemCount, 'print systems render').toBeGreaterThan(0);

    // --- The visual half: the print-media screenshot.
    await page.screenshot({ path: path.join(OUT_DIR, 'p3-print-media.png') });
    await page.emulateMedia({ media: null });

    // --- The artifact: headless print-to-pdf.
    const pdfPath = path.join(OUT_DIR, 'song-print.pdf');
    await page.pdf({
      path: pdfPath,
      format: 'A4',
      margin: {
        top: '12.7mm',
        right: '12.7mm',
        bottom: '12.7mm',
        left: '12.7mm',
      },
      printBackground: true,
    });
    const info = await stat(pdfPath);
    expect(info.size, 'pdf is non-trivial').toBeGreaterThan(4096);
    const bytes = await readFile(pdfPath);
    const text = bytes.toString('latin1');
    // Page objects: /Type /Page entries minus the /Type /Pages tree.
    const pages = (text.match(/\/Type\s*\/Page(?!s)/g) ?? []).length;
    expect(pages, 'pdf carries at least one page').toBeGreaterThanOrEqual(1);
    console.log(
      `Print evidence written to ${OUT_DIR} (${pages} page object(s), ${info.size} bytes)`,
    );
  } finally {
    await browser.close();
    if (preview !== null) {
      try {
        process.kill(-preview.pid);
      } catch {
        // Already gone.
      }
    }
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
