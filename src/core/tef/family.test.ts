/**
 * Family detection + dispatch tests (P2.6; 04 IR-1/IR-3/IR-4).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTef } from './index';
import { isDocumentValid } from '../model/validate';
import { TefFormatError } from './types';
import { availableCorpus } from './testCorpus';

const CORPUS = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(CORPUS, file)));
}

describe('parseTef family detection (IR-1)', () => {
  it('detects Family A on the tbed magic', () => {
    const result = parseTef(load('gt-guitar.tef'));
    expect(result.metadata.family).toBe('A');
    expect(result.metadata.magic).toBe('tbed');
    expect(result.metadata.formatVersion).toBe(3);
  });

  it('tolerates the legacy debt magic (IR-1: both magics)', () => {
    // Constructed debt variant of the gt fixture: the legacy writer
    // emits the magic byte-flipped (notes §12/§13) — identical
    // structure, different bytes. Full debt-file decodes ride the
    // local-only corpus in v3-golden.
    const flipped = Uint8Array.from(load('gt-guitar.tef'));
    flipped[56] = 'd'.charCodeAt(0);
    flipped[57] = 'e'.charCodeAt(0);
    flipped[58] = 'b'.charCodeAt(0);
    flipped[59] = 't'.charCodeAt(0);
    const result = parseTef(flipped);
    expect(result.metadata.family).toBe('A');
    expect(result.metadata.magic).toBe('debt');
  });

  it('detects Family B by structure when no magic is present', () => {
    const result = parseTef(
      load('synthetic/synthetic-techniques-v2.tef'),
    );
    expect(result.metadata.family).toBe('B');
    expect(result.metadata.magic).toBeNull();
    expect(result.metadata.formatVersion).toBe(2);
  });

  it('throws an IR-3 error with offset+region for an unrecognized dialect', () => {
    // Random bytes: no magic, no sane v2 header.
    const garbage = new Uint8Array(512);
    for (let i = 0; i < garbage.length; i++) {
      garbage[i] = (i * 7919) % 256;
    }
    expect(() => parseTef(garbage)).toThrow(TefFormatError);
    try {
      parseTef(garbage);
      expect.unreachable('should have thrown');
    } catch (err) {
      const formatError = err as TefFormatError;
      expect(formatError).toBeInstanceOf(TefFormatError);
      expect(formatError.byteOffset).toBe(0);
      expect(formatError.region).toBe('file header');
      expect(formatError.message).toContain('unrecognized .tef dialect');
    }
  });

  it('throws for a file too short to be either family', () => {
    expect(() => parseTef(new Uint8Array(10))).toThrow(TefFormatError);
  });

  it('errors as Family A when the magic is present but the header is corrupt', () => {
    const bytes = load('gt-guitar.tef');
    const corrupt = new Uint8Array(bytes);
    corrupt[3] = 4; // major version byte wrong
    expect(() => parseTef(corrupt)).toThrow(/major version byte is 4/);
  });

  it('errors for a v2-shaped file with an empty title', () => {
    // The published synthetic v2 fixture stands in for the local-only
    // corpus files — the test only needs a valid v2-shaped header.
    const bytes = load('synthetic/synthetic-techniques-v2.tef');
    const noTitle = new Uint8Array(bytes);
    noTitle.fill(0, 0, 200); // wipe the info block
    expect(() => parseTef(noTitle)).toThrow(TefFormatError);
  });
});

describe('parseTef guarantees', () => {
  it('is deterministic (same bytes -> deep-equal results)', () => {
    const bytes = load('gt-guitar.tef');
    const first = parseTef(bytes);
    const second = parseTef(bytes);
    expect(second).toEqual(first);
  });

  it('never mutates the source (IR-4)', () => {
    const bytes = load('unclouded_day.tef');
    const before = Buffer.from(bytes);
    parseTef(bytes);
    expect(Buffer.from(bytes)).toEqual(before);
  });

  it('imports every corpus document into a VALID model (validate.ts integration)', () => {
    const files = availableCorpus([
      'gt-guitar.tef',
      'gt-banjo.tef',
      'gt-stringmap.tef',
      'gt-guitar-capo.tef',
      'mountain_music.tef',
      'WhenTheRoll.tef',
      'There Is Power In The Blood Beginner Banjo.tef',
      'Man-NoPowerInTheWater.tef',
      'tab-dooley-17278-3949181452012.tef',
      'Nobody Knows You.tef',
      'are_you_washed.tef',
      'unclouded_day.tef',
    ]);
    for (const file of files) {
      const result = parseTef(load(file));
      expect(isDocumentValid(result.document), file).toBe(true);
    }
  });
});
