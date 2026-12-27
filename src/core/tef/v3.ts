/**
 * Family A ("tbed"/"debt" magic — TEF v3) parser (P2.6).
 *
 * Layout per specs/tef-format-notes.md §2/§10/§12 (byte-level truth,
 * owner-verified) — clean-room implementation, no code from the
 * reference parsers (06 retro clean-room decision 2026-12-20):
 *
 *   0..55    binary preamble (partially decoded; residual → extras)
 *   56..59   magic: `tbed` or legacy `debt` (both tolerated, IR-1)
 *   60..63   LE32 component-array offset
 *   64..143  LE32 section-offset table (decoded below)
 *   202..205 constants: LE16 4 + `04 0a`
 *   256..    metadata strings, text events, chord definitions, measures
 *            block, track blocks, print metadata, reading list, then the
 *            12-byte component records terminated by LE32 -1.
 *
 * The two `debt` files are structurally identical TEF v3 (notes §12/§13:
 * they open in TablEdit v3.05 a1 with no repair prompts); the magic is
 * accepted as-is — no in-memory patching, no mutation of the source
 * (IR-4). Export target stays `tbed` (P2.7).
 */

import type {
  ChordDefinition,
  ChordEvent,
  KeySignature,
  Note,
  TempoEvent,
  TextSection,
  TimeSignature,
} from '../model/types';
import type { DynamicsCode, NoteEffectType } from '../model/duration';
import { fromTefDurationClass } from '../model/duration';
import { resolveTrackInstrument, type ResolvedInstrument } from './instrument';
import {
  EFFECT1_MODEL_MAP,
  EFFECT2_MODEL_MAP,
  EFFECT3_MODEL_MAP,
  V3_COMPONENT_KINDS,
  V3_NON_NOTE_COMPONENT_TYPES,
  keySignatureByteToName,
} from './tables';
import {
  decodeV3Position,
  positionsPerMeasure,
  slotsPerMeasure,
  splitStringAcrossTracks,
} from './position';
import {
  V3_CHORD_DEF_STRUCT_SIZE,
  decodeChordDefinitionRecord,
} from './chord-record';
import { decodeTefString } from './encoding';
import { ExtrasCollector } from './extras';
import { TefByteReader } from './byte-reader';
import type { DecodedNotePlacement, DecodedTrack } from './document-builder';
import { TefFormatError } from './types';

/** Header size in bytes (notes §12: 256-byte file header). */
const HEADER_SIZE = 256;
/** Preamble = the bytes before the magic (notes §2 item 1). */
const PREAMBLE_SIZE = 56;
/** Section-table entry offsets (notes §12) that drive seeks — passed to
 *  TefByteReader.seek so a corrupt entry reports ITSELF as the offending
 *  byte, not the phantom target it points at (IR-3). */
const TEXT_EVENTS_TABLE_OFFSET = 84;
const CHORD_DEFINITIONS_TABLE_OFFSET = 88;
const READING_LIST_TABLE_OFFSET = 128;

export interface FamilyAMetadata {
  readonly title: string;
  readonly author: string;
  readonly comments: string;
  readonly notes: string;
  readonly url?: string;
  readonly copyright?: string;
  readonly lyrics?: string;
  readonly initialBpm: number;
  readonly usedUtf8: boolean;
}

export interface FamilyAParseOutput {
  readonly metadata: FamilyAMetadata;
  readonly tempo: readonly TempoEvent[];
  readonly timeSignatures: readonly TimeSignature[];
  readonly keySignatures?: readonly KeySignature[];
  /** Chord events decoded from 0x35 components referencing NAMED defs
   *  with zero tails (P3.3; tef-format-notes §18a/§18c). */
  readonly chords: readonly ChordEvent[];
  /** The chord-defs catalog (P3.3); absent when the section is absent
   *  or its structSize is not the decoded 36 (then the span rides
   *  extras only — IR-1). */
  readonly chordDefinitions?: readonly ChordDefinition[];
  /** The text-event bodies decoded from the text-events section
   *  (P5.12; tef-format-notes §21, AMENDED by §22): the bodies are the
   *  content; their POSITIONS ride the 0x39 components, which decode
   *  into the model anchors (§22 — ONE entry per reference, then the
   *  unreferenced bodies unpositioned) while the component spans keep
   *  riding the extras bag as the source record. Empty bodies are legal
   *  corpus data
   *  (Blackberry Blossom) and ride losslessly. */
  readonly texts?: readonly TextSection[];
  readonly tracks: readonly DecodedTrack[];
  readonly warnings: readonly string[];
}

interface V3MeasureInfo {
  numerator: number;
  denominator: number;
  keyByte: number;
}

/** LE16 length INCLUDING terminator; reading stops at the first NUL
 *  without skipping the rest of the declared length (the reference
 *  reader's quirk — faithfully replicated; it is writer behavior). */
function readShortString(reader: TefByteReader): Uint8Array {
  const length = reader.readUint16();
  const collected: number[] = [];
  for (let i = 0; i < length; i++) {
    const byte = reader.readByte();
    if (byte === 0) {
      break;
    }
    collected.push(byte);
  }
  return Uint8Array.from(collected);
}

function readU32LE(source: Uint8Array, offset: number): number {
  return (
    (source[offset] |
      (source[offset + 1] << 8) |
      (source[offset + 2] << 16) |
      (source[offset + 3] << 24)) >>>
    0
  );
}

