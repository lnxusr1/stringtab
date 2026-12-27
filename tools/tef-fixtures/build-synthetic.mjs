#!/usr/bin/env node
/**
 * Synthetic TEF technique fixtures generator (P2.6 / P0.2h residual a).
 *
 * Authors the two synthetic .tef files under
 * specs/fixtures/tef-samples/synthetic/ that exercise every FR-4.x
 * technique with ZERO corpus instances (effect1 Vibrato/Tremolo/Tap/
 * Roll/NaturalHarmonic/ArtificialHarmonic — notes §5/§12) plus the full
 * model-visible effect vocabulary, ties, grace notes, rests, and the
 * documented v2 effect1-high-bit decision case. These are P3.2
 * verification material.
 *
 * Clean room: every byte is authored from the encoding documented in
 * specs/tef-format-notes.md §10/§12 — no reference-parser code involved.
 *
 * Usage: node tools/tef-fixtures/build-synthetic.mjs
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(repoRoot, 'specs/fixtures/tef-samples/synthetic');
mkdirSync(outDir, { recursive: true });

// ---------------------------------------------------------------------------
// Family A (v3) fixture
// ---------------------------------------------------------------------------

const BANJO_OPEN_G_TUNING = [0x22, 0x25, 0x29, 0x2e, 0x1d]; // D4 B3 G3 D3 g4 (drone last)
const STRINGS = 5;
const MEASURES = 4;
const BPM = 120;

/** location = measure*2560 + position*160 + stringGlobal*8 (5 strings, 4/4). */
function v3Location(measure, position, stringGlobal) {
  return measure * 2560 + position * 160 + stringGlobal * 8;
}

function u16(value) {
  return [value & 0xff, (value >> 8) & 0xff];
}

function u32(value) {
  return [
    value & 0xff,
    (value >> 8) & 0xff,
    (value >> 16) & 0xff,
    (value >> 24) & 0xff,
  ];
}

function shortString(text) {
  // LE16 length INCLUDING the terminator (notes §12).
  const bytes = [...Buffer.from(text, 'utf-8'), 0];
  return [...u16(bytes.length), ...bytes];
}

function noteRecord(location, type, b0, b1, b2, b3, b4, b5, b6) {
  return [...u32(location), type, b0, b1, b2, b3, b4, b5, b6];
}

function restRecord(location, durationEnum) {
  return [...u32(location), 0x33, durationEnum, 0, 0, 0, 0, 0, 0];
}

/** Chord component record (0x35): [location LE32][type][refIndex LE16][b2..b6].
 *  P3.3 decode (tef-format-notes §18a): a component whose referenced def
 *  is NAMED and whose tail (b2..b6) is zero decodes into a ChordEvent;
 *  anything else rides the extras bag. */
function chordRecord(location, refIndex, tail = [0, 0, 0, 0, 0]) {
  return [
    ...u32(location),
    0x35,
    refIndex & 0xff,
    (refIndex >> 8) & 0xff,
    ...tail,
  ];
}

/** One 36-byte chord-definition record (§18a): 14-byte fret string +
 *  16-byte name + `00 01` pad + 4-byte zero tail. Frets: value or 0xff
 *  (unused string); tab-line order (string 1 first). */
function chordDefRecord(frets, name) {
  const fretBytes = frets.map((fret) => (fret === null ? 0xff : fret));
  if (fretBytes.length !== 14) {
    throw new Error('chord def fret string must be 14 bytes');
  }
  const nameBytes = [...Buffer.from(name, 'utf-8'), 0];
  if (nameBytes.length > 16) {
    throw new Error('chord def name must fit 16 bytes with terminator');
  }
  const nameField = [...nameBytes, ...new Array(16 - nameBytes.length).fill(0)];
  return [...fretBytes, ...nameField, 0x00, 0x01, 0, 0, 0, 0];
}

