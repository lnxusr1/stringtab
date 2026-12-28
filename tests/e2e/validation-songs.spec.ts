/**
 * P1.12 e2e load check (06 Phase 1 exit criterion: "P1.12 manual song
 * authored and committed; opens cleanly in the app after a fresh
 * install (PWA cache wiped)").
 *
 * Runs against `npm run preview` (PROD build). Each Playwright test
 * gets a fresh browser profile — the "PWA cache wiped" fresh-install
 * scenario — then the fixture is injected into the app's IndexedDB
 * cache (songs record + `currentSongId` meta pointer), exactly what
 * a previous session that saved the song would have left behind. The
 * reload must then hydrate through the REAL boot path (pointer →
 * record → shape check → validateDocument → layout/render) and render
 * every note of the committed fixture file.
 *
 * The fixtures themselves are read from disk (specs/fixtures/manual/)
 * and cross-checked: DOM note count === fixture note count. The
 * layout engine's overfull guard is the canary — a fixture whose
 * measures do not fill their grid would throw at render time and fail
 * the count/visibility assertions.
 *
 * Model-side integrity (validator issues, measure fills, duration
 * band) is pinned in
 * src/core/model/manualValidationFixtures.test.ts.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import {
  CURRENT_SONG_ID_KEY,
  DATABASE_NAME,
  DATABASE_VERSION,
  META_STORE,
  SONGS_STORE,
} from '../../src/app/storage/idb';
import type { TabDocument } from '../../src/core/model/types';

interface FixtureFile {
  readonly id: string;
  readonly title: string;
  readonly document: TabDocument;
}

const FIXTURE_DIR = fileURLToPath(
  new URL('../../specs/fixtures/manual/', import.meta.url),
);

const FIXTURE_FILES = [
  'ode-to-joy-guitar.json',
  'mary-lamb-mandolin.json',
] as const;

function loadFixture(fileName: string): FixtureFile {
  return JSON.parse(
    readFileSync(`${FIXTURE_DIR}${fileName}`, 'utf8'),
  ) as FixtureFile;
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

/** Injects the fixture as the cached working song (record + pointer).
 *  updatedAt is a fixed epoch-ms constant — determinism per the
 *  fixtures README. */
async function injectFixtureAsWorkingSong(
  page: import('@playwright/test').Page,
  fixture: FixtureFile,
): Promise<void> {
  await page.evaluate(
    async ({
      record,
      dbName,
      dbVersion,
      songsStore,
      metaStore,
      pointerKey,
    }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName, dbVersion);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const songsTransaction = db.transaction(songsStore, 'readwrite');
        songsTransaction.objectStore(songsStore).put(record);
        await new Promise<void>((resolve, reject) => {
          songsTransaction.oncomplete = () => resolve();
          songsTransaction.onerror = () => reject(songsTransaction.error);
        });
        const metaTransaction = db.transaction(metaStore, 'readwrite');
        metaTransaction.objectStore(metaStore).put(record.id, pointerKey);
        await new Promise<void>((resolve, reject) => {
          metaTransaction.oncomplete = () => resolve();
          metaTransaction.onerror = () => reject(metaTransaction.error);
        });
      } finally {
        db.close();
      }
    },
    {
      record: { ...fixture, updatedAt: 1735689600000 },
      dbName: DATABASE_NAME,
      dbVersion: DATABASE_VERSION,
      songsStore: SONGS_STORE,
      metaStore: META_STORE,
      pointerKey: CURRENT_SONG_ID_KEY,
    },
  );
}

for (const fileName of FIXTURE_FILES) {
  const fixture = loadFixture(fileName);
  const measureCount = fixture.document.tracks[0].measures.length;
  const noteCount = countNotes(fixture.document);
  const tempoBpm = fixture.document.tempo[0].bpm;

  test(`loads ${fileName} through the hydration path and renders it intact`, async ({
    page,
  }) => {
    // Any console error during boot/hydration/render is a failure —
    // the overfull guard, a validator rejection or a layout throw
    // would all surface here first.
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') {
        consoleErrors.push(message.text());
      }
    });

    await page.goto('/');
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

    // Fresh install = no cache: the seed is the working song until
    // the injected record takes over on the next boot.
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      'Seed Riff',
    );

    await injectFixtureAsWorkingSong(page, fixture);
    await page.reload();

    // Hydrated through the real boot path:
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      fixture.title,
    );
    await expect(page.locator('[data-testid="tempo-value"]')).toHaveValue(
      `${tempoBpm} BPM`,
    );
    // Full render: every measure and every note of the fixture.
    await expect(page.locator('.canvas-zone g.measure')).toHaveCount(
      measureCount,
    );
    await expect(page.locator('.canvas-zone svg g.note')).toHaveCount(
      noteCount,
    );
    expect(consoleErrors).toEqual([]);
  });
}
