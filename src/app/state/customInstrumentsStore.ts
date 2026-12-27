/**
 * Custom instruments library (P5.15; the custom-stores pattern —
 * customTuningsStore precedent).
 *
 * The Manage Instruments dialog (InstrumentInventoryDialog) is the
 * mutation surface: add a custom instrument (name + string count +
 * per-string tunings via the shared tuning-strings editor), edit its
 * definition, delete it. Built-ins stay read-only (the registry
 * deep-freezes them — P1 review item 8 — and this store never touches
 * them).
 *
 * PERSISTENCE POSTURE (customTuningsStore precedent): device-local
 * localStorage under CUSTOM_INSTRUMENTS_STORAGE_KEY — an instrument
 * workflow preference, never worth blocking the UI or leaking across
 * accounts. Headless-testable like the other stores (the vitest env
 * is node): the DOM + localStorage touches are guarded — in node the
 * store is pure state.
 *
 * REGISTRY INTEGRATION (P5.15 architecture note): a custom
 * instrument MUST live in the instrument registry for the whole app
 * to see it — editorStore.addTrack / changeTrackInstrument resolve
 * definitions through the registry and throw on unknown ids (and the
 * registry is NOT this lane's to edit). So every mutation registers /
 * re-registers / unregisters the definition alongside the persisted
 * entry, and module load hydrates the registry from storage. The
 * registries' read-only contract holds: definitions registered from
 * here are deep-frozen by registerInstrument like any other.
 *
 * TRACK-CAPTURE DECISION (P5.15, recorded): tracks CAPTURE the
 * tuning at add time — buildInstrumentRef copies the preset's tuning
 * into the track's instrument ref, and this store replaces entries
 * immutably (a new tuning object on every edit). Editing a custom
 * instrument's definition therefore NEVER rewrites existing tracks:
 * the manager edits the PRESET DEFINITION only; tracks already using
 * the instrument keep the tuning they captured. Deleting a custom
 * instrument in use is allowed: the tracks keep their captured
 * tuning (they render/play from the ref, never a registry lookup)
 * but lose the registry entry — the dialog's confirm says so.
 */

import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'preact/compat';
import {
  getInstrumentDefinition,
  listInstrumentDefinitions,
  registerInstrument,
  unregisterInstrument,
} from '../../core/instruments/registry';
import { fiddleInstrument } from '../../core/instruments/fiddle';
import { dobroInstrument } from '../../core/instruments/dobro';
import { ukuleleInstrument } from '../../core/instruments/ukulele';
import { validateCustomTuning } from '../../core/instruments/custom-tuning';
import type { FrettedInstrumentDefinition } from '../../core/instruments/types';
import type { Tuning } from '../../core/model/types';

export const CUSTOM_INSTRUMENTS_STORAGE_KEY = 'stringtab.customInstruments';

/**
 * The P5.14 set's ids — DENIED explicitly by the load filter (review
 * round: hydration hole). Boot order is the trap: this module
 * hydrates at IMPORT time, but registerP514InstrumentSet() runs at
 * app boot (main.tsx) — AFTER this filter. The registry-collision
 * guard below therefore only sees the module-load v1 four at
 * hydration: a tampered entry carrying a P514 id (ukulele, fiddle,
 * dobro — the roster lane swapped the 12-string out) would pass the guard, register here, and the boot
 * registration would then SKIP the id ("already registered") — the
 * tampered entry shadowing the real instrument set. The ids are read
 * off the definition modules (no hardcoded list to drift out of sync
 * with P514_DEFINITIONS).
 */
const P514_REGISTERED_IDS: ReadonlySet<string> = new Set([
  ukuleleInstrument.id,
  fiddleInstrument.id,
  dobroInstrument.id,
]);

export interface CustomInstrumentEntry {
  readonly id: string;
  readonly name: string;
  readonly tuning: Tuning;
}

interface CustomInstrumentState {
  readonly custom: readonly CustomInstrumentEntry[];
}

/** Mutation result: the UI needs the refusal REASON (empty name vs
 *  duplicate vs invalid tuning), so actions report it instead of the
 *  save-style silent null. */
