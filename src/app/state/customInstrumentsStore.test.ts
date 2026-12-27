/**
 * customInstrumentsStore unit tests (P5.15). The vitest env is node —
 * the DOM/localStorage guards mean the store is pure state here
 * (themeStore precedent). The registry integration is pinned too: a
 * custom instrument MUST ride the registry (editorStore.addTrack and
 * the Add-track dialog resolve definitions through it).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { getInstrumentDefinition } from '../../core/instruments/registry';
import { buildInstrumentRef } from '../../core/instruments/types';
import {
  CUSTOM_INSTRUMENTS_STORAGE_KEY,
  customInstrumentActions,
  customInstrumentStore,
} from './customInstrumentsStore';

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

/** Remove every custom entry (name uniqueness + registry hygiene
 *  between tests — the store persists nothing in node, but the
 *  in-memory list would otherwise leak across tests). */
function removeAllCustomInstruments(): void {
  for (const entry of [...customInstrumentStore.getState().custom]) {
    customInstrumentActions.remove(entry.id);
  }
}

afterEach(removeAllCustomInstruments);

describe('customInstrumentActions.add', () => {
  it('adds a custom instrument, registers it, and lists it', () => {
    // GIVEN an empty custom list:
    const before = customInstrumentStore.getState().custom.length;

    // WHEN we add a valid instrument:
    const result = customInstrumentActions.add('Test Tabber', {
      strings: [43, 48, 52, 57],
      names: ['G', 'C', 'E', 'A'],
    });

    // THEN it lands in the store AND the registry (the Add-track
    // dialog lists it via listInstrumentDefinitions()):
    expect(result.ok).toBe(true);
    expect(customInstrumentStore.getState().custom).toHaveLength(before + 1);
    const definition = getInstrumentDefinition(
      result.ok ? result.id : 'missing',
    );
    expect(definition?.name).toBe('Test Tabber');
    expect(definition?.presets).toHaveLength(1);
    expect(definition?.presets[0].tuning.strings).toEqual([43, 48, 52, 57]);
    expect(definition?.defaultPresetId).toBe('default');
  });

  it('refuses an empty name', () => {
    const result = customInstrumentActions.add('   ', { strings: [40] });
    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining('empty'),
    });
    expect(customInstrumentStore.getState().custom).toHaveLength(0);
  });

  it('refuses an invalid tuning (the core contract validates)', () => {
    const result = customInstrumentActions.add('Bad Tuning', { strings: [] });
    expect(result.ok).toBe(false);
    expect(customInstrumentStore.getState().custom).toHaveLength(0);
  });

  it('refuses a duplicate built-in name (case-insensitive)', () => {
    const result = customInstrumentActions.add('guitar', { strings: [40] });
    expect(result.ok).toBe(false);
    expect((result as { error: string }).error).toMatch(/duplicates/);
  });

  it('refuses a duplicate custom name', () => {
    customInstrumentActions.add('Twin', { strings: [40] });
    const result = customInstrumentActions.add('Twin', { strings: [42] });
    expect(result.ok).toBe(false);
  });
});

describe('customInstrumentActions.update', () => {
  it('edits the definition and RE-REGISTERS under the same id', () => {
    const added = customInstrumentActions.add('Ephemera', {
      strings: [40, 45],
    });
    expect(added.ok).toBe(true);
    const id = added.ok ? added.id : '';

    const result = customInstrumentActions.update(id, 'Ephemera II', {
      strings: [38, 43, 48],
    });

    expect(result.ok).toBe(true);
    const entry = customInstrumentStore
      .getState()
      .custom.find((candidate) => candidate.id === id);
    expect(entry?.name).toBe('Ephemera II');
    expect(entry?.tuning.strings).toEqual([38, 43, 48]);
    // The registry definition follows (same id — tracks referencing it
    // keep resolving):
    expect(getInstrumentDefinition(id)?.name).toBe('Ephemera II');
    expect(getInstrumentDefinition(id)?.presets[0].tuning.strings).toEqual([
      38, 43, 48,
    ]);
  });

  it('keeps a track-captured tuning untouched (P5.15 decision)', () => {
    // GIVEN a track that captured the definition's tuning at add time
    // (buildInstrumentRef copies it — the editorStore.addTrack path):
    const added = customInstrumentActions.add('Capture Me', {
      strings: [40, 45, 50],
    });
    expect(added.ok).toBe(true);
    const id = added.ok ? added.id : '';
    const captured = buildInstrumentRef(
      getInstrumentDefinition(id)!,
      'default',
    );

    // WHEN the manager edits the definition:
    customInstrumentActions.update(id, 'Capture Me', { strings: [36, 41, 46] });

    // THEN the captured ref keeps the OLD tuning verbatim — the
    // manager edits the PRESET DEFINITION only; existing tracks never
    // change (and the store replaced the tuning object immutably).
    expect(captured.tuning.strings).toEqual([40, 45, 50]);
    expect(getInstrumentDefinition(id)?.presets[0].tuning.strings).toEqual([
      36, 41, 46,
    ]);
  });

  it('refuses an unknown id', () => {
    const result = customInstrumentActions.update('nope', 'X', {
      strings: [40],
    });
    expect(result.ok).toBe(false);
  });

  it('allows keeping the entry’s own name (uniqueness excludes self)', () => {
    const added = customInstrumentActions.add('Solo Name', { strings: [40] });
    const id = added.ok ? added.id : '';
    const result = customInstrumentActions.update(id, 'Solo Name', {
      strings: [42],
    });
    expect(result.ok).toBe(true);
  });
});

