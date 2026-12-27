/**
 * Export-all bundle for the P2.8 UI (05 FR-2.2.1; ER-3/ER-4 shape).
 *
 * The serializer is the core (per-song buffer); this module gives P2.8
 * the deterministic batch shape: one .tef buffer per song, ordered by
 * slug (unique per account, FR-1.2.5 — stable regardless of library
 * ordering or UI state), with ER-4-sanitized filenames. The browser's
 * "allow multiple downloads" gating (FR-2.2.1) is UI territory; the
 * core just guarantees the order and the bytes.
 */

import type { Song } from '../model/types';
import { serializeTefV3, type TefSerializeResult } from './serializer';
import type { TefExtrasEntry } from './types';

export interface ExportSongInput {
  readonly song: Song;
  /** The song's import extras bag, when it came from an import (IR-1).
   *  App-created songs pass nothing. */
  readonly extras?: readonly TefExtrasEntry[];
}

export interface ExportBundleFile {
  /** ER-4 filename: `<song title>.tef`, sanitized. */
  readonly filename: string;
  readonly bytes: Uint8Array;
  /** Per-song serialize warnings (migration report). */
  readonly warnings: readonly string[];
}

/** Windows reserved device stems (case-insensitive, extension-less —
 *  `CON.tef` names the CONSOLE device on a Windows filesystem, not a
 *  file). P2.14 review item 9: the sanitizer previously documented
 *  these as out of scope ("the browser's download attribute is the
 *  last word") — it is not, on the filesystem side: a reserved stem
 *  fails the write there. Disambiguation is a trailing underscore
 *  (`CON` → `CON_`): minimal, deterministic, and never collides with
 *  a legitimate title the sanitizer would pass through unchanged. */
const WINDOWS_RESERVED_STEMS: ReadonlySet<string> = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

function avoidWindowsReservedStem(stem: string): string {
  return WINDOWS_RESERVED_STEMS.has(stem.toUpperCase()) ? `${stem}_` : stem;
}

/** Code-point-safe clip (P2.14 review item 10): `slice(0, n)` on a
 *  UTF-16 string can split a surrogate pair — an astral title
 *  character (𝄞, emoji) at the boundary becomes a lone surrogate,
 *  mojibake in the filename. Clip by CODE POINTS instead; BMP-only
 *  titles behave exactly as before (1 code point = 1 UTF-16 unit). */
function clipToCodePoints(text: string, limit: number): string {
  const codePoints = Array.from(text);
  return codePoints.length <= limit
    ? text
    : codePoints.slice(0, limit).join('');
}

/**
 * ER-4 filename sanitization: keep letters/digits/underscore/hyphen/
 * dot/space, replace everything else with `_`, trim, collapse repeated
 * underscores/dots, clip to 120 code points (never splitting a
 * surrogate pair), disambiguate Windows reserved stems, fall back to
 * `untitled`. Deliberately conservative (cross-platform: no path
 * separators).
 */
export function sanitizeTefFilename(title: string): string {
  const replaced = title
    .replace(/[^\p{L}\p{N}_\-. ]/gu, '_')
    .replace(/_{2,}/gu, '_')
    .replace(/\.{2,}/gu, '.')
    .replace(/^[._ ]+/, '')
    .replace(/[._ ]+$/, '');
  const clipped = clipToCodePoints(replaced, 120);
  const stem = avoidWindowsReservedStem(clipped);
  return `${stem === '' ? 'untitled' : stem}.tef`;
}

/**
 * Build the export-all bundle: per-song buffers in deterministic
 * (slug-sorted) order.
 *
 * @throws TefSerializeError when a song's document cannot be encoded
 *   (the whole batch fails loudly rather than silently skipping — the
 *   UI surfaces the offending song).
 */
export function buildExportBundle(
  songs: readonly ExportSongInput[],
): ExportBundleFile[] {
  return [...songs]
    .sort((a, b) =>
      a.song.slug < b.song.slug ? -1 : a.song.slug > b.song.slug ? 1 : 0,
    )
    .map((input) => {
      const result: TefSerializeResult = serializeTefV3({
        document: input.song.document,
        metadata: {
          title: input.song.title,
          author: input.song.artist ?? '',
        },
        ...(input.extras !== undefined ? { extras: input.extras } : {}),
      });
      return {
        filename: sanitizeTefFilename(input.song.title),
        bytes: result.bytes,
        warnings: result.warnings,
      };
    });
}
