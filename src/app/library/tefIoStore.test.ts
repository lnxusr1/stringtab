/**
 * TEF I/O orchestration store tests (P2.8; FR-2.1.x/FR-2.2.x).
 *
 * The harness mirrors libraryStore.test.ts: the REAL IDB-backed cache
 * over fakeIndexedDb, recording fakes for the sync write feed /
 * navigator / file writer / working-song view. The import fixtures are
 * the REAL corpus + committed malformed files (the same bytes the e2e
 * feeds the UI).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installFakeIndexedDb } from '../storage/fakeIndexedDb';
import { createIndexedDbSongCache } from '../storage/songCache';
import { testDocument, UUID_A, UUID_B } from '../sync/fakes';
import { SEED_SONG_ID } from '../state/seedEditorSong';
import { parseTef } from '../../core/tef';
import { hasCorpusFixture } from '../../core/tef/testCorpus';
import {
  createTefIoStore,
  zipArchiveFilename,
  type TefIoStore,
  type WorkingSongView,
} from './tefIoStore';
import { loadTefImportMeta, saveTefImportMeta } from './tefImportMeta';
import { exportSongTef } from './tefExport';
import type { TefFileWriter } from './tefFileDelivery';
import { parseZipArchive } from './zipTestReader';
import type { TabDocument } from '../../core/model/types';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(relative: string): { name: string; bytes: Uint8Array } {
  const name = relative.split('/').pop() as string;
  return {
    name,
    bytes: new Uint8Array(readFileSync(join(CORPUS, relative))),
  };
}

interface WrittenRecord {
  id: string;
  title: string;
  document: TabDocument;
  updatedAt: number;
  artist?: string | null;
  /** Library-tags lane: the batch tag rides the record when the panel
   *  carries one. */
  tags?: readonly string[];
  /** Comments/copyright lane: the file's header text graduates onto
   *  the RECORD (the sidecar's scope narrowed to notes/url/lyrics/
   *  extras — 04 precedence ruling). */
  comments?: string;
  copyright?: string;
}

/** A manual gate: `enter()` fires when the gated operation STARTS,
 *  `release()` lets it finish — the harness for the confirmImport
 *  race proofs (the panel must not mutate under a running confirm). */
function createGate(): {
  enter: () => void;
  release: () => void;
  entered: Promise<void>;
  promise: Promise<void>;
} {
  let enterResolve!: () => void;
  let releaseResolve!: () => void;
  const entered = new Promise<void>((resolve) => {
    enterResolve = resolve;
  });
  const promise = new Promise<void>((resolve) => {
    releaseResolve = resolve;
  });
  return { enter: enterResolve, release: releaseResolve, entered, promise };
}

interface Harness {
  store: TefIoStore;
  cache: ReturnType<typeof createIndexedDbSongCache>;
  writes: WrittenRecord[];
  opened: string[];
  fileWrites: { filename: string; bytes: Uint8Array }[];
  batches: { filename: string; bytes: Uint8Array }[][];
  /** The progress notices the store published (non-null only) — the
   *  per-file progress pins ("Packaging k / N…" / "Exporting k / N…"). */
  progressNotices: string[];
  /** Forces the next file-writer call to fail (delivery error path). */
  setError(error: Error | null): void;
  /** Review round b29c478 fix 2: makes the next file-writer write
   *  resolve FALSE (the cancelled-save-dialog posture). */
  setFileCancel(on: boolean): void;
  /** Swaps the working-song view the header export reads. */
  setWorking(view: WorkingSongView): void;
}

let restoreIdb: () => void;
let harness: Harness;

