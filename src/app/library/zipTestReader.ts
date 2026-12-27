/**
 * Minimal ZIP reader — TEST SUPPORT ONLY (library batch-scale lane).
 *
 * NOT product code (the fakes.ts precedent): the app never reads
 * ZIPs — the archive is a terminal artifact (export for transfer).
 * This reader exists so the unit + e2e suites can verify the writer
 * INDEPENDENTLY of it: it traverses the archive the OPPOSITE way
 * (EOCD → central directory → local headers), so a writer that
 * self-consistently lies still fails here. Excluded from the
 * coverage gate (vite.config.ts) like fakes.ts / fakeIndexedDb.ts.
 *
 * The reader is deliberately dumb: fixed-signature scanning, no
 * ZIP64, no data descriptors, no archives with comments beyond what
 * the writer emits. It verifies what the writer promises:
 *   - the EOCD's entry count + central-directory offset/size;
 *   - every central header's local-header offset + name agreement;
 *   - every entry's bytes (and exposes the CRC field for the
 *     node:zlib cross-check in the tests).
 */

const SIGNATURE_LOCAL = 0x04034b50;
const SIGNATURE_CENTRAL = 0x02014b50;
const SIGNATURE_EOCD = 0x06054b50;

/** Anything structurally wrong with the archive (the reader throws;
 *  tests assert on the message when the shape matters). */
export class ZipReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipReadError';
  }
}

export interface ZipReadEntry {
  readonly filename: string;
  readonly bytes: Uint8Array;
  /** The CRC-32 field the writer stamped (cross-checked against
   *  node:zlib in the tests — the reader itself does NOT recompute). */
  readonly crc32: number;
  readonly method: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
}

const decoder = new TextDecoder(); // UTF-8 — the writer's EFS contract

function readUint16(bytes: Uint8Array, offset: number): number {
  return new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint16(offset, true);
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint32(offset, true);
}

function findEocd(bytes: Uint8Array): number {
  // Scan backwards: the EOCD is the last record (comment-less
  // archives end with it; the writer emits no comment).
  for (let offset = bytes.length - 22; offset >= 0; offset -= 1) {
    if (readUint32(bytes, offset) === SIGNATURE_EOCD) {
      return offset;
    }
  }
  throw new ZipReadError('no end-of-central-directory record found');
}

/** Parses a STORE-method archive into its entries (central-directory
 *  order) with each entry's local header verified against it. */
export function parseZipArchive(bytes: Uint8Array): ZipReadEntry[] {
  const eocdOffset = findEocd(bytes);
  const entriesOnDisk = readUint16(bytes, eocdOffset + 8);
  const totalEntries = readUint16(bytes, eocdOffset + 10);
  const centralSize = readUint32(bytes, eocdOffset + 12);
  const centralOffset = readUint32(bytes, eocdOffset + 16);
  if (entriesOnDisk !== totalEntries) {
    throw new ZipReadError(
      `EOCD entry counts disagree (${entriesOnDisk} on disk vs ${totalEntries} total)`,
    );
  }
  if (centralOffset + centralSize > bytes.length) {
    throw new ZipReadError('EOCD central-directory range is out of bounds');
  }
  if (totalEntries > 0 && centralOffset + 46 > bytes.length) {
    // Zero entries is a VALID empty archive (EOCD only — the central
    // directory is empty); a non-empty count still needs a header.
    throw new ZipReadError('EOCD central-directory header does not fit');
  }

  const entries: ZipReadEntry[] = [];
  let cursor = centralOffset;
  for (let index = 0; index < totalEntries; index += 1) {
    if (readUint32(bytes, cursor) !== SIGNATURE_CENTRAL) {
      throw new ZipReadError(
        `central header ${index} has no PK\\x01\\x02 signature`,
      );
    }
    const method = readUint16(bytes, cursor + 10);
    const crc = readUint32(bytes, cursor + 16);
    const compressedSize = readUint32(bytes, cursor + 20);
    const uncompressedSize = readUint32(bytes, cursor + 24);
    const nameLength = readUint16(bytes, cursor + 28);
    const extraLength = readUint16(bytes, cursor + 30);
    const commentLength = readUint16(bytes, cursor + 32);
    const localOffset = readUint32(bytes, cursor + 42);
    // Names are UTF-8 bytes whether or not the EFS flag is set (ASCII
    // is UTF-8's subset — the flag only declares the encoding).
    const filename = decoder.decode(
      bytes.slice(cursor + 46, cursor + 46 + nameLength),
    );
    cursor += 46 + nameLength + extraLength + commentLength;

    // Verify the local header the central record points at.
    if (readUint32(bytes, localOffset) !== SIGNATURE_LOCAL) {
      throw new ZipReadError(
        `entry "${filename}": local header at ${localOffset} has no PK\\x03\\x04 signature`,
      );
    }
    const localNameLength = readUint16(bytes, localOffset + 26);
    const localExtraLength = readUint16(bytes, localOffset + 28);
    const localName = decoder.decode(
      bytes.slice(localOffset + 30, localOffset + 30 + localNameLength),
    );
    if (localName !== filename) {
      throw new ZipReadError(
        `entry "${filename}": local header names "${localName}" — the central directory lies`,
      );
    }
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) {
      throw new ZipReadError(
        `entry "${filename}": payload runs past the archive`,
      );
    }
    entries.push({
      filename,
      bytes: bytes.slice(dataStart, dataEnd),
      crc32: crc,
      method,
      compressedSize,
      uncompressedSize,
    });
  }

  if (cursor !== centralOffset + centralSize) {
    throw new ZipReadError(
      `central directory ends at ${cursor}, EOCD promised ${centralOffset + centralSize}`,
    );
  }
  return entries;
}
