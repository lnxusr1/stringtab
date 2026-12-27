/**
 * P1 phase-close recorded walkthrough (06 Phase 1 exit criterion 1:
 * "demoable in a recorded walkthrough (script + screen capture
 * committed under `specs/fixtures/demos/p1/`)").
 *
 * Walks the P1 demo list against the PROD preview build (`vite
 * preview` serving `dist/` — the same server the e2e suite uses) and
 * saves one PNG per evidence item into specs/fixtures/demos/p1/.
 * Re-runnable: every run overwrites the captures deterministically
 * (fixed fixture data, fixed viewport, no timing-dependent pixels).
 *
 * Usage:
 *   npm run demo:p1                     # builds if dist/ is missing
 *   npm run build && npm run demo:p1    # explicit fresh-build sequence
 *
 * The script is a plain Playwright driver (no test runner): the e2e
 * suite keeps asserting, this captures. Where a P1 surface is
 * DEV-only (the `#validation-songs` route), the capture uses the same
 * IndexedDB injection the prod e2e uses — the real hydration path —
 * instead of the dev route (unreachable in prod builds by design,
 * chunk-2 precedent).
 *
 * Capture inventory + FR/exit-criterion mapping: see
 * specs/fixtures/demos/p1/README.md.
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
const OUT_DIR = path.join(REPO_ROOT, 'specs', 'fixtures', 'demos', 'p1');
const SHOWCASE_FIXTURE = path.join(OUT_DIR, 'showcase-document.json');
const MANUAL_FIXTURE_DIR = path.join(REPO_ROOT, 'specs', 'fixtures', 'manual');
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
  // P3.2 sync fix: the comment above demands sync with idb.ts — this
  // drifted when P2.4 bumped the schema to v2 (outbox + session
  // stores). Opening v1 against the app-booted v2 database throws
  // VersionError, so `npm run demo:p1` was broken since P2.4.
  dbVersion: 2,
  songsStore: 'songs',
  metaStore: 'meta',
  pointerKey: 'currentSongId',
};

/** Fixed epoch-ms (2025-01-01T00:00:00Z) — determinism per the manual
 *  fixtures README convention. */
const FIXED_UPDATED_AT = 1735689600000;

const SEED_SONG_ID = 'seed-song-guitar-0001';
const NEW_SONG_TITLE = 'Untitled song';

// ---------------------------------------------------------------------
// Server + build management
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

/** Builds dist/ if missing (the captures must run against a prod
 *  preview build — never the dev server). */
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

/** Starts `vite preview` on port 4173 unless one is already serving
 *  (mirrors playwright.config.ts reuseExistingServer posture). Returns
 *  the child process to kill at the end, or null when reusing. */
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
      // chain (npm → sh → vite); a plain SIGTERM to npm orphans vite
      // holding the port (and, with inherited stdio, the stdout pipe —
      // which hangs any `| tail` consumer). The group kill takes the
      // whole chain down. POSIX-only mechanism; the fallback below
      // covers non-POSIX.
      detached: true,
    },
  );
  // Fail fast if the server dies before binding (e.g. port taken by a
  // non-preview process under --strictPort) instead of polling for 30s.
  const exited = new Promise((resolve) => {
    child.once('exit', (code) => resolve(code));
  });
  try {
    await Promise.race([
      waitForHttp(PREVIEW_URL),
      exited.then((code) => {
        throw new Error(
          `Preview server exited before becoming ready (code ${code})`,
        );
      }),
    ]);
    return child;
  } catch (error) {
    killProcessTree(child);
    throw error;
  }
}

/** Kills a spawned process (and its group when detached). */
function killProcessTree(child) {
  try {
    if (child.pid !== undefined && child.pid !== null) {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        child.kill('SIGTERM');
      }
    }
  } catch {
    // Already gone — nothing to clean up.
  }
}

// ---------------------------------------------------------------------
// IndexedDB helpers (same mechanics as tests/e2e/validation-songs.spec.ts
// and persistence.spec.ts — the real boot path, no mocks)
// ---------------------------------------------------------------------

/** Injects a `{id, title, document}` record as the cached working
 *  song (songs record + currentSongId pointer), exactly what a previous
 *  session that saved the song would have left behind. */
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

/** Reads the cached seed record's tempo BPM (null = not committed). */
async function cachedTempoBpm(page) {
  return page.evaluate(
    async ({ dbName, dbVersion, storeName, songId }) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(dbName, dbVersion);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const store = db
          .transaction(storeName, 'readonly')
          .objectStore(storeName);
        const record = await new Promise((resolve, reject) => {
          const request = store.get(songId);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        return record?.document?.tempo?.[0]?.bpm ?? null;
      } finally {
        db.close();
      }
    },
    {
      dbName: IDB.dbName,
      dbVersion: IDB.dbVersion,
      storeName: IDB.songsStore,
      songId: SEED_SONG_ID,
    },
  );
}

