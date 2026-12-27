/**
 * Error-code → user-facing message mapping (P2.5; 02 §Backend error
 * contract — the UI maps the mock/real backend's stable code
 * vocabulary onto messages; FR-1.1.5 "clear error states").
 *
 * The server's `message` field is already user-facing for most codes,
 * but the map exists so the UI wording is STABLE and testable (server
 * copy can evolve without shifting the UI) and so context-specific
 * overrides (password-change's invalid_credentials ≠ login's) live in
 * the views, not in string surgery here.
 *
 * Affordance hints travel with the code, not the message: the views
 * branch on `code` (email_unverified → re-send affordance,
 * reset_token_invalid → "request a new link", ...).
 */

import { ApiError, NetworkError } from '../storage/api';

export interface AuthErrorView {
  /** User-facing copy (never empty). */
  readonly message: string;
  /** The stable 02 contract code, or null for non-contract failures
   *  (network, unknown shapes). */
  readonly code: string | null;
  /** Populated from Retry-After on rate_limited (02 contract). */
  readonly retryAfterMs?: number;
}

function rateLimitedMessage(retryAfterMs: number | undefined): string {
  if (retryAfterMs === undefined) {
    return 'Too many attempts — try again in a moment.';
  }
  const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return `Too many attempts — try again in ${seconds} second${seconds === 1 ? '' : 's'}.`;
}

const CODE_MESSAGES: Readonly<Record<string, string>> = {
  // Registration collisions (02 pins the disclosure: registration is
  // a commitment flow — actionable feedback is the point).
  username_taken: 'That username is already taken.',
  email_taken: 'That email is already registered.',
  username_reserved: 'That username is reserved — pick another.',
  // FR-1.1.7:
  password_too_weak:
    'That password is too weak — it must be at least 12 characters.',
  // FR-1.1.5:
  invalid_credentials: 'Wrong username or password.',
  // FR-1.1.1 gating (the view adds the re-send affordance):
  email_unverified: 'Verify your email address before logging in.',
  // Token landing pages (FR-1.1.1 / FR-1.1.6):
  verification_token_invalid:
    'That verification link is invalid, expired or already used.',
  reset_token_invalid: 'That reset link is invalid, expired or already used.',
  // Mail relay (FR-1.1.1 / FR-1.1.6: retry-later / contact-support
  // path — the admin-mediated fallback):
  email_send_failed:
    'We could not deliver the email. Try again later, or contact support if it keeps failing.',
  // Session lifecycle:
  unauthenticated: 'Your session has ended — please sign in again.',
};

/** Maps any thrown auth failure onto UI copy. Never throws. */
export function describeAuthError(error: unknown): AuthErrorView {
  if (error instanceof NetworkError) {
    // FR-1.1.5: network down is its own error state.
    return {
      message: 'Network unavailable — check your connection and try again.',
      code: null,
    };
  }
  if (error instanceof ApiError) {
    const mapped = CODE_MESSAGES[error.code];
    if (error.code === 'rate_limited') {
      return {
        message: rateLimitedMessage(error.retryAfterMs),
        code: error.code,
        ...(error.retryAfterMs !== undefined
          ? { retryAfterMs: error.retryAfterMs }
          : {}),
      };
    }
    if (mapped !== undefined) {
      return { message: mapped, code: error.code };
    }
    // Unknown contract code: the server's message is the best copy
    // available (validation_error and friends land here).
    return {
      message:
        error.message !== '' && !error.message.startsWith('request failed')
          ? error.message
          : 'Something went wrong — please try again.',
      code: error.code,
    };
  }
  return { message: 'Something went wrong — please try again.', code: null };
}
