/**
 * Instrument registry (P1.2; 02 §Instrument abstraction, 05 FR-8.1.1).
 *
 * Dispatch point for the renderer, note-entry UI and TEF codec: they look
 * up definitions here and dispatch on `kind`. Adding an instrument =
 * calling {@link registerInstrument} with a new definition — no editor
 * core changes (02 "Instrument abstraction"; 03 §Instrument registry).
 *
 * Built-in instruments (guitar, bass, mandolin, banjo — FR-8.1.1) are
 * registered at module load; the registry itself is a plain Map, so test
 * code and future phases can register more without touching this file.
 */

import { banjoInstrument } from './banjo';
import { bassInstrument } from './bass';
import { dobroInstrument } from './dobro';
import { fiddleInstrument } from './fiddle';
import { guitarInstrument } from './guitar';
import { mandolinInstrument } from './mandolin';
import { ukuleleInstrument } from './ukulele';
import type {
  FrettedInstrumentDefinition,
  InstrumentDefinition,
  TuningPreset,
} from './types';

const instruments = new Map<string, InstrumentDefinition>();

/**
 * Deep-freeze a definition at registration (P1 review item 8): registry
 * data is read-only everywhere downstream (renderer, codec, layout), and
 * a mutated built-in would poison every consumer in the process. Freezes
 * the definition, its presets array, each preset, its tuning (incl.
 * `strings`/`names`) and course groupings.
 */
function deepFreezeDefinition(
  definition: InstrumentDefinition,
): InstrumentDefinition {
  Object.freeze(definition);
  Object.freeze(definition.presets);
  for (const preset of definition.presets) {
    Object.freeze(preset);
    Object.freeze(preset.tuning);
    Object.freeze(preset.tuning.strings);
    if (preset.tuning.names !== undefined) {
      Object.freeze(preset.tuning.names);
    }
    if (preset.courses !== undefined) {
      Object.freeze(preset.courses);
      for (const course of preset.courses) {
        Object.freeze(course);
      }
    }
  }
  return definition;
}

function validateDefinition(definition: InstrumentDefinition): void {
  if (definition.id.trim() === '') {
    throw new Error('registerInstrument: definition id must not be empty');
  }
  if (definition.presets.length === 0) {
    throw new Error(
      `registerInstrument: instrument "${definition.id}" must have at least one preset`,
    );
  }
  const presetIds = new Set<string>();
  for (const preset of definition.presets) {
    if (presetIds.has(preset.id)) {
      throw new Error(
        `registerInstrument: instrument "${definition.id}" has duplicate preset id "${preset.id}"`,
      );
    }
    presetIds.add(preset.id);
    if (preset.tuning.strings.length === 0) {
      throw new Error(
        `registerInstrument: preset "${preset.id}" of "${definition.id}" has an empty tuning`,
      );
    }
  }
  if (!presetIds.has(definition.defaultPresetId)) {
    throw new Error(
      `registerInstrument: instrument "${definition.id}" default preset "${definition.defaultPresetId}" is not among its presets`,
    );
  }
}

/**
 * Register an instrument definition (the 02 extension point).
 *
 * The definition is deep-frozen at registration — registry data is
 * read-only by contract (P1 review item 8).
 *
 * @throws Error on empty/duplicate id, empty presets, duplicate preset
 *   ids, empty tunings, or an unknown default preset.
 */
export function registerInstrument(definition: InstrumentDefinition): void {
  validateDefinition(definition);
  if (instruments.has(definition.id)) {
    throw new Error(
      `registerInstrument: instrument "${definition.id}" is already registered`,
    );
  }
  instruments.set(definition.id, deepFreezeDefinition(definition));
}

/**
 * Remove a registered instrument (test support; P1 review item 8).
 * Returns true when the instrument existed. Built-ins may be removed
 * too — `resetRegistry()` restores them.
 */
export function unregisterInstrument(id: string): boolean {
  return instruments.delete(id);
}

/**
 * Reset the registry to the built-in set (test support; P1 review item
 * 8): drops everything registered at runtime (e.g. test doubles that
 * would otherwise leak across describe blocks, order-dependency and all)
 * and re-registers the four v1 built-ins.
 */
export function resetRegistry(): void {
  instruments.clear();
  for (const definition of BUILTIN_DEFINITIONS) {
    registerInstrument(definition);
  }
}

/** Look up a definition by registry key; `undefined` when unknown. */
export function getInstrumentDefinition(
  id: string,
): InstrumentDefinition | undefined {
  return instruments.get(id);
}

/** All registered definitions, in registration order. */
export function listInstrumentDefinitions(): readonly InstrumentDefinition[] {
  return [...instruments.values()];
}

/** Look up one tuning preset of an instrument; `undefined` when either
 *  the instrument or the preset id is unknown. */
/** Drone string index per instrument (banjo.ts pins droneStringIndex:
 * 4 — the high-g drone); instruments without a drone: undefined. */
