/**
 * Share-path parsing tests (P3.5; 05 FR-10.1.5).
 *
 * The routing seam: which pathnames the app treats as a learn view.
 * Given/when/then house style; the pattern's edge cases (trailing
 * slash, extra segments, malformed escapes, empty captures) are the
 * contract — the server would never answer a malformed link.
 */

import { describe, expect, it } from 'vitest';
import { parseSharePathname } from './sharePath';

describe('parseSharePathname', () => {
  it('parses the FR-10.1.5 pattern /@username/slug', () => {
    // GIVEN the canonical share URL pathname,
    // WHEN parsed,
    // THEN the owner + slug pair comes back:
    expect(parseSharePathname('/@jane-q/my-song')).toEqual({
      username: 'jane-q',
      slug: 'my-song',
    });
  });

  it('tolerates a trailing slash (pasted links grow them)', () => {
    expect(parseSharePathname('/@jane-q/my-song/')).toEqual({
      username: 'jane-q',
      slug: 'my-song',
    });
  });

  it('percent-decodes the captures', () => {
    // Usernames/slugs are [a-z0-9_-] in practice — the decode is
    // defensive (a hand-encoded link still parses):
    expect(parseSharePathname('/@jane%2dq/my%2Dsong')).toEqual({
      username: 'jane-q',
      slug: 'my-song',
    });
  });

  it('returns null for non-share pathnames', () => {
    // GIVEN paths that are NOT the share pattern,
    // WHEN parsed,
    // THEN null (the normal routing story takes them):
    expect(parseSharePathname('/')).toBeNull();
    expect(parseSharePathname('/index.html')).toBeNull();
    expect(parseSharePathname('/@jane-q')).toBeNull(); // no slug
    expect(parseSharePathname('/@jane-q/a/b')).toBeNull(); // extra segment
    expect(parseSharePathname('/jane-q/my-song')).toBeNull(); // no @
    expect(parseSharePathname('/api/public/@jane-q/my-song')).toBeNull(); // API namespace
  });

  it('returns null for empty captures', () => {
    expect(parseSharePathname('/@/my-song')).toBeNull();
    expect(parseSharePathname('/@jane-q/')).toBeNull();
  });

  it('returns null for malformed percent-escapes', () => {
    expect(parseSharePathname('/@jane%zzq/my-song')).toBeNull();
  });
});
