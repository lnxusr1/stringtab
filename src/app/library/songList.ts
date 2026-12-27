/**
 * Library list logic (P2.9; 05 FR-1.2.1 — pure, headless-testable).
 *
 * FR-1.2.1: "Song list from server (cached locally): title, artist,
 * updated date; search by title/artist; sort by updated/title."
 *
 * Judgment call (reported): search and sort run CLIENT-SIDE over the
 * cached list rather than through the server's `?q=` / `?sort=`
 * parameters. The cache is the full library (03 Q5 cache-all) and the
 * library view is cache-first + refresh (the task's sync posture), so
 * a client-side mirror gives instant, OFFLINE-correct search/sort —
 * the server parameters stay available for server-side consumers and
 * the mirror below matches their semantics for the OBSERVABLE
 * contract (the mock's `${title} ${artist ?? ''}` lowercased
 * substring over title+artist; updatedAt DESC / title ASC + updatedAt
 * DESC tie-break — the real backend's ORDER BY clauses).
 *
 * Footnote (P2.9 review): "matches exactly" holds for the observable
 * contract, not for every byte-level edge. The server's ORDER BY
 * title ASC runs under the table's MySQL collation (the _ci/_ai
 * families are case- AND accent-insensitive), while localeCompare is
 * locale-dependent and case-aware — mixed-case title sets ('Apple'
 * vs 'apple') or accented characters can order differently between
 * the two, and LOWER()/toLowerCase() diverge on the same families
 * (Turkish dotted-I, for one). The library list is a cache-first
 * projection, not a server query, so the divergence is cosmetic —
 * the unit tests normalize case for exactly this reason. Pin the
 * collation here before "fixing" the mirror to match MySQL byte for
 * byte: that would break the offline-correct promise instead.
 *
 * P4 (owner: "clicking on a header to re-sort via that column"):
 * the sort is the {key, direction} model below — title/artist/
 * updated × asc/desc. DEFAULT_LIBRARY_SORT reproduces the legacy
 * 'updatedAt' ordering byte-for-byte (newest first); 'artist' is the
 * client-only extension with the documented nulls-last rule.
 *
 * P4 owner direction (the toolbar sort select is REMOVED): the
 * table-head buttons are the ONE sort surface at EVERY width — on
 * desktop the head is the column grid, at ≤700px it becomes a
 * compact control strip (app.css) so phones keep the same sorting
 * vocabulary. The select's ASC-direction deviation (it had no
 * direction affordance) disappears WITH the control.
 */

/** FR-1.2.1 sort keys. 'title'/'updatedAt' mirror the server's
 *  `?sort=` whitelist; 'artist' is a CLIENT-ONLY extension (P4:
 *  the table head sorts by artist — the server whitelist does not
 *  carry it, so the server mirror stays exactly `updatedAt|title`). */
export type LibrarySortKey = 'title' | 'artist' | 'updatedAt';

/** Sort direction. 'asc' is the key's NATURAL order — A→Z for the
 *  text keys, oldest→newest for the timestamp key; 'desc' the
 *  reverse. One meaning per direction across all three keys (no
 *  per-column inversions — a single rule is easier to reason about
 *  and to pin). */
export type LibrarySortDirection = 'asc' | 'desc';

/** P4 sort model (owner: "allow clicking on a header to re-sort via
 *  that column"): ONE key + ONE direction, written by the table-head
 *  sort buttons — the ONE sort surface at every width (desktop
 *  column grid, phone control strip). */
export interface LibrarySort {
  readonly key: LibrarySortKey;
  readonly direction: LibrarySortDirection;
}

/** DEFAULT preserves P2.9's EXACT output order (judgment call,
 *  reported): the old `sort: 'updatedAt'` was a descending
 *  sortKeyOf comparator — newest first. Reading that direction
 *  semantic, the default state is {updatedAt, desc}: byte-identical
 *  ordering, the existing pins do not move (the unit suite proves
 *  it against a copy of the legacy comparator).
 *
 *  Object.freeze is the door (review round nit): the `readonly`
 *  TYPE is a sticky note — the compiler only warns. The store seeds
 *  its initial state AND EMPTY_LIBRARY_STATE with THIS shared
 *  object, so a write through any consumer would corrupt every
 *  other one; freeze turns a future write into a loud TypeError
 *  (strict mode) instead of silent shared-state rot. */
export const DEFAULT_LIBRARY_SORT: LibrarySort = Object.freeze({
  key: 'updatedAt',
  direction: 'desc',
});

