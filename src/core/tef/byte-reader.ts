/**
 * Bounds-checked sequential byte reader for the TEF parser (P2.6).
 *
 * Every read is validated against the source span before it happens, so
 * truncation/corruption surfaces as a {@link TefFormatError} with the
 * exact byte offset (IR-3) instead of a silent undefined or an
 * out-of-bounds crash. The reader never mutates its input (IR-4).
 *
 * `region` is the current best-effort location description (file section,
 * track, measure, note...); it rides along on every error so the user
 * sees where the decode was when it broke. Callers move the region via
 * {@link TefByteReader.enterRegion} / {@link TefByteReader.leaveRegion}.
 */

import { TefFormatError } from './types';

/**
 * Clamp a corrupt offset into the source span: the byteOffset contract
 * (types.ts) is "absolute byte offset in the source file", so a phantom
 * target must never be reported as such. NaN is unreachable — every
 * offset producer here (LE32 reads, constants, validated arithmetic)
 * yields integers.
 */
function clampIntoSource(offset: number, end: number): number {
  return Math.min(Math.max(offset, 0), end);
}

export class TefByteReader {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private pos: number;
  private readonly end: number;
  private regionStack: readonly string[];

  constructor(bytes: Uint8Array, region = 'file') {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = 0;
    this.end = bytes.byteLength;
    this.regionStack = [region];
  }

  /** Absolute position of the next read, in source-file bytes. */
  get position(): number {
    return this.pos;
  }

  /** Bytes left between the read position and the end of the source. */
  get remaining(): number {
    return this.end - this.pos;
  }

  /** Current region description (innermost frame). */
  get region(): string {
    return this.regionStack[this.regionStack.length - 1] ?? 'file';
  }

  /** Push a region frame (e.g. "track 1", "measure 3, note 2"). */
  enterRegion(part: string): void {
    this.regionStack = [...this.regionStack, part];
  }

  /** Pop the innermost region frame. */
  leaveRegion(): void {
    if (this.regionStack.length > 1) {
      this.regionStack = this.regionStack.slice(0, -1);
    }
  }

  /**
   * Jump to an absolute offset (section tables make this safe).
   *
   * An out-of-range target throws TefFormatError. `offendingByteOffset`
   * names where the target came from when it was read out of a source
   * structure (a section-table LE32, say): the corrupt ENTRY is the
   * offending byte (IR-3), not the phantom location it points at, so
   * the error reports that offset instead — the requested target stays
   * in the message. With no entry offset, an out-of-range target is
   * clamped into the source, so the byteOffset contract holds
   * unconditionally.
   */
  seek(offset: number, region?: string, offendingByteOffset?: number): void {
    if (!Number.isInteger(offset) || offset < 0 || offset > this.end) {
      throw new TefFormatError(
        `cannot seek to offset ${offset} (file is ${this.end} bytes)`,
        offendingByteOffset ?? clampIntoSource(offset, this.end),
        this.region,
      );
    }
    this.pos = offset;
    if (region !== undefined) {
      this.regionStack = [region];
    }
  }

  private fail(message: string, offset = this.pos): never {
    throw new TefFormatError(message, offset, this.region);
  }

  readByte(): number {
    if (this.pos >= this.end) {
      this.fail('unexpected end of file reading a byte');
    }
    return this.view.getUint8(this.pos++);
  }

  readUint16(): number {
    if (this.pos + 2 > this.end) {
      this.fail('unexpected end of file reading a 16-bit value');
    }
    const value = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return value;
  }

  /** Signed 32-bit read (component locations are signed in the format). */
  readInt32(): number {
    if (this.pos + 4 > this.end) {
      this.fail('unexpected end of file reading a 32-bit value');
    }
    const value = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return value;
  }

  readBytes(count: number): Uint8Array {
    if (count < 0) {
      this.fail(`negative read length ${count}`);
    }
    if (this.pos + count > this.end) {
      this.fail(
        `unexpected end of file reading ${count} bytes (only ${this.remaining} left)`,
      );
    }
    const slice = this.bytes.subarray(this.pos, this.pos + count);
    this.pos += count;
    return slice;
  }

  skip(count: number): void {
    if (count < 0) {
      this.fail(`negative skip ${count}`);
    }
    if (this.pos + count > this.end) {
      this.fail(
        `unexpected end of file skipping ${count} bytes (only ${this.remaining} left)`,
      );
    }
    this.pos += count;
  }

  /**
   * NUL-terminated string read (v2 info block, track names, reading-list
   * entries). Stops at the terminator or at `maxLength`, whichever comes
   * first; a missing terminator inside the bound is tolerated (the bound
   * keeps the outer stream aligned).
   */
  readNulTerminated(maxLength: number): Uint8Array {
    const limit = Math.min(maxLength, this.remaining);
    let length = 0;
    while (length < limit && this.view.getUint8(this.pos + length) !== 0) {
      length++;
    }
    const slice = this.bytes.subarray(this.pos, this.pos + length);
    this.pos += length;
    // Consume the terminator when present (inside the bound).
    if (length < limit && this.pos < this.end) {
      this.pos++;
    }
    return slice;
  }
}
