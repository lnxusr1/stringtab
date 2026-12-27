/**
 * Custom chord library (P5.16; the custom-stores pattern —
 * customTuningsStore precedent).
 *
 * The Chord Manager (ChordManagerDialog, opened from the chord
 * dialog's "Manage chords…" row) is the mutation surface: add/edit/
 * delete CUSTOM chords (name + fret diagram); built-in presets stay
 * read-only (BUILT_IN_CHORD_LIBRARY is a frozen module constant —
 * core/chords is out of this lane's scope anyway).
 *
 * PERSISTENCE POSTURE (customTuningsStore precedent): device-local
 * localStorage under CUSTOM_CHORDS_STORAGE_KEY — a personal chord
 * vocabulary, never worth blocking the UI or leaking across accounts.
 * Headless-testable like the other stores (the vitest env is node):
 * the DOM + localStorage touches are guarded — in node the store is
 * pure state. LOCAL ONLY: the custom-stores pattern carries no sync
 * extras (verified: customTuningsStore is localStorage-only), so no
 * server route is involved.
 *
 * AUTHORING CONVENTION (owner report — SUPERSEDES the P5.16
 * guitar-box decision, verbatim: "the chords displaying are correct,
 * but when I click 'Add custom chord...' it goes back to the 6 guitar
 * strings even though I had the 5 string banjo selected."): custom
 * shapes are authored against the SELECTED TRACK'S instrument's
 * CHORD-BOOK string set — exactly what the sidebar/preview diagrams
 * render for that instrument (banjo = drone-omitted 4 strings per the
 * library's pinned convention; mandolin = course-collapsed set;
 * guitar = 6). The owner accepts the 4-string banjo diagrams as
 * correct ("the chords displaying are correct"), so consistency with
 * the diagram family is the anchor — NOT the physical 5-string count.
 *
 * SCHEMA (recorded choice): entries carry an authoring reference —
 * {@link CustomChordAuthoringRef}: instrumentId + the reference
 * tuning's string signature (strings + optional names). The signature
 * shape was picked over a preset id because it is STORABLE and
 * COMPARABLE on its own terms: it survives preset renames/removals,
 * covers custom tunings (no preset to name), and is exactly what the
 * derivation consumes natively (core/chords/library.ts measures pitch
 * classes against the reference tuning). Entries WITHOUT the field
 * (legacy data) read-time default to the guitar standard reference —
 * MIGRATION BY READ, NOT WRITE-REWRITE: no dedicated migration pass
 * touches storage; the default is applied when the entry is read, and
 * the normalization NEVER converges storage — the absent field is
 * permanent by design (the recorded absent-stays-absent judgment:
 * update() preserves absence, add() never touches siblings, load()
 * never adds the field; review round 76dcb75 corrected the false
 * "rides the next mutation's persist" claim).
 *
 * EDIT POSTURE (recorded judgment): the add form authors against the
 * selected track; the edit form re-authors within the entry's OWN
 * reference (the stored frets only make sense in their box — the
 * reference is immutable on edit).
 *
 * Every consumer re-voices them per the selected track's tuning
 * through the EXISTING tuning-aware machinery (deriveShapeForTuning /
 * diagramTuningForInstrument, generalized with an optional reference
 * tuning — default unchanged: guitar standard) — custom shapes ride
 * the same path built-ins do. LIMITATION (recorded, lane ownership):
 * the sidebar keeps the guitar-referenced derivation for custom
 * shapes (untouched), so a non-guitar-authored custom renders
 * guitar-referenced THERE; the dialog/manager surfaces pass the
 * entry's reference.
 *
 * NAME RULES (recorded, P5.16):
 *  - a custom chord name MUST be a valid chord symbol (the symbol
 *    grammar — core/chords/symbol.ts): the palette INSERTS the name
 *    as a symbol, so a name the entry validator would reject could
 *    never be inserted;
 *  - duplicate names are refused among CUSTOM chords (case-sensitive —
 *    chord names are case-meaningful: "B7" ≠ "b7");
 *  - a collision with a BUILT-IN is allowed: the merged library lets
 *    the CUSTOM shape win (shadowing — the owner's own voicing for a
 *    book symbol; see mergeChordLibrary).
 */