/** One library row (the cache record projected to list fields). */
export interface LibrarySongItem {
  readonly id: string;
  readonly title: string;
  readonly artist: string | null;
  /** Comments/copyright lane (owner request): the song's TEF header
   *  text — the settings dialog prefills from it (the row does NOT
   *  render it; the dialog is where song properties live — scope
   *  discipline, 06 ledger). Absent = the record carries no value
   *  (legacy records; the sidecar keeps its own export fallback —
   *  04 precedence ruling). */
  readonly comments?: string | null;
  /** Comments/copyright lane: the same family as {@link
   *  LibrarySongItem.comments} (the TEF header copyright field). */
  readonly copyright?: string | null;
  /** Library-tags lane (05 FR-1.2 amendment): the song's tags, as
   *  written (trim/dedupe happened on write — normalizeSongTags).
   *  Rows render them as muted clickable badges; the toolbar dropdown
   *  lists the LIBRARY-WIDE vocabulary (listLibraryTags). */
  readonly tags: readonly string[];
  /** Display timestamp source: the server `updatedAt` when known,
   *  else the cache-write epoch (local-only songs). */
  readonly updatedAtMs: number;
  readonly serverUpdatedAt: string | null;
  readonly version: number;
  readonly slug: string | null;
  /** SY-2: awaiting conflict resolution. */
  readonly conflicted: boolean;
  /** Never reached the server (version 0 — pending create, or a
   *  logged-out local song awaiting adoption, SY-6). */
  readonly localOnly: boolean;
}

/** FR-1.2.1 search: case-insensitive substring over "title artist
 *  tags" — the exact semantics of the server's `?q=` mirror
 *  (SongService list: LOWER(CONCAT(title, ' ', COALESCE(artist, ''),
 *  ' ', COALESCE(tags, ''))) LIKE %q%). The tags leg is the
 *  library-tags lane amendment (owner ruling: "a search should
 *  include searching tags") — a tag word finds the song even when
 *  neither title nor artist contains it. An empty/whitespace-only
 *  query matches everything. */
export function filterSongs(
  items: readonly LibrarySongItem[],
  query: string,
): readonly LibrarySongItem[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') {
    return items;
  }
  return items.filter((item) =>
    `${item.title} ${item.artist ?? ''} ${item.tags.join(' ')}`
      .toLowerCase()
      .includes(needle),
  );
}

/** The library-wide tag vocabulary for the toolbar dropdown (owner
 *  ruling: "that dropdown should just list all the tags in the system
 *  sorted of course"): every distinct tag across the given items,
 *  PLAIN string sort (Array.sort default — code-unit order, the
 *  deterministic non-locale comparator; NOT localeCompare, which is
 *  locale-dependent and would drift between machines). Suggestions
 *  in the chip fields read the same list — one vocabulary, one
 *  order, no drift. */
export function listLibraryTags(
  items: readonly LibrarySongItem[],
): readonly string[] {
  const seen = new Set<string>();
  for (const item of items) {
    for (const tag of item.tags) {
      seen.add(tag);
    }
  }
  return [...seen].sort();
}

/** The sort's timestamp source: the SERVER timestamp when present
 *  (the authoritative "updated date" — FR-1.2.1): songs pulled in
 *  the same delta share a cache-write epoch, and sorting on THAT
 *  would make the order pull-batch-dependent. Local-only songs (no
 *  server timestamp) fall back to the cache-write epoch. */
