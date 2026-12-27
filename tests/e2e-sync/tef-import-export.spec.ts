/**
 * P2.8 TEF import/export proofs (06 Phase 2 exit criteria: "Import
 * errors: malformed/truncated fixture files produce user-facing
 * errors with location (IR-3), never partial imports" + the e2e
 * register→import→edit→sync→export chain; FR-2.1.x/FR-2.2.x).
 *
 * Runs against the REAL backend, same-origin (the harness module doc
 * in ./helpers.ts — the P2.4/P2.5/P2.9 style this chunk extends).
 *
 * The fixture bytes are the COMMITTED corpus + malformed files
 * (specs/fixtures/tef-samples/) — the same material the unit suites
 * pin. The export proofs compare against the core serializer directly
 * (the tests may import src/core — the testDocument precedent): a
 * fresh in-app song must come out byte-identical to the committed
 * golden-new-song.tef (ER-2 determinism through the WHOLE UI chain),
 * and an imported song's export must round-trip through the parser
 * with its fidelity metadata (comments — the tefImportMeta chain).
 */

import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { parseTef } from '../../src/core/tef';
import { parseZipArchive } from '../../src/app/library/zipTestReader';
import { crc32 as nodeCrc32 } from 'node:zlib';
import type { TabDocument } from '../../src/core/model/types';
import {
  BASE_URL,
  apiSongs,
  createFirstSongViaLibrary,
  expectSyncStatus,
  login,
  registerAndVerify,
  triggerDrain,
  uniqueUsername,
  waitFor,
} from './helpers';

const FIXTURES = fileURLToPath(
  new URL('../../specs/fixtures/tef-samples', import.meta.url),
);
const GT_GUITAR = join(FIXTURES, 'gt-guitar.tef');
const GT_BANJO = join(FIXTURES, 'gt-banjo.tef');
const MALFORMED = join(FIXTURES, 'malformed/malformed-truncated-measures.tef');
const GOLDEN_NEW_SONG = join(FIXTURES, 'serializer/golden/golden-new-song.tef');

interface Setup {
  page: Page;
  username: string;
}

/** Register → verify → login via the API, then boot the app (the
 *  /api/auth/me probe picks the session up) and wait for the first
 *  sync to settle (library.spec.ts pattern). */
async function setupTefPage(browser: Browser): Promise<Setup> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = uniqueUsername('tefopt');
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

function countNotes(document: TabDocument): number {
  return document.tracks.reduce(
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

/** Waits for a download + returns its bytes (anchor downloads — the
 *  batch path and the headless fallback both surface here). */
async function captureDownload(
  page: Page,
  trigger: () => Promise<void>,
): Promise<{ filename: string; bytes: Uint8Array }> {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15_000 }),
    trigger(),
  ]);
  const path = await download.path();
  if (path === null) {
    throw new Error('download path unavailable');
  }
  const bytes = new Uint8Array(await readFile(path));
  return { filename: download.suggestedFilename(), bytes };
}

/** Reads the IDB meta store's `tefImport:` keys straight from the
 *  page (the fidelity records the orphan sweeps enforce — the
 *  helpers' readCacheRecord precedent). Used by the SR-5 backstop
 *  proof: the sweep's effect is ONLY observable in IDB. */
async function readTefMetaKeys(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('stringtab', 2);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const transaction = db.transaction('meta', 'readonly');
      const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
        const request = transaction.objectStore('meta').getAllKeys();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return keys
        .filter((key): key is string => typeof key === 'string')
        .filter((key) => key.startsWith('tefImport:'));
    } finally {
      db.close();
    }
  });
}

// ============================================================================
// 1. FR-2.1.1/2.1.2 — import happy path: picker → review panel → synced song.
// ============================================================================
test('import happy path: corpus file → editable stem title → synced song opens (FR-2.1.1/FR-2.1.2)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupTefPage(browser);
  const request = page.context().request;

  await goToLibrary(page);
  await page
    .locator('[data-testid="library-import-input"]')
    .setInputFiles(GT_GUITAR);

  // The review panel: one ready row, title = the filename stem
  // (FR-2.1.2), editable.
  const dialog = page.locator('[data-testid="tef-import-dialog"]');
  await expect(dialog).toBeVisible();
  const row = page.locator('[data-testid="tef-import-row"]');
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute('data-status', 'ready');
  const titleInput = page.locator('[data-testid="tef-import-title"]');
  await expect(titleInput).toHaveValue('gt-guitar');

  // Editable at import (FR-2.1.2):
  await titleInput.fill('Import Proof');
  await page.locator('[data-testid="tef-import-confirm"]').click();

  // A single import opens the new song as the working song (the P2.9
  // new-song pattern) — the editor carries the edited title:
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  await expect(page.locator('[data-testid="song-title"]')).toHaveText(
    'Import Proof',
  );

  // The library carries it, and the SYNC created it server-side
  // (slug derived from the title — FR-1.2.5 auto-derivation). The
  // drain trigger is explicit (the library.spec.ts convention — the
  // 30s periodic tick is too slow for a proof):
  await triggerDrain(page);
  await expectSyncStatus(page, /Synced/);
  await goToLibrary(page);
  await expect(page.locator('[data-testid="library-row-title"]')).toHaveText([
    'Import Proof',
  ]);
  const songs = await apiSongs(request);
  expect(songs).toHaveLength(1);
  expect(songs[0]?.title).toBe('Import Proof');
  // Slug derivation is the server's (FR-1.2.5) and pinned by P2.9's
  // duplicate proof — the LIST endpoint deliberately doesn't carry
  // slug (SongService::list projection); the cache record does after
  // the push stamp.
  // (No sync-status assertion here: the widget lives in the editor's
  // status bar — the library route proved Synced above, and the API
  // list is the ground truth.)
});

