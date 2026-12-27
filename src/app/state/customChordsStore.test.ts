/**
 * customChordsStore unit tests (P5.16). The vitest env is node — the
 * DOM/localStorage guards mean the store is pure state here
 * (themeStore precedent). The merge rule pins (P5.16 task: "merge
 * order, dedupe name collisions") exercise the PURE
 * mergeChordLibrary — no store needed.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILT_IN_CHORD_LIBRARY } from '../../core/chords/library';
import {
  CUSTOM_CHORDS_STORAGE_KEY,
  customChordActions,
  customChordStore,
  mergeChordLibrary,
  referenceStringLabels,
  resolveAuthoringReference,
  type CustomChordAuthoringRef,
  type CustomChordEntry,
} from './customChordsStore';

const AM_BOX = [-1, 0, 2, 2, 1, 0];

/** Minimal localStorage stub for the hydration pins: the store runs
 *  load() at MODULE-IMPORT time, so each pin stubs the global, resets
 *  the module graph and re-imports (the file's other tests keep
 *  working against the static instance — the stub is never visible
 *  to them). */
function stubLocalStorage(initial: Record<string, string>): void {
  const entries = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    },
    removeItem: (key: string) => {
      entries.delete(key);
    },
    clear: () => {
      entries.clear();
    },
  });
}

function removeAllCustomChords(): void {
  for (const entry of [...customChordStore.getState().custom]) {
    customChordActions.remove(entry.id);
  }
}

afterEach(removeAllCustomChords);

describe('mergeChordLibrary (P5.16 merge rule)', () => {
  it('returns the built-ins untouched with no customs', () => {
    expect(mergeChordLibrary(BUILT_IN_CHORD_LIBRARY, [])).toEqual(
      BUILT_IN_CHORD_LIBRARY,
    );
  });

  it('appends custom-only names after the built-ins (store order)', () => {
    const custom: CustomChordEntry[] = [
      { id: 'a', name: 'Cadd9', frets: AM_BOX },
      { id: 'b', name: 'Dsus9', frets: AM_BOX },
    ];
    const merged = mergeChordLibrary(BUILT_IN_CHORD_LIBRARY, custom);
    // Built-ins first (their browse order), then the customs:
    expect(merged.slice(0, BUILT_IN_CHORD_LIBRARY.length)).toEqual(
      BUILT_IN_CHORD_LIBRARY,
    );
    expect(merged.map((shape) => shape.name)).toEqual([
      ...BUILT_IN_CHORD_LIBRARY.map((shape) => shape.name),
      'Cadd9',
      'Dsus9',
    ]);
  });

  it('lets a custom shape WIN a built-in name collision (in place)', () => {
    // The owner's own "Am" voicing shadows the book's — recorded
    // decision (a suffix variant was rejected: "Am (custom)" is not
    // an insertable symbol).
    const custom: CustomChordEntry[] = [
      { id: 'a', name: 'Am', frets: [5, 7, 7, 5, 5, 5] },
    ];
    const merged = mergeChordLibrary(BUILT_IN_CHORD_LIBRARY, custom);
    // The built-in browse order survives; the entry is REPLACED:
    expect(merged).toHaveLength(BUILT_IN_CHORD_LIBRARY.length);
    const amIndex = merged.findIndex((shape) => shape.name === 'Am');
    expect(amIndex).toBe(
      BUILT_IN_CHORD_LIBRARY.findIndex((shape) => shape.name === 'Am'),
    );
    expect(merged[amIndex].frets).toEqual([5, 7, 7, 5, 5, 5]);
  });

  it('keeps case-sensitive names distinct ("B7" ≠ "b7")', () => {
    const custom: CustomChordEntry[] = [{ id: 'a', name: 'b7', frets: AM_BOX }];
    const merged = mergeChordLibrary(BUILT_IN_CHORD_LIBRARY, custom);
    // 'B7' is built-in and stays; 'b7' is custom-only and appends:
    expect(merged.find((shape) => shape.name === 'B7')?.frets).toEqual(
      BUILT_IN_CHORD_LIBRARY.find((shape) => shape.name === 'B7')?.frets,
    );
    expect(merged.some((shape) => shape.name === 'b7')).toBe(true);
    expect(merged).toHaveLength(BUILT_IN_CHORD_LIBRARY.length + 1);
  });
});