import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'preact/compat';
import { validateCustomTuning } from '../../core/instruments/custom-tuning';
import { midiToNoteName } from '../../core/model/pitch';
import { isValidChordSymbol } from '../../core/chords/symbol';
import type { ChordShape } from '../../core/chords/library';
import { guitarReferenceTuning } from '../../core/chords/library';
import type { Tuning } from '../../core/model/types';

export const CUSTOM_CHORDS_STORAGE_KEY = 'stringtab.customChords';

/** Authoring fret bound (judgment call, recorded): the derived
 *  display window tops out at 7 (library.ts) and the authored
 *  inventory at 4; 12 gives room for barre positions without
 *  inviting fret-20 nonsense in a chord box. */
export const CUSTOM_CHORD_MAX_FRET = 12;

/** The instrument id of the default authoring reference (the library's
 *  voicing reference — guitar standard). */
export const DEFAULT_AUTHORING_INSTRUMENT_ID = 'guitar';

/**
 * An entry's authoring reference (P5 per-instrument authoring lane):
 * which instrument's chord-book box the entry's frets were authored
 * against + that box's string signature (open pitches + optional
 * display names). Storable (plain JSON) and comparable (instrumentId
 * + element-wise tuning) — recorded in the module doc.
 */
export interface CustomChordAuthoringRef {
  readonly instrumentId: string;
  /** The reference tuning — the chord-book string set (banjo: the
   *  drone-omitted 4 melodic strings; mandolin: the course-collapsed
   *  set; guitar: 6 strings). */
  readonly tuning: Tuning;
}

export interface CustomChordEntry {
  readonly id: string;
  readonly name: string;
  /** Frets per string, LOW→high against the authoring reference's
   *  box; -1 = muted. */
  readonly frets: readonly number[];
  /** The authoring reference. ABSENT on legacy entries (pre-
   *  per-instrument-authoring data) — they read-time default to the
   *  guitar standard reference ({@link resolveAuthoringReference}). */
  readonly authoring?: CustomChordAuthoringRef;
}

/** The default authoring reference: guitar standard (strings + names
 *  from the registry's guitar preset — the single source of tuning
 *  data). */
export function defaultAuthoringReference(): CustomChordAuthoringRef {
  // Review round 76dcb75: the core accessor is the single source for
  // strings AND names — the duplicate registry lookup retired.
  return {
    instrumentId: DEFAULT_AUTHORING_INSTRUMENT_ID,
    tuning: guitarReferenceTuning(),
  };
}

/** The entry's authoring reference — the stored one, or the guitar
 *  standard default for legacy entries (migration by read). */
export function resolveAuthoringReference(
  entry: CustomChordEntry,
): CustomChordAuthoringRef {
  return entry.authoring ?? defaultAuthoringReference();
}

/**
 * The reference box's per-string labels (the neck editor's stops):
 * the reference tuning's display names when it carries them, else the
 * scientific pitch name of each open string (a custom tuning without
 * names still labels every stop).
 */
export function referenceStringLabels(
  reference: CustomChordAuthoringRef,
): readonly string[] {
  return reference.tuning.strings.map(
    (midi, index) => reference.tuning.names?.[index] ?? midiToNoteName(midi),
  );
}

/** Mutation result: the UI needs the refusal REASON (invalid name vs
 *  duplicate vs bad frets), so actions report it instead of the
 *  save-style silent null (the customInstrumentsStore precedent). */
export type CustomChordMutation =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly error: string };

interface CustomChordsState {
  readonly custom: readonly CustomChordEntry[];
}

function isValidFrets(frets: readonly number[], stringCount: number): boolean {
  if (frets.length !== stringCount) {
    return false;
  }
  if (!frets.every((fret) => Number.isInteger(fret))) {
    return false;
  }
  if (
    !frets.every(
      (fret) => fret === -1 || (fret >= 0 && fret <= CUSTOM_CHORD_MAX_FRET),
    )
  ) {
    return false;
  }
  // A chord box with every string muted diagrams nothing.
  return frets.some((fret) => fret >= 0);
}