// ============================================================================
// 2. IR-3 — import error path: user-facing error with location, no partial.
// ============================================================================
test('import error path: malformed fixture → IR-3 error with location, no partial song (IR-3/FR-2.1.3)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupTefPage(browser);
  const request = page.context().request;

  await goToLibrary(page);
  await page
    .locator('[data-testid="library-import-input"]')
    .setInputFiles(MALFORMED);

  const dialog = page.locator('[data-testid="tef-import-dialog"]');
  await expect(dialog).toBeVisible();
  const row = page.locator('[data-testid="tef-import-row"]');
  await expect(row).toHaveAttribute('data-status', 'error');

  // FR-2.1.3: the message names the file; the "Details" expandable
  // carries the IR-3 location (byte offset + region).
  await expect(
    row.locator('[data-testid="tef-import-error-message"]'),
  ).toContainText('malformed-truncated-measures.tef');
  const details = row.locator('[data-testid="tef-import-error-details"]');
  await details.locator('summary').click();
  await expect(details).toContainText('Byte offset');
  await expect(details).toContainText('Region');

  // Cancel → nothing was created (IR-3: never a partial import):
  await page.locator('[data-testid="tef-import-cancel"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-testid="library-empty"]')).toBeVisible();
  expect(await apiSongs(request)).toHaveLength(0);
});