describe('customChordActions.add', () => {
  it('adds a valid custom chord', () => {
    const result = customChordActions.add('Cadd9', AM_BOX);
    expect(result.ok).toBe(true);
    expect(customChordStore.getState().custom).toHaveLength(1);
    expect(customChordStore.getState().custom[0].frets).toEqual(AM_BOX);
  });

  it('refuses a name that is not a chord symbol', () => {
    // The palette INSERTS the name as a symbol — a name the entry
    // validator rejects could never be inserted (recorded rule).
    const result = customChordActions.add('not a chord', AM_BOX);
    expect(result.ok).toBe(false);
    expect(customChordStore.getState().custom).toHaveLength(0);
  });

  it('allows a built-in name collision (the custom shadows on merge)', () => {
    const result = customChordActions.add('Am', [5, 7, 7, 5, 5, 5]);
    expect(result.ok).toBe(true);
  });

  it('refuses a duplicate custom name (case-sensitive)', () => {
    customChordActions.add('Am', AM_BOX);
    const duplicate = customChordActions.add('Am', AM_BOX);
    expect(duplicate.ok).toBe(false);
    // Case is meaningful where the grammar allows it: 'AM' is a
    // DIFFERENT symbol (root A + suffix M) and passes. (Lowercase
    // roots like 'am' never reach the store — the symbol grammar
    // requires an uppercase root.)
    const differentCase = customChordActions.add('AM', AM_BOX);
    expect(differentCase.ok).toBe(true);
  });

  it.each([
    ['five frets', [-1, 0, 2, 2, 1]],
    ['a fret out of range', [-1, 0, 2, 2, 1, 13]],
    ['a non-integer fret', [-1, 0, 2.5, 2, 1, 0]],
    ['an all-muted box', [-1, -1, -1, -1, -1, -1]],
  ])('refuses a diagram with %s', (_label, frets) => {
    // The name is a VALID symbol in every case — the refusal must
    // come from the frets, not the name.
    const result = customChordActions.add('Csus7', frets as number[]);
    expect(result.ok).toBe(false);
    expect(customChordStore.getState().custom).toHaveLength(0);
  });
});

describe('customChordActions.update', () => {
  it('edits name + frets (uniqueness excludes self)', () => {
    const added = customChordActions.add('Gsus9', AM_BOX);
    const id = added.ok ? added.id : '';

    const renamed = customChordActions.update(id, 'Gsus9', [0, 2, 2, 1, 0, 0]);
    expect(renamed.ok).toBe(true);
    const keptName = customChordActions.update(id, 'Gsus9', AM_BOX);
    expect(keptName.ok).toBe(true);

    const entry = customChordStore
      .getState()
      .custom.find((candidate) => candidate.id === id);
    expect(entry?.frets).toEqual(AM_BOX);
    expect(entry?.name).toBe('Gsus9');
  });

  it('refuses an unknown id', () => {
    expect(customChordActions.update('nope', 'Am', AM_BOX).ok).toBe(false);
  });
});

describe('customChordActions.remove', () => {
  it('deletes the entry and reports false for unknown ids', () => {
    const added = customChordActions.add('Goner', AM_BOX);
    const id = added.ok ? added.id : '';
    expect(customChordActions.remove(id)).toBe(true);
    expect(customChordStore.getState().custom).toHaveLength(0);
    expect(customChordActions.remove(id)).toBe(false);
  });
});