function validateTimeSignature(
  numerator: number,
  denominator: number,
  measure: number,
  byteOffset: number,
): void {
  const powerOfTwo =
    denominator >= 2 &&
    denominator <= 64 &&
    (denominator & (denominator - 1)) === 0;
  if (!powerOfTwo) {
    throw new TefFormatError(
      `measure ${measure}: time-signature denominator ${denominator} is not a power of two in 2..64`,
      byteOffset,
      `measures block, measure ${measure}`,
    );
  }
  if (numerator < 1 || numerator > 64) {
    throw new TefFormatError(
      `measure ${measure}: time-signature numerator ${numerator} out of range 1..64`,
      byteOffset,
      `measures block, measure ${measure}`,
    );
  }
}

interface NoteDecode {
  /** Note fields minus `string` (the caller maps the file-convention
   *  string index to the model internal index — Note fields are
   *  readonly, so the final note is built once, complete). */
  fields: Pick<Note, 'fret' | 'duration' | 'dynamics' | 'effect' | 'tie'>;
  unmodeled?: {
    typeBit5: boolean;
    graceNote: boolean;
    pitchShifted: boolean;
    attributesHighBits: number;
    b2: number;
    b4: number;
    b5: number;
    b6ExtraBits: number;
    unknownEffects: string[];
    tieBitAnomaly: boolean;
  };
}

function decodeNoteRecord(
  record: Uint8Array,
  byteOffset: number,
  region: string,
): NoteDecode {
  // record payload after location+type: [b0][b1][b2][b3][b4][b5][b6]
  const type = record[0];
  const fret = (type & 0x1f) - 1;
  const graceNote = (type & 0x40) !== 0;
  const pitchShifted = (type & 0x80) !== 0;
  const typeBit5 = (type & 0x20) !== 0;

  const b0 = record[1];
  const durationCode = b0 & 0x1f;
  // Bits 5-7 of a byte are structurally 0..7 (the model's DynamicsCode
  // range) — the cast is exact, not a hope.
  const dynamics = ((b0 >> 5) & 0x07) as DynamicsCode;
  const duration = fromTefDurationClass(durationCode);
  if (duration === undefined) {
    throw new TefFormatError(
      `unknown duration class ${durationCode} in component record`,
      byteOffset + 5,
      region,
    );
  }

  const b1 = record[2];
  const effect1Code = b1 & 0x0f;
  const attributes = (b1 >> 4) & 0x03;
  const alterations = (b1 >> 6) & 0x03;

  const b2 = record[3];
  const b3 = record[4];
  const effect2Code = b3 & 0x0f;
  const effect3Code = (b3 >> 4) & 0x0f;

  const b4 = record[5];
  const b5 = record[6];

  const b6 = record[7];
  const tieFlag = (b6 & 0x20) !== 0;
  const tieDirectionBit = (b6 & 0x02) !== 0;
  // PROVISIONAL mapping (no corpus ties exist; tef-format-notes.md §15
  // residual): tie "upward" (bit5 set, bit1 clear) reads as STARTING a
  // tie forward, "downward" (bit5 set, bit1 set) as STOPPING one. The
  // reference collapses both into a single tied flag, so nothing in the
  // reference corpus pins direction semantics — owner verification via
  // a tied-note fixture is the pin path.
  const tie = tieFlag
    ? { starts: !tieDirectionBit, stops: tieDirectionBit }
    : undefined;
  const tieBitAnomaly = !tieFlag && tieDirectionBit;

  // Effect attribution: the model carries ONE effect per note; the first
  // non-zero of effect1/effect2/effect3 wins, the rest ride the extras
  // bag (priority documented in the P2.6 report). Bend magnitude is NOT
  // in the component record (b2 is zero across the corpus; the reference
  // maps effect1=Bend to a fixed curve) — `value` stays unset (notes
  // §15 residual; §11 vocabulary awaits P3.2 owner ground truth).
  const unattributedEffects: string[] = [];
  let effect: Note['effect'];
  const effectSlots: readonly [
    code: number,
    slot: number,
    map: Readonly<Record<number, NoteEffectType>>,
  ][] = [
    [effect1Code, 1, EFFECT1_MODEL_MAP],
    [effect2Code, 2, EFFECT2_MODEL_MAP],
    [effect3Code, 3, EFFECT3_MODEL_MAP],
  ];
  for (const [code, slot, map] of effectSlots) {
    if (code === 0) {
      continue;
    }
    const mapped = map[code];
    if (mapped !== undefined && effect === undefined) {
      effect = { type: mapped };
    } else {
      unattributedEffects.push(`effect${slot}=${code}`);
    }
  }

  // b6 bits outside the tie decode: 0 (move direction), 2 (no stem),
  // 3 (excluded from beaming), 4 (move flag), 6 (ottava).
  const b6ExtraBits = b6 & 0x5d;

  const unmodeledNeeded =
    typeBit5 ||
    graceNote ||
    pitchShifted ||
    attributes !== 0 ||
    alterations !== 0 ||
    b2 !== 0 ||
    b4 !== 0 ||
    b5 !== 0 ||
    b6ExtraBits !== 0 ||
    tieBitAnomaly ||
    unattributedEffects.length > 0;

  const note: Note = {
    string: 0, // replaced by the caller with the mapped internal index
    fret,
    duration,
    dynamics,
    ...(effect !== undefined ? { effect } : {}),
    ...(tie !== undefined ? { tie } : {}),
  };

  return {
    fields: note,
    unmodeled: unmodeledNeeded
      ? {
          typeBit5,
          graceNote,
          pitchShifted,
          attributesHighBits: b1 >> 4,
          b2,
          b4,
          b5,
          b6ExtraBits,
          unknownEffects: unattributedEffects,
          tieBitAnomaly,
        }
      : undefined,
  };
}

