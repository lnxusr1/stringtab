/**
 * Hand-rolled ZIP writer (library batch-scale lane; FR-2.2.1 amendment).
 *
 * WHY HAND-ROLLED: the house pattern for binary output is the P5.7 PDF
 * writer (export/pdfWriter.ts) and the P2.14 icon generator —
 * deterministic bytes from first principles, zero dependencies. A ZIP
 * is a kinder file than a PDF: local file headers + a central
 * directory + one end-of-central-directory record, no cross-reference
 * table, no compression machinery to get wrong.
 *
 * STRUCTURE EMITTED (APPNOTE 4.x, STORE method only):
 *   per entry: local file header (PK\x03\x04) + raw bytes
 *   tail:      central directory headers (PK\x01\x02), one per entry,
 *              then the end-of-central-directory record (PK\x05\x06)
 *
 * RECORDED JUDGMENT CALLS:
 *  - STORE (method 0), NO compression: the payloads are .tef files —
 *    the serializer's own bytes. A DEFLATE path would buy ratio we do
 *    not need at library scale (the cap is 500 songs) and would drag
 *    a compression dependency into the bundle; the archive stays a
 *    container, and every extractor in existence reads STORE.
 *  - FIXED timestamps for byte-determinism: every entry carries
 *    1980-01-01 00:00:00 (the DOS epoch's first valid instant — DOS
 *    time cannot represent earlier). Same inputs → same bytes, always
 *    (the pdfWriter precedent: no timestamps, no random ids). The
 *    cost is cosmetic: extracted files show a 1980 date.
 *  - UTF-8 entry names (flag bit 11 / EFS) WHEN the name carries
 *    non-ASCII bytes — the Python zipfile convention (ASCII names
 *    ride the flag off; version-needed stays 20). .tef stems may
 *    carry Unicode titles (sanitizeTefFilename keeps \p{L}), and a
 *    cp437-assumed extractor would mojibake them; the flag is the
 *    honest declaration.
 *  - Version-made-by 20 (0x0014, MS-DOS/FAT): the conservative
 *    choice — extractors key their behaviour off the NEEDED version
 *    (20) and the flags, not the maker byte.
 *  - NO ZIP64: offsets/sizes are 32-bit fields and the entry count is
 *    16-bit. At library scale (≤500 songs, small .tef files) the
 *    bounds are unreachable; the guards below fail LOUDLY (RangeError)
 *    rather than emit a corrupt archive if they ever are.
 */

/** One archive entry: the ER-4-sanitized .tef filename + its bytes. */
export interface ZipEntry {
  readonly filename: string;
  readonly bytes: Uint8Array;
}

/** APPNOTE hard bounds for a non-ZIP64 archive — the guards fail
 *  loudly instead of emitting a corrupt archive (unreachable at
 *  library scale; see the module doc). */
export const MAX_ZIP_ENTRIES = 0xffff;
export const MAX_ZIP_FIELD_BYTES = 0xffffffff;
/** A filename is a 16-bit-length field (in BYTES — UTF-8 encoded). */
export const MAX_ZIP_FILENAME_BYTES = 0xffff;

/** The fixed MS-DOS timestamp: 1980-01-01 00:00:00 (the DOS epoch's
 *  first valid instant). Exported for the determinism pins. */
export const ZIP_FIXED_DOS_TIME = 0x0000;
export const ZIP_FIXED_DOS_DATE = 0x0021; // ((1980-1980) << 9) | (1 << 5) | 1

/** General-purpose bit flags we use (APPNOTE 4.4.4). */
const FLAG_UTF8_NAME = 0x0800; // bit 11 — the name is UTF-8, not cp437

const VERSION_NEEDED = 20; // 2.0 — STORE needs nothing newer
const VERSION_MADE_BY = 20; // MS-DOS/FAT (the conservative maker byte)
const METHOD_STORE = 0;

const SIGNATURE_LOCAL = 0x04034b50; // PK\x03\x04
const SIGNATURE_CENTRAL = 0x02014b50; // PK\x01\x02
const SIGNATURE_EOCD = 0x06054b50; // PK\x05\x06

// --- CRC-32 (IEEE 802.3, reflected polynomial 0xEDB88320) -----------

/** The 256-entry lookup table, built once at module load (the
 *  polynomial is fixed by the format — this is not configuration). */
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 of a byte buffer (the ZIP checksum field). Cross-checked
 *  against node:zlib's crc32 in the unit tests — the table is the
 *  standard reflected implementation. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// --- byte plumbing ---------------------------------------------------

const textEncoder = new TextEncoder();