describe('customChordsStore.load — tampered-storage guards (review round)', () => {
  // The hydration filter must enforce the SAME name rules the
  // add/update actions enforce — a tampered entry otherwise bypasses
  // the gate (duplicate React keys + find()-picks-first downstream).

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('drops a name the symbol grammar would refuse', async () => {
    // GIVEN tampered storage carrying a name the palette could never
    // insert ('Am (custom)' — the grammar's no-whitespace rule kills
    // it) beside a valid entry:
    stubLocalStorage({
      [CUSTOM_CHORDS_STORAGE_KEY]: JSON.stringify([
        { id: 'a', name: 'Am (custom)', frets: AM_BOX },
        { id: 'b', name: 'Cadd9', frets: AM_BOX },
      ]),
    });

    // WHEN the store module hydrates from the tampered cache:
    vi.resetModules();
    const { customChordStore: reloaded } = await import('./customChordsStore');

    // THEN the tampered name is gone; the valid entry survives:
    expect(reloaded.getState().custom.map((entry) => entry.name)).toEqual([
      'Cadd9',
    ]);
  });

  it('dedupes duplicate names, keeping the FIRST valid entry', async () => {
    // GIVEN tampered storage: two entries sharing a name (the merged
    // list renders key={name} — duplicates would be duplicate React
    // keys, and find()-by-name consumers would pick the first):
    stubLocalStorage({
      [CUSTOM_CHORDS_STORAGE_KEY]: JSON.stringify([
        { id: 'first', name: 'Csus7', frets: AM_BOX },
        { id: 'second', name: 'Csus7', frets: [-1, 0, 2, 2, 1, 0] },
      ]),
    });

    vi.resetModules();
    const { customChordStore: reloaded } = await import('./customChordsStore');

    // THEN only the first valid entry per name survives:
    const custom = reloaded.getState().custom;
    expect(custom).toHaveLength(1);
    expect(custom[0].id).toBe('first');
  });

  it('gives the name slot to the first VALID entry when an invalid duplicate comes first', async () => {
    // GIVEN a tampered list where the grammar-INVALID duplicate comes
    // first — the invalid entry must not win the dedupe race:
    stubLocalStorage({
      [CUSTOM_CHORDS_STORAGE_KEY]: JSON.stringify([
        { id: 'bad', name: 'not a chord', frets: AM_BOX },
        { id: 'good', name: 'Gsus9', frets: AM_BOX },
        { id: 'dup', name: 'Gsus9', frets: AM_BOX },
      ]),
    });

    vi.resetModules();
    const { customChordStore: reloaded } = await import('./customChordsStore');

    // THEN the first VALID entry per name wins:
    expect(reloaded.getState().custom.map((entry) => entry.id)).toEqual([
      'good',
    ]);
  });
});

