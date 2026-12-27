/**
 * Client-side rule-mirror tests (P2.5; 05 FR-1.1.1/1.1.1a/1.1.7).
 *
 * The mirror must agree with src/server/Validation.php +
 * ReservedUsernames.php — these tests pin the mirror's own behavior
 * (the server suite owns the server side).
 */

import { describe, expect, it } from 'vitest';
import {
  EMAIL_PATTERN,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_EMAIL_LENGTH,
  MIN_PASSWORD_LENGTH,
  RESERVED_USERNAMES,
  USERNAME_PATTERN,
  displayNameError,
  emailError,
  loginErrors,
  passwordError,
  passwordExceedsTruncationHorizon,
  registrationErrors,
  usernameError,
} from './validation';

describe('usernameError (FR-1.1.1a)', () => {
  it.each([['abc'], ['jane-q'], ['a'.repeat(32)], ['user_1'], ['zz9-_-x']])(
    'accepts %s',
    (username) => {
      expect(usernameError(username)).toBeNull();
    },
  );

  it.each([
    ['', 'empty'],
    ['ab', '2 chars — below the 3 minimum'],
    ['a'.repeat(33), '33 chars — above the 32 maximum'],
    ['1abc', 'must start with a letter'],
    ['1a', 'must start with a letter'],
    ['_abc', 'must start with a letter'],
    ['-abc', 'must start with a letter'],
    ['Abc', 'uppercase is not allowed'],
    ['ab c', 'spaces are not allowed'],
    ['ab.c', 'dots are not allowed'],
    ['ab+c', 'plus is not allowed'],
  ])('rejects %s (%s)', (username) => {
    expect(usernameError(username)).not.toBeNull();
  });

  it.each([...RESERVED_USERNAMES])('rejects the reserved name %s', (name) => {
    expect(usernameError(name)).not.toBeNull();
    expect(usernameError(name)).toContain('reserved');
  });

  it('mirrors the server pattern exactly', () => {
    // src/server/Validation.php USERNAME_PATTERN.
    expect(USERNAME_PATTERN.test('abc')).toBe(true);
    expect(USERNAME_PATTERN.test('Abc')).toBe(false);
    expect(USERNAME_PATTERN.test('a1')).toBe(false);
    expect(USERNAME_PATTERN.test('a'.repeat(33))).toBe(false);
  });

  it('covers the canonical 03 reserved list (28 names)', () => {
    expect(RESERVED_USERNAMES.size).toBe(28);
    expect(RESERVED_USERNAMES.has('admin')).toBe(true);
    expect(RESERVED_USERNAMES.has('postmaster')).toBe(true);
  });
});

describe('emailError (permissive — mirrors the server)', () => {
  it.each([['jane@example.com'], ['jane+tag@sub.example.co.uk'], ['x@y.z']])(
    'accepts %s',
    (email) => {
      expect(emailError(email)).toBeNull();
    },
  );

  it.each([
    ['', 'empty'],
    ['no-at-sign', 'no @'],
    ['@nodomain.com', 'no local part'],
    ['jane@', 'no domain'],
    ['jane@nodot', 'no TLD dot'],
    [`a${'b'.repeat(MAX_EMAIL_LENGTH)}@c.de`, `over ${MAX_EMAIL_LENGTH} chars`],
  ])('rejects %s (%s)', (email) => {
    expect(emailError(email)).not.toBeNull();
  });

  it('uses the server EMAIL_PATTERN', () => {
    expect(EMAIL_PATTERN.test('a@b.c')).toBe(true);
    expect(EMAIL_PATTERN.test('a b@c.de')).toBe(false);
  });
});

describe('passwordError + truncation horizon (FR-1.1.7)', () => {
  it('accepts exactly the minimum', () => {
    expect(passwordError('a'.repeat(MIN_PASSWORD_LENGTH))).toBeNull();
  });

  it('rejects below the minimum with the FR-1.1.7 copy', () => {
    const error = passwordError('a'.repeat(MIN_PASSWORD_LENGTH - 1));
    expect(error).not.toBeNull();
    expect(error).toContain('12');
  });

  it('has no composition rules (length only — NIST style)', () => {
    expect(passwordError('aaaaaaaaaaaa')).toBeNull();
    expect(passwordError('123456789012')).toBeNull();
  });

  it('counts UTF-16 units like the server utf16Length (P2.2 review item 5)', () => {
    // 6 emoji = 6 code points but 12 UTF-16 units → JS .length 12.
    expect(passwordError('🎸🎸🎸🎸🎸🎸')).toBeNull();
    // 5 emoji = 10 units → rejected.
    expect(passwordError('🎸🎸🎸🎸🎸')).not.toBeNull();
  });

  it('flags the bcrypt truncation horizon (72 bytes) as a warning only', () => {
    expect(passwordExceedsTruncationHorizon('a'.repeat(72))).toBe(false);
    expect(passwordExceedsTruncationHorizon('a'.repeat(73))).toBe(true);
    // Multibyte: 40 two-byte chars = 80 bytes but only 40 chars.
    expect(passwordExceedsTruncationHorizon('é'.repeat(40))).toBe(true);
    expect(passwordExceedsTruncationHorizon('é'.repeat(30))).toBe(false);
  });
});