export type CustomInstrumentMutation =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly error: string };

function load(): CustomInstrumentEntry[] {
  if (typeof localStorage === 'undefined') {
    return [];
  }
  try {
    const raw = localStorage.getItem(CUSTOM_INSTRUMENTS_STORAGE_KEY);
    if (raw === null) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (entry): entry is CustomInstrumentEntry =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as CustomInstrumentEntry).id === 'string' &&
        typeof (entry as CustomInstrumentEntry).name === 'string' &&
        // Per-entry isolation (the store's stated policy): a record
        // with a MISSING or non-object tuning must drop alone — the
        // validator throws on undefined (review round 2), and one
        // bad record must never nuke the valid siblings.
        typeof (entry as CustomInstrumentEntry).tuning === 'object' &&
        (entry as CustomInstrumentEntry).tuning !== null &&
        validateCustomTuning((entry as CustomInstrumentEntry).tuning).length ===
          0 &&
        // Corruption guard: a saved id that collides with a built-in
        // must never shadow a registry entry (the registry refuses the
        // registration anyway; dropping it keeps list consistency).
        // TWO guards: the registry lookup catches the module-load v1
        // four; the P514 set joins at BOOT (after this filter runs),
        // so its ids are denied explicitly (see P514_REGISTERED_IDS —
        // the import-order trap the lookup alone cannot see).
        !P514_REGISTERED_IDS.has((entry as CustomInstrumentEntry).id) &&
        getInstrumentDefinition((entry as CustomInstrumentEntry).id) ===
          undefined,
    );
  } catch {
    return []; // corrupt cache: start clean rather than crash boot
  }
}

function persist(custom: readonly CustomInstrumentEntry[]): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.setItem(
      CUSTOM_INSTRUMENTS_STORAGE_KEY,
      JSON.stringify(custom),
    );
  } catch {
    // quota / private mode: the session keeps the in-memory list
  }
}

/**
 * The registry definition for a custom entry: ONE preset (the entry's
 * tuning — a custom instrument carries no preset family), id `default`.
 * The preset id/name are internal conventions: the add-track dialog
 * shows the preset name ("Default") and the track-name convention
 * yields "Name (Default)".
 */
export function customInstrumentDefinition(
  entry: CustomInstrumentEntry,
): FrettedInstrumentDefinition {
  return {
    kind: 'fretted',
    id: entry.id,
    name: entry.name,
    defaultPresetId: 'default',
    presets: [{ id: 'default', name: 'Default', tuning: entry.tuning }],
  };
}

/** Register (or re-register after unregister) the entry's definition. */
function registerEntry(entry: CustomInstrumentEntry): void {
  registerInstrument(customInstrumentDefinition(entry));
}

// Module-load hydration (boot order is safe: this module imports the
// registry, so the built-ins are registered before any custom entry).
// A registration failure (corrupt id colliding with a built-in — the
// load filter already drops those) never blocks the app.
//
// load() runs EXACTLY ONCE (review round — the tampered-storage pin
// exposed the double-load self-collision): the loop below registers
// the surviving entries, so a SECOND load() would see them in the
// registry and its collision guard would drop exactly those entries —
// the store hydrated empty no matter what storage held (the saved
// instruments never came back across reloads). One read, shared by
// the registration loop and the store initializer.
const hydratedEntries = load();
for (const entry of hydratedEntries) {
  try {
    registerEntry(entry);
  } catch {
    // leave the entry in the store; the registry simply lacks it
  }
}

export const customInstrumentStore = createStore<CustomInstrumentState>()(
  () => ({
    custom: hydratedEntries,
  }),
);

/** Case-insensitive duplicate check against built-ins + existing
 *  custom instruments (excludeId: the entry being edited). The
 *  dropdowns show NAMES only — two indistinguishable entries are a
 *  usability trap, so duplicates are refused (recorded P5.15
 *  judgment). Built-in names come from the registry minus this
 *  store's own ids (custom entries ride the registry too); the
 *  persisted list covers the rest. */