// ============================================================================
// 3. FR-2.1.1 — drag-drop intake + multi-file batch (per-file errors).
// ============================================================================
test('drag-drop batch: one good + one malformed file → per-file error reporting, only the good one imports', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupTefPage(browser);
  const request = page.context().request;

  await goToLibrary(page);

  // The drop is REAL: a DataTransfer carrying both files, dispatched
  // as dragover + drop on the library page (the FR-2.1.1 "drag-and-
  // drop onto library" intake).
  const [goodBytes, badBytes] = await Promise.all([
    readFile(GT_GUITAR),
    readFile(MALFORMED),
  ]);
  await page.evaluate(
    async ({ good, bad }) => {
      const makeFile = (bytes: number[], name: string): File =>
        new File([new Uint8Array(bytes)], name, {
          type: 'application/octet-stream',
        });
      const transfer = new DataTransfer();
      transfer.items.add(makeFile(good, 'gt-guitar.tef'));
      transfer.items.add(makeFile(bad, 'broken.tef'));
      const zone = document.querySelector('[data-testid="library-view"]');
      if (zone === null) {
        throw new Error('library drop zone missing');
      }
      zone.dispatchEvent(
        new DragEvent('dragover', {
          dataTransfer: transfer,
          bubbles: true,
          cancelable: true,
        }),
      );
      zone.dispatchEvent(
        new DragEvent('drop', {
          dataTransfer: transfer,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    { good: Array.from(goodBytes), bad: Array.from(badBytes) },
  );

  // The panel: one ready + one error row (per-file posture).
  const dialog = page.locator('[data-testid="tef-import-dialog"]');
  await expect(dialog).toBeVisible();
  const rows = page.locator('[data-testid="tef-import-row"]');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveAttribute('data-status', 'ready');
  await expect(rows.nth(1)).toHaveAttribute('data-status', 'error');
  await expect(rows.nth(1)).toHaveAttribute('data-filename', 'broken.tef');

  // Confirm: the good file imports; the error row stays visible.
  await page.locator('[data-testid="tef-import-confirm"]').click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible({
    // Single success → opens as the working song.
    timeout: 15_000,
  });
  await triggerDrain(page);
  await expectSyncStatus(page, /Synced/);
  await goToLibrary(page);
  await expect(page.locator('[data-testid="library-row-title"]')).toHaveText([
    'gt-guitar',
  ]);
  expect(await apiSongs(request)).toHaveLength(1);

  // The error row survived the confirm (still readable after the
  // batch — the user may want to know WHAT failed): coming back to
  // the library re-opens the panel with the error row, and a new
  // malformed pick APPENDS to it (per-file posture, no clobbering).
  await page
    .locator('[data-testid="library-import-input"]')
    .setInputFiles(MALFORMED);
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveAttribute('data-status', 'error');
  await expect(rows.nth(1)).toHaveAttribute(
    'data-filename',
    'malformed-truncated-measures.tef',
  );
  await page.locator('[data-testid="tef-import-cancel"]').click();
});

// ============================================================================
// 4. FR-2.2.1/ER-2 — per-song export: golden shape + round-trip.
// ============================================================================
test('export per song: a fresh song matches the golden bytes; an imported song round-trips with fidelity metadata', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupTefPage(browser);

  // --- Part A: fresh in-app song → ER-3 clean export = the committed
  // golden-new-song bytes (ER-2 determinism through the whole UI
  // chain: editor state → store → serializer → file writer).
  await goToLibrary(page);
  await page.locator('[data-testid="library-new-song"]').click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

  const golden = await readFile(GOLDEN_NEW_SONG);
  const fresh = await captureDownload(page, async () => {
    // Owner flyout lane: the .tef testid moved onto the FLYOUT ROW —
    // open the trigger first.
    await page.locator('[data-testid="header-download"]').click();
    await page.locator('[data-testid="header-download-tef"]').click();
  });
  expect(fresh.filename).toBe('Untitled song.tef');
  expect(
    Buffer.from(fresh.bytes).equals(golden),
    'the fresh-song export must match the committed golden bytes',
  ).toBe(true);

  // --- Part B: an imported song round-trips through the parser with
  // its fidelity metadata (the tefImportMeta chain: comments ride the
  // export even across the cache/sync boundary).
  await goToLibrary(page);
  await page
    .locator('[data-testid="library-import-input"]')
    .setInputFiles(GT_GUITAR);
  await page.locator('[data-testid="tef-import-confirm"]').click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

  const original = parseTef(new Uint8Array(await readFile(GT_GUITAR)));
  const exported = await captureDownload(page, async () => {
    // Owner flyout lane: the .tef testid moved onto the FLYOUT ROW —
    // open the trigger first.
    await page.locator('[data-testid="header-download"]').click();
    await page.locator('[data-testid="header-download-tef"]').click();
  });
  expect(exported.filename).toBe('gt-guitar.tef');

  const reparsed = parseTef(exported.bytes);
  // The document survives the export/import cycle (structure counts —
  // the P2.7 round-trip suite pins the byte-level semantics).
  expect(reparsed.document.tracks).toHaveLength(
    original.document.tracks.length,
  );
  expect(countNotes(reparsed.document)).toBe(countNotes(original.document));
  // The fidelity metadata rode the export:
  expect(reparsed.metadata.title).toBe('gt-guitar');
  expect(reparsed.metadata.comments.length).toBeGreaterThan(0);

  // ER-2: exporting the same song again is byte-identical.
  const again = await captureDownload(page, async () => {
    // Owner flyout lane: the .tef testid moved onto the FLYOUT ROW —
    // open the trigger first.
    await page.locator('[data-testid="header-download"]').click();
    await page.locator('[data-testid="header-download-tef"]').click();
  });
  expect(Buffer.from(again.bytes).equals(Buffer.from(exported.bytes))).toBe(
    true,
  );
});

// ============================================================================
// 4b. Comments/copyright lane (owner request: "and I think there
// should be comments and perhaps copyright as well.") — the TEF
// header fields ride the RECORD now (04 §header mapping): import
// writes them onto the record, the export maps them from the record,
// and the settings dialog edits them like any other song field. The
// owner's reference shape: Ban-AngelineBaker-Bas.tef carries the
// performance prose in the header's comments field and the artist
// name separately (the fixture probe: title/comments/artist are the
// three NUL-terminated Family B header fields).
// ============================================================================
const ANGELINE_BAKER = join(FIXTURES, 'Ban-AngelineBaker-Bas.tef');
const ANGELINE_COMMENTS = 'Basic Banjo,Key of D, Drop C Tuning- Capo 2';

test('imported header text rides the export through the RECORD — the owner reference shape parses back (FR-2.1.x/ER-3)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupTefPage(browser);

  try {
    await goToLibrary(page);
    await page
      .locator('[data-testid="library-import-input"]')
      .setInputFiles(ANGELINE_BAKER);

    // The review panel: one ready row — confirm the import. A single
    // import opens the new song as the working song (the P2.9 pattern).
    await page.locator('[data-testid="tef-import-confirm"]').click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

    // THE PIN: the exported header carries the file's comments and
    // artist — the values landed on the RECORD at import (the sidecar
    // no longer carries them — the lane's scope narrowing; the export
    // maps them from the record, 04 precedence ruling).
    const exported = await captureDownload(page, async () => {
      await page.locator('[data-testid="header-download"]').click();
      await page.locator('[data-testid="header-download-tef"]').click();
    });
    const reparsed = parseTef(exported.bytes);
    expect(reparsed.metadata.comments).toBe(ANGELINE_COMMENTS);
    // The fixture's artist value is local-only third-party attribution
    // — pin the lane (artist rides), not the name.
    expect(reparsed.metadata.author).toBeTruthy();
    // The fixture's Family B header carries NO copyright field — the
    // export omits it (absent stays absent; nothing invented).
    expect(reparsed.metadata.copyright).toBeUndefined();
  } finally {
    await page.context().close();
  }
});

test('dialog edits ride the export: comments/copyright edited in the settings dialog parse back from the exported header (the record wins after any edit)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupTefPage(browser);

  try {
    await goToLibrary(page);
    await page
      .locator('[data-testid="library-import-input"]')
      .setInputFiles(ANGELINE_BAKER);
    await page.locator('[data-testid="tef-import-confirm"]').click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

    // The drain gives the song its server-derived slug (the record
    // carries it after the create round trip) — the settings dialog's
    // slug gate needs a VALID slug before Save arms (the pre-existing
    // dialog posture; the artist lane's e2e sidesteps it by seeding
    // through the API, this lane drains the import instead).
    await triggerDrain(page);
    await expectSyncStatus(page, /Synced/);

    // The library row's settings dialog: the comments field PREFILLS
    // from the RECORD (the imported fixture value — the dialog reads
    // the record, not the sidecar).
    await goToLibrary(page);
    await page.locator('[data-testid="library-row-settings"]').click();
    await expect(
      page.locator('[data-testid="song-settings-comments-input"]'),
    ).toHaveValue(ANGELINE_COMMENTS);
    await expect(
      page.locator('[data-testid="song-settings-copyright-input"]'),
    ).toHaveValue('');

    // EDIT: the comments change, the copyright appears. Save rides
    // the sync feed like any other song field (the flush-before-
    // reflect discipline lands the record NOW).
    await page
      .locator('[data-testid="song-settings-comments-input"]')
      .fill('Edited via the settings dialog');
    await page
      .locator('[data-testid="song-settings-copyright-input"]')
      .fill('CC0');
    await page.locator('[data-testid="song-settings-save"]').click();
    await expect(
      page.locator('[data-testid="song-settings-dialog"]'),
    ).toBeHidden();

    // BACK TO THE EDITOR + EXPORT: the record won — the edited
    // values parse back from the exported header (after any edit the
    // record wins; the sidecar fallback is legacy-only).
    await page.evaluate(() => {
      window.location.hash = '';
    });
    const exported = await captureDownload(page, async () => {
      await page.locator('[data-testid="header-download"]').click();
      await page.locator('[data-testid="header-download-tef"]').click();
    });
    const reparsed = parseTef(exported.bytes);
    expect(reparsed.metadata.comments).toBe('Edited via the settings dialog');
    expect(reparsed.metadata.copyright).toBe('CC0');
    // The artist still rides (the untouched field keeps its record
    // value — the precedence ruling touched only comments/copyright).
    expect(reparsed.metadata.author).toBeTruthy();
  } finally {
    await page.context().close();
  }
});

