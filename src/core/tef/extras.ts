/**
 * Extras-bag collector (P2.6; 04 IR-1/IR-2).
 *
 * Every construct the model does not represent is preserved here as a
 * lossless byte span so the P2.7 serializer can re-emit it. Entries are
 * appended in source order; the bag is read-only once the import
 * returns.
 */

import type { TefExtrasEntry } from './types';

const HEX = '0123456789abcdef';

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += HEX[byte >> 4] + HEX[byte & 0x0f];
  }
  return out;
}

export class ExtrasCollector {
  private entries: TefExtrasEntry[] = [];

  get size(): number {
    return this.entries.length;
  }

  add(
    kind: string,
    byteOffset: number,
    bytes: Uint8Array,
    options: {
      region?: string;
      detail?: Readonly<Record<string, string | number | boolean>>;
      comment?: string;
    } = {},
  ): void {
    this.entries.push({
      kind,
      byteOffset,
      byteLength: bytes.byteLength,
      bytes: toHex(bytes),
      ...(options.region !== undefined ? { region: options.region } : {}),
      ...(options.detail !== undefined ? { detail: options.detail } : {}),
      ...(options.comment !== undefined ? { comment: options.comment } : {}),
    });
  }

  finish(): readonly TefExtrasEntry[] {
    return Object.freeze(this.entries);
  }
}