// P3.3 chord material: Open G banjo Am voicing (the leaning-corpus
// decode verified 02 01 02 02 = E-C-A-E = Am; tef-format-notes §18a),
// plus an UNNAMED shape def (the carry-path case — NKY/OON/TWIW
// lesson packs) and the two unknown-component cases (unnamed ref,
// non-zero tail).

// Dynamics: b0 = (dynamics << 5) | durationEnum.
const F = 2; // writer default ('F' in the gt fixtures)

const v3Components = [
  // m0: the zero-corpus-instance effect1 codes, one per beat.
  noteRecord(v3Location(0, 0, 0), 0x01, (F << 5) | 6, 0x0a, 0, 0, 0, 0, 0), // str0 f0 quarter Vibrato(10)
  noteRecord(v3Location(0, 4, 1), 0x03, (F << 5) | 9, 0x0b, 0, 0, 0, 0, 0), // str1 f2 eighth Tremolo(11)
  noteRecord(v3Location(0, 8, 2), 0x05, (0 << 5) | 12, 0x09, 0, 0, 0, 0, 0), // str2 f4 sixteenth Tap(9), dyn 0 (fff)
  noteRecord(v3Location(0, 12, 3), 0x06, (F << 5) | 12, 0x0e, 0, 0, 0, 0, 0), // str3 f5 sixteenth Roll(14)
  // m1: harmonics + bends + a double-attribution note (bend + effect3).
  noteRecord(v3Location(1, 0, 0), 0x08, (F << 5) | 4, 0x06, 0, 0, 0, 0, 0), // str0 f7 dotted quarter NaturalHarmonic(6)
  noteRecord(v3Location(1, 6, 1), 0x01, (F << 5) | 6, 0x07, 0, 0, 0, 0, 0), // str1 f0 quarter ArtificialHarmonic(7)
  noteRecord(v3Location(1, 10, 2), 0x04, (F << 5) | 6, 0x0c, 0, 0x6c, 0, 0, 0), // str2 f3 quarter Bend(12) + effect3 NaturalHarmonic(6) -> extras
  noteRecord(v3Location(1, 14, 3), 0x02, (7 << 5) | 9, 0x0d, 0, 0, 0, 0, 0), // str3 f1 eighth BendRelease(13), dyn 7 (ppp)
  // m2: tie pair (provisional bit mapping), grace note, rest.
  noteRecord(v3Location(2, 0, 0), 0x05, (F << 5) | 6, 0, 0, 0, 0, 0, 0x20), // str0 f4 quarter, tie STARTS (bit5, bit1 clear)
  noteRecord(v3Location(2, 4, 0), 0x05, (F << 5) | 6, 0, 0, 0, 0, 0, 0x22), // str0 f4 quarter, tie STOPS (bit5, bit1 set)
  noteRecord(v3Location(2, 8, 1), 0x43, (F << 5) | 9, 0, 0, 0, 0, 0, 0), // str1 f2 eighth, GRACE (type bit6)
  restRecord(v3Location(2, 12, 0), 6), // rest: quarter
  // m3: drone whole note + effect2/effect3 vocabulary.
  noteRecord(v3Location(3, 0, 4), 0x01, (F << 5) | 3, 0, 0, 0x01, 0, 0, 0), // drone f0 half, effect2 LetRing(1)
  noteRecord(v3Location(3, 8, 0), 0x06, (F << 5) | 6, 0x03, 0, 0x10, 0, 0, 0), // str0 f5 quarter Slide(3) + effect3 HammerOn(1)
  noteRecord(v3Location(3, 12, 2), 0x02, (5 << 5) | 11, 0, 0, 0x02, 0, 0, 0), // str2 f1 eighth triplet Slap(2), dyn 5
  // P3.3 chord components: m1 beat 1 -> def 0 (Am, NAMED, zero tail)
  // decodes into the model; m1 pos 4 -> def 1 (UNNAMED) and m2 pos 0
  // with a non-zero tail byte are unknown constructs -> extras bag.
  chordRecord(v3Location(1, 0, 0), 0),
  chordRecord(v3Location(1, 4, 1), 1),
  chordRecord(v3Location(2, 0, 0), 0, [1, 0, 0, 0, 0]),
  ...u32(-1 >>> 0), // footer: LE32 -1
];