function sortKeyOf(item: LibrarySongItem): number {
  if (item.serverUpdatedAt !== null) {
    const parsed = Date.parse(item.serverUpdatedAt);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return item.updatedAtMs;
}

/** +1 for asc, -1 for desc — the primary key's direction sign. */
function directionSign(direction: LibrarySortDirection): number {
  return direction === 'asc' ? 1 : -1;
}

/** The tie-break chain shared by the title/artist keys: updatedAt
 *  DESC (the server ORDER BY mirror's tie-break vocabulary). */
function tieBreakByUpdatedDesc(
  left: LibrarySongItem,
  right: LibrarySongItem,
): number {
  return sortKeyOf(right) - sortKeyOf(left);
}

/** P4 artist comparator — NULLS LAST in BOTH directions (documented
 *  rule): a song with no artist renders '—' and never fronts the
 *  column whatever the direction; only named artists sort A→Z/Z→A.
 *  An EMPTY-STRING artist is NOT a null — it is a name the user
 *  typed, and it sorts alphabetically (before letters, as '').
 *  Ties (same artist, or both null) fall to the tie-break chain —
 *  title ASC, then updated DESC, then id ASC — direction-
 *  INDEPENDENT (fixed), so the order is TOTAL and deterministic
 *  whatever the primary direction: every pair is comparable, even
 *  the identical artist+title+stamp pair the id tie-break exists
 *  for (see the chain's comment below). */
function compareArtistKey(
  left: LibrarySongItem,
  right: LibrarySongItem,
  sign: number,
): number {
  if (left.artist === null && right.artist !== null) {
    return 1; // nulls LAST, both directions
  }
  if (right.artist === null && left.artist !== null) {
    return -1;
  }
  if (left.artist !== null && right.artist !== null) {
    const primary = left.artist.localeCompare(right.artist) * sign;
    if (primary !== 0) {
      return primary;
    }
  }
  // Both null (or the same name): title ASC, then updated DESC,
  // then ID ASC. The id is the FINAL tie-break that makes the
  // artist key TOTAL (review round #2): an identical
  // artist+title+stamp pair is a REAL corner — songs pulled in the
  // same delta share a cache epoch, and Duplicate exists — and
  // without it the comparator returns 0 in BOTH directions, so the
  // stable sort defers to cache iteration order and the output
  // depends on the input permutation. The title/updatedAt keys
  // deliberately keep the legacy comparators (stable sort, no id
  // tie-break) — see sortSongs' honest docs.
  return (
    left.title.localeCompare(right.title) ||
    tieBreakByUpdatedDesc(left, right) ||
    left.id.localeCompare(right.id)
  );
}

/** P4 sort model (see DEFAULT_LIBRARY_SORT for the direction
 *  semantics). Pure — the input is not mutated.
 *
 *  Judgment calls (reported):
 *   - 'updatedAt' carries NO tie-break (ties keep the cache
 *     iteration order via the stable sort) — the legacy comparator
 *     had none and the DEFAULT must stay byte-identical;
 *   - 'title' keeps the legacy tie-break (updatedAt DESC) in BOTH
 *     directions — the mirror of the server's ORDER BY title tie;
 *   - 'artist' is client-side only (the server `?sort=` whitelist
 *     is updatedAt|title) with the nulls-last + tie-break chain
 *     above — the id tie-break at its end is what makes the order
 *     TOTAL (every pair comparable, permutation-invariant). */
export function sortSongs(
  items: readonly LibrarySongItem[],
  sort: LibrarySort,
): readonly LibrarySongItem[] {
  const sorted = [...items];
  const sign = directionSign(sort.direction);
  switch (sort.key) {
    case 'artist':
      sorted.sort((left, right) => compareArtistKey(left, right, sign));
      return sorted;
    case 'title':
      sorted.sort(
        (left, right) =>
          left.title.localeCompare(right.title) * sign ||
          tieBreakByUpdatedDesc(left, right),
      );
      return sorted;
    case 'updatedAt':
      sorted.sort((left, right) => sign * (sortKeyOf(left) - sortKeyOf(right)));
      return sorted;
  }
}

/** P4 header-click rule (owner): clicking a DIFFERENT column
 *  switches the key with direction ASC; clicking the SAME column
 *  toggles the direction. Pure — the caller feeds it the current
 *  state (the store's setSort lands the result). */
export function sortStateAfterHeaderClick(
  current: LibrarySort,
  key: LibrarySortKey,
): LibrarySort {
  if (current.key !== key) {
    return { key, direction: 'asc' };
  }
  return {
    key,
    direction: current.direction === 'asc' ? 'desc' : 'asc',
  };
}

/** The visible list: tag filter THEN search THEN sort (one function
 *  keeps the view honest about "what the list shows"). `tagFilter`
 *  is the library-tags lane's single-active dropdown filter (null =
 *  All): a row survives only when it carries that exact tag; the
 *  search predicate runs on top (search matches tags too — the two
 *  filters compose, they do not replace each other). */
export function visibleSongs(
  items: readonly LibrarySongItem[],
  query: string,
  sort: LibrarySort,
  tagFilter: string | null = null,
): readonly LibrarySongItem[] {
  const filtered =
    tagFilter === null
      ? items
      : items.filter((item) => item.tags.includes(tagFilter));
  return sortSongs(filterSongs(filtered, query), sort);
}

/** FR-1.2.1 "updated date" rendering: a locale date for the row.
 *  Prefers the server timestamp (the authoritative "updated"); falls
 *  back to the cache-write epoch for local-only songs. Invalid/absent
 *  values render as an em dash rather than "Invalid Date". */
export function formatUpdatedAt(item: LibrarySongItem): string {
  const source = item.serverUpdatedAt ?? null;
  const date = source !== null ? new Date(source) : new Date(item.updatedAtMs);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}
