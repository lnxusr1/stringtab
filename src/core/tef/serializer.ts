/**
 * TEF v3 ("tbed") serializer (P2.7; 04 ER-1..ER-4).
 *
 * Writes the Family A layout documented in specs/tef-format-notes.md
 * §2/§10/§12 — clean-room, from the pinned decode + the P2.6 reader
 * (no vendor code, 2026-12-20 license decision). Export target = `tbed`
 * (the §6 pin: what TablEdit v3.05 a1 itself writes; `debt` is a
 * legacy import-tolerated variant — a debt-origin document exports as
 * `tbed`).
 *
 * Determinism (ER-2): fixed field order, no timestamps/random, stable
 * (array/bag) iteration — identical input documents produce
 * byte-identical output. Determinism does NOT mean byte-identity with
 * what TablEdit writes; ER-1 (opens without repair prompts) wins any
 * conflict and is recorded in tef-format-notes.md.
 *
 * Extras re-emission follows the decided strategy table (reemit.ts):
 * model regeneration wins where both strategies are valid; spans
 * contribute their unmodeled bytes; unplaceable spans ride as carried
 * extras (hex-exact) instead of vanishing.
 *
 * Byte-level layout constants (corpus-verified 2026-12-21 against all
 * 12 Family A files + the gt fixtures):
 *
 *   0..55    preamble (gt pattern; residual bytes merged from source)
 *   56..59   magic `tbed`
 *   60..63   LE32 component-array offset
 *   64..143  LE32 section-offset table (20 slots; 0 = absent)
 *   144..255 header residual (constants @202-205 + LE16 2 @230)
 *   256..    metadata short strings (LE16 length INCLUDING terminator)
 *   then     text events / chord definitions / measures / tracks /
 *            print metadata / reading list / component records /
 *            LE32 -1 footer — each section sequentially after the
 *            previous, which is what makes the parser's seek+sequential
 *            flow land correctly for every present/absent combination.
 */

import { DEFAULT_TEF_DYNAMICS, toTefDurationClass } from '../model/duration';
import { MAX_MIDI, MIN_MIDI } from '../model/pitch';
import {
  compareRepeatMarkers,
  DEFAULT_REPEAT_COUNT,
  MAX_REPEAT_COUNT,
} from '../model/repeats';
import type {
  ChordDefinition,
  Measure,
  Note,
  TabDocument,
  TextSection,
  Track,
} from '../model/types';
import { decodeTefString } from './encoding';
import {
  decodeV3Position,
  encodeV3Location,
  positionsPerMeasure,
  slotsPerMeasure,
} from './position';
import {
  CHORD_DEF_FRET_FIELD_BYTES,
  CHORD_DEF_NAME_FIELD_BYTES,
  CHORD_DEF_UNUSED_FRET,
  V3_CHORD_DEF_STRUCT_SIZE,
} from './chord-record';
import {
  placeMeasureNotes,
  v3MeasureWholeSize,
  type PlacedNote,
} from './placement';
import {
  describeNoteSpan,
  describeRestSpan,
  effect1CodeFor,
  effect2CodeFor,
  groupByKind,
  hexToBytes,
  parseComponentRegion,
  sourceAttributingSlot,
  strategyForKind,
  type NoteSpanDescription,
} from './reemit';
import {
  internalToTefMapper,
  structureFromRef,
  tefToInternalMapper,
} from './string-index';
import { keySignatureNameToByte } from './tables';
import { TefSerializeError, type TefExtrasEntry } from './types';

/**
 * Serializer version for the ER-2 contract ("same document + same
 * serializer version → byte-identical file"). The version lives here,
 * not in the file (the format has no serializer-version field); bump it
 * whenever the layout logic changes so round-trip reports can name it.
 */
export const TEF_V3_SERIALIZER_VERSION = '1.0.0';

const HEADER_SIZE = 256;
const PREAMBLE_SIZE = 56;
const MAGIC = 'tbed';
/** Per-measure measures-block size (corpus: every Family A file). */
const SIZE_OF_MEASURE = 8;
/** Track-block size (corpus: every Family A file declares 68). */
const TRACK_BLOCK_SIZE = 68;
/** Name-field capacity inside the 68-byte track block ([32..66] + NUL). */
const MAX_NAME_BYTES = TRACK_BLOCK_SIZE - 32 - 1;
/** v3 note type byte: (type & 0x1f) − 1 = fret, so fret caps at 24. */
const MAX_V3_FRET = 24;

/**
 * Clear the chordMember flag of members whose run leader the migration
 * filter dropped. A member whose leader is gone from the exported
 * file is no longer a member — it carries a plain onset. Without this,
 * the re-import (which groups runs from the wire positions) drops the
 * orphan flag and the migrated document differs from the source in a
 * field the migration never intended to touch. Exported for the RT-1
 * migration helper (serializer-roundtrip.test.ts) so the test models
 * the exact serializer rule.
 *
 * History: the rule was built for the §15c type-bit-5 population
 * (wildwoodflower m1/m6: a kept eighth paired with a dropped
 * type-bit-5 eighth at native position 32). The §15c AMENDMENT
 * (2026-12-24, owner TablEdit reading) removed the fret offset, so v2
 * frets can no longer exceed the v3 cap and that population is empty —
 * the filter stays as the v3-representability guard (cheap, defensive,
 * and the RT helper models it 1:1).
 */
export function dropOrphanedChordMembers(notes: readonly Note[]): Note[] {
  let leaderSeen = false;
  return notes.map((note) => {
    if (note.fret === -1) {
      // Rests are never run leaders or members (the builder's stack
      // guards exclude them) — they neither open nor close a run.
      return note;
    }
    if (note.chordMember === true && !leaderSeen) {
      const { chordMember: _orphanedMember, ...plain } = note;
      return plain;
    }
    if (note.chordMember !== true) {
      leaderSeen = true;
    }
    return note;
  });
}
/** Measure-block reserved byte 3 (corpus: 0x40 in every file). */
const MEASURE_RESERVED_BYTE_3 = 0x40;
/** Header residual: LE16 2 at offset 230 (corpus: every Family A file). */
const HEADER_RESIDUAL_FIELD_230 = 2;
/** Preamble marker at 28-29 (corpus: `01 03` in every file). */
const PREAMBLE_MARKER_BYTE_28 = 0x01;
const PREAMBLE_MARKER_BYTE_29 = 0x03;
/** Component-record kinds re-emitted as raw spans in the stream. */
const COMPONENT_SPAN_KINDS: ReadonlySet<string> = new Set([
  'v3-unknown-component',
  'v3-chord',
  'v3-line-break',
  'v3-accent',
  'v3-crescendo',
  'v3-text-event',
  'v3-connection',
  'v3-scale-diagram',
  'v3-drum-change',
  'v3-spacing-or-grace-metadata',
  'v3-voice-change',
  'v3-symbol',
  'v3-ending',
  'v3-beam-break',
  'v3-stem-length',
  'v3-syncopation',
]);

/** Per-kind carry explanations for the migration report (§16). */
const CARRY_KIND_NOTE: Readonly<Record<string, string>> = {
  'v2-note-flags':
    'v2 note bytes the model does not carry: data[5] stays unattributed ' +
    "(the §23 retirement stands — the owner's TablEdit shows no ghost " +
    'notes/let rings/slap; the bit5⟺data[5]≠0 signature stands), a ' +
    'data[4] value outside the confirmed gesture set is unattributed ' +
    'too, and the type-bit-5 flag is unattributed (NOT a fret offset, ' +
    '§15c amendment) — the data[4] GESTURE values (1/2/3/5 = ' +
    'hammer-on/pull-off/slide/brush) are attributed on the model ' +
    '(§23 amendment) and re-encode v3-native through the effect1 slot, ' +
    'they never ride here; the unattributed remainder has no v3 slot ' +
    'without inventing semantics — raw bytes ride hex-exact',
  'v2-repeat':
    'repeat markers — no decoded v3 counterpart (0xb7 ending is a ' +
    'semantic guess; clean-room rule: do not invent)',
  'v2-repeat-ending': 'repeat-ending brackets — no decoded v3 counterpart',
  'model-repeat':
    'model-created repeat marker (P5.11, 06 §P5.11) — TEF v3 has no ' +
    'repeat slot (clean-room rule, tef-format-notes §16b: no decoded ' +
    'counterpart, do not invent); the canonical 4-byte encoding rides ' +
    'carriedExtras and the DOCUMENT model (IDB cache / sync JSON) is ' +
    'the native home — re-importing this export does NOT restore the ' +
    'marker',
  'v2-percussion-track':
    'percussion track (type 98) — outside the fretted model (IR-2); v3 ' +
    'has no decoded percussion structure',
  'v2-percussion-note':
    'percussion note component — the percussion track it belongs to is ' +
    'outside the v3-representable model',
  'v2-percussion-section': 'percussion section — no v3 counterpart',
  'v2-rhythm-section': 'rhythm section — no v3 counterpart',
  'v2-chord':
    'chord component the model does not carry (unnamed def reference, ' +
    'non-zero tail bytes, or percussion anchor — tef-format-notes §18c)',
  'v2-chord-definition':
    'chord definition record the regenerated catalog could not align ' +
    '(hand-edited catalog — tef-format-notes §18c)',
  'v2-scale-diagram':
    'scale diagram — v2 bytes cannot be re-spliced into a v3 stream',
  'v2-scale-special-syncopation':
    'scale/special/syncopation component — v2 bytes cannot be re-spliced into a v3 stream',
  'v2-text-position':
    'v2 text-position component (0x1d, §22) — the legacy path (the ' +
    'model does not own the text section) carries it hex-exact; the ' +
    'model-owned path regenerates the anchor set from document.texts',
  'v2-voice-drum-crescendo':
    'voice/drum/crescendo component — v2 bytes cannot be re-spliced into a v3 stream',
  'v2-unknown-component':
    'unknown v2 component — v2 bytes cannot be re-spliced into a v3 stream (the parser would misread them)',
  'v3-text-event':
    '0x39 text-event component — never carried: the model-owned path ' +
    'consumes it (the anchor set regenerates from document.texts, §22) ' +
    'and the legacy path splices it verbatim',
  'v3-track-fields':
    'matched no document track (a track was deleted or renamed since ' +
    'import) — carried hex-exact; the track block itself is regenerated ' +
    'from the model',
  'v2-track-fields':
    'migrated fields ride the track block (decoded positions, §16b); ' +
    'the unattributed type/flags bytes ride as carry',
};