// ============================================================================
// 5. FR-2.2.1 — export all: the mode-choice dialog (the library
//    batch-scale lane) + both delivery postures.
// ============================================================================
test('export all: the mode-choice dialog carries the FR-2.2.1 note + the sequential path keeps its posture', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupTefPage(browser);
  const request = page.context().request;

  // Two songs via one multi-file pick (batch import → stays on the
  // library), synced so the cache records carry their slugs.
  await goToLibrary(page);
  await page
    .locator('[data-testid="library-import-input"]')
    .setInputFiles([GT_GUITAR, GT_BANJO]);
  await page.locator('[data-testid="tef-import-confirm"]').click();
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
  await expect(page.locator('[data-testid="library-row-title"]')).toHaveCount(
    2,
  );
  // The batch stayed on the library (no auto-open) — the sync-status
  // element lives in the editor's status bar, so the ground truth is
  // the API (the helpers' stated posture), not the status widget.
  await triggerDrain(page);
  await waitFor(
    () => apiSongs(request),
    (songs) => songs.length === 2,
    15_000,
    'both imported songs reach the server',
  );

  // The mode choice (library batch-scale lane): the dialog REPLACES
  // the window.confirm (the RestoreChoice precedent — the view owns
  // it, the store owns the flow); the FR-2.2.1 batch-permission note
  // RIDES the dialog's sequential option.
  await page.locator('[data-testid="library-export-all"]').click();
  const modeDialog = page.locator('[data-testid="export-mode-choice"]');
  await expect(modeDialog).toBeVisible();
  await expect(modeDialog).toContainText('multiple downloads');
  await expect(modeDialog).toContainText('One .zip file (recommended)');

  // The sequential option keeps the FR-2.2.1 posture: spaced anchor
  // downloads. Register the second listener AFTER the first resolves:
  // two pre-registered waitForEvent listeners would BOTH catch the
  // first download event (each listener sees every event).
  const firstDownloadPromise = page.waitForEvent('download', {
    timeout: 15_000,
  });
  await page.locator('[data-testid="export-mode-sequential"]').click();
  const first = await firstDownloadPromise;
  const second = await page.waitForEvent('download', { timeout: 15_000 });

  // The dialog retired with the choice (the flow moved to the store).
  await expect(modeDialog).toHaveCount(0);
  const filenames = [first.suggestedFilename(), second.suggestedFilename()];
  // Deterministic order (slug-sorted) + ER-4 sanitized names:
  expect(filenames).toEqual(['gt-banjo.tef', 'gt-guitar.tef']);

  // Both files are real .tef: they parse.
  for (const download of [first, second]) {
    const path = await download.path();
    if (path === null) {
      throw new Error('download path unavailable');
    }
    const bytes = new Uint8Array(await readFile(path));
    expect(() => parseTef(bytes)).not.toThrow();
  }

  // The post-batch notice carries the FR-2.2.1 fallback guidance.
  await expect(page.locator('[data-testid="tef-io-notice"]')).toContainText(
    'Exported 2',
  );
  expect(await apiSongs(request)).toHaveLength(2);
});

test('export all (zip): ONE archive download named <user>-library-<N>-songs-<date>.zip, entries round-trip', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, username } = await setupTefPage(browser);

  // Two songs via one multi-file pick (batch import → stays on the
  // library).
  await goToLibrary(page);
  await page
    .locator('[data-testid="library-import-input"]')
    .setInputFiles([GT_GUITAR, GT_BANJO]);
  await page.locator('[data-testid="tef-import-confirm"]').click();
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
  await expect(page.locator('[data-testid="library-row-title"]')).toHaveCount(
    2,
  );

  // WHEN the zip mode is chosen:
  await page.locator('[data-testid="library-export-all"]').click();
  await expect(
    page.locator('[data-testid="export-mode-choice"]'),
  ).toBeVisible();
  const downloadPromise = page.waitForEvent('download', { timeout: 15_000 });
  await page.locator('[data-testid="export-mode-zip"]').click();
  const download = await downloadPromise;

  // THEN exactly ONE download arrives, named by the lane's rule
  // (`<user>-library-<N>-songs-<date>.zip` — the backup-filename
  // precedent): no multi-download gate anywhere in the flow.
  const filename = download.suggestedFilename();
  expect(filename).toMatch(
    new RegExp(`^${username}-library-2-songs-\\d{4}-\\d{2}-\\d{2}\\.zip$`),
  );

  // AND the archive is a real ZIP: the independent reader parses it
  // (EOCD → central → local), both .tef payloads round-trip through
  // the core parser, and every CRC field agrees with node:zlib's
  // INDEPENDENT crc32.
  const path = await download.path();
  if (path === null) {
    throw new Error('download path unavailable');
  }
  const bytes = new Uint8Array(await readFile(path));
  const entries = parseZipArchive(bytes);
  expect(entries.map((entry) => entry.filename)).toEqual([
    'gt-banjo.tef',
    'gt-guitar.tef',
  ]);
  for (const entry of entries) {
    expect(() => parseTef(entry.bytes)).not.toThrow();
    expect(entry.crc32).toBe(nodeCrc32(Buffer.from(entry.bytes)));
  }

  // The notice names the archive (the single-download truth).
  await expect(page.locator('[data-testid="tef-io-notice"]')).toContainText(
    filename,
  );
});

test('export all: the per-file progress notice paints "Exporting k / N…" during the batch (option 2)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupTefPage(browser);

  // FOUR songs (the pacing window scales with the batch — four
  // entries keep the progress surface visible for well over a
  // second: each entry owns its 300ms delivery-delay window).
  await goToLibrary(page);
  await page
    .locator('[data-testid="library-import-input"]')
    .setInputFiles([
      join(FIXTURES, 'gt-guitar.tef'),
      join(FIXTURES, 'gt-banjo.tef'),
      join(FIXTURES, 'gt-guitar-capo.tef'),
      join(FIXTURES, 'gt-stringmap.tef'),
    ]);
  await page.locator('[data-testid="tef-import-confirm"]').click();
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
  await expect(page.locator('[data-testid="library-row-title"]')).toHaveCount(
    4,
  );

  // WHEN the sequential batch runs:
  await page.locator('[data-testid="library-export-all"]').click();
  await page.locator('[data-testid="export-mode-sequential"]').click();

  // THEN the progress surface paints the per-file count (the
  // "silent minute" is now a live count — the final count below
  // proves the batch completed):
  await expect(page.locator('[data-testid="tef-io-progress"]')).toContainText(
    /Exporting \d+ \/ 4…/,
    { timeout: 15_000 },
  );

  // AND the final notice carries the true count.
  await expect(page.locator('[data-testid="tef-io-notice"]')).toContainText(
    'Exported 4',
    { timeout: 30_000 },
  );
  // The progress surface retires with the batch (no stale count).
  await expect(page.locator('[data-testid="tef-io-progress"]')).toHaveCount(0);
});

