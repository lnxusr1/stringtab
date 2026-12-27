/** Song slug rules per 05 FR-1.2.5: URL-safe lowercase a-z, digits, - _ ;
 *  3-64 chars; auto-derived from title at creation.
 *
 * Single source of truth (P1 review item 4): the validation pattern and
 * helper live here; `model/validate.ts` imports them instead of keeping
 * its own copy of the regex.
 */

/** FR-1.2.5: 3-64 chars of lowercase a-z, digits, `-`, `_`. */
export const SLUG_PATTERN = /^[a-z0-9_-]{3,64}$/;

/** True when `slug` satisfies the FR-1.2.5 shape (3-64 chars, [a-z0-9_-]). */
export function isValidSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug);
}

/**
 * Auto-derive a slug from a title. The TRANSFORM charset is intentionally
 * narrower than the validation charset: everything outside a-z0-9 becomes
 * a hyphen (including `_`, which FR-1.2.5 permits in stored slugs but
 * which titles rarely need), then leading/trailing hyphens are trimmed
 * and the result capped at 64 chars.
 */
export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
}
