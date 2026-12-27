/**
 * ZIP writer tests (library batch-scale lane; FR-2.2.1 amendment).
 *
 * The pins the lane task names:
 *  - STRUCTURE: the independent minimal reader (zipTestReader.ts —
 *    traverses EOCD → central → local, the opposite direction of the
 *    writer) parses the archive; CRC fields cross-checked against
 *    node:zlib's crc32 (an INDEPENDENT implementation — not our
 *    table); central-directory offsets + the EOCD verified.
 *  - ROUND-TRIP: write → parse entries → bytes equal.
 *  - DETERMINISM: same inputs → same bytes (fixed timestamps — the
 *    module reads no clock).
 *  - CHUNKED == SYNC: the chunked build is byte-identical, and its
 *    progress fires 1..N.
 *  - CRC-32 known vectors (the reflected-polynomial standard).
 *
 * The python zipfile cross-check is a recorded DEV step (the lane
 * report + the 05 amendment): the writer's bytes were verified
 * against `python3 -m zipfile` extraction at implementation time.
 */

import { describe, expect, it } from 'vitest';
import { crc32 as nodeCrc32 } from 'node:zlib';
import {
  MAX_ZIP_ENTRIES,
  ZIP_FIXED_DOS_DATE,
  ZIP_FIXED_DOS_TIME,
  buildZipArchive,
  buildZipArchiveChunked,
  crc32,
  type ZipEntry,
} from './zipWriter';
import { ZipReadError, parseZipArchive } from './zipTestReader';

const encoder = new TextEncoder();

function entry(filename: string, text: string): ZipEntry {
  return { filename, bytes: encoder.encode(text) };
}

function nodeCrc(bytes: Uint8Array): number {
  return nodeCrc32(Buffer.from(bytes));
}

describe('crc32 — the reflected-polynomial standard', () => {
  it('matches the canonical check vector ("123456789" → 0xCBF43926)', () => {
    expect(crc32(encoder.encode('123456789'))).toBe(0xcbf43926);
  });

  it('cross-checks node:zlib on assorted payloads', () => {
    // GIVEN payloads of varied shapes (empty, tiny, >256 bytes):
    const payloads = [
      new Uint8Array(),
      encoder.encode('hello'),
      encoder.encode('Übersteuerung — Unicode in the DATA, not the name'),
      new Uint8Array(Array.from({ length: 1000 }, (_, i) => i % 256)),
    ];

    // WHEN each is checksummed by BOTH implementations:
    for (const payload of payloads) {
      // THEN the hand-rolled table agrees with node:zlib:
      expect(crc32(payload)).toBe(nodeCrc(payload));
    }
  });

  it('checksums the empty buffer to 0', () => {
    expect(crc32(new Uint8Array())).toBe(0);
  });
});

describe('buildZipArchive — structure (the independent reader)', () => {
  it('parses back: every entry, its bytes, its CRC field, STORE method', () => {
    // GIVEN a two-entry archive:
    const entries = [
      entry('gt-banjo.tef', 'banjo payload'),
      entry('gt-guitar.tef', 'guitar payload — longer, to vary the sizes'),
    ];

    // WHEN the archive is built and read back by the INDEPENDENT
    // reader (EOCD → central → local — the writer's opposite path):
    const archive = buildZipArchive(entries);
    const parsed = parseZipArchive(archive);

    // THEN the entries round-trip in order, with the writer's CRC
    // fields agreeing with node:zlib (an independent implementation):
    expect(parsed).toHaveLength(2);
    expect(parsed.map((item) => item.filename)).toEqual([
      'gt-banjo.tef',
      'gt-guitar.tef',
    ]);
    expect(parsed.map((item) => decoderText(item.bytes))).toEqual([
      'banjo payload',
      'guitar payload — longer, to vary the sizes',
    ]);
    for (const [index, item] of parsed.entries()) {
      expect(item.method).toBe(0); // STORE
      expect(item.crc32).toBe(nodeCrc(entries[index]!.bytes));
      expect(item.compressedSize).toBe(entries[index]!.bytes.length);
      expect(item.uncompressedSize).toBe(entries[index]!.bytes.length);
    }
  });

  it('emits a valid EMPTY archive (EOCD with zero entries)', () => {
    // GIVEN no entries at all:
    const archive = buildZipArchive([]);

    // THEN the reader still finds a well-formed EOCD (nothing else):
    const parsed = parseZipArchive(archive);
    expect(parsed).toHaveLength(0);
    // The EOCD is the last 22 bytes: signature + counts + sizes.
    expect(archive.length).toBe(22);
  });

  it('stamps the FIXED 1980-01-01 DOS timestamp on every entry', () => {
    // GIVEN the exported constants:
    // (DOS time cannot represent pre-1980 instants — the epoch's
    // first valid second is the deterministic floor.)
    expect(ZIP_FIXED_DOS_TIME).toBe(0x0000);
    expect(ZIP_FIXED_DOS_DATE).toBe(0x0021); // (0 << 9) | (1 << 5) | 1

    // AND a built archive's local headers carry them (the writer
    // reads no clock — the bytes cannot vary with the wall clock):
    const archive = buildZipArchive([entry('a.tef', 'x')]);
    const view = new DataView(archive.buffer);
    // Local header: time at +10, date at +12 (after sig/version/
    // flags/method).
    expect(view.getUint16(10, true)).toBe(ZIP_FIXED_DOS_TIME);
    expect(view.getUint16(12, true)).toBe(ZIP_FIXED_DOS_DATE);
  });

  it('sets the UTF-8 (EFS) name flag ONLY for non-ASCII names', () => {
    // GIVEN one ASCII + one Unicode entry (the .tef stems may carry
    // Unicode titles — sanitizeTefFilename keeps \p{L}):
    const archive = buildZipArchive([
      entry('plain.tef', 'a'),
      entry('Übersteuerung.tef', 'b'),
    ]);

    // WHEN the local headers are read:
    const view = new DataView(archive.buffer);
    // First entry starts at 0; the second at 30 + 'plain.tef'.length
    // + 1 (its payload).
    const asciiFlags = view.getUint16(6, true);
    const secondOffset = 30 + 'plain.tef'.length + 1;
    const unicodeFlags = view.getUint16(secondOffset + 6, true);

    // THEN the ASCII name rides NO flag and the Unicode name the
    // EFS bit (0x0800 — the Python zipfile convention):
    expect(asciiFlags).toBe(0);
    expect(unicodeFlags & 0x0800).toBe(0x0800);
  });

  it('the reader rejects a corrupted central-directory offset', () => {
    // GIVEN a well-formed archive with a flipped central offset in
    // the EOCD (the byte at EOCD+16 — the independent reader must
    // NOT trust it):
    const archive = buildZipArchive([entry('a.tef', 'payload')]);
    const corrupted = new Uint8Array(archive);
    const view = new DataView(corrupted.buffer);
    const eocdOffset = corrupted.length - 22;
    view.setUint32(eocdOffset + 16, 0xffff, true);

    // THEN the reader throws instead of reading garbage:
    expect(() => parseZipArchive(corrupted)).toThrow(ZipReadError);
  });
});

