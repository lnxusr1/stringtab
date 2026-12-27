/**
 * .tef file delivery tests (P2.8; FR-2.2.2 posture — the backupFile.ts
 * precedent: injected deps, recorder fakes, no browser).
 */

import { describe, expect, it } from 'vitest';
import {
  createBrowserTefFileWriter,
  type BrowserTefFileWriterDeps,
} from './tefFileDelivery';

interface Recorder {
  readonly writes: { filename: string; bytes: Uint8Array }[];
  readonly anchorClicks: { filename: string; url: string }[];
  readonly revoked: string[];
  readonly slept: number[];
  dialogOutcome: 'ok' | 'abort' | 'misbehave';
}

function buildDeps(recorder: Recorder): BrowserTefFileWriterDeps {
  let urlCounter = 0;
  return {
    showSaveFilePicker: async (options) => {
      if (recorder.dialogOutcome === 'abort') {
        const error = new Error('User cancelled');
        error.name = 'AbortError';
        throw error;
      }
      if (recorder.dialogOutcome === 'misbehave') {
        throw new Error('dialog exploded');
      }
      const written: Uint8Array[] = [];
      return {
        createWritable: async () => ({
          write: async (data: Uint8Array) => {
            written.push(data);
          },
          close: async () => {
            recorder.writes.push({
              filename: options.suggestedName,
              bytes: written[0] ?? new Uint8Array(),
            });
          },
        }),
      };
    },
    createObjectUrl: () => `blob:${(urlCounter += 1)}`,
    revokeObjectUrl: (url) => {
      recorder.revoked.push(url);
    },
    clickAnchor: (filename, url) => {
      recorder.anchorClicks.push({ filename, url });
    },
    createBlob: (bytes) => ({ bytes }) as unknown as Blob,
    sleep: async (ms) => {
      recorder.slept.push(ms);
    },
  };
}

function emptyRecorder(): Recorder {
  return {
    writes: [],
    anchorClicks: [],
    revoked: [],
    slept: [],
    dialogOutcome: 'ok',
  };
}

const BYTES = new Uint8Array([1, 2, 3]);

describe('createBrowserTefFileWriter — single write', () => {
  it('uses the save dialog when available (FR-2.2.2 enhancement)', async () => {
    const recorder = emptyRecorder();
    const writer = createBrowserTefFileWriter(buildDeps(recorder));

    await writer.write('Song.tef', BYTES);

    expect(recorder.writes).toEqual([{ filename: 'Song.tef', bytes: BYTES }]);
    expect(recorder.anchorClicks).toHaveLength(0);
  });

  it('resolves silently on user cancel (AbortError is not a failure)', async () => {
    const recorder = emptyRecorder();
    recorder.dialogOutcome = 'abort';
    const writer = createBrowserTefFileWriter(buildDeps(recorder));

    await writer.write('Song.tef', BYTES);

    expect(recorder.writes).toHaveLength(0);
    expect(recorder.anchorClicks).toHaveLength(0);
  });

  it('falls back to the anchor when the dialog misbehaves', async () => {
    const recorder = emptyRecorder();
    recorder.dialogOutcome = 'misbehave';
    const writer = createBrowserTefFileWriter(buildDeps(recorder));

    await writer.write('Song.tef', BYTES);

    expect(recorder.anchorClicks).toHaveLength(1);
    expect(recorder.anchorClicks[0]?.filename).toBe('Song.tef');
  });

  it('falls back to the anchor when no dialog exists', async () => {
    const recorder = emptyRecorder();
    const deps = buildDeps(recorder);
    const writer = createBrowserTefFileWriter({
      ...deps,
      showSaveFilePicker: undefined,
    });

    await writer.write('Song.tef', BYTES);

    expect(recorder.anchorClicks).toHaveLength(1);
  });

  it('revokes the object URL after the click (no synchronous race)', async () => {
    const recorder = emptyRecorder();
    const deps = buildDeps(recorder);
    const writer = createBrowserTefFileWriter({
      ...deps,
      showSaveFilePicker: undefined,
    });

    await writer.write('Song.tef', BYTES);
    // The revoke rides a microtask (the click schedules the download);
    // a macrotask turn flushes it.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(recorder.revoked).toEqual([recorder.anchorClicks[0]?.url]);
  });
});

