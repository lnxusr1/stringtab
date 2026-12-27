/**
 * P3.6 phase-record capture: the phone-width + touch-entry evidence
 * (06 Phase 3 exit criterion "Responsive": "full editing flow usable
 * on a phone-width viewport (touch capture evidence); 05 Q1 fret-pad
 * usability pass bar met").
 *
 * WHAT THIS CAPTURES vs WHAT THE OWNER OWNS:
 *  - This driver PROVES THE PROTOTYPE WORKS: phone-width chrome, the
 *    auto-opened fret pad, touch taps placing notes, fret buttons
 *    setting the selected note, the drawer, the light theme.
 *  - The 05 Q1 PASS BAR ("5 users place 10 notes error-free") is an
 *    OWNER-RUN usability check — no driver can conjure five users.
 *    Its status is recorded as PENDING-OWNER in the P3.6 chunk
 *    report; the captures below are the prototype evidence the bar
 *    is run against.
 *
 * Touch semantics: the context is hasTouch + isMobile — every
 * interaction below is a real touchscreen tap (Playwright's
 * locator.tap / touchscreen.tap), never a synthetic mouse click.
 *
 * Walks the REAL prod preview build (the P1/P3 demo-driver pattern):
 *   npm run demo:p3responsive    # builds if dist/ is missing
 * Captures land in specs/fixtures/demos/p3/responsive/ (overwrite —
 * deterministic fixture, fixed viewport, fixed touch order).
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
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
  'responsive',
);
const DIST_INDEX = path.join(REPO_ROOT, 'dist', 'index.html');
const PREVIEW_URL = 'http://localhost:4173';

/** Phone-width viewport (iPhone-class logical size; 05 pins none —
 *  recorded judgment call, same as the CSS breakpoint's sibling). */
const VIEWPORT = { width: 390, height: 844 };

/** The fret values the ten touch cycles set (varying — a constant
 *  fret would hide a mis-wired button). */
const FRET_CYCLE = [2, 5, 0, 7, 3, 9, 1, 6, 4, 8];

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
    const context = await browser.newContext({
      viewport: VIEWPORT,
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await page.goto(PREVIEW_URL);
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

    // --- 01: the phone-width shell (chrome reflow + auto-open pad).
    await page.waitForTimeout(250);
    await page.screenshot({
      path: path.join(OUT_DIR, 'p3-r-01-phone-shell.png'),
    });

    // The pad auto-opened on entering the narrow breakpoint, and its
    // targets meet the ergonomics floor (44px — Apple HIG).
    await expect(page.locator('[data-testid="fret-pad"]')).toBeVisible();
    const firstButton = page.locator('[data-testid="fret-pad-button-0"]');
    const buttonBox = await firstButton.boundingBox();
    expect(buttonBox).not.toBeNull();
    expect(buttonBox.height).toBeGreaterThanOrEqual(44);
    expect(buttonBox.width).toBeGreaterThanOrEqual(44);
    await page
      .locator('[data-testid="fret-pad"]')
      .screenshot({ path: path.join(OUT_DIR, 'p3-r-02-fret-pad-targets.png') });

    // --- Room for ten PLACEMENTS: FR-3.2.3 auto-fill completes a
    // measure on the first placement, so each touched measure takes
    // ONE note. The seed's m0/m2/m3 are full (a tap there would edit
    // an existing note, not place one) and m1 holds two quarters —
    // so the ten cycles ride m1 + nine inserted measures.
    const insertMeasure = async () => {
      await page.locator('[data-testid="measure-menu-trigger"]').tap();
      await page.locator('[data-action="insert-measure-after"]').tap();
    };
    for (let i = 0; i < 9; i++) {
      await insertMeasure();
    }

    // --- The ten touch cycles: tap a slot (string + measure come
    // from the canvas), tap a fret button (the pad edits the
    // selection). Each cycle asserts the selection moved and the
    // selected glyph carries the fret just set.
    const TARGET_MEASURES = [1, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    for (let cycle = 0; cycle < FRET_CYCLE.length; cycle++) {
      const fret = FRET_CYCLE[cycle];
      await page
        .locator(`[data-measure-hit="${TARGET_MEASURES[cycle]}"]`)
        .tap();
      // The tap placed + selected: the pad's header names the target.
      await expect(
        page.locator('[data-testid="fret-pad-selection"]'),
      ).not.toHaveText('Tap a slot or note on the score first');
      await page.locator(`[data-testid="fret-pad-button-${fret}"]`).tap();
      await expect
        .poll(async () =>
          page
            .locator('[data-note][data-selected="true"]')
            .first()
            .textContent(),
        )
        .toBe(String(fret));
      if (cycle === 4) {
        await page.screenshot({
          path: path.join(OUT_DIR, 'p3-r-03-touch-entry-midway.png'),
        });
      }
    }
    await page.screenshot({
      path: path.join(OUT_DIR, 'p3-r-04-ten-notes-placed.png'),
    });

    // --- 05: the sidebar drawer (summoned surface at phone width).
    await page.locator('[data-testid="sidebar-toggle"]').tap();
    await expect(page.locator('[data-zone="sidebar"]')).toBeVisible();
    await page.screenshot({
      path: path.join(OUT_DIR, 'p3-r-05-sidebar-drawer.png'),
    });
    await page.locator('[data-testid="sidebar-toggle"]').tap();

    // --- 06: the light theme at phone width (FR-7.3 on the reflow).
    await page.locator('[data-testid="account-menu-button"]').tap();
    await page.locator('[data-testid="theme-set-light"]').tap();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.screenshot({
      path: path.join(OUT_DIR, 'p3-r-06-phone-light-theme.png'),
    });

    console.log('Captures written to', OUT_DIR);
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
