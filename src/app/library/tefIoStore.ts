/**
 * TEF import/export orchestration store (P2.8; 05 FR-2.1.x/FR-2.2.x,
 * 04 IR-3/ER-2..4).
 *
 * Vanilla zustand — the headless pattern of libraryStore/editorStore
 * (flat state + actions, node-env-testable; DOM-free: the VIEW owns
 * FileList → bytes conversion + window.confirm dialogs, this store
 * owns the flow).
 *
 * Import (FR-2.1.1–2.1.3):
 *  - addFiles parses every file through the P2.6 parser (all-or-nothing
 *    per file) and fills the review panel: ready items carry the
 *    FR-2.1.2 stem title (editable), failed items carry the IR-3 error
 *    surface (message + byte offset + region + expandable details).
 *    Intake entries are BYTES or an honest read failure (the view's
 *    per-file try/catch + pre-read size guard — P2.14 review item 1:
 *    a rejected arrayBuffer() or a refused oversize file becomes an
 *    error ROW, never an unhandled rejection that swallows the
 *    whole batch).
 *  - confirmImport creates one song per READY item: fresh UUID,
 *    import meta persisted (tefImportMeta — extras + header text,
 *    IR-1/ER-3 fidelity), then the record rides the SAME sync write
 *    feed as every other library mutation (repo.writeSong): create
 *    entry when authenticated, cache-only when logged out, queued in
 *    the preserved outbox when the session expired (SY-7). A failed
 *    file creates NOTHING (IR-3: never a partial import).
 *  - The confirm loop re-checks panel membership PER ITERATION and
 *    keeps never-processed rows at the end (P2.14 review item 3):
 *    a row removed mid-flight is NOT imported, and a row appended
 *    mid-flight stays visible instead of being silently discarded by
 *    the final filter. The view freezes the intake while busy (the
 *    UX half); the store contract holds regardless.
 *  - A single import opens the new song as the working song (the P2.9
 *    new-song pattern); a batch stays on the library with a notice.
 *
 * Export (FR-2.2.1/FR-2.2.2):
 *  - exportWorkingSong — the header Download action: the editor state
 *    is the freshest document; artist comes from the cache record;
 *    import meta re-merges (extras + header text).
 *  - exportSong(songId) — the library row action.
 *  - exportAll(mode) — the library batch, TWO postures (the library
 *    batch-scale lane; the mode choice is a view-owned dialog — the
 *    RestoreChoice precedent — this store owns the flow):
 *      'zip'        — every .tef packaged into ONE archive (the
 *                     hand-rolled zipWriter — STORE method) and
 *                     delivered as a SINGLE download; no browser
 *                     multi-download gate to clear.
 *      'sequential' — the FR-2.2.1 posture, ALIVE as the choice's
 *                     second option (not retired): deterministic
 *                     order, anchor delivery spaced by
 *                     DEFAULT_BATCH_DELAY_MS; the browser's "allow
 *                     multiple downloads" prompt is the gate the
 *                     dialog's copy notes (the batch-permission note
 *                     RIDES the dialog now — window.confirm retires
 *                     for this flow).
 *    Both paths paint per-file progress ("Packaging k / N…" /
 *    "Exporting k / N…" — state.progress, the view renders it) instead
 *    of a silent minute at library scale.
 *
 * Orphan hygiene: sweepOrphans deletes import-meta records whose song
 * is gone (deleted/purged) — called on library loads; the full sweep
 * rides sign-out/account deletion (sessionActions, SR-5).
 */

