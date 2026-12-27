/**
 * Shared IDB song seeder for the e2e suites (tests/e2e + tests/e2e-sync).
 *
 * Both suites pin the header song switcher against records the test
 * controls end to end, so the seeding lives HERE (one recipe, two
 * consumers). It is deliberately NOT inside song-switch.spec.ts: that
 * file registers its describes on import, and a spec importing a spec
 * would register those tests into the importing suite's run too.
 *
 * The seeder writes the REAL cache the app reads (the same IDB the
 * app boots from) — no stubs, no network: the switcher's
 * open → openSongById → hydrateSong path stays the REAL product
 * route.
 *
 * The record builder is PURE and Node-side ({@link
 * buildSeededDocument}): the browser seeder passes its output in as
 * evaluate arguments, and the P5.7/P5.8 print-parity pins import the
 * SAME builder to lay out the seeded song in Node — one recipe, one
 * document shape, no drift between the seeded record and the pin's
 * layout input.
 */

import {
  DATABASE_NAME,
  DATABASE_VERSION,
  META_STORE,
  RECENT_SONG_IDS_KEY,
  SONGS_STORE,
} from '../../src/app/storage/idb';
import type { Measure, TabDocument, Track } from '../../src/core/model/types';
import type { NoteDuration } from '../../src/core/model/duration';
import type { Page } from '@playwright/test';

/** One seeded song — the pins' handles are the id + title; the cache
 *  record shape lives in buildSeededDocument + seedSongs.
 *
 *  P4 additions (both OPTIONAL — existing seeds are untouched):
 *   - `artist` drives the artist sort column (absent/null renders
 *     '—' and sorts nulls-LAST under the artist key);
 *   - `updatedAt` pins the cache-write epoch explicitly — pass
 *     DISTINCT values when a pin asserts the updated order (the
 *     default Date.now() can collide at ms resolution, which is
 *     fine for the recents pins but would make an updated-order
 *     assertion flaky).
 *
 *  P5.7/P5.8 addition (OPTIONAL): `measureCount` — the recipe's
 *  document defaults to its original FOUR measures; the print-parity
 *  pins pass ~40 to force a MULTI-page print plan (the N=1 pins
 *  cannot observe page parity).
 *
 *  P5.14-5.16 review-round addition (OPTIONAL): `document` — a FULL
 *  document override (the poisoned-tuning pin seeds a track tuning
 *  the cache's structural validation does not range-check). The
 *  default recipe path is untouched; existing seeds never pass it. */
export interface SeededSong {
  readonly id: string;
  readonly title: string;
  readonly artist?: string | null;
  readonly updatedAt?: number;
  readonly measureCount?: number;
  readonly document?: TabDocument;
}

/** The recipe's guitar track (shared by both documents below — one
 *  tuning literal, two measure sets). */
function seededGuitarTrack(
  measures: readonly Measure[],
  trackId: string,
): Track {
  return {
    id: trackId,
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
    measures,
  };
}

/** The recipe's document — mirrors buildNewSong's shape (one guitar
 *  track, 4/4 measures at 120 BPM) with notes in measure 0 so a
 *  seeded song renders and plays like a real one. PURE and typed
 *  against the model: the browser seeder AND the Node-side parity
 *  pins share this builder (module doc). */
export function buildSeededDocument(measureCount = 4): TabDocument {
  const quarter: NoteDuration = { base: 'quarter', dots: 0, triplet: false };
  const measures: Measure[] = Array.from(
    { length: measureCount },
    (_, measureIndex) => ({
      clef: 'tab',
      voices: [
        {
          notes:
            measureIndex === 0
              ? // The seed's m0 rhythm (four quarters, strings
                // 5..2) — the song renders and plays like a real
                // one; every string index is inside the tuning.
                [5, 4, 3, 2].map((string) => ({
                  string,
                  fret: 0,
                  duration: quarter,
                }))
              : [],
        },
      ],
    }),
  );
  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    tracks: [seededGuitarTrack(measures, 'e2e-switch-guitar')],
  };
}

/** The DENSE print-sample document (print-letter lane — the owner
 *  eyeball artifact): the new print geometry at maximum information
 *  density.
 *
 *  - 8 measures of 4/4, EVERY measure full of 16 sixteenths — the
 *    solver's 4/4 unit packs them at 4 per line (two systems, one
 *    Letter page);
 *  - the fret cycle puts two-digit labels ADJACENT to each other
 *    (12|10 share a system line) — the collision posture's worst
 *    case (the owner's "~13px slot vs 13.33px floor font" ink
 *    comparison) rendered for real;
 *  - chord symbols + one measure-anchored text line ride along so
 *    every FLOORED text class (fret digits, chord glyphs, text
 *    glyphs, measure numbers) appears in the artifact.
 *
 *  No onsets: the legacy cumulative walk fills each 16-slot grid
 *  exactly (16 sixteenths = the whole 4/4 measure). */