/**
 * Validate a stored/candidate authoring reference; null when valid.
 * Tamper guard (the hydration filter AND the add boundary enforce the
 * same rules): instrumentId must be a non-empty string, the tuning a
 * well-formed custom tuning (1..MAX_TUNING_STRINGS integer MIDI values,
 * names length-matched when present). A malformed reference fails the
 * ENTRY (it cannot be re-voiced), a missing one defaults (legacy).
 */
function authoringReferenceError(ref: unknown): string | null {
  if (typeof ref !== 'object' || ref === null) {
    return 'authoring reference must be an object';
  }
  const candidate = ref as { instrumentId?: unknown; tuning?: unknown };
  if (
    typeof candidate.instrumentId !== 'string' ||
    candidate.instrumentId === ''
  ) {
    return 'authoring reference needs an instrumentId';
  }
  if (typeof candidate.tuning !== 'object' || candidate.tuning === null) {
    return 'authoring reference needs a tuning';
  }
  const tuning = candidate.tuning as { strings?: unknown; names?: unknown };
  if (!Array.isArray(tuning.strings)) {
    return 'authoring reference tuning needs a strings array';
  }
  if (
    tuning.names !== undefined &&
    (!Array.isArray(tuning.names) ||
      !tuning.names.every((name) => typeof name === 'string'))
  ) {
    return 'authoring reference tuning names must be strings';
  }
  const tuningErrors = validateCustomTuning({
    strings: tuning.strings as readonly number[],
    ...(tuning.names !== undefined
      ? { names: tuning.names as readonly string[] }
      : {}),
  });
  return tuningErrors.length > 0
    ? `authoring reference tuning: ${tuningErrors.join('; ')}`
    : null;
}

function load(): CustomChordEntry[] {
  if (typeof localStorage === 'undefined') {
    return [];
  }
  try {
    const raw = localStorage.getItem(CUSTOM_CHORDS_STORAGE_KEY);
    if (raw === null) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    // TAMPER GUARDS (review round — hydration hole): the hydration
    // filter must enforce the SAME name rules the add/update actions
    // enforce, or a tampered storage entry bypasses the gate:
    //  - the symbol grammar: the palette INSERTS names AS symbols, so
    //    a name isValidChordSymbol refuses ("Am (custom)" — the
    //    grammar's no-whitespace rule kills it) could never be
    //    inserted downstream;
    //  - duplicate names: the merged list renders key={shape.name}
    //    (duplicate React keys) and consumers find() by name (picks
    //    the first) — dedupe, keeping the FIRST VALID entry per name
    //    (an invalid entry never occupies the name slot).
    const seenNames = new Set<string>();
    return parsed.filter((entry): entry is CustomChordEntry => {
      if (
        typeof entry !== 'object' ||
        entry === null ||
        typeof (entry as CustomChordEntry).id !== 'string' ||
        typeof (entry as CustomChordEntry).name !== 'string' ||
        !Array.isArray((entry as CustomChordEntry).frets)
      ) {
        return false;
      }
      // The authoring reference: absent = legacy (defaults at read
      // time via resolveAuthoringReference); present must survive the
      // tamper guard above — a malformed reference cannot be re-voiced,
      // so the entry drops (same posture as invalid frets).
      const authoring = (entry as CustomChordEntry).authoring;
      if (
        authoring !== undefined &&
        authoringReferenceError(authoring) !== null
      ) {
        return false;
      }
      // Review round 76dcb75: take the COPIED shape — unknown fields
      // inside a stored reference never ride back through persist.
      if (authoring !== undefined) {
        (entry as { authoring?: CustomChordAuthoringRef }).authoring =
          copyAuthoringRef(authoring);
      }
      const stringCount = resolveAuthoringReference(entry as CustomChordEntry)
        .tuning.strings.length;
      if (!isValidFrets((entry as CustomChordEntry).frets, stringCount)) {
        return false;
      }
      const name = (entry as CustomChordEntry).name;
      if (!isValidChordSymbol(name) || seenNames.has(name)) {
        return false;
      }
      seenNames.add(name);
      return true;
    });
  } catch {
    return []; // corrupt cache: start clean rather than crash boot
  }
}

