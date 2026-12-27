/**
 * Family B (text-fields-at-offset-0 — TEF v2) parser (P2.6).
 *
 * Layout per specs/tef-format-notes.md §3/§12 + the reference tef2
 * reader's documented behavior (read as reference documentation; clean
 * room — no code copied):
 *
 *   0..199    info block: three NUL-terminated strings
 *             (title, comments/prose, author — the owner-reference
 *             field-mapping ruling, see the info-block decode site
 *             below + 04 §header mapping; the pre-lane hypothesis
 *             was title/author/comments)
 *   200..255  header: measure count LE16, time signature, tempo LE16,
 *             repeats/texts/percussion/rhythm/chord counts, has-notes
 *             flag, song string count, track count (byte + 1)
 *   256..     component count LE16 + 6-byte components, then the
 *             repeats/texts/percussion/chords/rhythms/notes sections,
 *             then 50-byte track blocks LAST (components precede
 *             tracks in the file — the parser buffers component bytes
 *             and resolves track/string placement after the tracks are
 *             read, exactly as the reference does).
 *
 * v2 caveats carried into this implementation (all recorded in
 * tef-format-notes.md §15/§23/§23-amendment):
 *
 * - data[4] is the GESTURE byte (§23 amendment, owner answer
 *   2026-12-26): 0x01 hammer-on / 0x02 pull-off / 0x03 slide /
 *   0x05 brush — the owner's TablEdit shows those four gesture
 *   families in Ban-AngelineBaker-Bas (spot-check measure m37:
 *   slide 4→2 + brush + top-string hammer-on, pinned in
 *   v2-golden.test.ts). Values outside the confirmed set ride
 *   unattributed (extras bag). The old §12 projection (data[4] =
 *   the full v3 effect1 byte, 0..15) is RETRACTED — the owner
 *   confirmed the gesture families, not the whole table.
 * - data[5] is UNATTRIBUTED — the §23 retirement STANDS: the
 *   owner's TablEdit shows no ghost notes / let rings / slaps on
 *   the report file, and the bit5⟺data[5]≠0 structural signature
 *   (string-/beat-locked populations) stands. The raw byte rides
 *   the extras bag (§16b CARRY posture).
 * - type-byte bit 5 is an UNATTRIBUTED flag. The legacy tef2 reader
 *   routes data[5] into the fret as an offset; the owner's TablEdit
 *   reading of Ban-AngelineBaker-Bas (2026-12-24) refutes that reading
 *   — frets decode as written, the flag rides the extras bag, and the
 *   per-file warning says so. Evidence trail: tef-format-notes.md §15c
 *   amendment.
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
import type { DynamicsCode } from '../model/duration';
import { fromTefDurationClass } from '../model/duration';
import { resolveTrackInstrument, type ResolvedInstrument } from './instrument';
import {
  decodeV2Position,
  positionsPerMeasure,
  slotsPerMeasure,
  splitStringAcrossTracks,
  v2TsSize,
} from './position';
import {
  decodeChordDefinitionRecord,
  snapV2ChordPositionToSixteenthGrid,
} from './chord-record';
import { decodeTefString } from './encoding';
import { ExtrasCollector } from './extras';
import { TefByteReader } from './byte-reader';
import type { DecodedNotePlacement, DecodedTrack } from './document-builder';
import { V2_GESTURE_MODEL_MAP } from './tables';
import { TefFormatError } from './types';

/** Info block size (reference: 200 bytes, three NUL-terminated strings). */
const INFO_BLOCK_SIZE = 200;
/** First byte after the info block + header + component-count prefix. */
const COMPONENTS_OFFSET = 258;

export interface FamilyBMetadata {
  readonly title: string;
  readonly author: string;
  readonly comments: string;
  readonly notes: string;
  readonly initialBpm: number;
  readonly usedUtf8: boolean;
}

export interface FamilyBParseOutput {
  readonly metadata: FamilyBMetadata;
  readonly tempo: readonly TempoEvent[];
  readonly timeSignatures: readonly TimeSignature[];
  readonly keySignatures?: readonly KeySignature[];
  /** Chord events decoded from chord components referencing NAMED defs
   *  with zero tail bytes on fretted tracks (P3.3; tef-format-notes
   *  §18a/§18c). */
  readonly chords: readonly ChordEvent[];
  /** The chord-defs catalog decoded from the v2 chord section (P3.3).
   *  Absent when the section is absent. */
  readonly chordDefinitions?: readonly ChordDefinition[];
  /** The text-section entries decoded from the v2 texts section
   *  (P5.12; tef-format-notes §21, AMENDED by §22): the RECORDS carry
   *  no position bytes (§18f) — the placements ride the 0x1d text-
   *  position components (exact type byte; §22 review round), which
   *  decode into the model anchors (ONE entry per reference, then the
   *  unreferenced bodies unpositioned). The raw spans keep riding the
   *  extras bag (the source record — the §18c chord-def precedent);
   *  the serializer consumes them when the model owns the section (no
   *  double carry). */
  readonly texts?: readonly TextSection[];
  readonly tracks: readonly DecodedTrack[];
  readonly warnings: readonly string[];
}