describe('createBrowserTefFileWriter — sequential batch (FR-2.2.1)', () => {
  it('downloads every file in order, spaced by the delay', async () => {
    const recorder = emptyRecorder();
    const deps = buildDeps(recorder);
    const writer = createBrowserTefFileWriter({
      ...deps,
      showSaveFilePicker: undefined, // the batch is anchor-only by design
    });

    await writer.writeSequential(
      [
        { filename: 'A.tef', bytes: BYTES },
        { filename: 'B.tef', bytes: BYTES },
        { filename: 'C.tef', bytes: BYTES },
      ],
      250,
    );

    expect(recorder.anchorClicks.map((c) => c.filename)).toEqual([
      'A.tef',
      'B.tef',
      'C.tef',
    ]);
    // The delay spaces clicks AFTER each file except the first.
    expect(recorder.slept).toEqual([250, 250]);
  });

  it('revokes every object URL', async () => {
    const recorder = emptyRecorder();
    const deps = buildDeps(recorder);
    const writer = createBrowserTefFileWriter({
      ...deps,
      showSaveFilePicker: undefined,
    });

    await writer.writeSequential([
      { filename: 'A.tef', bytes: BYTES },
      { filename: 'B.tef', bytes: BYTES },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(recorder.revoked).toHaveLength(2);
  });

  it('an empty batch is a no-op', async () => {
    const recorder = emptyRecorder();
    const writer = createBrowserTefFileWriter(buildDeps(recorder));

    await writer.writeSequential([]);

    expect(recorder.anchorClicks).toHaveLength(0);
    expect(recorder.slept).toHaveLength(0);
  });

  it('fires the progress hook per entry BEFORE each download (batch-scale lane)', async () => {
    // GIVEN a three-entry batch and a recording hook:
    const recorder = emptyRecorder();
    const writer = createBrowserTefFileWriter(buildDeps(recorder));
    const progress: { done: number; total: number }[] = [];

    // WHEN the batch runs:
    await writer.writeSequential(
      [
        { filename: 'A.tef', bytes: BYTES },
        { filename: 'B.tef', bytes: BYTES },
        { filename: 'C.tef', bytes: BYTES },
      ],
      250,
      (done, total) => {
        progress.push({ done, total });
      },
    );

    // THEN the hook fired once per entry, 1-indexed with a stable
    // total (the store paints "Exporting k / N…" from it):
    expect(progress).toEqual([
      { done: 1, total: 3 },
      { done: 2, total: 3 },
      { done: 3, total: 3 },
    ]);
  });

  it('progress fires BEFORE the entry\u0027s delay window (the paint window)', async () => {
    // GIVEN a batch whose fake deps record sleeps into the SAME
    // event log the progress hook writes to:
    const recorder = emptyRecorder();
    const deps = buildDeps(recorder);
    const events: string[] = [];
    const writer = createBrowserTefFileWriter({
      ...deps,
      showSaveFilePicker: undefined,
      sleep: async (ms) => {
        recorder.slept.push(ms);
        events.push(`sleep:${ms}`);
      },
    });

    // WHEN the batch runs (two entries — one delay between them):
    await writer.writeSequential(
      [
        { filename: 'A.tef', bytes: BYTES },
        { filename: 'B.tef', bytes: BYTES },
      ],
      250,
      (done) => {
        events.push(`progress:${done}`);
      },
    );

    // THEN the order is progress(1) → click A → progress(2) →
    // sleep → click B: entry 2's notice paints BEFORE its delay
    // window (the store's "Exporting k / N…" has the 250 ms to
    // reach the screen while the file is still queued).
    expect(events).toEqual(['progress:1', 'progress:2', 'sleep:250']);
    expect(recorder.anchorClicks.map((c) => c.filename)).toEqual([
      'A.tef',
      'B.tef',
    ]);
  });
});
