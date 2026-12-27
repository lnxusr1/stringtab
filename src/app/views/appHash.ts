/**
 * Hash-route parsing (P2.5 accounts; 05 FR-1.1.x entry points).
 *
 * Extracted from App.tsx so the routing seam is unit-testable
 * without dragging the whole view tree (preact hooks, stores, lazy
 * chunks) into a node environment — the sharePath.ts precedent.
 * Pinned by appHash.test.ts: the empty/garbage → null semantics are
 * the contract the routing guard and the landing views rely on (the
 * mailed verify/reset links land on these routes).
 */

export type AppRoute =
  | { name: 'login' }
  | { name: 'register' }
  | { name: 'verify'; token: string | null }
  | { name: 'reset'; token: string | null }
  | { name: 'account' }
  | { name: 'library' };

/** Parses `#/path?query` off the hash. Dev hashes (`#render-demo`)
 *  carry no leading slash and never match an app route — they are
 *  handled (and prioritized) separately. */
export function parseAppHash(hash: string): AppRoute | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (raw === '' || raw === '/') {
    return null;
  }
  const [path, query] = raw.replace(/^\//, '').split('?');
  const params = new URLSearchParams(query ?? '');
  // An EMPTY token (?token= — a link truncated right at the '=' sign)
  // is "no token", not a token: the landing views then render the
  // no-token recovery copy instead of burning an API round-trip on a
  // value that cannot be valid.
  const token = params.get('token') || null;
  switch (path) {
    case 'login':
      return { name: 'login' };
    case 'register':
      return { name: 'register' };
    case 'verify':
      return { name: 'verify', token };
    case 'reset':
      return { name: 'reset', token };
    case 'account':
      return { name: 'account' };
    case 'library':
      return { name: 'library' };
    default:
      return null;
  }
}
