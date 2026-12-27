/**
 * Library list logic tests (P2.9; FR-1.2.1).
 *
 * P4 (owner: "clicking on a header to re-sort via that column"):
 * the sort model is {key, direction} — title/artist/updatedAt ×
 * asc/desc. The DEFAULT-preservation block below is the proof: the
 * legacy P2.9 comparators are copied VERBATIM into the test file and
 * the new model must agree with them item-for-item on a messy
 * corpus (server stamps, local-only fallbacks, invalid stamps,
 * same-stamp ties, same-title pairs, null artists).
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIBRARY_SORT,
  filterSongs,
  formatUpdatedAt,
  listLibraryTags,
  sortSongs,
  sortStateAfterHeaderClick,
  visibleSongs,
  type LibrarySongItem,
} from './songList';

function item(overrides: Partial<LibrarySongItem> = {}): LibrarySongItem {
  return {
    id: 'id-1',
    title: 'Song',
    artist: null,
    tags: [],
    updatedAtMs: 1000,
    serverUpdatedAt: null,
    version: 1,
    slug: 'song',
    conflicted: false,
    localOnly: false,
    ...overrides,
  };
}

describe('filterSongs (FR-1.2.1 search by title/artist)', () => {
  const items = [
    item({ id: 'a', title: 'Wonderwall', artist: 'Oasis' }),
    item({ id: 'b', title: 'Creep', artist: 'Radiohead' }),
    item({ id: 'c', title: 'Backup Song', artist: null }),
  ];

  it('matches case-insensitively over title and artist', () => {
    expect(filterSongs(items, 'WONDER').map((i) => i.id)).toEqual(['a']);
    expect(filterSongs(items, 'radiohead').map((i) => i.id)).toEqual(['b']);
  });

  it('matches the server mirror semantics: "title artist" concatenated substring', () => {
    // The server's ?q= mirrors LOWER(CONCAT(title, ' ', artist)) LIKE
    // %q% per row — a query spanning the title/artist boundary inside
    // ONE row matches:
    expect(filterSongs(items, 'l oasis').map((i) => i.id)).toEqual(['a']);
    // ...while a query spanning rows never does:
    expect(filterSongs(items, 'wall cre').map((i) => i.id)).toEqual([]);
    expect(filterSongs(items, 'eep').map((i) => i.id)).toEqual(['b']);
  });

  it('an empty or whitespace-only query matches everything', () => {
    expect(filterSongs(items, '')).toHaveLength(3);
    expect(filterSongs(items, '   ')).toHaveLength(3);
  });

  it('a song without an artist still matches on title alone', () => {
    expect(filterSongs(items, 'backup').map((i) => i.id)).toEqual(['c']);
  });
});

describe('sortSongs (P4 model: key + direction)', () => {
  const items = [
    item({ id: 'a', title: 'zebra', updatedAtMs: 300 }),
    item({ id: 'b', title: 'apple', updatedAtMs: 200 }),
    item({ id: 'c', title: 'Mango', updatedAtMs: 100 }),
  ];

  it('updatedAt DESC sorts newest first (the server default)', () => {
    expect(
      sortSongs(items, { key: 'updatedAt', direction: 'desc' }).map(
        (i) => i.id,
      ),
    ).toEqual(['a', 'b', 'c']);
  });

  it('updatedAt ASC is the exact reverse (oldest first)', () => {
    expect(
      sortSongs(items, { key: 'updatedAt', direction: 'asc' }).map((i) => i.id),
    ).toEqual(['c', 'b', 'a']);
  });

  it('sorts by the SERVER timestamp when present (the authoritative updated date)', () => {
    // GIVEN songs pulled in the SAME delta batch: the cache-write
    // epochs are identical (one now() per pull), but the server
    // timestamps differ — the sort must key the server timestamp,
    // or the order becomes pull-batch-dependent (the e2e list
    // proof's premise).
    const pulled = [
      item({
        id: 'old',
        updatedAtMs: 1000,
        serverUpdatedAt: '2026-01-01T00:00:00.000Z',
      }),
      item({
        id: 'new',
        updatedAtMs: 1000,
        serverUpdatedAt: '2026-06-01T00:00:00.000Z',
      }),
      item({
        id: 'mid',
        updatedAtMs: 1000,
        serverUpdatedAt: '2026-03-01T00:00:00.000Z',
      }),
    ];
    expect(
      sortSongs(pulled, { key: 'updatedAt', direction: 'desc' }).map(
        (i) => i.id,
      ),
    ).toEqual(['new', 'mid', 'old']);
  });

  it('title ASC sorts ascending, mirroring the server tie-break', () => {
    // localeCompare is case-aware ordering; the server's ORDER BY
    // title ASC uses the collation — the mirror keeps the observable
    // contract (ascending titles).
    expect(
      sortSongs(items, { key: 'title', direction: 'asc' }).map((i) =>
        i.title.toLocaleLowerCase(),
      ),
    ).toEqual(['apple', 'mango', 'zebra']);
  });

  it('title DESC sorts Z-to-A (the direction toggle on the same key)', () => {
    expect(
      sortSongs(items, { key: 'title', direction: 'desc' }).map((i) =>
        i.title.toLocaleLowerCase(),
      ),
    ).toEqual(['zebra', 'mango', 'apple']);
  });

  it('title sort tie-breaks on updatedAt DESC (the server ORDER BY mirror)', () => {
    // GIVEN two songs with the SAME title and distinct server stamps
    // (the server's ORDER BY title ASC, updated_at DESC):
    const songs = [
      item({
        id: 'older',
        title: 'Same Title',
        serverUpdatedAt: '2026-01-01T00:00:00.000Z',
      }),
      item({
        id: 'newer',
        title: 'Same Title',
        serverUpdatedAt: '2026-01-02T00:00:00.000Z',
      }),
    ];

    // THEN the newer song fronts (localeCompare ties → updatedAt DESC):
    expect(
      sortSongs(songs, { key: 'title', direction: 'asc' }).map((i) => i.id),
    ).toEqual(['newer', 'older']);
  });

  it('the title tie-break (updatedAt DESC) holds in BOTH directions', () => {
    // Judgment call (documented in songList.ts): the tie-break is
    // direction-INDEPENDENT — it mirrors the server's ORDER BY tie
    // vocabulary, and the direction applies to the primary key only.
    const songs = [
      item({
        id: 'older',
        title: 'Same Title',
        serverUpdatedAt: '2026-01-01T00:00:00.000Z',
      }),
      item({
        id: 'newer',
        title: 'Same Title',
        serverUpdatedAt: '2026-01-02T00:00:00.000Z',
      }),
    ];
    expect(
      sortSongs(songs, { key: 'title', direction: 'desc' }).map((i) => i.id),
    ).toEqual(['newer', 'older']);
  });

  it('does not mutate the input', () => {
    const before = items.map((i) => i.id);
    sortSongs(items, { key: 'title', direction: 'asc' });
    expect(items.map((i) => i.id)).toEqual(before);
  });
});

describe('sortSongs — the DEFAULT preserves P2.9 byte-for-byte', () => {
  // The legacy comparators, copied VERBATIM from the P2.9
  // implementation (sort: 'updatedAt' | 'title' as plain strings).
  // "Byte-identical default" is a TEST here, not a claim: the new
  // model must agree with these on the messy corpus below.
  const legacyKeyOf = (item: LibrarySongItem): number => {
    if (item.serverUpdatedAt !== null) {
      const parsed = Date.parse(item.serverUpdatedAt);
      if (!Number.isNaN(parsed)) {
        return parsed;
      }
    }
    return item.updatedAtMs;
  };
  const legacyUpdatedAtSort = (
    list: readonly LibrarySongItem[],
  ): LibrarySongItem[] =>
    [...list].sort((left, right) => legacyKeyOf(right) - legacyKeyOf(left));
  const legacyTitleSort = (
    list: readonly LibrarySongItem[],
  ): LibrarySongItem[] =>
    [...list].sort(
      (left, right) =>
        left.title.localeCompare(right.title) ||
        legacyKeyOf(right) - legacyKeyOf(left),
    );

  // A corpus with every shape the legacy comparator handled: server
  // stamps, local-only fallback, an invalid server stamp, a SAME-
  // STAMP tie with DISTINCT titles (catches any tie-break the new
  // model must NOT have added on the updated key), same-title pairs
  // (the legacy tie-break), and null artists.
  const corpus: LibrarySongItem[] = [
    item({
      id: 'server-old',
      title: 'Zebra',
      artist: 'Z',
      updatedAtMs: 500,
      serverUpdatedAt: '2026-01-01T00:00:00.000Z',
    }),
    item({
      id: 'server-new',
      title: 'Apple',
      artist: null,
      updatedAtMs: 500,
      serverUpdatedAt: '2026-06-01T00:00:00.000Z',
    }),
    item({ id: 'local-mid', title: 'Mango', artist: 'M', updatedAtMs: 300 }),
    item({
      id: 'invalid-stamp',
      title: 'Broken',
      artist: null,
      updatedAtMs: 400,
      serverUpdatedAt: 'not-a-date',
    }),
    item({ id: 'tie-z', title: 'Tie Z', artist: 'T', updatedAtMs: 200 }),
    item({ id: 'tie-a', title: 'Tie A', artist: 'T', updatedAtMs: 200 }),
    item({
      id: 'same-newer',
      title: 'Same Title',
      artist: 'S',
      serverUpdatedAt: '2026-02-02T00:00:00.000Z',
    }),
    item({
      id: 'same-older',
      title: 'Same Title',
      artist: 'S',
      serverUpdatedAt: '2026-01-01T00:00:00.000Z',
    }),
  ];

  it('the default state IS {updatedAt, desc} (and frozen)', () => {
    expect(DEFAULT_LIBRARY_SORT).toEqual({
      key: 'updatedAt',
      direction: 'desc',
    });
    // Review round nit: the readonly TYPE is a sticky note — the
    // freeze is the door (the store seeds TWO states with this
    // shared object; a write would corrupt every consumer).
    expect(Object.isFrozen(DEFAULT_LIBRARY_SORT)).toBe(true);
  });

  it('DEFAULT_LIBRARY_SORT output equals the legacy updatedAt order exactly', () => {
    // WHEN the messy corpus runs through the new default,
    // THEN it equals the legacy 'updatedAt' comparator's output
    // item-for-item (the existing pins do not move — ties keep the
    // cache iteration order via the stable sort, no new tie-break):
    expect(sortSongs(corpus, DEFAULT_LIBRARY_SORT).map((i) => i.id)).toEqual(
      legacyUpdatedAtSort(corpus).map((i) => i.id),
    );
  });

  it('the legacy title order is the new {title, asc} output exactly', () => {
    // The P2.9 'title' select value's observable contract survives
    // the model change: ascending titles + updatedAt-DESC tie-break.
    expect(
      sortSongs(corpus, { key: 'title', direction: 'asc' }).map((i) => i.id),
    ).toEqual(legacyTitleSort(corpus).map((i) => i.id));
  });
});

describe('sortSongs — the artist key (nulls last, total order)', () => {
  const items = [
    item({ id: 'null-1', title: 'Blank A', artist: null, updatedAtMs: 100 }),
    item({ id: 'null-2', title: 'Blank B', artist: null, updatedAtMs: 200 }),
    item({ id: 'zeta', title: 'Zed Song', artist: 'Zeta', updatedAtMs: 300 }),
    item({
      id: 'alpha',
      title: 'Alpha Song',
      artist: 'Alpha',
      updatedAtMs: 400,
    }),
    item({
      id: 'beta-old',
      title: 'Beta Old',
      artist: 'Beta',
      updatedAtMs: 500,
    }),
    item({
      id: 'beta-new',
      title: 'Beta New',
      artist: 'Beta',
      updatedAtMs: 600,
    }),
    // Review round #2 (the totality corner): an identical
    // artist + title + stamp pair — a REAL one (songs pulled in the
    // same delta share a cache epoch, and Duplicate exists). ONLY
    // the id tie-break separates them; every other item here has a
    // distinct epoch/title, so the permutation pin below could NOT
    // catch a missing id tie-break without them.
    item({
      id: 'twin-a',
      title: 'Twin Song',
      artist: 'Twin',
      updatedAtMs: 700,
    }),
    item({
      id: 'twin-b',
      title: 'Twin Song',
      artist: 'Twin',
      updatedAtMs: 700,
    }),
  ];

  it('artist ASC sorts A-to-Z with the missing-artist rows LAST', () => {
    // The '—' rows (null artist) never front the column, whatever
    // the direction (the documented nulls-last rule). The null pair
    // itself breaks on the tie-break chain: title ASC (Blank A then
    // Blank B).
    expect(
      sortSongs(items, { key: 'artist', direction: 'asc' }).map((i) => i.id),
    ).toEqual([
      'alpha',
      'beta-new',
      'beta-old',
      'twin-a',
      'twin-b',
      'zeta',
      'null-1',
      'null-2',
    ]);
  });

  it('artist DESC sorts Z-to-A and the missing-artist rows STILL sort last', () => {
    expect(
      sortSongs(items, { key: 'artist', direction: 'desc' }).map((i) => i.id),
    ).toEqual([
      'zeta',
      'twin-a',
      'twin-b',
      'beta-new',
      'beta-old',
      'alpha',
      'null-1',
      'null-2',
    ]);
  });

  it('same-artist ties break on title ASC, then updatedAt DESC', () => {
    // Beta ties: 'Beta New' fronts 'Beta Old' by title ASC; the
    // tie-break is direction-INDEPENDENT (documented judgment call).
    const asc = sortSongs(items, { key: 'artist', direction: 'asc' });
    const desc = sortSongs(items, { key: 'artist', direction: 'desc' });
    expect(asc.filter((i) => i.artist === 'Beta').map((i) => i.id)).toEqual([
      'beta-new',
      'beta-old',
    ]);
    expect(desc.filter((i) => i.artist === 'Beta').map((i) => i.id)).toEqual([
      'beta-new',
      'beta-old',
    ]);
  });

  it('an empty-string artist is a name, not a null — it sorts alphabetically', () => {
    // Judgment call (documented): only null is "missing" ('—');
    // '' is text the user typed and sorts before letters.
    const withEmpty = [
      item({ id: 'named', title: 'Named', artist: 'Zeta' }),
      item({ id: 'empty', title: 'Empty', artist: '' }),
      item({ id: 'missing', title: 'Missing', artist: null }),
    ];
    expect(
      sortSongs(withEmpty, { key: 'artist', direction: 'asc' }).map(
        (i) => i.id,
      ),
    ).toEqual(['empty', 'named', 'missing']);
  });

  it('an identical artist + title + stamp pair breaks on id ASC, both directions', () => {
    // Review round #2: the twin pair is the totality corner —
    // without the final id tie-break the comparator returns 0 in
    // BOTH directions and the stable sort defers to cache iteration
    // order (the key stops being total). The tie-break chain is
    // direction-INDEPENDENT, so id ASC holds under desc too.
    const twinOrder = (direction: 'asc' | 'desc'): string[] =>
      sortSongs(items, { key: 'artist', direction })
        .filter((i) => i.artist === 'Twin')
        .map((i) => i.id);
    expect(twinOrder('asc')).toEqual(['twin-a', 'twin-b']);
    expect(twinOrder('desc')).toEqual(['twin-a', 'twin-b']);
  });

  it('the order is total: any input permutation yields the same output', () => {
    // Totality + determinism (the tie-break chain makes every pair
    // comparable — no residual input-order dependence). The corpus
    // carries the twin pair (identical artist+title+stamp): the
    // REVERSAL below swaps their input order, so a regressed id
    // tie-break (stable sort → cache order) would surface here.
    const expected = sortSongs(items, { key: 'artist', direction: 'asc' });
    const reversed = sortSongs([...items].reverse(), {
      key: 'artist',
      direction: 'asc',
    });
    expect(reversed).toEqual(expected);
    // And a distinct rotation under the opposite direction:
    const rotated = sortSongs([...items.slice(2), ...items.slice(0, 2)], {
      key: 'artist',
      direction: 'desc',
    });
    expect(rotated).toEqual(
      sortSongs(items, { key: 'artist', direction: 'desc' }),
    );
  });
});

describe('sortStateAfterHeaderClick (P4 click rule)', () => {
  it('clicking a DIFFERENT column switches the key with ASC', () => {
    expect(
      sortStateAfterHeaderClick({ key: 'title', direction: 'desc' }, 'artist'),
    ).toEqual({ key: 'artist', direction: 'asc' });
    expect(
      sortStateAfterHeaderClick(DEFAULT_LIBRARY_SORT, 'updatedAt'),
    ).toEqual({ key: 'updatedAt', direction: 'asc' });
  });

  it('clicking the SAME column toggles the direction (key unchanged)', () => {
    expect(
      sortStateAfterHeaderClick({ key: 'title', direction: 'asc' }, 'title'),
    ).toEqual({ key: 'title', direction: 'desc' });
    expect(
      sortStateAfterHeaderClick(
        { key: 'updatedAt', direction: 'desc' },
        'updatedAt',
      ),
    ).toEqual({ key: 'updatedAt', direction: 'asc' });
  });
});

describe('visibleSongs', () => {
  it('filters then sorts in one projection', () => {
    const items = [
      item({ id: 'a', title: 'Beta Tune', updatedAtMs: 100 }),
      item({ id: 'b', title: 'Alpha Tune', updatedAtMs: 200 }),
      item({ id: 'c', title: 'Gamma Song', updatedAtMs: 300 }),
    ];
    expect(
      visibleSongs(items, 'tune', { key: 'title', direction: 'asc' }).map(
        (i) => i.id,
      ),
    ).toEqual(['b', 'a']);
  });

  it('the artist key projects through the same filter+sort path', () => {
    const items = [
      item({ id: 'a', title: 'Beta Tune', artist: 'Zeta', updatedAtMs: 100 }),
      item({ id: 'b', title: 'Alpha Tune', artist: null, updatedAtMs: 200 }),
      item({
        id: 'c',
        title: 'Gamma Song',
        artist: 'Alpha',
        updatedAtMs: 300,
      }),
    ];
    expect(
      visibleSongs(items, '', { key: 'artist', direction: 'asc' }).map(
        (i) => i.id,
      ),
    ).toEqual(['c', 'a', 'b']); // Alpha, Zeta, then the '—' row last
  });
});

describe('formatUpdatedAt (FR-1.2.1 updated date)', () => {
  it('prefers the server timestamp when present', () => {
    const rendered = formatUpdatedAt(
      item({ serverUpdatedAt: '2026-01-15T00:00:00.000Z', updatedAtMs: 5 }),
    );
    expect(rendered).toContain('2026');
    expect(rendered).not.toBe('—');
  });

  it('falls back to the cache epoch for local-only songs', () => {
    const rendered = formatUpdatedAt(
      item({
        serverUpdatedAt: null,
        updatedAtMs: Date.parse('2026-03-01T00:00:00.000Z'),
      }),
    );
    expect(rendered).toContain('2026');
  });

  it('renders an em dash for an invalid timestamp', () => {
    expect(formatUpdatedAt(item({ serverUpdatedAt: 'not-a-date' }))).toBe('—');
  });
});

// ============================================================================
// Library-tags lane (05 FR-1.2 amendment) — search predicate + dropdown
// vocabulary. MUTATION-PROOF by construction: every pin below fails if
// the tags leg is dropped from the predicate or the sort is skipped
// (the task's "mutation-proof the search-tag pin and the
// dropdown-sort pin" line).
// ============================================================================

describe('filterSongs — the tags leg (owner ruling: search includes tags)', () => {
  const items = [
    // The tag word appears in NO other field of row a: a mutation
    // that drops the tags leg from the predicate fails this pin.
    item({ id: 'a', title: 'Wonderwall', artist: 'Oasis', tags: ['britpop'] }),
    item({ id: 'b', title: 'Creep', artist: 'Radiohead', tags: [] }),
    item({ id: 'c', title: 'Big Iron', artist: null, tags: ['western'] }),
  ];

  it('matches a tag name the title and artist do NOT contain', () => {
    expect(filterSongs(items, 'britpop').map((i) => i.id)).toEqual(['a']);
    expect(filterSongs(items, 'WESTERN').map((i) => i.id)).toEqual(['c']);
  });

  it('the tags leg concatenates like the title/artist legs (boundary substring)', () => {
    // The mirror semantics: "title artist tags" space-joined — a
    // query spanning the artist/tags boundary inside ONE row matches:
    expect(filterSongs(items, 'oasis britpop').map((i) => i.id)).toEqual(['a']);
  });

  it('an untagged song never matches a tag-only query', () => {
    expect(filterSongs(items, 'britpop')).toHaveLength(1);
    expect(filterSongs(items, 'jazz')).toHaveLength(0);
  });
});

describe('listLibraryTags (the dropdown vocabulary — owner ruling: sorted)', () => {
  it('lists EVERY tag in the library, deduped across songs', () => {
    const items = [
      item({ id: 'a', tags: ['rock', 'jazz'] }),
      item({ id: 'b', tags: ['rock'] }),
      item({ id: 'c', tags: [] }),
    ];

    expect(listLibraryTags(items)).toEqual(['jazz', 'rock']);
  });

  it('sorts with the PLAIN string comparator (code-unit order, NOT locale)', () => {
    // MUTATION-PROOF the sort pin: the input arrives UNSORTED, and
    // the expected order is code-unit — 'Zephyr' (uppercase) precedes
    // 'apple' (lowercase), which localeCompare would order the other
    // way. A mutation that drops the .sort() fails this pin.
    const items = [
      item({ id: 'a', tags: ['zephyr'] }),
      item({ id: 'b', tags: ['apple'] }),
      item({ id: 'c', tags: ['Zephyr'] }),
    ];

    expect(listLibraryTags(items)).toEqual(['Zephyr', 'apple', 'zephyr']);
  });

  it('an empty library yields the empty vocabulary', () => {
    expect(listLibraryTags([])).toEqual([]);
    expect(listLibraryTags([item({ id: 'a', tags: [] })])).toEqual([]);
  });

  it('does not mutate the source items', () => {
    const items = [item({ id: 'a', tags: ['zephyr', 'apple'] })];

    listLibraryTags(items);

    expect(items[0]?.tags).toEqual(['zephyr', 'apple']);
  });
});

describe('visibleSongs — the tag filter (single-active dropdown filter)', () => {
  const items = [
    item({ id: 'a', title: 'Alpha', tags: ['rock'], updatedAtMs: 100 }),
    item({ id: 'b', title: 'Beta', tags: ['jazz'], updatedAtMs: 200 }),
    item({ id: 'c', title: 'Gamma', tags: ['rock', 'jazz'], updatedAtMs: 300 }),
  ];

  it('null filter shows everything; a tag filter keeps only its carriers', () => {
    expect(visibleSongs(items, '', DEFAULT_LIBRARY_SORT)).toHaveLength(3);
    expect(
      visibleSongs(items, '', DEFAULT_LIBRARY_SORT, 'rock').map((i) => i.id),
    ).toEqual(['c', 'a']);
    expect(
      visibleSongs(items, '', DEFAULT_LIBRARY_SORT, 'jazz').map((i) => i.id),
    ).toEqual(['c', 'b']);
  });

  it('a filter for a tag nobody carries yields the empty list', () => {
    expect(visibleSongs(items, '', DEFAULT_LIBRARY_SORT, 'opera')).toEqual([]);
  });

  it('the tag filter and the search COMPOSE (they do not replace each other)', () => {
    // Tag 'rock' + search 'alph' → only Alpha (Gamma carries the tag
    // but its title does not match the query):
    expect(
      visibleSongs(items, 'alph', DEFAULT_LIBRARY_SORT, 'rock').map(
        (i) => i.id,
      ),
    ).toEqual(['a']);
  });
});