import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'preact/compat';
import type { TabDocument } from '../../core/model/types';
import { TefSerializeError, type TefImportResult } from '../../core/tef';
import type { SongCache } from '../storage/songCache';
import { plural } from '../sync/syncStatus';
import type { TefFileWriter } from './tefFileDelivery';
import { buildZipArchiveChunked } from './zipWriter';
import { ZIP_PICKER_TYPES } from './tefFileDelivery';
import {
  describeFileReadFailure,
  describeNonTefFile,
  isTefFilename,
  parseTefImport,
  type ParsedTefImport,
  type TefImportFailure,
  type TefImportIntake,
} from './tefImport';
import { normalizeSongTags } from './tags';
import {
  loadTefImportMeta,
  saveTefImportMeta,
  sweepTefImportMeta,
  type TefImportMeta,
} from './tefImportMeta';
import {
  dedupeBatchFilenames,
  exportAllTef,
  exportSongTef,
  type TefSongExport,
} from './tefExport';
import { titleError } from './validation';
import { SEED_SONG_ID } from '../state/seedEditorSong';

/** One row of the import review panel (FR-2.1.2/FR-2.1.3). */
export interface ImportItemState {
  /** Panel-unique key (a dropped file is NOT identified by name —
   *  the same name twice is two items). */
  readonly key: string;
  readonly filename: string;
  /** Editable title (FR-2.1.2 default: the filename stem). */
  readonly title: string;
  readonly status: 'ready' | 'error';
  /** IR-3 surface when status === 'error'. */
  readonly failure: TefImportFailure | null;
  /** Parse result when status === 'ready'. */
  readonly parsed: ParsedTefImport | null;
}

export interface ImportConfirmResult {
  readonly imported: number;
  readonly failed: number;
  /** Single-import convenience: the new song's id (the view opens it
   *  as the working song). Null for batches / failures. */
  readonly openSongId: string | null;
}

/** The export-all delivery posture (the library batch-scale lane;
 *  the view's mode-choice dialog picks — the store owns the flow). */
export type ExportAllMode = 'zip' | 'sequential';

export interface ExportAllResult {
  readonly exported: number;
  readonly filenames: readonly string[];
  /** ZIP mode only: the archive's filename (sequential mode: null —
   *  N downloads, no archive). */
  readonly archiveFilename: string | null;
}

export interface TefIoState {
  /** The open review panel (empty = closed). */
  readonly importItems: readonly ImportItemState[];
  /** Library-tags lane (05 FR-1.2 amendment): the review panel's ONE
   *  optional batch field — "Tag this import as…". Applied to the
   *  WHOLE ready set on confirm (create-on-use; empty = untagged).
   *  Per-file tag inputs were rejected as noise (owner ruling). */
  readonly batchTag: string;
  /** Import/export work in flight (buttons disable). */
  readonly busy: boolean;
  /** Transient per-file progress ("Packaging k / N…" / "Exporting k /
   *  N…" — the library batch-scale lane): null whenever no batch is
   *  mid-flight. The view renders it (the button keeps "Exporting…"). */
  readonly progress: string | null;
  readonly error: string | null;
  readonly notice: string | null;
}

/** The working-song view the header export reads (the real editor
 *  store satisfies it; tests inject a recorder). */
export interface WorkingSongView {
  readonly id: string;
  readonly title: string;
  readonly document: TabDocument;
}

export interface TefIoStoreDeps {
  /** The sync write feed (repo.writeSong) — create entry when
   *  authenticated, cache-only when logged out, queued when the
   *  session expired (SY-7): the repository owns that posture. */
  readonly writeRecord: (record: {
    readonly id: string;
    readonly title: string;
    readonly document: TabDocument;
    readonly updatedAt: number;
    readonly artist?: string | null;
    /** Library-tags lane: the batch tag rides the record when the
     *  import panel carries one (whole-set application — the
     *  repository normalizes nothing; the store mints the normalized
     *  list before the write). */
    readonly tags?: readonly string[];
    /** Comments/copyright lane (owner request): the file's header
     *  text rides the RECORD like the artist (the fields graduated
     *  from the sidecar to the record — 04 precedence ruling;
     *  absent = the file carried none). */
    readonly comments?: string;
    readonly copyright?: string;
  }) => Promise<void>;
  /** Flush-first open (the navigator — the P2.4 finding). */
  readonly openSong: (songId: string) => Promise<boolean>;
  readonly cache: Pick<SongCache, 'listSongs' | 'loadSong'>;
  readonly getWorkingSong: () => WorkingSongView;
  readonly fileWriter: TefFileWriter;
  /** The signed-in account's username (the ZIP archive's filename —
   *  `<user>-library-<N>-songs-<date>.zip`, the backup-filename
   *  precedent). Null when logged out: the archive falls back to
   *  the 'local' owner token. */
  readonly getUsername: () => string | null;
  readonly now?: () => number;
}

