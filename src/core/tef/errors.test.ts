/**
 * Error-surface tests (P2.6; 04 IR-3): malformed/truncated/corrupt inputs
 * produce user-facing TefFormatErrors with a byte offset + region; import
 * is all-or-nothing — there is no partial-import return path.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTef } from './index';
import { TefFormatError } from './types';
import { hasCorpusFixture } from './testCorpus';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, file)));
}

function expectTefError(
  bytes: Uint8Array,
  messagePattern: RegExp,
): TefFormatError {
  try {
    parseTef(bytes);
  } catch (err) {
    expect(err).toBeInstanceOf(TefFormatError);
    const formatError = err as TefFormatError;
    expect(formatError.message).toMatch(messagePattern);
    expect(formatError.byteOffset).toBeGreaterThanOrEqual(0);
    expect(formatError.byteOffset).toBeLessThanOrEqual(bytes.byteLength);
    expect(formatError.region.length).toBeGreaterThan(0);
    return formatError;
  }
  throw new Error('expected parseTef to throw');
}

describe('truncation errors (IR-3)', () => {
  const gt = load('gt-guitar.tef');

  it.each([
    [100, /too short|header|metadata/i],
    [256, /truncated|end of file|metadata/i],
    [300, /truncated|end of file|measures/i],
    [330, /truncated|end of file|track/i],
    [450, /truncated|end of file|print|component/i],
    [880, /component|footer|truncated|end of file/i],
    [gt.byteLength - 2, /component|footer|truncated/i],
  ])('truncating at byte %i throws with offset+region', (cut, pattern) => {
    const truncated = gt.slice(0, cut);
    expectTefError(truncated, pattern);
  });

  it('errors when the component footer is missing', () => {
    // gt-guitar's component array ends with the LE32 -1 footer; cutting
    // it leaves trailing bytes that are not a footer.
    const noFooter = gt.slice(0, gt.byteLength - 4);
    expectTefError(noFooter, /footer|trailing bytes/);
  });

  it('errors when the footer value is wrong', () => {
    const badFooter = new Uint8Array(gt);
    const footerStart = badFooter.byteLength - 4;
    badFooter[footerStart] = 0x00; // 0 instead of -1
    expectTefError(badFooter, /footer/);
  });
});

describe('corrupt-value errors (IR-3)', () => {
  it('rejects a duration class outside the model enum', () => {
    // gt-guitar note record 0 lives at the component-array offset (@60).
    const bytes = new Uint8Array(load('gt-guitar.tef'));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const componentOffset = view.getUint32(60, true);
    // b0 of the first record: duration bits 0-4 = 16 (outside the model
    // table — the P1-pinned enum stops at the notes §10 values).
    bytes[componentOffset + 5] = (bytes[componentOffset + 5] & 0xe0) | 16;
    expectTefError(bytes, /unknown duration class 16/);
  });

  it('rejects an out-of-MIDI-range tuning byte (v3)', () => {
    const bytes = new Uint8Array(load('gt-guitar.tef'));
    // Track block: find it via the section table (@96), tuning at +20.
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const tracksOffset = view.getUint32(96, true);
    const trackBlock = tracksOffset + 4; // maxTrackSize + count prefix
    bytes[trackBlock + 20] = 0xff; // open pitch 96 - 255 = -159
    expectTefError(bytes, /outside MIDI range/);
  });

  it.skipIf(!hasCorpusFixture('Man-NoPowerInTheWater.tef'))(
    'rejects a v2 song-string-count mismatch',
    () => {
    const bytes = new Uint8Array(load('Man-NoPowerInTheWater.tef'));
    bytes[240] = 99; // header says 99 strings; tracks sum to 10
    expectTefError(bytes, /string count/);
  });

  it.skipIf(!hasCorpusFixture('Man-NoPowerInTheWater.tef'))(
    'rejects a v2 header with an out-of-range measure count',
    () => {
    const bytes = new Uint8Array(load('Man-NoPowerInTheWater.tef'));
    bytes[200] = 0;
    bytes[201] = 0; // measureCount 0
    expectTefError(bytes, /unrecognized \.tef dialect|measure count/);
  });

  it('rejects a v3 component located past the last measure', () => {
    const bytes = new Uint8Array(load('gt-guitar.tef'));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const componentOffset = view.getUint32(60, true);
    // First note location -> 100000 (past the 2-measure song).
    bytes[componentOffset] = 0xa0;
    bytes[componentOffset + 1] = 0x86;
    bytes[componentOffset + 2] = 0x01;
    bytes[componentOffset + 3] = 0x00; // 100000 LE
    expectTefError(bytes, /past the last measure/);
  });

  it('rejects a v3 header constant violation (offset 202)', () => {
    const bytes = new Uint8Array(load('gt-guitar.tef'));
    bytes[202] = 5;
    expectTefError(bytes, /offset 202/);
  });

  it('rejects a v3 zero-bytes-16-23 violation', () => {
    const bytes = new Uint8Array(load('gt-guitar.tef'));
    bytes[17] = 1;
    expectTefError(bytes, /16-23 must be zero/);
  });

  it('rejects a zero initial BPM', () => {
    const bytes = new Uint8Array(load('gt-guitar.tef'));
    bytes[6] = 0;
    bytes[7] = 0;
    expectTefError(bytes, /BPM/);
  });

  it.skipIf(!hasCorpusFixture('Man-NoPowerInTheWater.tef'))(
    'rejects an invalid v2 time signature',
    () => {
    const bytes = new Uint8Array(load('Man-NoPowerInTheWater.tef'));
    bytes[204] = 3; // denominator 3 — not a power of two
    expectTefError(bytes, /power of two|time signature/i);
  });

  it.each([84, 88, 128])(
    'rejects a corrupt v3 section-table offset (@%i) with an in-source byteOffset',
    (tableOffset) => {
      const bytes = new Uint8Array(load('gt-guitar.tef'));
      // The phantom-offset case (P2.6 review): a section-table entry
      // (textEvents @84, chordDefinitions @88, readingList @128)
      // pointing far outside the file.
      const view = new DataView(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength,
      );
      view.setUint32(tableOffset, 2147483647, true);
      const error = expectTefError(bytes, /cannot seek to offset 2147483647/);
      // The offending byte is the corrupt table ENTRY, not the phantom
      // target (IR-3 + the byteOffset contract in types.ts): the
      // reported offset stays inside the source, and the message keeps
      // the requested target.
      expect(error.byteOffset).toBe(tableOffset);
      expect(error.byteOffset).toBeLessThanOrEqual(bytes.byteLength);
    },
  );

  it.skipIf(!hasCorpusFixture('Man-NoPowerInTheWater.tef'))(
    'rejects a v2 track declaring more strings than its block holds',
    () => {
    const bytes = new Uint8Array(load('Man-NoPowerInTheWater.tef'));
    // Man-NoPower's track blocks follow components + sections: with 152
    // components and 4 text entries, track 0 ("Mandolin Solo", 4 strings)
    // starts at 1199. The crafted case (P2.6 review): declare 190 strings
    // there — the 50-byte block's tuning field physically holds 30, the
    // old subarray clamp silently produced a 30-string mapper, and notes
    // landed with negative model string indices (e.g. -21 for a note at
    // local string 50).
    bytes[1199] = 190;
    bytes[240] = 196; // songStrings = 190 + 6: the header/track sum check
    // also passes, so only the track-block validation can catch this.
    const error = expectTefError(bytes, /declares 190 strings/);
    expect(error.byteOffset).toBe(1199); // the corrupt count byte
  });

  it('rejects a v3 track declaring more strings than its block holds', () => {
    const bytes = new Uint8Array(load('gt-guitar.tef'));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // Track block via the section table (@96): maxTrackSize + count
    // prefix, then the block. gt-guitar: maxTrackSize 68 → the tuning
    // field physically holds 48 bytes; declare 190.
    const trackBlock = view.getUint32(96, true) + 4;
    bytes[trackBlock] = 190;
    const error = expectTefError(bytes, /declares 190 strings/);
    expect(error.byteOffset).toBe(trackBlock); // the corrupt count byte
  });
});

describe('tolerance: unrecognized constructs do NOT error (IR-1)', () => {
  it.skipIf(
    !hasCorpusFixture('There Is Power In The Blood Beginner Banjo.tef'),
  )('accepts the debt-writer 0x3e component population', () => {
    // "There Is Power" carries 215 type-0x3e components; the reference
    // reader throws on them, the clean-room parser preserves them.
    const result = parseTef(
      load('There Is Power In The Blood Beginner Banjo.tef'),
    );
    expect(result.document.tracks).toHaveLength(1);
  });

  it.skipIf(!hasCorpusFixture('The World Is Waiting.tef'))(
    'accepts v2 unknown component types (0x1a/0x00 populations)',
    () => {
    const result = parseTef(load('The World Is Waiting.tef'));
    const unknown = result.extras.filter(
      (e) => e.kind === 'v2-unknown-component',
    );
    expect(unknown.length).toBeGreaterThan(0);
  });
});

describe('committed malformed fixtures (P2.8 e2e material)', () => {
  // The IR-3 e2e proof feeds these FILES to the import UI (picker /
  // drag-drop). Pinning them here keeps the e2e honest: a parser change
  // that turns a fixture into a silent pass fails this gate instead of
  // weakening the UI proof. Regenerate with
  // `node tools/tef-fixtures/build-malformed.mjs`.
  const FIXTURES = join(CORPUS, 'malformed');
  const fixture = (name: string): Uint8Array =>
    new Uint8Array(readFileSync(join(FIXTURES, name)));

  it.each([
    'malformed-empty.tef',
    'malformed-truncated-header.tef',
    'malformed-truncated-measures.tef',
    'malformed-garbage.tef',
  ])('%s throws TefFormatError with offset + region', (name) => {
    const error = expectTefError(fixture(name), /.+/);
    expect(error.byteOffset).toBeGreaterThanOrEqual(0);
    expect(error.region.length).toBeGreaterThan(0);
  });
});