export function parseFamilyA(
  source: Uint8Array,
  extras: ExtrasCollector,
): FamilyAParseOutput {
  const reader = new TefByteReader(source, 'Family A header');
  const warnings: string[] = [];
  let usedUtf8 = true;
  // P3.3 chord decode (tef-format-notes §18): the catalog is decoded
  // with the section; components decode into events when their def is
  // named and their tail bytes are zero (§18a/§18c).
  const chordEvents: ChordEvent[] = [];
  let chordDefinitions: ChordDefinition[] | undefined;

  if (source.byteLength < HEADER_SIZE) {
    throw new TefFormatError(
      `file is ${source.byteLength} bytes — too short for the Family A 256-byte header`,
      source.byteLength,
      'Family A header',
    );
  }

  // ---- Header validation (notes §2/§12) ----
  const majorVersion = source[3];
  if (majorVersion !== 3) {
    throw new TefFormatError(
      `Family A magic present but major version byte is ${majorVersion}, expected 3`,
      3,
      'Family A header',
    );
  }
  for (let i = 16; i < 24; i++) {
    if (source[i] !== 0) {
      throw new TefFormatError(
        `header bytes 16-23 must be zero, found 0x${source[i].toString(16)} at offset ${i}`,
        i,
        'Family A header',
      );
    }
  }
  if (source[202] !== 4 || source[203] !== 0) {
    throw new TefFormatError(
      `header constant at offset 202 is ${source[202]}, expected LE16 4`,
      202,
      'Family A header',
    );
  }
  if (source[204] !== 4 || source[205] !== 0x0a) {
    throw new TefFormatError(
      `header constants at offset 204-205 are 0x${source[204].toString(16)} 0x${source[205].toString(16)}, expected 04 0a`,
      204,
      'Family A header',
    );
  }
  const initialBpm = source[6] | (source[7] << 8);
  if (initialBpm <= 0) {
    throw new TefFormatError(
      `initial BPM at offset 6 is ${initialBpm}, expected > 0`,
      6,
      'Family A header',
    );
  }

  const componentArrayOffset = readU32LE(source, 60);
  const textEventsOffset = readU32LE(source, TEXT_EVENTS_TABLE_OFFSET);
  const chordsOffset = readU32LE(source, CHORD_DEFINITIONS_TABLE_OFFSET);
  const readingListOffset = readU32LE(source, READING_LIST_TABLE_OFFSET);
  const urlOffset = readU32LE(source, 132);
  const copyrightOffset = readU32LE(source, 140);

  // ---- Preamble residual (0..56): decode what is decodeable, bag the
  // rest. The varying head bytes keep unattributed semantics (notes §2
  // residual) — recorded, not invented.
  extras.add('v3-preamble', 0, source.subarray(0, PREAMBLE_SIZE), {
    region: 'Family A preamble',
    detail: {
      versionByte3: majorVersion,
      initialBpm,
      toneChorus: source[8] | (source[9] << 8),
      toneReverb: source[10] | (source[11] << 8),
      markerAt28: `0x${source[28].toString(16)} 0x${source[29].toString(16)}`,
    },
    comment:
      'Bytes 0-56 minus the decoded fields (version@3, BPM@6-7, chorus@8-9, ' +
      'reverb@10-11, zeros@16-23, the 01 03 marker@28-29) vary per file with ' +
      'unattributed semantics (notes §2 residual). The "track/offset table" ' +
      'candidate is rejected: the @64 LE32 table is the section-offset table ' +
      '(decoded separately below). Preserved losslessly — do not invent ' +
      'semantics.',
  });

  // ---- Section-offset table (64..144) ----
  // Corpus-verified 2026-12-21 (WhenTheRoll): the five slots @64..80
  // ARE the five metadata strings in write order — @64 doubles as
  // textFieldsStart (the title is the first string, always at 256).
  // (The pre-review labels were off by one slot: 68:'titleString'.)
  const sectionLabels: Record<number, string> = {
    64: 'titleString',
    68: 'authorString',
    72: 'commentsString',
    76: 'notesString',
    80: 'lyricsString',
    84: 'textEvents',
    88: 'chordDefinitions',
    92: 'measuresBlock',
    96: 'tracksBlock',
    100: 'printMetadata',
    128: 'readingList',
    132: 'url',
    140: 'copyright',
  };
  const sectionTableDetail: Record<string, number> = {};
  for (let offset = 64; offset < 144; offset += 4) {
    const value = readU32LE(source, offset);
    if (value !== 0) {
      sectionTableDetail[sectionLabels[offset] ?? `u32@${offset}`] = value;
    }
  }
  extras.add('v3-section-table', 64, source.subarray(64, 144), {
    region: 'Family A header',
    detail: sectionTableDetail,
    comment:
      'LE32 section-offset table (notes §12): @64..80 point at the five ' +
      'metadata strings when url/copyright are absent, @84 text events, ' +
      '@88 chord definitions, @92 measures, @96 tracks, @100 print ' +
      'metadata, @128 reading list, @132 url, @140 copyright (0 = absent). ' +
      'The parser reads sections sequentially (reference-proven order) and ' +
      'uses this table as a cross-check.',
  });
  extras.add('v3-header-residual', 144, source.subarray(144, HEADER_SIZE), {
    region: 'Family A header',
    comment:
      'Header bytes 144..255: reserved/zero in the corpus apart from the ' +
      'validated constants at 202-205 (LE16 4 + 04 0a) and the section ' +
      'table above. Preserved losslessly.',
  });

  reader.seek(HEADER_SIZE, 'Family A metadata strings');

  // ---- Metadata strings (order + presence per notes §12) ----
  const titleRaw = readShortString(reader);
  const title = decodeTefString(titleRaw);
  usedUtf8 = usedUtf8 && title.usedUtf8;
  const author = decodeTefString(readShortString(reader));
  usedUtf8 = usedUtf8 && author.usedUtf8;
  const comments = decodeTefString(readShortString(reader));
  usedUtf8 = usedUtf8 && comments.usedUtf8;
  const notes = decodeTefString(readShortString(reader));
  usedUtf8 = usedUtf8 && notes.usedUtf8;

  let url: string | undefined;
  if (urlOffset !== 0) {
    url = decodeTefString(readShortString(reader)).text;
  }
  let copyright: string | undefined;
  if (copyrightOffset !== 0) {
    copyright = decodeTefString(readShortString(reader)).text;
  }
  const lyrics = decodeTefString(readShortString(reader));
  usedUtf8 = usedUtf8 && lyrics.usedUtf8;

  // ---- Text events section ----
  // P5.12 (§21), AMENDED by §22: the bodies ALSO populate the model
  // (document.texts); their positions ride the 0x39 components, which
  // decode into the model anchors (§22) and keep riding the bag as the
  // source record. The raw spans keep riding the bag (the source
  // record); the serializer consumes them when the model owns the
  // section (no double carry).
  const textSections: TextSection[] = [];
  if (textEventsOffset !== 0) {
    reader.seek(textEventsOffset, 'text events', TEXT_EVENTS_TABLE_OFFSET);
    const count = reader.readUint16();
    for (let i = 0; i < count; i++) {
      const start = reader.position;
      const text = decodeTefString(readShortString(reader));
      usedUtf8 = usedUtf8 && text.usedUtf8;
      textSections.push({ text: text.text });
      extras.add(
        'v3-text-event-body',
        start,
        source.subarray(start, reader.position),
        {
          region: `text events, index ${i}`,
          detail: { index: i, text: text.text },
          comment:
            'Text-event bodies referenced by 0x39 components (section markers ' +
            '"Verse- G", chord-like symbols). P5.12 (§21), AMENDED by §22: ' +
            'the decoded body populates document.texts and the 0x39 ' +
            'position components decode into the model anchors; this span ' +
            'is the source record, consumed by the serializer when the ' +
            'model owns the section (no double carry).',
        },
      );
    }
  }

  // ---- Chord definitions ----
  if (chordsOffset !== 0) {
    reader.seek(
      chordsOffset,
      'chord definitions',
      CHORD_DEFINITIONS_TABLE_OFFSET,
    );
    const start = reader.position;
    const structSize = reader.readUint16();
    const count = reader.readUint16();
    const spanEnd = reader.position + structSize * count;
    if (spanEnd > source.byteLength) {
      throw new TefFormatError(
        `chord-definitions section overruns the file (need ${spanEnd} bytes, have ${source.byteLength})`,
        reader.position,
        'chord definitions',
      );
    }
    extras.add('v3-chord-definitions', start, source.subarray(start, spanEnd), {
      region: 'chord definitions',
      detail: { structSize, count },
      comment:
        'Chord diagram definitions section span. The record layout IS decoded ' +
        'when structSize is 36 (P3.3, tef-format-notes §18a) — the catalog ' +
        "rides the model; this span stays as the serializer's trailing-byte " +
        'merge source (§18c). Undecodable structSizes ride this span only ' +
        '(IR-1).',
    });
    if (structSize === V3_CHORD_DEF_STRUCT_SIZE) {
      // Corpus-attested record layout (§18a): 14-byte fret string +
      // 16-byte name + `00 01` pad + 4-byte zero tail = 36.
      const definitions: ChordDefinition[] = [];
      for (let i = 0; i < count; i++) {
        const record = source.subarray(
          start + 4 + i * structSize,
          start + 4 + (i + 1) * structSize,
        );
        const decoded = decodeChordDefinitionRecord(record);
        usedUtf8 = usedUtf8 && decoded.usedUtf8;
        definitions.push(decoded.definition);
      }
      chordDefinitions = definitions;
    } else {
      warnings.push(
        `chord-definitions structSize ${structSize} is not the decoded ` +
          `${V3_CHORD_DEF_STRUCT_SIZE} — the section is preserved losslessly ` +
          `but NOT decoded into the model (IR-1)`,
      );
    }
    reader.skip(structSize * count);
  }

  // ---- Measures block ----
  reader.enterRegion('measures block');
  const measuresStart = reader.position;
  const measuresBlockTotal = reader.readUint16();
  const measureCount = reader.readUint16();
  reader.skip(4);
  const sizeOfMeasure = measuresBlockTotal - 4;
  if (sizeOfMeasure < 8) {
    throw new TefFormatError(
      `measures block declares per-measure size ${sizeOfMeasure}, smaller than the known 8-byte layout`,
      measuresStart,
      'measures block',
    );
  }
  if (measureCount === 0) {
    throw new TefFormatError(
      'measures block declares 0 measures — a TEF song needs at least one',
      measuresStart,
      'measures block',
    );
  }
  const measures: V3MeasureInfo[] = [];
  for (let m = 0; m < measureCount; m++) {
    const blockStart = reader.position;
    reader.readByte(); // flags
    reader.readByte(); // reserved
    const keyRaw = reader.readByte();
    const keyByte = keyRaw > 127 ? keyRaw - 256 : keyRaw; // signed: + sharps, - flats
    reader.readByte(); // reserved (0x30/0x40 in corpus)
    const denominator = reader.readByte();
    const numerator = reader.readByte();
    validateTimeSignature(numerator, denominator, m, blockStart);
    reader.skip(sizeOfMeasure - 6);
    measures.push({ numerator, denominator, keyByte });
  }
  reader.leaveRegion();

  // Time-signature events: consecutive equal runs collapse (03 v0.25:
  // document-level change list; the layout engine computes the effective
  // per-measure value).
  const timeSignatures: TimeSignature[] = [];
  for (let m = 0; m < measures.length; m++) {
    const prev = m > 0 ? measures[m - 1] : undefined;
    if (
      prev === undefined ||
      prev.numerator !== measures[m].numerator ||
      prev.denominator !== measures[m].denominator
    ) {
      timeSignatures.push({
        measureIndex: m,
        numerator: measures[m].numerator,
        denominator: measures[m].denominator,
      });
    }
  }

  // Key-signature events: runs of equal NON-zero key bytes (0 = no key —
  // never fabricate a "C" event; 03 FR-3.1.2). The corpus is all-zero;
  // the decode exists for files that do carry keys.
  const keySignatureRuns: KeySignature[] = [];
  {
    let i = 0;
    while (i < measures.length) {
      const keyByte = measures[i].keyByte;
      if (keyByte === 0) {
        i++;
        continue;
      }
      const name = keySignatureByteToName(keyByte);
      if (name === undefined) {
        throw new TefFormatError(
          `measure ${i}: key-signature byte ${keyByte} out of range (-7..-1, 1..7)`,
          measuresStart + 10 + i * sizeOfMeasure,
          `measures block, measure ${i}`,
        );
      }
      let j = i + 1;
      while (j < measures.length && measures[j].keyByte === keyByte) {
        j++;
      }
      keySignatureRuns.push({ measureIndex: i, key: name });
      i = j;
    }
  }

  // ---- Track blocks ----
  reader.enterRegion('track blocks');
  const maxTrackSize = reader.readUint16();
  const trackCount = reader.readUint16();
  if (maxTrackSize < 33) {
    throw new TefFormatError(
      `track blocks declare maxTrackSize ${maxTrackSize}, smaller than the known 33-byte prefix`,
      reader.position,
      'track blocks',
    );
  }
  interface RawTrack {
    stringCount: number;
    capo: number;
    name: string;
    tuningBytes: number[];
  }
  const rawTracks: RawTrack[] = [];
  for (let t = 0; t < trackCount; t++) {
    const blockStart = reader.position;
    reader.enterRegion(`track ${t}`);
    const block = source.subarray(blockStart, blockStart + maxTrackSize);
    const stringCount = block[0];
    const capo = block[12];
    const tuningBytes = Array.from(block.subarray(20, 20 + stringCount));
    // A declared stringCount past the block's physical tuning field
    // means the count byte is corrupt: the subarray silently clamps,
    // and the mapper would then hand out negative model string indices
    // (IR-3: malformed input throws, never silently decodes into an
    // invalid model). The offending byte is the count byte itself.
    if (tuningBytes.length !== stringCount) {
      throw new TefFormatError(
        `track ${t} declares ${stringCount} strings but the ${block.byteLength}-byte track block holds only ${tuningBytes.length} tuning bytes`,
        blockStart,
        'track blocks',
      );
    }
    let nameEnd = 32;
    while (nameEnd < block.byteLength && block[nameEnd] !== 0) {
      nameEnd++;
    }
    const name = decodeTefString(block.subarray(32, nameEnd));
    usedUtf8 = usedUtf8 && name.usedUtf8;
    rawTracks.push({ stringCount, capo, name: name.text, tuningBytes });
    extras.add('v3-track-fields', blockStart, block, {
      region: `track ${t} ("${name.text}")`,
      detail: {
        stringCount,
        midiInstrument: block[8],
        capo,
        transpose: block[11],
        middleCoffset: block[14] - 12,
        pan: block[17],
        volume: block[18],
        flags1: block[15],
        flags2: block[19],
        name: name.text,
      },
      comment:
        'Track-block fields beyond the model (MIDI instrument, transposition, ' +
        'middle-C offset, clef/grand-staff flags, pan, volume, ' +
        'double-strings/let-ring/rhythm flags, the unknown second NUL-string ' +
        'after the name) — preserved losslessly for the P2.7 serializer.',
    });
    reader.skip(maxTrackSize);
    reader.leaveRegion();
  }
  reader.leaveRegion();

  const totalStringCount = rawTracks.reduce((sum, t) => sum + t.stringCount, 0);
  if (totalStringCount === 0) {
    throw new TefFormatError(
      'all tracks declare 0 strings — nothing to position notes against',
      reader.position,
      'track blocks',
    );
  }

  // Resolve instruments BEFORE the component loop: note decoding needs
  // each track's file→internal string-index mapper.
  const resolutions: ResolvedInstrument[] = rawTracks.map((raw, index) => {
    const label = `track ${index} ("${raw.name}")`;
    const resolved = resolveTrackInstrument(
      raw.tuningBytes,
      raw.capo,
      label,
      raw.name,
    );
    if (resolved.warning) {
      warnings.push(resolved.warning);
    }
    return resolved;
  });

  // ---- Print metadata ----
  reader.enterRegion('print metadata');
  const printFooterLength = reader.readByte();
  reader.readByte(); // reserved
  const footerStart = reader.position;
  extras.add(
    'v3-print-footer',
    footerStart,
    source.subarray(footerStart, footerStart + printFooterLength),
    {
      region: 'print metadata',
      comment:
        'Page footer text (the "Page &p / &n" print-layout macros, notes §2). ' +
        'Print layout is P3 territory; preserved losslessly.',
    },
  );
  reader.skip(printFooterLength);
  for (let i = 0; i < 2; i++) {
    const headerStart = reader.position;
    extras.add(
      `v3-page-header-${i + 1}`,
      headerStart,
      source.subarray(headerStart, headerStart + 128),
      {
        region: 'print metadata',
        comment: '128-byte page-header block ("&c&2&t…" macros, notes §2).',
      },
    );
    reader.skip(128);
  }
  reader.leaveRegion();

  // ---- Reading list ----
  if (readingListOffset !== 0) {
    reader.seek(readingListOffset, 'reading list', READING_LIST_TABLE_OFFSET);
    const entrySize = reader.readUint16();
    const entryCount = reader.readUint16();
    if (entrySize < 5) {
      throw new TefFormatError(
        `reading-list entry size ${entrySize} is smaller than the known 5-byte prefix`,
        reader.position,
        'reading list',
      );
    }
    for (let i = 0; i < entryCount; i++) {
      const entryStart = reader.position;
      reader.enterRegion(`reading list, entry ${i}`);
      const startMeasure = reader.readUint16();
      const endMeasure = reader.readUint16();
      const nameRaw = reader.readNulTerminated(entrySize - 5);
      const name = decodeTefString(nameRaw);
      usedUtf8 = usedUtf8 && name.usedUtf8;
      reader.skip(entrySize - 5 - nameRaw.byteLength);
      // The span covers the FULL declared entry (padding included): the
      // pre-P2.7 capture stopped at the name's NUL and silently lost
      // the padding bytes — a serializer re-emitting those spans would
      // misalign the section (P2.7 review finding; tef-format-notes
      // §16). IR-1 losslessness is the contract.
      extras.add(
        'v3-reading-list-entry',
        entryStart,
        source.subarray(entryStart, entryStart + entrySize),
        {
          region: `reading list, entry ${i}`,
          detail: { startMeasure, endMeasure, name: name.text },
        },
      );
      reader.leaveRegion();
    }
  }

  // ---- Component records ----
  // Sequential position is authoritative (reference-proven order); the
  // @60 table offset is a cross-check.
  const sequentialComponentOffset = reader.position;
  if (componentArrayOffset !== sequentialComponentOffset) {
    warnings.push(
      `component-array offset table says ${componentArrayOffset} but the sequential decode reached ${sequentialComponentOffset} — decoded sequentially`,
    );
  }
  reader.enterRegion('component records');

  const measureTimes = measures.map((m) => ({
    numerator: m.numerator,
    denominator: m.denominator,
  }));
  const placements: DecodedNotePlacement[][] = rawTracks.map(() => []);
  const tempoEvents: TempoEvent[] = [{ measureIndex: 0, bpm: initialBpm }];
  // §22 (tef-format-notes): 0x39 text-position references — collected
  // during the component walk (in stream order), anchored into the
  // model after the bodies are known. Source-dangling references
  // (past the body list end) stay extras-only + warn.
  const textPositionRefs: {
    measure: number;
    position: number;
    referenceIndex: number;
  }[] = [];
  let sourceDanglingTextRefCount = 0;
  let fileOrder = 0;

  while (reader.remaining >= 12) {
    const recordStart = reader.position;
    const location = reader.readInt32();
    const type = reader.readByte();
    const payload = source.subarray(reader.position, reader.position + 7);
    reader.skip(7);
    const recordSpan = source.subarray(recordStart, reader.position);

    const position = decodeV3Position(location, measureTimes, totalStringCount);
    if (position === null) {
      throw new TefFormatError(
        `component location ${location} lands past the last measure (${measures.length} measures)`,
        recordStart,
        'component records',
      );
    }
    const split = splitStringAcrossTracks(position.stringGlobal, rawTracks);
    if (split === null) {
      throw new TefFormatError(
        `component string index ${position.stringGlobal} exceeds the total string count ${totalStringCount}`,
        recordStart,
        'component records',
      );
    }
    const region = `track ${split.trackIndex}, measure ${position.measure}, position ${position.position}`;

    if (type === 0x33) {
      // Rest component: the model represents rests as fret -1 notes.
      // The reference reads the duration byte whole; we mask to the
      // 5-bit class enum like note records (defensive). The location's
      // string field is NOT trustworthy for rests — corpus rests carry
      // out-of-range string indices, and rests ignore strings anyway
      // (notes §13: uniform rest behavior).
      const durationCode = payload[0] & 0x1f;
      const duration = fromTefDurationClass(durationCode);
      if (duration === undefined) {
        throw new TefFormatError(
          `rest component: unknown duration class ${durationCode}`,
          recordStart + 5,
          region,
        );
      }
      placements[split.trackIndex].push({
        measure: position.measure,
        position: position.position,
        fileOrder,
        note: { string: 0, fret: -1, duration },
      });
      let restHasUnmodeled = false;
      for (let i = 1; i < 7; i++) {
        if (payload[i] !== 0) {
          restHasUnmodeled = true;
          break;
        }
      }
      if (restHasUnmodeled) {
        extras.add('v3-rest-unmodeled', recordStart, recordSpan, {
          region,
          detail: { durationCode },
          comment:
            'Rest-component fields beyond duration (voice bits, y position, ' +
            'beam-break byte, hidden-in-notation/tab flags).',
        });
      }
    } else if (type === 0xfe) {
      // Tempo change component → model tempo event (the model's tempo map
      // is the song's tempo source of truth; dropping changes into extras
      // would silently lose tempo data).
      const bpm = payload[0] | (payload[1] << 8);
      if (bpm <= 0) {
        throw new TefFormatError(
          `tempo-change component at measure ${position.measure} declares bpm ${bpm}, expected > 0`,
          recordStart,
          region,
        );
      }
      tempoEvents.push({ measureIndex: position.measure, bpm });
      const rallentando = payload[2] & 0x0f;
      let tempoHasExtra = rallentando !== 0;
      for (let i = 3; i < 7; i++) {
        if (payload[i] !== 0) {
          tempoHasExtra = true;
        }
      }
      if (tempoHasExtra) {
        extras.add('v3-tempo-change-extra', recordStart, recordSpan, {
          region,
          detail: { bpm, rallentando },
          comment:
            'Tempo-change bytes beyond the BPM (rallentando duration) — not modeled.',
        });
      }
    } else if (type === 0x35) {
      // Chord component (P3.3; tef-format-notes §18a): decode into the
      // model when the referenced def is NAMED and the payload tail
      // (b2..b6) is zero — the corpus-attested shape (112 components
      // across 4 files, all zero-tailed). Otherwise the component is an
      // unknown construct: extras only (IR-1; the serializer splices
      // the span as it always did).
      const referenceIndex = payload[0] | (payload[1] << 8);
      const tailZero =
        payload[2] === 0 &&
        payload[3] === 0 &&
        payload[4] === 0 &&
        payload[5] === 0 &&
        payload[6] === 0;
      const definition = chordDefinitions?.[referenceIndex];
      if (definition !== undefined && definition.name !== '' && tailZero) {
        chordEvents.push({
          measureIndex: position.measure,
          position: position.position,
          symbol: definition.name,
          trackId: `tef-track-${split.trackIndex}`,
        });
      } else {
        extras.add('v3-chord', recordStart, recordSpan, {
          region,
          detail: {
            type: '0x35',
            measure: position.measure,
            position: position.position,
            referenceIndex,
          },
          comment:
            'Chord component the model does not carry (unnamed def reference ' +
            'or non-zero payload tail) — preserved losslessly (IR-1).',
        });
      }
    } else if (V3_NON_NOTE_COMPONENT_TYPES.has(type)) {
      // Recognized non-note component: extras (kind + span + cheap hints).
      const kind = V3_COMPONENT_KINDS[type] ?? 'v3-component';
      const detail: Record<string, string | number | boolean> = {
        type: `0x${type.toString(16)}`,
        measure: position.measure,
        position: position.position,
      };
      if (type === 0x39) {
        const referenceIndex = payload[0] | (payload[1] << 8);
        detail.referenceIndex = referenceIndex;
        // §22: the 0x39 population decodes into model anchors — the
        // body index + the component's measure/position. A reference
        // past the body list end is source-dangling: never anchored
        // (the body does not exist), warned at import, extras-only.
        if (referenceIndex >= textSections.length) {
          sourceDanglingTextRefCount += 1;
        } else {
          textPositionRefs.push({
            measure: position.measure,
            position: position.position,
            referenceIndex,
          });
        }
      }
      if (type === 0x7d) {
        detail.firstByte = payload[0];
      }
      extras.add(kind, recordStart, recordSpan, { region, detail });
    } else if ((type & 0x1f) >= 1 && (type & 0x1f) <= 25) {
      // Note component.
      const decoded = decodeNoteRecord(
        Uint8Array.from([type, ...payload]),
        recordStart,
        region,
      );
      placements[split.trackIndex].push({
        measure: position.measure,
        position: position.position,
        fileOrder,
        note: {
          ...decoded.fields,
          string: resolutions[split.trackIndex].tefToInternal(
            split.stringLocal,
          ),
        },
      });
      if (decoded.unmodeled) {
        const u = decoded.unmodeled;
        extras.add('v3-note-unmodeled', recordStart, recordSpan, {
          region: `${region} (note)`,
          detail: {
            ...(u.typeBit5 ? { componentTypeBit5: true } : {}),
            ...(u.graceNote ? { graceNote: true } : {}),
            ...(u.pitchShifted ? { pitchShifted: true } : {}),
            ...(u.attributesHighBits !== 0
              ? { attributesHighBits: u.attributesHighBits }
              : {}),
            ...(u.b2 !== 0 ? { b2PitchShiftGrace: u.b2 } : {}),
            ...(u.b4 !== 0 ? { b4FontStabilo: u.b4 } : {}),
            ...(u.b5 !== 0 ? { b5FingeringStroke: u.b5 } : {}),
            ...(u.b6ExtraBits !== 0 ? { b6ExtraBits: u.b6ExtraBits } : {}),
            ...(u.unknownEffects.length > 0
              ? { unattributedEffects: u.unknownEffects.join(' ') }
              : {}),
          },
          comment:
            'Note-record fields the v1 model does not carry (componentType ' +
            'bit 5 — unattributed, the reference ignores it; grace/pitch-shift ' +
            'flags; b1 attributes/alterations; b2 pitch-shift/grace; b4 ' +
            'font/stabilo; b5 fingering/stroke; b6 stem/beam/move/ottava ' +
            'bits; effects outside the model union). Lossless for P2.7.',
        });
      }
    } else {
      // Unrecognized component type (IR-1: preserve, never throw). The
      // legacy debt writer's 0x3e population lives here (notes §15).
      extras.add('v3-unknown-component', recordStart, recordSpan, {
        region,
        detail: {
          type: `0x${type.toString(16)}`,
          measure: position.measure,
          position: position.position,
        },
        comment:
          'Component type outside the known note/non-note sets. Preserved ' +
          'losslessly per IR-1; the reference reader THROWS on these (the ' +
          'debt-writer 0x3e case in "There Is Power" is 215 of them).',
      });
    }
    fileOrder++;
  }
  reader.leaveRegion();

  // ---- Footer: exactly 4 bytes, LE32 -1 (notes §10) ----
  if (reader.remaining !== 4) {
    throw new TefFormatError(
      `component stream ended with ${reader.remaining} trailing bytes; expected exactly 4 (the LE32 -1 footer)`,
      reader.position,
      'component records',
    );
  }
  const footerValue = reader.readInt32();
  if (footerValue !== -1) {
    throw new TefFormatError(
      `component-array footer is ${footerValue}, expected -1 (0xffffffff)`,
      reader.position - 4,
      'component records',
    );
  }
  reader.leaveRegion();

  // Trailing bytes after the footer are writer pre-allocation padding
  // (notes §2: "parsers must not treat zeros as data") — ignored.

  // ---- Assemble tracks ----
  const tracks: DecodedTrack[] = rawTracks.map((raw, index) => ({
    id: `tef-track-${index}`,
    name: raw.name,
    instrument: resolutions[index].ref,
    measureCount: measures.length,
    notes: placements[index],
  }));

  // Tempo: initial entry first (03 contract), changes sorted by measure.
  const sortedTempo: TempoEvent[] = [
    tempoEvents[0],
    ...tempoEvents.slice(1).sort((a, b) => a.measureIndex - b.measureIndex),
  ];

  // §22: the text anchors — ONE entry per 0x39 reference (stream
  // order), then the UNREFERENCED bodies in body order (the TablEdit
  // shape: one body referenced N× renders N×). The slot is the house
  // conversion (document-builder's onset formula) against the
  // measure's own signature grids.
  if (sourceDanglingTextRefCount > 0) {
    warnings.push(
      `${sourceDanglingTextRefCount} 0x39 text-event component(s) reference a text-events body past the end of the body list — source-dangling, never anchored (the bodies stay unpositioned; the components ride the extras bag)`,
    );
  }
  const referencedBodies = new Set<number>();
  const anchoredTexts: TextSection[] = [];
  for (const ref of textPositionRefs) {
    referencedBodies.add(ref.referenceIndex);
    const signature = measureTimes[ref.measure];
    const slot = Math.floor(
      (ref.position *
        slotsPerMeasure(signature.numerator, signature.denominator)) /
        positionsPerMeasure(signature.numerator, signature.denominator),
    );
    anchoredTexts.push({
      text: textSections[ref.referenceIndex].text,
      measureIndex: ref.measure,
      ...(slot >= 0 ? { slotOffset: slot } : {}),
    });
  }
  for (const [index, section] of textSections.entries()) {
    if (!referencedBodies.has(index)) {
      anchoredTexts.push({ text: section.text });
    }
  }

  return {
    metadata: {
      title: title.text,
      author: author.text,
      comments: comments.text,
      notes: notes.text,
      ...(url !== undefined ? { url } : {}),
      ...(copyright !== undefined ? { copyright } : {}),
      lyrics: lyrics.text,
      initialBpm,
      usedUtf8,
    },
    tempo: sortedTempo,
    timeSignatures,
    ...(keySignatureRuns.length > 0 ? { keySignatures: keySignatureRuns } : {}),
    chords: chordEvents,
    ...(chordDefinitions !== undefined ? { chordDefinitions } : {}),
    ...(textSections.length > 0 ? { texts: anchoredTexts } : {}),
    tracks,
    warnings,
  };
}
