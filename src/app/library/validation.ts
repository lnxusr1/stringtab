/**
 * Library mutation validation mirrors (P2.9; FR-1.2.2/FR-1.2.5).
 *
 * The client-side mirrors of the server's gates — the auth views'
 * pattern ("Live-validation error (client mirror; the server stays
 * authoritative)", fields.tsx). The server remains the arbiter; the
 * mirror exists so the settings dialog can show the error state
 * (FR-1.2.5 `slug_taken` included) BEFORE a write, instead of
 * discovering it at drain time (where it would quarantine, SY-7).
 */

import { isValidSlug } from '../../core/util/slug';

/** Mirrors SongService::MAX_TITLE_LENGTH (docs/mock-server.md:
 *  songs.title VARCHAR(200) — the backend-only column hardening). */
export const MAX_TITLE_LENGTH = 200;

/** FR-1.2.2 rename: non-empty after trim, within the column bound. */
export function titleError(title: string): string | null {
  const trimmed = title.trim();
  if (trimmed === '') {
    return 'Title cannot be empty.';
  }
  if (trimmed.length > MAX_TITLE_LENGTH) {
    return `Title must be ${MAX_TITLE_LENGTH} characters or fewer.`;
  }
  return null;
}

/** FR-1.2.5 slug shape: URL-safe (lowercase a-z, digits, `-`, `_`),
 *  3-64 chars. */
export function slugError(slug: string): string | null {
  if (!isValidSlug(slug)) {
    return 'Slug must be 3-64 characters: lowercase a-z, digits, "-" or "_".';
  }
  return null;
}

/** FR-1.2.5 uniqueness: unique per username among CURRENT songs —
 *  the client mirror checks the cached library's slugs (the cache is
 *  the full library, 03 Q5). The caller passes the OTHER songs'
 *  slugs (re-taking your own slug is always fine — the server's
 *  taken-check excludes the row). A race the mirror cannot see (two
 *  devices) lands as 409 `slug_taken` at drain time → quarantine
 *  (SY-7) — the server stays authoritative. */
export function slugTakenError(
  slug: string,
  otherSlugs: readonly (string | null | undefined)[],
): string | null {
  const taken = otherSlugs.some(
    (candidate) => candidate !== undefined && candidate === slug,
  );
  return taken ? 'That slug is already in use (slug_taken).' : null;
}