/** Note count of the record titled NEW_SONG_TITLE (null = not
 *  committed yet). */
async function newSongCommittedNoteCount(page) {
  return page.evaluate(
    async ({ dbName, dbVersion, storeName, title }) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(dbName, dbVersion);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const store = db
          .transaction(storeName, 'readonly')
          .objectStore(storeName);
        const records = await new Promise((resolve, reject) => {
          const request = store.getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const record = records.find((candidate) => candidate?.title === title);
        if (!record) {
          return null;
        }
        return (record.document?.tracks ?? []).reduce(
          (total, track) =>
            total +
            (track.measures ?? []).reduce(
              (measureTotal, measure) =>
                measureTotal +
                (measure.voices ?? []).reduce(
                  (voiceTotal, voice) =>
                    voiceTotal + (voice.notes?.length ?? 0),
                  0,
                ),
              0,
            ),
          0,
        );
      } finally {
        db.close();
      }
    },
    {
      dbName: IDB.dbName,
      dbVersion: IDB.dbVersion,
      storeName: IDB.songsStore,
      title: NEW_SONG_TITLE,
    },
  );
}

// ---------------------------------------------------------------------
// Capture helpers
// ---------------------------------------------------------------------

const capturedFiles = [];

function logCapture(name) {
  capturedFiles.push(name);
  console.log(`  ✓ ${name}`);
}

/** Full/viewport page screenshot. */
async function capturePage(page, name, options = {}) {
  await page.screenshot({ path: path.join(OUT_DIR, name), ...options });
  logCapture(name);
}

/** Element-locator screenshot (zone crops: header, statusbar, sidebar). */
async function captureElement(locator, name) {
  await locator.screenshot({ path: path.join(OUT_DIR, name) });
  logCapture(name);
}

/** Opens a fresh context/page (fresh profile = fresh IndexedDB, the
 *  "fresh install" posture the e2e suite uses) and collects console
 *  errors per page. */
async function openPage(browser, { acceptDialogs = false } = {}) {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('dialog', (dialog) => {
    if (acceptDialogs) {
      void dialog.accept();
    }
  });
  await page.goto(PREVIEW_URL);
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  return { context, page, consoleErrors };
}

/** Opens the app, injects `record`, reloads through the REAL boot
 *  path (pointer → record → shape check → validateDocument →
 *  layout/render) and waits for the hydrated title. */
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

/** Notes the renderer draws as glyphs: rests render as `g.rest`, NOT
 *  `g.note` (SystemView), so note-glyph counts exclude fret -1. */
function countNoteGlyphs(track) {
  return track.measures.reduce(
    (total, measure) =>
      total +
      measure.voices.reduce(
        (voiceTotal, voice) =>
          voiceTotal + voice.notes.filter((note) => note.fret !== -1).length,
        0,
      ),
    0,
  );
}

function countDocumentNoteGlyphs(document) {
  return document.tracks.reduce(
    (total, track) => total + countNoteGlyphs(track),
    0,
  );
}

// ---------------------------------------------------------------------
// Capture sections
// ---------------------------------------------------------------------

/** FR-12.1.1 five zones + FR-12.1.2 header slots + FR-12.2.1 status
 *  scaffold + FR-12.3.1 sidebar collapse. */