describe('per-instrument authoring reference (P5 lane)', () => {
  // Owner report (verbatim): "the chords displaying are correct, but
  // when I click 'Add custom chord...' it goes back to the 6 guitar
  // strings even though I had the 5 string banjo selected." The entry
  // schema carries the authoring reference; validation is
  // reference-driven (the fret count is the REFERENCE's string count).

  /** The banjo chord-book reference (drone omitted — the library's
   *  pinned convention): 4 melodic strings, D3 G3 B3 D4. */
  const BANJO_REF: CustomChordAuthoringRef = {
    instrumentId: 'banjo',
    tuning: { strings: [50, 55, 59, 62], names: ['D', 'G', 'B', 'D'] },
  };
  const BANJO_AM = [2, 2, 1, 2];

  it('add_withBanjoReference_storesTheReferenceAndAcceptsTheReferenceStringCount', () => {
    // GIVEN the banjo chord-book reference and its 4-fret Am box:
    const result = customChordActions.add('BanjoAm', BANJO_AM, BANJO_REF);
    expect(result.ok).toBe(true);

    // WHEN the entry is read back,
    // THEN it carries the reference (instrumentId + string signature)
    // and the authored frets:
    const entry = customChordStore
      .getState()
      .custom.find((candidate) => candidate.name === 'BanjoAm');
    expect(entry?.authoring).toEqual(BANJO_REF);
    expect(entry?.frets).toEqual(BANJO_AM);
  });

  it('add_withSixFretsOnAFourStringReference_isRefused', () => {
    // GIVEN the banjo reference (4 strings):
    // WHEN the diagram carries 6 frets (the guitar box),
    // THEN the add is refused — the count validates against the
    // REFERENCE, and the error states the reference's count:
    const result = customChordActions.add('Csus9', AM_BOX, BANJO_REF);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toContain('4 frets');
    expect(customChordStore.getState().custom).toHaveLength(0);
  });

  it('add_withoutReference_storesTheGuitarStandardDefaultExplicitly', () => {
    // GIVEN a reference-less add (the legacy call shape):
    const result = customChordActions.add('Cadd9', AM_BOX);
    expect(result.ok).toBe(true);

    // WHEN the entry is read back,
    // THEN it carries the guitar standard default EXPLICITLY (new
    // entries always carry a reference — the absent field is
    // legacy-data-only):
    const entry = customChordStore.getState().custom[0];
    expect(entry.authoring?.instrumentId).toBe('guitar');
    expect(entry.authoring?.tuning.strings).toEqual([40, 45, 50, 55, 59, 64]);
  });

  it('add_withAMalformedReference_isRefused', () => {
    // GIVEN a reference the tamper guard rejects (the strings are not
    // even an array — a storage-tamper shape at the API boundary):
    const malformed = {
      instrumentId: 'banjo',
      tuning: { strings: 'nope' },
    } as unknown as CustomChordAuthoringRef;

    // WHEN added,
    // THEN the add is refused and nothing is stored:
    const result = customChordActions.add('BadRef', BANJO_AM, malformed);
    expect(result.ok).toBe(false);
    expect(customChordStore.getState().custom).toHaveLength(0);
  });

  it('update_keepsTheEntryAuthoringReference_andValidatesAgainstIt', () => {
    // GIVEN a banjo-authored entry:
    const added = customChordActions.add('BanjoAm', BANJO_AM, BANJO_REF);
    const id = added.ok ? added.id : '';

    // WHEN it is edited within its own box (4 frets),
    // THEN the edit lands and the reference rides through untouched:
    const renamed = customChordActions.update(id, 'BanjoAm2', [3, 2, 1, 2]);
    expect(renamed.ok).toBe(true);
    const entry = customChordStore
      .getState()
      .custom.find((candidate) => candidate.id === id);
    expect(entry?.authoring).toEqual(BANJO_REF);
    expect(entry?.frets).toEqual([3, 2, 1, 2]);

    // WHEN the edit carries 6 frets (the guitar box),
    // THEN the update is refused — the entry's own reference sets the
    // count (recorded judgment: the reference is immutable on edit):
    const wrongBox = customChordActions.update(id, 'BanjoAm2', AM_BOX);
    expect(wrongBox.ok).toBe(false);
  });

  it('resolveAuthoringReference_defaultsLegacyEntriesToTheGuitarStandardBox', () => {
    // GIVEN an entry WITHOUT the field (legacy data shape):
    const legacy: CustomChordEntry = {
      id: 'legacy',
      name: 'Csus7',
      frets: AM_BOX,
    };

    // WHEN the reference resolves,
    // THEN it defaults to the guitar standard box (migration by read):
    const reference = resolveAuthoringReference(legacy);
    expect(reference.instrumentId).toBe('guitar');
    expect(reference.tuning.strings).toEqual([40, 45, 50, 55, 59, 64]);
  });

  it('referenceStringLabels_readTheNames_elseFallBackToTheScientificPitchName', () => {
    // GIVEN a reference WITH display names:
    expect(referenceStringLabels(BANJO_REF)).toEqual(['D', 'G', 'B', 'D']);
    // GIVEN a reference WITHOUT them (a nameless custom tuning):
    const nameless: CustomChordAuthoringRef = {
      instrumentId: 'custom-thing',
      tuning: { strings: [40, 45] },
    };
    // THEN every stop still labels (the pitch name of the open string):
    expect(referenceStringLabels(nameless)).toEqual(['E2', 'A2']);
  });

  it('mergeChordLibrary_attachesTheResolvedReference_andMixedReferencesRideUntouched', () => {
    // GIVEN a banjo-authored custom Am (the custom-wins collision) +
    // a guitar-referenced custom:
    const custom: CustomChordEntry[] = [
      { id: 'banjo-am', name: 'Am', frets: BANJO_AM, authoring: BANJO_REF },
      { id: 'guitar-add9', name: 'Cadd9', frets: AM_BOX },
    ];

    // WHEN merged,
    // THEN the collision shadow is unchanged (the banjo box replaces
    // the built-in Am IN PLACE) AND carries the banjo reference:
    const merged = mergeChordLibrary(BUILT_IN_CHORD_LIBRARY, custom);
    expect(merged).toHaveLength(BUILT_IN_CHORD_LIBRARY.length + 1);
    const amIndex = merged.findIndex((shape) => shape.name === 'Am');
    expect(amIndex).toBe(
      BUILT_IN_CHORD_LIBRARY.findIndex((shape) => shape.name === 'Am'),
    );
    expect(merged[amIndex].frets).toEqual(BANJO_AM);
    expect(merged[amIndex].authoring).toEqual(BANJO_REF);

    // AND the legacy custom gets the RESOLVED guitar default attached
    // (the derivation surfaces pass it through):
    const cadd9 = merged.find((shape) => shape.name === 'Cadd9');
    expect(cadd9?.authoring?.instrumentId).toBe('guitar');
    expect(cadd9?.authoring?.tuning.strings).toEqual([40, 45, 50, 55, 59, 64]);

    // AND built-ins carry NO reference (they stay guitar-referenced
    // by the derivation's default):
    expect(
      merged.find((shape) => shape.name === 'C')?.authoring,
    ).toBeUndefined();
  });
});

