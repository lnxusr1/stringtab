/**
 * TEF export orchestration (P2.8; 05 FR-2.2.x, 04 ER-2/ER-3/ER-4).
 *
 * The PURE half of the export flow: song data + the persisted import
 * meta (tefImportMeta.ts) → deterministic v3 bytes via the P2.7
 * serializer + ER-4-sanitized filenames. No DOM, no IDB — delivery is
 * tefFileDelivery.ts, orchestration is tefIoStore.ts.
 *
 * Why not core's buildExportBundle: it is pinned to the full 03 `Song`
 * model (accountId/slug/createdAt/...); the UI's source of truth is
 * the CACHE RECORD (library rows, the working song), which carries no
 * account/slug guarantee. This module owns the UI-side batch shape
 * (same deterministic ordering rule — slug, title as fallback); core
 * stays the serializer's home.
 *
 * Metadata mapping (round-trip fidelity):
 *  - title      ← the song's title (FR-2.1.2: the filename stem at
 *                 import — the in-file title yields to it by design);
 *  - author     ← Song.artist (the import maps the file's author
 *                 field there; empty/absent → omitted);
 *  - comments / copyright ← THE SONG RECORD'S fields when it carries
 *                 a value, FALLING BACK to the persisted import meta
 *                 for legacy songs (comments/copyright lane — the
 *                 precedence ruling below; 04 §header mapping);
 *  - notes / url / lyrics ← the persisted import meta (no Song-model
 *                 home — 03); the sidecar's scope narrowed to
 *                 notes/url/lyrics/extras (comments/copyright
 *                 graduated to the record);
 *  - extras     ← the persisted import bag (IR-1/ER-3).
 *
 * PRECEDENCE RULING (comments/copyright lane — recorded, 04):
 *  import writes the header's comments/copyright onto the RECORD;
 *  the sidecar keeps notes/url/lyrics/extras ONLY. Export precedence:
 *  the RECORD value wins; the sidecar speaks ONLY when the record
 *  carries no value (null/absent) — sidecar-only imports (songs
 *  imported before the lane) keep their header-text fidelity forever,
 *  and after ANY edit the record wins. Legacy songs are NOT migrated
 *  on read (the ruling's honest cost: clearing a legacy song's
 *  comments re-exposes the sidecar value on export until the record
 *  takes a value — fidelity over a silent clear, recorded in 04).
 */

import {
  serializeTefV3,
  sanitizeTefFilename,
  TefSerializeError,
  type TefExportMetadata,
} from '../../core/tef';
import type { TabDocument } from '../../core/model/types';
import type { TefImportMeta } from './tefImportMeta';
export interface TefSongExportInput {
  readonly title: string;
  readonly artist?: string | null;
  /** Comments/copyright lane: the RECORD's header text (the cache
   *  record's fields). A non-empty value WINS the export; null /
   *  absent falls back to the legacy import meta (the precedence
   *  ruling — see the module doc). */
  readonly comments?: string | null;
  readonly copyright?: string | null;
  readonly document: TabDocument;
  /** The persisted import meta (extras + header text), when the song
   *  came from an import. App-created songs pass null/undefined. */
  readonly importMeta?: TefImportMeta | null;
  /** Sort key (the cache record's slug); falls back to the title. */
  readonly sortKey?: string;
}

export interface TefSongExport {
  /** ER-4: `<song title>.tef`, filesystem-safe. */
  readonly filename: string;
  readonly bytes: Uint8Array;
  /** Per-song serializer warnings (migration report). */
  readonly warnings: readonly string[];
}

/** The precedence resolver (comments/copyright lane — the ruling
 *  above): the RECORD value wins when it carries one (a non-empty
 *  string — the normalizer guarantees '' never reaches the record,
 *  the guard is belt-and-braces for foreign callers); otherwise the
 *  LEGACY sidecar value speaks (sidecar-only imports keep fidelity
 *  forever); otherwise the field is omitted. Pure — the pins below
 *  drive it directly. */
function resolveHeaderField(
  recordValue: string | null | undefined,
  sidecarValue: string | undefined,
): string | undefined {
  if (recordValue !== undefined && recordValue !== null && recordValue !== '') {
    return recordValue;
  }
  if (sidecarValue !== undefined && sidecarValue !== '') {
    return sidecarValue;
  }
  return undefined;
}

function metadataFrom(input: TefSongExportInput): TefExportMetadata {
  const meta = input.importMeta;
  const comments = resolveHeaderField(input.comments, meta?.comments);
  const copyright = resolveHeaderField(input.copyright, meta?.copyright);
  return {
    title: input.title,
    ...(input.artist !== undefined &&
    input.artist !== null &&
    input.artist !== ''
      ? { author: input.artist }
      : {}),
    ...(comments !== undefined ? { comments } : {}),
    ...(meta?.notes !== undefined ? { notes: meta.notes } : {}),
    ...(meta?.url !== undefined ? { url: meta.url } : {}),
    ...(copyright !== undefined ? { copyright } : {}),
    ...(meta?.lyrics !== undefined ? { lyrics: meta.lyrics } : {}),
  };
}

/** Serializes ONE song. @throws TefSerializeError when the document
 *  cannot be encoded (the caller names the song in the error surface —
 *  export never fails silently). */
export function exportSongTef(input: TefSongExportInput): TefSongExport {
  try {
    const result = serializeTefV3({
      document: input.document,
      metadata: metadataFrom(input),
      ...(input.importMeta?.extras !== undefined &&
      input.importMeta.extras.length > 0
        ? { extras: input.importMeta.extras }
        : {}),
    });
    return {
      filename: sanitizeTefFilename(input.title),
      bytes: result.bytes,
      warnings: result.warnings,
    };
  } catch (error) {
    // Attribute the failure to the song (the batch surface needs it —
    // "export never fails silently" includes "never fails
    // anonymously").
    throw new TefSerializeError(
      `Could not export "${input.title}": ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error },
    );
  }
}

/** The export-all batch (FR-2.2.1: sequential downloads): deterministic
 *  order (slug, title fallback — the cache record's slug is optional),
 *  ER-4 filenames, one buffer per song. @throws TefSerializeError when
 *  ANY song fails — the batch fails loudly rather than silently
 *  skipping; the UI surfaces the offending song. */
/** Review round b29c478 fix 1: batch filename de-duplication. ER-4
 *  sanitization maps distinct titles to one stem ("Song" and "Song!"
 *  both → Song.tef); the SEQUENTIAL posture dodges collisions because
 *  the browser auto-suffixes downloads, but a ZIP carries the names
 *  literally and every extraction tool overwrites the first entry —
 *  silent song loss at extraction time. Collision suffixes (-2, -3…)
 *  stay inside the ER-4 character set (no spaces/parens). */
export function dedupeBatchFilenames(filenames: readonly string[]): string[] {
  const used = new Set<string>();
  return filenames.map((name) => {
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
    const dot = name.lastIndexOf('.');
    const stem = dot === -1 ? name : name.slice(0, dot);
    const ext = dot === -1 ? '' : name.slice(dot);
    let n = 1;
    let candidate = `${stem}-${n + 1}${ext}`;
    while (used.has(candidate)) {
      n += 1;
      candidate = `${stem}-${n + 1}${ext}`;
    }
    used.add(candidate);
    return candidate;
  });
}

export function exportAllTef(
  inputs: readonly TefSongExportInput[],
): TefSongExport[] {
  return [...inputs]
    .sort((a, b) => {
      const left = a.sortKey ?? a.title;
      const right = b.sortKey ?? b.title;
      return left < right ? -1 : left > right ? 1 : 0;
    })
    .map(exportSongTef);
}