// ============================================================================
// 6. FR-7.4 — the library's visible shortcut-help affordance.
// ============================================================================
test('library footer: the shortcut-help button opens the FR-7.4 overlay', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupTefPage(browser);

  await goToLibrary(page);
  // The library's shortcuts BUTTON is gone (owner review: no shortcut
  // applies on the library screen) — the global "?" key is the route.
  await page.keyboard.press('?');
  const overlay = page.locator('[data-testid="shortcut-help-overlay"]');
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText('Keyboard shortcuts');
  await page.locator('[data-testid="shortcut-help-close"]').click();
  await expect(overlay).toHaveCount(0);
});

// ============================================================================
// 7. P2.14 review item 2 — the header Download failure surfaces ON the
//    editor route (the store contract: export never fails silently).
// ============================================================================
test('header Download failure: the editor route carries the tefIo.error line (P2.14 item 2)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  // GIVEN a page whose Blob-URL creation fails (the honest failure
  // injection: the delivery layer's createObjectURL throws — the
  // export cannot complete, and the failure lands in tefIo.error):
  const context = await browser.newContext();
  await context.addInitScript(() => {
    URL.createObjectURL = () => {
      throw new Error('download blocked by site policy');
    };
  });
  const page = await context.newPage();
  // The DEFAULT username prefix ('e2esync-') — the global teardown
  // cleans every run's accounts by prefix.
  const username = uniqueUsername();
  await registerAndVerify(context.request, username);
  await login(context.request, username);
  await page.goto(`${BASE_URL}/`);
  // Fresh account → library landing.
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
  // The editor route is the subject (the tefIo.error line rides it):
  // fresh account → library landing → the CTA into the editor.
  await createFirstSongViaLibrary(page);

  // WHEN the header Download action fails (owner flyout lane: the
  // .tef testid moved onto the FLYOUT ROW — open the trigger first):
  await page.locator('[data-testid="header-download"]').click();
  await page.locator('[data-testid="header-download-tef"]').click();

  // THEN the failure surfaces ON THIS ROUTE — the library view's
  // error line does not cover the editor route, so the shell carries
  // it (the store contract: export never fails silently):
  const errorLine = page.locator('[data-testid="editor-tef-error"]');
  await expect(errorLine).toBeVisible();
  await expect(errorLine).toContainText('download blocked by site policy');

  // AND it is dismissable (the honest-error posture):
  await errorLine.locator('button').click();
  await expect(errorLine).toHaveCount(0);
  await context.close();
});

// ============================================================================
// 8. P2.14 review item 7 — the review panel's dialog hygiene: Escape
//    closes it (the FR-7.4 table claims it) + the focus trap honors
//    aria-modal.
// ============================================================================
test('import panel: Escape closes it; focus is trapped inside on open (P2.14 item 7)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupTefPage(browser);
  const request = page.context().request;

  await goToLibrary(page);
  await page
    .locator('[data-testid="library-import-input"]')
    .setInputFiles(GT_GUITAR);
  const dialog = page.locator('[data-testid="tef-import-dialog"]');
  await expect(dialog).toBeVisible();

  // The focus trap honors aria-modal: on open, focus moved INSIDE the
  // dialog (the first focusable control), not left on the page behind.
  const focusInside = await page.evaluate(() => {
    const open = document.querySelector('[data-testid="tef-import-dialog"]');
    return open !== null && open.contains(document.activeElement);
  });
  expect(focusInside, 'focus must land inside the aria-modal dialog').toBe(
    true,
  );

  // WHEN Escape is pressed (the FR-7.4 shortcut table's claim —
  // "Close overlays and dialogs" — made true for this panel):
  await page.keyboard.press('Escape');

  // THEN the panel closes (Cancel semantics — the files were never
  // touched, IR-4) and nothing was created:
  await expect(dialog).toHaveCount(0);
  expect(await apiSongs(request)).toHaveLength(0);
});

// ============================================================================
// 9. P2.14 review item 5 — the SR-5 privacy promise's THIRD enforcement
//    point: the library-load orphan backstop. Sign-out + account
//    deletion are unit-pinned in sessionActions.test.ts; this pins the
//    library-mount sweep (deleted song's fidelity record drops out).
// ============================================================================
test('orphan backstop: deleting a song sweeps its import meta on the next library load (SR-5)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupTefPage(browser);

  // GIVEN an imported song carrying fidelity metadata (gt-guitar's
  // comments ride the import meta):
  await goToLibrary(page);
  await page
    .locator('[data-testid="library-import-input"]')
    .setInputFiles(GT_GUITAR);
  await page.locator('[data-testid="tef-import-confirm"]').click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  await triggerDrain(page);
  await expectSyncStatus(page, /Synced/);

  // The premise, pinned: the fidelity record EXISTS in IDB.
  expect(await readTefMetaKeys(page)).toHaveLength(1);

  // WHEN the song is deleted (the row action; the confirm dialog is
  // auto-accepted — the cache record leaves on enqueue, so the row
  // vanishes immediately):
  await goToLibrary(page);
  await expect(page.locator('[data-testid="library-list"] li')).toHaveCount(1);
  page.once('dialog', (dialog) => void dialog.accept());
  await page.locator('[data-testid="library-row-delete"]').click();
  // The deleted song WAS the working song — the documented swap
  // posture (swapWorkingSongIfDeleted) mints a replacement
  // ("Untitled song", local-only until a drain adopts it): the list
  // is never empty on this path.
  await expect(page.locator('[data-testid="library-row-title"]')).toHaveText([
    'Untitled song',
  ]);

  // THEN the library remounts (the sweep rides the mount effect):
  await page.evaluate(() => {
    window.location.hash = '';
  });
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  await goToLibrary(page);

  // AND the orphan fidelity record is GONE — the library-load sweep
  // ran at its call site (the backstop behind sign-out/deletion).
  // The sweep rides the mount effect fire-and-forget, so the read
  // POLLS (the helpers' waitFor — a single read can race it).
  await waitFor(
    () => readTefMetaKeys(page),
    (keys) => keys.length === 0,
    15_000,
    'the library-load sweep removed the orphan fidelity record',
  );
});