function writeUint16(view: DataView, offset: number, value: number): void {
  view.setUint16(offset, value, true); // little-endian — the format
}

function writeUint32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value, true);
}

/** Concatenates parts into one buffer (the archive is assembled from
 *  header + payload parts; one allocation at the end). */
function concatParts(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const archive = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    archive.set(part, offset);
    offset += part.length;
  }
  return archive;
}

// --- per-entry emission (the shared format logic) --------------------

interface CentralRecord {
  readonly nameBytes: Uint8Array;
  readonly flags: number;
  readonly crc: number;
  readonly size: number;
  readonly localHeaderOffset: number;
}

interface LocalEmission {
  readonly header: Uint8Array;
  readonly record: CentralRecord;
  readonly nextOffset: number;
}

/** The name bytes + the EFS flag decision (ASCII names ride no flag —
 *  the Python zipfile convention; see the module doc). */
function nameEncoding(filename: string): {
  readonly nameBytes: Uint8Array;
  readonly flags: number;
} {
  const nameBytes = textEncoder.encode(filename);
  if (nameBytes.length > MAX_ZIP_FILENAME_BYTES) {
    throw new RangeError(
      `ZIP entry filename is too long: "${filename}" — over ${MAX_ZIP_FILENAME_BYTES} bytes.`,
    );
  }
  const nonAscii = nameBytes.some((byte) => byte >= 0x80);
  return { nameBytes, flags: nonAscii ? FLAG_UTF8_NAME : 0 };
}

/** Local file header + everything derived from the entry (CRC, sizes,
 *  the central-directory record). Pure — the SAME emitter feeds the
 *  sync build and the chunked build, so the two can never diverge. */
function emitLocalEntry(
  entry: ZipEntry,
  localHeaderOffset: number,
): LocalEmission {
  if (entry.bytes.length > MAX_ZIP_FIELD_BYTES) {
    throw new RangeError(
      `ZIP entry "${entry.filename}" is too large — over ${MAX_ZIP_FIELD_BYTES} bytes.`,
    );
  }
  const { nameBytes, flags } = nameEncoding(entry.filename);
  const crc = crc32(entry.bytes);
  const size = entry.bytes.length;

  const header = new Uint8Array(30 + nameBytes.length);
  const view = new DataView(header.buffer);
  writeUint32(view, 0, SIGNATURE_LOCAL);
  writeUint16(view, 4, VERSION_NEEDED);
  writeUint16(view, 6, flags);
  writeUint16(view, 8, METHOD_STORE);
  writeUint16(view, 10, ZIP_FIXED_DOS_TIME);
  writeUint16(view, 12, ZIP_FIXED_DOS_DATE);
  writeUint32(view, 14, crc);
  writeUint32(view, 18, size); // STORE: compressed == uncompressed
  writeUint32(view, 22, size);
  writeUint16(view, 26, nameBytes.length);
  writeUint16(view, 28, 0); // no extra field
  header.set(nameBytes, 30);

  return {
    header,
    record: {
      nameBytes,
      flags,
      crc,
      size,
      localHeaderOffset,
    },
    nextOffset: localHeaderOffset + header.length + size,
  };
}

function emitCentralHeader(record: CentralRecord): Uint8Array {
  const header = new Uint8Array(46 + record.nameBytes.length);
  const view = new DataView(header.buffer);
  writeUint32(view, 0, SIGNATURE_CENTRAL);
  writeUint16(view, 4, VERSION_MADE_BY);
  writeUint16(view, 6, VERSION_NEEDED);
  writeUint16(view, 8, record.flags);
  writeUint16(view, 10, METHOD_STORE);
  writeUint16(view, 12, ZIP_FIXED_DOS_TIME);
  writeUint16(view, 14, ZIP_FIXED_DOS_DATE);
  writeUint32(view, 16, record.crc);
  writeUint32(view, 20, record.size);
  writeUint32(view, 24, record.size);
  writeUint16(view, 28, record.nameBytes.length);
  writeUint16(view, 30, 0); // extra field length
  writeUint16(view, 32, 0); // comment length
  writeUint16(view, 34, 0); // disk number start
  writeUint16(view, 36, 0); // internal file attributes
  writeUint32(view, 38, 0); // external file attributes
  writeUint32(view, 42, record.localHeaderOffset);
  header.set(record.nameBytes, 46);
  return header;
}