describe('customChordsStore.load — authoring reference hydration', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('reads a legacy entry (no authoring field) as the guitar standard default', async () => {
    // GIVEN storage carrying a LEGACY entry (no authoring field — the
    // pre-lane data shape):
    stubLocalStorage({
      [CUSTOM_CHORDS_STORAGE_KEY]: JSON.stringify([
        { id: 'legacy', name: 'Csus7', frets: AM_BOX },
      ]),
    });

    // WHEN the store module hydrates:
    vi.resetModules();
    const reloaded = await import('./customChordsStore');

    // THEN the entry survives with the field ABSENT (read-time
    // default — no write-rewrite), and resolving it yields the guitar
    // standard box:
    const entry = reloaded.customChordStore.getState().custom[0];
    expect(entry.id).toBe('legacy');
    expect(entry.authoring).toBeUndefined();
    expect(reloaded.resolveAuthoringReference(entry).tuning.strings).toEqual([
      40, 45, 50, 55, 59, 64,
    ]);
  });

  it('keeps a valid reference-bearing entry with the reference string count', async () => {
    // GIVEN a banjo-authored entry (4 strings, 4 frets):
    stubLocalStorage({
      [CUSTOM_CHORDS_STORAGE_KEY]: JSON.stringify([
        {
          id: 'banjo-am',
          name: 'BanjoAm',
          frets: [2, 2, 1, 2],
          authoring: {
            instrumentId: 'banjo',
            tuning: { strings: [50, 55, 59, 62], names: ['D', 'G', 'B', 'D'] },
          },
        },
      ]),
    });

    vi.resetModules();
    const { customChordStore: reloaded } = await import('./customChordsStore');

    const custom = reloaded.getState().custom;
    expect(custom).toHaveLength(1);
    expect(custom[0].authoring?.tuning.strings).toEqual([50, 55, 59, 62]);
  });

  it('drops an entry whose reference is malformed (tamper guard)', async () => {
    // GIVEN storage carrying a tampered reference (strings not an
    // array) beside a valid entry:
    stubLocalStorage({
      [CUSTOM_CHORDS_STORAGE_KEY]: JSON.stringify([
        {
          id: 'bad',
          name: 'BadRef',
          frets: [2, 2, 1, 2],
          authoring: { instrumentId: 'banjo', tuning: { strings: 'nope' } },
        },
        { id: 'good', name: 'Csus7', frets: AM_BOX },
      ]),
    });

    vi.resetModules();
    const { customChordStore: reloaded } = await import('./customChordsStore');

    // THEN the malformed entry is gone; the legacy entry survives:
    expect(reloaded.getState().custom.map((entry) => entry.id)).toEqual([
      'good',
    ]);
  });

  it('drops an entry whose frets mismatch the reference count', async () => {
    // GIVEN a banjo-referenced entry carrying 6 frets (the guitar
    // box — the count validates against the reference):
    stubLocalStorage({
      [CUSTOM_CHORDS_STORAGE_KEY]: JSON.stringify([
        {
          id: 'mismatch',
          name: 'Mismatch',
          frets: [-1, 0, 2, 2, 1, 0],
          authoring: {
            instrumentId: 'banjo',
            tuning: { strings: [50, 55, 59, 62] },
          },
        },
        { id: 'good', name: 'Csus7', frets: AM_BOX },
      ]),
    });

    vi.resetModules();
    const { customChordStore: reloaded } = await import('./customChordsStore');

    expect(reloaded.getState().custom.map((entry) => entry.id)).toEqual([
      'good',
    ]);
  });

  it('drops an entry whose reference names length mismatches the strings', async () => {
    // GIVEN a reference whose names do not match its strings:
    stubLocalStorage({
      [CUSTOM_CHORDS_STORAGE_KEY]: JSON.stringify([
        {
          id: 'mismatched-names',
          name: 'BadNames',
          frets: [2, 2, 1, 2],
          authoring: {
            instrumentId: 'banjo',
            tuning: { strings: [50, 55, 59, 62], names: ['D', 'G'] },
          },
        },
        { id: 'good', name: 'Csus7', frets: AM_BOX },
      ]),
    });

    vi.resetModules();
    const { customChordStore: reloaded } = await import('./customChordsStore');

    expect(reloaded.getState().custom.map((entry) => entry.id)).toEqual([
      'good',
    ]);
  });
});