function buildHarness(): Harness {
  const cache = createIndexedDbSongCache();
  const writes: WrittenRecord[] = [];
  const opened: string[] = [];
  const fileWrites: { filename: string; bytes: Uint8Array }[] = [];
  const batches: { filename: string; bytes: Uint8Array }[][] = [];
  const state: {
    fileError: Error | null;
    fileCancel: boolean;
    username: string | null;
  } = {
    fileError: null,
    fileCancel: false,
    username: 'lib-tester',
  };
  const workingState: { view: WorkingSongView } = {
    view: { id: UUID_A, title: 'Working Song', document: testDocument() },
  };

  const fileWriter: TefFileWriter = {
    async write(filename, bytes) {
      if (state.fileError !== null) {
        throw state.fileError;
      }
      // Review round b29c478 fix 2: a cancelled picker resolves
      // FALSE (the store must not claim a write that did not
      // happen); the pin below injects it.
      if (state.fileCancel) {
        return false;
      }
      fileWrites.push({ filename, bytes });
      return true;
    },
    async writeSequential(entries, _delayMs, onProgress) {
      if (state.fileError !== null) {
        throw state.fileError;
      }
      // Mirrors the browser writer: progress fires per entry BEFORE
      // its download (the store's "Exporting k / N…" notice).
      for (const index of entries.keys()) {
        onProgress?.(index + 1, entries.length);
      }
      batches.push(entries.map((entry) => ({ ...entry })));
    },
  };

  const store = createTefIoStore({
    writeRecord: async (record) => {
      writes.push(record);
      // Mirrors the real commitLocalEdit: the record lands in cache.
      await cache.saveSong({
        id: record.id,
        title: record.title,
        document: record.document,
        updatedAt: record.updatedAt,
        artist: record.artist,
        tags: record.tags,
        version: 0,
      });
    },
    openSong: async (songId) => {
      opened.push(songId);
      return true;
    },
    cache,
    getWorkingSong: () => workingState.view,
    fileWriter,
    getUsername: () => state.username,
    now: () => 1000,
  });

  // The progress-notice recorder: every published non-null progress
  // value, in order (the store publishes via zustand set).
  const progressNotices: string[] = [];
  store.subscribe((next) => {
    if (next.progress !== null) {
      progressNotices.push(next.progress);
    }
  });

  return {
    store,
    cache,
    writes,
    opened,
    fileWrites,
    batches,
    progressNotices,
    setError: (error) => {
      state.fileError = error;
    },
    setFileCancel: (on) => {
      state.fileCancel = on;
    },
    setWorking: (view) => {
      workingState.view = view;
    },
  };
}

beforeEach(() => {
  ({ restore: restoreIdb } = installFakeIndexedDb());
  harness = buildHarness();
});

afterEach(() => {
  restoreIdb();
});

// ============================================================================
// Import intake (FR-2.1.1–2.1.3)
// ============================================================================

describe('addFiles (the review panel intake)', () => {
  it('parses a .tef into a ready row with the stem title (FR-2.1.2)', () => {
    harness.store.getState().addFiles([load('gt-guitar.tef')]);
    const items = harness.store.getState().importItems;
    expect(items).toHaveLength(1);
    expect(items[0]?.status).toBe('ready');
    expect(items[0]?.title).toBe('gt-guitar');
    expect(items[0]?.filename).toBe('gt-guitar.tef');
    expect(items[0]?.parsed?.document.tracks).toHaveLength(1);
  });

  it.skipIf(!hasCorpusFixture('are_you_washed.tef'))(
    "the owner's are_you_washed.tef intakes as a ready row (no malformed banner) and confirms into the 5-track song",
    () => {
    // The owner-report regression pin, app layer: the file whose
    // chord-stacked/polyphonic measures used to blow up layoutTrack's
    // overfull guard (the reported "malformed") now intakes as a
    // READY row — no failure banner — and confirms into the full
    // 5-track song. The melody pickup keeps beats 3/4 (onsets 8/12)
    // through the store's intake (the import-fix pins live in
    // src/core/tef/are-you-washed-import.test.ts).
    harness.store.getState().addFiles([load('are_you_washed.tef')]);
    const items = harness.store.getState().importItems;
    expect(items).toHaveLength(1);
    expect(items[0]?.status).toBe('ready');
    expect(items[0]?.failure).toBeNull();
    expect(items[0]?.title).toBe('are_you_washed');
    expect(items[0]?.parsed?.document.tracks).toHaveLength(5);
    const melodyPickup =
      items[0]?.parsed?.document.tracks[0]?.measures[0]?.voices[0]?.notes;
    expect(melodyPickup?.map((note) => note.onset)).toEqual([8, 12]);
  });

  it('surfaces the IR-3 error for a malformed file (FR-2.1.3)', () => {
    harness.store
      .getState()
      .addFiles([load('malformed/malformed-truncated-measures.tef')]);
    const items = harness.store.getState().importItems;
    expect(items[0]?.status).toBe('error');
    const failure = items[0]?.failure;
    expect(failure?.message).toContain('malformed-truncated-measures.tef');
    expect(failure?.byteOffset).not.toBeNull();
    expect(failure?.region).not.toBeNull();
    expect(failure?.details.length).toBeGreaterThan(0);
  });

  it('gates non-.tef files honestly (FR-2.1.1)', () => {
    harness.store
      .getState()
      .addFiles([{ name: 'notes.txt', bytes: new Uint8Array() }]);
    const items = harness.store.getState().importItems;
    expect(items[0]?.status).toBe('error');
    expect(items[0]?.failure?.message).toContain('.tef');
  });

  it('mixes ready + error rows in one drop (per-file posture)', () => {
    harness.store
      .getState()
      .addFiles([
        load('gt-guitar.tef'),
        load('malformed/malformed-empty.tef'),
        { name: 'readme.md', bytes: new Uint8Array() },
      ]);
    const items = harness.store.getState().importItems;
    expect(items.map((item) => item.status)).toEqual([
      'ready',
      'error',
      'error',
    ]);
  });

  it('appends to an open panel (same name twice = two items)', () => {
    harness.store.getState().addFiles([load('gt-guitar.tef')]);
    harness.store.getState().addFiles([load('gt-guitar.tef')]);
    const items = harness.store.getState().importItems;
    expect(items).toHaveLength(2);
    expect(new Set(items.map((item) => item.key)).size).toBe(2);
  });

  it('a read-failure intake entry becomes an honest error row (P2.14 review item 1)', () => {
    // GIVEN an intake entry whose File API read failed (cloud
    // placeholder posture) NEXT TO a good file:
    harness.store.getState().addFiles([
      {
        name: 'placeholder.tef',
        readError: 'The cloud file is not available offline.',
      },
      load('gt-guitar.tef'),
    ]);

    // THEN the failure is a panel error row (the panel OPENS, the
    // batch continues — the read failure never takes the intake
    // down), and the good file is parsed untouched:
    const items = harness.store.getState().importItems;
    expect(items).toHaveLength(2);
    expect(items[0]?.status).toBe('error');
    expect(items[0]?.failure?.message).toContain('could not be read');
    expect(items[0]?.failure?.message).toContain('placeholder.tef');
    expect(items[1]?.status).toBe('ready');
    expect(items[1]?.title).toBe('gt-guitar');
  });
});

