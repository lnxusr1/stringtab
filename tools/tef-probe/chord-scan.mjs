// Chord-data scan across the TEF corpus (P3.3 decode support).
//
// Working tool (not a gate): inventories every chord-bearing construct
// in specs/fixtures/tef-samples/ so the P3.3 decode can be pinned against
// real bytes. Run: node tools/tef-probe/chord-scan.mjs [file...]
//
// v3 (Family A): @88 LE32 = chord-definitions section offset (0 = absent);
//   section = LE16 structSize + LE16 count + structSize*count records.
//   Component stream @60: 12-byte records [loc LE32][type][b0..b6];
//   type 0x35 = chord component, payload[0..1] LE16 = reference index.
// v2 (Family B): header @236 = chords count; sections after the component
//   array: repeats(2n) texts(length-prefixed) percussion(108n+mc)
//   chords(32n: 14 fret-string + 16 name + 2 pad) rhythms(108n+mc) notes...
//   Component: 6 bytes [locLo][locHi][type][d3][d4][d5]; lower5==28 and
//   bit5 clear = chord component, data[3] = chord-definition index.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SAMPLES_DIR = 'specs/fixtures/tef-samples';

function hex(buf, max = 64) {
  const slice = buf.subarray(0, max);
  return Array.from(slice, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

function isFamilyA(source) {
  if (source.byteLength < 60) return false;
  const magic = String.fromCharCode(...Array.from(source.subarray(56, 60)));
  return magic === 'tbed' || magic === 'debt';
}

function scanV3(source, name) {
  const out = { name, family: 'A/v3' };
  const readU32 = (off) =>
    source[off] |
    (source[off + 1] << 8) |
    (source[off + 2] << 16) |
    (source[off + 3] << 24);
  const chordsOffset = readU32(88);
  out.chordsDefOffset = chordsOffset;
  if (chordsOffset !== 0) {
    const structSize = source[chordsOffset] | (source[chordsOffset + 1] << 8);
    const count = source[chordsOffset + 2] | (source[chordsOffset + 3] << 8);
    out.chordDefs = { structSize, count };
    out.chordDefHex = hex(
      source.subarray(
        chordsOffset,
        chordsOffset + Math.min(structSize * count + 4, 400),
      ),
      400,
    );
  }
  // Component stream.
  const compOffset = readU32(60);
  const chords = [];
  let off = compOffset;
  while (off + 12 <= source.byteLength) {
    const terminator = readU32(off);
    if (terminator === -1 || terminator === 0xffffffff) break;
    const type = source[off + 4];
    if (type === 0x35) {
      const loc = terminator;
      chords.push({
        loc,
        refIndex: source[off + 5] | (source[off + 6] << 8),
        bytes: hex(source.subarray(off, off + 12), 12),
      });
    }
    off += 12;
  }
  out.v3ChordComponents = chords;
  return out;
}

function decodeV2PositionLoc(low, high, mData, tsSize, totalStrings) {
  let location = low + 256 * (mData + high);
  const measure = Math.floor(location / (tsSize * totalStrings));
  return {
    location,
    measure,
    position: location % tsSize,
    stringGlobal: Math.floor(location / tsSize) % totalStrings,
  };
}

function scanV2(source, name) {
  const out = { name, family: 'B/v2' };
  const measureCount = source[200] | (source[201] << 8);
  const numerator = source[202];
  const denominator = source[204];
  const repeatsCount = source[222];
  const textsCount = source[228];
  const percussionsCount = source[234];
  const rhythmsCount = source[235];
  const chordsCount = source[236];
  const songStrings = source[240];
  const trackCount = source[241] + 1;
  const tsSize = Math.trunc((256 * numerator) / denominator);
  out.header = {
    measureCount,
    numerator,
    denominator,
    repeatsCount,
    textsCount,
    percussionsCount,
    rhythmsCount,
    chordsCount,
    songStrings,
    trackCount,
  };

  // Locate the chord-definitions section by walking sections.
  const componentCount = source[256] | (source[257] << 8);
  let off = 258 + componentCount * 6;
  off += repeatsCount * 2;
  for (let i = 0; i < textsCount; i++) {
    const len = source[off];
    off += 1 + len + 1;
  }
  if (percussionsCount > 0) off += percussionsCount * 108 + measureCount;
  out.chordsDefOffset = chordsCount > 0 ? off : 0;
  if (chordsCount > 0) {
    const defs = [];
    for (let i = 0; i < chordsCount; i++) {
      const rec = source.subarray(off + i * 32, off + i * 32 + 32);
      let nameEnd = 0;
      const nameRaw = rec.subarray(14, 30);
      while (nameEnd < 16 && nameRaw[nameEnd] !== 0) nameEnd++;
      defs.push({
        index: i,
        fretString: hex(rec.subarray(0, 14), 14),
        name: Buffer.from(nameRaw.subarray(0, nameEnd)).toString('utf8'),
        pad: hex(rec.subarray(30, 32), 2),
      });
    }
    out.chordDefs = defs;
  }

  // Text section entries (chord names like "G chord" live here per §4).
  const texts = [];
  let tOff = 258 + componentCount * 6 + repeatsCount * 2;
  for (let i = 0; i < textsCount; i++) {
    const len = source[tOff];
    const span = source.subarray(tOff + 1, tOff + 1 + len);
    // Record shape (§4 / §18f): [len][flag=00][text][00] — the span
    // starts at the FLAG byte; the text follows it. Reading the flag
    // as the first character made every text report empty (the probe
    // lied, and a lying tool is worse than none).
    const body = span.subarray(1);
    let end = 0;
    while (end < body.length && body[end] !== 0) end++;
    texts.push(Buffer.from(body.subarray(0, end)).toString('utf8'));
    tOff += 1 + len + 1;
  }
  out.texts = texts;

  // Chord components: walk the 6-byte component array.
  const chords = [];
  let mData = 0;
  let previousMeasure = 0;
  for (let i = 0; i < componentCount; i++) {
    const rec = source.subarray(258 + i * 6, 258 + i * 6 + 6);
    const low = rec[0];
    const high = rec[1];
    const type = rec[2];
    const lower5 = type & 0x1f;
    let location = low + 256 * (mData + high);
    const measureOf = (loc) => Math.floor(loc / (tsSize * songStrings));
    if (measureOf(location) < previousMeasure) {
      mData += 256;
      location = low + 256 * (mData + high);
    }
    const measure = measureOf(location);
    previousMeasure = measure;
    if (lower5 === 28 && (type & 0x20) === 0) {
      chords.push({
        i,
        chordData: rec[3],
        ...decodeV2PositionLoc(low, high, mData, tsSize, songStrings),
        bytes: hex(rec, 6),
      });
    }
  }
  out.v2ChordComponents = chords;
  return out;
}

const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync(SAMPLES_DIR)
      .filter((f) => f.endsWith('.tef'))
      .map((f) => join(SAMPLES_DIR, f));

for (const file of files) {
  const source = new Uint8Array(readFileSync(file));
  const name = file.split('/').pop();
  const result = isFamilyA(source)
    ? scanV3(source, name)
    : scanV2(source, name);
  const hasChords =
    (result.family === 'A/v3' &&
      (result.chordDefs || result.v3ChordComponents.length)) ||
    (result.family === 'B/v2' &&
      (result.header.chordsCount > 0 || result.v2ChordComponents.length));
  if (hasChords || process.argv[2]) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`${name}: no chord data`);
  }
}