// ============================================================================
// P3.3 — chords through the whole UI chain (FR-11.4 / FR-11.1).
// ============================================================================
//
// The import is the purpose-built synthetic-chords-v2 fixture: the
// corpus chord files (Are You Washed, WhenTheRoll, …) carry
// POLYPHONIC source voices (simultaneous chord stacks — WhenTheRoll
// track 3 m2) that overflow the v1 single-voice model (03 Q1), so the
// layout engine's overfull guard (P1 review item 2) fails loudly on
// them — a recorded residual, not a chords problem. The synthetic
// fixture is grid-legal and exercises the same decode paths (named
// def + snap positions + the unnamed-def carry case).

const CHORDS_V2_FIXTURE = join(
  FIXTURES,
  'synthetic',
  'synthetic-chords-v2.tef',
);

test('chord round-trip: a v2 chord-bearing import renders chords and exports them back (FR-11.4)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupTefPage(browser);

  // --- Import: the fixture carries 2 chord defs (C + an unnamed
  // shape) + 5 chord components: 3 decode into events (beat 1, the
  // exact snap 48→3, the rounding snap 24→2), 2 ride the carry path
  // (unnamed def ref + non-zero tail).
  await goToLibrary(page);
  await page
    .locator('[data-testid="library-import-input"]')
    .setInputFiles(CHORDS_V2_FIXTURE);
  // Wait for the parse to settle (the confirm is a no-op while the
  // row is still parsing — the ready-row discipline of the tests above).
  const dialog = page.locator('[data-testid="tef-import-dialog"]');
  await expect(dialog).toBeVisible();
  const row = page.locator('[data-testid="tef-import-row"]');
  await expect(row).toHaveAttribute('data-status', 'ready');
  await page.locator('[data-testid="tef-import-confirm"]').click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

  // --- Render: the decoded events render as chord symbols in the
  // chord band (the single track carries every event; the layout
  // places them at their beat positions — §18b).
  const chords = page.locator('.canvas-zone [data-chord]');
  await expect(chords).toHaveCount(3);
  await expect(chords.first()).toHaveText('C');

  // --- Export: the download carries the chords back through the v3
  // serializer (the v2 chord section migrates to the v3 chord-defs
  // section + 0x35 component records — §18c).
  const exported = await captureDownload(page, async () => {
    // Owner flyout lane: the .tef testid moved onto the FLYOUT ROW —
    // open the trigger first.
    await page.locator('[data-testid="header-download"]').click();
    await page.locator('[data-testid="header-download-tef"]').click();
  });
  expect(exported.filename).toBe('synthetic-chords-v2.tef');

  // --- The exported bytes re-parse with the chord data intact:
  // 3 events (beat positions) + the 2-def catalog (C + the unnamed
  // shape — the catalog round-trips even where no event references
  // it). The core-level pins live in chord-roundtrip.test.ts; this
  // proves the UI chain (store → serializer → file) carries them.
  const reparsed = parseTef(exported.bytes);
  expect(reparsed.document.chords).toHaveLength(3);
  expect(reparsed.document.chords?.map((c) => c.position)).toEqual([0, 3, 2]);
  expect(reparsed.document.chordDefinitions?.map((d) => d.name)).toEqual([
    'C',
    '',
  ]);
});

// ============================================================================
// 10. §22 + §22e + §22f — the owner report: AB text labels align to
//     THEIR measure, NOT a system-1 stack (import chain → rendered
//     geometry → print parity) — AND the owner decision (2026-12-26):
//     the two UNREFERENCED bodies ("D/F#", "Basic") render NOWHERE
//     (the first-system fallback stack is removed; created-but-
//     unplaced text is model/carry-only) — AND the owner ruling
//     (§22f): placed labels on one system share ONE baseline row
//     (TablEdit's row model; only an embedded linebreak adds a row).
// ============================================================================
const AB_FIXTURE = join(FIXTURES, 'Ban-AngelineBaker-Bas.tef');

/** The §22 section markers and the measures they anchor (the byte-level
 *  mapping: tef-format-notes §22c). Chord names repeat across measures
 *  (the multi-reference shape), so the proof pins the UNIQUE labels. */
const AB_LABEL_MEASURES: readonly [string, number][] = [
  ['Kickoff', 0],
  ['1st A Part', 2],
  ['2nd A Part', 10],
  ['1st B Part', 18],
  ['2nd B Part', 26],
  ['Ending', 34],
];

/** The placed-label census (§22e not-rendered proof): the NINE
 *  referenced bodies render once per reference — 25 lines total (the
 *  multi-reference shape: A/G/D repeat across measures). The two
 *  UNREFERENCED bodies ("D/F#", "Basic") render NOWHERE: the canvas
 *  shows exactly these lines and no stacked block. */
const AB_PLACED_LINE_CENSUS: readonly [string, number][] = [
  ['Kickoff', 1],
  ['1st A Part', 1],
  ['2nd A Part', 1],
  ['1st B Part', 1],
  ['2nd B Part', 1],
  ['Ending', 1],
  ['A', 5],
  ['G', 5],
  ['D', 9],
];