describe('panel edits', () => {
  it('setItemTitle / removeItem / clearImportPanel', () => {
    harness.store.getState().addFiles([load('gt-guitar.tef')]);
    const key = harness.store.getState().importItems[0]!.key;

    harness.store.getState().setItemTitle(key, 'Renamed Stem');
    expect(harness.store.getState().importItems[0]?.title).toBe('Renamed Stem');

    harness.store.getState().removeItem(key);
    expect(harness.store.getState().importItems).toHaveLength(0);

    harness.store.getState().addFiles([load('gt-guitar.tef')]);
    harness.store.getState().clearImportPanel();
    expect(harness.store.getState().importItems).toHaveLength(0);
  });
});

// ============================================================================
// confirmImport (FR-2.1.1: new song in the current account)
// ============================================================================

describe('confirmImport', () => {
  it('single import: writes the record, persists import meta, opens the song', async () => {
    harness.store.getState().addFiles([load('gt-guitar.tef')]);

    const result = await harness.store.getState().confirmImport();

    expect(result?.imported).toBe(1);
    expect(result?.failed).toBe(0);
    expect(harness.writes).toHaveLength(1);
    const written = harness.writes[0]!;
    expect(written.title).toBe('gt-guitar');
    // gt-guitar's author field is empty — its attribution text rides
    // COMMENTS (the parser is the truth; P2.6). Comments/copyright
    // lane: the header text graduates onto the RECORD (the sidecar's
    // scope narrowed — 04 precedence ruling).
    expect(written.artist).toBeUndefined();
    expect(written.comments).toBeTruthy();
    expect(written.document.tracks).toHaveLength(1);
    // The sync feed carried it (create entry posture is the repo's).
    // Import meta rode alongside (IR-1/ER-3 fidelity) — the extras
    // bag ONLY: comments/copyright are NOT in the sidecar anymore
    // (the lane's scope narrowing; the record carries them above).
    const meta = await loadTefImportMeta(written.id);
    expect(meta?.comments).toBeUndefined();
    expect(meta?.extras.length).toBeGreaterThan(0);
    // Single import opens as the working song:
    expect(harness.opened).toEqual([written.id]);
    expect(result?.openSongId).toBe(written.id);
    expect(harness.store.getState().notice).toContain('Imported');
    // The panel consumed the ready row.
    expect(harness.store.getState().importItems).toHaveLength(0);
  });

  it.skipIf(!hasCorpusFixture('Ban-AngelineBaker-Bas.tef'))(
    'REFERENCE FIXTURE: Ban-AngelineBaker-Bas.tef — comments land on the RECORD, copyright absent, artist rides (the owner reference shape)',
    async () => {
    // The owner's reference file (verbatim note: "BAN-AngelineBaker-
    // Bas.tef has comments, artist, and title in the TEF file source
    // for reference") — the fixture probe pins the header shape:
    // title "Angeline The Baker", comments "Basic Banjo,Key of D,
    // Drop C Tuning- Capo 2", artist [third-party] (Family B:
    // three NUL-terminated header fields; NO copyright field in the
    // file).
    harness.store.getState().addFiles([load('Ban-AngelineBaker-Bas.tef')]);

    const result = await harness.store.getState().confirmImport();

    expect(result?.imported).toBe(1);
    expect(harness.writes).toHaveLength(1);
    const written = harness.writes[0]!;
    // THE PIN: the file's header comments land on the RECORD (not
    // just the sidecar), copyright is ABSENT (the file carries none),
    // artist rides like every lane:
    expect(written.comments).toBe(
      'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
    );
    expect(written.copyright).toBeUndefined();
    // The reference fixture's artist value is local-only third-party
    // attribution — pin the LANE (artist rides the record), not the name.
    expect(written.artist).toBeTruthy();
    // The sidecar keeps the narrowed scope: no comments/copyright.
    const meta = await loadTefImportMeta(written.id);
    expect(meta === null || meta.comments === undefined).toBe(true);
    expect(meta === null || meta.copyright === undefined).toBe(true);
  });

  it('batch import: stays on the library (no auto-open)', async () => {
    harness.store
      .getState()
      .addFiles([load('gt-guitar.tef'), load('gt-banjo.tef')]);

    const result = await harness.store.getState().confirmImport();

    expect(result?.imported).toBe(2);
    expect(harness.writes).toHaveLength(2);
    expect(harness.opened).toHaveLength(0);
    expect(result?.openSongId).toBeNull();
    expect(harness.store.getState().notice).toContain('2 songs');
  });

  it('a failed file creates NOTHING and stays visible (IR-3 all-or-nothing)', async () => {
    harness.store
      .getState()
      .addFiles([
        load('gt-guitar.tef'),
        load('malformed/malformed-truncated-header.tef'),
      ]);

    const result = await harness.store.getState().confirmImport();

    // The malformed file failed at INTAKE (it never became ready), so
    // the confirm itself carries no failures — but it created NOTHING
    // for the bad file, and its error row stays in the panel.
    expect(result?.imported).toBe(1);
    expect(result?.failed).toBe(0);
    expect(harness.writes).toHaveLength(1);
    const items = harness.store.getState().importItems;
    expect(items).toHaveLength(1);
    expect(items[0]?.status).toBe('error');
    expect(items[0]?.failure?.byteOffset).not.toBeNull();
  });

  it('an invalid edited title flips the row to the error surface', async () => {
    harness.store.getState().addFiles([load('gt-guitar.tef')]);
    const key = harness.store.getState().importItems[0]!.key;
    harness.store.getState().setItemTitle(key, '   ');

    const result = await harness.store.getState().confirmImport();

    // Nothing was imported; the row carries the validation error.
    expect(result?.imported).toBe(0);
    expect(result?.failed).toBe(1);
    expect(harness.writes).toHaveLength(0);
    const items = harness.store.getState().importItems;
    expect(items[0]?.status).toBe('error');
    expect(items[0]?.failure?.message).toContain('Title');
    // P2.14 review item 7: the copy must not reference a title INPUT
    // (error rows have none) — it names the honest paths instead.
    expect(items[0]?.failure?.details.join(' ')).toContain('Remove this file');
  });

  it('resolves null when no file is ready', async () => {
    harness.store.getState().addFiles([load('malformed/malformed-empty.tef')]);
    const result = await harness.store.getState().confirmImport();
    expect(result).toBeNull();
  });

  it('reportNotice surfaces view-owned guidance copy (FR-2.2.1 decline path)', () => {
    harness.store.getState().reportNotice('Batch export cancelled.');
    expect(harness.store.getState().notice).toBe('Batch export cancelled.');
    harness.store.getState().clearNotice();
    expect(harness.store.getState().notice).toBeNull();
  });

  it('the imported song lands in the cache (the library sees it)', async () => {
    harness.store.getState().addFiles([load('gt-guitar.tef')]);
    await harness.store.getState().confirmImport();
    const cached = await harness.cache.loadSong(harness.writes[0]!.id);
    expect(cached?.title).toBe('gt-guitar');
  });

  // --- P2.14 review item 3: the confirmImport race shapes ------------
  // The view FREEZES the panel while busy (✕/inputs/drop disabled);
  // these proofs pin the STORE contract underneath the freeze — a
  // programmatic or exotic mutation mid-flight must never import a
  // row the user removed, nor silently discard a row appended mid-
  // flight. A gated write feed holds the confirm between iterations.

  function buildGatedHarness(): {
    store: TefIoStore;
    writes: string[];
    gate: ReturnType<typeof createGate>;
  } {
    const gate = createGate();
    const writes: string[] = [];
    const store = createTefIoStore({
      writeRecord: async (record) => {
        gate.enter();
        await gate.promise;
        writes.push(record.title);
      },
      openSong: async () => true,
      cache: harness.cache,
      getUsername: () => 'lib-tester',
      getWorkingSong: () => ({
        id: UUID_A,
        title: 'Gated Working Song',
        document: testDocument(),
      }),
      fileWriter: {
        write: async () => true,
        writeSequential: async () => {},
      },
      now: () => 1000,
    });
    return { store, writes, gate };
  }

  it('confirmImport skips a row removed mid-flight (the ✕ race)', async () => {
    // GIVEN two ready files and a gated write feed:
    const { store, writes, gate } = buildGatedHarness();
    store.getState().addFiles([load('gt-guitar.tef'), load('gt-banjo.tef')]);
    const secondItem = store.getState().importItems[1]!;

    // WHEN the confirm starts, the first write is in flight, and the
    // user removes the SECOND row mid-flight:
    const confirming = store.getState().confirmImport();
    await gate.entered;
    store.getState().removeItem(secondItem!.key);
    gate.release();
    const result = await confirming;

    // THEN the removed row was NOT imported (the membership
    // re-check per iteration saw it gone) — only the first file
    // landed, and the panel closed clean:
    expect(writes).toEqual(['gt-guitar']);
    expect(result?.imported).toBe(1);
    expect(result?.failed).toBe(0);
    expect(store.getState().importItems).toHaveLength(0);
    expect(store.getState().busy).toBe(false);
  });

  it('confirmImport keeps a row appended mid-flight visible (the drop race)', async () => {
    // GIVEN one ready file and a gated write feed:
    const { store, writes, gate } = buildGatedHarness();
    store.getState().addFiles([load('gt-guitar.tef')]);

    // WHEN the confirm starts and a SECOND file is appended
    // mid-flight (a drop that beat the freeze):
    const confirming = store.getState().confirmImport();
    await gate.entered;
    store.getState().addFiles([load('gt-banjo.tef')]);
    gate.release();
    const result = await confirming;

    // THEN the first file imported, the mid-flight file was NOT
    // imported — but it stays VISIBLE as a ready row (the final
    // filter keeps never-processed rows; nothing is silently
    // discarded):
    expect(writes).toEqual(['gt-guitar']);
    expect(result?.imported).toBe(1);
    const items = store.getState().importItems;
    expect(items).toHaveLength(1);
    expect(items[0]?.status).toBe('ready');
    expect(items[0]?.filename).toBe('gt-banjo.tef');
    expect(store.getState().busy).toBe(false);
    // The user can confirm the appended row in a second pass:
    const second = await store.getState().confirmImport();
    expect(second?.imported).toBe(1);
    expect(writes).toEqual(['gt-guitar', 'gt-banjo']);
  });
});

