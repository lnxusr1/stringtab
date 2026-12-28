/**
 * P1.11 e2e: "create song → enter notes → reload → intact" (06 Phase 1
 * exit criteria wording).
 *
 * Runs against `npm run preview` (PROD build) per playwright.config.ts.
 *
 * P1 has no library (P2.9), so "create song" is the minimal honest
 * path: the sidebar Song section's New Song action (FR-3.1.1 minimal
 * scope — see src/app/state/newSong.ts). The created song becomes the
 * working song; the boot path in main.tsx resolves it through the
 * `currentSongId` meta pointer, so the full cycle below is a REAL
 * create → edit → persist → reload → hydrate flow, not a seed swap.
 *
 * Determinism: no fixed sleeps — the commit proof polls IndexedDB for
 * the debounced record (SR-3 window elapses inside the poll), and the
 * reload assertions auto-retry.
 */

import { expect, test } from '@playwright/test';
import {
  CURRENT_SONG_ID_KEY,
  DATABASE_NAME,
  DATABASE_VERSION,
  META_STORE,
  SONGS_STORE,
} from '../../src/app/storage/idb';
import { NEW_SONG_TITLE } from '../../src/app/state/newSong';
import { buildSeedEditorSong } from '../../src/app/state/seedEditorSong';

interface LooseRecord {
  readonly id?: string;
  readonly title?: string;
  readonly document?: {
    readonly tracks?: readonly {
      readonly measures?: readonly {
        readonly voices?: readonly {
          readonly notes?: readonly unknown[];
        }[];
      }[];
    }[];
  };
}

async function openEditor(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** Handles the confirm dialog the New Song confirm-on-swap guard
 *  (chunk-5 review) raises when the working song is non-empty.
 *  Playwright dismisses dialogs by default — which would silently
 *  CANCEL the swap — so the accepting tests must opt in explicitly. */
function handleNewSongDialog(
  page: import('@playwright/test').Page,
  accept: boolean,
): void {
  page.on('dialog', (dialog) => {
    if (accept) {
      void dialog.accept();
    } else {
      void dialog.dismiss();
    }
  });
}

/** Notes in the seed riff — derived from the builder, never guessed. */
const SEED_NOTE_COUNT =
  buildSeedEditorSong().document.tracks[0].measures.reduce(
    (total, measure) => total + measure.voices[0].notes.length,
    0,
  );

/** Reads every record from the real IndexedDB songs store. */
function readAllSongRecords(
  page: import('@playwright/test').Page,
): Promise<LooseRecord[]> {
  return page.evaluate(
    async ({ dbName, dbVersion, storeName }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName, dbVersion);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const transaction = db.transaction(storeName, 'readonly');
        const request = transaction.objectStore(storeName).getAll();
        return (await new Promise((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        })) as LooseRecord[];
      } finally {
        db.close();
      }
    },
    {
      dbName: DATABASE_NAME,
      dbVersion: DATABASE_VERSION,
      storeName: SONGS_STORE,
    },
  );
}

/** Count of notes across every track/measure of a loose record. */
function countNotes(record: LooseRecord): number {
  return (record.document?.tracks ?? []).reduce(
    (total, track) =>
      total +
      (track.measures ?? []).reduce(
        (measureTotal, measure) =>
          measureTotal +
          (measure.voices ?? []).reduce(
            (voiceTotal, voice) => voiceTotal + (voice.notes?.length ?? 0),
            0,
          ),
        0,
      ),
    0,
  );
}