test('AB text labels ride their measures on ONE shared row per system; unpositioned text renders nowhere (owner report + decisions, §22/§22e/§22f)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupTefPage(browser);

  await goToLibrary(page);
  await page
    .locator('[data-testid="library-import-input"]')
    .setInputFiles(AB_FIXTURE);
  const row = page.locator('[data-testid="tef-import-row"]');
  await expect(row).toHaveAttribute('data-status', 'ready');
  await page.locator('[data-testid="tef-import-confirm"]').click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

  // --- The rendered geometry: every pinned label's line sits over ITS
  // measure's span (x within the measure hit box, ABOVE its staff band),
  // NOT in one stack above the first system (the owner report's stacked
  // block). The distinctness proof is the SYSTEM (y): the default width
  // wraps two measures per system, so even measures share one x column
  // — a stacked block would put every marker on system 1's band.
  const geometry = await page.evaluate(() => {
    const lines = [
      ...document.querySelectorAll('.canvas-zone [data-text-line] text'),
    ].map((element) => {
      const rect = element.getBoundingClientRect();
      // The owning system (the row model is per-system: §22f): the
      // <text> rides inside its system's <g data-system> wrapper.
      const systemEl = element.closest('[data-system]');
      return {
        text: element.textContent ?? '',
        x: rect.x,
        bottom: rect.bottom,
        system: Number(systemEl?.getAttribute('data-system') ?? -1),
      };
    });
    const measures = [
      ...document.querySelectorAll('.canvas-zone [data-measure-hit]'),
    ].map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        measure: Number(element.getAttribute('data-measure-hit')),
        x: rect.x,
        right: rect.x + rect.width,
        top: rect.y,
      };
    });
    return { lines, measures };
  });
  const markerSystems: number[] = [];
  for (const [label, measureIndex] of AB_LABEL_MEASURES) {
    const line = geometry.lines.find((candidate) => candidate.text === label);
    expect(line, `label ${label} rendered`).toBeDefined();
    const measure = geometry.measures.find(
      (candidate) => candidate.measure === measureIndex,
    );
    expect(measure, `measure ${measureIndex} hit box`).toBeDefined();
    // Above ITS measure's staff band, within its horizontal span:
    expect(line!.bottom).toBeLessThanOrEqual(measure!.top + 1);
    expect(line!.x).toBeGreaterThanOrEqual(measure!.x - 1);
    expect(line!.x).toBeLessThan(measure!.right);
    markerSystems.push(measure!.top);
  }
  // THE ROW-MODEL PROOF (owner ruling, §22f — verbatim: "each text
  // line is on its on row... in tabledit these all get the same
  // vertical row unless a text line is entered has a linebreak within
  // it."): the labels on one system sit on ONE shared baseline row.
  // Group the rendered lines by their system — AB carries no '\n'
  // sections, so EVERY system's lines share a single y (the six-system
  // stacking proof of the pre-§22f shape becomes this one-row-per-
  // system proof; the stacked block was already gone per §22e).
  const linesBySystem = new Map<number, number[]>();
  for (const line of geometry.lines) {
    const bottoms = linesBySystem.get(line.system) ?? [];
    bottoms.push(line.bottom);
    linesBySystem.set(line.system, bottoms);
  }
  expect(linesBySystem.size).toBeGreaterThan(0);
  for (const [systemIndex, bottoms] of linesBySystem) {
    const spread = Math.max(...bottoms) - Math.min(...bottoms);
    expect(
      spread,
      `system ${systemIndex}: one shared baseline row (§22f)`,
    ).toBeLessThanOrEqual(1);
  }
  // Supplementary placement proof: the markers still ride six DISTINCT
  // systems (the stacked block would share system 1's band) — under
  // the row model this is the corollary of the per-measure placement
  // checks above, kept as the explicit anti-cluster guard.
  expect(new Set(markerSystems).size).toBe(AB_LABEL_MEASURES.length);

  // --- The not-rendered proof (owner decision 2026-12-26, §22e): the
  // canvas shows EXACTLY the nine placed labels' lines — 25 in total
  // (one per reference) — and NO stacked block: "D/F#" and "Basic"
  // (the two bodies the file never references) appear NOWHERE (the
  // first-system fallback stack is removed; they stay model/carry-only).
  const renderedTexts = geometry.lines.map((line) => line.text).sort();
  expect(renderedTexts).toEqual(
    AB_PLACED_LINE_CENSUS.flatMap(([text, count]) =>
      Array.from({ length: count }, () => text),
    ).sort(),
  );

  // --- Print parity: PrintScore renders the same SystemView — the
  // lines flow to the print DOM (the repeats-spec precedent): the same
  // 25 placed lines, no stacked block there either.
  await expect(
    page.locator('[data-testid="print-score"] [data-text-line]'),
  ).toHaveCount(
    AB_PLACED_LINE_CENSUS.reduce((total, [, count]) => total + count, 0),
  );
});

// ============================================================================
// 11. §23 + §23 amendment + §23g brush glyph — the owner's answers:
//     Ban-AngelineBaker-Bas renders the data[4] GESTURE glyphs
//     (hammer-on/pull-off/slide) TablEdit shows, NO let-ring/slap (the
//     data[5] retirement that stands), and the BRUSH mark ACROSS THE
//     STRINGS at m37 ("drawing across the strings makes sense" — the
//     no-brush pin superseded). Import chain → canvas census + the
//     m37 brush geometry pin.
// ============================================================================