// ============================================================================
// Library-tags lane (05 FR-1.2 amendment) — the import panel's ONE
// batch field: "Tag this import as…" applies to the WHOLE ready set.
// ============================================================================

describe('confirmImport — the batch tag field (library-tags lane)', () => {
  it('lands the batch tag on the WHOLE imported set', async () => {
    // GIVEN two ready files and the batch tag typed into the panel:
    harness.store
      .getState()
      .addFiles([load('gt-guitar.tef'), load('gt-banjo.tef')]);
    harness.store.getState().setBatchTag('  bluegrass  ');

    // WHEN the batch is confirmed:
    const result = await harness.store.getState().confirmImport();

    // THEN EVERY song carries the normalized tag (create-on-use; the
    // owner's import-time grouping moment — the batch, not the row):
    expect(result?.imported).toBe(2);
    expect(harness.writes).toHaveLength(2);
    for (const written of harness.writes) {
      expect(written.tags).toEqual(['bluegrass']);
    }
  });

  it('an EMPTY batch tag leaves the songs untagged', async () => {
    // GIVEN two ready files and NO batch tag (the field left empty):
    harness.store
      .getState()
      .addFiles([load('gt-guitar.tef'), load('gt-banjo.tef')]);

    // WHEN the batch is confirmed:
    const result = await harness.store.getState().confirmImport();

    // THEN the songs are untagged (empty = untagged — the field is
    // OPTIONAL):
    expect(result?.imported).toBe(2);
    for (const written of harness.writes) {
      expect(written.tags).toBeUndefined();
    }
  });

  it('a whitespace-only batch tag normalizes to untagged', async () => {
    harness.store.getState().addFiles([load('gt-guitar.tef')]);
    harness.store.getState().setBatchTag('   ');

    const result = await harness.store.getState().confirmImport();

    expect(result?.imported).toBe(1);
    expect(harness.writes[0]?.tags).toBeUndefined();
  });

  it('the draft resets once the set is imported', async () => {
    // GIVEN a tagged batch that imported:
    harness.store.getState().addFiles([load('gt-guitar.tef')]);
    harness.store.getState().setBatchTag('rock');
    await harness.store.getState().confirmImport();

    // THEN the panel starts fresh (a new drop begins untagged):
    expect(harness.store.getState().batchTag).toBe('');
  });

  it('clearing the panel resets the batch tag draft', async () => {
    harness.store.getState().addFiles([load('gt-guitar.tef')]);
    harness.store.getState().setBatchTag('rock');

    harness.store.getState().clearImportPanel();

    expect(harness.store.getState().batchTag).toBe('');
    expect(harness.store.getState().importItems).toHaveLength(0);
  });
});