export interface TefIoActions {
  /** The panel intake: bytes (or honest read failures) in, rows out.
   *  Non-.tef files get the honest gate failure (FR-2.1.1); .tef
   *  files go through the parser (IR-3 per file); read failures get
   *  the read-failure surface (P2.14 review item 1). */
  addFiles(files: readonly TefImportIntake[]): void;
  setItemTitle(key: string, title: string): void;
  removeItem(key: string): void;
  /** Library-tags lane: the batch tag draft (the panel's ONE field —
   *  applied to the whole ready set on confirm; empty = untagged). */
  setBatchTag(tag: string): void;
  clearImportPanel(): void;
  /** Creates the songs for the ready items (IR-3: failed items create
   *  nothing). Resolves null when nothing was importable. */
  confirmImport(): Promise<ImportConfirmResult | null>;
  /** FR-2.2.1 header action: the working song. */
  exportWorkingSong(): Promise<boolean>;
  /** FR-2.2.1 per-song action (a library row). */
  exportSong(songId: string): Promise<boolean>;
  /** FR-2.2.1 batch (the view owns the mode-choice dialog — the
   *  RestoreChoice precedent). Resolves null on failure/empty
   *  library. */
  exportAll(mode?: ExportAllMode): Promise<ExportAllResult | null>;
  /** Orphan import-meta hygiene (library loads). */
  sweepOrphans(): Promise<void>;
  clearError(): void;
  clearNotice(): void;
  /** Surfaces a user-facing notice (the view's confirm-decline
   *  guidance — FR-2.2.1 fallback copy). */
  reportNotice(message: string): void;
}

export type TefIoStoreState = TefIoState & TefIoActions;

function errorMessage(error: unknown): string {
  if (error instanceof TefSerializeError) {
    return error.message; // user-facing by construction (title attributed)
  }
  return error instanceof Error ? error.message : String(error);
}

/** The ZIP archive's filename (the library batch-scale lane):
 *  `<user>-library-<N>-songs-<date>.zip` — the backup-filename
 *  precedent (`stringtab-backup-<user>-<date>.json`). A logged-out
 *  batch (no username) rides the 'local' owner token. Exported for
 *  the unit pins. */
export function zipArchiveFilename(
  username: string | null,
  songCount: number,
  exportedAtMs: number,
): string {
  const date = new Date(exportedAtMs).toISOString().slice(0, 10);
  const owner = username === null || username === '' ? 'local' : username;
  return `${owner}-library-${songCount}-songs-${date}.zip`;
}

/** Yields to the event loop so the progress notice paints (the zip
 *  path's per-entry chunk boundary — the sequential path's yield is
 *  the delivery delay itself). */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** Import meta from a parse result: the extras bag + the header text
 *  fields this layer STILL owns (notes/url/lyrics). Empty bags/text
 *  are NOT stored (no orphan records for clean imports).
 *
 *  SCOPE NARROWING (comments/copyright lane): the header's
 *  comments/copyright fields are NO LONGER stored here — they
 *  graduate onto the song RECORD (confirmImport carries them on the
 *  write feed; 04 precedence ruling). Legacy sidecar records (written
 *  before the lane) still carry them; the export falls back to them
 *  when the record carries no value. */
