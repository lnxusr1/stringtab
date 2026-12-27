/**
 * .tef file delivery (P2.8; FR-2.2.2 + the P2.9 backupFile precedent).
 *
 * FR-2.2.2 pins the posture: "Baseline Blob download; File System
 * Access save dialog as progressive enhancement where available
 * (02 §PWA, NFR-6)." This module is the bytes-side twin of
 * library/backupFile.ts (the text/JSON side):
 *
 *  - SINGLE export (`write`): the save dialog when the browser offers
 *    it, the anchor Blob download everywhere else. A user-cancelled
 *    picker (AbortError) is NOT a failure — the export simply does not
 *    happen.
 *  - BATCH export (`writeSequential`, FR-2.2.1 "sequential downloads"):
 *    the ANCHOR path only. Judgment call (reported): showSaveFilePicker
 *    needs transient user activation per call, and activation is
 *    consumed/unreliable across sequential awaits — a batch of save
 *    dialogs would SecurityError after the first file. The baseline
 *    Blob download is the honest batch path; the browser's
 *    "allow multiple downloads" prompt is the FR-2.2.1 gating the UI
 *    notes + falls back from.
 *
 * The writer is an injected interface (SR-1 discipline — the store
 * never touches browser APIs directly): main.tsx wires
 * {@link createBrowserTefFileWriter}; unit tests inject a recorder.
 */

/** One file of a sequential batch (FR-2.2.1). */
export interface TefFileBatchEntry {
  readonly filename: string;
  readonly bytes: Uint8Array;
}

export interface TefFileWriter {
  /** Persists one file (save dialog where available, anchor fallback).
   *  Resolves TRUE on a written file, FALSE on a cancelled dialog —
   *  review round b29c478 fix 2: a cancelled picker is NOT a write,
   *  and the store's notice must not claim one happened. `types`
   *  parameterizes the save dialog's accept filter (the zip artifact
   *  declares .zip, not .tef). */
  write(
    filename: string,
    bytes: Uint8Array,
    types?: readonly TefPickerType[],
  ): Promise<boolean>;
  /** Persists a batch sequentially (anchor path — see the module doc).
   *  `delayMs` spaces the clicks (the default suits the browser's
   *  per-origin download rate limiting). `onProgress` (library
   *  batch-scale lane — option 2) fires once per entry BEFORE its
   *  download (done = 1..total): the store paints "Exporting k / N…"
   *  instead of a silent minute — the per-entry sleep is the paint
   *  window. */
  writeSequential(
    entries: readonly TefFileBatchEntry[],
    delayMs?: number,
    onProgress?: (done: number, total: number) => void,
  ): Promise<void>;
}

export const DEFAULT_BATCH_DELAY_MS = 300;

/** Minimal surface the browser writer needs (testable seams). */
export interface BrowserTefFileWriterDeps {
  readonly showSaveFilePicker:
    | ((options: {
        suggestedName: string;
        types: ReadonlyArray<{
          description: string;
          accept: Record<string, string[]>;
        }>;
      }) => Promise<{
        createWritable: () => Promise<{
          write: (data: Uint8Array) => Promise<void>;
          close: () => Promise<void>;
        }>;
      }>)
    | undefined;
  readonly createObjectUrl: (blob: Blob) => string;
  readonly revokeObjectUrl: (url: string) => void;
  /** Clicks a detached anchor (the fallback + batch path). */
  readonly clickAnchor: (filename: string, url: string) => void;
  readonly createBlob: (bytes: Uint8Array) => Blob;
  readonly sleep: (ms: number) => Promise<void>;
}

type BlobConstructor = new (
  parts: Uint8Array[],
  options?: { type?: string },
) => Blob;

