/**
 * Error-code → message mapping tests (P2.5; 02 §Backend error
 * contract vocabulary — the mock/real backend's stable codes).
 */

import { describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from '../storage/api';
import { describeAuthError } from './messages';

function apiError(
  status: number,
  code: string,
  message = '',
  retryAfterMs?: number,
): ApiError {
  return new ApiError(status, code, message, retryAfterMs);
}

describe('describeAuthError', () => {
  it.each([
    ['username_taken', 'That username is already taken.'],
    ['email_taken', 'That email is already registered.'],
    ['username_reserved', 'That username is reserved — pick another.'],
    [
      'password_too_weak',
      'That password is too weak — it must be at least 12 characters.',
    ],
    ['invalid_credentials', 'Wrong username or password.'],
    ['email_unverified', 'Verify your email address before logging in.'],
    [
      'verification_token_invalid',
      'That verification link is invalid, expired or already used.',
    ],
    [
      'reset_token_invalid',
      'That reset link is invalid, expired or already used.',
    ],
    ['unauthenticated', 'Your session has ended — please sign in again.'],
  ])('maps %s onto its UI copy', (code, message) => {
    const view = describeAuthError(apiError(400, code));
    expect(view.message).toBe(message);
    expect(view.code).toBe(code);
  });

  it('maps email_send_failed onto the retry-later / contact-support copy', () => {
    const view = describeAuthError(apiError(502, 'email_send_failed'));
    expect(view.message).toContain('could not deliver');
    expect(view.code).toBe('email_send_failed');
  });

  it('maps rate_limited with the Retry-After seconds (02 contract)', () => {
    const view = describeAuthError(apiError(429, 'rate_limited', '', 30_000));
    expect(view.message).toContain('30 seconds');
    expect(view.retryAfterMs).toBe(30_000);
  });

  it('maps rate_limited without Retry-After to a generic wait', () => {
    const view = describeAuthError(apiError(429, 'rate_limited'));
    expect(view.message).toContain('try again in a moment');
    expect(view.retryAfterMs).toBeUndefined();
  });

  it('maps network failure onto the FR-1.1.5 network-down state', () => {
    const view = describeAuthError(new NetworkError(new Error('refused')));
    expect(view.message).toContain('Network unavailable');
    expect(view.code).toBeNull();
  });

  it('falls through to the server message for unknown contract codes', () => {
    const view = describeAuthError(
      apiError(400, 'validation_error', 'username must be 3-32 chars'),
    );
    expect(view.message).toBe('username must be 3-32 chars');
    expect(view.code).toBe('validation_error');
  });

  it('falls back to generic copy when the server message is the api.ts placeholder', () => {
    const view = describeAuthError(
      apiError(500, 'http_500', 'request failed with status 500'),
    );
    expect(view.message).toBe('Something went wrong — please try again.');
  });

  it('maps non-error throws onto generic copy (never throws)', () => {
    expect(describeAuthError('plain string').message).toBe(
      'Something went wrong — please try again.',
    );
    expect(describeAuthError(undefined).code).toBeNull();
  });
});