// ============================================================================
// Export (FR-2.2.1/FR-2.2.2)
// ============================================================================

describe('exportWorkingSong (the header action)', () => {
  it('exports the editor state + cache artist + import meta', async () => {
    // GIVEN a working song with a cache record carrying an artist and
    // persisted import meta:
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Working Song',
      document: testDocument(),
      updatedAt: 1000,
      artist: 'Some Artist',
      version: 3,
    });
    await saveTefImportMeta(UUID_A, {
      extras: [],
      comments: 'working notes',
    });

    // WHEN the export runs,
    const ok = await harness.store.getState().exportWorkingSong();

    // THEN the writer received the serialized song:
    expect(ok).toBe(true);
    expect(harness.fileWrites).toHaveLength(1);
    const expected = exportSongTef({
      title: 'Working Song',
      artist: 'Some Artist',
      document: testDocument(),
      importMeta: { extras: [], comments: 'working notes' },
    });
    expect(harness.fileWrites[0]!.filename).toBe(expected.filename);
    expect(
      Buffer.from(harness.fileWrites[0]!.bytes).equals(
        Buffer.from(expected.bytes),
      ),
    ).toBe(true);
  });

  it('degrades to a title-only export on a cache miss', async () => {
    harness.setWorking({
      id: UUID_B,
      title: 'Working Song',
      document: testDocument(),
    });
    const ok = await harness.store.getState().exportWorkingSong();
    expect(ok).toBe(true);
    expect(harness.fileWrites[0]!.filename).toBe('Working Song.tef');
  });

  it('surfaces a delivery failure honestly', async () => {
    harness.setError(new Error('disk on fire'));
    const ok = await harness.store.getState().exportWorkingSong();
    expect(ok).toBe(false);
    expect(harness.store.getState().error).toContain('disk on fire');
    expect(harness.store.getState().busy).toBe(false);
  });
});

