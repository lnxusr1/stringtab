/**
 * Extras-bag losslessness tests (P2.6; 04 IR-1/IR-2).
 *
 * The bag preserves every construct the model does not represent as a
 * lossless byte span, so the P2.7 serializer can re-emit it. Serialize-
 * back equivalence is P2.7 work; what is pinned HERE: every span is
 * in-bounds, hex-exact, structurally complete, non-overlapping per
 * file, and the known construct populations are present.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTef, type TefExtrasEntry } from './index';
import { hasCorpusFixture } from './testCorpus';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, file)));
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function spansOverlap(a: TefExtrasEntry, b: TefExtrasEntry): boolean {
  return (
    a.byteOffset < b.byteOffset + b.byteLength &&
    b.byteOffset < a.byteOffset + a.byteLength
  );
}

describe('extras-bag structural integrity (all corpus files)', () => {
  const files = readdirSync(CORPUS)
    .filter((f) => f.endsWith('.tef'))
    .sort();

  it('every file produces a well-formed, in-bounds, non-overlapping bag', () => {
    for (const file of files) {
      const bytes = load(file);
      const result = parseTef(bytes);
      for (const entry of result.extras) {
        // Structural completeness.
        expect(entry.kind.length, `${file}: ${entry.kind}`).toBeGreaterThan(0);
        expect(entry.bytes.length, `${file}: ${entry.kind} hex`).toBe(
          entry.byteLength * 2,
        );
        // In-bounds span.
        expect(
          entry.byteOffset,
          `${file}: ${entry.kind} offset`,
        ).toBeGreaterThanOrEqual(0);
        expect(
          entry.byteOffset + entry.byteLength,
          `${file}: ${entry.kind} end`,
        ).toBeLessThanOrEqual(bytes.byteLength);
        // Hex-exactness: the stored bytes ARE the source span.
        const source = bytes.subarray(
          entry.byteOffset,
          entry.byteOffset + entry.byteLength,
        );
        expect(
          Buffer.from(hexToBytes(entry.bytes)).equals(Buffer.from(source)),
          `${file}: ${entry.kind} @${entry.byteOffset}`,
        ).toBe(true);
      }
      // Non-overlap: one construct per byte span (lossless partitioning
      // of the unmodeled regions).
      const sorted = [...result.extras].sort(
        (a, b) => a.byteOffset - b.byteOffset,
      );
      for (let i = 1; i < sorted.length; i++) {
        expect(
          spansOverlap(sorted[i - 1], sorted[i]),
          `${file}: overlap ${sorted[i - 1].kind}@${sorted[i - 1].byteOffset} vs ${sorted[i].kind}@${sorted[i].byteOffset}`,
        ).toBe(false);
      }
    }
  });

  it('Family A files preserve the header residuals', () => {
    for (const file of files) {
      const result = parseTef(load(file));
      if (result.metadata.family !== 'A') {
        continue;
      }
      const kinds = result.extras.map((e) => e.kind);
      expect(kinds).toContain('v3-preamble');
      expect(kinds).toContain('v3-section-table');
      expect(kinds).toContain('v3-header-residual');
      expect(kinds).toContain('v3-print-footer');
      expect(kinds).toContain('v3-page-header-1');
      expect(kinds).toContain('v3-page-header-2');
      // The preamble entry carries the decoded fields + the residual
      // comment (clean-room discipline: say what is known, park the rest).
      const preamble = result.extras.find((e) => e.kind === 'v3-preamble');
      expect(preamble?.detail?.versionByte3).toBe(3);
      expect(preamble?.comment).toContain('do not invent');
    }
  });

  it('Family B files preserve track fields + section texts', () => {
    for (const file of files) {
      const result = parseTef(load(file));
      if (result.metadata.family !== 'B') {
        continue;
      }
      const kinds = result.extras.map((e) => e.kind);
      // Every model track has a fields entry; percussion tracks have
      // their own (IR-2).
      const trackFieldEntries = result.extras.filter(
        (e) => e.kind === 'v2-track-fields' || e.kind === 'v2-percussion-track',
      );
      expect(trackFieldEntries.length).toBeGreaterThanOrEqual(
        result.document.tracks.length,
      );
      expect(kinds).not.toContain('v3-preamble');
    }
  });
});

describe('known construct populations', () => {
  it.skipIf(
    !hasCorpusFixture('There Is Power In The Blood Beginner Banjo.tef'),
  )('preserves the debt-writer 0x3e population with raw spans', () => {
    const result = parseTef(
      load('There Is Power In The Blood Beginner Banjo.tef'),
    );
    const unknown = result.extras.filter(
      (e) => e.kind === 'v3-unknown-component',
    );
    expect(unknown).toHaveLength(215);
    for (const entry of unknown) {
      expect(entry.byteLength).toBe(12);
      expect(entry.detail?.type).toBe('0x3e');
    }
  });

  it.skipIf(!hasCorpusFixture('Nobody Knows You.tef'))(
    'preserves v2 percussion tracks + their notes (NKY)',
    () => {
    const result = parseTef(load('Nobody Knows You.tef'));
    expect(
      result.extras.filter((e) => e.kind === 'v2-percussion-track'),
    ).toHaveLength(1);
    expect(
      result.extras.filter((e) => e.kind === 'v2-percussion-note'),
    ).toHaveLength(1157);
  });

  it('preserves the v2 unattributed data[4]/data[5] population with raw bytes', () => {
    // Synthetic v2 fixture: data[4] = 0x8A (the old vibrato code +
    // bit 7) and 0x20 — §23 amendment: both sit OUTSIDE the confirmed
    // gesture set {1,2,3,5}, so they stay unattributed and the carrying
    // notes' raw spans ride the bag (the fixture's one gesture note —
    // data[4]=0x03 slide — attributes and leaves the bag).
    const result = parseTef(
      load(join('synthetic', 'synthetic-techniques-v2.tef')),
    );
    const flagEntries = result.extras.filter((e) => e.kind === 'v2-note-flags');
    const highBit = flagEntries.find((e) =>
      String(e.detail?.unattributedNoteBytes).includes('data4=0x8a'),
    );
    expect(highBit).toBeDefined();
    expect(highBit?.byteLength).toBe(6);
    // The raw byte is recoverable from the span.
    const raw = hexToBytes(highBit!.bytes);
    expect(raw[4]).toBe(0x8a);
    const attrCandidate = flagEntries.find((e) =>
      String(e.detail?.unattributedNoteBytes).includes('data4=0x20'),
    );
    expect(attrCandidate).toBeDefined();
  });

  it.skipIf(!hasCorpusFixture('WhenTheRoll.tef'))(
    'preserves v3 unmodeled note bytes (font/stabilo, fingering, grace)',
    () => {
    const result = parseTef(load('WhenTheRoll.tef'));
    const unmodeled = result.extras.filter(
      (e) => e.kind === 'v3-note-unmodeled',
    );
    expect(unmodeled.length).toBeGreaterThan(200);
    for (const entry of unmodeled) {
      expect(entry.byteLength).toBe(12);
      expect(entry.comment).toContain('Lossless for P2.7');
    }
    // The fixture grace note carries its flag in the detail.
    const fixture = parseTef(
      load(join('synthetic', 'synthetic-techniques-v3.tef')),
    );
    const grace = fixture.extras.find((e) => e.detail?.graceNote === true);
    expect(grace).toBeDefined();
  });
});
