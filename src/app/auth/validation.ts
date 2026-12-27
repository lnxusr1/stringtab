/**
 * Client-side mirror of the server's registration/account rules
 * (P2.5; 05 FR-1.1.1 / FR-1.1.1a / FR-1.1.7).
 *
 * UX ONLY — the server is authoritative (src/server/Validation.php +
 * ReservedUsernames.php are the source of truth; a client check that
 * disagrees with the server must never be the reason a request is
 * accepted). The mirror exists so the forms can give FR-1.1.1a live
 * validation hints and FR-1.1.7 password-policy feedback BEFORE a
 * round trip, and so the common mistakes never burn rate-limit budget
 * (02 Q7: every state-changing /api/auth/* call counts).
 *
 * Deliberate divergences: NONE in the rules — the patterns, bounds and
 * order mirror the server exactly, down to the bound arithmetic: the
 * password counts UTF-16 code units (the server's utf16Length, P2.2
 * review item 5) and display name + email count CODE POINTS (the
 * server's mb_strlen — VARCHAR(n) counts characters; P2.5 review item
 * 3). The reserved list is copied from ReservedUsernames::CANONICAL —
 * the list is public by design (FR-1.1.1a: blocking leaks no account
 * existence), so mirroring it is safe. Server-config extras
 * (RESERVED_USERNAMES_EXTRA) are NOT mirrored — the server still
 * rejects them with username_reserved.
 */

/** 05 FR-1.1.1a / 03 Account.username — Linux-style, 3–32 chars. */
export const USERNAME_PATTERN = /^[a-z][a-z0-9_-]{2,31}$/;

/** The 03 canonical initial list (public — see module doc). */
export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  'api',
  'admin',
  'root',
  'www',
  'static',
  'assets',
  'mail',
  'support',
  'help',
  'login',
  'signup',
  'register',
  'settings',
  'account',
  'user',
  'users',
  'search',
  'share',
  'public',
  'docs',
  'cdn',
  'status',
  'test',
  'dev',
  'postmaster',
  'webmaster',
  'hostmaster',
  'abuse',
]);

/** Deliberately permissive — mirrors the server (a full RFC 5322
 *  check is a known rabbit hole; both sides agree on this one). */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 0001 users.email VARCHAR(255) — the server counts CODE POINTS
 *  (mb_strlen), so the bound counts code points too ([...x].length,
 *  NOT .length — P2.5 review item 3). */
export const MAX_EMAIL_LENGTH = 255;

/** 05 FR-1.1.7: length-only policy (NIST SP 800-63B style) — counted
 *  in UTF-16 code units, exactly like JS .length (and the server's
 *  utf16Length, P2.2 review item 5). */
export const MIN_PASSWORD_LENGTH = 12;

/** bcrypt truncation horizon (server Validation::MAX_PASSWORD_BYTES):
 *  a longer password is no stronger than its first 72 BYTES. Warning
 *  only — never a rejection (the server has no hard max either). */
export const MAX_PASSWORD_BYTES = 72;

/** 0001 users.display_name VARCHAR(64) — same code-point arithmetic
 *  as the email bound (mb_strlen parity, P2.5 review item 3). */
export const MAX_DISPLAY_NAME_LENGTH = 64;

export interface RegistrationFieldErrors {
  username: string | null;
  email: string | null;
  password: string | null;
  displayName: string | null;
}

/** FR-1.1.1a shape + reserved list (the availability check itself has
 *  no pre-check endpoint — FR-1.1.1a pins it inside register). */
export function usernameError(username: string): string | null {
  if (!USERNAME_PATTERN.test(username)) {
    return 'Username must be 3–32 characters: lowercase letters, digits, hyphens or underscores, starting with a letter.';
  }
  if (RESERVED_USERNAMES.has(username)) {
    return 'That username is reserved — pick another.';
  }
  return null;
}

export function emailError(email: string): string | null {
  // Code points, not UTF-16 units: the server bound is mb_strlen —
  // an astral-plane local part (emoji) would otherwise be rejected
  // client-side while the server accepts it (P2.5 review item 3).
  if ([...email].length > MAX_EMAIL_LENGTH) {
    return `Email must be at most ${MAX_EMAIL_LENGTH} characters.`;
  }
  if (!EMAIL_PATTERN.test(email)) {
    return 'Enter a valid email address.';
  }
  return null;
}

/** FR-1.1.7: minimum length only — no composition rules. */
export function passwordError(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  return null;
}

/** True when the password exceeds the bcrypt truncation horizon —
 *  the form warns (not blocks) past this point so users do not
 *  believe a 100-character passphrase buys more than 72 bytes. */
export function passwordExceedsTruncationHorizon(password: string): boolean {
  return new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES;
}

export function displayNameError(displayName: string): string | null {
  // Code points, not UTF-16 units: the server bound is mb_strlen
  // (VARCHAR(64) counts characters) — 40 emoji are 40 code points
  // (server-legal) but 80 UTF-16 units; .length would reject a
  // server-legal name (P2.5 review item 3).
  if ([...displayName].length > MAX_DISPLAY_NAME_LENGTH) {
    return `Display name must be at most ${MAX_DISPLAY_NAME_LENGTH} characters.`;
  }
  return null;
}

/** Aggregated registration check — null per valid field, so the form
 *  can mark fields individually (server order differs: the server
 *  checks username shape first; the aggregate is UX, order-free). */
export function registrationErrors(input: {
  username: string;
  email: string;
  password: string;
  displayName: string;
}): RegistrationFieldErrors {
  return {
    username: usernameError(input.username),
    email: emailError(input.email),
    password: passwordError(input.password),
    displayName: displayNameError(input.displayName),
  };
}

/** Login-side checks: the identifier accepts username OR email (no
 *  shape rule — the server's no-enumeration answer is the same for
 *  both), the password is only required, never strength-checked. */
export function loginErrors(input: { identifier: string; password: string }): {
  identifier: string | null;
  password: string | null;
} {
  return {
    identifier:
      input.identifier.trim() === '' ? 'Enter your username or email.' : null,
    password: input.password === '' ? 'Enter your password.' : null,
  };
}