const DRONE_STRING_INDEX_BY_INSTRUMENT: Record<string, number> = {
  banjo: 4,
};

/**
 * Display/string order: top→bottom tab lines = String 1..N.
 *
 * Owner ruling (2026-12-28): the canvas reads top→bottom string 1..N
 * — banjo open G = D4 B3 G3 D3 g4 (the drone g4 is string 5, the
 * BOTTOM line) — and every surface that lists or edits strings (the
 * sidebar listing, the custom-tuning editor rows) reads the SAME
 * order, so String N always means the Nth tab line. (The post-P3.6
 * listing ruling "g D G B D" is superseded by this.)
 *
 * The rule holds registry-wide: display = internal order REVERSED
 * over the non-drone strings, drone line appended last (bottom).
 * Course instruments store consecutive course pairs in course order
 * and the canvas renders courses high→low with the course's upper
 * string on top — for consecutive pairing that permutation IS the
 * full reversal, so one rule covers the course and solo cases alike
 * (core/layout/strings.ts pins). Chord diagrams keep their own
 * convention (the drone is omitted; core/chords/library.ts).
 */
export function layoutStringOrder(
  instrumentId: string,
  stringCount: number,
): readonly number[] {
  const drone = DRONE_STRING_INDEX_BY_INSTRUMENT[instrumentId];
  const solo: number[] = [];
  for (let index = 0; index < stringCount; index += 1) {
    if (index !== drone) solo.push(index);
  }
  solo.reverse();
  if (drone !== undefined && drone < stringCount) {
    return [...solo, drone];
  }
  return solo;
}

export function getTuningPreset(
  instrumentId: string,
  presetId: string,
): TuningPreset | undefined {
  return getInstrumentDefinition(instrumentId)?.presets.find(
    (preset) => preset.id === presetId,
  );
}

/**
 * Default preset of an instrument (FR-3.1.1: new songs pick an
 * instrument-appropriate preset); `undefined` when the instrument is
 * unknown.
 */
export function getDefaultPreset(
  instrumentId: string,
): TuningPreset | undefined {
  const definition = getInstrumentDefinition(instrumentId);
  if (!definition) {
    return undefined;
  }
  return definition.presets.find(
    (preset) => preset.id === definition.defaultPresetId,
  );
}

// Built-in instruments (FR-8.1.1 minimum set). Registered once at module
// load; `registerInstrument` stays the only way to add more. `resetRegistry()`
// (test support) re-registers this exact set. The P5.14 stringed set
// (ukulele, fiddle, dobro — the roster lane swapped the 12-string out;
// see {@link registerP514InstrumentSet}) is registered SEPARATELY at app boot
// ({@link registerP514InstrumentSet}) — recorded reason: fiddle's GDAE
// preset carries the SAME pitch multiset as banjo's owner-pinned
// gdae-4-string, and the TEF import resolver (core/tef — out of the
// P5.14 lane) matches the FIRST registered preset, so a module-load
// registration would break the registry-driven RT-2 round-trip property
// (serializer-property.test.ts) on the ambiguous pair. The registry's
// own extension model covers this: "the registry itself is a plain
// Map, so test code and future phases can register more without
// touching this file." FOLLOW-UP (core/tef lane): disambiguate
// resolution (or make RT-2 ambiguity-tolerant) so fiddle can join the
// module-load set with identity-preserving round-trips.
const BUILTIN_DEFINITIONS: readonly FrettedInstrumentDefinition[] = [
  guitarInstrument,
  bassInstrument,
  mandolinInstrument,
  banjoInstrument,
];

for (const definition of BUILTIN_DEFINITIONS) {
  registerInstrument(definition);
}

/** The P5.14 stringed additions (06 P5.14: ukulele, fiddle; the bass
 *  4/5 + mandolin octave presets already ship with the v1 set) — the
 *  set has grown since: the roster lane (owner decision, 06 ledger)
 *  swapped the 12-string guitar out (its tunings live on as
 *  custom-reproduction recipes in the 06 ledger) and the dobro in.
 *  The function keeps its P5.14 name — it is the established boot-time
 *  registration point for the stringed additions, and renaming it would
 *  churn the specs' historical record for zero behavior change.
 *  App boot calls this ONCE (main.tsx) — see the BUILTIN_DEFINITIONS
 *  doc for the recorded registration-posture reason. Idempotent:
 *  already-registered ids are skipped (a double call is a no-op, never
 *  a throw). */
const P514_DEFINITIONS: readonly FrettedInstrumentDefinition[] = [
  ukuleleInstrument,
  fiddleInstrument,
  dobroInstrument,
];

export function registerP514InstrumentSet(): void {
  for (const definition of P514_DEFINITIONS) {
    if (instruments.has(definition.id)) {
      continue;
    }
    registerInstrument(definition);
  }
}