describe('displayNameError', () => {
  it('accepts the maximum and rejects one over', () => {
    expect(displayNameError('a'.repeat(MAX_DISPLAY_NAME_LENGTH))).toBeNull();
    expect(
      displayNameError('a'.repeat(MAX_DISPLAY_NAME_LENGTH + 1)),
    ).not.toBeNull();
  });

  it('accepts empty (the register form treats empty as "not provided")', () => {
    expect(displayNameError('')).toBeNull();
  });
});

describe('code-point bound arithmetic (server mb_strlen parity — P2.5 review item 3)', () => {
  // The server counts CODE POINTS (mb_strlen — VARCHAR(n) counts
  // characters). The mirror must too: JS .length counts UTF-16 code
  // units, so an astral-plane value (emoji) reads double client-side
  // and a server-LEGAL value would be rejected before the request.

  it('displayNameError accepts 40 emoji (40 code points, 80 UTF-16 units)', () => {
    const fortyEmoji = '🎸'.repeat(40);

    // Sanity: the OLD .length arithmetic would have seen 80 > 64:
    expect(fortyEmoji.length).toBe(80);
    // The server's bound is mb_strlen = 40 ≤ 64 → legal, so the
    // mirror must agree:
    expect(displayNameError(fortyEmoji)).toBeNull();
  });

  it('displayNameError rejects one CODE POINT over the bound (mixed astral)', () => {
    // 64 emoji = 64 code points (legal); 65 emoji = 65 (illegal) —
    // the boundary is code points, not the 128/130 UTF-16 units:
    expect(displayNameError('🎸'.repeat(MAX_DISPLAY_NAME_LENGTH))).toBeNull();
    expect(
      displayNameError('🎸'.repeat(MAX_DISPLAY_NAME_LENGTH + 1)),
    ).not.toBeNull();
  });

  it('emailError accepts an astral local part within the code-point bound', () => {
    // 200 emoji = 200 code points ≤ 255 (server-legal) but 400
    // UTF-16 units — the old .length bound rejected it:
    const email = `${'🎸'.repeat(200)}@example.com`;
    expect(email.length).toBeGreaterThan(MAX_EMAIL_LENGTH);
    expect(emailError(email)).toBeNull();
  });

  it('emailError rejects one CODE POINT over the bound', () => {
    // 249 + '@x.com' (6) = 255 code points → legal; +1 → illegal:
    expect(emailError(`${'a'.repeat(MAX_EMAIL_LENGTH - 6)}@x.com`)).toBeNull();
    expect(
      emailError(`${'a'.repeat(MAX_EMAIL_LENGTH - 5)}@x.com`),
    ).not.toBeNull();
  });
});

describe('registrationErrors aggregate', () => {
  it('returns null per valid field', () => {
    expect(
      registrationErrors({
        username: 'jane-q',
        email: 'jane@example.com',
        password: 'correct-horse-battery',
        displayName: 'Jane',
      }),
    ).toEqual({
      username: null,
      email: null,
      password: null,
      displayName: null,
    });
  });

  it('marks every invalid field independently', () => {
    const errors = registrationErrors({
      username: 'A!',
      email: 'nope',
      password: 'short',
      displayName: 'x'.repeat(MAX_DISPLAY_NAME_LENGTH + 1),
    });
    expect(errors.username).not.toBeNull();
    expect(errors.email).not.toBeNull();
    expect(errors.password).not.toBeNull();
    expect(errors.displayName).not.toBeNull();
  });
});

describe('loginErrors', () => {
  it('accepts a username-or-email identifier (no shape rule — no enumeration)', () => {
    expect(loginErrors({ identifier: 'jane-q', password: 'x' })).toEqual({
      identifier: null,
      password: null,
    });
    expect(
      loginErrors({ identifier: 'jane@example.com', password: 'x' }),
    ).toEqual({
      identifier: null,
      password: null,
    });
  });

  it('requires both fields to be present', () => {
    expect(loginErrors({ identifier: '  ', password: '' })).toEqual({
      identifier: 'Enter your username or email.',
      password: 'Enter your password.',
    });
  });
});