test.describe('create song (P1.11 / FR-3.1.1 minimal scope)', () => {
  test('New Song starts an empty document with a fresh undo stack', async ({
    page,
  }) => {
    await openEditor(page);
    // Dirty the seed first: its undo history must NOT carry over.
    await page
      .locator(
        '[data-testid="tempo-stepper"] button[aria-label="Increase tempo"]',
      )
      .click();
    await expect(page.locator('[data-testid="undo"]')).toBeEnabled();

    // The seed carries notes, so the confirm-on-swap guard fires:
    // accept it to prove the swap itself.
    handleNewSongDialog(page, true);
    await page.locator('[data-testid="new-song"]').click();

    // The working song swapped: placeholder title, empty 4-measure
    // document at the seed tempo, fresh (empty) history (UR-3).
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      NEW_SONG_TITLE,
    );
    await expect(page.locator('[data-testid="tempo-value"]')).toHaveValue(
      '120 BPM',
    );
    await expect(page.locator('.canvas-zone g.measure')).toHaveCount(4);
    await expect(page.locator('.canvas-zone svg g.note')).toHaveCount(0);
    await expect(page.locator('[data-testid="undo"]')).toBeDisabled();
    await expect(page.locator('[data-testid="redo"]')).toBeDisabled();
    // The new track is selectable (single-track view, FR-12.3.4).
    await expect(
      page.locator('[data-testid="track-row-new-song-guitar"]'),
    ).toBeVisible();
  });

  test('create → enter notes → reload → intact (full cycle)', async ({
    page,
  }) => {
    await openEditor(page);
    handleNewSongDialog(page, true);
    await page.locator('[data-testid="new-song"]').click();

    // Enter notes: one insert per measure — two notes land in two
    // measures, and the measures stay partial (the auto-fill posture
    // is gone; owner revision — the stored record's note count below
    // pins it). Owner item 1: the entry is explicit — the measure
    // menu's fret flyout places at the clicked cell (a plain click
    // only targets it now).
    const measureHit = page.locator('.canvas-zone [data-measure-hit="0"]');
    await expect(measureHit).toBeVisible();
    const box = await measureHit.boundingBox();
    expect(box).not.toBeNull();
    await measureHit.click({
      button: 'right',
      position: { x: box!.width * 0.15, y: box!.height * 0.5 },
    });
    let menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-fret"]').click();
    await menu.locator('[data-action="set-fret-3"]').click();
    const secondMeasureHit = page.locator(
      '.canvas-zone [data-measure-hit="1"]',
    );
    await secondMeasureHit.click({
      button: 'right',
      position: { x: box!.width * 0.15, y: box!.height * 0.5 },
    });
    menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-fret"]').click();
    await menu.locator('[data-action="set-fret-5"]').click();
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(1);
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(1);

    // The SR-3 commit proof: poll until the debounced record for the
    // NEW song lands in IndexedDB with the two placed notes plus the
    // leading rests that bridge to the clicked cells (no auto-fill
    // of the remainder).
    await expect
      .poll(
        async () => {
          const records = await readAllSongRecords(page);
          const record = records.find((r) => r?.title === NEW_SONG_TITLE);
          return record ? countNotes(record) : null;
        },
        { timeout: 8000 },
      )
      .toBe(2);

    // The working-song pointer names the new song (boot hydration
    // keys on it — main.tsx).
    const pointerSongId = await page.evaluate(
      async ({ dbName, dbVersion, storeName, key }) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open(dbName, dbVersion);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          const transaction = db.transaction(storeName, 'readonly');
          const request = transaction.objectStore(storeName).get(key);
          return (await new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          })) as string | null;
        } finally {
          db.close();
        }
      },
      {
        dbName: DATABASE_NAME,
        dbVersion: DATABASE_VERSION,
        storeName: META_STORE,
        key: CURRENT_SONG_ID_KEY,
      },
    );
    expect(typeof pointerSongId).toBe('string');

    // Reload: the boot path must hydrate the NEW song (pointer →
    // record), not the seed — title, notes and measures all intact.
    await page.reload();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      NEW_SONG_TITLE,
    );
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(1);
    await expect(page.locator('.canvas-zone g.measure')).toHaveCount(4);
    // Undo state does not survive the session boundary (UR-3).
    await expect(page.locator('[data-testid="undo"]')).toBeDisabled();
  });

  test('cancelling the confirm keeps the working song intact', async ({
    page,
  }) => {
    await openEditor(page);
    // Dismiss = Cancel on the guard's confirm dialog.
    handleNewSongDialog(page, false);

    await page.locator('[data-testid="new-song"]').click();

    // The seed survives untouched: title, track and every note.
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      'Seed Riff',
    );
    await expect(
      page.locator('[data-testid="track-row-seed-guitar"]'),
    ).toBeVisible();
    await expect(page.locator('.canvas-zone svg g.note')).toHaveCount(
      SEED_NOTE_COUNT,
    );
  });
});
