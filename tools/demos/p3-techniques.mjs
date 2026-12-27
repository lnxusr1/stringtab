/**
 * P3 phase-record capture: the technique showcase (06 Phase 3 exit
 * criterion P3.2 — "every FR-4.x technique renders correctly"; the
 * TEF round-trip half of the criterion is proven by
 * src/core/tef/technique-roundtrip.test.ts).
 *
 * Walks the P3.2 demo list against the PROD preview build (`vite
 * preview` serving `dist/` — the same server the e2e suite uses) and
 * saves one PNG per evidence item into
 * specs/fixtures/demos/p3/techniques/. Re-runnable: every run
 * overwrites the captures deterministically (fixed fixture data,
 * fixed viewport, no timing-dependent pixels) — the P1 walkthrough
 * pattern (tools/demos/p1-walkthrough.mjs).
 *
 * Usage:
 *   npm run demo:p3                     # builds if dist/ is missing
 *   npm run build && npm run demo:p3    # explicit fresh-build sequence
 *
 * The script is a plain Playwright driver (no test runner): the e2e
 * suite keeps asserting, this captures. The showcase document is the
 * committed JSON fixture, injected through the REAL hydration path
 * (IndexedDB working-song record) — the P1 precedent.
 *
 * Capture inventory + FR mapping: see
 * specs/fixtures/demos/p3/techniques/README.md.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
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
  'techniques',
);
const SHOWCASE_FIXTURE = path.join(OUT_DIR, 'showcase-document.json');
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

async function openPage(browser) {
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
  return { context, page, consoleErrors };
}

async function openWithSong(browser, record) {
  const session = await openPage(browser);
  await injectSongAsWorkingSong(session.page, record);
  await session.page.reload();
  await expect(
    session.page.locator('[data-testid="editor-shell"]'),
  ).toBeVisible();
  await expect(session.page.locator('[data-testid="song-title"]')).toHaveText(
    record.title,
  );
  return { ...session, record };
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

/** Note count the fixture carries (the renderer draws every note). */
function countNoteGlyphs(record) {
  return record.document.tracks.reduce(
    (total, track) =>
      total +
      track.measures.reduce(
        (measureTotal, measure) =>
          measureTotal +
          measure.voices.reduce(
            (voiceTotal, voice) => voiceTotal + voice.notes.length,
            0,
          ),
        0,
      ),
    0,
  );
}

// ---------------------------------------------------------------------
// Capture sections
// ---------------------------------------------------------------------

/** The showcase render: every FR-4.x glyph family on one track,
 *  default zoom + a 2× detail. Assertions double as evidence (the
 *  counts ARE the FR-12.6 vocabulary). */
