/**
 * TEF import orchestration (P2.8; 05 FR-2.1.x, 04 IR-3/IR-4).
 *
 * The PURE half of the import flow: filename → title (FR-2.1.2),
 * `.tef` detection, and the parse through the P2.6 parser with the
 * IR-3 error surface mapped to user-facing text. No DOM, no IDB — the
 * store (tefIoStore.ts) owns the side effects; this module owns the
 * bytes-to-outcome contract so the error surface is unit-testable
 * without a browser.
 *
 * All-or-nothing per file (IR-3): a file either parses into a document
 * or fails with the offending byte offset + best-effort region. There
 * is no partial-import return path — the parser throws TefFormatError
 * and this module turns it into the user-facing shape (message +
 * offset + region + expandable details, FR-2.1.3). The region is
 * diagnostics only, never a partial song.
 */

import { parseTef, TefFormatError, type TefImportResult } from '../../core/tef';
import type { TabDocument } from '../../core/model/types';
import { NEW_SONG_TITLE } from '../state/newSong';
import { MAX_TITLE_LENGTH } from './validation';

/** The `.tef` extension gate for the picker/drop filter (FR-2.1.1).
 *  The parser is the truth — a file NAMED .tef that is not TEF fails
 *  the parse with an IR-3 error; this gate only keeps obviously
 *  foreign files out of the parse queue. Case-insensitive. */
export function isTefFilename(filename: string): boolean {
  return filename.toLowerCase().endsWith('.tef');
}

/** Pre-read size bound for a single dropped/picked file (P2.14 review
 *  item 1 — the restore bound's rationale, backup.ts, applied to the
 *  import side): "honest errors beat memory hazards" — the VIEW checks
 *  `file.size` BEFORE reading, so a 2 GB drop (or a cloud placeholder
 *  that rejects the read) surfaces as an honest panel row instead of
 *  OOMing the tab before the parser sees a byte. The bound is a
 *  structural hazard guard with generous headroom, not a business
 *  rule: the corpus tops out at ~37 KB per file and one .tef carries
 *  ONE song's document (the 50 MB restore bound covers a whole
 *  library's JSON). */
export const MAX_TEF_IMPORT_FILE_BYTES = 25 * 1024 * 1024;

/** The oversize reason (the view's pre-read guard): the honest refusal
 *  that rides an intake row BEFORE any bytes are read. */
export function describeOversizeFile(): string {
  const megabytes = Math.round(MAX_TEF_IMPORT_FILE_BYTES / (1024 * 1024));
  return `over ${megabytes} MB is not supported — the file was not read`;
}

/** One dropped/picked file as the VIEW hands it to the store: either
 *  bytes (the File API read succeeded), or an honest read failure —
 *  `arrayBuffer()` can reject before a single byte lands (cloud
 *  placeholder files, permission denials), and the pre-read size
 *  guard refuses oversize files outright (P2.14 review item 1). The
 *  store turns either shape into a panel row; a read failure NEVER
 *  takes the whole batch down with it. */
export type TefImportIntake =
  | { readonly name: string; readonly bytes: Uint8Array }
  | { readonly name: string; readonly readError: string };

/** The IR-3 surface for a file that could not be READ at all (File
 *  API rejection or the pre-read size guard). Same per-file posture
 *  as a parse failure: the row is honest, the rest of the batch is
 *  unaffected. */
export function describeFileReadFailure(
  filename: string,
  reason: string,
): TefImportFailure {
  return {
    ok: false,
    message: `"${filename}" could not be read: ${reason}`,
    byteOffset: null,
    region: null,
    details: [
      'No bytes were imported from this file — the rest of the batch is unaffected.',
    ],
  };
}

/** FR-2.1.2: the title defaults to the filename STEM (extension
 *  stripped), trimmed, clamped to the title bound (the server column,
 *  MAX_TITLE_LENGTH) with the new-song placeholder as the fallback for
 *  an empty stem (".tef", "  .tef"). The review dialog makes it
 *  editable before the song is created. */
export function deriveTitleFromFilename(filename: string): string {
  const stem = filename.replace(/\.tef$/i, '').trim();
  if (stem === '') {
    return NEW_SONG_TITLE;
  }
  return stem.length > MAX_TITLE_LENGTH
    ? stem.slice(0, MAX_TITLE_LENGTH)
    : stem;
}

/** A file that parsed cleanly (IR-3: the only success shape). */
export interface ParsedTefImport {
  readonly ok: true;
  /** The FR-2.1.2 default title (the dialog lets the user edit it). */
  readonly title: string;
  readonly document: TabDocument;
  readonly result: TefImportResult;
}

/** The IR-3 user-facing error shape (FR-2.1.3: message + a "details"
 *  expandable — the offset/region/raw detail ride in `details`). */
export interface TefImportFailure {
  readonly ok: false;
  /** One-line user-facing message (names the file + the failure). */
  readonly message: string;
  /** Absolute byte offset where decoding failed (IR-3), when known. */
  readonly byteOffset: number | null;
  /** Best-effort region description (IR-3), when the decode reached
   *  that far — diagnostics only, never a partial song. */
  readonly region: string | null;
  /** Expandable detail lines (FR-2.1.3). */
  readonly details: readonly string[];
}

export type TefParseOutcome = ParsedTefImport | TefImportFailure;

/** Maps any thrown value to the IR-3 user-facing shape. TefFormatError
 *  carries the offset/region natively; anything else (a read failure,
 *  an unexpected throw) is reported honestly without inventing a
 *  location. */
export function describeImportFailure(
  filename: string,
  error: unknown,
): TefImportFailure {
  if (error instanceof TefFormatError) {
    return {
      ok: false,
      message: `"${filename}" could not be imported: ${error.message}`,
      byteOffset: error.byteOffset,
      region: error.region,
      details: [
        `Byte offset: ${error.byteOffset}`,
        `Region: ${error.region}`,
        'The file is not imported at all — a partial import is never offered (IR-3).',
      ],
    };
  }
  const raw = error instanceof Error ? error.message : String(error);
  return {
    ok: false,
    message: `"${filename}" could not be imported: ${raw}`,
    byteOffset: null,
    region: null,
    details: [`Underlying error: ${raw}`],
  };
}

/** Parses one file's bytes through the P2.6 parser (all-or-nothing).
 *  The filename is used for the FR-2.1.2 title default + error copy
 *  only — the parser itself is filename-blind (IR-4: the source bytes
 *  are never mutated). */
export function parseTefImport(
  filename: string,
  bytes: Uint8Array,
): TefParseOutcome {
  try {
    const result = parseTef(bytes);
    return {
      ok: true,
      title: deriveTitleFromFilename(filename),
      document: result.document,
      result,
    };
  } catch (error) {
    return describeImportFailure(filename, error);
  }
}

/** The drop-filter copy for a non-.tef file (FR-2.1.1's gate). */
export function describeNonTefFile(filename: string): TefImportFailure {
  return {
    ok: false,
    message: `"${filename}" is not a .tef file — only TablEdit files can be imported.`,
    byteOffset: null,
    region: null,
    details: ['Expected a .tef (TablEdit) file.'],
  };
}