async function captureShell(browser) {
  console.log('Section: editor shell (FR-12.1.1/12.1.2/12.2.1/12.3.1)');
  const { context, page, consoleErrors } = await openPage(browser);
  try {
    // Five chrome zones (FR-12.1.1).
    for (const zone of [
      'header',
      'toolbar',
      'sidebar',
      'canvas',
      'statusbar',
    ]) {
      await expect(page.locator(`[data-zone="${zone}"]`)).toBeVisible();
    }
    await capturePage(page, 'p1-01-shell-five-zones.png', { fullPage: true });

    // Header action slots (FR-12.1.2): the P1-era "every action is a
    // disabled slot" posture has drifted — P2.8 activated Download
    // .tef and P2.10 activated Install app (the account menu button
    // was never disabled). Print (P3) and Share (P3/F10) remain honest
    // disabled slots. P3.2 sync fix: this loop was stale when the P1
    // record was captured; re-running demo:p1 failed here (the
    // captures themselves are P1-era phase record — deliberately NOT
    // regenerated).
    const header = page.locator('[data-zone="header"]');
    for (const label of ['Print', 'Share']) {
      await expect(header.locator('button', { hasText: label })).toBeDisabled();
    }
    for (const label of ['Download .tef', 'Install app', 'Account ▾']) {
      await expect(header.locator('button', { hasText: label })).toBeEnabled();
    }
    await captureElement(header, 'p1-02-header-action-slots.png');

    // Status scaffold (FR-12.2.1): transport slots disabled until P4,
    // tempo + zoom steppers live, sync-dot slot until P2.10.
    const statusbar = page.locator('[data-zone="statusbar"]');
    await expect(statusbar.locator('button[aria-label="Play"]')).toBeDisabled();
    await expect(page.locator('[data-testid="sync-dot"]')).toBeVisible();
    await expect(page.locator('[data-testid="tempo-value"]')).toHaveText(
      '120 BPM',
    );
    await captureElement(statusbar, 'p1-03-statusbar-scaffold.png');

    // Sidebar sections (FR-12.3.1): chord library collapsed by
    // default; expand it to prove the section toggle works.
    const chordToggle = page.locator(
      '[data-section="chord-library"] .section-toggle',
    );
    await expect(chordToggle).toHaveAttribute('aria-expanded', 'false');
    await chordToggle.click();
    await expect(chordToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(
      page.locator('[data-section="chord-library"] .section-body'),
    ).toBeVisible();
    await captureElement(
      page.locator('[data-zone="sidebar"]'),
      'p1-04-sidebar-sections-expanded.png',
    );

    // Sidebar collapse (FR-12.3.1).
    await page.locator('[data-testid="sidebar-toggle"]').click();
    await expect(page.locator('[data-zone="sidebar"]')).toBeHidden();
    await capturePage(page, 'p1-05-sidebar-collapsed.png', { fullPage: true });

    expect(consoleErrors, 'shell section console errors').toEqual([]);
  } finally {
    await context.close();
  }
}

/** Registry rendering evidence: Selected-track presets + banjo drone
 *  bottom line + mandolin course grouping, via the showcase fixture
 *  injected through the real hydration path. Also the durations
 *  showcase (whole…16th + dots + ties + triplets). */
async function captureRegistryAndDurations(browser, showcase) {
  console.log('Section: registry rendering + durations (FR-8.1/8.2, FR-3.4)');
  const { context, page, consoleErrors, record } = await openWithSong(
    browser,
    showcase,
  );
  try {
    expect(consoleErrors, 'showcase hydration console errors').toEqual([]);
    const [guitar, banjo, mandolin] = record.document.tracks;
    const sidebar = page.locator('[data-zone="sidebar"]');
    const selectedTrack = sidebar.locator('[data-section="selected-track"]');

    // Selected track (FR-12.3.2): instrument/tuning/capo/courses —
    // the registry preset is visible on the guitar. (P3.4-era staleness
    // fix: the section's instrument/tuning rows became selects — the
    // P1-era lowercase instrumentId text is gone; the tuning preset
    // name is the stable identity handle now.)
    await expect(selectedTrack).toContainText('Standard E');
    await expect(selectedTrack).toContainText('E A D G B E');
    await capturePage(page, 'p1-06-registry-guitar-selected-track.png', {
      fullPage: true,
    });

    // Banjo Open G: drone on the bottom line, 2 courses over the long
    // strings (FR-8.2.1/8.2.2 — screenshot evidence per the 06 exit
    // criterion). Note-glyph count cross-checked against the fixture
    // (rests render as g.rest, not g.note).
    await page.locator('[data-testid="track-row-showcase-banjo"]').click();
    await expect(
      page.locator('[data-testid="track-row-showcase-banjo"]'),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(selectedTrack).toContainText('Open G');
    await expect(selectedTrack).toContainText('D G B D g');
    await expect(selectedTrack).toContainText('Courses');
    await expect(page.locator('.canvas-zone svg g.note')).toHaveCount(
      countNoteGlyphs(banjo),
    );
    await capturePage(page, 'p1-07-registry-banjo-drone.png', {
      fullPage: true,
    });

    // Mandolin octave GDAE: course brackets over NON-monotonic
    // course-ordered storage (P1 review item 1 — the matching 03
    // amendment lands in the phase-close spec sync).
    await page.locator('[data-testid="track-row-showcase-mandolin"]').click();
    await expect(selectedTrack).toContainText('GDAE');
    await expect(selectedTrack).toContainText('G G D D A A E E');
    await expect(selectedTrack).toContainText('Courses');
    await expect(page.locator('.canvas-zone svg g.note')).toHaveCount(
      countNoteGlyphs(mandolin),
    );
    await capturePage(page, 'p1-08-registry-mandolin-courses.png', {
      fullPage: true,
    });

    // Durations: whole…16th + dots + ties + triplets render (06 exit
    // criterion wording). The showcase guitar track carries one
    // measure per duration class; the unit-test pins live in
    // src/core/model/duration.test.ts + core/layout/grid.test.ts.
    await page.locator('[data-testid="track-row-showcase-guitar"]').click();
    await expect(page.locator('.canvas-zone svg g.measure')).toHaveCount(
      guitar.measures.length,
    );
    await expect(page.locator('.canvas-zone svg g.note')).toHaveCount(
      countNoteGlyphs(guitar),
    );
    // Tie arcs are drawn (FR-12.5.4): the tie measure carries exactly
    // one arc.
    await expect(page.locator('.canvas-zone svg path.tie')).toHaveCount(1);
    await capturePage(page, 'p1-09-durations-showcase.png', { fullPage: true });

    expect(consoleErrors, 'registry/durations section console errors').toEqual(
      [],
    );
  } finally {
    await context.close();
  }
}

/** P1.11: create song → enter notes → reload → intact (with captures
 *  at both ends of the reload). */
async function captureCreateSong(browser) {
  console.log('Section: create song → notes → reload (P1.11 / FR-3.1.1)');
  const { context, page } = await openPage(browser, { acceptDialogs: true });
  try {
    // The seed carries notes → the confirm-on-swap guard fires; the
    // dialog handler above accepts it.
    await page.locator('[data-testid="new-song"]').click();
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      NEW_SONG_TITLE,
    );
    await expect(page.locator('.canvas-zone g.measure')).toHaveCount(4);

    // Enter notes: one click-placement per measure. P3.6 (FR-3.2.3
    // completion): placement AUTO-FILLS the measure's remainder with
    // rests, so the first placement completes a measure — two notes
    // now land in two measures (the P1-era two-into-one posture is
    // gone by design).
    const measureHit = page.locator('[data-measure-hit="0"]');
    await expect(measureHit).toBeVisible();
    const box = await measureHit.boundingBox();
    expect(box).not.toBeNull();
    await measureHit.click({
      position: { x: box.width * 0.15, y: box.height * 0.5 },
    });
    const secondMeasureHit = page.locator('[data-measure-hit="1"]');
    await secondMeasureHit.click({
      position: { x: box.width * 0.15, y: box.height * 0.5 },
    });
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(1);
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(1);
    await capturePage(page, 'p1-10-create-song-notes.png', { fullPage: true });

    // SR-3 commit proof before the reload: poll IndexedDB until the
    // debounced record lands with both notes (plus the auto-filled
    // rests: each completed measure carries a half rest + a quarter
    // rest — 6 stored notes total).
    await expect
      .poll(() => newSongCommittedNoteCount(page), { timeout: 8000 })
      .toBe(6);

    // Reload: the boot path hydrates the NEW song (pointer → record).
    await page.reload();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      NEW_SONG_TITLE,
    );
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(1);
    // Undo state does not survive the session boundary (UR-3).
    await expect(page.locator('[data-testid="undo"]')).toBeDisabled();
    await capturePage(page, 'p1-11-create-song-after-reload.png', {
      fullPage: true,
    });
  } finally {
    await context.close();
  }
}