function buildV3Fixture() {
  const header = new Array(256).fill(0);
  // Preamble (gt-pattern; the residual bytes ride along in the source).
  header[0] = 0x00;
  header[1] = 0x00;
  header[2] = 0x05;
  header[3] = 0x03; // major version
  header[4] = 0xa1;
  header[5] = 0x00;
  header[6] = BPM & 0xff;
  header[7] = (BPM >> 8) & 0xff;
  header[28] = 0x01;
  header[29] = 0x03;
  // Magic.
  header[56] = 0x74; // t
  header[57] = 0x62; // b
  header[58] = 0x65; // e
  header[59] = 0x64; // d

  const title = shortString('synthetic-techniques-v3');
  const author = shortString('StringTab P2.6 synthetic fixtures');
  const comments = shortString('');
  const notes = shortString('');
  const lyrics = shortString('');

  const measuresBlock = [
    ...u16(12), // block size (per-measure = 8)
    ...u16(MEASURES),
    ...u32(0), // the 4 skipped bytes (gt pattern)
  ];
  for (let m = 0; m < MEASURES; m++) {
    measuresBlock.push(0x00, 0x00, 0x00, 0x40, 0x04, 0x04, 0x00, 0x00); // flags, res, key=0, res, 4/4
  }

  // Track section: LE16 maxTrackSize + LE16 count + the blocks.
  const trackSectionPrefix = [...u16(68), ...u16(1)];

  const trackName = Buffer.from('Synthetic Banjo', 'utf-8');
  const trackBlock = new Array(68).fill(0);
  trackBlock[0] = STRINGS;
  trackBlock[8] = 105; // GM banjo (corpus-consistent)
  trackBlock[11] = 0; // transposition
  trackBlock[12] = 0; // capo
  trackBlock[14] = 0x0c; // middle-C offset byte (12 -> 0)
  trackBlock[15] = 0x10; // flags1 (gt pattern)
  trackBlock[17] = 7; // pan
  trackBlock[18] = 0; // volume
  BANJO_OPEN_G_TUNING.forEach((b, i) => {
    trackBlock[20 + i] = b;
  });
  trackName.forEach((b, i) => {
    trackBlock[32 + i] = b;
  });
  // name terminator + second-string region stay zero.

  const printMeta = [0x00, 0x00, ...new Array(256).fill(0)]; // empty footer + two 128-byte page headers

  // P3.3 chord definitions section (§18a): structSize 36 + count + the
  // records. Def 0 = Am (Open G banjo voicing), def 1 = unnamed shape
  // (the carry-path case).
  const chordDefs = [
    ...u16(36),
    ...u16(2),
    ...chordDefRecord(
      [2, 1, 2, 2, null, null, null, null, null, null, null, null, null, null],
      'Am',
    ),
    ...chordDefRecord(
      [0, 0, 0, 0, null, null, null, null, null, null, null, null, null, null],
      '',
    ),
  ];

  // Compute section offsets.
  const textFieldsStart = 256;
  const titleStart = textFieldsStart;
  const authorStart = titleStart + title.length;
  const commentsStart = authorStart + author.length;
  const notesStart = commentsStart + comments.length;
  const lyricsStart = notesStart + notes.length;
  const chordDefsStart = lyricsStart + lyrics.length;
  const measuresStart = chordDefsStart + chordDefs.length;
  const tracksStart = measuresStart + measuresBlock.length;
  const printStart =
    tracksStart + trackSectionPrefix.length + trackBlock.length;
  const componentsStart = printStart + printMeta.length;

  const setU32 = (offset, value) => {
    u32(value).forEach((b, i) => {
      header[offset + i] = b;
    });
  };
  setU32(60, componentsStart);
  setU32(64, textFieldsStart);
  setU32(68, titleStart);
  setU32(72, authorStart);
  setU32(76, commentsStart);
  setU32(80, notesStart);
  setU32(92, measuresStart);
  setU32(96, tracksStart);
  setU32(100, printStart);
  setU32(88, chordDefsStart); // P3.3: chord definitions section
  // 84/128/132/140 stay 0 (no text events / reading list / url / copyright).
  header[202] = 4;
  header[203] = 0;
  header[204] = 0x04;
  header[205] = 0x0a;

  const parts = [
    Buffer.from(header),
    Buffer.from(title),
    Buffer.from(author),
    Buffer.from(comments),
    Buffer.from(notes),
    Buffer.from(lyrics),
    Buffer.from(chordDefs),
    Buffer.from(measuresBlock),
    Buffer.from(trackSectionPrefix),
    Buffer.from(trackBlock),
    Buffer.from(printMeta),
    Buffer.from(v3Components.flat()),
  ];
  return Buffer.concat(parts);
}

