/**
 * P3 phase-record capture: the chord showcase (06 Phase 3 exit
 * criterion P3.3 — "Chords: FR-11.1–11.4 demoable"; the TEF
 * round-trip half of the criterion is proven by
 * src/core/tef/chord-roundtrip.test.ts + the sync suite's chord
 * import/export test).
 *
 * Walks the P3.3 demo list against the PROD preview build (`vite
 * preview` serving `dist/` — the same server the e2e suite uses) and
 * saves one PNG per evidence item into
 * specs/fixtures/demos/p3/chords/. Re-runnable: every run overwrites
 * the captures deterministically (fixed fixture data, fixed viewport,
 * no timing-dependent pixels) — the P1/P3.2 walkthrough pattern
 * (tools/demos/p1-walkthrough.mjs, tools/demos/p3-techniques.mjs).
 *
 * Usage:
 *   npm run demo:p3chords              # builds if dist/ is missing
 *   npm run build && npm run demo:p3chords
 *
 * The showcase document is INLINE (small — unlike the technique
 * showcase's committed fixture): a 4-measure guitar riff with chord
 * symbols at five positions. The script is a plain Playwright driver
 * (no test runner): the e2e suite (tests/e2e/chords.spec.ts) keeps
 * asserting, this captures.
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
  'chords',
);
const DIST_INDEX = path.join(REPO_ROOT, 'dist', 'index.html');
const PREVIEW_URL = 'http://localhost:4173';

/** Viewport for every capture — fixed so reruns are pixel-stable. */
const VIEWPORT = { width: 1440, height: 900 };

/**
 * IndexedDB constants mirroring src/app/storage/idb.ts (the source of
 * truth — the prod bundle imports it; this standalone driver cannot,
 * so they are duplicated here ON PURPOSE and must stay in sync).
 */
const IDB = {
  dbName: 'stringtab',
  // Mirrors src/app/storage/idb.ts DATABASE_VERSION — v2 since P2.4
  // (outbox + session stores). Opening v1 against an app-booted v2
  // database throws VersionError (the app opens the DB on boot).
  dbVersion: 2,
  songsStore: 'songs',
  metaStore: 'meta',
  pointerKey: 'currentSongId',
};

/** Fixed epoch-ms (2025-01-01T00:00:00Z) — determinism per the P1
 *  walkthrough convention. */
const FIXED_UPDATED_AT = 1735689600000;

const QUARTER = { base: 'quarter', dots: 0, triplet: false };

/** The showcase document (inline — small): the seed riff's measure
 *  shapes + chord symbols at five positions (FR-11.1). Chord positions
 *  are sixteenth-grid indices (0 = beat 1; 4 = beat 2; 8 = beat 3). */