interface V2TrackInfo {
  stringCount: number;
  isPercussion: boolean;
  name: string;
  capo: number;
  tuningBytes: number[];
  blockStart: number;
  block: Uint8Array;
}

/** v2 time-signature change record (reference formula output). */
interface V2TimeSignatureChange {
  measure: number;
  numerator: number;
  denominator: number;
}

export function parseFamilyB(
  source: Uint8Array,
  extras: ExtrasCollector,
): FamilyBParseOutput {
  const reader = new TefByteReader(source, 'Family B info block');
  const warnings: string[] = [];
  let usedUtf8 = true;

  if (source.byteLength < COMPONENTS_OFFSET) {
    throw new TefFormatError(
      `file is ${source.byteLength} bytes — too short for the Family B 200-byte info block + header`,
      source.byteLength,
      'Family B info block',
    );
  }

  // ---- Info block: three NUL-terminated strings in 200 bytes ----
  const info = source.subarray(0, INFO_BLOCK_SIZE);
  const strings: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < 3; i++) {
    let length = 0;
    while (offset + length < INFO_BLOCK_SIZE && info[offset + length] !== 0) {
      length++;
    }
    strings.push(info.subarray(offset, offset + length));
    offset += length + 1;
  }
  // FIELD-MAPPING RULING (comments/copyright lane — recorded, 04
  // §header mapping): the owner's reference fixture
  // (Ban-AngelineBaker-Bas.tef — "has comments, artist, and title in
  // the TEF file source for reference") carries the performance prose
  // in field 2 ("Basic Banjo,Key of D, Drop C Tuning- Capo 2") and
  // the artist in field 3 (the reference fixture's artist name) — field 2 decodes to
  // COMMENTS, field 3 to AUTHOR. The corpus is NOT consistent across
  // writers (tab-dooley's field 2 carries the artist names, Are You
  // Washed's carries the tuning line) — no single mapping fits every
  // file; the parser commits to the OWNER-REFERENCE mapping (the
  // fields the owner named are the fields the lane graduates), and
  // the other files' field semantics stay best-effort (honest
  // limitation, 04). The pre-lane mapping (field 2 = author, field 3
  // = comments) was a hypothesis from the tab-dooley reading; the
  // owner reference supersedes it.
  const title = decodeTefString(strings[0]);
  const comments = decodeTefString(strings[1]);
  const author = decodeTefString(strings[2]);
  usedUtf8 = title.usedUtf8 && author.usedUtf8 && comments.usedUtf8;
  if (strings[0].length === 0) {
    throw new TefFormatError(
      'Family B info block has an empty title — not a recognizable v2 file',
      0,
      'Family B info block',
    );
  }

  // ---- Header (offsets 200..255) ----
  const measureCount = source[200] | (source[201] << 8);
  const numerator = source[202];
  const denominator = source[204];
  const initialBpm = source[220] | (source[221] << 8);
  const repeatsCount = source[222];
  const textsCount = source[228];
  const percussionsCount = source[234];
  const rhythmsCount = source[235];
  const chordsCount = source[236];
  const hasNotes = source[238] > 0;
  const songStrings = source[240];
  const trackCount = source[241] + 1;

  if (measureCount < 1 || measureCount > 20000) {
    throw new TefFormatError(
      `measure count ${measureCount} out of range 1..20000`,
      200,
      'Family B header',
    );
  }
  const powerOfTwo =
    denominator >= 2 &&
    denominator <= 64 &&
    (denominator & (denominator - 1)) === 0;
  if (numerator < 1 || numerator > 64 || !powerOfTwo) {
    throw new TefFormatError(
      `time signature ${numerator}/${denominator} invalid (numerator 1..64, denominator a power of two in 2..64)`,
      202,
      'Family B header',
    );
  }
  if (initialBpm <= 0) {
    throw new TefFormatError(
      `tempo at offset 220 is ${initialBpm}, expected > 0`,
      220,
      'Family B header',
    );
  }
  if (songStrings < 1 || songStrings > 200) {
    throw new TefFormatError(
      `song string count ${songStrings} out of range 1..200`,
      240,
      'Family B header',
    );
  }
  if (trackCount < 1 || trackCount > 32) {
    throw new TefFormatError(
      `track count ${trackCount} out of range 1..32`,
      241,
      'Family B header',
    );
  }

  const tsSize = v2TsSize(numerator, denominator);

  // ---- Components: buffer raw bytes (tracks come later in the file) ----
  reader.seek(COMPONENTS_OFFSET - 2, 'Family B components');
  const componentCount = reader.readUint16();
  const componentsStart = reader.position;
  const rawComponents = source.subarray(
    componentsStart,
    componentsStart + componentCount * 6,
  );
  if (rawComponents.byteLength !== componentCount * 6) {
    throw new TefFormatError(
      `component count ${componentCount} overruns the file (need ${componentCount * 6} bytes from ${componentsStart}, have ${source.byteLength - componentsStart})`,
      componentsStart,
      'Family B components',
    );
  }
  reader.seek(componentsStart + componentCount * 6, 'Family B sections');

  // ---- Sections between components and tracks (reference order) ----
  // Repeats: 2 bytes each.
  for (let i = 0; i < repeatsCount; i++) {
    const start = reader.position;
    const span = source.subarray(start, start + 2);
    reader.skip(2);
    extras.add('v2-repeat', start, span, {
      region: `repeats, index ${i}`,
      detail: { byte0: span[0], byte1: span[1] },
      comment:
        'Repeat marker (reference reads two bytes, semantics beyond that unattributed).',
    });
  }
  // Texts: length byte + that many bytes + one trailing byte. The
  // reference uses bytes 1..length-1 as the text (byte 0 is a flag).
  // P5.12 (§21): the decoded entries ALSO populate the model — the
  // §18f v2-text graduation. The hex-exact decode is the carry's own:
  // the flag byte is skipped, the rest decodes UTF-8 → latin-1
  // (byte-transparent). The raw span keeps riding the bag (the source
  // record; the serializer consumes it when the model owns the text).
  const textSections: TextSection[] = [];
  for (let i = 0; i < textsCount; i++) {
    const start = reader.position;
    const length = reader.readByte();
    const textSpan = source.subarray(reader.position, reader.position + length);
    if (textSpan.byteLength !== length) {
      throw new TefFormatError(
        `text entry ${i} length ${length} overruns the file`,
        start,
        'Family B texts',
      );
    }
    reader.skip(length);
    reader.skip(1);
    const text = decodeTefString(textSpan.subarray(1));
    usedUtf8 = usedUtf8 && text.usedUtf8;
    textSections.push({ text: text.text });
    extras.add('v2-text', start, source.subarray(start, reader.position), {
      region: `texts, index ${i}`,
      detail: { index: i, text: text.text },
      comment:
        'Family B text section (section markers "verse:", chord names ' +
        '"G chord", lesson prose — notes §4 catalog). P5.12 (§21): the ' +
        'decoded entry populates document.texts (unpositioned — the ' +
        'records carry no position bytes); this span is the source ' +
        'record, consumed by the serializer when the model owns the ' +
        'section (no double carry).',
    });
  }
  // Percussions: count × 108 bytes + measureCount bytes.
  if (percussionsCount > 0) {
    const start = reader.position;
    const length = percussionsCount * 108 + measureCount;
    if (reader.remaining < length) {
      throw new TefFormatError(
        `percussion section overruns the file (need ${length} bytes)`,
        start,
        'Family B percussion',
      );
    }
    extras.add(
      'v2-percussion-section',
      start,
      source.subarray(start, start + length),
      {
        region: 'Family B percussion',
        detail: { count: percussionsCount },
      },
    );
    reader.skip(length);
  }
  // Chords: count × 32 bytes (14 fret-string + 16 name + 2 pad).
  // P3.3 (tef-format-notes §18a): the record layout IS decoded — the
  // catalog rides the model; the per-record spans stay in the bag as
  // the serializer's trailing-byte merge source (§18c).
  const chordDefinitions: ChordDefinition[] = [];
  for (let i = 0; i < chordsCount; i++) {
    const start = reader.position;
    const record = source.subarray(start, start + 32);
    const decoded = decodeChordDefinitionRecord(record);
    usedUtf8 = usedUtf8 && decoded.usedUtf8;
    chordDefinitions.push(decoded.definition);
    reader.skip(32);
    extras.add('v2-chord-definition', start, record, {
      region: `chord definitions, index ${i}`,
      detail: { index: i, name: decoded.definition.name },
      comment:
        'Chord definition record span (14-byte fret string + 16-byte name ' +
        '+ 2 pad; decoded layout tef-format-notes §18a). The catalog rides ' +
        "the model; this span is the serializer's merge source (§18c).",
    });
  }
  // Rhythms: count × 108 bytes + measureCount bytes.
  if (rhythmsCount > 0) {
    const start = reader.position;
    const length = rhythmsCount * 108 + measureCount;
    if (reader.remaining < length) {
      throw new TefFormatError(
        `rhythm section overruns the file (need ${length} bytes)`,
        start,
        'Family B rhythms',
      );
    }
    extras.add(
      'v2-rhythm-section',
      start,
      source.subarray(start, start + length),
      {
        region: 'Family B rhythms',
        detail: { count: rhythmsCount },
      },
    );
    reader.skip(length);
  }
  // Notes blob (hasNotes flag): LE16 length + that many bytes; the
  // reference uses bytes 1..length-1 as the song notes text.
  let notesBlob = '';
  if (hasNotes) {
    const start = reader.position;
    const length = reader.readUint16();
    if (reader.remaining < length) {
      throw new TefFormatError(
        `notes blob length ${length} overruns the file`,
        start,
        'Family B notes blob',
      );
    }
    const blob = source.subarray(reader.position, reader.position + length);
    reader.skip(length);
    const decoded = decodeTefString(blob.subarray(1));
    usedUtf8 = usedUtf8 && decoded.usedUtf8;
    // The blob is NUL-padded prose: the reference includes the trailing
    // NUL(s), but a model string must be clean (the v3 short-string
    // reader stops at the first NUL anyway, so anything past it is
    // unrepresentable). Truncate at the first NUL — same precedent as
    // the track-name handling below. The raw span in the extras bag is
    // still lossless (the bytes are preserved verbatim).
    const nulIndex = decoded.text.indexOf('\u0000');
    notesBlob =
      nulIndex === -1 ? decoded.text : decoded.text.slice(0, nulIndex);
    extras.add(
      'v2-notes-blob',
      start,
      source.subarray(start, reader.position),
      {
        region: 'Family B notes blob',
        detail: { text: notesBlob },
        comment: 'Song notes text (byte 0 skipped per the reference).',
      },
    );
  }

  // ---- Track blocks (LAST in the file) ----
  reader.enterRegion('Family B tracks');
  const tracks: V2TrackInfo[] = [];
  for (let t = 0; t < trackCount; t++) {
    const blockStart = reader.position;
    reader.enterRegion(`track ${t}`);
    if (reader.remaining < 50) {
      throw new TefFormatError(
        `track ${t} block overruns the file (need 50 bytes, have ${reader.remaining})`,
        blockStart,
        'Family B tracks',
      );
    }
    const block = source.subarray(blockStart, blockStart + 50);
    const stringCount = block[0];
    const type = block[6];
    const isPercussion = type === 98;
    const capo = block[12];
    const tuningBytes = Array.from(block.subarray(20, 20 + stringCount));
    // A declared stringCount past the block's physical tuning field
    // (50-byte block, tuning starts at 20) means the count byte is
    // corrupt: the subarray silently clamps, and the mapper would then
    // hand out negative model string indices (IR-3: malformed input
    // throws, never silently decodes into an invalid model). The
    // offending byte is the count byte itself.
    if (tuningBytes.length !== stringCount) {
      throw new TefFormatError(
        `track ${t} declares ${stringCount} strings but the 50-byte track block holds only ${tuningBytes.length} tuning bytes`,
        blockStart,
        'Family B tracks',
      );
    }
    const nameRaw = block.subarray(32, 48);
    let nameEnd = 0;
    while (nameEnd < 16 && nameRaw[nameEnd] !== 0) {
      nameEnd++;
    }
    // The reference reads the full 16 bytes (NULs included); we truncate
    // at the first NUL — model names are clean strings.
    const name = decodeTefString(nameRaw.subarray(0, nameEnd));
    usedUtf8 = usedUtf8 && name.usedUtf8;
    tracks.push({
      stringCount,
      isPercussion,
      name: name.text,
      capo,
      tuningBytes,
      blockStart,
      block,
    });
    if (!isPercussion) {
      extras.add('v2-track-fields', blockStart, block, {
        region: `track ${t} ("${name.text}")`,
        detail: {
          stringCount,
          type,
          midiInstrument: block[8],
          capo,
          pan: block[17],
          volume: block[18],
          flags: block[19],
          name: name.text,
        },
        comment:
          'Track-block fields beyond the model (MIDI instrument, clef type/' +
          'number, pan, volume, flags) — preserved losslessly for P2.7.',
      });
    }
    reader.skip(50);
    reader.leaveRegion();
  }
  reader.leaveRegion();

  // String-count consistency: the header's song string count must equal
  // the sum of track string counts (the location space spans tracks).
  const totalStringCount = tracks.reduce((sum, t) => sum + t.stringCount, 0);
  if (totalStringCount !== songStrings) {
    throw new TefFormatError(
      `header song string count ${songStrings} disagrees with the sum of track string counts ${totalStringCount}`,
      240,
      'Family B header',
    );
  }

  // Percussion tracks are outside the v1 fretted model (03 InstrumentRef
  // is fretted-only): preserved as track-level extras (IR-2), their
  // note components become per-component extras below.
  const percussionTrackIndexes = new Set(
    tracks.flatMap((t, index) => (t.isPercussion ? [index] : [])),
  );
  for (const index of percussionTrackIndexes) {
    const t = tracks[index];
    extras.add('v2-percussion-track', t.blockStart, t.block, {
      region: `track ${index} ("${t.name}")`,
      detail: {
        stringCount: t.stringCount,
        midiInstrument: t.block[8],
        name: t.name,
      },
      comment:
        'Percussion track (type 98): outside the v1 fretted model — preserved ' +
        'per IR-2 (04), NOT rendered. Its note components ride as ' +
        'v2-percussion-note extras below.',
    });
  }

  // Resolve fretted-track instruments before decoding components.
  const resolutions: (ResolvedInstrument | undefined)[] = tracks.map(
    (t, index) => {
      if (t.isPercussion) {
        return undefined;
      }
      const label = `track ${index} ("${t.name}")`;
      const resolved = resolveTrackInstrument(
        t.tuningBytes,
        t.capo,
        label,
        t.name,
      );
      if (resolved.warning) {
        warnings.push(resolved.warning);
      }
      return resolved;
    },
  );

  // ---- Decode components ----
  const componentReader = new TefByteReader(
    rawComponents,
    'Family B components',
  );
  const placements: DecodedNotePlacement[][] = tracks.map(() => []);
  const percussionNoteExtras: {
    start: number;
    span: Uint8Array;
    measure: number;
    position: number;
  }[] = [];
  const tempoEvents: TempoEvent[] = [{ measureIndex: 0, bpm: initialBpm }];
  const tsChanges: V2TimeSignatureChange[] = [];
  // §22 (tef-format-notes): text-position references — the 0x1d
  // population whose data[3] indexes the texts section. Collected
  // during the component walk; turned into model anchors after the
  // time signatures exist (the slot conversion needs them).
  const textPositionRefs: {
    measure: number;
    position: number;
    referenceIndex: number;
  }[] = [];
  // P3.3 chord decode (tef-format-notes §18): components referencing
  // NAMED defs with zero tail bytes on fretted tracks decode into
  // events; the rest ride the carry path (§18c).
  const chordEvents: ChordEvent[] = [];
  const chordPositionsPerMeasure = positionsPerMeasure(numerator, denominator);
  let percussionAnchoredChordCount = 0;
  const positionState = { mData: 0, previousMeasure: 0 };
  let tsMove = 0;
  let bit5NoteCount = 0;
  let unattributedByteNoteCount = 0;
  let gestureNoteCount = 0;
  let fileOrder = 0;

  for (let i = 0; i < componentCount; i++) {
    const data = componentReader.readBytes(6);
    const recordStart = componentsStart + i * 6;
    const recordSpan = source.subarray(recordStart, recordStart + 6);

    // Capture the previous component's measure BEFORE decoding (the
    // decoder advances its state): the reference keeps tsMove alive
    // only while the measure stays the same.
    const previousMeasure = positionState.previousMeasure;
    const position = decodeV2Position(
      data[0],
      data[1],
      positionState,
      tsSize,
      songStrings,
      measureCount,
    );
    if (position === null) {
      throw new TefFormatError(
        `component ${i} location decodes to a measure past the song's ${measureCount} measures`,
        recordStart,
        'Family B components',
      );
    }
    // tsMove persistence (reference behavior): the shift set by a
    // time-signature change applies while the measure stays the same.
    tsMove = previousMeasure === position.measure ? tsMove : 0;
    const nativePosition = position.position - tsMove;

    const type = data[2];
    const lower5 = type & 0x1f;
    const regionBase = `measure ${position.measure}, position ${nativePosition}`;

    if (lower5 >= 1 && lower5 <= 25) {
      const split = splitStringAcrossTracks(position.stringGlobal, tracks);
      if (split === null) {
        throw new TefFormatError(
          `component ${i} string index ${position.stringGlobal} exceeds the song string count ${songStrings}`,
          recordStart,
          'Family B components',
        );
      }
      const durationCode = data[3] & 0x1f;
      const duration = fromTefDurationClass(durationCode);
      if (duration === undefined) {
        throw new TefFormatError(
          `unknown duration class ${durationCode} in component ${i}`,
          recordStart + 3,
          `component ${i}, ${regionBase}`,
        );
      }
      // Bits 5-7 of a byte are structurally 0..7 (DynamicsCode range).
      const dynamics = ((data[3] >> 5) & 0x07) as DynamicsCode;
      const fret = lower5 - 1;
      const typeBit5 = (type & 0x20) !== 0;
      if (typeBit5) {
        // NO fret offset: the legacy tef2 reader adds data[5] here, but
        // the owner's TablEdit reading of Ban-AngelineBaker-Bas m1
        // ("hammer-on 0→1 / open 5th / 2 on the 1st / quarter 1st-fret
        // 2nd string / ...") matches lower5-1 exactly — the offset is
        // a reader-line misreading, not writer intent (it also produced
        // implausible frets up to 212 on five corpus files, §15c).
        // data[5] rides UNATTRIBUTED (§23 retraction of the §12
        // effect reading); the flag itself is unattributed and rides
        // the extras bag. Evidence: tef-format-notes.md §15c/§23.
        bit5NoteCount++;
      }

      // split is non-null here: the guard above already threw.
      if (tracks[split.trackIndex].isPercussion) {
        percussionNoteExtras.push({
          start: recordStart,
          span: recordSpan,
          measure: position.measure,
          position: nativePosition,
        });
        fileOrder++;
        continue;
      }

      // v2 note bytes (tef-format-notes §23 + §23 amendment):
      // data[4] is the GESTURE byte — the confirmed set {0x01
      // hammer-on, 0x02 pull-off, 0x03 slide, 0x05 brush} attributes
      // (the owner's TablEdit answer names those four gesture
      // families in this file; the spot-check measure m37 carries the
      // slide 4→2 + brush + top-string hammer-on). data[5] stays
      // UNATTRIBUTED (the §23 retirement stands — the owner's
      // TablEdit shows no ghost notes/let rings/slap; the
      // bit5⟺data[5]≠0 structural signature stands), and a data[4]
      // value outside the confirmed gesture set rides unattributed
      // too. The unattributed remainder rides the extras bag
      // (§16b CARRY posture); the attributed gesture rides the model.
      const gesture = V2_GESTURE_MODEL_MAP[data[4]];
      if (gesture !== undefined) {
        gestureNoteCount++;
      }
      const unattributedNoteBytes: string[] = [];
      if (data[4] !== 0 && gesture === undefined) {
        unattributedNoteBytes.push(
          `data4=0x${data[4].toString(16).padStart(2, '0')}`,
        );
      }
      if (data[5] !== 0) {
        unattributedNoteBytes.push(
          `data5=0x${data[5].toString(16).padStart(2, '0')}`,
        );
      }
      if (unattributedNoteBytes.length > 0) {
        unattributedByteNoteCount++;
      }

      const resolved = resolutions[split.trackIndex];
      if (resolved === undefined) {
        throw new TefFormatError(
          `internal: percussion track reached the note path`,
          recordStart,
          'Family B components',
        );
      }
      const note: Note = {
        string: resolved.tefToInternal(split.stringLocal),
        fret,
        duration,
        dynamics,
        // The data[4] gesture attribution (§23 amendment) — the
        // gesture rides Note.effect like every other technique; the
        // layout's joinTarget resolves the h/p/slide target (the
        // following same-string note at ANY interval) and the brush
        // reads as the strum mark on the stack (P5.9 disposition).
        ...(gesture !== undefined ? { effect: { type: gesture } } : {}),
      };
      placements[split.trackIndex].push({
        measure: position.measure,
        position: nativePosition,
        // The v2 native grid (256 units per 4/4, signature-scaled) —
        // the builder rescales these positions onto the model's slot
        // grid for onsets (document-builder: positionGridSize).
        positionGridSize: tsSize,
        fileOrder,
        note,
      });
      if (unattributedNoteBytes.length > 0 || typeBit5) {
        extras.add('v2-note-flags', recordStart, recordSpan, {
          region: `track ${split.trackIndex}, ${regionBase} (note)`,
          detail: {
            ...(unattributedNoteBytes.length > 0
              ? { unattributedNoteBytes: unattributedNoteBytes.join(' ') }
              : {}),
            ...(typeBit5 ? { typeBit5: true } : {}),
          },
          comment:
            'v2 note bytes the model does not carry: data[5] is ' +
            "UNATTRIBUTED (§23 retirement STANDS — the owner's " +
            'TablEdit shows no ghost notes/let rings/slap; the ' +
            'bit5⟺data[5]≠0 structural signature stands), a data[4] ' +
            'value outside the confirmed gesture set is unattributed ' +
            'too, and the type-bit-5 flag is unattributed (NOT a fret ' +
            'offset, §15c amendment). The data[4] GESTURE values ' +
            '({1,2,3,5} = hammer-on/pull-off/slide/brush) are ' +
            'ATTRIBUTED on the model (Note.effect — §23 amendment, ' +
            'owner answer 2026-12-26) and do NOT appear here. The raw ' +
            'record span rides hex-exact. Lossless for P2.7.',
        });
      }
    } else if (lower5 === 27) {
      // Time-signature change (reference formula).
      tsMove = 4 * (data[3] & 0xff);
      const newDenominator = Math.trunc(2 ** ((type & 0xff) >> 5) / 2);
      const newNumerator = Math.trunc(
        ((Math.trunc(tsSize / 4) - (data[3] & 0xff)) * newDenominator) / 64,
      );
      if (newDenominator > 0 && newNumerator > 0) {
        const powerOfTwo =
          newDenominator >= 2 &&
          newDenominator <= 64 &&
          (newDenominator & (newDenominator - 1)) === 0;
        if (!powerOfTwo || newNumerator > 64) {
          throw new TefFormatError(
            `time-signature change at component ${i} yields invalid signature ${newNumerator}/${newDenominator}`,
            recordStart,
            `component ${i}, ${regionBase}`,
          );
        }
        tsChanges.push({
          measure: position.measure,
          numerator: newNumerator,
          denominator: newDenominator,
        });
      }
      extras.add('v2-time-signature-change', recordStart, recordSpan, {
        region: `component ${i}, ${regionBase}`,
        detail: {
          numerator: newNumerator,
          denominator: newDenominator,
          tsMove,
        },
      });
    } else if (lower5 === 28 && (type & 0x20) !== 0) {
      extras.add('v2-scale-diagram', recordStart, recordSpan, {
        region: `component ${i}, ${regionBase}`,
      });
    } else if (lower5 === 28) {
      // Chord component (P3.3; tef-format-notes §18a): decode into the
      // model when the referenced def is NAMED, the tail bytes
      // (data[4]/data[5]) are zero, and the anchor track is a model
      // track. Anything else is an unknown construct: extras only
      // (IR-1 — the serializer carries the span hex-exact, §18c). The
      // unnamed-def population (NKY/OON/TWIW lesson packs) is exactly
      // this case; inventing symbols is out of bounds.
      const chordData = data[3];
      const definition = chordDefinitions[chordData];
      const tailZero = data[4] === 0 && data[5] === 0;
      const split = splitStringAcrossTracks(position.stringGlobal, tracks);
      const anchoredToPercussion =
        split !== null && tracks[split.trackIndex].isPercussion;
      if (split === null) {
        throw new TefFormatError(
          `component ${i} string index ${position.stringGlobal} exceeds the song string count ${songStrings}`,
          recordStart,
          `component ${i}, ${regionBase}`,
        );
      }
      if (
        definition !== undefined &&
        definition.name !== '' &&
        tailZero &&
        !anchoredToPercussion
      ) {
        chordEvents.push({
          measureIndex: position.measure,
          position: snapV2ChordPositionToSixteenthGrid(
            nativePosition,
            tsSize,
            chordPositionsPerMeasure,
          ),
          symbol: definition.name,
          trackId: `tef-track-${split.trackIndex}`,
        });
      } else {
        if (
          definition !== undefined &&
          definition.name !== '' &&
          anchoredToPercussion
        ) {
          percussionAnchoredChordCount += 1;
        }
        extras.add('v2-chord', recordStart, recordSpan, {
          region: `component ${i}, ${regionBase}`,
          detail: { chordData: data[3], stringGlobal: position.stringGlobal },
          comment:
            'Chord component the model does not carry (unnamed def reference, ' +
            'non-zero tail bytes, or percussion anchor) — preserved ' +
            'losslessly (IR-1; tef-format-notes §18c).',
        });
      }
    } else if (type === 0x1d) {
      // §22 (tef-format-notes, review-round fix): the text-position
      // component is the EXACT type byte 0x1d — NOT the lower5===29
      // family. The lower5 gate over-captured 448 corpus components
      // sharing the lower bits (0x7d/0x9d/0xbd/0xfd variants — 435 of
      // them with data[3] in range: TWIW's 394× 0xbd data[3]=0 at
      // repeating positions are not text placements); the exact-byte
      // gate reproduces every §22b table row (332 refs corpus-wide,
      // every one in range). The out-of-range remainder (data[3]
      // >= textsCount — zero components in the corpus) keeps the
      // scale/special/syncopation kind (the §15 posture — the
      // reference discards it); the other lower5-29 variants ride
      // v2-unknown-component below.
      const referenceIndex = data[3];
      if (textsCount > 0 && referenceIndex < textsCount) {
        textPositionRefs.push({
          measure: position.measure,
          position: nativePosition,
          referenceIndex,
        });
        extras.add('v2-text-position', recordStart, recordSpan, {
          region: `component ${i}, ${regionBase}`,
          detail: {
            referenceIndex,
            measure: position.measure,
            position: nativePosition,
          },
          comment:
            'v2 text-position component (0x1d, §22): data[3] indexes the ' +
            'texts section; the location is the anchor. Decoded into the ' +
            'model text anchors — the span rides the bag as the source ' +
            'record (consumed by the serializer when the model owns the ' +
            'section, no double carry).',
        });
      } else {
        extras.add('v2-scale-special-syncopation', recordStart, recordSpan, {
          region: `component ${i}, ${regionBase}`,
          comment:
            'Scale diagram / special char / syncopation change (reference discards).',
        });
      }
    } else if (type === 0xfe) {
      const bpm = (data[4] << 8) | (data[3] & 0xff);
      if (bpm <= 0) {
        throw new TefFormatError(
          `tempo-change component ${i} declares bpm ${bpm}, expected > 0`,
          recordStart,
          `component ${i}, ${regionBase}`,
        );
      }
      tempoEvents.push({ measureIndex: position.measure, bpm });
    } else if (type === 0x5e) {
      extras.add('v2-repeat-ending', recordStart, recordSpan, {
        region: `component ${i}, ${regionBase}`,
        detail: {
          openBracket: (data[4] & 0x40) !== 0,
          closeBracket: (data[4] & 0x80) !== 0,
          endingNumber: data[4] & 0x07,
        },
      });
    } else if (lower5 === 30) {
      extras.add('v2-voice-drum-crescendo', recordStart, recordSpan, {
        region: `component ${i}, ${regionBase}`,
        comment:
          'Voice change / drum event / crescendo accent (reference discards).',
      });
    } else {
      extras.add('v2-unknown-component', recordStart, recordSpan, {
        region: `component ${i}, ${regionBase}`,
        detail: { type: `0x${type.toString(16)}` },
        comment:
          'Component type outside the known v2 sets (the corpus carries ' +
          '0x1a/0x00 populations + the lower5-29 NON-0x1d variants ' +
          '0x7d/0x9d/0xbd/0xfd — 448 components across NKY/OON/TWIW/' +
          'Arkansas/BattleHymn; NOT text references, §22 review round). ' +
          'Preserved losslessly per IR-1.',
      });
    }
    fileOrder++;
  }

  if (bit5NoteCount > 0) {
    warnings.push(
      `${bit5NoteCount} notes carry the v2 type-bit-5 flag — unattributed, carried in the extras bag; ` +
        `the legacy tef2 reader's fret-offset reading of it is refuted by the owner's TablEdit reading ` +
        `(frets decode as written) — see tef-format-notes.md §15c amendment`,
    );
  }

  if (unattributedByteNoteCount > 0) {
    warnings.push(
      `${unattributedByteNoteCount} notes carry v2 data[5]/non-gesture data[4] bytes the model does not attribute — ` +
        `data[5] retirement STANDS (the owner's TablEdit shows no ghost notes/let rings/slap on Ban-AngelineBaker-Bas — ` +
        `tef-format-notes.md §23) and a data[4] value outside the confirmed gesture set is unattributed too; ` +
        `the data[4] GESTURE values (0x01 hammer-on / 0x02 pull-off / 0x03 slide / 0x05 brush) ARE attributed ` +
        `(${gestureNoteCount} notes this file — §23 amendment, owner answer 2026-12-26); ` +
        `the unattributed bytes ride the extras bag`,
    );
  }

  if (percussionAnchoredChordCount > 0) {
    warnings.push(
      `${percussionAnchoredChordCount} chord component(s) anchor to a percussion track (outside the model); ` +
        `they were not decoded into chord events and ride the carry path (IR-2)`,
    );
  }

  // Percussion-track note components → extras (the track itself is
  // outside the model).
  for (const note of percussionNoteExtras) {
    extras.add('v2-percussion-note', note.start, note.span, {
      region: `percussion track, ${note.measure}:${note.position}`,
    });
  }

  // ---- Time signatures: initial event + changes (sorted by measure) ----
  const timeSignatures: TimeSignature[] = [
    { measureIndex: 0, numerator, denominator },
    ...tsChanges
      .slice()
      .sort((a, b) => a.measure - b.measure)
      .map((change) => ({
        measureIndex: change.measure,
        numerator: change.numerator,
        denominator: change.denominator,
      })),
  ];
  // v2 carries no per-measure key data (keys live in the prose fields);
  // keySignatures stays absent.

  // §22: the text anchors. ONE entry per position reference (reference
  // stream order), then the UNREFERENCED bodies in body order — the
  // TablEdit shape (one body referenced N× renders N×; the v3 corpus
  // proves the multi-reference pattern for chord bodies). The slot is
  // the house conversion (document-builder's onset formula): floor(
  // position × slots / nativeGrid). v2 native positions decode on the
  // INITIAL signature's grid (decodeV2Position's own contract); the
  // slot side uses the anchor measure's signature — a mid-song
  // signature change before a text anchor is the recorded §22d
  // residual. A negative native position (the tsMove quirk) keeps the
  // measure anchor but drops the slot (never mint a negative offset).
  const signatureAt = (measure: number): TimeSignature => {
    let current = timeSignatures[0];
    for (const candidate of timeSignatures) {
      if (candidate.measureIndex <= measure) {
        current = candidate;
      }
    }
    return current;
  };
  const referencedBodies = new Set<number>();
  const anchoredTexts: TextSection[] = [];
  for (const ref of textPositionRefs) {
    referencedBodies.add(ref.referenceIndex);
    const signature = signatureAt(ref.measure);
    const slot = Math.floor(
      (ref.position *
        slotsPerMeasure(signature.numerator, signature.denominator)) /
        tsSize,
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

  const sortedTempo: TempoEvent[] = [
    tempoEvents[0],
    ...tempoEvents.slice(1).sort((a, b) => a.measureIndex - b.measureIndex),
  ];

  // Percussion tracks are filtered out of the model track list (their
  // preservation happened at extras time — IR-2).
  const modelTracks: DecodedTrack[] = tracks.flatMap((t, index) => {
    if (t.isPercussion) {
      return [];
    }
    return [
      {
        id: `tef-track-${index}`,
        name: t.name,
        instrument: resolutions[index]!.ref,
        measureCount,
        notes: placements[index],
      },
    ];
  });

  return {
    metadata: {
      title: title.text,
      author: author.text,
      comments: comments.text,
      notes: notesBlob,
      initialBpm,
      usedUtf8,
    },
    tempo: sortedTempo,
    timeSignatures,
    chords: chordEvents,
    ...(chordsCount > 0 ? { chordDefinitions } : {}),
    ...(textsCount > 0 ? { texts: anchoredTexts } : {}),
    tracks: modelTracks,
    warnings,
  };
}