// ---------------------------------------------------------------------------
// Family B (v2) fixture
// ---------------------------------------------------------------------------

const V2_MEASURES = 2;
const V2_STRINGS = 5;

/** v2 location = measure*(256*S) + stringGlobal*256 + nativePosition.
 *  The two location bytes: data[0] = position low byte, data[1] =
 *  (string + S*measure) — the combined string-measure unit. */
function v2LocationBytes(measure, nativePosition, stringGlobal) {
  const unit = stringGlobal + V2_STRINGS * measure;
  return [nativePosition & 0xff, unit & 0xff];
}

function v2Note(
  measure,
  position,
  stringGlobal,
  fret,
  durationEnum,
  dynamics,
  effect1,
  effect2,
) {
  const [posByte, unitByte] = v2LocationBytes(measure, position, stringGlobal);
  const type = (fret + 1) & 0x1f;
  const durDyn = ((dynamics << 5) | durationEnum) & 0xff;
  return [posByte, unitByte, type, durDyn, effect1 & 0xff, effect2 & 0xff];
}

const v2Components = [
  // m0: zero-corpus-instance codes.
  v2Note(0, 0, 0, 0, 6, F, 10, 0), // str0 f0 quarter Vibrato
  v2Note(0, 64, 1, 2, 9, F, 11, 0), // str1 f2 eighth Tremolo
  v2Note(0, 128, 2, 4, 12, 0, 9, 0), // str2 f4 sixteenth Tap, dyn 0
  v2Note(0, 192, 3, 5, 12, F, 14, 0), // str3 f5 sixteenth Roll
  // m1: harmonics, bends, effect2 vocabulary, the high-bit decision case.
  v2Note(1, 0, 0, 7, 4, F, 6, 0), // str0 f7 dotted quarter NaturalHarmonic
  v2Note(1, 64, 4, 0, 3, F, 7, 0x00), // drone f0 half ArtificialHarmonic(7)
  v2Note(1, 96, 0, 5, 9, F, 0, 0x01), // str0 f5 eighth, effect2 LetRing(1) ONLY
  v2Note(1, 128, 1, 3, 6, F, 12, 0), // str1 f3 quarter Bend
  v2Note(1, 192, 2, 1, 9, F, 13, 0x02), // str2 f1 eighth BendRelease + effect2 Slap(2)
  v2Note(1, 224, 3, 5, 9, F, 3, 0x00), // str3 f5 eighth Slide
  v2Note(1, 240, 0, 2, 9, F, 15, 0x00), // str0 f2 eighth DeadNote
  // High-bit effect1 decision case: Vibrato + bit 7 set -> UNKNOWN,
  // extras bag, never attributed (task decision; tef-format-notes §15).
  v2Note(1, 248, 1, 0, 12, F, 0x8a, 0),
  // Attribute-candidate case: effect1 = 0x20 (bit above the code field)
  // -> UNKNOWN, extras bag.
  v2Note(1, 252, 2, 4, 12, F, 0x20, 0),
  // Chord component (type 0x1C = lower5 28): references chord def 0.
  [0, V2_STRINGS * 1 + 0, 0x1c, 0, 0, 0], // m1, string 0, chord data 0
  // P3.3 (tef-format-notes §18b): a chord at native position 48 snaps
  // to the v3 sixteenth grid (48 × 16/256 = 3) — the snap path has no
  // corpus instance (every named-def corpus chord sits on beat 1).
  [...v2LocationBytes(1, 48, 0), 0x1c, 0, 0, 0], // m1 pos 48 -> grid 3
  // Unnamed-def reference + non-zero tail: unknown constructs -> the
  // carry path (IR-1; §18c). The unnamed case is the NKY/OON/TWIW
  // lesson-pack population; the tail case is the NKY comp-34 pattern.
  [...v2LocationBytes(1, 96, 1), 0x1c, 1, 0, 0], // m1, def 1 (unnamed)
  [...v2LocationBytes(1, 128, 2), 0x1c, 0, 1, 0], // m1, def 0, data[4]=1
];

