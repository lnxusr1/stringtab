/**
 * Backup file delivery tests (P2.9 review item 4 — backupFile.ts was
 * the only branchy file in the library module without unit tests).
 *
 * The writer's deps are injectable ({@link
 * createBrowserFileWriter}'s `BrowserFileWriterDeps` seam): every
 * browser surface (save picker, Blob, object URL, anchor click) is a
 * recorder here — no DOM, no timers beyond the microtask the revoke
 * timing pins.
 */

import { describe, expect, it } from 'vitest';
import {
  createBrowserFileWriter,
  type BrowserFileWriterDeps,
} from './backupFile';

interface Recorder {
  readonly events: string[];
  /** True while the anchor click is being dispatched (the revoke
   *  timing proof reads it). */
  revokedAtClick: boolean | null;
  readonly writtenText: string[];
  closedWritables: number;
}

function makeRecorder(): Recorder {
  return {
    events: [],
    revokedAtClick: null,
    writtenText: [],
    closedWritables: 0,
  };
}

/** An AbortError-shaped rejection (the picker cancel — FR-2.2.2
 *  posture: the user changed their mind, not a failure). */
function abortError(): Error {
  const error = new Error('The user aborted a request.');
  error.name = 'AbortError';
  return error;
}

function depsWith(
  recorder: Recorder,
  overrides: Partial<BrowserFileWriterDeps> = {},
): BrowserFileWriterDeps {
  return {
    showSaveFilePicker: undefined,
    createObjectUrl: (blob) => {
      recorder.events.push(
        `objectUrl:${blob instanceof Blob ? 'blob' : 'not-blob'}`,
      );
      return 'blob:url';
    },
    revokeObjectUrl: (url) => {
      recorder.events.push(`revoke:${url}`);
    },
    clickAnchor: (filename, url) => {
      // The timing proof: revoke must NOT have happened yet — the
      // click schedules the download, and revoking synchronously
      // can race it in some browsers.
      recorder.revokedAtClick = recorder.events.some((event) =>
        event.startsWith('revoke:'),
      );
      recorder.events.push(`click:${filename}:${url}`);
    },
    createBlob: (text) => {
      recorder.events.push('createBlob');
      return new Blob([text], { type: 'application/json' });
    },
    ...overrides,
  };
}

describe('createBrowserFileWriter — the save-dialog path (FR-2.2.2 progressive enhancement)', () => {
  it('writes through the picker when the browser offers it', async () => {
    // GIVEN a browser that offers the save picker:
    const recorder = makeRecorder();
    const writer = createBrowserFileWriter(
      depsWith(recorder, {
        showSaveFilePicker: async (options) => {
          recorder.events.push('picker');
          expect(options.suggestedName).toBe('backup.json');
          expect(options.types[0].accept).toEqual({
            'application/json': ['.json'],
          });
          return {
            createWritable: async () => ({
              write: async (data: string) => {
                recorder.events.push('write');
                recorder.writtenText.push(data);
              },
              close: async () => {
                recorder.events.push('close');
                recorder.closedWritables += 1;
              },
            }),
          };
        },
      }),
    );

    // WHEN the export writes:
    await writer.write('backup.json', '{"format":"stringtab-backup"}');

    // THEN the picker carried the file (name + JSON types), the text
    // landed in the writable, and the writable closed — with NO Blob
    // fallback (the dialog did its job):
    expect(recorder.events).toEqual(['picker', 'write', 'close']);
    expect(recorder.writtenText).toEqual(['{"format":"stringtab-backup"}']);
    expect(recorder.closedWritables).toBe(1);
  });

  it('treats a user cancel (AbortError) as NOT a failure', async () => {
    // GIVEN a picker the user cancels:
    const recorder = makeRecorder();
    const writer = createBrowserFileWriter(
      depsWith(recorder, {
        showSaveFilePicker: async () => {
          recorder.events.push('picker');
          throw abortError();
        },
      }),
    );

    // WHEN the export runs:
    await writer.write('backup.json', '{}');

    // THEN it resolves quietly — no write happened (the user's
    // choice), and the Blob fallback did NOT fire (the cancel is
    // final, not a misbehaving dialog):
    expect(recorder.events).toEqual(['picker']);
    expect(recorder.closedWritables).toBe(0);
  });

  it('falls back to the Blob download when the dialog misbehaves', async () => {
    // GIVEN a picker that rejects with something that is NOT a
    // cancel (the dialog existed but misbehaved):
    const recorder = makeRecorder();
    const writer = createBrowserFileWriter(
      depsWith(recorder, {
        showSaveFilePicker: async () => {
          recorder.events.push('picker');
          throw new TypeError('the dialog exploded');
        },
      }),
    );

    // WHEN the export runs:
    await writer.write('backup.json', '{"format":"stringtab-backup"}');

    // THEN the baseline Blob download is the honest fallback:
    expect(recorder.events).toEqual([
      'picker',
      'createBlob',
      'objectUrl:blob',
      'click:backup.json:blob:url',
      'revoke:blob:url',
    ]);
  });

  it('falls back when the writable itself rejects (write or close)', async () => {
    // GIVEN a picker whose handle produces a broken writable:
    for (const failureStage of ['write', 'close'] as const) {
      const recorder = makeRecorder();
      const writer = createBrowserFileWriter(
        depsWith(recorder, {
          showSaveFilePicker: async () => ({
            createWritable: async () => ({
              write: async (): Promise<void> => {
                recorder.events.push('write');
                if (failureStage === 'write') {
                  throw new Error('disk on fire');
                }
              },
              close: async (): Promise<void> => {
                recorder.events.push('close');
                if (failureStage === 'close') {
                  throw new Error('close exploded');
                }
              },
            }),
          }),
        }),
      );

      // WHEN the export runs:
      await writer.write('backup.json', '{}');

      // THEN the Blob fallback still delivers the file (the picker
      // path failed — the export must not die silently):
      expect(recorder.events).toContain(
        failureStage === 'write' ? 'write' : 'close',
      );
      expect(recorder.events).toContain('click:backup.json:blob:url');
    }
  });
});