describe('exportSong (the library row action)', () => {
  it('exports a cached song by id', async () => {
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Row Song',
      document: testDocument(),
      updatedAt: 1000,
      version: 1,
    });

    const ok = await harness.store.getState().exportSong(UUID_A);

    expect(ok).toBe(true);
    expect(harness.fileWrites[0]!.filename).toBe('Row Song.tef');
  });

  it('errors when the record is gone', async () => {
    const ok = await harness.store.getState().exportSong(UUID_B);
    expect(ok).toBe(false);
    expect(harness.store.getState().error).toContain('no longer available');
  });
});

describe('exportAll (FR-2.2.1 batch — the library batch-scale lane)', () => {
  it('exports the library in deterministic order, seed excluded', async () => {
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Zebra',
      document: testDocument(),
      updatedAt: 1000,
      slug: 'zebra',
      version: 1,
    });
    await harness.cache.saveSong({
      id: UUID_B,
      title: 'Alpha',
      document: testDocument(),
      updatedAt: 1000,
      slug: 'alpha',
      version: 1,
    });
    await harness.cache.saveSong({
      id: SEED_SONG_ID,
      title: 'Seed demo',
      document: testDocument(),
      updatedAt: 1000,
      version: 0,
    });

    const result = await harness.store.getState().exportAll();

    expect(result?.exported).toBe(2);
    expect(harness.batches).toHaveLength(1);
    expect(harness.batches[0]!.map((file) => file.filename)).toEqual([
      'Alpha.tef',
      'Zebra.tef',
    ]);
    expect(harness.store.getState().notice).toContain('Exported 2');
    // The sequential posture keeps its FR-2.2.1 fallback guidance:
    expect(harness.store.getState().notice).toContain(
      'allow multiple downloads',
    );
  });

  it('the sequential path paints "Exporting k / N…" per file (progress pin)', async () => {
    // GIVEN two songs in the library:
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Alpha',
      document: testDocument(),
      updatedAt: 1000,
      version: 1,
    });
    await harness.cache.saveSong({
      id: UUID_B,
      title: 'Beta',
      document: testDocument(),
      updatedAt: 1000,
      version: 1,
    });

    // WHEN the batch runs in the default (sequential) mode:
    await harness.store.getState().exportAll();

    // THEN the progress notice fired per file, 1-indexed, and the
    // final count is right (the "silent minute" is now a live count):
    expect(harness.progressNotices).toEqual([
      'Exporting 1 / 2…',
      'Exporting 2 / 2…',
    ]);
    expect(harness.store.getState().progress).toBeNull(); // retired at the end
  });

  it('the zip path delivers ONE archive with the round-tripping entries', async () => {
    // GIVEN two songs (Unicode title included — the EFS flag path):
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Übersteuerung',
      document: testDocument(),
      updatedAt: 1000,
      version: 1,
    });
    await harness.cache.saveSong({
      id: UUID_B,
      title: 'Alpha',
      document: testDocument(),
      updatedAt: 1000,
      version: 1,
    });

    // WHEN the batch runs in zip mode:
    const result = await harness.store.getState().exportAll('zip');

    // THEN exactly ONE delivery happened (the fileWriter.write path —
    // the save-dialog/anchor single-file posture, FR-2.2.2), named
    // `<user>-library-<N>-songs-<date>.zip`:
    expect(harness.batches).toHaveLength(0); // no sequential downloads
    expect(harness.fileWrites).toHaveLength(1);
    const archive = harness.fileWrites[0]!;
    expect(archive.filename).toBe('lib-tester-library-2-songs-1970-01-01.zip');
    expect(result?.archiveFilename).toBe(archive.filename);
    expect(result?.exported).toBe(2);

    // AND the archive round-trips through the INDEPENDENT reader:
    // both .tef payloads parse, in the batch's deterministic order:
    const entries = parseZipArchive(archive.bytes);
    expect(entries.map((item) => item.filename)).toEqual([
      'Alpha.tef',
      'Übersteuerung.tef',
    ]);
    for (const item of entries) {
      expect(() => parseTef(item.bytes)).not.toThrow();
    }
    expect(harness.store.getState().notice).toContain(archive.filename);
  });

  it('a CANCELLED save dialog claims nothing (review round b29c478 fix 2)', async () => {
    // GIVEN a zip-mode batch:
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Alpha',
      document: testDocument(),
      updatedAt: 1000,
      version: 1,
    });

    // WHEN the picker is cancelled (the writer resolves FALSE):
    harness.setFileCancel(true);
    try {
      const result = await harness.store.getState().exportAll('zip');

      // THEN nothing was delivered and the notice says so — the old
      // posture claimed an export that never happened:
      expect(result).toBeNull();
      expect(harness.fileWrites).toHaveLength(0);
      expect(harness.store.getState().notice).toBe(
        'Export cancelled — nothing was downloaded.',
      );
    } finally {
      harness.setFileCancel(false);
    }
  });

  it('colliding ER-4 stems get distinct zip entry names (review round b29c478 fix 1)', async () => {
    // GIVEN two songs whose sanitized stems collide ("Song" and
    // "Song!" both → Song.tef):
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Song',
      document: testDocument(),
      updatedAt: 1000,
      version: 1,
    });
    await harness.cache.saveSong({
      id: UUID_B,
      title: 'Song!',
      document: testDocument(),
      updatedAt: 1000,
      version: 1,
    });

    // WHEN the zip batch runs:
    await harness.store.getState().exportAll('zip');

    // THEN the archive carries DISTINCT names (an extractor would
    // otherwise overwrite the first entry — silent song loss):
    const entries = parseZipArchive(harness.fileWrites[0]!.bytes);
    expect(entries.map((item) => item.filename)).toEqual([
      'Song.tef',
      'Song-2.tef',
    ]);
  });

  it('the zip path paints "Packaging k / N…" per entry (progress pin)', async () => {
    // GIVEN two songs:
    for (const [index, id] of [UUID_A, UUID_B].entries()) {
      await harness.cache.saveSong({
        id,
        title: `Song ${index}`,
        document: testDocument(),
        updatedAt: 1000,
        version: 1,
      });
    }

    // WHEN the zip batch runs:
    await harness.store.getState().exportAll('zip');

    // THEN the packaging progress fired per entry (the chunked
    // build's boundary — the view paints it between yields):
    expect(harness.progressNotices).toEqual([
      'Packaging 1 / 2…',
      'Packaging 2 / 2…',
    ]);
  });

  it('errors on an empty library (never a silent no-op)', async () => {
    const result = await harness.store.getState().exportAll();
    expect(result).toBeNull();
    expect(harness.store.getState().error).toContain('empty');
  });

  it('attributes a serialize failure to the song', async () => {
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Bad\u0000Song',
      document: testDocument(),
      updatedAt: 1000,
      version: 1,
    });
    const result = await harness.store.getState().exportAll();
    expect(result).toBeNull();
    expect(harness.store.getState().error).toContain('Bad\u0000Song');
  });

  it('a zip-mode delivery failure surfaces honestly (no archive claimed)', async () => {
    // GIVEN one song and a delivery that fails (the writer throws):
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Alpha',
      document: testDocument(),
      updatedAt: 1000,
      version: 1,
    });
    harness.setError(new Error('download blocked by site policy'));

    // WHEN the zip batch runs:
    const result = await harness.store.getState().exportAll('zip');

    // THEN the failure lands in the error surface (the export never
    // fails silently) and the progress notice retires:
    expect(result).toBeNull();
    expect(harness.store.getState().error).toContain(
      'download blocked by site policy',
    );
    expect(harness.store.getState().progress).toBeNull();
    expect(harness.fileWrites).toHaveLength(0);
  });
});