export function buildDensePrintDocument(measureCount = 8): TabDocument {
  const sixteenth: NoteDuration = {
    base: 'sixteenth',
    dots: 0,
    triplet: false,
  };
  // The fret cycle lands two-digit labels on adjacent ticks (slots
  // 0/1 = fret 12 then 10); the string cycle rotates the staff so
  // the artifact shows digits across every line.
  const fretCycle = [12, 10, 7, 5];
  const stringCycle = [5, 4, 3, 2];
  const measures: Measure[] = Array.from({ length: measureCount }, () => ({
    clef: 'tab',
    voices: [
      {
        notes: Array.from({ length: 16 }, (_, slot) => ({
          string: stringCycle[slot % stringCycle.length],
          fret: fretCycle[slot % fretCycle.length],
          duration: sixteenth,
        })),
      },
    ],
  }));
  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    chords: [
      { measureIndex: 0, position: 0, symbol: 'Am' },
      { measureIndex: 1, position: 0, symbol: 'G' },
      { measureIndex: 2, position: 0, symbol: 'D' },
      { measureIndex: 3, position: 8, symbol: 'Em' },
    ],
    texts: [{ text: 'Dense print sample', measureIndex: 4 }],
    tracks: [seededGuitarTrack(measures, 'e2e-dense-print-guitar')],
  };
}

/** The dense print sample as a seedable song (the artifact's handle —
 *  the seeded record IS the builder's output, one recipe). */
export const DENSE_PRINT_SONG: SeededSong = {
  id: 'e2e-dense-print-song',
  title: 'Dense Print Sample',
  document: buildDensePrintDocument(),
};

/** Seeds songs into the REAL cache (the same IDB the app reads): one
 *  songs-store record per song + the recents meta list (newest first
 *  — array order), so the header's dropdown shows them and
 *  openSongById resolves them cache-first (no network). The recents
 *  CAP/dedupe lives in the app's write path (workingSong) — a pin
 *  seeding the meta list directly can exceed it on purpose (the
 *  scroll-window pin seeds nine). */
export async function seedSongs(
  page: Page,
  songs: readonly SeededSong[],
): Promise<void> {
  // The records are built Node-side (the pure builder — module doc)
  // and ride in as evaluate ARGUMENTS: the browser never rebuilds
  // the document shape, so the seeded record and any pin reusing the
  // builder stay byte-identical by construction.
  const records = songs.map((song) => ({
    id: song.id,
    title: song.title,
    // P4: artist + an explicit cache-write epoch ride along when
    // the caller supplies them (the sort pins); the defaults keep
    // every existing seed byte-identical.
    artist: song.artist ?? null,
    document: song.document ?? buildSeededDocument(song.measureCount ?? 4),
    updatedAt: song.updatedAt ?? Date.now(),
  }));
  await page.evaluate(
    async (args) => {
      // Schema constants ride in as evaluate ARGUMENTS: the seeding
      // runs in the browser, where Node-side imports do not exist —
      // a future version bump must not die here as a mystery
      // VersionError (review nit).
      const {
        records: seeded,
        dbName,
        dbVersion,
        songsStore,
        metaStore,
        recentKey,
      } = args;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName, dbVersion);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const transaction = db.transaction([songsStore, metaStore], 'readwrite');
      for (const record of seeded) {
        transaction.objectStore(songsStore).put(record);
      }
      // Out-of-line key, newest first — the recents contract (the
      // cap/dedupe lives in the app; the LIST order is the array
      // order, which the scroll-window pin measures against).
      transaction.objectStore(metaStore).put(
        seeded.map((record) => record.id),
        recentKey,
      );
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      db.close();
    },
    {
      records,
      dbName: DATABASE_NAME,
      dbVersion: DATABASE_VERSION,
      songsStore: SONGS_STORE,
      metaStore: META_STORE,
      recentKey: RECENT_SONG_IDS_KEY,
    },
  );
}

/** Distinct seeded recents for the scroll-window pins — newest first
 *  (array order = dropdown order). */
export function seededRecents(count: number): SeededSong[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `e2e-switcher-recent-${index + 1}`,
    title: `Switcher Recent ${String(index + 1).padStart(2, '0')}`,
  }));
}