describe('customInstrumentActions.remove', () => {
  it('deletes the entry and unregisters it', () => {
    const added = customInstrumentActions.add('Gone Soon', { strings: [40] });
    const id = added.ok ? added.id : '';
    expect(getInstrumentDefinition(id)).toBeDefined();

    expect(customInstrumentActions.remove(id)).toBe(true);
    expect(
      customInstrumentStore.getState().custom.find((entry) => entry.id === id),
    ).toBeUndefined();
    expect(getInstrumentDefinition(id)).toBeUndefined();
  });

  it('reports false for an unknown id', () => {
    expect(customInstrumentActions.remove('nope')).toBe(false);
  });
});

describe('customInstrumentStore — entries shape', () => {
  it('stores plain serializable entries (the persistence contract)', () => {
    const added = customInstrumentActions.add('Serializable', {
      strings: [40, 45],
      names: ['E', 'A'],
    });
    expect(added.ok).toBe(true);
    const entry = customInstrumentStore
      .getState()
      .custom.find((candidate) => candidate.id === (added.ok ? added.id : ''));
    // JSON round-trip = the localStorage persistence shape:
    expect(JSON.parse(JSON.stringify(entry))).toEqual(entry);
    expect(entry).toMatchObject({ name: 'Serializable' });
  });
});

describe('customInstrumentsStore.load — tampered-storage guards (review round)', () => {
  // The hydration filter denies ids the registry knows — both the
  // module-load v1 four (the direct lookup) AND the P5.14 set, whose
  // ids are NOT in the registry yet at import time (app boot owns
  // registerP514InstrumentSet — the import-order trap).

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('denies ids that collide with ANY registry instrument at hydration', async () => {
    // GIVEN tampered storage: one entry per registry id family (the
    // v1 four + the P514 set) beside a genuine custom entry:
    stubLocalStorage({
      [CUSTOM_INSTRUMENTS_STORAGE_KEY]: JSON.stringify([
        { id: 'guitar', name: 'Fake Guitar', tuning: { strings: [40] } },
        { id: 'ukulele', name: 'Fake Uke', tuning: { strings: [40] } },
        { id: 'fiddle', name: 'Fake Fiddle', tuning: { strings: [40] } },
        { id: 'dobro', name: 'Fake Dobro', tuning: { strings: [40] } },
        { id: 'custom-real', name: 'Real Custom', tuning: { strings: [43] } },
      ]),
    });

    // WHEN the store module hydrates from the tampered cache:
    vi.resetModules();
    const { customInstrumentStore: reloaded } =
      await import('./customInstrumentsStore');

    // THEN every shadowing id is dropped; the genuine custom entry
    // SURVIVES — which also pins the single-load hydration fix (the
    // registration loop registers the survivors, so a second load()
    // would drop exactly them via the collision guard — the store
    // hydrated empty no matter what storage held):
    expect(reloaded.getState().custom.map((entry) => entry.id)).toEqual([
      'custom-real',
    ]);
  });

  it('leaves the P514 boot registration unshadowed (the import-order trap)', async () => {
    // GIVEN tampered storage carrying a P5.14 id: this module
    // hydrates at IMPORT time — registerP514InstrumentSet() has NOT
    // run yet (app boot owns it), so the registry-collision lookup
    // alone would let the entry through, register it here, and the
    // boot registration would then SKIP the id ("already
    // registered") — the tampered entry shadowing the real set:
    stubLocalStorage({
      [CUSTOM_INSTRUMENTS_STORAGE_KEY]: JSON.stringify([
        { id: 'ukulele', name: 'Fake Uke', tuning: { strings: [40] } },
      ]),
    });
    vi.resetModules();
    const { customInstrumentStore: reloaded } =
      await import('./customInstrumentsStore');

    // THEN the tampered entry never reaches the store:
    expect(reloaded.getState().custom).toHaveLength(0);

    // AND app boot registers the REAL ukulele — name + pinned
    // reentrant strings, not the tampered ones:
    const registry = await import('../../core/instruments/registry');
    registry.registerP514InstrumentSet();
    expect(registry.getInstrumentDefinition('ukulele')?.name).toBe('Ukulele');
    expect(
      registry.getInstrumentDefinition('ukulele')?.presets[0].tuning.strings,
    ).toEqual([67, 60, 64, 69]);
  });
});

describe('hydration per-entry isolation (P5.14-5.16 review round 2)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('drops a record with a missing tuning alone — valid siblings survive', async () => {
    // The validator throws on undefined tuning; per the store's
    // stated per-entry isolation policy ONE malformed record must
    // never nuke the valid siblings (review round 2).
    stubLocalStorage({
      [CUSTOM_INSTRUMENTS_STORAGE_KEY]: JSON.stringify([
        { id: 'custom-malformed', name: 'Malformed' },
        {
          id: 'custom-survivor',
          name: 'Survivor',
          tuning: { strings: [40, 45, 50, 55] },
        },
      ]),
    });

    vi.resetModules();
    const { customInstrumentStore: reloaded } =
      await import('./customInstrumentsStore');

    expect(reloaded.getState().custom.map((entry) => entry.id)).toEqual([
      'custom-survivor',
    ]);
  });
});
