/**
 * Character-encoding normalization for TEF import (IR-5; 04).
 *
 * The corpus is TablEdit-era: mostly plain ASCII, but the format predates
 * UTF-8 and lesson-pack prose fields occasionally carry legacy bytes.
 * Strategy: try strict UTF-8 first; on any invalid sequence fall back to
 * latin-1 (byte-transparent, so nothing is ever mangled into U+FFFD).
 * Export always writes UTF-8 (P2.7 serializer); this module is the
 * import half of that boundary.
 */

const UTF_8_DECODER = new TextDecoder('utf-8', { fatal: true });
const LATIN_1_DECODER = new TextDecoder('latin1');

export interface DecodedString {
  readonly text: string;
  /** True when the span was valid strict UTF-8 (drives the file-level
   *  encoding report in {@link TefImportMetadata}). */
  readonly usedUtf8: boolean;
}

/**
 * Decode one raw string span with the UTF-8-then-latin-1 strategy.
 *
 * Control characters (\r\n inside prose fields — tab-dooley's third info
 * field carries them) pass through untouched; they are content, not
 * noise, and the import UI (P2.8) decides how to present them.
 */
export function decodeTefString(raw: Uint8Array): DecodedString {
  try {
    return { text: UTF_8_DECODER.decode(raw), usedUtf8: true };
  } catch {
    return { text: LATIN_1_DECODER.decode(raw), usedUtf8: false };
  }
}
