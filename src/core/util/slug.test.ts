import { describe, expect, it } from 'vitest';
import { SLUG_PATTERN, isValidSlug, slugify } from './slug';

describe('slugify (FR-1.2.5)', () => {
  it('lowercases and hyphenates', () => {
    expect(slugify('Blackbird Riff')).toBe('blackbird-riff');
  });
  it('keeps digits and underscores out (only - _ allowed via charset)', () => {
    expect(slugify('DADGAD sketch #3')).toBe('dadgad-sketch-3');
  });
  it('trims leading/trailing hyphens', () => {
    expect(slugify('--- hello ---')).toBe('hello');
  });
  it('caps at 64 chars', () => {
    expect(slugify('a'.repeat(100))).toHaveLength(64);
  });
  it('returns empty for punctuation-only titles', () => {
    expect(slugify('!!!')).toBe('');
  });
});

describe('isValidSlug (FR-1.2.5, single source of truth — P1 review item 4)', () => {
  it('accepts the valid shape (3-64 chars of [a-z0-9_-])', () => {
    expect(isValidSlug('abc')).toBe(true);
    expect(isValidSlug('dadgad-sketch_3')).toBe(true);
    expect(isValidSlug('a'.repeat(64))).toBe(true);
  });

  it('rejects too short, too long, and out-of-charset slugs', () => {
    expect(isValidSlug('ab')).toBe(false);
    expect(isValidSlug('a'.repeat(65))).toBe(false);
    expect(isValidSlug('Has_Upper')).toBe(false);
    expect(isValidSlug('with space')).toBe(false);
    expect(isValidSlug('')).toBe(false);
  });

  it('keeps SLUG_PATTERN as the exported single source', () => {
    // validate.ts must import this exact pattern, never a private copy.
    expect(SLUG_PATTERN.test('blackbird-riff')).toBe(true);
    expect(SLUG_PATTERN.test('BLACKBIRD')).toBe(false);
  });
});