function emitEndOfCentralDirectory(
  entryCount: number,
  centralDirectorySize: number,
  centralDirectoryOffset: number,
): Uint8Array {
  const record = new Uint8Array(22);
  const view = new DataView(record.buffer);
  writeUint32(view, 0, SIGNATURE_EOCD);
  writeUint16(view, 4, 0); // disk number
  writeUint16(view, 6, 0); // disk with the central directory
  writeUint16(view, 8, entryCount); // entries on this disk
  writeUint16(view, 10, entryCount); // total entries
  writeUint32(view, 12, centralDirectorySize);
  writeUint32(view, 16, centralDirectoryOffset);
  writeUint16(view, 20, 0); // comment length
  return record;
}

/** The central-directory + EOCD tail (shared by both builds). */
function emitArchiveTail(
  central: readonly CentralRecord[],
  centralDirectoryOffset: number,
): { parts: Uint8Array[]; size: number; offset: number } {
  const parts: Uint8Array[] = [];
  let offset = centralDirectoryOffset;
  for (const record of central) {
    const header = emitCentralHeader(record);
    parts.push(header);
    offset += header.length;
  }
  const size = offset - centralDirectoryOffset;
  parts.push(
    emitEndOfCentralDirectory(central.length, size, centralDirectoryOffset),
  );
  return { parts, size, offset };
}

// --- the two builds ----------------------------------------------------

/**
 * Assembles a STORE-method ZIP archive. PURE + synchronous +
 * byte-deterministic: the same entries always yield the same bytes
 * (fixed timestamps — no clock is read anywhere in this module).
 *
 * @throws RangeError when a format bound is crossed (unreachable at
 *   library scale — the guards fail loudly rather than corrupt).
 */
export function buildZipArchive(entries: readonly ZipEntry[]): Uint8Array {
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new RangeError(
      `ZIP archive holds ${entries.length} entries — over ${MAX_ZIP_ENTRIES} is not supported (no ZIP64).`,
    );
  }
  const parts: Uint8Array[] = [];
  const central: CentralRecord[] = [];
  let offset = 0;
  // The loop skeleton is mirrored in buildZipArchiveChunked — the
  // format logic is shared (emitLocalEntry / emitArchiveTail), and
  // the byte-identity pin (zipWriter.test.ts) holds the two together.
  for (const entry of entries) {
    const emission = emitLocalEntry(entry, offset);
    parts.push(emission.header, entry.bytes);
    central.push(emission.record);
    offset = emission.nextOffset;
  }
  if (offset > MAX_ZIP_FIELD_BYTES) {
    throw new RangeError(
      `ZIP archive is too large — over ${MAX_ZIP_FIELD_BYTES} bytes (no ZIP64).`,
    );
  }
  const tail = emitArchiveTail(central, offset);
  return concatParts([...parts, ...tail.parts]);
}

/** Progress hooks for the chunked build (the library batch-scale
 *  lane: "Packaging k / N…" rides the per-entry boundary). */
export interface ZipAssemblyHooks {
  /** Fired after each entry is packaged (done = 1..total). */
  readonly onProgress?: (done: number, total: number) => void;
  /** Awaited after each entry — the yield that lets the UI paint
   *  the progress notice (absent = run straight through). */
  readonly yieldToUi?: () => Promise<void>;
}

/**
 * The CHUNKED assembly: byte-identical to {@link buildZipArchive} for
 * the same entries (shared emitters — pinned in zipWriter.test.ts),
 * but every entry boundary fires `onProgress` and awaits
 * `yieldToUi`, so a 200-song batch paints "Packaging k / N…" instead
 * of blocking a silent minute.
 */
export async function buildZipArchiveChunked(
  entries: readonly ZipEntry[],
  hooks: ZipAssemblyHooks = {},
): Promise<Uint8Array> {
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new RangeError(
      `ZIP archive holds ${entries.length} entries — over ${MAX_ZIP_ENTRIES} is not supported (no ZIP64).`,
    );
  }
  const parts: Uint8Array[] = [];
  const central: CentralRecord[] = [];
  let offset = 0;
  for (const [index, entry] of entries.entries()) {
    const emission = emitLocalEntry(entry, offset);
    parts.push(emission.header, entry.bytes);
    central.push(emission.record);
    offset = emission.nextOffset;
    hooks.onProgress?.(index + 1, entries.length);
    if (hooks.yieldToUi !== undefined) {
      await hooks.yieldToUi();
    }
  }
  if (offset > MAX_ZIP_FIELD_BYTES) {
    throw new RangeError(
      `ZIP archive is too large — over ${MAX_ZIP_FIELD_BYTES} bytes (no ZIP64).`,
    );
  }
  const tail = emitArchiveTail(central, offset);
  return concatParts([...parts, ...tail.parts]);
}