/** Context-menu operations (scope labels + duration submenu, FR-12.8.2
 *  / FR-3.2.2) + undo/redo (UR-1) via the toolbar. */
async function captureContextMenuAndUndo(browser) {
  console.log('Section: context menu + undo/redo (FR-12.8.2, UR-1)');
  const { context, page } = await openPage(browser);
  try {
    // Note-scope menu: right-click selects TablEdit-style and the rows
    // carry their scope label (FR-12.8.2).
    await page
      .locator('.canvas-zone [data-note="m0n0"]')
      .click({ button: 'right' });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await expect(menu.locator('[data-scope-header="note"]')).toHaveText('Note');
    await expect(
      menu.locator('[data-action="delete-note"][data-scope="note"]'),
    ).toContainText('Delete note');
    await capturePage(page, 'p1-12-context-menu-note-scope.png');

    // Duration submenu (FR-3.2.2): base values + dot/triplet toggles.
    await menu.locator('button', { hasText: 'Duration' }).click();
    await expect(menu.locator('[data-action="duration-whole"]')).toBeVisible();
    await expect(
      menu.locator('[data-action="duration-sixteenth"]'),
    ).toBeVisible();
    await expect(menu.locator('[data-action="duration-dot"]')).toBeVisible();
    await expect(
      menu.locator('[data-action="duration-triplet"]'),
    ).toBeVisible();
    await capturePage(page, 'p1-13-context-menu-duration-submenu.png');

    // Dismiss (Escape), then prove undo/redo through the toolbar:
    // delete a note, undo restores it, redo re-enables.
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await page.locator('.canvas-zone [data-note="m0n0"]').click();
    await expect(page.locator('[data-testid="undo"]')).toBeDisabled();
    await page.locator('[data-testid="delete-note"]').click();
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(3);
    await expect(page.locator('[data-testid="undo"]')).toBeEnabled();
    await capturePage(page, 'p1-14-undo-redo.png', { fullPage: true });
    await page.locator('[data-testid="undo"]').click();
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(4);
    await expect(page.locator('[data-testid="redo"]')).toBeEnabled();
  } finally {
    await context.close();
  }
}