async function captureShowcaseRender(browser, showcase) {
  console.log('Section: technique showcase render (FR-4.x / FR-12.6)');
  const { context, page, consoleErrors } = await openWithSong(
    browser,
    showcase,
  );
  try {
    expect(consoleErrors, 'showcase hydration console errors').toEqual([]);

    const canvas = page.locator('[data-zone="canvas"]');
    // 16 notes (4 measures × 4 quarters); 9 band glyphs (the 2 fret-label
    // decorations — vibrato ∼, harmonic <n> — are note text, not band
    // glyphs); the FR-12.6 family counts below.
    await expect(canvas.locator('svg g.note')).toHaveCount(
      countNoteGlyphs(showcase),
    );
    await expect(canvas.locator('svg g.technique')).toHaveCount(9);
    await expect(
      canvas.locator('svg g.technique[data-technique="bend"]'),
    ).toHaveCount(2);
    await expect(
      canvas.locator('svg g.technique[data-technique="bend-release"]'),
    ).toHaveCount(1);
    await expect(
      canvas.locator('svg g.technique[data-technique="slide"]'),
    ).toHaveCount(2);
    await expect(
      canvas.locator('svg g.technique[data-technique="hammer-on"]'),
    ).toHaveCount(1);
    await expect(
      canvas.locator('svg g.technique[data-technique="pull-off"]'),
    ).toHaveCount(1);
    await expect(
      canvas.locator('svg g.technique[data-technique="tremolo-bar"]'),
    ).toHaveCount(1);
    await expect(
      canvas.locator('svg g.technique[data-technique="palm-mute"]'),
    ).toHaveCount(1);

    // §11 ratio labels on the bend glyphs (scoped to g.technique —
    // measure numbers share the bare digits).
    await expect(
      canvas.locator('svg g.technique text:text-is("1/2")'),
    ).toHaveCount(1);
    await expect(
      canvas.locator('svg g.technique text:text-is("1/4")'),
    ).toHaveCount(1);
    await expect(
      canvas.locator('svg g.technique text:text-is("1")'),
    ).toHaveCount(1);
    // FR-12.6.4 fret-label decorations: vibrato ∼ suffix, harmonic <n>.
    await expect(canvas.locator('svg g.note text:text-is("0∼")')).toHaveCount(
      1,
    );
    await expect(canvas.locator('svg g.note text:text-is("<5>")')).toHaveCount(
      1,
    );

    await capturePage(page, 'p3-01-technique-showcase-full.png', {
      fullPage: true,
    });

    // 2× detail (zoom stepper — scale transform, no re-layout).
    await page.locator('[data-testid="zoom-in"]').click();
    await page.locator('[data-testid="zoom-in"]').click();
    await expect(canvas.locator('svg')).toBeVisible();
    await captureElement(canvas, 'p3-02-technique-showcase-zoom-2x.png');

    expect(consoleErrors, 'showcase render console errors').toEqual([]);
  } finally {
    await context.close();
  }
}

/** The entry path (FR-3.2.x / FR-12.8): right-click → Technique ▸ →
 *  Bend ▸ → apply. The applied glyph proves the menu → model → render
 *  chain end to end. */
async function captureTechniqueMenu(browser, showcase) {
  console.log('Section: technique entry via context menu (FR-3.2.x/12.8)');
  const { context, page, consoleErrors } = await openWithSong(
    browser,
    showcase,
  );
  try {
    // m2n3 is the plain note after the showcase's bend-1 glyph.
    await page
      .locator('.canvas-zone [data-note="m2n3"]')
      .click({ button: 'right' });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();

    await menu.locator('[data-action="technique"]').click();
    await expect(menu.getByText('Hammer-on')).toBeVisible();
    await capturePage(page, 'p3-03-technique-menu-vocabulary.png');

    await menu.getByText('Bend ▸').click();
    await expect(menu.getByText('Bend 3/4')).toBeVisible();
    await capturePage(page, 'p3-04-technique-menu-magnitudes.png');

    await menu.getByText('Bend 3/4').click();
    await expect(menu).toHaveCount(0);
    // The applied glyph: a third bend, labelled 3/4.
    const canvas = page.locator('[data-zone="canvas"]');
    await expect(
      canvas.locator('svg g.technique[data-technique="bend"]'),
    ).toHaveCount(3);
    await expect(
      canvas.locator('svg g.technique text:text-is("3/4")'),
    ).toHaveCount(1);

    await capturePage(page, 'p3-05-technique-applied-via-menu.png', {
      fullPage: true,
    });
    expect(consoleErrors, 'technique menu console errors').toEqual([]);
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

  const showcase = JSON.parse(await readFile(SHOWCASE_FIXTURE, 'utf8'));
  const browser = await chromium.launch();
  try {
    await captureShowcaseRender(browser, showcase);
    await captureTechniqueMenu(browser, showcase);
  } finally {
    await browser.close();
    if (preview) {
      killProcessTree(preview);
    }
  }

  console.log(
    `\nDone — ${capturedFiles.length} captures under specs/fixtures/demos/p3/techniques/:`,
  );
  for (const name of capturedFiles) {
    console.log(`  ${name}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
