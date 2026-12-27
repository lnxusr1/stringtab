#!/usr/bin/env node
/**
 * P3.4 multi-track fixture generator.
 *
 * Authors specs/fixtures/tef-samples/synthetic/synthetic-multitrack-v3.tef:
 * the grid-legal MIXED-INSTRUMENT song the P3.4 e2e + the Phase 3 exit
 * criterion ("a mixed-instrument song (e.g. guitar + mandolin + banjo)
 * imports ..., renders all tracks, edits per-track, and re-exports")
 * run on.
 *
 * WHY SYNTHETIC (recorded, mirrors the P3.3 chord-fixture precedent):
 * EVERY multi-track corpus sample is polyphonic — its measures carry
 * more note slots than the grid holds (tef-format-notes §18e), and
 * layoutTrack's overfull guard fails LOUD by design. Importing one
 * through the UI crashes the editor view by design; P3.4 must not
 * paper over that (§18e stays recorded). The corpus decode half of
 * the criterion is pinned by corpus-sweep.test.ts (tab-dooley
 * 4 tracks, leaning 2, WhenTheRoll 4, ...); this fixture carries the
 * render/edit/re-export half with grid-legal material.
 *
 * The song: 8 measures, 4/4, 120 BPM, key G (the corpus-standard
 * annotation — leaning/unclouded_day/mountain_music carry m0:G),
 * THREE tracks:
 *   1. Guitar (Standard E)      — 6 strings, no courses/drone;
 *   2. Mandolin (Standard GDAE) — 8 strings, 4 unison courses;
 *   3. Banjo (Open G)           — 5 strings, 2 courses + drone last.
 * Every measure of every track is grid-legal (the overfull guard's
 * precondition) and m7 leaves the second half empty — the per-track
 * edit targets.
 *
 * Clean room: every byte is authored from the encoding documented in
 * specs/tef-format-notes.md §10/§12 + the P2.6/P2.7 writer pins
 * (§16c) — no reference-parser code involved. Same construction as
 * build-synthetic.mjs (the v3 section).
 *
 * Usage: node tools/tef-fixtures/build-multitrack-fixture.mjs
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(repoRoot, 'specs/fixtures/tef-samples/synthetic');
mkdirSync(outDir, { recursive: true });

// ---------------------------------------------------------------------------
// Song constants
// ---------------------------------------------------------------------------

const BPM = 120;
const MEASURES = 8;

/** v3 location units (notes §6/§10 pins): 8 per string slot, 32 per
 *  position per string, 16 sixteenth positions per 4/4 measure. */
const VALUE_PER_STRING = 8;
const VALUE_PER_POSITION_FACTOR = 32;
const POSITIONS_PER_FOUR_FOUR = 16;

// Tuning bytes (96 − open pitch, tab-line order: string 1 = top line
// first; the banjo drone is last — notes §8/§10).
const GUITAR_STANDARD_E = [0x20, 0x25, 0x29, 0x2e, 0x33, 0x38]; // e B G D A E
// Tab-line order (string 1 = top line first), like the guitar above:
// the HIGHEST course leads — E5 E5 A4 A4 D4 D4 G3 G3 (the internal
// string order of the mandolin preset is the REVERSE, G→E; the codec
// stores tab-line order — mandolin.ts's codec note, WhenTheRoll's
// `14 1b 22 29` course bytes are E A D G on the same reading).
const MANDOLIN_GDAE = [0x14, 0x14, 0x1b, 0x1b, 0x22, 0x22, 0x29, 0x29]; // E5 E5 A4 A4 D4 D4 G3 G3
const BANJO_OPEN_G = [0x22, 0x25, 0x29, 0x2e, 0x1d]; // D4 B3 G3 D3 g4 (drone last)

const TOTAL_STRINGS =
  GUITAR_STANDARD_E.length + MANDOLIN_GDAE.length + BANJO_OPEN_G.length; // 19

