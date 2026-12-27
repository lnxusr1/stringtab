/**
 * Library tags — normalization pins (library-tags lane; 05 FR-1.2
 * amendment).
 *
 * The owner ruling: tags are "string[] — trimmed, non-empty, deduped
 * on write". These pins hold that rule at the ONE pure module every
 * write surface rides (the store action, the library routes, the
 * backup parse, the import batch tag).
 */

import { describe, expect, it } from 'vitest';
import {
  normalizeSongComments,
  normalizeSongCopyright,
  normalizeSongTags,
  songTagsEqual,
} from './tags';

describe('normalizeSongTags (trim / non-empty / dedupe on write)', () => {
  it('trims every entry and drops the empties', () => {
    // GIVEN a raw list with padding and blank entries:
    const raw = ['  rock  ', '', '   ', 'bluegrass'];

    // WHEN normalized:
    const tags = normalizeSongTags(raw);

    // THEN every entry is trimmed and the blanks are gone:
    expect(tags).toEqual(['rock', 'bluegrass']);
  });

  it('dedupes by exact string, keeping first-occurrence order', () => {
    // GIVEN the same tag twice (with different padding) plus a
    // case-variant that is NOT a duplicate:
    const raw = ['rock', '  rock', 'Rock', 'jazz'];

    // WHEN normalized:
    const tags = normalizeSongTags(raw);

    // THEN the exact duplicate collapses to its FIRST occurrence and
    // the case-variant survives (case-sensitive dedupe — recorded):
    expect(tags).toEqual(['rock', 'Rock', 'jazz']);
  });

  it('an all-blank list normalizes to the empty list', () => {
    expect(normalizeSongTags(['', '  ', '\t'])).toEqual([]);
  });

  it('is DEFENSIVE about non-array input (the SR-4 posture)', () => {
    // GIVEN corrupt record fields from a legacy cache / foreign JSON:
    expect(normalizeSongTags(undefined)).toEqual([]);
    expect(normalizeSongTags(null)).toEqual([]);
    expect(normalizeSongTags('rock')).toEqual([]);
    expect(normalizeSongTags({ 0: 'rock' })).toEqual([]);
    // Non-string members drop; the string members survive:
    expect(normalizeSongTags(['rock', 42, null, 'jazz'])).toEqual([
      'rock',
      'jazz',
    ]);
  });

  it('does not mutate the input and freezes the result', () => {
    // GIVEN a mutable raw list:
    const raw = ['b', 'a', 'b'];

    // WHEN normalized:
    const tags = normalizeSongTags(raw);

    // THEN the input is untouched and the result refuses writes
    // (strict mode: a consumer's write is a loud TypeError):
    expect(raw).toEqual(['b', 'a', 'b']);
    expect(() => {
      (tags as string[]).push('c');
    }).toThrow();
  });

  it('preserves write order (the dropdown sorts, the record does not)', () => {
    // GIVEN tags entered out of alphabetical order:
    const tags = normalizeSongTags(['zephyr', 'apple', 'mandolin']);

    // THEN the record keeps FIRST-OCCURRENCE order — sorting is the
    // dropdown's display concern (listLibraryTags), not the write's:
    expect(tags).toEqual(['zephyr', 'apple', 'mandolin']);
  });
});

describe('songTagsEqual (the no-op gate + the race guard)', () => {
  it('treats absent as the empty list', () => {
    expect(songTagsEqual(undefined, [])).toBe(true);
    expect(songTagsEqual([], undefined)).toBe(true);
    expect(songTagsEqual(undefined, undefined)).toBe(true);
  });

  it('compares element-wise (order matters, content decides)', () => {
    expect(songTagsEqual(['rock', 'jazz'], ['rock', 'jazz'])).toBe(true);
    expect(songTagsEqual(['rock', 'jazz'], ['jazz', 'rock'])).toBe(false);
    expect(songTagsEqual(['rock'], ['rock', 'jazz'])).toBe(false);
    expect(songTagsEqual(['rock'], ['Rock'])).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Comments/copyright lane (owner request: "and I think there should be
// comments and perhaps copyright as well.") — the header-field
// normalizers: the artist's rule verbatim (trim; empty = absent —
// null, never ''), ONE shared core, two named wrappers.
// ---------------------------------------------------------------------------

describe('normalizeSongComments / normalizeSongCopyright (the header-field rule)', () => {
  it('trims the value (the reference fixture shape survives)', () => {
    // The owner's reference fixture carries the performance prose in
    // the TEF header's comments field — padding never rides a write:
    expect(
      normalizeSongComments('  Basic Banjo,Key of D, Drop C Tuning- Capo 2  '),
    ).toBe('Basic Banjo,Key of D, Drop C Tuning- Capo 2');
    expect(normalizeSongCopyright('  CC0\t')).toBe('CC0');
  });

  it("EMPTY is absent: null, never '' (whitespace-only included)", () => {
    expect(normalizeSongComments('')).toBeNull();
    expect(normalizeSongComments('   ')).toBeNull();
    expect(normalizeSongCopyright('')).toBeNull();
    expect(normalizeSongCopyright('\t \n')).toBeNull();
  });

  it('is DEFENSIVE about non-string input (the SR-4 posture)', () => {
    // Records come back from IDB/JSON — a corrupt legacy field
    // degrades to absent instead of poisoning the record. (The casts
    // stand in for the corrupt values a legacy record can carry —
    // the signature types the CONTRACT, the runtime defends.)
    expect(normalizeSongComments(42 as unknown as string)).toBeNull();
    expect(normalizeSongComments(null)).toBeNull();
    expect(normalizeSongComments(undefined)).toBeNull();
    expect(normalizeSongCopyright({} as unknown as string)).toBeNull();
    expect(normalizeSongCopyright(undefined)).toBeNull();
  });

  it('preserves interior content verbatim (no case/dedupe games)', () => {
    // Comments are prose, not a vocabulary — interior whitespace,
    // case and punctuation ride untouched (the artist's rule:
    // trim-only):
    expect(normalizeSongComments('Basic Banjo,  Key of D')).toBe(
      'Basic Banjo,  Key of D',
    );
  });
});