function buildV2Fixture() {
  const info = new Array(200).fill(0);
  const title = Buffer.from('synthetic-techniques-v2', 'utf-8');
  const author = Buffer.from('StringTab P2.6 synthetic fixtures', 'utf-8');
  const comments = Buffer.from(
    'key of G, synthetic technique exercises',
    'utf-8',
  );
  title.forEach((b, i) => {
    info[i] = b;
  });
  let offset = title.length + 1;
  author.forEach((b, i) => {
    info[offset + i] = b;
  });
  offset += author.length + 1;
  comments.forEach((b, i) => {
    info[offset + i] = b;
  });

  const header = new Array(56).fill(0);
  header[0] = V2_MEASURES & 0xff; // measureCount LE16 @200
  header[1] = (V2_MEASURES >> 8) & 0xff;
  header[2] = 4; // numerator @202
  header[4] = 4; // denominator @204
  header[20] = BPM & 0xff; // tempo LE16 @220
  header[21] = (BPM >> 8) & 0xff;
  header[22] = 0; // repeats
  header[28] = 1; // texts: 1
  header[34] = 0; // percussions
  header[35] = 0; // rhythms
  header[36] = 2; // chords: 2 definitions (P3.3: Am + unnamed shape)
  header[38] = 0; // hasNotes
  header[40] = V2_STRINGS; // songStrings @240
  header[41] = 0; // trackCount byte (0 -> 1 track)

  // Text section: length byte + flag byte + chars + trailing byte.
  const textChars = Buffer.from('verse: synthetic', 'utf-8');
  const textSection = [1 + textChars.length, 0x00, ...textChars, 0x00];

  // Chord definitions (P3.3): 14 fret-string + 16 name + 2 pad = 32
  // bytes each. Def 0 = Am — the Open G banjo voicing the leaning
  // corpus decode verified (02 01 02 02 = E-C-A-E; §18a). The P2.6
  // fixture's arbitrary fret string is corrected here now that the
  // layout is decoded. Def 1 = unnamed shape (carry-path case).
  const chordDef0 = chordDefRecord(
    [2, 1, 2, 2, null, null, null, null, null, null, null, null, null, null],
    'Am',
  );
  const chordDef1 = chordDefRecord(
    [0, 0, 0, 0, null, null, null, null, null, null, null, null, null, null],
    '',
  );
  // v2 records are 32 bytes: the 36-byte v3 helper's pad + tail are
  // trimmed (the v2 pad is `00 01` per the corpus-clean files).
  const chordDefV2 = (record) => record.slice(0, 32);

  // Track block: 50 bytes.
  const trackName = Buffer.from('Synthetic Banjo', 'utf-8');
  const track = new Array(50).fill(0);
  track[0] = V2_STRINGS;
  track[6] = 0; // type: fretted
  track[8] = 105; // GM banjo
  track[12] = 0; // capo
  track[17] = 7; // pan
  BANJO_OPEN_G_TUNING.forEach((b, i) => {
    track[20 + i] = b;
  });
  trackName.forEach((b, i) => {
    track[32 + i] = b;
  });

  const componentCountBytes = u16(v2Components.length);
  const parts = [
    Buffer.from(info),
    Buffer.from(header),
    Buffer.from(componentCountBytes),
    Buffer.from(v2Components.flat()),
    Buffer.from(textSection),
    Buffer.from(chordDefV2(chordDef0)),
    Buffer.from(chordDefV2(chordDef1)),
    Buffer.from(track),
  ];
  return Buffer.concat(parts);
}

