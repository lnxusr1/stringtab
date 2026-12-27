/**
 * Backup file delivery (P2.9; FR-1.2.4 export + FR-2.2.2 precedent).
 *
 * FR-2.2.2 pins the download posture for exports: "Baseline Blob
 * download; File System Access save dialog as progressive enhancement
 * where available (02 §PWA, NFR-6)." The backup export follows the
 * same rule: the save dialog when the browser offers it, the anchor
 * Blob download everywhere else.
 *
 * The writer is an injected interface (SR-1 discipline — the store
 * never touches browser APIs directly): main.tsx wires
 * {@link createBrowserFileWriter}; unit tests inject a recorder.
 * A user-cancelled picker (AbortError) is NOT a failure — the user
 * changed their mind, the export simply does not happen.
 */

/** Where an exported file goes. */
export interface BackupFileWriter {
  /** Persists `text` under `filename`. Resolves on success; rejects
   *  with the user-facing message on failure. A cancelled save
   *  dialog resolves (no write happened — that is the user's choice,
   *  not an error). */
  write(filename: string, text: string): Promise<void>;
}

/** Minimal surface the browser writer needs (testable seams). */
export interface BrowserFileWriterDeps {
  readonly showSaveFilePicker:
    | ((options: {
        suggestedName: string;
        types: ReadonlyArray<{
          description: string;
          accept: Record<string, string[]>;
        }>;
      }) => Promise<{
        createWritable: () => Promise<{
          write: (data: string) => Promise<void>;
          close: () => Promise<void>;
        }>;
      }>)
    | undefined;
  readonly createObjectUrl: (blob: Blob) => string;
  readonly revokeObjectUrl: (url: string) => void;
  /** Clicks a detached anchor (the fallback path). */
  readonly clickAnchor: (filename: string, url: string) => void;
  readonly createBlob: (text: string) => Blob;
}

/** The Blob constructor shape the fallback needs (options bag). */
type BlobConstructor = new (
  parts: string[],
  options?: { type?: string },
) => Blob;

function defaultDeps(): BrowserFileWriterDeps {
  const scope = globalThis as unknown as {
    showSaveFilePicker?: BrowserFileWriterDeps['showSaveFilePicker'];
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
    createBlob: (text) => new scope.Blob!([text], { type: 'application/json' }),
  };
}

/** The browser writer: save dialog where available (FR-2.2.2
 *  progressive enhancement), baseline Blob download otherwise. */
export function createBrowserFileWriter(
  deps: BrowserFileWriterDeps = defaultDeps(),
): BackupFileWriter {
  return {
    async write(filename: string, text: string): Promise<void> {
      if (deps.showSaveFilePicker !== undefined) {
        try {
          const handle = await deps.showSaveFilePicker({
            suggestedName: filename,
            types: [
              {
                description: 'StringTab backup',
                accept: { 'application/json': ['.json'] },
              },
            ],
          });
          const writable = await handle.createWritable();
          await writable.write(text);
          await writable.close();
          return;
        } catch (error) {
          // User cancel (AbortError) → the export simply did not
          // happen; NOT a failure. Anything else → fall through to
          // the baseline path (the dialog existed but misbehaved —
          // the Blob download is the honest fallback).
          if (error instanceof Error && error.name === 'AbortError') {
            return;
          }
        }
      }
      const blob = deps.createBlob(text);
      const url = deps.createObjectUrl(blob);
      try {
        deps.clickAnchor(filename, url);
      } finally {
        // Revoke on the next tick: the click schedules the download;
        // revoking synchronously can race it in some browsers.
        queueMicrotask(() => deps.revokeObjectUrl(url));
      }
    },
  };
}
