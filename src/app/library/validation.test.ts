/**
 * Library validation mirrors tests (P2.9; FR-1.2.2/FR-1.2.5).
 */

import { describe, expect, it } from 'vitest';
import {
  MAX_TITLE_LENGTH,
  slugError,
  slugTakenError,
  titleError,
} from './validation';

describe('titleError (FR-1.2.2 rename mirror)', () => {
  it('accepts a normal title', () => {
    expect(titleError('Wonderwall')).toBeNull();
  });

  it('rejects empty/whitespace titles', () => {
    expect(titleError('')).toBe('Title cannot be empty.');
    expect(titleError('   ')).toBe('Title cannot be empty.');
  });

  it('rejects titles over the column bound (200, mirroring the server)', () => {
    expect(titleError('x'.repeat(MAX_TITLE_LENGTH))).toBeNull();
    expect(titleError('x'.repeat(MAX_TITLE_LENGTH + 1))).toBe(
      `Title must be ${MAX_TITLE_LENGTH} characters or fewer.`,
    );
  });
});

describe('slugError (FR-1.2.5 shape mirror)', () => {
  it('accepts URL-safe slugs (lowercase a-z, digits, - and _)', () => {
    expect(slugError('wonderwall')).toBeNull();
    expect(slugError('song-2')).toBeNull();
    expect(slugError('my_song_1')).toBeNull();
    expect(slugError('abc')).toBeNull(); // 3-char floor
  });

  it('rejects the shape violations with the FR wording', () => {
    expect(slugError('ab')).not.toBeNull(); // below 3 chars
    expect(slugError('x'.repeat(65))).not.toBeNull(); // above 64
    expect(slugError('Has-Upper')).not.toBeNull();
    expect(slugError('with space')).not.toBeNull();
    expect(slugError('')).not.toBeNull();
  });
});

describe('slugTakenError (FR-1.2.5 uniqueness mirror)', () => {
  const taken = ['alpha', 'beta', null, undefined];

  it('flags a slug another current song holds', () => {
    expect(slugTakenError('alpha', taken)).toBe(
      'That slug is already in use (slug_taken).',
    );
  });

  it('passes a free slug (null/undefined entries are not taken)', () => {
    expect(slugTakenError('gamma', taken)).toBeNull();
  });

  it('passes an empty taken list', () => {
    expect(slugTakenError('anything', [])).toBeNull();
  });
});