/** Location units per position (the string count scales it). */
const VALUE_PER_POSITION = VALUE_PER_POSITION_FACTOR * TOTAL_STRINGS; // 608
/** Location units per 4/4 measure. */
const MEASURE_SIZE = VALUE_PER_POSITION * POSITIONS_PER_FOUR_FOUR; // 9728

/** Global string base per track (the location space spans tracks in
 *  order — the serializer's trackBaseStringIndex rule, §18b). */
const GUITAR_BASE = 0;
const MANDOLIN_BASE = GUITAR_BASE + GUITAR_STANDARD_E.length; // 6
const BANJO_BASE = MANDOLIN_BASE + MANDOLIN_GDAE.length; // 14

function location(measure, position, stringGlobal) {
  return (
    measure * MEASURE_SIZE +
    position * VALUE_PER_POSITION +
    stringGlobal * VALUE_PER_STRING
  );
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

/** Note record (12 bytes): location LE32 + type + b0..b6. Type =
 *  fret + 1 (bit 5 clear — no fret offset); b0 = (dynamics << 5) |
 *  duration class (F = 2, the gt-fixture writer default). */
function noteRecord(loc, fret, durationEnum) {
  const type = (fret + 1) & 0x1f;
  const b0 = (2 << 5) | durationEnum;
  return [...u32(loc), type, b0, 0, 0, 0, 0, 0, 0];
}

// Duration class enum (notes §10 / core duration table).
const W = 0; // whole
const H = 3; // half
const DQ = 4; // dotted quarter
const Q = 6; // quarter
const E = 9; // eighth

// ---------------------------------------------------------------------------
// The note patterns (grid-legal: every measure sums to exactly 16 slots)
// ---------------------------------------------------------------------------

/**
 * The shared rhythm skeleton (positions in sixteenths; file-string +
 * fret vary per track so each track is visually distinct):
 *  m0: 4 quarters | m1: 2 halves | m2: 8 eighths | m3: dotted-quarter
 *  + eighth + 2 quarters | m4: 4 quarters | m5: whole | m6: 8 eighths
 *  | m7: 2 quarters + 8 EMPTY slots (the per-track edit targets).
 *
 * Explicit per-track patterns below (readability: the fixture is
 * review material). One note: [position, fileString, fret, duration].
 */
const GUITAR_PATTERN = [
  // m0
  [0, 0, 0, Q],
  [4, 1, 2, Q],
  [8, 2, 1, Q],
  [12, 3, 0, Q],
  // m1
  [0, 4, 0, H],
  [8, 5, 2, H],
  // m2
  [0, 0, 0, E],
  [2, 1, 1, E],
  [4, 2, 2, E],
  [6, 3, 3, E],
  [8, 4, 1, E],
  [10, 5, 0, E],
  [12, 0, 2, E],
  [14, 1, 0, E],
  // m3
  [0, 2, 0, DQ],
  [6, 3, 1, E],
  [8, 4, 2, Q],
  [12, 5, 0, Q],
  // m4
  [0, 5, 0, Q],
  [4, 4, 2, Q],
  [8, 3, 1, Q],
  [12, 2, 0, Q],
  // m5
  [0, 0, 0, W],
  // m6
  [0, 1, 0, E],
  [2, 2, 1, E],
  [4, 3, 2, E],
  [6, 4, 3, E],
  [8, 5, 0, E],
  [10, 0, 1, E],
  [12, 1, 2, E],
  [14, 2, 0, E],
  // m7 (second half empty — edit targets)
  [0, 3, 0, Q],
  [4, 2, 2, Q],
];

const MANDOLIN_PATTERN = [
  // m0
  [0, 0, 0, Q],
  [4, 2, 0, Q],
  [8, 4, 0, Q],
  [12, 6, 0, Q],
  // m1
  [0, 7, 0, H],
  [8, 5, 0, H],
  // m2
  [0, 0, 0, E],
  [2, 1, 0, E],
  [4, 2, 2, E],
  [6, 3, 2, E],
  [8, 4, 0, E],
  [10, 5, 0, E],
  [12, 6, 2, E],
  [14, 7, 2, E],
  // m3
  [0, 0, 0, DQ],
  [6, 1, 0, E],
  [8, 2, 0, Q],
  [12, 3, 2, Q],
  // m4
  [0, 4, 0, Q],
  [4, 5, 0, Q],
  [8, 6, 2, Q],
  [12, 7, 2, Q],
  // m5
  [0, 0, 0, W],
  // m6
  [0, 7, 2, E],
  [2, 6, 2, E],
  [4, 5, 0, E],
  [6, 4, 0, E],
  [8, 3, 2, E],
  [10, 2, 2, E],
  [12, 1, 0, E],
  [14, 0, 0, E],
  // m7 (second half empty)
  [0, 1, 0, Q],
  [4, 0, 2, Q],
];

const BANJO_PATTERN = [
  // m0
  [0, 0, 0, Q],
  [4, 1, 0, Q],
  [8, 2, 0, Q],
  [12, 3, 0, Q],
  // m1: the drone (file string 4) carries a half.
  [0, 4, 0, H],
  [8, 3, 2, H],
  // m2
  [0, 0, 0, E],
  [2, 1, 0, E],
  [4, 2, 0, E],
  [6, 3, 2, E],
  [8, 4, 0, E],
  [10, 3, 2, E],
  [12, 2, 0, E],
  [14, 1, 0, E],
  // m3
  [0, 0, 0, DQ],
  [6, 4, 0, E],
  [8, 1, 2, Q],
  [12, 2, 0, Q],
  // m4
  [0, 3, 0, Q],
  [4, 2, 2, Q],
  [8, 1, 0, Q],
  [12, 0, 2, Q],
  // m5: whole-note drone.
  [0, 4, 0, W],
  // m6
  [0, 4, 0, E],
  [2, 3, 2, E],
  [4, 2, 0, E],
  [6, 1, 0, E],
  [8, 0, 2, E],
  [10, 1, 0, E],
  [12, 2, 2, E],
  [14, 3, 0, E],
  // m7 (second half empty; the drone closes it)
  [0, 0, 0, Q],
  [4, 4, 0, Q],
];

/** Measure index per note (the patterns are per-measure runs). */
function withMeasures(pattern) {
  // The pattern above is a flat per-measure list; regroup by the
  // rhythm skeleton: m0(4) m1(2) m2(8) m3(4) m4(4) m5(1) m6(8) m7(2).
  const sizes = [4, 2, 8, 4, 4, 1, 8, 2];
  const out = [];
  let index = 0;
  sizes.forEach((size, measure) => {
    for (let i = 0; i < size; i++) {
      out.push({ measure, note: pattern[index++] });
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// File assembly (the build-synthetic.mjs v3 construction)
// ---------------------------------------------------------------------------

function trackBlock(stringCount, tuning, name) {
  const block = new Array(68).fill(0);
  block[0] = stringCount;
  block[8] = stringCount === 5 ? 105 : stringCount === 8 ? 43 : 25; // GM: banjo / accoustic guitar / guitar (diagnostic only)
  block[11] = 0; // transposition
  block[12] = 0; // capo
  block[14] = 0x0c; // middle-C offset byte
  block[15] = 0x10; // flags1 (gt pattern)
  block[17] = 7; // pan
  block[18] = 0; // volume
  tuning.forEach((b, i) => {
    block[20 + i] = b;
  });
  const nameBytes = Buffer.from(name, 'utf-8');
  nameBytes.forEach((b, i) => {
    block[32 + i] = b;
  });
  return block;
}

function build() {
  const header = new Array(256).fill(0);
  header[2] = 0x05;
  header[3] = 0x03; // major version 3
  header[4] = 0xa1;
  header[6] = BPM & 0xff;
  header[7] = (BPM >> 8) & 0xff;
  header[28] = 0x01;
  header[29] = 0x03;
  header[56] = 0x74; // tbed
  header[57] = 0x62;
  header[58] = 0x65;
  header[59] = 0x64;

  const title = shortString('synthetic-multitrack-v3');
  const author = shortString('StringTab P3.4 synthetic fixtures');
  const comments = shortString(
    'mixed-instrument grid-legal material: guitar + mandolin + banjo',
  );
  const notes = shortString('');
  const lyrics = shortString('');

  // Measures block: 8 × 4/4, key byte 01 (G — the corpus-standard
  // annotation; decode collapses the run into one m0 event).
  const measuresBlock = [
    ...u16(12), // block size (per-measure = 8)
    ...u16(MEASURES),
    ...u32(0), // the 4 skipped bytes (gt pattern)
  ];
  for (let m = 0; m < MEASURES; m++) {
    measuresBlock.push(0x00, 0x00, 0x01, 0x40, 0x04, 0x04, 0x00, 0x00); // key=01 (G), 4/4
  }

  // Track section: 3 × 68-byte blocks.
  const trackSectionPrefix = [...u16(68), ...u16(3)];
  const tracks = [
    trackBlock(
      GUITAR_STANDARD_E.length,
      GUITAR_STANDARD_E,
      'Guitar (Standard E)',
    ),
    trackBlock(MANDOLIN_GDAE.length, MANDOLIN_GDAE, 'Mandolin (Standard GDAE)'),
    trackBlock(BANJO_OPEN_G.length, BANJO_OPEN_G, 'Banjo (Open G)'),
  ];

  const printMeta = [0x00, 0x00, ...new Array(256).fill(0)];

  // Components: the three tracks' notes, ordered by (measure,
  // position) — the builder sorts by position within a measure, so
  // file order is the placement order.
  const components = [];
  const tracksSpec = [
    { pattern: GUITAR_PATTERN, base: GUITAR_BASE },
    { pattern: MANDOLIN_PATTERN, base: MANDOLIN_BASE },
    { pattern: BANJO_PATTERN, base: BANJO_BASE },
  ];
  // Measure-major file order (the builder sorts by position within a
  // measure, so the cross-track order within a measure is harmless;
  // measure-major simply reads better as review material).
  for (let measure = 0; measure < MEASURES; measure++) {
    for (const spec of tracksSpec) {
      const placed = withMeasures(spec.pattern)
        .filter((entry) => entry.measure === measure)
        .sort((a, b) => a.note[0] - b.note[0]);
      for (const placedNote of placed) {
        const [position, fileString, fret, duration] = placedNote.note;
        components.push(
          ...noteRecord(
            location(measure, position, spec.base + fileString),
            fret,
            duration,
          ),
        );
      }
    }
  }
  components.push(...u32(-1 >>> 0)); // footer: LE32 -1

  // Section offsets.
  const textFieldsStart = 256;
  const titleStart = textFieldsStart;
  const authorStart = titleStart + title.length;
  const commentsStart = authorStart + author.length;
  const notesStart = commentsStart + comments.length;
  const lyricsStart = notesStart + notes.length;
  const measuresStart = lyricsStart + lyrics.length; // no chord-defs section (@88 stays 0)
  const tracksStart = measuresStart + measuresBlock.length;
  const printStart =
    tracksStart +
    trackSectionPrefix.length +
    tracks.reduce((sum, block) => sum + block.length, 0);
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
    Buffer.from(measuresBlock),
    Buffer.from(trackSectionPrefix),
    ...tracks.map((block) => Buffer.from(block)),
    Buffer.from(printMeta),
    Buffer.from(components),
  ];
  return new Uint8Array(Buffer.concat(parts));
}

const bytes = build();
const outPath = join(outDir, 'synthetic-multitrack-v3.tef');
writeFileSync(outPath, bytes);
console.log(`wrote ${outPath} (${bytes.length} bytes)`);
