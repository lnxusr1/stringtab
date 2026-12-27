/**
 * parseAppHash seam tests (P3.x review nit — fold-in item).
 *
 * The mailed verify/reset links land on these hash routes
 * (AuthMailer → <APP_URL>/#/verify?token=), and the routing guard
 * treats null as "no explicit route — resolve the phase default".
 * The empty/garbage → null semantics are therefore the contract the
 * guard, the landing views and the mail links all lean on; this pins
 * them. Given/when/then house style (sharePath.test.ts precedent).
 */

import { describe, expect, it } from 'vitest';
import { parseAppHash } from './appHash';

describe('parseAppHash', () => {
  it('returns null for empty hashes', () => {
    // GIVEN hashes carrying no route at all,
    // WHEN parsed,
    // THEN null (the guard resolves the phase default — an empty
    // hash is "wherever this phase says", not a route):
    expect(parseAppHash('')).toBeNull();
    expect(parseAppHash('#')).toBeNull();
    expect(parseAppHash('#/')).toBeNull();
  });

  it('returns null for garbage routes', () => {
    // GIVEN hashes that are NOT app routes,
    // WHEN parsed,
    // THEN null (an unknown path never fabricates a view):
    expect(parseAppHash('#nonsense')).toBeNull();
    expect(parseAppHash('nonsense')).toBeNull();
    expect(parseAppHash('#/not-a-route?token=abc')).toBeNull();
    expect(parseAppHash('#render-demo')).toBeNull(); // dev hashes stay separate
  });

  it('parses the landing routes with their tokens', () => {
    // GIVEN the two mailed SPA landing routes,
    // WHEN parsed,
    // THEN the route + raw token come back intact:
    expect(parseAppHash('#/verify?token=abc123')).toEqual({
      name: 'verify',
      token: 'abc123',
    });
    expect(parseAppHash('#/reset?token=abc123')).toEqual({
      name: 'reset',
      token: 'abc123',
    });
  });

  it('treats an empty or missing token as no token', () => {
    // GIVEN a link truncated right at the '=' sign (or no query at
    // all),
    // WHEN parsed,
    // THEN token null — the landing views render the no-token
    // recovery copy instead of burning an API round-trip on a value
    // that cannot be valid:
    expect(parseAppHash('#/verify?token=')).toEqual({
      name: 'verify',
      token: null,
    });
    expect(parseAppHash('#/verify')).toEqual({ name: 'verify', token: null });
  });
});