/** Persistence kill-variant (a): edit → SR-3 debounce commits (IDB
 *  polled) → tab killed → reopen → edit present. The graceful-close
 *  variant (b) and the fresh-install variant (c) are asserted by
 *  tests/e2e/persistence.spec.ts (referenced in the README). */
async function capturePersistenceReopen(browser) {
  console.log('Section: persistence kill-variant (SR-3/FR-12.2.2)');
  const context = await browser.newContext({ viewport: VIEWPORT });
  try {
    const page = await context.newPage();
    await page.goto(PREVIEW_URL);
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

    // The observable edit: tempo stepper 120 → 130 BPM.
    await page
      .locator(
        '[data-testid="tempo-stepper"] button[aria-label="Increase tempo"]',
      )
      .click();
    await expect(page.locator('[data-testid="tempo-value"]')).toHaveText(
      '130 BPM',
    );

    // Wait until the write is COMMITTED (poll IDB — the poll deadline
    // absorbs the debounce window; no fixed sleep).
    await expect.poll(() => cachedTempoBpm(page), { timeout: 8000 }).toBe(130);

    // Kill the tab, reopen in the SAME profile ("reopen the tab").
    await page.close();
    const reopened = await context.newPage();
    await reopened.goto(PREVIEW_URL);
    await expect(
      reopened.locator('[data-testid="editor-shell"]'),
    ).toBeVisible();
    await expect(reopened.locator('[data-testid="tempo-value"]')).toHaveText(
      '130 BPM',
    );
    await capturePage(reopened, 'p1-15-persistence-reopen.png', {
      fullPage: true,
    });
  } finally {
    await context.close();
  }
}

/** P1.12: both manual validation songs open cleanly through the real
 *  hydration path in a fresh profile (the "PWA cache wiped" scenario)
 *  — same mechanics as tests/e2e/validation-songs.spec.ts. */
async function captureValidationSongs(browser) {
  console.log('Section: validation songs (P1.12)');
  const fixtureFiles = [
    ['ode-to-joy-guitar.json', 'p1-16-validation-ode-to-joy.png'],
    ['mary-lamb-mandolin.json', 'p1-17-validation-mary-lamb.png'],
  ];
  for (const [fileName, captureName] of fixtureFiles) {
    const fixture = JSON.parse(
      await readFile(path.join(MANUAL_FIXTURE_DIR, fileName), 'utf8'),
    );
    const { context, page, consoleErrors } = await openWithSong(
      browser,
      fixture,
    );
    try {
      const track = fixture.document.tracks[0];
      await expect(page.locator('[data-testid="tempo-value"]')).toHaveText(
        `${fixture.document.tempo[0].bpm} BPM`,
      );
      await expect(page.locator('.canvas-zone g.measure')).toHaveCount(
        track.measures.length,
      );
      await expect(page.locator('.canvas-zone svg g.note')).toHaveCount(
        countDocumentNoteGlyphs(fixture.document),
      );
      await capturePage(page, captureName, { fullPage: true });
      expect(consoleErrors, `${fileName} console errors`).toEqual([]);
    } finally {
      await context.close();
    }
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
    await captureShell(browser);
    await captureRegistryAndDurations(browser, showcase);
    await captureCreateSong(browser);
    await captureContextMenuAndUndo(browser);
    await capturePersistenceReopen(browser);
    await captureValidationSongs(browser);
  } finally {
    await browser.close();
    if (preview) {
      killProcessTree(preview);
    }
  }

  console.log(
    `\nDone — ${capturedFiles.length} captures under specs/fixtures/demos/p1/:`,
  );
  for (const name of capturedFiles) {
    console.log(`  ${name}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
