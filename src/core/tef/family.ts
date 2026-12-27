/**
 * TEF import entry point: family detection + dispatch (P2.6).
 *
 * Family detection (04 IR-1: both dialect families tolerated):
 *
 * - Family A: `tbed` or legacy `debt` magic at offset 56 (notes §1: the
 *   whole-file magic scan of all 12 Family B files found zero hits, so
 *   the magic is a reliable A marker; a corrupt-A header still errors as
 *   A rather than silently falling through).
 * - Family B: everything else that passes the v2 structural sniff
 *   (non-empty title in the 200-byte info block + sane header counts).
 * - Neither: IR-3 "unrecognized dialect" error with the file region.
 *
 * Import is all-or-nothing: any failure throws {@link TefFormatError}
 * (byte offset + region); there is no partial-import return path.
 */

import { parseFamilyA } from './v3';
import { parseFamilyB } from './v2';
import { buildDocument } from './document-builder';
import {
  deriveRepeatMarkers,
  repeatComponentsFromExtras,
} from './repeat-derive';
import { ExtrasCollector } from './extras';
import { decodeTefString } from './encoding';
import { TefFormatError, type TefImportResult } from './types';

const MAGIC_OFFSET = 56;
const FAMILY_A_MAGIC = 'tbed';
const FAMILY_A_LEGACY_MAGIC = 'debt';

/** Minimum size for the Family B structural sniff (info block + header +
 *  the component-count prefix). */
const FAMILY_B_MIN_SIZE = 258;

type Family = 'A' | 'B';

function readAsciiAt(
  bytes: Uint8Array,
  offset: number,
  length: number,
): string {
  return decodeTefString(bytes.subarray(offset, offset + length)).text;
}

function detectFamily(bytes: Uint8Array): Family {
  if (
    bytes.byteLength >= MAGIC_OFFSET + 4 &&
    (readAsciiAt(bytes, MAGIC_OFFSET, 4) === FAMILY_A_MAGIC ||
      readAsciiAt(bytes, MAGIC_OFFSET, 4) === FAMILY_A_LEGACY_MAGIC)
  ) {
    return 'A';
  }
  if (bytes.byteLength >= FAMILY_B_MIN_SIZE) {
    // v2 structural sniff — the same sanity bounds the reference reader
    // applies before committing to the v2 path.
    const titleLength = bytes.subarray(0, 200).indexOf(0);
    const hasTitle = titleLength > 0;
    const measureCount = bytes[200] | (bytes[201] << 8);
    const numerator = bytes[202];
    const denominator = bytes[204];
    const songStrings = bytes[240];
    const trackCount = bytes[241] + 1;
    const countsSane =
      measureCount >= 1 &&
      measureCount <= 20000 &&
      numerator >= 1 &&
      numerator <= 64 &&
      denominator >= 2 &&
      denominator <= 64 &&
      songStrings >= 1 &&
      songStrings <= 200 &&
      trackCount >= 1 &&
      trackCount <= 32;
    if (hasTitle && countsSane) {
      return 'B';
    }
  }
  throw new TefFormatError(
    'unrecognized .tef dialect: no tbed/debt magic at offset 56 and the Family B ' +
      'structural sniff failed (empty title or out-of-range header counts)',
    0,
    'file header',
  );
}

/**
 * Parse a `.tef` file (either dialect family) into the P1 core document
 * model + the lossless extras bag.
 *
 * @param bytes the file contents; never mutated (IR-4).
 * @throws TefFormatError on any malformed/truncated/corrupt input (IR-3)
 *   — import is all-or-nothing, never partial.
 */
export function parseTef(bytes: Uint8Array): TefImportResult {
  const extras = new ExtrasCollector();
  const family = detectFamily(bytes);

  if (family === 'A') {
    const magic = readAsciiAt(bytes, MAGIC_OFFSET, 4);
    const parsed = parseFamilyA(bytes, extras);
    const extraEntries = extras.finish();
    // 0xb7 repeat derivation (repeat-derive.ts — conservative rule,
    // owner-verified 2026-12-27). The components stay in the bag
    // either way: lossless carry, byte-exact re-emission on export.
    const derivedRepeats = deriveRepeatMarkers(
      repeatComponentsFromExtras(extraEntries),
    );
    const built = buildDocument({
      tempo: parsed.tempo,
      timeSignatures: parsed.timeSignatures,
      ...(parsed.keySignatures !== undefined
        ? { keySignatures: parsed.keySignatures }
        : {}),
      chords: parsed.chords,
      ...(parsed.chordDefinitions !== undefined
        ? { chordDefinitions: parsed.chordDefinitions }
        : {}),
      ...(parsed.texts !== undefined ? { texts: parsed.texts } : {}),
      ...(derivedRepeats !== null ? { repeats: derivedRepeats } : {}),
      tracks: parsed.tracks,
    });
    return {
      document: built.document,
      metadata: {
        family: 'A',
        magic,
        formatVersion: 3,
        title: parsed.metadata.title,
        author: parsed.metadata.author,
        comments: parsed.metadata.comments,
        notes: parsed.metadata.notes,
        ...(parsed.metadata.url !== undefined
          ? { url: parsed.metadata.url }
          : {}),
        ...(parsed.metadata.copyright !== undefined
          ? { copyright: parsed.metadata.copyright }
          : {}),
        lyrics: parsed.metadata.lyrics,
        initialBpm: parsed.metadata.initialBpm,
        encoding: parsed.metadata.usedUtf8 ? 'utf-8' : 'latin-1',
      },
      extras: extraEntries,
      warnings: [...parsed.warnings, ...built.warnings],
    };
  }

  const parsed = parseFamilyB(bytes, extras);
  const built = buildDocument({
    tempo: parsed.tempo,
    timeSignatures: parsed.timeSignatures,
    ...(parsed.keySignatures !== undefined
      ? { keySignatures: parsed.keySignatures }
      : {}),
    chords: parsed.chords,
    ...(parsed.chordDefinitions !== undefined
      ? { chordDefinitions: parsed.chordDefinitions }
      : {}),
    ...(parsed.texts !== undefined ? { texts: parsed.texts } : {}),
    tracks: parsed.tracks,
  });
  return {
    document: built.document,
    metadata: {
      family: 'B',
      magic: null,
      formatVersion: 2,
      title: parsed.metadata.title,
      author: parsed.metadata.author,
      comments: parsed.metadata.comments,
      notes: parsed.metadata.notes,
      initialBpm: parsed.metadata.initialBpm,
      encoding: parsed.metadata.usedUtf8 ? 'utf-8' : 'latin-1',
    },
    extras: extras.finish(),
    warnings: [...parsed.warnings, ...built.warnings],
  };
}