function metaFromParsed(result: TefImportResult): TefImportMeta | null {
  const metadata = result.metadata;
  const meta: TefImportMeta = {
    extras: result.extras,
    ...(metadata.notes !== '' ? { notes: metadata.notes } : {}),
    ...(metadata.url !== undefined && metadata.url !== ''
      ? { url: metadata.url }
      : {}),
    ...(metadata.lyrics !== undefined && metadata.lyrics !== ''
      ? { lyrics: metadata.lyrics }
      : {}),
  };
  // Anything beyond the (possibly empty) extras bag counts as content:
  // an empty bag + no header text stores NOTHING (no orphan records).
  const hasTextContent =
    meta.notes !== undefined ||
    meta.url !== undefined ||
    meta.lyrics !== undefined;
  const hasContent = result.extras.length > 0 || hasTextContent;
  return hasContent ? meta : null;
}

let itemCounter = 0;

export function createTefIoStore(deps: TefIoStoreDeps) {
  const now = deps.now ?? (() => Date.now());

  return createStore<TefIoStoreState>()((set, get) => {
    /** Marks one panel item as failed (IR-3 surface in place). */
    const failItem = (key: string, failure: TefImportFailure): void => {
      set({
        importItems: get().importItems.map((item) =>
          item.key === key
            ? { ...item, status: 'error' as const, failure, parsed: null }
            : item,
        ),
      });
    };

    return {
      importItems: [],
      batchTag: '',
      busy: false,
      progress: null,
      error: null,
      notice: null,

      addFiles(files) {
        set({ error: null });
        const additions: ImportItemState[] = files.map((file) => {
          const key = `tef-import-${(itemCounter += 1)}`;
          // A read failure (File API rejection / pre-read size guard
          // — P2.14 review item 1) becomes an honest error ROW: the
          // panel opens, the batch continues, nothing is read.
          if ('readError' in file) {
            return {
              key,
              filename: file.name,
              title: '',
              status: 'error' as const,
              failure: describeFileReadFailure(file.name, file.readError),
              parsed: null,
            };
          }
          if (!isTefFilename(file.name)) {
            return {
              key,
              filename: file.name,
              title: '',
              status: 'error' as const,
              failure: describeNonTefFile(file.name),
              parsed: null,
            };
          }
          const outcome = parseTefImport(file.name, file.bytes);
          return outcome.ok
            ? {
                key,
                filename: file.name,
                title: outcome.title,
                status: 'ready' as const,
                failure: null,
                parsed: outcome,
              }
            : {
                key,
                filename: file.name,
                title: '',
                status: 'error' as const,
                failure: outcome,
                parsed: null,
              };
        });
        set({ importItems: [...get().importItems, ...additions] });
      },

      setItemTitle(key, title) {
        set({
          importItems: get().importItems.map((item) =>
            item.key === key ? { ...item, title } : item,
          ),
        });
      },

      removeItem(key) {
        set({ importItems: get().importItems.filter((i) => i.key !== key) });
      },

      setBatchTag(tag) {
        set({ batchTag: tag });
      },

      clearImportPanel() {
        // The batch tag draft is panel state (owner ruling: the field
        // belongs to the review panel) — a fresh panel starts untagged.
        set({ importItems: [], batchTag: '' });
      },

      async confirmImport() {
        const items = get().importItems;
        const ready = items.filter((item) => item.status === 'ready');
        if (ready.length === 0) {
          return null;
        }
        set({ busy: true, error: null });
        // Library-tags lane: the batch tag is normalized ONCE here —
        // the WHOLE ready set receives the same list (create-on-use:
        // no tag registry exists; an empty/whitespace draft normalizes
        // to [] and the songs stay untagged).
        const batchTags = normalizeSongTags([get().batchTag]);
        let imported = 0;
        let failed = 0;
        let openSongId: string | null = null;
        let lastImportedFilename: string | null = null;
        const openedIds: string[] = [];
        // P2.14 review item 3 (race hardening): the keys this loop
        // actually processed. The final filter keeps every row that
        // is still an error OR was never processed — so a row APPENDED
        // mid-flight (the view freezes intake while busy, but the
        // store contract must not rely on the freeze) stays visible
        // instead of vanishing silently.
        const processedKeys = new Set<string>();

        for (const item of ready) {
          // Membership re-check per iteration: the panel can change
          // under the loop (✕ mid-flight — again, the UI freezes,
          // the contract does not rely on it). A removed row is NOT
          // imported: the user took it back.
          const stillPresent = get().importItems.some(
            (candidate) => candidate.key === item.key,
          );
          if (!stillPresent) {
            continue;
          }
          const invalidTitle = titleError(item.title);
          if (invalidTitle !== null) {
            // The editable title failed the same gate the settings
            // dialog uses (FR-1.2.2 mirror) — the item flips to the
            // error surface; the batch continues (per-file posture).
            failed += 1;
            failItem(item.key, {
              ok: false,
              message: `"${item.filename}": ${invalidTitle}`,
              byteOffset: null,
              region: null,
              // P2.14 review item 7: the error row has NO title input
              // (the input only exists on ready rows) — the copy must
              // not reference one. The honest paths: remove the row,
              // or drop the file again (a fresh drop rebuilds the
              // title from the filename stem — valid by construction).
              details: [
                'Remove this file (✕) and import it again — a fresh drop starts from the filename stem, which is always a valid title.',
              ],
            });
            continue;
          }
          try {
            const parsed = item.parsed as ParsedTefImport;
            const songId = crypto.randomUUID();
            const meta = metaFromParsed(parsed.result);
            if (meta !== null) {
              await saveTefImportMeta(songId, meta);
            }
            const author = parsed.result.metadata.author;
            // Comments/copyright lane (owner request): the file's
            // header text graduates onto the RECORD (the artist
            // posture, verbatim — non-empty rides, empty/absent
            // omitted; the sidecar no longer carries them — the
            // scope narrowing above).
            const headerComments = parsed.result.metadata.comments;
            const headerCopyright = parsed.result.metadata.copyright;
            await deps.writeRecord({
              id: songId,
              title: item.title.trim(),
              document: parsed.document,
              updatedAt: now(),
              ...(author !== '' ? { artist: author } : {}),
              ...(headerComments !== '' ? { comments: headerComments } : {}),
              ...(headerCopyright !== undefined && headerCopyright !== ''
                ? { copyright: headerCopyright }
                : {}),
              ...(batchTags.length > 0 ? { tags: batchTags } : {}),
            });
            imported += 1;
            lastImportedFilename = item.filename;
            openedIds.push(songId);
            processedKeys.add(item.key);
          } catch (error) {
            // Infra failure for THIS file (IR-3 all-or-nothing per
            // file): the item flips to the error surface; the batch
            // continues with the remaining files.
            failed += 1;
            failItem(item.key, {
              ok: false,
              message: `"${item.filename}" could not be imported: ${errorMessage(error)}`,
              byteOffset: null,
              region: null,
              details: ['No song was created for this file.'],
            });
          }
        }

        // Single success → open it as the working song (the P2.9
        // new-song pattern: flush-first navigation, then the view
        // navigates to the editor). Failures keep their panel rows —
        // the user returns to the library to read them.
        if (imported === 1 && openedIds.length === 1) {
          const opened = await deps.openSong(openedIds[0]);
          openSongId = opened ? openedIds[0] : null;
        }

        const remaining = get().importItems.filter(
          // Error rows stay (the user reads them); never-processed
          // rows stay (a mid-flight append — P2.14 review item 3).
          (item) => item.status === 'error' || !processedKeys.has(item.key),
        );
        let notice: string | null = null;
        if (imported > 0 && failed === 0) {
          notice =
            imported === 1
              ? `Imported "${lastImportedFilename ?? 'the file'}".`
              : `Imported ${imported} songs.`;
        } else if (imported > 0) {
          notice = `Imported ${imported} song${imported === 1 ? '' : 's'}; ${failed} file${failed === 1 ? '' : 's'} failed — see the panel for the errors.`;
        }
        set({
          busy: false,
          // The batch tag applied to the set: the draft resets with
          // the consumed rows (a fresh drop starts untagged). Errors
          // keep their rows — the draft stays only while the panel
          // still owes the user a read.
          importItems: remaining,
          ...(imported > 0 ? { batchTag: '' } : {}),
          notice,
        });
        return { imported, failed, openSongId };
      },

      async exportWorkingSong() {
        set({ busy: true, error: null });
        try {
          const working = deps.getWorkingSong();
          // Artist lives on the cache record (the editor state has no
          // such field); a cache miss degrades to a title-only export
          // — the document + import meta are what matter. The
          // comments/copyright fields live on the RECORD too (the
          // lane's precedence ruling: record wins, sidecar fallback
          // for legacy songs — tefExport.ts owns the resolver).
          const record = await deps.cache.loadSong(working.id);
          const importMeta = await loadTefImportMeta(working.id);
          const exported: TefSongExport = exportSongTef({
            title: working.title,
            artist: record?.artist ?? null,
            comments: record?.comments,
            copyright: record?.copyright,
            document: working.document,
            importMeta,
          });
          await deps.fileWriter.write(exported.filename, exported.bytes);
          return true;
        } catch (error) {
          set({ error: `Export failed — ${errorMessage(error)}` });
          return false;
        } finally {
          set({ busy: false });
        }
      },

      async exportSong(songId) {
        set({ busy: true, error: null });
        try {
          const record = await deps.cache.loadSong(songId);
          if (record === null) {
            set({ error: 'That song is no longer available.' });
            return false;
          }
          const importMeta = await loadTefImportMeta(songId);
          const exported: TefSongExport = exportSongTef({
            title: record.title,
            artist: record.artist ?? null,
            comments: record.comments,
            copyright: record.copyright,
            document: record.document,
            importMeta,
          });
          await deps.fileWriter.write(exported.filename, exported.bytes);
          return true;
        } catch (error) {
          set({ error: `Export failed — ${errorMessage(error)}` });
          return false;
        } finally {
          set({ busy: false });
        }
      },

      async exportAll(mode = 'sequential') {
        set({ busy: true, error: null, progress: null });
        try {
          const records = (await deps.cache.listSongs()).filter(
            // The library-list rule: the P1 seed demo record is demo
            // content, not a user song (libraryStore).
            (record) => record.id !== SEED_SONG_ID,
          );
          if (records.length === 0) {
            set({ error: 'Your library is empty — nothing to export.' });
            return null;
          }
          const inputs = await Promise.all(
            records.map(async (record) => ({
              title: record.title,
              artist: record.artist ?? null,
              comments: record.comments,
              copyright: record.copyright,
              document: record.document,
              importMeta: await loadTefImportMeta(record.id),
              sortKey: record.slug ?? record.title,
            })),
          );
          // ONE deterministic batch for BOTH postures (exportAllTef:
          // slug-sorted, ER-4 filenames — the order rule does not
          // care how the files are delivered).
          const files = exportAllTef(inputs);
          if (mode === 'zip') {
            // The library batch-scale lane: package into ONE archive
            // (hand-rolled zipWriter — STORE method), chunked with
            // yields so "Packaging k / N…" paints, then deliver the
            // archive as a SINGLE download (no multi-download gate).
            // Review round b29c478 fix 1: de-duped entry names — ER-4
            // stems collide (Song / Song!), the zip carries names
            // literally, and extractors overwrite the first entry.
            const filenames = dedupeBatchFilenames(
              files.map((file) => file.filename),
            );
            const archive = await buildZipArchiveChunked(
              files.map((file, index) => ({
                filename: filenames[index] as string,
                bytes: file.bytes,
              })),
              {
                onProgress: (done, total) => {
                  set({ progress: `Packaging ${done} / ${total}…` });
                },
                yieldToUi: yieldToEventLoop,
              },
            );
            const archiveFilename = zipArchiveFilename(
              deps.getUsername(),
              files.length,
              now(),
            );
            // Review round b29c478 fix 2: a cancelled save dialog
            // writes NOTHING — the notice must say so, not claim an
            // export that never happened.
            const written = await deps.fileWriter.write(
              archiveFilename,
              archive,
              ZIP_PICKER_TYPES,
            );
            if (!written) {
              set({
                progress: null,
                notice: 'Export cancelled — nothing was downloaded.',
              });
              return null;
            }
            set({
              progress: null,
              notice:
                `Exported ${files.length} ` +
                `${plural(files.length, '.tef file', '.tef files')} to ` +
                `${archiveFilename} — a single .zip download.`,
            });
            return {
              exported: files.length,
              filenames,
              archiveFilename,
            };
          }
          // The FR-2.2.1 sequential posture — ALIVE as the choice's
          // second option (not retired): spaced anchor downloads with
          // the per-file progress notice ("Exporting k / N…").
          await deps.fileWriter.writeSequential(
            files,
            undefined,
            (done, total) => {
              set({ progress: `Exporting ${done} / ${total}…` });
            },
          );
          set({
            progress: null,
            notice:
              `Exported ${files.length} .tef file${files.length === 1 ? '' : 's'}. ` +
              'If your browser blocked some downloads, allow multiple downloads for this site and try again — or use the per-song Download buttons.',
          });
          return {
            exported: files.length,
            filenames: files.map((file) => file.filename),
            archiveFilename: null,
          };
        } catch (error) {
          set({ error: `Export failed — ${errorMessage(error)}` });
          return null;
        } finally {
          set({ busy: false, progress: null });
        }
      },

      async sweepOrphans() {
        try {
          const records = await deps.cache.listSongs();
          await sweepTefImportMeta(records.map((record) => record.id));
        } catch (error) {
          // SR-4 posture: a failed sweep degrades to "stale meta
          // records linger" — invisible to the user, logged honestly.
          console.error('TEF import-meta sweep failed', error);
        }
      },

      clearError() {
        set({ error: null });
      },

      clearNotice() {
        set({ notice: null });
      },

      reportNotice(message) {
        set({ notice: message });
      },
    };
  });
}