export interface TefExportMetadata {
  readonly title: string;
  readonly author?: string;
  readonly comments?: string;
  readonly notes?: string;
  readonly url?: string;
  readonly copyright?: string;
  readonly lyrics?: string;
}

export interface TefSerializeParams {
  readonly document: TabDocument;
  readonly metadata: TefExportMetadata;
  /** The import extras bag (IR-1/IR-2). Absent/empty for app-created
   *  documents — the writer then emits canonical structures only. */
  readonly extras?: readonly TefExtrasEntry[];
}

export interface TefSerializeResult {
  /** The .tef bytes (Family A / `tbed`). */
  readonly bytes: Uint8Array;
  /** The serializer version (ER-2 contract): round-trip reports can
   *  name it; the format itself carries no serializer-version field. */
  readonly serializerVersion: string;
  /** Migration/placement report (deterministic order). */
  readonly warnings: readonly string[];
  /** Spans that could not be placed in the file, hex-exact (IR-1). */
  readonly carriedExtras: readonly TefExtrasEntry[];
}

// ---------------------------------------------------------------------------
// Low-level writers
// ---------------------------------------------------------------------------

class ByteWriter {
  private chunks: Uint8Array[] = [];
  private total = 0;

  get offset(): number {
    return this.total;
  }

  write(bytes: Uint8Array): void {
    this.chunks.push(bytes);
    this.total += bytes.byteLength;
  }

  writeUint16(value: number): void {
    this.write(Uint8Array.of(value & 0xff, (value >> 8) & 0xff));
  }

  writeZeros(count: number): void {
    this.write(new Uint8Array(count));
  }

  finish(): Uint8Array {
    const out = new Uint8Array(this.total);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }
}

const UTF_8_ENCODER = new TextEncoder();

/** LE16 length INCLUDING the terminator — the reader quirk the P2.6
 *  parser replicates (readShortString); the writer emits the same
 *  convention (notes §12). */
function encodeShortString(field: string, fieldName: string): Uint8Array {
  assertNoNul(field, fieldName);
  const content = UTF_8_ENCODER.encode(field); // IR-5: export is UTF-8
  if (content.byteLength + 1 > 0xffff) {
    throw new TefSerializeError(
      `${fieldName} is ${content.byteLength} bytes — the LE16 length-` +
        `including-terminator field cannot represent it`,
    );
  }
  const out = new Uint8Array(content.byteLength + 3);
  out[0] = (content.byteLength + 1) & 0xff;
  out[1] = ((content.byteLength + 1) >> 8) & 0xff;
  out.set(content, 2);
  out[out.length - 1] = 0;
  return out;
}

function assertNoNul(value: string, fieldName: string): void {
  if (value.includes('\u0000')) {
    throw new TefSerializeError(
      `${fieldName} contains a NUL byte — TEF fields are NUL-terminated; ` +
        `the reader stops at the first NUL and would silently truncate ` +
        `the field`,
    );
  }
}

// ---------------------------------------------------------------------------
// Chord catalog + record writing (P3.3; tef-format-notes §18c)
// ---------------------------------------------------------------------------

/**
 * The final chord-definition catalog: the model's catalog plus a
 * NAME-ONLY def (all-0xff fret string — the Glory/There Is Power/
 * Are You Washed corpus pattern) appended for every chord-event symbol
 * the catalog does not carry, in first-event order (deterministic).
 */
function buildFinalChordCatalog(
  document: TabDocument,
): readonly ChordDefinition[] {
  const catalog: ChordDefinition[] = [...(document.chordDefinitions ?? [])];
  const coveredNames = new Set(catalog.map((definition) => definition.name));
  for (const chord of document.chords ?? []) {
    if (!coveredNames.has(chord.symbol)) {
      coveredNames.add(chord.symbol);
      catalog.push({ name: chord.symbol });
    }
  }
  return catalog;
}

/**
 * One 36-byte chord-definition record (§18a layout: 14-byte fret string
 * + 16-byte name + `00 01` pad + 4-byte zero tail).
 *
 * The aligned source record (when there is one) contributes the
 * name-field RESIDUE bytes after the name's NUL — the v3-attested
 * writer pattern (Blackberry's defs carry it; §18d). The pad always
 * writes the corpus-attested v3 value `00 01` and the tail zeros:
 * unattributed source pad/tail bytes are normalized, never propagated
 * (ER-1 safety; the caller counts + warns).
 *
 * @param sourceRecord the aligned source record (32 bytes v2 or 36
 *   bytes v3), or null for app-created defs.
 */