describe('zipArchiveFilename (the archive naming rule)', () => {
  it('names the archive <user>-library-<N>-songs-<date>.zip', () => {
    // GIVEN a username + count + instant:
    const at = Date.parse('2026-12-26T10:00:00.000Z');

    // WHEN the filename is built:
    const name = zipArchiveFilename('lib-tester', 200, at);

    // THEN it carries owner, count and the ISO date:
    expect(name).toBe('lib-tester-library-200-songs-2026-12-26.zip');
  });

  it('falls back to the local owner token when logged out', () => {
    // GIVEN no session (null username):
    const at = Date.parse('2026-12-26T10:00:00.000Z');

    // THEN the archive still gets an honest owner token:
    expect(zipArchiveFilename(null, 1, at)).toBe(
      'local-library-1-songs-2026-12-26.zip',
    );
  });
});

// ============================================================================
// Orphan hygiene
// ============================================================================

describe('sweepOrphans', () => {
  it('deletes import meta whose song is gone', async () => {
    await saveTefImportMeta(UUID_A, { extras: [] });
    await saveTefImportMeta('deleted-song', { extras: [] });
    await harness.cache.saveSong({
      id: UUID_A,
      title: 'Alive',
      document: testDocument(),
      updatedAt: 1000,
      version: 1,
    });

    await harness.store.getState().sweepOrphans();

    expect(await loadTefImportMeta(UUID_A)).not.toBeNull();
    expect(await loadTefImportMeta('deleted-song')).toBeNull();
  });
});