describe('buildZipArchive — determinism + chunked identity', () => {
  it('is byte-deterministic: the same inputs yield the same bytes', () => {
    // GIVEN a mixed-entry batch (ASCII + Unicode names, varied
    // payloads, an empty payload):
    const entries = [
      entry('a.tef', ''),
      entry('b.tef', 'payload'),
      entry('Übersteuerung.tef', 'ünïcode'),
    ];

    // WHEN the archive is built twice:
    const first = buildZipArchive(entries);
    const second = buildZipArchive(entries);

    // THEN the bytes are identical (no clock, no randomness — the
    // fixed timestamps make this a structural guarantee):
    expect(second).toEqual(first);
  });

  it('the chunked build is byte-identical to the sync build', () => {
    // GIVEN the same entries:
    const entries = [
      entry('gt-banjo.tef', 'banjo payload'),
      entry('gt-guitar.tef', 'guitar payload'),
      entry('empty.tef', ''),
    ];

    // WHEN both builds run:
    const sync = buildZipArchive(entries);

    // THEN the chunked build emits the SAME bytes (shared emitters —
    // the two loop skeletons cannot drift):
    return buildZipArchiveChunked(entries).then((chunked) => {
      expect(chunked).toEqual(sync);
    });
  });

  it('the chunked build fires progress 1..N and yields per entry', async () => {
    // GIVEN five entries and recording hooks:
    const entries = Array.from({ length: 5 }, (_, i) =>
      entry(`song-${i}.tef`, `payload ${i}`),
    );
    const progress: { done: number; total: number }[] = [];
    let yields = 0;

    // WHEN the chunked build runs:
    await buildZipArchiveChunked(entries, {
      onProgress: (done, total) => {
        progress.push({ done, total });
      },
      yieldToUi: async () => {
        yields += 1;
      },
    });

    // THEN progress fired once per entry (1-indexed, stable total)
    // and every entry boundary yielded:
    expect(progress).toEqual([
      { done: 1, total: 5 },
      { done: 2, total: 5 },
      { done: 3, total: 5 },
      { done: 4, total: 5 },
      { done: 5, total: 5 },
    ]);
    expect(yields).toBe(5);
  });

  it('an empty chunked build fires no progress', async () => {
    // GIVEN no entries:
    const progress: number[] = [];

    // WHEN the chunked build runs:
    await buildZipArchiveChunked([], {
      onProgress: (done) => {
        progress.push(done);
      },
    });

    // THEN nothing fired:
    expect(progress).toHaveLength(0);
  });
});

describe('buildZipArchive — the format-bound guards', () => {
  it('refuses more entries than the 16-bit field can count', () => {
    // GIVEN one entry past the bound (building 65536 real entries
    // would be the slow way to prove a constant — the guard fires
    // on the COUNT before any emission):
    const tooMany = new Array(MAX_ZIP_ENTRIES + 1)
      .fill(null)
      .map((_, i) => entry(`song-${i}.tef`, 'x'));

    // THEN the build fails loudly (no ZIP64 — see the module doc):
    expect(() => buildZipArchive(tooMany)).toThrow(RangeError);
  });
});

function decoderText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}