// ---------------------------------------------------------------------------
// P3.3 chord fixtures (synthetic-chords-v3 / synthetic-chords-v2)
// ---------------------------------------------------------------------------
//
// Purpose-built chord verification material: sparse GRID-LEGAL notes
// (the technique fixtures' dense voices are parse/round-trip material
// only — they overflow the 4/4 grid and never rendered) + the chord
// construct matrix: named defs with the corpus-verified Open G
// voicings (§18a), an UNNAMED def (the NKY/OON/TWIW carry case), a
// non-zero-tail component (the NKY comp-34 case), the v2 position
// snap (exact + rounding cases), and multi-position events.

const CHORDS_V3_MEASURES = 4;
const CHORDS_V2_MEASURES = 2;

// Open G banjo voicings the leaning/unclouded_day corpus decode
// verified (tef-format-notes §18a): Am = 02 01 02 02 (E-C-A-E),
// C = 02 01 00 02 (E-C-G-E), G = 00 00 00 00 (all open).
const CHORD_FRET_AM = [
  2,
  1,
  2,
  2,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
];
const CHORD_FRET_C = [
  2,
  1,
  0,
  2,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
];
const CHORD_FRET_G = [
  0,
  0,
  0,
  0,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
];

function buildChordsV3Fixture() {
  const header = new Array(256).fill(0);
  header[0] = 0x00;
  header[1] = 0x00;
  header[2] = 0x05;
  header[3] = 0x03; // major version
  header[4] = 0xa1;
  header[5] = 0x00;
  header[6] = BPM & 0xff;
  header[7] = (BPM >> 8) & 0xff;
  header[28] = 0x01;
  header[29] = 0x03;
  header[56] = 0x74; // t
  header[57] = 0x62; // b
  header[58] = 0x65; // e
  header[59] = 0x64; // d

  const title = shortString('synthetic-chords-v3');
  const author = shortString('StringTab P3.3 synthetic chord fixture');
  const comments = shortString('');
  const notes = shortString('');
  const lyrics = shortString('');

  const measuresBlock = [
    ...u16(12), // block size (per-measure = 8)
    ...u16(CHORDS_V3_MEASURES),
    ...u32(0), // the 4 skipped bytes (gt pattern)
  ];
  for (let m = 0; m < CHORDS_V3_MEASURES; m++) {
    measuresBlock.push(0x00, 0x00, 0x00, 0x40, 0x04, 0x04, 0x00, 0x00);
  }

  const trackSectionPrefix = [...u16(68), ...u16(1)];
  const trackName = Buffer.from('Synthetic Banjo', 'utf-8');
  const trackBlock = new Array(68).fill(0);
  trackBlock[0] = STRINGS;
  trackBlock[8] = 105; // GM banjo (corpus-consistent)
  trackBlock[14] = 0x0c; // middle-C offset byte (12 -> 0)
  trackBlock[15] = 0x10; // flags1 (gt pattern)
  trackBlock[17] = 7; // pan
  BANJO_OPEN_G_TUNING.forEach((b, i) => {
    trackBlock[20 + i] = b;
  });
  trackName.forEach((b, i) => {
    trackBlock[32 + i] = b;
  });

  const printMeta = [0x00, 0x00, ...new Array(256).fill(0)];

  // Chord definitions: Am + G + UNNAMED (the carry case).
  const chordDefs = [
    ...u16(36),
    ...u16(3),
    ...chordDefRecord(CHORD_FRET_AM, 'Am'),
    ...chordDefRecord(CHORD_FRET_G, 'G'),
    ...chordDefRecord(CHORD_FRET_G, ''),
  ];

  const textFieldsStart = 256;
  const titleStart = textFieldsStart;
  const authorStart = titleStart + title.length;
  const commentsStart = authorStart + author.length;
  const notesStart = commentsStart + comments.length;
  const lyricsStart = notesStart + notes.length;
  const chordDefsStart = lyricsStart + lyrics.length;
  const measuresStart = chordDefsStart + chordDefs.length;
  const tracksStart = measuresStart + measuresBlock.length;
  const printStart =
    tracksStart + trackSectionPrefix.length + trackBlock.length;
  const componentsStart = printStart + printMeta.length;

  const setU32 = (offset, value) => {
    u32(value).forEach((b, i) => {
      header[offset + i] = b;
    });
  };
  setU32(60, componentsStart);
  setU32(64, textFieldsStart);
  setU32(68, titleStart);
  setU32(72, authorStart);
  setU32(76, commentsStart);
  setU32(80, notesStart);
  setU32(88, chordDefsStart);
  setU32(92, measuresStart);
  setU32(96, tracksStart);
  setU32(100, printStart);
  header[202] = 4;
  header[203] = 0;
  header[204] = 0x04;
  header[205] = 0x0a;

  // Grid-legal sparse notes + the chord component matrix. Component
  // order keeps measures ascending (v3 has no epoch accumulator, but
  // the v2 sibling needs it).
  const components = [
    // m0: drone whole note; chords at beat 1 (Am) + beat 3 (G).
    noteRecord(v3Location(0, 0, 4), 0x01, (F << 5) | 0, 0, 0, 0, 0, 0, 0),
    chordRecord(v3Location(0, 0, 0), 0),
    chordRecord(v3Location(0, 8, 2), 1),
    // m1: four quarters (full); chord at pos 4 (Am) + the two
    // unknown constructs (unnamed ref, non-zero tail).
    noteRecord(v3Location(1, 0, 0), 0x01, (F << 5) | 6, 0, 0, 0, 0, 0, 0),
    noteRecord(v3Location(1, 4, 1), 0x01, (F << 5) | 6, 0, 0, 0, 0, 0, 0),
    noteRecord(v3Location(1, 8, 2), 0x01, (F << 5) | 6, 0, 0, 0, 0, 0, 0),
    noteRecord(v3Location(1, 12, 3), 0x01, (F << 5) | 6, 0, 0, 0, 0, 0, 0),
    chordRecord(v3Location(1, 4, 1), 0),
    chordRecord(v3Location(1, 8, 3), 2),
    chordRecord(v3Location(1, 12, 0), 1, [1, 0, 0, 0, 0]),
    // m2: drone whole note + beat-1 Am chord.
    noteRecord(v3Location(2, 0, 4), 0x01, (F << 5) | 0, 0, 0, 0, 0, 0, 0),
    chordRecord(v3Location(2, 0, 0), 0),
    // m3: empty.
    ...u32(-1 >>> 0), // footer: LE32 -1
  ];

  const parts = [
    Buffer.from(header),
    Buffer.from(title),
    Buffer.from(author),
    Buffer.from(comments),
    Buffer.from(notes),
    Buffer.from(lyrics),
    Buffer.from(chordDefs),
    Buffer.from(measuresBlock),
    Buffer.from(trackSectionPrefix),
    Buffer.from(trackBlock),
    Buffer.from(printMeta),
    Buffer.from(components.flat()),
  ];
  return Buffer.concat(parts);
}