function nameIsTaken(
  name: string,
  excludeId: string | null,
  state: CustomInstrumentState,
): boolean {
  const needle = name.trim().toLowerCase();
  const customIds = new Set(state.custom.map((entry) => entry.id));
  const builtInNames = listInstrumentDefinitions()
    .filter((definition) => !customIds.has(definition.id))
    .map((definition) => definition.name.toLowerCase());
  const customNames = state.custom
    .filter((entry) => entry.id !== excludeId)
    .map((entry) => entry.name.toLowerCase());
  return [...builtInNames, ...customNames].includes(needle);
}

export interface CustomInstrumentStore {
  readonly getState: () => CustomInstrumentState;
  /** Add a custom instrument; validates the name (non-empty,
   *  unique) and the tuning (the core contract's). Registers the
   *  definition in the registry on success. */
  add(name: string, tuning: Tuning): CustomInstrumentMutation;
  /** Edit a custom instrument's definition (name + tuning). Existing
   *  tracks keep their captured tuning (module doc). */
  update(id: string, name: string, tuning: Tuning): CustomInstrumentMutation;
  /** Delete a custom instrument; returns whether it existed. Tracks
   *  keep their captured tuning (module doc). */
  remove(id: string): boolean;
}

export const customInstrumentActions = {
  add(name: string, tuning: Tuning): CustomInstrumentMutation {
    const trimmed = name.trim();
    if (trimmed === '') {
      return { ok: false, error: 'Instrument name must not be empty' };
    }
    const tuningErrors = validateCustomTuning(tuning);
    if (tuningErrors.length > 0) {
      return { ok: false, error: tuningErrors.join('; ') };
    }
    const state = customInstrumentStore.getState();
    if (nameIsTaken(trimmed, null, state)) {
      return {
        ok: false,
        error: `"${trimmed}" duplicates an existing instrument name`,
      };
    }
    const id = newCustomId();
    const entry: CustomInstrumentEntry = { id, name: trimmed, tuning };
    registerEntry(entry);
    const next = [...state.custom, entry];
    customInstrumentStore.setState({ custom: next });
    persist(next);
    return { ok: true, id };
  },

  update(id: string, name: string, tuning: Tuning): CustomInstrumentMutation {
    const existing = customInstrumentStore
      .getState()
      .custom.find((entry) => entry.id === id);
    if (!existing) {
      return { ok: false, error: `no custom instrument "${id}"` };
    }
    const trimmed = name.trim();
    if (trimmed === '') {
      return { ok: false, error: 'Instrument name must not be empty' };
    }
    const tuningErrors = validateCustomTuning(tuning);
    if (tuningErrors.length > 0) {
      return { ok: false, error: tuningErrors.join('; ') };
    }
    const state = customInstrumentStore.getState();
    if (nameIsTaken(trimmed, id, state)) {
      return {
        ok: false,
        error: `"${trimmed}" duplicates an existing instrument name`,
      };
    }
    // Immutable replacement: a NEW tuning object, so tracks that
    // captured the old one keep it verbatim (track-capture decision).
    const updated: CustomInstrumentEntry = {
      id,
      name: trimmed,
      tuning: {
        strings: [...tuning.strings],
        ...(tuning.names !== undefined ? { names: [...tuning.names] } : {}),
      },
    };
    // Re-register under the SAME id: unregister first (register
    // refuses duplicates); tracks referencing the id keep working.
    unregisterInstrument(id);
    registerEntry(updated);
    const next = state.custom.map((entry) =>
      entry.id === id ? updated : entry,
    );
    customInstrumentStore.setState({ custom: next });
    persist(next);
    return { ok: true, id };
  },

  remove(id: string): boolean {
    const state = customInstrumentStore.getState();
    const next = state.custom.filter((entry) => entry.id !== id);
    if (next.length === state.custom.length) {
      return false;
    }
    unregisterInstrument(id);
    customInstrumentStore.setState({ custom: next });
    persist(next);
    return true;
  },
};

function newCustomId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? `custom-${crypto.randomUUID()}`
    : `custom-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function useCustomInstruments(): readonly CustomInstrumentEntry[] {
  return useSyncExternalStore(
    customInstrumentStore.subscribe,
    () => customInstrumentStore.getState().custom,
  );
}