function persist(custom: readonly CustomChordEntry[]): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.setItem(CUSTOM_CHORDS_STORAGE_KEY, JSON.stringify(custom));
  } catch {
    // quota / private mode: the session keeps the in-memory list
  }
}

/** A merged-library shape: a ChordShape plus, for custom entries, the
 *  RESOLVED authoring reference its frets were authored against (the
 *  derivation surfaces pass it to deriveShapeForTuning; built-ins
 *  carry none and stay guitar-referenced by the derivation's default).
 */
export type MergedChordShape = ChordShape & {
  readonly authoring?: CustomChordAuthoringRef;
};

/**
 * Merge the built-in library with custom entries — THE merge rule
 * (P5.16 unit pins, recorded):
 *  - order: built-ins first (their browse order), then custom-only
 *    names appended in store order;
 *  - name collision: CUSTOM WINS — a custom shape whose name matches
 *    a built-in REPLACES it IN PLACE (the built-in browse order
 *    survives; the owner's voicing shadows the book's). A suffix
 *    variant was rejected: "Am (custom)" is not an insertable symbol
 *    — the symbol grammar forbids WHITESPACE anywhere, and that is
 *    what kills it (the suffix set INCLUDES parens, so "Am(custom)"
 *    would pass the grammar — the space is the whole reason, not the
 *    parens).
 *
 * The per-instrument authoring lane attaches each custom shape's
 * RESOLVED reference (legacy entries get the guitar default) so the
 * re-voicing surfaces measure against the box the frets were authored
 * in — mixed references ride the same merge untouched.
 *
 * Pure function — the unit pins exercise it without any store.
 */
export function mergeChordLibrary(
  builtIn: readonly ChordShape[],
  custom: readonly CustomChordEntry[],
): MergedChordShape[] {
  const customByName = new Map<string, MergedChordShape>();
  for (const entry of custom) {
    customByName.set(entry.name, {
      name: entry.name,
      frets: [...entry.frets],
      authoring: resolveAuthoringReference(entry),
    });
  }
  const merged = builtIn.map(
    (shape): MergedChordShape => customByName.get(shape.name) ?? shape,
  );
  const builtInNames = new Set(builtIn.map((shape) => shape.name));
  for (const entry of custom) {
    if (!builtInNames.has(entry.name)) {
      merged.push({
        name: entry.name,
        frets: [...entry.frets],
        authoring: resolveAuthoringReference(entry),
      });
    }
  }
  return merged;
}

export const customChordStore = createStore<CustomChordsState>()(() => ({
  custom: load(),
}));

export interface CustomChordStore {
  readonly getState: () => CustomChordsState;
  /** Add a custom chord; validates the name (symbol grammar + unique
   *  among customs), the authoring reference (when given) and the
   *  frets (the REFERENCE's string count, in range, ≥1 sounding).
   *  Without a reference the entry stores the guitar standard default
   *  explicitly (new entries always carry one; the absent field is
   *  legacy-data-only). */
  add(
    name: string,
    frets: readonly number[],
    authoring?: CustomChordAuthoringRef,
  ): CustomChordMutation;
  /** Edit a custom chord (uniqueness excludes the entry itself). The
   *  entry's authoring reference is IMMUTABLE on edit (recorded
   *  judgment: the stored frets only make sense in their box); the
   *  frets validate against the entry's resolved reference. */
  update(
    id: string,
    name: string,
    frets: readonly number[],
  ): CustomChordMutation;
  /** Delete a custom chord; returns whether it existed. */
  remove(id: string): boolean;
}

function validateChordFields(
  name: string,
  frets: readonly number[],
  stringCount: number,
): string | null {
  const trimmed = name.trim();
  if (trimmed === '') {
    return 'Chord name must not be empty';
  }
  if (!isValidChordSymbol(trimmed)) {
    return `"${trimmed}" is not a valid chord symbol (root A–G, basic suffix, ≤12 chars)`;
  }
  if (!isValidFrets(frets, stringCount)) {
    return `diagram needs ${stringCount} frets (-1 muted, 0..${CUSTOM_CHORD_MAX_FRET}), at least one sounding`;
  }
  return null;
}

