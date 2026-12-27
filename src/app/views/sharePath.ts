/**
 * Share-URL pathname parsing (P3.5; 05 FR-10.1.5).
 *
 * The share URL pattern is `https://<host>/@<username>/<song-slug>`
 * — a PATH-based route (the app's other routes are hash-based; the
 * share link is what gets pasted into chats, so it owns the path).
 * The serving shell falls back unknown non-API paths to index.html,
 * and this parser decides whether the loaded app is a learn view.
 *
 * Pure + dependency-free (the App guard and main.tsx's overlay gate
 * both read it; unit-tested here so the routing seam is pinned
 * without a DOM).
 */

/** One parsed share URL: the owner component + the song slug. */
export interface SharePath {
  readonly username: string;
  readonly slug: string;
}

/** Trailing-slash tolerance: `/@jane/song` and `/@jane/song/` are
 *  the same link (pasted URLs grow stray slashes). Everything else
 *  (extra segments, missing parts, empty captures) is NOT a share
 *  path — the normal routing story takes it. */
const SHARE_PATH_PATTERN = /^\/@([^/]+)\/([^/]+)\/?$/;

/**
 * Parse a pathname against the share-URL pattern.
 *
 * @param pathname window.location.pathname (raw — percent-decoding
 *        happens here: the captures are URL-encoded segments)
 * @returns the parsed pair, or null when the pathname is not a
 *          share URL
 */
export function parseSharePathname(pathname: string): SharePath | null {
  const match = SHARE_PATH_PATTERN.exec(pathname);
  if (match === null) {
    return null;
  }

  let username: string;
  let slug: string;
  try {
    username = decodeURIComponent(match[1]);
    slug = decodeURIComponent(match[2]);
  } catch {
    // A malformed percent-escape (%zz) is not a share URL — the
    // server would never answer it anyway.
    return null;
  }
  if (username === '' || slug === '') {
    return null;
  }

  return { username, slug };
}

/** The share URL for a song (the dialog's copy-the-link source):
 *  origin + `/@<username>/<slug>` (05 FR-10.1.5). */
export function shareUrlFor(username: string, slug: string): string {
  return `${window.location.origin}/@${encodeURIComponent(username)}/${encodeURIComponent(slug)}`;
}