test('AB canvas shows the restored gesture glyphs (h/p/slide) + the brush mark, and NO let-ring/slap — the §23 amendment + §23g brush glyph (owner answers)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await setupTefPage(browser);

  await goToLibrary(page);
  await page
    .locator('[data-testid="library-import-input"]')
    .setInputFiles(AB_FIXTURE);
  const row = page.locator('[data-testid="tef-import-row"]');
  await expect(row).toHaveAttribute('data-status', 'ready');
  await page.locator('[data-testid="tef-import-confirm"]').click();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  // Let the canvas settle (the font-metrics flush the other specs wait on).
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      }),
  );

  // --- The census: the owner's cross-check answer — "in that song in
  // Tabledit I see hammer-ons and pull-offs but I don't see any ghost
  // notes, let rings, or slaps." The data[4] gesture byte attributes
  // (the spot-check measure m37 carries the slide 4→2 + the
  // top-string hammer-on, pinned note-by-note in v2-golden.test.ts).
  // SCOPE: the canvas renders the SELECTED track (Banjo Solo, the
  // default — EditorCanvas selectedTrackOf), so the census covers
  // track 0's glyphs: h18/p4/s2 + b1 of the document's h21/p4/s2/b1
  // (the 3 hammer-ons on Guitar Rhythm at m9/m17/m25 sit outside this
  // census — the unit pins — corpus-sweep + technique-roundtrip —
  // cover the whole document). The 10 cross-measure hammer-ons
  // render as the layout's documented letter-only fallback (still
  // data-technique glyphs). BRUSH: AMENDED (§23g, owner oracle
  // answer: "drawing across the strings makes sense") — the brush
  // mark IS drawn now (FR-12.6.8): AB carries exactly one brush
  // (#531, the slot-8 stack member at m37, ON track 0) → +1 brush
  // glyph in this census; the m37 geometry pin below is its shape
  // proof (the mark spans the stack's strings).
  const techniqueGlyphs = await page.evaluate(() => {
    const glyphs = [
      ...document.querySelectorAll('.canvas-zone [data-technique]'),
    ];
    const byTechnique = new Map<string, number>();
    for (const glyph of glyphs) {
      const technique = glyph.getAttribute('data-technique') ?? '?';
      byTechnique.set(technique, (byTechnique.get(technique) ?? 0) + 1);
    }
    return Object.fromEntries([...byTechnique.entries()].sort());
  });
  expect(techniqueGlyphs).toEqual({
    brush: 1,
    'hammer-on': 18,
    'pull-off': 4,
    slide: 2,
  });

  // --- The brush glyph ITSELF at m37 (FR-12.6.8 — owner oracle:
  // "drawing across the strings makes sense"): AB's one brush (#531,
  // the slot-8 stack member) draws ONE mark at m37, and its y-range
  // spans the STACK's strings — the four notes sharing the brush's
  // onset column (#524/#526/#528/#531, lines 0..3; the drone line is
  // NOT in the stack). getBBox() is SVG user units — zoom-independent
  // — so it compares directly against the note labels' y attributes
  // (also user units; the shaft's endpoints sit ON the outer strings'
  // lines by construction — paths.brushArrowPath).
  const brushGeometry = await page.evaluate(() => {
    const measure = document.querySelector('[data-measure="37"]');
    if (measure === null) {
      return null;
    }
    const brushGlyphs = [
      ...measure.querySelectorAll('[data-technique="brush"]'),
    ];
    const brushGlyph = brushGlyphs[0];
    if (brushGlyph === undefined) {
      return null;
    }
    const brushPath = brushGlyph.querySelector('path');
    if (brushPath === null) {
      return null;
    }
    const brushNoteIndex = brushGlyph.getAttribute('data-note-index');
    const brushLabel = measure.querySelector(
      `[data-note="m37n${brushNoteIndex}"] text`,
    );
    if (brushLabel === null) {
      return null;
    }
    // The stack: every note glyph sharing the brush's onset column
    // (the fret label's x); their label y attributes ARE the string
    // lines the mark must span.
    const stackYs: number[] = [];
    for (const note of measure.querySelectorAll('g.note')) {
      const label = note.querySelector('text');
      if (label === null) {
        continue; // rests carry no fret label
      }
      if (label.getAttribute('x') === brushLabel.getAttribute('x')) {
        stackYs.push(Number(label.getAttribute('y')));
      }
    }
    const bbox = brushPath.getBBox();
    return {
      brushCountAtMeasure: brushGlyphs.length,
      stackYs: stackYs.sort((a, b) => a - b),
      bboxTop: bbox.y,
      bboxBottom: bbox.y + bbox.height,
    };
  });
  expect(brushGeometry, 'm37 carries the brush mark').not.toBeNull();
  // +1 brush glyph AT m37 (the census total is the proof above).
  expect(brushGeometry!.brushCountAtMeasure).toBe(1);
  // The slot-8 stack: four strings (#524/#526/#528/#531) — the mark
  // spans their full range, top string to the brush's own line.
  expect(brushGeometry!.stackYs).toHaveLength(4);
  expect(brushGeometry!.bboxTop).toBeCloseTo(brushGeometry!.stackYs[0], 1);
  expect(brushGeometry!.bboxBottom).toBeCloseTo(
    brushGeometry!.stackYs[brushGeometry!.stackYs.length - 1],
    1,
  );
  // The mark stays INSIDE the stack (the drone line below is not
  // strummed — the span rule stops at the stack's bottom string).
  // The drone line is read from m37's OWN system (systems stack
  // vertically — their staff y values differ per system).
  const droneLineY = await page.evaluate(() => {
    const measure = document.querySelector('[data-measure="37"]');
    const system = measure?.closest('[data-system]');
    const lines = [...(system?.querySelectorAll('[data-string-line]') ?? [])];
    const last = lines[lines.length - 1];
    return last === undefined ? null : Number(last.getAttribute('y1'));
  });
  expect(droneLineY).not.toBeNull();
  expect(brushGeometry!.bboxBottom).toBeLessThan(droneLineY!);

  // --- Print parity: PrintScore renders the SAME SystemView — the
  // brush mark flows to the print DOM (the repeats-spec precedent):
  // the print score carries the one brush glyph too.
  await expect(
    page.locator('[data-testid="print-score"] [data-technique="brush"]'),
  ).toHaveCount(1);

  // --- The named glyphs, explicitly (the owner's exact words): no
  // let-ring, no slap — the data[5] retirement STANDS (the old
  // projection rendered ×87 + ×40; the owner's answer confirms
  // TablEdit shows neither).
  await expect(
    page.locator('.canvas-zone [data-technique="let-ring"]'),
  ).toHaveCount(0);
  await expect(
    page.locator('.canvas-zone [data-technique="slap"]'),
  ).toHaveCount(0);
  // Ghost notes / rasgueado (the other data[5] derivations) are zero too.
  await expect(
    page.locator('.canvas-zone [data-technique="ghost-note"]'),
  ).toHaveCount(0);
  await expect(
    page.locator('.canvas-zone [data-technique="rasgueado"]'),
  ).toHaveCount(0);

  // --- Sanity: the song itself rendered (the census is not a blank
  // canvas): the §22 text census is still the proof the file's
  // content is on screen (25 placed lines — same pin as test 10).
  await expect(page.locator('.canvas-zone [data-text-line] text')).toHaveCount(
    AB_PLACED_LINE_CENSUS.reduce((total, [, count]) => total + count, 0),
  );
});