function buildChordsV2Fixture() {
  const info = new Array(200).fill(0);
  const title = Buffer.from('synthetic-chords-v2', 'utf-8');
  const author = Buffer.from('StringTab P3.3 synthetic chord fixture', 'utf-8');
  const comments = Buffer.from('key of G, synthetic chord exercises', 'utf-8');
  title.forEach((b, i) => {
    info[i] = b;
  });
  let offset = title.length + 1;
  author.forEach((b, i) => {
    info[offset + i] = b;
  });
  offset += author.length + 1;
  comments.forEach((b, i) => {
    info[offset + i] = b;
  });

  const header = new Array(56).fill(0);
  header[0] = CHORDS_V2_MEASURES & 0xff; // measureCount LE16 @200
  header[1] = (CHORDS_V2_MEASURES >> 8) & 0xff;
  header[2] = 4; // numerator @202
  header[4] = 4; // denominator @204
  header[20] = BPM & 0xff; // tempo LE16 @220
  header[21] = (BPM >> 8) & 0xff;
  header[22] = 0; // repeats
  header[28] = 0; // texts: none
  header[34] = 0; // percussions
  header[35] = 0; // rhythms
  header[36] = 2; // chords: 2 definitions (C + unnamed shape)
  header[38] = 0; // hasNotes
  header[40] = V2_STRINGS; // songStrings @240
  header[41] = 0; // trackCount byte (0 -> 1 track)

  // Chord definitions: C (named) + unnamed shape (carry case).
  const chordDef0 = chordDefRecord(CHORD_FRET_C, 'C');
  const chordDef1 = chordDefRecord(CHORD_FRET_G, '');
  const chordDefV2 = (record) => record.slice(0, 32);

  const trackName = Buffer.from('Synthetic Banjo', 'utf-8');
  const track = new Array(50).fill(0);
  track[0] = V2_STRINGS;
  track[6] = 0; // type: fretted
  track[8] = 105; // GM banjo
  track[12] = 0; // capo
  track[17] = 7; // pan
  BANJO_OPEN_G_TUNING.forEach((b, i) => {
    track[20 + i] = b;
  });
  trackName.forEach((b, i) => {
    track[32 + i] = b;
  });

  // Grid-legal sparse notes + the chord matrix. Measures ASCEND
  // (the v2 location decoder carries the mData epoch accumulator —
  // a backwards measure would corrupt it).
  const components = [
    // m0: drone whole note + the snap matrix:
    //   pos 0  -> grid 0 (exact),
    //   pos 48 -> grid 3 (exact: 48 × 16/256),
    //   pos 24 -> grid 2 (ROUNDING: 24 × 16/256 = 1.5 -> 2).
    v2Note(0, 0, 0, 0, 0, F, 0, 0),
    [...v2LocationBytes(0, 0, 1), 0x1c, 0, 0, 0],
    [...v2LocationBytes(0, 48, 1), 0x1c, 0, 0, 0],
    [...v2LocationBytes(0, 24, 2), 0x1c, 0, 0, 0],
    // m1: drone whole note + the two unknown constructs:
    //   unnamed-def ref + non-zero tail (data[4] = 1).
    v2Note(1, 0, 4, 0, 0, F, 0, 0),
    [...v2LocationBytes(1, 96, 0), 0x1c, 1, 0, 0],
    [...v2LocationBytes(1, 128, 2), 0x1c, 0, 1, 0],
  ];

  const componentCountBytes = u16(components.length);
  const parts = [
    Buffer.from(info),
    Buffer.from(header),
    Buffer.from(componentCountBytes),
    Buffer.from(components.flat()),
    Buffer.from(chordDefV2(chordDef0)),
    Buffer.from(chordDefV2(chordDef1)),
    Buffer.from(track),
  ];
  return Buffer.concat(parts);
}

writeFileSync(join(outDir, 'synthetic-techniques-v3.tef'), buildV3Fixture());
writeFileSync(join(outDir, 'synthetic-techniques-v2.tef'), buildV2Fixture());
writeFileSync(join(outDir, 'synthetic-chords-v3.tef'), buildChordsV3Fixture());
writeFileSync(join(outDir, 'synthetic-chords-v2.tef'), buildChordsV2Fixture());
console.log(`wrote synthetic fixtures to ${outDir}`);