describe('createBrowserFileWriter — the baseline Blob path', () => {
  it('downloads via the anchor when the browser has no picker', async () => {
    // GIVEN a browser without showSaveFilePicker (the baseline —
    // FR-2.2.2: Blob download everywhere else):
    const recorder = makeRecorder();
    const writer = createBrowserFileWriter(depsWith(recorder));

    // WHEN the export writes:
    await writer.write('backup.json', '{"format":"stringtab-backup"}');

    // THEN the Blob rides the anchor download:
    expect(recorder.events).toEqual([
      'createBlob',
      'objectUrl:blob',
      'click:backup.json:blob:url',
      'revoke:blob:url',
    ]);
  });

  it('revokes the object URL only AFTER the click scheduled the download', async () => {
    // GIVEN the baseline path:
    const recorder = makeRecorder();
    const writer = createBrowserFileWriter(depsWith(recorder));

    // WHEN the export writes:
    await writer.write('backup.json', '{}');

    // THEN the URL was still alive at click time (revoking
    // synchronously can race the scheduled download in some
    // browsers) and revoked afterwards:
    expect(recorder.revokedAtClick).toBe(false);
    expect(recorder.events.at(-1)).toBe('revoke:blob:url');
  });

  it('wires the browser globals when no deps are injected (defaultDeps)', async () => {
    // GIVEN the browser globals (stubbed — the node test env has no
    // DOM; URL/document are the only seams defaultDeps reads):
    const scope = globalThis as unknown as {
      showSaveFilePicker?: unknown;
      document?: unknown;
      URL?: unknown;
    };
    const realURL = scope.URL;
    const clicked: string[] = [];
    scope.document = {
      createElement: () => {
        const anchor = {
          href: '',
          download: '',
          click: () => clicked.push(anchor.download),
        };
        return anchor;
      },
      body: { appendChild: () => {}, removeChild: () => {} },
    };
    scope.URL = {
      createObjectURL: () => 'blob:default-deps',
      revokeObjectURL: () => {},
    };

    try {
      // WHEN the writer runs with NO injected deps:
      const writer = createBrowserFileWriter();
      await writer.write('backup.json', '{}');

      // THEN the baseline anchor path fired through the stubbed
      // globals (no picker in the stub → the Blob download):
      expect(clicked).toEqual(['backup.json']);
    } finally {
      scope.URL = realURL;
      delete scope.document;
      delete scope.showSaveFilePicker;
    }
  });
});