function buildChordDefinitionRecord(
  definition: ChordDefinition,
  sourceRecord: Uint8Array | null,
): Uint8Array {
  const record = new Uint8Array(V3_CHORD_DEF_STRUCT_SIZE);
  for (let i = 0; i < CHORD_DEF_FRET_FIELD_BYTES; i++) {
    const fret = definition.frets?.[i];
    if (fret !== undefined && fret !== null) {
      if (
        !Number.isInteger(fret) ||
        fret < 0 ||
        fret > CHORD_DEF_UNUSED_FRET - 1
      ) {
        throw new TefSerializeError(
          `chord definition "${definition.name}" string ${i} fret ${fret} ` +
            `is outside 0..${CHORD_DEF_UNUSED_FRET - 1} (${CHORD_DEF_UNUSED_FRET} is the unused-string sentinel)`,
        );
      }
      record[i] = fret;
    } else {
      record[i] = CHORD_DEF_UNUSED_FRET;
    }
  }
  assertNoNul(definition.name, `chord definition "${definition.name}" name`);
  const nameBytes = UTF_8_ENCODER.encode(definition.name); // IR-5
  if (nameBytes.byteLength > CHORD_DEF_NAME_FIELD_BYTES - 1) {
    throw new TefSerializeError(
      `chord definition name "${definition.name}" is ` +
        `${nameBytes.byteLength} bytes — the ${CHORD_DEF_NAME_FIELD_BYTES}-byte ` +
        `NUL-terminated name field cannot carry it`,
    );
  }
  record.set(nameBytes, CHORD_DEF_FRET_FIELD_BYTES);
  record[CHORD_DEF_FRET_FIELD_BYTES + nameBytes.byteLength] = 0; // NUL
  if (sourceRecord !== null) {
    // Residue merge: copy the source bytes after the SOURCE name's NUL
    // when the names match (an edited name writes clean zeros — the
    // residue belonged to the old name).
    let sourceNameEnd = CHORD_DEF_FRET_FIELD_BYTES;
    while (
      sourceNameEnd < CHORD_DEF_FRET_FIELD_BYTES + CHORD_DEF_NAME_FIELD_BYTES &&
      sourceRecord[sourceNameEnd] !== 0
    ) {
      sourceNameEnd++;
    }
    const sourceName = decodeTefString(
      sourceRecord.subarray(CHORD_DEF_FRET_FIELD_BYTES, sourceNameEnd),
    ).text;
    if (sourceName === definition.name) {
      const residueStart = sourceNameEnd + 1;
      for (
        let i = residueStart;
        i < CHORD_DEF_FRET_FIELD_BYTES + CHORD_DEF_NAME_FIELD_BYTES;
        i++
      ) {
        record[i] = sourceRecord[i];
      }
    }
  }
  record[CHORD_DEF_FRET_FIELD_BYTES + CHORD_DEF_NAME_FIELD_BYTES] = 0x00; // pad
  record[CHORD_DEF_FRET_FIELD_BYTES + CHORD_DEF_NAME_FIELD_BYTES + 1] = 0x01;
  // tail [32..35]: zeros (Uint8Array default)
  return record;
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function writeU32LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >> 8) & 0xff;
  target[offset + 2] = (value >> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

/**
 * One v3 0x39 text-event component record (§22): location LE32 +
 * type + body-reference index LE16 + the tail `00 00 03 00 00`.
 *
 * The tail is NOT corpus-attested (review round 2026-12-26: the v2
 * 0x1d counterparts carry data[4]=0x00 on 81/88 tab-dooley refs and
 * 0x43 on the NKY/TWIW refs; data[5] varies corpus-wide — 0/5/8/10/
 * 20/24/25/26; the v3 corpus itself deviates: ThereIsPower carries
 * payload[2]=0x0f on all 3 records, Glory payload[5]=0x02 on 1 of 3).
 * The fixed tail is the serializer's NORMALIZATION of those varying
 * bytes — a RECORDED degradation, not a lossless re-emit (the source
 * spans are consumed when the model owns the section; the record
 * bytes ride the report's consumption warning, IR-1 spirit).
 *
 * The string field inside the location is written 0: the model anchor
 * carries no string and the field does not affect placement (recorded
 * §22d degradation).
 */
function encodeTextEventRecord(
  location: number,
  referenceIndex: number,
): Uint8Array {
  const record = new Uint8Array(12);
  writeU32LE(record, 0, location);
  record[4] = 0x39;
  record[5] = referenceIndex & 0xff;
  record[6] = (referenceIndex >> 8) & 0xff;
  record[7] = 0;
  record[8] = 0;
  record[9] = 3;
  record[10] = 0;
  record[11] = 0;
  return record;
}

// ---------------------------------------------------------------------------
// Measure expansion
// ---------------------------------------------------------------------------

interface MeasureInfo {
  numerator: number;
  denominator: number;
  /** Sixteenth-grid positions for the measure's signature. */
  positions: number;
  /** Slot-grid slots for the measure's signature (the model's onset
   *  units — layout/grid.ts resolution; onset positions are rescaled
   *  by the positions/slots ratio, see placement.ts). */
  slots: number;
  /** Signed key byte (0 = no key — never fabricated, 03 FR-3.1.2). */
  keyByte: number;
  /** Whole-measure location size (32 × strings × positions). */
  wholeSize: number;
  /** Sum of the preceding measures' whole sizes (location base). */
  measureWholeStart: number;
}

function validateTimeSignatureFields(
  numerator: number,
  denominator: number,
  measureIndex: number,
): void {
  if (!Number.isInteger(numerator) || numerator < 1 || numerator > 64) {
    throw new TefSerializeError(
      `time-signature numerator ${numerator} at measure ${measureIndex} ` +
        `out of range 1..64`,
    );
  }
  const powerOfTwo =
    denominator >= 2 &&
    denominator <= 64 &&
    (denominator & (denominator - 1)) === 0;
  if (!powerOfTwo) {
    throw new TefSerializeError(
      `time-signature denominator ${denominator} at measure ` +
        `${measureIndex} is not a power of two in 2..64`,
    );
  }
}

// ---------------------------------------------------------------------------
// Record builders
// ---------------------------------------------------------------------------

function noteFieldsMatch(desc: NoteSpanDescription, note: Note): boolean {
  return (
    note.fret === desc.fret &&
    note.duration.base === desc.durationBase &&
    note.duration.dots === desc.durationDots &&
    note.duration.triplet === desc.durationTriplet &&
    note.dynamics === desc.dynamics &&
    (note.effect?.type ?? undefined) === desc.effectType &&
    (desc.hasTie
      ? note.tie !== undefined &&
        note.tie.starts === desc.tieStarts &&
        note.tie.stops === desc.tieStops
      : note.tie === undefined)
  );
}

function noteRecord(
  placed: PlacedNote,
  mergeSpan: Uint8Array | null,
  warnings: string[],
): Uint8Array {
  const note = placed.note;
  const durationClass = toTefDurationClass(note.duration);
  if (durationClass === undefined) {
    throw new TefSerializeError(
      `note at measure position ${placed.position}: duration is not ` +
        `representable in the TEF class enum`,
    );
  }

  let type = note.fret + 1;
  const b0 = ((note.dynamics ?? DEFAULT_TEF_DYNAMICS) << 5) | durationClass;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;

  if (mergeSpan !== null) {
    // Model-owned fields win; the span contributes its unmodeled bytes
    // (the reemit decision: regeneration preferred, span fills the rest).
    type |= mergeSpan[4] & 0xe0; // typeBit5 / grace / pitch-shifted
    b1 = mergeSpan[6] & 0xf0; // voice attributes + alterations
    b2 = mergeSpan[7];
    b3 = mergeSpan[8];
    b4 = mergeSpan[9];
    b5 = mergeSpan[10];
    b6 = mergeSpan[11] & 0xdd; // everything except the tie bits

    const e1 = mergeSpan[6] & 0x0f;
    const e2 = mergeSpan[8] & 0x0f;
    const e3 = (mergeSpan[8] >> 4) & 0x0f;
    const simulated = sourceAttributingSlot(e1, e2, e3);
    if (note.effect !== undefined) {
      const code1 = effect1CodeFor(note.effect.type);
      const code2 = effect2CodeFor(note.effect.type);
      let slot1 = e1;
      let slot2 = e2;
      let slot3 = e3;
      if (code1 !== undefined) {
        slot1 = code1;
        if (simulated?.slot === 2) {
          slot2 = 0; // the effect moved to slot 1; clear the stale code
        }
        if (simulated?.slot === 3) {
          slot3 = 0;
        }
      } else if (code2 !== undefined) {
        slot1 = 0; // effect2-only type: a stale slot-1 code would hijack
        slot2 = code2; //   attribution on re-import
        if (simulated?.slot === 3) {
          slot3 = 0;
        }
      }
      b1 = (b1 & 0xf0) | slot1;
      b3 = (b3 & 0xf0) | (slot2 & 0x0f) | ((slot3 & 0x0f) << 4);
    } else if (simulated !== null) {
      // No model effect: the source's attributing slot is stale — clear
      // it so the removed effect does not resurrect on re-import.
      if (simulated.slot === 1) {
        b1 = b1 & 0xf0;
      } else if (simulated.slot === 2) {
        b3 = b3 & 0xf0;
      } else {
        b3 = b3 & 0x0f;
      }
    }
  }
  // Effect codes for a pure model record (no merge span).
  if (note.effect !== undefined && mergeSpan === null) {
    const code1 = effect1CodeFor(note.effect.type);
    const code2 = effect2CodeFor(note.effect.type);
    if (code1 !== undefined) {
      b1 = code1;
    } else if (code2 !== undefined) {
      b3 = code2 & 0x0f;
    }
  }
  // Tie bits — model-owned in BOTH paths (independent of the effect):
  // provisional mapping, notes §15f (bit 5 = tie flag, bit 1 = stop
  // direction); a starts+stops tie cannot be expressed — warn.
  if (note.tie !== undefined) {
    b6 |= 0x20;
    if (note.tie.stops) {
      b6 |= 0x02;
    }
    if (note.tie.starts && note.tie.stops) {
      warnings.push(
        'a tie with both starts+stops encoded as a stop — the ' +
          'provisional bit mapping (tef-format-notes.md §15f) cannot ' +
          'express both directions',
      );
    }
  }

  const out = new Uint8Array(12);
  writeU32LE(out, 0, placed.location);
  out[4] = type;
  out[5] = b0;
  out[6] = b1;
  out[7] = b2;
  out[8] = b3;
  out[9] = b4;
  out[10] = b5;
  out[11] = b6;
  return out;
}

function restRecord(
  placed: PlacedNote,
  mergeSpan: Uint8Array | null,
): Uint8Array {
  const durationClass = toTefDurationClass(placed.note.duration);
  if (durationClass === undefined) {
    throw new TefSerializeError(
      `rest at position ${placed.position}: duration is not representable ` +
        `in the TEF class enum`,
    );
  }
  // Rests ignore their location's string field (notes §13 uniform
  // behavior; corpus rests carry garbage there) — placement wrote 0.
  const out = new Uint8Array(12);
  writeU32LE(out, 0, placed.location);
  out[4] = 0x33;
  // The source's dynamics bits are unattributed for rests (the parser
  // masks them off) — preserve them when a span is available.
  out[5] = (mergeSpan !== null ? mergeSpan[5] & 0xe0 : 0) | durationClass;
  if (mergeSpan !== null) {
    out.set(mergeSpan.subarray(6, 12), 6);
  }
  return out;
}

function tempoRecord(
  measureWholeStart: number,
  bpm: number,
  mergeSpan: Uint8Array | null,
): Uint8Array {
  const out = new Uint8Array(12);
  writeU32LE(out, 0, measureWholeStart);
  out[4] = 0xfe;
  out[5] = bpm & 0xff;
  out[6] = (bpm >> 8) & 0xff;
  if (mergeSpan !== null) {
    out[7] = mergeSpan[7]; // rallentando duration
    out.set(mergeSpan.subarray(8, 12), 8);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Track block
// ---------------------------------------------------------------------------

interface TrackBlockContext {
  readonly track: Track;
  readonly trackIndex: number;
  readonly v3Span: Uint8Array | null;
  readonly v2MidiInstrument: number | undefined;
  readonly v2Pan: number | undefined;
  readonly v2Volume: number | undefined;
}

function buildTrackBlock(
  context: TrackBlockContext,
  warnings: string[],
): Uint8Array {
  const { track, v3Span } = context;
  const structure = structureFromRef(track.instrument);
  const strings = track.instrument.tuning.strings;
  const stringCount = strings.length;
  const capo = track.instrument.capo ?? 0;
  if (!Number.isInteger(stringCount) || stringCount < 1) {
    throw new TefSerializeError(
      `track ${context.trackIndex} ("${track.name}") declares ` +
        `${stringCount} strings — a track needs at least one`,
    );
  }
  if (!Number.isInteger(capo) || capo < 0) {
    throw new TefSerializeError(
      `track ${context.trackIndex} ("${track.name}") has capo ${capo} — ` +
        `expected an integer ≥ 0`,
    );
  }
  // The track block is NUL-terminated like every short string — a NUL
  // inside the name would truncate it silently on re-import.
  assertNoNul(track.name, `track ${context.trackIndex} name`);
  const nameBytes = UTF_8_ENCODER.encode(track.name);
  if (nameBytes.byteLength > MAX_NAME_BYTES) {
    throw new TefSerializeError(
      `track ${context.trackIndex} name "${track.name}" is ` +
        `${nameBytes.byteLength} bytes — the ${TRACK_BLOCK_SIZE}-byte ` +
        `track block holds at most ${MAX_NAME_BYTES} name bytes`,
    );
  }

  const block = new Uint8Array(TRACK_BLOCK_SIZE);
  block[0] = stringCount;

  // MIDI program: source span (A merge) → v2 migration → 0 (canonical;
  // the registry carries no GM program — residual, §16).
  let midi = 0;
  if (v3Span !== null) {
    midi = readU32LE(v3Span, 8);
  } else if (context.v2MidiInstrument !== undefined) {
    midi = context.v2MidiInstrument;
  }
  writeU32LE(block, 8, midi);

  block[12] = capo;

  // Non-model bytes ([1..7], [13..19], post-tuning slack): span bytes
  // when available, else the gt-canonical pattern.
  if (v3Span !== null) {
    block.set(v3Span.subarray(1, 8), 1);
    block.set(v3Span.subarray(13, 20), 13);
    block.set(v3Span.subarray(20 + stringCount, 32), 20 + stringCount);
  } else {
    block[16] = 0x10;
    block[17] = 7; // pan (gt pattern)
    if (context.v2Pan !== undefined) {
      block[17] = context.v2Pan & 0xff;
    }
    if (context.v2Volume !== undefined) {
      block[18] = context.v2Volume & 0xff;
    }
  }

  // Tuning bytes: tab-line order (string 1 first, drone last);
  // open pitch = 96 − byte − capo (notes §10/§15f evidence). The
  // shared tef→internal mapper (string-index.ts) gives each file slot
  // its model string — the import side derives from the same mapper,
  // so the two directions cannot drift.
  const tefToInternal = tefToInternalMapper(stringCount, structure);
  for (let tefIndex = 0; tefIndex < stringCount; tefIndex++) {
    const openPitch = strings[tefToInternal(tefIndex)];
    const byte = 96 - openPitch - capo;
    if (openPitch < MIN_MIDI || openPitch > MAX_MIDI) {
      throw new TefSerializeError(
        `track ${context.trackIndex} ("${track.name}") string ` +
          `${tefIndex}: open pitch ${openPitch} outside MIDI range ` +
          `${MIN_MIDI}..${MAX_MIDI}`,
      );
    }
    if (byte < 0 || byte > 0xff) {
      throw new TefSerializeError(
        `track ${context.trackIndex} ("${track.name}") string ` +
          `${tefIndex}: tuning encodes to byte ${byte} (open pitch ` +
          `${openPitch}, capo ${capo}) — outside 0..255`,
      );
    }
    block[20 + tefIndex] = byte;
  }

  // Name + terminator at [32..]; post-name region: span-aligned copy
  // when the name length is unchanged (preserves the second-string
  // annotations like WhenTheRoll's "in GDAE"), else zeros + warning.
  block.set(nameBytes, 32);
  block[32 + nameBytes.byteLength] = 0;
  if (v3Span !== null) {
    let sourceNameEnd = 32;
    while (sourceNameEnd < v3Span.byteLength && v3Span[sourceNameEnd] !== 0) {
      sourceNameEnd++;
    }
    const sourceNameBytes = sourceNameEnd - 32;
    if (sourceNameBytes !== nameBytes.byteLength) {
      warnings.push(
        `track ${context.trackIndex} name length changed ` +
          `(${sourceNameBytes} → ${nameBytes.byteLength} bytes): the ` +
          `post-name annotation bytes are not re-emitted (they have no ` +
          `stable home when the name length moves)`,
      );
    } else {
      block.set(v3Span.subarray(sourceNameEnd + 1), sourceNameEnd + 1);
    }
  }
  return block;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

interface PlacedEntry {
  placed: PlacedNote;
  mergeSpan: Uint8Array | null;
}

interface TrackFieldAssignment {
  readonly perTrack: (TefExtrasEntry | undefined)[];
  /** Entries that matched no document track (deleted or renamed since
   *  import) — carried hex-exact + warned (IR-1: preserve, never lose
   *  silently). */
  readonly unmatched: readonly TefExtrasEntry[];
}

/**
 * Align a track-fields extras list with the document's tracks: by index
 * when the counts agree AND the entry names still line up (the unedited
 * case — the parser emits one entry per track in file order), by name
 * (first unused) otherwise. An entry whose file name is empty cannot be
 * name-verified (the model's name is the deterministic fallback), so it
 * stays positional; any non-empty mismatch means the track list was
 * reordered/renamed and the name path takes over. Entries the name path
 * cannot place are reported for carry + warn.
 */
function assignTrackFieldEntries(
  entries: readonly TefExtrasEntry[],
  trackNames: readonly string[],
): TrackFieldAssignment {
  if (entries.length === 0) {
    return { perTrack: trackNames.map(() => undefined), unmatched: [] };
  }
  const namesStillAlign = entries.every((entry, index) => {
    const entryName = entry.detail?.name;
    return (
      entryName === undefined ||
      entryName === '' ||
      entryName === trackNames[index]
    );
  });
  if (entries.length === trackNames.length && namesStillAlign) {
    return { perTrack: [...entries], unmatched: [] };
  }
  const perTrack: (TefExtrasEntry | undefined)[] = trackNames.map(
    () => undefined,
  );
  const used = new Set<number>();
  trackNames.forEach((name, trackIndex) => {
    for (let i = 0; i < entries.length; i++) {
      if (used.has(i)) {
        continue;
      }
      if (entries[i].detail?.name === name) {
        used.add(i);
        perTrack[trackIndex] = entries[i];
        break;
      }
    }
  });
  const unmatched: TefExtrasEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    if (!used.has(i)) {
      unmatched.push(entries[i]);
    }
  }
  return { perTrack, unmatched };
}

export function serializeTefV3(params: TefSerializeParams): TefSerializeResult {
  const document = params.document;
  const metadata = params.metadata;
  const extras = params.extras ?? [];
  const warnings: string[] = [];
  const carriedExtras: TefExtrasEntry[] = [];

  // ---- Document shape validation ----
  if (document.tracks.length === 0) {
    throw new TefSerializeError(
      'document has no tracks — a TEF song needs at least one',
    );
  }
  if (document.tracks.length > 0xffff) {
    throw new TefSerializeError(
      `document has ${document.tracks.length} tracks — the LE16 track ` +
        `count cannot represent more than 65535`,
    );
  }
  const measureCount = document.tracks[0].measures.length;
  if (measureCount < 1) {
    throw new TefSerializeError(
      'document tracks have 0 measures — a TEF song needs at least one',
    );
  }
  if (measureCount > 0xffff) {
    throw new TefSerializeError(
      `document has ${measureCount} measures — the LE16 measure count ` +
        `cannot represent more than 65535`,
    );
  }
  for (const track of document.tracks) {
    if (track.measures.length !== measureCount) {
      throw new TefSerializeError(
        `track "${track.name}" has ${track.measures.length} measures but ` +
          `track 0 has ${measureCount} — the TEF measures block is ` +
          `song-level (all tracks must agree)`,
      );
    }
    if (!track.connected) {
      warnings.push(
        `track "${track.name}" is marked disconnected — TEF carries no ` +
          `connected flag; it re-imports as connected`,
      );
    }
  }
  if (document.tempo.length === 0) {
    throw new TefSerializeError(
      'document has no tempo events — the first entry is the initial BPM',
    );
  }
  if (document.tempo[0].measureIndex !== 0) {
    throw new TefSerializeError(
      `tempo event 0 is at measure ${document.tempo[0].measureIndex} — ` +
        `the initial tempo must sit at measure 0 (it becomes the header ` +
        `BPM field)`,
    );
  }
  for (const event of document.tempo) {
    if (!Number.isInteger(event.bpm) || event.bpm <= 0 || event.bpm > 0xffff) {
      throw new TefSerializeError(
        `tempo ${event.bpm} at measure ${event.measureIndex} outside ` +
          `1..65535`,
      );
    }
  }
  if (document.masterVolume !== undefined) {
    warnings.push(
      'masterVolume has no TEF counterpart identified in the format ' +
        'deep-dive; it is not exported',
    );
  }
  const keyEvents = document.keySignatures ?? [];
  if (keyEvents.some((event) => event.key === 'C')) {
    warnings.push(
      'key event(s) for "C" export as no key signature (TEF 0 = no ' +
        'signature, 03 FR-3.1.2); the events do not survive the ' +
        'round-trip',
    );
  }

  const initialBpm = document.tempo[0].bpm;
  const grouped = groupByKind(extras);
  const migrationMode = extras.some((entry) => entry.kind.startsWith('v2-'));

  // ---- Measure expansion (signatures + keys + location bases) ----
  const timeSignatures = document.timeSignatures;
  if (timeSignatures.length === 0) {
    throw new TefSerializeError(
      'document has no time-signature events — a TEF song needs at least one',
    );
  }
  if (timeSignatures[0].measureIndex !== 0) {
    throw new TefSerializeError(
      `time-signature events must start at measure 0 (first event is at ` +
        `measure ${timeSignatures[0].measureIndex})`,
    );
  }
  // Events past the last measure have no home in the measures block —
  // they would vanish silently (silent loss is not an option; the
  // tempo-change path throws the same shape).
  for (const event of timeSignatures) {
    if (event.measureIndex >= measureCount) {
      throw new TefSerializeError(
        `time-signature event at measure ${event.measureIndex} is outside ` +
          `the song's ${measureCount} measure(s)`,
      );
    }
  }
  for (const event of keyEvents) {
    if (event.measureIndex >= measureCount) {
      throw new TefSerializeError(
        `key signature event at measure ${event.measureIndex} is outside ` +
          `the song's ${measureCount} measure(s)`,
      );
    }
  }
  const totalStringCount = document.tracks.reduce(
    (sum, track) => sum + track.instrument.tuning.strings.length,
    0,
  );
  // Global string index of each track's FIRST string (P3.3 chord
  // anchor re-derivation, tef-format-notes §18b): the location space
  // spans tracks in order.
  const trackBaseStringIndex = new Map<string, number>();
  {
    let base = 0;
    for (const track of document.tracks) {
      trackBaseStringIndex.set(track.id, base);
      base += track.instrument.tuning.strings.length;
    }
  }
  const measures: MeasureInfo[] = [];
  let wholeStart = 0;
  for (let m = 0; m < measureCount; m++) {
    let signature = timeSignatures[0];
    for (const event of timeSignatures) {
      if (event.measureIndex <= m) {
        signature = event;
      }
    }
    validateTimeSignatureFields(signature.numerator, signature.denominator, m);
    let keyByte = 0;
    for (const event of keyEvents) {
      // The range validation above guarantees measureIndex <
      // measureCount — only the "applies to this measure" test is left.
      if (event.measureIndex <= m) {
        const byte = keySignatureNameToByte(event.key);
        if (byte === undefined) {
          throw new TefSerializeError(
            `key signature "${event.key}" at measure ` +
              `${event.measureIndex} has no TEF encoding (the ` +
              `circle-of-fifths tables cover ±1..7 sharps/flats)`,
          );
        }
        keyByte = byte;
      }
    }
    const wholeSize = v3MeasureWholeSize(
      signature.numerator,
      signature.denominator,
      totalStringCount,
    );
    measures.push({
      numerator: signature.numerator,
      denominator: signature.denominator,
      positions: positionsPerMeasure(
        signature.numerator,
        signature.denominator,
      ),
      slots: slotsPerMeasure(signature.numerator, signature.denominator),
      keyByte,
      wholeSize,
      measureWholeStart: wholeStart,
    });
    wholeStart += wholeSize;
  }

  // ---- Placement (duration-driven, per track/measure) ----
  const placedEntries = new Map<string, PlacedEntry[]>();
  let clampedNoteTotal = 0;
  let droppedNoteCount = 0;
  document.tracks.forEach((track, trackIndex) => {
    const structure = structureFromRef(track.instrument);
    const internalToTef = internalToTefMapper(
      track.instrument.tuning.strings.length,
      structure,
    );
    let globalBase = 0;
    for (let t = 0; t < trackIndex; t++) {
      globalBase += document.tracks[t].instrument.tuning.strings.length;
    }
    const stringGlobalOf = (internalIndex: number): number =>
      globalBase + internalToTef(internalIndex);
    track.measures.forEach((measure: Measure, measureIndex) => {
      const info = measures[measureIndex];
      const voice = measure.voices[0];
      const allNotes = voice ? voice.notes : [];
      // Migration drops (v3-representability guard): notes the v3 type
      // byte cannot encode are excluded from placement ENTIRELY — they
      // consume no grid slot and no duration, so the export packs as if
      // they never existed and stays idempotent after the first pass
      // (the re-imported document has no such notes). Their raw bytes
      // ride the carried v2-note-flags extras. A dropped leader also
      // orphans its chord members (see dropOrphanedChordMembers).
      // Population note: the §15c type-bit-5 offset used to mint these
      // on v2 imports; the §15c amendment removed the offset, so v2
      // frets (lower5-1 ≤ 24) no longer reach this filter.
      const notes = migrationMode
        ? dropOrphanedChordMembers(
            allNotes.filter((n) => n.fret === -1 || n.fret <= MAX_V3_FRET),
          )
        : allNotes;
      const result = placeMeasureNotes({
        notes,
        measureIndex,
        trackIndex,
        positionsPerMeasureValue: info.positions,
        slotsPerMeasureValue: info.slots,
        measureWholeStart: info.measureWholeStart,
        totalStringCount,
        stringGlobalOf,
      });
      clampedNoteTotal += result.clampedNoteCount;
      droppedNoteCount += allNotes.length - notes.length;
      placedEntries.set(
        `${trackIndex}:${measureIndex}`,
        result.placed.map((entry) => ({ placed: entry, mergeSpan: null })),
      );
    });
  });

  // ---- Merge matching: attach unmodeled spans to their records ----
  const matchedSpans = new Map<TefExtrasEntry, Uint8Array>();
  const unmatchedMergeEntries = new Set<TefExtrasEntry>();

  function attachMergeSpans(
    entries: readonly TefExtrasEntry[],
    select: (
      region: { trackIndex: number; measure: number; position: number },
      bucket: PlacedEntry[],
      span: Uint8Array,
    ) => { index: number } | null,
  ): void {
    for (const entry of entries) {
      const span = hexToBytes(entry.bytes);
      if (span.byteLength !== 12) {
        unmatchedMergeEntries.add(entry);
        continue;
      }
      const region = parseComponentRegion(entry.region);
      if (region === null || region.trackIndex >= document.tracks.length) {
        unmatchedMergeEntries.add(entry);
        continue;
      }
      const bucket = placedEntries.get(
        `${region.trackIndex}:${region.measure}`,
      );
      if (
        bucket === undefined ||
        region.measure >= measureCount ||
        region.position < 0
      ) {
        unmatchedMergeEntries.add(entry);
        continue;
      }
      const target = select(region, bucket, span);
      if (target === null) {
        unmatchedMergeEntries.add(entry);
        continue;
      }
      bucket[target.index].mergeSpan = span;
      matchedSpans.set(entry, span);
    }
  }

  // Note entries: match by (track, measure, position) + field equality;
  // fallback to field equality anywhere in the measure (gapped sources).
  attachMergeSpans(
    grouped.get('v3-note-unmodeled') ?? [],
    (region, bucket, span) => {
      const desc = describeNoteSpan(span);
      if (desc === null) {
        return null;
      }
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < bucket.length; i++) {
          if (bucket[i].mergeSpan !== null) {
            continue; // already taken by an earlier entry
          }
          const note = bucket[i].placed.note;
          if (note.fret === -1) {
            continue; // note entries never match rests
          }
          if (pass === 0 && bucket[i].placed.position !== region.position) {
            continue;
          }
          if (!noteFieldsMatch(desc, note)) {
            continue;
          }
          return { index: i };
        }
      }
      return null;
    },
  );

  // Rest entries: fret −1 + duration class, same position strategy.
  attachMergeSpans(
    grouped.get('v3-rest-unmodeled') ?? [],
    (region, bucket, span) => {
      const durationClass = describeRestSpan(span);
      if (durationClass === null) {
        return null;
      }
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < bucket.length; i++) {
          if (bucket[i].mergeSpan !== null) {
            continue;
          }
          const note = bucket[i].placed.note;
          if (note.fret !== -1) {
            continue;
          }
          if (toTefDurationClass(note.duration) !== durationClass) {
            continue;
          }
          if (pass === 0 && bucket[i].placed.position !== region.position) {
            continue;
          }
          return { index: i };
        }
      }
      return null;
    },
  );

  // Tempo entries: match by measure + bpm (the detail carries both).
  const tempoEvents = document.tempo.slice(1);
  const tempoSpans: (Uint8Array | null)[] = tempoEvents.map(() => null);
  for (const entry of grouped.get('v3-tempo-change-extra') ?? []) {
    const region = parseComponentRegion(entry.region);
    const bpm = entry.detail?.bpm;
    if (region === null || typeof bpm !== 'number' || !Number.isInteger(bpm)) {
      unmatchedMergeEntries.add(entry);
      continue;
    }
    let found = -1;
    for (let i = 0; i < tempoEvents.length; i++) {
      if (tempoSpans[i] !== null) {
        continue;
      }
      if (
        tempoEvents[i].measureIndex === region.measure &&
        tempoEvents[i].bpm === bpm
      ) {
        found = i;
        break;
      }
    }
    if (found === -1) {
      unmatchedMergeEntries.add(entry);
      continue;
    }
    const span = hexToBytes(entry.bytes);
    tempoSpans[found] = span;
    matchedSpans.set(entry, span);
  }

  // §22: the CANONICAL text order — anchored sections in model order,
  // then unpositioned sections in model order (a STABLE partition: the
  // relative order inside each bucket — what the renderer actually
  // stacks — is preserved). The import mints the same canonical order
  // (references first, then unreferenced bodies), so the body list and
  // the reference stream agree on the re-import and the export is
  // byte-stable from the FIRST pass (an interleaved model order would
  // otherwise drift once through the round trip). Computed before the
  // component stream: the regenerated 0x39 records reference bodies
  // by their CANONICAL index.
  const canonicalTexts: { index: number; section: TextSection }[] = [];
  if (document.texts !== undefined) {
    const indexed = document.texts.map((section, index) => ({
      index,
      section,
    }));
    canonicalTexts.push(
      ...indexed.filter((entry) => entry.section.measureIndex !== undefined),
      ...indexed.filter((entry) => entry.section.measureIndex === undefined),
    );
  }

  // ---- Component stream ----
  const componentStream: Uint8Array[] = [];
  const invalidSplices = new Set<TefExtrasEntry>();
  // §22: 0x39 text-event accounting — stale spans consumed when the
  // model owns the section, anchors regenerated from the model, and
  // defensive skips for anchors whose measure the export cannot see.
  let consumedTextEventCount = 0;
  let regeneratedTextEventCount = 0;
  let skippedTextAnchorCount = 0;
  // Bend-magnitude divergence counter (P3.2, notes §15f): TEF
  // component records carry NO bend magnitude (b2 is zero corpus-wide;
  // the reference maps effect1=Bend to a fixed curve). An app-created
  // §11 magnitude cannot be written — reported once in aggregate
  // (IR-1 spirit: preserve, never lose silently).
  let bendMagnitudeNoteCount = 0;

  document.tracks.forEach((track, trackIndex) => {
    track.measures.forEach((_measure, measureIndex) => {
      const bucket = placedEntries.get(`${trackIndex}:${measureIndex}`) ?? [];
      for (const entry of bucket) {
        const note = entry.placed.note;
        if (note.fret === -1) {
          componentStream.push(restRecord(entry.placed, entry.mergeSpan));
          continue;
        }
        if (
          (note.effect?.type === 'bend' ||
            note.effect?.type === 'bend-release') &&
          note.effect.value !== undefined
        ) {
          bendMagnitudeNoteCount += 1;
        }
        if (note.fret < -1) {
          throw new TefSerializeError(
            `track ${trackIndex}, measure ${measureIndex}: fret ` +
              `${note.fret} is not a valid rest (-1) and not a note fret`,
          );
        }
        if (note.fret > MAX_V3_FRET) {
          // Unreachable in migration mode (such notes are filtered at
          // placement — they consume no grid slot); an app document
          // with such a fret is a hard error — silent loss is not an
          // option (the pre-amendment v2 type-bit-5 population, §15c,
          // rode the carried v2-note-flags extras).
          throw new TefSerializeError(
            `track ${trackIndex}, measure ${measureIndex}: fret ` +
              `${note.fret} exceeds the v3-representable range ` +
              `0..${MAX_V3_FRET}`,
          );
        }
        componentStream.push(
          noteRecord(entry.placed, entry.mergeSpan, warnings),
        );
      }
    });
  });

  // Tempo change records (events beyond the initial header BPM).
  tempoEvents.forEach((event, index) => {
    if (event.measureIndex < 0 || event.measureIndex >= measureCount) {
      throw new TefSerializeError(
        `tempo change at measure ${event.measureIndex} is outside the ` +
          `song's ${measureCount} measure(s)`,
      );
    }
    componentStream.push(
      tempoRecord(
        measures[event.measureIndex].measureWholeStart,
        event.bpm,
        tempoSpans[index],
      ),
    );
  });

  // Chord component records (P3.3; tef-format-notes §18c): one 0x35
  // record per model chord event, in document order — regenerated from
  // the model (the document is the contract, §16a). The string anchor
  // re-derives deterministically: the event's track's FIRST string
  // (track 0 base when no trackId — §18b); the source string is an
  // encoding detail the model does not carry. The definition reference
  // is the event symbol's first catalog entry (duplicate names resolve
  // to the first — the catalog keeps source order, so unedited imports
  // re-reference the same records the source used when the names are
  // unique).
  const chordCatalog = buildFinalChordCatalog(document);
  const chordDefinitionIndexByName = new Map<string, number>();
  chordCatalog.forEach((definition, index) => {
    if (!chordDefinitionIndexByName.has(definition.name)) {
      chordDefinitionIndexByName.set(definition.name, index);
    }
  });
  document.chords?.forEach((chord) => {
    if (chord.measureIndex < 0 || chord.measureIndex >= measureCount) {
      throw new TefSerializeError(
        `chord "${chord.symbol}" at measure ${chord.measureIndex} is ` +
          `outside the song's ${measureCount} measure(s)`,
      );
    }
    const measure = measures[chord.measureIndex];
    if (
      !Number.isInteger(chord.position) ||
      chord.position < 0 ||
      chord.position >= measure.positions
    ) {
      throw new TefSerializeError(
        `chord "${chord.symbol}" position ${chord.position} is outside ` +
          `the measure's ${measure.positions}-position sixteenth grid`,
      );
    }
    const referenceIndex = chordDefinitionIndexByName.get(chord.symbol);
    if (referenceIndex === undefined) {
      throw new TefSerializeError(
        `internal: chord "${chord.symbol}" has no catalog entry (the ` +
          `append pass in buildFinalChordCatalog should have created one)`,
      );
    }
    let stringGlobal = 0;
    if (chord.trackId !== undefined) {
      const base = trackBaseStringIndex.get(chord.trackId);
      if (base === undefined) {
        // Defensive: validate.ts flags dangling trackIds; a hand-edited
        // document could still reach here. Anchor to track 0 + report
        // rather than throwing (the chord itself is encodable).
        warnings.push(
          `chord "${chord.symbol}" references unknown track ` +
            `"${chord.trackId}" — anchored to track 0`,
        );
      } else {
        stringGlobal = base;
      }
    }
    const record = new Uint8Array(12);
    writeU32LE(
      record,
      0,
      encodeV3Location(
        measure.measureWholeStart,
        chord.position,
        stringGlobal,
        totalStringCount,
      ),
    );
    record[4] = 0x35; // chord component type (notes §10)
    record[5] = referenceIndex & 0xff; // LE16 def reference (§18a)
    record[6] = (referenceIndex >> 8) & 0xff;
    componentStream.push(record);
  });

  // Spliced component spans (bag order = original stream order).
  const measureTimes = measures.map((measure) => ({
    numerator: measure.numerator,
    denominator: measure.denominator,
  }));
  for (const entry of extras) {
    if (!COMPONENT_SPAN_KINDS.has(entry.kind)) {
      continue;
    }
    const span = hexToBytes(entry.bytes);
    if (span.byteLength !== 12) {
      invalidSplices.add(entry);
      continue;
    }
    const locationValue = readU32LE(span, 0);
    if (locationValue > 0x7fffffff) {
      invalidSplices.add(entry);
      continue;
    }
    const decoded = decodeV3Position(
      locationValue,
      measureTimes,
      totalStringCount,
    );
    if (
      decoded === null ||
      decoded.stringGlobal >= totalStringCount ||
      decoded.stringGlobal < 0
    ) {
      invalidSplices.add(entry);
      continue;
    }
    // §22 amendment to the §21 dangling-reference guard: when the
    // model owns the text section the 0x39 components REGENERATE
    // from the model anchors below — the stale spans are consumed
    // (reported, never spliced). The guard's contract ("never splice
    // a reference past the body list; the file stays self-
    // consistent") is preserved by construction: regenerated
    // references are in-range by construction, and the legacy path
    // (texts ABSENT) splices the source bytes verbatim (self-
    // consistent by definition — the source's own body list rides
    // alongside them).
    if (entry.kind === 'v3-text-event' && document.texts !== undefined) {
      consumedTextEventCount += 1;
      continue;
    }
    componentStream.push(span);
  }
  // §22: regenerate the 0x39 text-event components from the model
  // anchors. The positions come FROM the source file's text-position
  // population (v2 0x1d / v3 0x39) — writing them back preserves
  // carried format data; it does not invent any (the clean-room
  // rule's target). Order = document order (deterministic: the
  // re-import's reference stream order reproduces it exactly).
  if (document.texts !== undefined) {
    for (const [canonicalIndex, entry] of canonicalTexts.entries()) {
      const section = entry.section;
      if (section.measureIndex === undefined) {
        continue;
      }
      const info = measures[section.measureIndex];
      if (info === undefined) {
        // validate.ts flags this shape at the boundary; the export
        // degrades honestly rather than minting a corrupt location.
        skippedTextAnchorCount += 1;
        continue;
      }
      const slot = Math.max(
        0,
        Math.min(section.slotOffset ?? 0, info.slots - 1),
      );
      const position = Math.min(
        Math.floor((slot * info.positions) / info.slots),
        info.positions - 1,
      );
      componentStream.push(
        encodeTextEventRecord(
          encodeV3Location(
            info.measureWholeStart,
            position,
            0,
            totalStringCount,
          ),
          canonicalIndex,
        ),
      );
      regeneratedTextEventCount += 1;
    }
  }
  componentStream.push(Uint8Array.of(0xff, 0xff, 0xff, 0xff)); // LE32 −1

  // ---- Sections ----
  const writer = new ByteWriter();
  writer.writeZeros(HEADER_SIZE); // patched at the end

  // Metadata strings (emission order = the parser's read order).
  const v2NotesBlob = (grouped.get('v2-notes-blob') ?? [])[0];
  let notesField = metadata.notes ?? '';
  let notesBlobMigrated = false;
  if (v2NotesBlob !== undefined && notesField === '') {
    const blobText = v2NotesBlob.detail?.text;
    if (typeof blobText === 'string') {
      notesField = blobText;
      notesBlobMigrated = true;
    }
  }
  const stringFields: [string, string][] = [
    [metadata.title, 'title'],
    [metadata.author ?? '', 'author'],
    [metadata.comments ?? '', 'comments'],
    [notesField, 'notes'],
  ];
  if (metadata.url !== undefined) {
    stringFields.push([metadata.url, 'url']);
  }
  if (metadata.copyright !== undefined) {
    stringFields.push([metadata.copyright, 'copyright']);
  }
  stringFields.push([metadata.lyrics ?? '', 'lyrics']);

  // Named-field offsets — the section table's five metadata slots
  // (@64..@80) derive from the NAMED fields, never a positional slice:
  // url/copyright shift the write order, and a positional slice would
  // point @80 at url and orphan the lyrics (the parser's sequential
  // read hides that; the ER-1 oracle TablEdit reads via the table).
  // Corpus-verified 2026-12-21: WhenTheRoll's @64..80 point at exactly
  // title/author/comments/notes/lyrics in that order.
  const stringOffsetsByField = new Map<string, number>();
  for (const [value, fieldName] of stringFields) {
    stringOffsetsByField.set(fieldName, writer.offset);
    writer.write(encodeShortString(value, fieldName));
  }
  const stringOffset = (fieldName: string): number => {
    const offset = stringOffsetsByField.get(fieldName);
    if (offset === undefined) {
      throw new TefSerializeError(
        `internal: metadata field "${fieldName}" missing from the write ` +
          `list`,
      );
    }
    return offset;
  };

  // Text events section (P5.12; tef-format-notes §21). THE MODEL OWNS
  // THE SECTION when `document.texts` is defined: the bodies regenerate
  // from the model (single source of truth) and the bag's text entries
  // are CONSUMED — not re-emitted alongside, not carried (NO double
  // carry; the §18c chord-catalog pattern: the model carries the data,
  // the span is the source record). The legacy path (texts ABSENT — a
  // pre-P5.12 document, e.g. a cached record hydrated without a re-
  // import) keeps the old emission verbatim: v3 bodies spliced + v2
  // texts migrated (the §16b ledger).
  const v2Texts = grouped.get('v2-text') ?? [];
  const v3TextBodyEntries = grouped.get('v3-text-event-body') ?? [];
  // §22: the v2 text-position components are consumed when the model
  // owns the section (the anchor set regenerates from the model);
  // the legacy path carries them hex-exact (their positions have no
  // model home there).
  const consumedTextPositionEntries = new Set<TefExtrasEntry>();
  if (document.texts !== undefined) {
    for (const entry of grouped.get('v2-text-position') ?? []) {
      consumedTextPositionEntries.add(entry);
    }
  }
  const textBodies: Uint8Array[] = [];
  let consumedTextEntryCount = 0;
  if (document.texts !== undefined) {
    for (const entry of canonicalTexts) {
      textBodies.push(
        encodeShortString(entry.section.text, 'text section body'),
      );
    }
    consumedTextEntryCount = v2Texts.length + v3TextBodyEntries.length;
  } else {
    for (const entry of v3TextBodyEntries) {
      textBodies.push(hexToBytes(entry.bytes));
    }
    for (const entry of v2Texts) {
      const text = entry.detail?.text;
      if (typeof text !== 'string') {
        unmatchedMergeEntries.add(entry);
        continue;
      }
      textBodies.push(encodeShortString(text, 'v2 text body'));
    }
  }
  const textEventsOffset = textBodies.length > 0 ? writer.offset : 0;
  if (textEventsOffset !== 0) {
    writer.writeUint16(textBodies.length);
    for (const body of textBodies) {
      writer.write(body);
    }
  }

  // Chord definitions (P3.3; tef-format-notes §18c): the v3 section is
  // REGENERATED from the model catalog (was: opaque span splice). The
  // aligned source records contribute name-field residue only (§18d);
  // pad/tail write the corpus-attested v3 values. Unaligned source
  // records carry + warn (IR-1: preserve, never lose silently).
  const chordDefEntries = grouped.get('v3-chord-definitions') ?? [];
  const v2ChordDefEntries = grouped.get('v2-chord-definition') ?? [];
  const consumedChordDefEntries = new Set<TefExtrasEntry>();
  let chordDefinitionsOffset = 0;
  let nonCanonicalChordPadCount = 0;
  const defensiveCarry = new Set<TefExtrasEntry>();

  if (chordCatalog.length > 0) {
    // Source record alignment: the v3 section span splits into records
    // when its structSize is the decoded 36; v2 per-record spans align
    // by index (import order = catalog order). Appended defs have no
    // source record (clean records).
    const v3SectionEntry = chordDefEntries[0];
    let v3SourceRecords: Uint8Array[] | null = null;
    const v3StructSize = v3SectionEntry?.detail?.structSize;
    const v3SourceCount = v3SectionEntry?.detail?.count;
    if (
      v3SectionEntry !== undefined &&
      v3StructSize === V3_CHORD_DEF_STRUCT_SIZE &&
      typeof v3SourceCount === 'number'
    ) {
      const sectionBytes = hexToBytes(v3SectionEntry.bytes);
      v3SourceRecords = [];
      for (let i = 0; i < v3SourceCount; i++) {
        v3SourceRecords.push(
          sectionBytes.subarray(
            4 + i * V3_CHORD_DEF_STRUCT_SIZE,
            4 + (i + 1) * V3_CHORD_DEF_STRUCT_SIZE,
          ),
        );
      }
    }

    chordDefinitionsOffset = writer.offset;
    writer.writeUint16(V3_CHORD_DEF_STRUCT_SIZE);
    writer.writeUint16(chordCatalog.length);
    chordCatalog.forEach((definition, index) => {
      let sourceRecord: Uint8Array | null = null;
      if (v3SourceRecords !== null && index < v3SourceRecords.length) {
        sourceRecord = v3SourceRecords[index];
      } else if (index < v2ChordDefEntries.length) {
        sourceRecord = hexToBytes(v2ChordDefEntries[index].bytes);
        consumedChordDefEntries.add(v2ChordDefEntries[index]);
      }
      if (sourceRecord !== null) {
        const sourcePad =
          sourceRecord[CHORD_DEF_FRET_FIELD_BYTES + CHORD_DEF_NAME_FIELD_BYTES];
        const sourcePad2 =
          sourceRecord[
            CHORD_DEF_FRET_FIELD_BYTES + CHORD_DEF_NAME_FIELD_BYTES + 1
          ];
        if (sourcePad !== 0x00 || sourcePad2 !== 0x01) {
          nonCanonicalChordPadCount += 1;
        }
      }
      writer.write(buildChordDefinitionRecord(definition, sourceRecord));
    });

    // Section-span bookkeeping: the v3 entry is consumed when its
    // records aligned (or when it simply had nothing to contribute);
    // an undecodable structSize alongside a model catalog is the
    // defensive case — regenerate canonically + carry the span + warn.
    if (v3SectionEntry !== undefined) {
      if (v3SourceRecords === null) {
        defensiveCarry.add(v3SectionEntry);
        warnings.push(
          `chord-definitions source span has structSize ${String(v3StructSize)} ` +
            `(not the decoded ${V3_CHORD_DEF_STRUCT_SIZE}) while the model ` +
            `carries a catalog — the canonical section was written and the ` +
            `source span is carried (IR-1)`,
        );
      }
      for (const duplicate of chordDefEntries.slice(1)) {
        defensiveCarry.add(duplicate);
      }
    }
    // v2 records the catalog could not align (hand-edited catalog
    // shorter than the source section): carry + warn.
    for (const entry of v2ChordDefEntries) {
      if (!consumedChordDefEntries.has(entry)) {
        defensiveCarry.add(entry);
      }
    }
  } else if (chordDefEntries.length > 0) {
    // No catalog (undecodable structSize, no appended defs): the old
    // verbatim splice keeps the source section lossless.
    chordDefinitionsOffset = writer.offset;
    writer.write(hexToBytes(chordDefEntries[0].bytes));
    for (const duplicate of chordDefEntries.slice(1)) {
      defensiveCarry.add(duplicate);
    }
  }
  if (v2ChordDefEntries.length > 0 && chordCatalog.length === 0) {
    // The model catalog vanished (hand-edited): every v2 record rides
    // the carry path — the section cannot be regenerated from nothing.
    for (const entry of v2ChordDefEntries) {
      defensiveCarry.add(entry);
    }
    warnings.push(
      `${v2ChordDefEntries.length} v2 chord definition(s) could not be ` +
        `migrated (the model carries no catalog) — carried hex-exact (IR-1)`,
    );
  }
  if (nonCanonicalChordPadCount > 0) {
    warnings.push(
      `${nonCanonicalChordPadCount} chord definition(s) carried ` +
        `non-canonical pad bytes — normalized to the corpus-attested v3 ` +
        `value 00 01 (tef-format-notes §18c/§18d)`,
    );
  }

  // Measures block.
  const measuresOffset = writer.offset;
  writer.writeUint16(4 + SIZE_OF_MEASURE);
  writer.writeUint16(measureCount);
  writer.writeZeros(4); // the skipped prefix (gt pattern: zeros)
  for (const measure of measures) {
    writer.write(
      Uint8Array.of(
        0, // flags
        0, // reserved
        measure.keyByte,
        MEASURE_RESERVED_BYTE_3,
        measure.denominator,
        measure.numerator,
        0,
        0,
      ),
    );
  }

  // Track blocks. v3-track-fields entries align with the document's
  // tracks by index when the counts agree (the unedited case), by name
  // otherwise; v2-track-fields likewise (percussion tracks never carry
  // that kind, so the model's track order aligns with the bag order).
  const tracksOffset = writer.offset;
  writer.writeUint16(TRACK_BLOCK_SIZE);
  writer.writeUint16(document.tracks.length);
  const v3TrackEntries = grouped.get('v3-track-fields') ?? [];
  const v2TrackEntries = grouped.get('v2-track-fields') ?? [];
  const trackNames = document.tracks.map((track) => track.name);
  const v3TrackFields = assignTrackFieldEntries(v3TrackEntries, trackNames);
  const v2TrackFields = assignTrackFieldEntries(v2TrackEntries, trackNames);
  // v3 track-fields entries are merge-strategy: an entry the name path
  // cannot place (a track deleted/renamed since import) must ride as
  // carry + warn — the kind check below covers v2, but v3 would
  // otherwise vanish (IR-1: preserve, never lose silently).
  const unmatchedTrackFieldEntries = new Set<TefExtrasEntry>(
    v3TrackFields.unmatched,
  );
  document.tracks.forEach((track, trackIndex) => {
    const v3SpanEntry = v3TrackFields.perTrack[trackIndex];
    const v2TrackEntry = v2TrackFields.perTrack[trackIndex];
    const v2Detail = v2TrackEntry?.detail;
    writer.write(
      buildTrackBlock(
        {
          track,
          trackIndex,
          v3Span:
            v3SpanEntry !== undefined ? hexToBytes(v3SpanEntry.bytes) : null,
          v2MidiInstrument:
            typeof v2Detail?.midiInstrument === 'number'
              ? v2Detail.midiInstrument
              : undefined,
          v2Pan: typeof v2Detail?.pan === 'number' ? v2Detail.pan : undefined,
          v2Volume:
            typeof v2Detail?.volume === 'number' ? v2Detail.volume : undefined,
        },
        warnings,
      ),
    );
  });

  // Print metadata: A merge (footer + page headers verbatim) or the
  // canonical minimal pattern (empty footer + zero page headers). An
  // EMPTY footer span is the canonical case (a re-import of a
  // zero-length footer must re-export identically — the reserved byte
  // follows the corpus pattern only when there is footer content).
  const printOffset = writer.offset;
  const footerEntries = grouped.get('v3-print-footer') ?? [];
  const footerSpan =
    footerEntries.length > 0 ? hexToBytes(footerEntries[0].bytes) : null;
  for (const duplicate of footerEntries.slice(1)) {
    defensiveCarry.add(duplicate);
  }
  const hasFooterContent = footerSpan !== null && footerSpan.byteLength > 0;
  if (hasFooterContent && footerSpan !== null) {
    if (footerSpan.byteLength > 0xff) {
      throw new TefSerializeError(
        `print footer is ${footerSpan.byteLength} bytes — the footer- ` +
          `length field is a single byte (max 255); a wrapped length ` +
          `would write a footer the file cannot re-import`,
      );
    }
    writer.write(Uint8Array.of(footerSpan.byteLength, 1));
    writer.write(footerSpan);
  } else {
    writer.write(Uint8Array.of(0, 0));
  }
  for (const kind of ['v3-page-header-1', 'v3-page-header-2']) {
    const headerEntries = grouped.get(kind) ?? [];
    if (headerEntries.length > 0) {
      writer.write(hexToBytes(headerEntries[0].bytes));
      for (const duplicate of headerEntries.slice(1)) {
        defensiveCarry.add(duplicate);
      }
    } else {
      writer.writeZeros(128);
    }
  }

  // Reading list: uniform entry size required (the parser reads one
  // size for all entries); divergent sizes carry + warn.
  const readingListEntries = grouped.get('v3-reading-list-entry') ?? [];
  const readingListSizes = new Set(
    readingListEntries.map((entry) => entry.byteLength),
  );
  const readingListWritable =
    readingListEntries.length > 0 && readingListSizes.size === 1;
  if (readingListEntries.length > 0 && !readingListWritable) {
    for (const entry of readingListEntries) {
      defensiveCarry.add(entry);
    }
    warnings.push(
      'reading-list entries have divergent sizes — the v3 layout reads one ' +
        'entry size for the whole section; the entries are carried instead',
    );
  }
  const readingListOffset = readingListWritable ? writer.offset : 0;
  if (readingListWritable) {
    writer.writeUint16(readingListEntries[0].byteLength);
    writer.writeUint16(readingListEntries.length);
    for (const entry of readingListEntries) {
      writer.write(hexToBytes(entry.bytes));
    }
  }

  // Component records + footer.
  const componentsOffset = writer.offset;
  for (const record of componentStream) {
    writer.write(record);
  }

  // ---- Header patch ----
  const header = writer.finish();

  // Preamble: source residual merged (BPM from the model), else gt pattern.
  const preambleEntry = (grouped.get('v3-preamble') ?? [])[0];
  if (
    preambleEntry !== undefined &&
    preambleEntry.byteLength === PREAMBLE_SIZE
  ) {
    header.set(hexToBytes(preambleEntry.bytes), 0);
  } else {
    if (preambleEntry !== undefined) {
      warnings.push(
        'v3-preamble span has an unexpected length — canonical preamble written',
      );
    }
    header[0] = 0x00;
    header[1] = 0x00;
    header[2] = 0x05;
    header[3] = 0x03; // major version
    header[4] = 0xa1;
    header[5] = 0x00;
    header[28] = PREAMBLE_MARKER_BYTE_28;
    header[29] = PREAMBLE_MARKER_BYTE_29;
  }
  header[6] = initialBpm & 0xff;
  header[7] = (initialBpm >> 8) & 0xff;

  // Magic + component-array offset.
  for (let i = 0; i < MAGIC.length; i++) {
    header[56 + i] = MAGIC.charCodeAt(i);
  }
  writeU32LE(header, 60, componentsOffset);

  // Section-offset table (20 LE32 slots; 0 = absent). The five
  // metadata slots derive from the NAMED fields (see stringOffset).
  const sectionSlots: number[] = [
    stringOffset('title'), // @64 textFieldsStart (= the title: first string)
    stringOffset('author'), // @68
    stringOffset('comments'), // @72
    stringOffset('notes'), // @76
    stringOffset('lyrics'), // @80
    textEventsOffset, // @84
    chordDefinitionsOffset, // @88
    measuresOffset, // @92
    tracksOffset, // @96
    printOffset, // @100
    0,
    0,
    0,
    0,
    0,
    0, // @104..124 (unattributed, zero in corpus)
    readingListOffset, // @128
    metadata.url !== undefined ? stringOffset('url') : 0, // @132
    0, // @136
    metadata.copyright !== undefined ? stringOffset('copyright') : 0, // @140
  ];
  sectionSlots.forEach((value, index) => {
    writeU32LE(header, 64 + index * 4, value);
  });

  // Header residual: source span verbatim (constants validated on
  // import), else the canonical pattern.
  const residualEntry = (grouped.get('v3-header-residual') ?? [])[0];
  if (
    residualEntry !== undefined &&
    residualEntry.byteLength === HEADER_SIZE - 144
  ) {
    header.set(hexToBytes(residualEntry.bytes), 144);
  } else {
    if (residualEntry !== undefined) {
      warnings.push(
        'v3-header-residual span has an unexpected length — canonical header residual written',
      );
    }
    header.fill(0, 144, HEADER_SIZE);
    header[202] = 4;
    header[203] = 0;
    header[204] = 4;
    header[205] = 0x0a;
    header[230] = HEADER_RESIDUAL_FIELD_230 & 0xff;
    header[231] = (HEADER_RESIDUAL_FIELD_230 >> 8) & 0xff;
  }

  // ---- Carry pass (bag order; deterministic) ----
  for (const entry of extras) {
    const strategy = strategyForKind(entry.kind);
    if (strategy === 'merge' && matchedSpans.has(entry)) {
      continue; // consumed by a record merge
    }
    if (consumedChordDefEntries.has(entry)) {
      continue; // consumed by the regenerated chord-defs section (§18c)
    }
    if (consumedTextPositionEntries.has(entry)) {
      continue; // consumed by the regenerated 0x39 anchor set (§22)
    }
    if (COMPONENT_SPAN_KINDS.has(entry.kind) && !invalidSplices.has(entry)) {
      continue; // in the component stream
    }
    if (
      strategy === 'carry' ||
      unmatchedMergeEntries.has(entry) ||
      invalidSplices.has(entry) ||
      defensiveCarry.has(entry) ||
      unmatchedTrackFieldEntries.has(entry) ||
      entry.kind === 'v2-track-fields' || // migrated fields + carried remainder
      (entry.kind === 'v2-notes-blob' && !notesBlobMigrated)
    ) {
      carriedExtras.push(entry);
    }
    // 'regenerate' (section table) and the consumed section kinds
    // (text bodies, chord defs, print, reading list, preamble, residual,
    // migrated notes blob, v2 texts — the P5.12 §21 reconciliation
    // consumes the bag's text entries when the model owns the section)
    // are not carried.
  }

  // ---- P5.11: model-created repeat markers ride the carry channel ----
  // Neither TEF family has an ATTRIBUTED native repeat token (v2's
  // repeats section is a run of 2-byte UNATTRIBUTED records, v3 has no
  // counterpart — §16b clean-room rule: do not invent), so the markers
  // the app created cannot be written into the file. They ride the
  // extras channel hex-exact instead (the §18c pattern): one synthetic
  // entry per marker, canonical 4-byte encoding [kind][measureIndex
  // LE16][count] (kind 0x01 = start / 0x02 = end; count = the end
  // marker's effective pass count — bounded 1..255 at every entry
  // boundary (validate.ts, createSetRepeatsCommand, the store action)
  // so the LE8 byte never truncates; 0x00 on starts), sorted
  // deterministically. byteOffset 0: there is NO source offset — the
  // entry documents model-created data, not a source span. The
  // carryCounts report below turns these into the migration warning.
  if (document.repeats !== undefined && document.repeats.length > 0) {
    // Deterministic carry order: the SAME canonical comparator the
    // pairing walk and the store's marker sort use (repeats.ts
    // compareRepeatMarkers — measure index, then kind with START
    // first; one truth, no drift).
    const sortedRepeats = [...document.repeats].sort(compareRepeatMarkers);
    for (const marker of sortedRepeats) {
      const count =
        marker.kind === 'end' ? (marker.count ?? DEFAULT_REPEAT_COUNT) : 0;
      // Carry-site honesty (P5.11 review round): the encoding is
      // LE16 measure + 1-byte count; the validate/command/store
      // boundaries bound both, but an encoder that truncates
      // silently is a lie waiting for a path that bypasses them.
      if (marker.measureIndex > 0xffff || count > MAX_REPEAT_COUNT) {
        throw new TefSerializeError(
          `repeat marker out of carry range (measure ${marker.measureIndex}, count ${count})`,
        );
      }
      const bytes = new Uint8Array(4);
      bytes[0] = marker.kind === 'start' ? 0x01 : 0x02;
      bytes[1] = marker.measureIndex & 0xff;
      bytes[2] = (marker.measureIndex >> 8) & 0xff;
      bytes[3] = count & 0xff;
      carriedExtras.push({
        kind: 'model-repeat',
        byteOffset: 0,
        byteLength: bytes.byteLength,
        bytes: Array.from(bytes, (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join(''),
        region: 'model repeats (app-created)',
        detail: {
          measureIndex: marker.measureIndex,
          kind: marker.kind,
          count,
        },
        comment:
          'Model-created repeat marker (P5.11) — no TEF slot exists ' +
          '(clean-room rule); canonical encoding [kind][measureIndex ' +
          'LE16][count]. The document model is the native home.',
      });
    }
  }

  // ---- Migration report ----
  if (clampedNoteTotal > 0) {
    warnings.push(
      `${clampedNoteTotal} note(s) were clamped to the end of their ` +
        `measure: the source voices overlap and the position-free model ` +
        `cannot carry the overlap (order is preserved; tef-format-notes ` +
        `§16)`,
    );
  }
  if (droppedNoteCount > 0) {
    warnings.push(
      `${droppedNoteCount} note(s) with frets outside 0..${MAX_V3_FRET} ` +
        `were not written (the v3 type byte cannot encode them); their ` +
        `original bytes ride the carried v2-note-flags extras`,
    );
  }
  if (document.texts !== undefined && consumedTextEntryCount > 0) {
    warnings.push(
      `consumed ${consumedTextEntryCount} source text entr${consumedTextEntryCount === 1 ? 'y' : 'ies'} ` +
        `into the document model's text section (P5.12): the v3 text-events ` +
        `bodies regenerate from document.texts — the model is the single ` +
        `source of truth, the carry spans do not ride alongside (no double ` +
        `carry, tef-format-notes §21)`,
    );
  }
  if (consumedTextEventCount > 0) {
    warnings.push(
      `consumed ${consumedTextEventCount} source 0x39 text-event component(s) ` +
        `into the regenerated anchor set (P5.12 §22): the model owns the ` +
        `positions — the stale spans do not ride alongside (no double carry)`,
    );
  }
  if (regeneratedTextEventCount > 0) {
    warnings.push(
      `regenerated ${regeneratedTextEventCount} 0x39 text-event component(s) ` +
        `from the document model's text anchors (§22: the positions were ` +
        `recovered from the source file's text-position components)`,
    );
  }
  if (skippedTextAnchorCount > 0) {
    warnings.push(
      `skipped ${skippedTextAnchorCount} text anchor(s): the anchored measure ` +
        `is past the export's measure list (corrupt document — validate.ts ` +
        `flags the shape at the boundary)`,
    );
  }
  if (document.texts === undefined && v2Texts.length > 0) {
    warnings.push(
      `migrated ${v2Texts.length} v2 text entries into the v3 text-events ` +
        `section (v2 text carries no position — the bodies are unreferenced)`,
    );
  }
  // The §16b DROP decision for v2 time-signature-change stands (the
  // model's timeSignatures carry the data — re-emitting would
  // double-report), but the drop must be REPORTED, not silent.
  const droppedTimeSignatureChanges =
    grouped.get('v2-time-signature-change')?.length ?? 0;
  if (droppedTimeSignatureChanges > 0) {
    warnings.push(
      `${droppedTimeSignatureChanges} v2 time-signature-change ` +
        `component(s) are not re-emitted: the document's timeSignatures ` +
        `carry them (the tef-format-notes §16b drop decision — ` +
        `re-emitting would double-report)`,
    );
  }
  const carryCounts = new Map<string, number>();
  for (const entry of carriedExtras) {
    carryCounts.set(entry.kind, (carryCounts.get(entry.kind) ?? 0) + 1);
  }
  for (const [kind, count] of carryCounts) {
    const note = CARRY_KIND_NOTE[kind] ?? 'no v3 counterpart identified';
    warnings.push(`carried ${count} ${kind} span(s): ${note}`);
  }

  if (bendMagnitudeNoteCount > 0) {
    warnings.push(
      `exported ${bendMagnitudeNoteCount} bend/release note(s) ` +
        `direction-only: TEF component records carry no bend magnitude ` +
        `(tef-format-notes.md §15f — b2 is zero corpus-wide); the §11 ` +
        `magnitude stays in the document model and re-imports ` +
        `direction-only`,
    );
  }

  return Object.freeze({
    bytes: header,
    serializerVersion: TEF_V3_SERIALIZER_VERSION,
    warnings: Object.freeze(warnings),
    carriedExtras: Object.freeze(carriedExtras),
  });
}