const SHOWCASE_DOCUMENT = {
  id: 'demo-chords-0001',
  title: 'Chord Showcase',
  document: {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    chords: [
      { measureIndex: 0, position: 0, symbol: 'Em', trackId: 'demo-guitar' },
      { measureIndex: 0, position: 8, symbol: 'G', trackId: 'demo-guitar' },
      { measureIndex: 1, position: 4, symbol: 'D', trackId: 'demo-guitar' },
      { measureIndex: 2, position: 0, symbol: 'C', trackId: 'demo-guitar' },
      { measureIndex: 3, position: 8, symbol: 'Am', trackId: 'demo-guitar' },
    ],
    tracks: [
      {
        id: 'demo-guitar',
        name: 'Guitar (Standard E)',
        instrument: {
          kind: 'fretted',
          instrumentId: 'guitar',
          tuning: {
            strings: [40, 45, 50, 55, 59, 64],
            names: ['E', 'A', 'D', 'G', 'B', 'e'],
          },
        },
        connected: true,
        measures: [
          {
            clef: 'tab',
            voices: [
              {
                notes: [
                  { string: 5, fret: 0, duration: QUARTER },
                  { string: 4, fret: 0, duration: QUARTER },
                  { string: 3, fret: 0, duration: QUARTER },
                  { string: 2, fret: 0, duration: QUARTER },
                ],
              },
            ],
          },
          {
            clef: 'tab',
            voices: [
              {
                notes: [
                  { string: 5, fret: 2, duration: QUARTER },
                  { string: 4, fret: 2, duration: QUARTER },
                ],
              },
            ],
          },
          {
            clef: 'tab',
            voices: [
              {
                notes: [
                  { string: 3, fret: 0, duration: QUARTER },
                  { string: 2, fret: 1, duration: QUARTER },
                ],
              },
            ],
          },
          {
            clef: 'tab',
            voices: [
              {
                notes: [
                  { string: 5, fret: 0, duration: QUARTER },
                  { string: 4, fret: 1, duration: QUARTER },
                  { string: 3, fret: 2, duration: QUARTER },
                  { string: 2, fret: 3, duration: QUARTER },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
};

/** The five showcase symbols + positions (the evidence assertions). */
const SHOWCASE_CHORDS = [
  { measure: 0, position: 0, symbol: 'Em' },
  { measure: 0, position: 8, symbol: 'G' },
  { measure: 1, position: 4, symbol: 'D' },
  { measure: 2, position: 0, symbol: 'C' },
  { measure: 3, position: 8, symbol: 'Am' },
];

// ---------------------------------------------------------------------
// Server + build management (P1 walkthrough pattern)
// ---------------------------------------------------------------------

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
      // detached + process-group kill: `npm run preview` is a wrapper
      // chain; a plain SIGTERM to npm orphans vite holding the port.
      detached: true,
    },
  );
  await Promise.race([
    waitForHttp(PREVIEW_URL),
    new Promise((resolve, reject) => {
      child.once('exit', (code) => {
        if (code !== null) {
          reject(new Error(`Preview server exited early (code ${code})`));
        }
      });
    }),
  ]);
  return child;
}

function killProcessTree(child) {
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {
      // Already gone.
    }
  }
}

// ---------------------------------------------------------------------
// IndexedDB helpers (P1 walkthrough pattern — the real boot path)
// ---------------------------------------------------------------------

async function injectSongAsWorkingSong(page, record) {
  await page.evaluate(
    async ({
      record,
      dbName,
      dbVersion,
      songsStore,
      metaStore,
      pointerKey,
    }) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(dbName, dbVersion);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const songsTransaction = db.transaction(songsStore, 'readwrite');
        songsTransaction.objectStore(songsStore).put(record);
        await new Promise((resolve, reject) => {
          songsTransaction.oncomplete = () => resolve();
          songsTransaction.onerror = () => reject(songsTransaction.error);
        });
        const metaTransaction = db.transaction(metaStore, 'readwrite');
        metaTransaction.objectStore(metaStore).put(record.id, pointerKey);
        await new Promise((resolve, reject) => {
          metaTransaction.oncomplete = () => resolve();
          metaTransaction.onerror = () => reject(metaTransaction.error);
        });
      } finally {
        db.close();
      }
    },
    {
      record: { ...record, updatedAt: FIXED_UPDATED_AT },
      dbName: IDB.dbName,
      dbVersion: IDB.dbVersion,
      songsStore: IDB.songsStore,
      metaStore: IDB.metaStore,
      pointerKey: IDB.pointerKey,
    },
  );
}

async function openWithSong(browser, record) {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => consoleErrors.push(String(error)));
  // Navigate FIRST: IndexedDB is denied on about:blank (the P1
  // walkthrough navigates before injecting for the same reason).
  await page.goto(PREVIEW_URL);
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  await injectSongAsWorkingSong(page, record);
  await page.reload();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  await expect(page.locator('[data-testid="song-title"]')).toHaveText(
    record.title,
  );
  return { context, page, consoleErrors };
}

// ---------------------------------------------------------------------
// Capture helpers
// ---------------------------------------------------------------------

const capturedFiles = [];

function logCapture(name) {
  capturedFiles.push(name);
  console.log(`  ✓ ${name}`);
}

async function capturePage(page, name, options = {}) {
  await page.screenshot({ path: path.join(OUT_DIR, name), ...options });
  logCapture(name);
}

async function captureElement(locator, name) {
  await locator.screenshot({ path: path.join(OUT_DIR, name) });
  logCapture(name);
}

// ---------------------------------------------------------------------
// Capture sections
// ---------------------------------------------------------------------

/** The showcase render (FR-11.1/FR-12.7.3): five symbols at their
 *  beat positions. The data-chord ids + positions ARE the evidence
 *  (FR-12.7.3 centering: each symbol's centerX matches its slot). */
async function captureShowcaseRender(browser) {
  console.log('Section: chord showcase render (FR-11.1/FR-12.7.3)');
  const { context, page, consoleErrors } = await openWithSong(
    browser,
    SHOWCASE_DOCUMENT,
  );
  try {
    expect(consoleErrors, 'showcase hydration console errors').toEqual([]);
    const canvas = page.locator('[data-zone="canvas"]');
    await expect(canvas.locator('svg g.chords text')).toHaveCount(
      SHOWCASE_CHORDS.length,
    );
    for (const chord of SHOWCASE_CHORDS) {
      const id = `c${chord.measure}p${chord.position}i0`;
      await expect(canvas.locator(`[data-chord="${id}"]`)).toHaveText(
        chord.symbol,
      );
    }
    await capturePage(page, 'p3-01-chord-showcase-full.png', {
      fullPage: true,
    });
    expect(consoleErrors, 'showcase render console errors').toEqual([]);
  } finally {
    await context.close();
  }
}

/** The sidebar library (FR-11.2/FR-12.3.1): the collapsed-by-default
 *  section, expanded — the 26-shape grid + the armed click-to-insert
 *  state. */
async function captureLibraryAndArmed(browser) {
  console.log('Section: chord library + click-to-insert (FR-11.2/FR-12.3.1)');
  const { context, page, consoleErrors } = await openWithSong(
    browser,
    SHOWCASE_DOCUMENT,
  );
  try {
    const section = page.locator('[data-section="chord-library"]');
    // FR-12.3.1: collapsed by default.
    await expect(section.locator('.section-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await section.locator('.section-toggle').click();
    await expect(section.locator('.section-body')).toBeVisible();

    // FR-11.2 / 06 P3 exit: ≥ 20 common shapes render as glyphs.
    const items = section.locator('button.chord-library-item');
    const itemCount = await items.count();
    expect(itemCount).toBeGreaterThanOrEqual(20);
    await captureElement(section, 'p3-02-chord-library-sidebar.png');

    // Click-to-insert: arm Am, capture the armed state, then place it
    // on the score (the entry completes — the armed hint clears).
    await page.locator('[data-testid="chord-library-Am"]').click();
    await expect(
      page.locator('[data-testid="chord-library-armed"]'),
    ).toContainText('Armed: Am');
    await captureElement(section, 'p3-03-chord-armed-sidebar.png');

    // m1 slots 8..15 are empty (two quarters + empty half) — click at
    // 0.6 of the measure width (slot 9).
    const hit = page.locator('[data-measure-hit="1"]');
    const box = await hit.boundingBox();
    await hit.click({
      position: { x: box.width * 0.6, y: box.height * 0.5 },
    });
    await expect(
      page.locator('[data-testid="chord-library-armed"]'),
    ).toHaveCount(0);
    await expect(page.locator('.canvas-zone [data-chord="c1p9i0"]')).toHaveText(
      'Am',
    );
    expect(consoleErrors, 'library console errors').toEqual([]);
  } finally {
    await context.close();
  }
}

/** The symbol-entry dialog (FR-11.1): grammar validation + the FR-11.2
 *  library preview. */
async function captureEntryDialog(browser) {
  console.log('Section: chord entry dialog (FR-11.1)');
  const { context, page, consoleErrors } = await openWithSong(
    browser,
    SHOWCASE_DOCUMENT,
  );
  try {
    const hit = page.locator('[data-measure-hit="1"]');
    const box = await hit.boundingBox();
    await hit.click({
      button: 'right',
      position: { x: box.width * 0.9, y: box.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="chord-insert"]').click();

    const dialog = page.locator('[data-testid="chord-dialog"]');
    await expect(dialog).toBeVisible();
    // Invalid input: the error line + disabled OK (basic grammar).
    await page
      .locator('[data-testid="chord-dialog-input"]')
      .fill('not a chord');
    await expect(
      page.locator('[data-testid="chord-dialog-error"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-testid="chord-dialog-ok"]'),
    ).toBeDisabled();
    await captureElement(dialog, 'p3-04-chord-dialog-invalid.png');

    // A library symbol: the FR-11.2 diagram preview appears.
    await page.locator('[data-testid="chord-dialog-input"]').fill('Am');
    await expect(
      page.locator('[data-testid="chord-dialog-preview"] svg'),
    ).toBeVisible();
    await captureElement(dialog, 'p3-05-chord-dialog-preview.png');

    // Insert: the symbol lands at the right-clicked position (slot 14).
    await page.locator('[data-testid="chord-dialog-ok"]').click();
    await expect(
      page.locator('.canvas-zone [data-chord="c1p14i0"]'),
    ).toHaveText('Am');
    expect(consoleErrors, 'dialog console errors').toEqual([]);
  } finally {
    await context.close();
  }
}

// ---------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------

async function main() {
  ensureProdBuild();
  const preview = await startPreviewIfNeeded();
  await mkdir(OUT_DIR, { recursive: true });

  const browser = await chromium.launch();
  try {
    await captureShowcaseRender(browser);
    await captureLibraryAndArmed(browser);
    await captureEntryDialog(browser);
  } finally {
    await browser.close();
    if (preview) {
      killProcessTree(preview);
    }
  }

  console.log(
    `\nDone — ${capturedFiles.length} captures under specs/fixtures/demos/p3/chords/:`,
  );
  for (const name of capturedFiles) {
    console.log(`  ${name}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
