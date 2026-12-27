/**
 * TEF import public types (P2.6; 04 IR-1..IR-5).
 *
 * The parser is pure TypeScript, headless, and never mutates its input
 * (IR-4). Malformed input throws {@link TefFormatError} carrying the byte
 * offset and a best-effort region description (IR-3) — import is
 * all-or-nothing: there is no partial-import return path. Everything the
 * decoded model does not represent lands in the extras bag (IR-1/IR-2)
 * as lossless byte spans, so the P2.7 serializer can re-emit it.
 */

import type { TabDocument } from '../model/types';

/**
 * User-facing TEF decode failure (IR-3).
 *
 * Carries the byte offset where decoding failed plus a human-readable
 * region description (track/measure/note path when the decode had
 * reached that far). The region is diagnostic only — it is never
 * offered or imported as a partial song.
 */
export class TefFormatError extends Error {
  /** Absolute byte offset in the source file (0-based). */
  readonly byteOffset: number;
  /** Best-effort region description, e.g. "track 1, measure 4, note 2". */
  readonly region: string;

  constructor(
    message: string,
    byteOffset: number,
    region: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'TefFormatError';
    this.byteOffset = byteOffset;
    this.region = region;
  }
}

/**
 * Export-side failure (P2.7 serializer).
 *
 * Serialization is a pure function of the document + metadata + extras
 * bag; anything that throws here is a document the v3 format cannot
 * carry (overflowing measure, unencodable fret, NUL inside a string,
 * malformed tempo map...) rather than corrupt input data. A specific
 * error type keeps export failures distinguishable from import failures
 * (IR-3) at the P2.8 UI boundary.
 */
export class TefSerializeError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TefSerializeError';
  }
}

/**
 * One losslessly-preserved construct from the source file (IR-1/IR-2).
 *
 * `bytes` is the hex encoding of the exact source span, so a consumer
 * (the P2.7 serializer, a debug view) can re-emit or inspect the
 * construct without re-parsing. `region` names where in the document
 * the construct was found; `detail` carries cheap decoded hints (type
 * codes, indices, decoded text) when decoding them was trivial;
 * `comment` documents deliberately-deferred semantics (the clean-room
 * rule: never invent meaning — say what is known and why it is parked).
 */
export interface TefExtrasEntry {
  readonly kind: string;
  readonly byteOffset: number;
  readonly byteLength: number;
  /** Hex encoding of the preserved source span (lowercase). */
  readonly bytes: string;
  readonly region?: string;
  readonly detail?: Readonly<Record<string, string | number | boolean>>;
  readonly comment?: string;
}

/** Song-level text decoded from the file header (04; FR-2.x import UI). */
export interface TefImportMetadata {
  /** Dialect family: 'A' = tbed/debt magic (TEF v3), 'B' = text-fields
   *  at offset 0 (TEF v2). Both tolerated per IR-1. */
  readonly family: 'A' | 'B';
  /** Raw magic bytes as latin1 ('tbed' | 'debt'), null for Family B. */
  readonly magic: string | null;
  /** Major format version: 3 (Family A) or 2 (Family B). */
  readonly formatVersion: number;
  readonly title: string;
  readonly author: string;
  readonly comments: string;
  readonly notes: string;
  readonly url?: string;
  readonly copyright?: string;
  /** Lyrics blob, kept raw — lyrics rendering is deferred (03 Q2). */
  readonly lyrics?: string;
  /** Initial tempo from the file header (beats per minute). */
  readonly initialBpm: number;
  /** Encoding used for header strings (IR-5): UTF-8 when every string
   *  decoded as strict UTF-8, latin-1 fallback otherwise. Export is
   *  always UTF-8 (P2.7). */
  readonly encoding: 'utf-8' | 'latin-1';
}

/** Result of a successful TEF import (all-or-nothing; IR-3). */
export interface TefImportResult {
  /** The P1 core document model (03). Position-free measures: notes are
   *  ordered within each voice; placement is duration-driven (P1.4). */
  readonly document: TabDocument;
  readonly metadata: TefImportMetadata;
  /** Lossless bag of everything the model does not represent (IR-1/IR-2). */
  readonly extras: readonly TefExtrasEntry[];
  /** Non-fatal diagnostics (e.g. structural instrument fallback, the v2
   *  type-bit-5 unattributed-flag notice — §15c amendment). Empty for
   *  clean imports. */
  readonly warnings: readonly string[];
}