function nameIsTaken(
  name: string,
  excludeId: string | null,
  state: CustomChordsState,
): boolean {
  // Case-SENSITIVE: chord names are case-meaningful ("B7" ≠ "b7").
  return state.custom.some(
    (entry) => entry.id !== excludeId && entry.name === name,
  );
}

/** Structural copy of a reference (the buildInstrumentRef copy-don't-
 *  alias precedent): a stored entry must never alias a live object. */
function copyAuthoringRef(
  ref: CustomChordAuthoringRef,
): CustomChordAuthoringRef {
  return {
    instrumentId: ref.instrumentId,
    tuning: {
      strings: [...ref.tuning.strings],
      ...(ref.tuning.names !== undefined
        ? { names: [...ref.tuning.names] }
        : {}),
    },
  };
}

export const customChordActions = {
  add(
    name: string,
    frets: readonly number[],
    authoring?: CustomChordAuthoringRef,
  ): CustomChordMutation {
    // The reference: as given (validated at the boundary — a caller
    // handing a malformed reference is refused, not stored), or the
    // guitar standard default for a reference-less add.
    const referenceError =
      authoring !== undefined ? authoringReferenceError(authoring) : null;
    if (referenceError !== null) {
      return { ok: false, error: referenceError };
    }
    const reference =
      authoring === undefined
        ? defaultAuthoringReference()
        : copyAuthoringRef(authoring);
    const trimmed = name.trim();
    const invalid = validateChordFields(
      trimmed,
      frets,
      reference.tuning.strings.length,
    );
    if (invalid !== null) {
      return { ok: false, error: invalid };
    }
    const state = customChordStore.getState();
    if (nameIsTaken(trimmed, null, state)) {
      return {
        ok: false,
        error: `"${trimmed}" already exists as a custom chord`,
      };
    }
    const id = newCustomChordId();
    const entry: CustomChordEntry = {
      id,
      name: trimmed,
      frets: [...frets],
      authoring: copyAuthoringRef(reference),
    };
    const next = [...state.custom, entry];
    customChordStore.setState({ custom: next });
    persist(next);
    return { ok: true, id };
  },

  update(
    id: string,
    name: string,
    frets: readonly number[],
  ): CustomChordMutation {
    const existing = customChordStore
      .getState()
      .custom.find((entry) => entry.id === id);
    if (!existing) {
      return { ok: false, error: `no custom chord "${id}"` };
    }
    const trimmed = name.trim();
    // The frets validate against the entry's OWN resolved reference
    // (the edit form authors in that box — recorded judgment).
    const invalid = validateChordFields(
      trimmed,
      frets,
      resolveAuthoringReference(existing).tuning.strings.length,
    );
    if (invalid !== null) {
      return { ok: false, error: invalid };
    }
    const state = customChordStore.getState();
    if (nameIsTaken(trimmed, id, state)) {
      return {
        ok: false,
        error: `"${trimmed}" already exists as a custom chord`,
      };
    }
    // The authoring reference is immutable on edit: the stored field
    // rides through as-is (absent stays absent — legacy posture).
    const updated: CustomChordEntry = {
      id,
      name: trimmed,
      frets: [...frets],
      ...(existing.authoring !== undefined
        ? { authoring: existing.authoring }
        : {}),
    };
    const next = state.custom.map((entry) =>
      entry.id === id ? updated : entry,
    );
    customChordStore.setState({ custom: next });
    persist(next);
    return { ok: true, id };
  },

  remove(id: string): boolean {
    const state = customChordStore.getState();
    const next = state.custom.filter((entry) => entry.id !== id);
    if (next.length === state.custom.length) {
      return false;
    }
    customChordStore.setState({ custom: next });
    persist(next);
    return true;
  },
};

function newCustomChordId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? `custom-chord-${crypto.randomUUID()}`
    : `custom-chord-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function useCustomChords(): readonly CustomChordEntry[] {
  return useSyncExternalStore(
    customChordStore.subscribe,
    () => customChordStore.getState().custom,
  );
}
