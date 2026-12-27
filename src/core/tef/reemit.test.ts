/**
 * reemit.ts unit pins (P2.7 review pass).
 *
 * The merge-matching helpers decode spans the way the P2.6 parser
 * would; these pin the two structural guards the review surfaced:
 * the hex charset validation (a silent zero fill would misplace a
 * span) and the rest-record rejection (0x33 must never describe a
 * note — its type-low bits fall inside the note range).
 */

import { describe, expect, it } from 'vitest';
import { TefSerializeError } from './types';
import { describeNoteSpan, hexToBytes } from './reemit';

describe('hexToBytes charset validation', () => {
  it('decodes valid hex (mixed case, empty span)', () => {
    expect(hexToBytes('')).toEqual(new Uint8Array(0));
    expect(hexToBytes('deadBEEF')).toEqual(
      new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
    );
  });

  it('rejects odd-length hex', () => {
    expect(() => hexToBytes('abc')).toThrow(TefSerializeError);
  });

  it('rejects non-hex characters instead of yielding silent zeros', () => {
    // Regression: parseInt('zz', 16) is NaN → a zero byte — the span
    // would corrupt the merge/match silently.
    expect(() => hexToBytes('zz')).toThrow(TefSerializeError);
    expect(() => hexToBytes('0x')).toThrow(TefSerializeError);
    expect(() => hexToBytes('de zZ')).toThrow(TefSerializeError);
  });
});

describe('describeNoteSpan structural guards', () => {
  it('rejects a 0x33 rest span structurally (not via the fret===-1 skip)', () => {
    // 0x33's type-low bits (19) fall inside the note range 1..25 —
    // without the structural rejection the span would describe a
    // fret-18 note that a real note entry could match.
    const restSpan = new Uint8Array(12);
    restSpan[4] = 0x33;
    restSpan[5] = 6; // quarter class — plausible note fields
    expect(describeNoteSpan(restSpan)).toBeNull();
  });

  it('describes a genuine note record (type-low 1..25)', () => {
    const noteSpan = new Uint8Array(12);
    noteSpan[4] = 6; // fret 5 + 1
    noteSpan[5] = (2 << 5) | 6; // dynamics 2 + quarter class
    const desc = describeNoteSpan(noteSpan);
    expect(desc).not.toBeNull();
    expect(desc?.fret).toBe(5);
    expect(desc?.durationBase).toBe('quarter');
    expect(desc?.dynamics).toBe(2);
  });
});
