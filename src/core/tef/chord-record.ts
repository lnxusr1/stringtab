/**
 * Chord definition/component decode helpers (P3.3; 04 Q4 decode —
 * tef-format-notes §18a).
 *
 * Both dialect families share the chord-definition record layout
 * (corpus-verified, §18a): a 14-byte fret string (tab-line order,
 * 0xff = unused string) + a 16-byte NUL-terminated name field; v3 adds
 * a `00 01` pad + 4-byte zero tail (36-byte structSize), v2 stops at
 * the pad (32 bytes). The helpers below decode the shared part; the
 * family parsers keep their family-specific span handling.
 *
 * Clean-room note: the oracles (tef-viewer) SKIP chord internals
 * entirely (v3 `skipChordDefinitions`, v2 `skip(32)`), so this decode
 * is corpus-driven — the shape data is musically verified in
 * §18a (banjo Open-G voicings decode to real C/D/Em/Am/A/A7 shapes).
 */

import type { ChordDefinition } from '../model/types';
import { decodeTefString } from './encoding';

/** Fret-string field width (bytes 0..13 of a chord-def record). */
export const CHORD_DEF_FRET_FIELD_BYTES = 14;
/** Name-field width (bytes 14..29 of a chord-def record). */
export const CHORD_DEF_NAME_FIELD_BYTES = 16;
/** The fret-string "unused string" sentinel. */
export const CHORD_DEF_UNUSED_FRET = 0xff;
/** v3 chord-def structSize (every corpus v3 file declares 36). */
export const V3_CHORD_DEF_STRUCT_SIZE = 36;

export interface DecodedChordDefinition {
  readonly definition: ChordDefinition;
  readonly usedUtf8: boolean;
}

/**
 * Decode one chord-definition record's shared fields (fret string +
 * name). The record must cover at least the 30 shared bytes; v3
 * callers pass the full 36-byte record, v2 the 32-byte one.
 *
 * Trailing bytes after the name's NUL are writer residue (Blackberry's
 * defs prove TablEdit's own writer emits them — §18d): they are NOT
 * decoded into the model (the serializer merges them back from the
 * source span on export, §18c).
 */
export function decodeChordDefinitionRecord(
  record: Uint8Array,
): DecodedChordDefinition {
  const frets: (number | null)[] = [];
  for (let i = 0; i < CHORD_DEF_FRET_FIELD_BYTES; i++) {
    const byte = record[i];
    frets.push(byte === CHORD_DEF_UNUSED_FRET ? null : byte);
  }
  const nameRaw = record.subarray(
    CHORD_DEF_FRET_FIELD_BYTES,
    CHORD_DEF_FRET_FIELD_BYTES + CHORD_DEF_NAME_FIELD_BYTES,
  );
  let nameEnd = 0;
  while (nameEnd < CHORD_DEF_NAME_FIELD_BYTES && nameRaw[nameEnd] !== 0) {
    nameEnd++;
  }
  const name = decodeTefString(nameRaw.subarray(0, nameEnd));
  return {
    definition: { name: name.text, frets },
    usedUtf8: name.usedUtf8,
  };
}

/**
 * Snap a v2 chord position (native grid — 256 units per 4/4) onto the
 * v3 sixteenth grid (§18b judgment call): the v3 location encoding
 * cannot carry finer positions, and chord symbols are visually
 * beat-quantized anyway. Both grids scale by numerator/denominator, so
 * the ratio is constant (16/256); the general formula keeps that
 * explicit. Rounded, clamped into the measure.
 */
export function snapV2ChordPositionToSixteenthGrid(
  nativePosition: number,
  tsSize: number,
  positionsPerMeasure: number,
): number {
  const snapped = Math.round((nativePosition * positionsPerMeasure) / tsSize);
  return Math.min(positionsPerMeasure - 1, Math.max(0, snapped));
}