function defaultDeps(): BrowserTefFileWriterDeps {
  const scope = globalThis as unknown as {
    showSaveFilePicker?: BrowserTefFileWriterDeps['showSaveFilePicker'];
    document?: {
      createElement: (tag: string) => {
        href?: string;
        download?: string;
        click: () => void;
      };
      body: {
        appendChild: (node: unknown) => void;
        removeChild: (node: unknown) => void;
      };
    };
    URL?: {
      createObjectURL: (blob: Blob) => string;
      revokeObjectURL: (url: string) => void;
    };
    Blob?: BlobConstructor;
  };
  return {
    showSaveFilePicker: scope.showSaveFilePicker,
    createObjectUrl: (blob) => scope.URL!.createObjectURL(blob),
    revokeObjectUrl: (url) => scope.URL!.revokeObjectURL(url),
    clickAnchor: (filename, url) => {
      const anchor = scope.document!.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      scope.document!.body.appendChild(anchor);
      anchor.click();
      scope.document!.body.removeChild(anchor);
    },
    createBlob: (bytes) =>
      new scope.Blob!([bytes], { type: 'application/octet-stream' }),
    sleep: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
  };
}

/** The save-dialog accept shape for .tef (no official MIME type —
 *  TablEdit files are binary; octet-stream is the honest label). */
interface TefPickerType {
  description: string;
  accept: Record<string, string[]>;
}

const TEF_PICKER_TYPES: readonly TefPickerType[] = [
  {
    description: 'TablEdit file',
    accept: { 'application/octet-stream': ['.tef'] },
  },
];

/** The save-dialog filter for the library ZIP artifact (review round
 *  b29c478: the batch archive is a .zip — declaring .tef for it was
 *  a lie the picker told the OS). */
export const ZIP_PICKER_TYPES: readonly TefPickerType[] = [
  {
    description: 'Zip archive',
    accept: { 'application/zip': ['.zip'] },
  },
];

/** The browser writer: save dialog for singles where available
 *  (FR-2.2.2 progressive enhancement), anchor Blob download everywhere
 *  else + for batches. */
export function createBrowserTefFileWriter(
  deps: BrowserTefFileWriterDeps = defaultDeps(),
): TefFileWriter {
  async function anchorDownload(
    filename: string,
    bytes: Uint8Array,
  ): Promise<void> {
    const blob = deps.createBlob(bytes);
    const url = deps.createObjectUrl(blob);
    try {
      deps.clickAnchor(filename, url);
    } finally {
      // Revoke on the next tick: the click schedules the download;
      // revoking synchronously can race it in some browsers
      // (backupFile.ts precedent).
      queueMicrotask(() => deps.revokeObjectUrl(url));
    }
  }

  return {
    async write(
      filename: string,
      bytes: Uint8Array,
      types?: readonly TefPickerType[],
    ): Promise<boolean> {
      if (deps.showSaveFilePicker !== undefined) {
        try {
          const handle = await deps.showSaveFilePicker({
            suggestedName: filename,
            types: [...(types ?? TEF_PICKER_TYPES)],
          });
          const writable = await handle.createWritable();
          await writable.write(bytes);
          await writable.close();
          return true;
        } catch (error) {
          // User cancel (AbortError) → the export simply did not
          // happen; NOT a failure — but the store must KNOW (review
          // round b29c478 fix 2: a cancelled picker resolves FALSE
          // so the notice can say so). Anything else → fall through
          // to the baseline path (the dialog existed but
          // misbehaved).
          if (error instanceof Error && error.name === 'AbortError') {
            return false;
          }
        }
      }
      await anchorDownload(filename, bytes);
      return true;
    },

    async writeSequential(
      entries: readonly TefFileBatchEntry[],
      delayMs = DEFAULT_BATCH_DELAY_MS,
      onProgress?: (done: number, total: number) => void,
    ): Promise<void> {
      for (const [index, entry] of entries.entries()) {
        // Progress BEFORE the sleep: the store's "Exporting k / N…"
        // paints during the delay window (the click follows).
        onProgress?.(index + 1, entries.length);
        if (index > 0) {
          await deps.sleep(delayMs);
        }
        await anchorDownload(entry.filename, entry.bytes);
      }
    },
  };
}