export type TefIoStore = ReturnType<typeof createTefIoStore>;

// --- app singleton (main.tsx sets it at boot; the library view + the
// header read it through the hook) -------------------------------------

interface ActiveTefIoStore {
  subscribe(listener: () => void): () => void;
  getState(): TefIoStoreState;
}

let activeStore: ActiveTefIoStore | null = null;

export function setTefIoStore(store: ActiveTefIoStore | null): void {
  activeStore = store;
}

// P2.14 review item 8: the former getTefIoStore() export is deleted —
// nothing consumed it, and its cast (ActiveTefIoStore → TefIoStore)
// claimed action methods the narrowed singleton interface does not
// carry. Components read state through useTefIoState; tests hold the
// real store from createTefIoStore.

export const EMPTY_TEF_IO_STATE: TefIoState = {
  importItems: [],
  batchTag: '',
  busy: false,
  progress: null,
  error: null,
  notice: null,
};

// Stable identities for useSyncExternalStore (libraryStore pattern).
const subscribeToActive = (listener: () => void): (() => void) =>
  activeStore !== null ? activeStore.subscribe(listener) : () => {};

const getActiveState = (): TefIoStoreState =>
  activeStore !== null
    ? activeStore.getState()
    : (EMPTY_TEF_IO_STATE as TefIoStoreState);

/** Component side: the current TEF I/O state (survives the pre-boot
 *  window with the empty state). */
export function useTefIoState(): TefIoStoreState {
  return useSyncExternalStore(subscribeToActive, getActiveState);
}
