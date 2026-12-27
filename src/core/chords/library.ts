/**
 * Built-in chord diagram library (P3.3; 05 FR-11.2 + FR-12.3.1).
 *
 * FR-11.2: "Chord diagram rendering from a built-in library of common
 * open and barre shapes; custom/user diagrams are a later addition."
 * This module is the library's DATA + lookup half (pure, headless):
 * the sidebar (FR-12.3.1 "Chord library" section) renders the glyphs
 * through core/chords/diagram.ts, and the score renders chord SYMBOLS
 * per FR-11.1 (the library backs the symbol-entry preview + the
 * click-to-insert flow).
 *
 * Documented judgment calls:
 *  - Shapes are GUITER fret-box voicings (low→high E A D G B e). Chord
 *    SYMBOLS are instrument-agnostic (FR-11.1: "available on any
 *    instrument track"); the diagram is the guitar-vocabulary
 *    convention every chord book uses. Bass/mandolin/banjo tracks show
 *    the same symbol; the library glyph stays a guitar box.
 *  - The inventory (26 shapes) covers common practice per the P3.3
 *    brief: open majors/minors, the 7ths, sus/add shapes, maj7/min7
 *    and two barre shapes (F, Bm). Every shape's pitch content is
 *    unit-tested against music theory (library.test.ts) — the bytes
 *    are checked, not vibes.
 *  - Slash basses (C/E — the FR-11.1 example) are SYMBOL grammar
 *    (see symbol.ts); the library is a starter set, not exhaustive.
 */

/** One built-in chord shape. */
export interface ChordShape {
  /** Display name (the symbol it inserts), e.g. "Am", "F#m7". */
  readonly name: string;
  /** Frets per string, LOW→high (guitar: E A D G B e); -1 = muted
   *  (the tab convention for "do not play this string"). */
  readonly frets: readonly number[];
}

/**
 * The built-in library (FR-11.2). Order: open majors, minors, barre,
 * 7ths, sus/add, 7th families — a browse order, not an alphabet.
 */
export const BUILT_IN_CHORD_LIBRARY: readonly ChordShape[] = [
  // --- Open majors / minors -----------------------------------------
  { name: 'C', frets: [-1, 3, 2, 0, 1, 0] },
  { name: 'D', frets: [-1, -1, 0, 2, 3, 2] },
  { name: 'E', frets: [0, 2, 2, 1, 0, 0] },
  { name: 'G', frets: [3, 2, 0, 0, 0, 3] },
  { name: 'A', frets: [-1, 0, 2, 2, 2, 0] },
  { name: 'Am', frets: [-1, 0, 2, 2, 1, 0] },
  { name: 'Em', frets: [0, 2, 2, 0, 0, 0] },
  { name: 'Dm', frets: [-1, -1, 0, 2, 3, 1] },
  // --- Barre shapes ---------------------------------------------------
  { name: 'F', frets: [1, 3, 3, 2, 1, 1] },
  { name: 'Bm', frets: [-1, 2, 4, 4, 3, 2] },
  // --- Dominant 7ths --------------------------------------------------
  { name: 'B7', frets: [-1, 2, 1, 2, 0, 2] },
  { name: 'E7', frets: [0, 2, 0, 1, 0, 0] },
  { name: 'A7', frets: [-1, 0, 2, 0, 2, 0] },
  { name: 'D7', frets: [-1, -1, 0, 2, 1, 2] },
  { name: 'G7', frets: [3, 2, 0, 0, 0, 1] },
  { name: 'C7', frets: [-1, 3, 2, 3, 1, 0] },
  { name: 'F7', frets: [1, 3, 1, 2, 1, 1] },
  // --- sus / add -------------------------------------------------------
  { name: 'Csus4', frets: [-1, 3, 3, 0, 1, -1] },
  { name: 'Gsus4', frets: [3, 3, 0, 0, 1, 3] },
  { name: 'Dsus4', frets: [-1, -1, 0, 2, 3, 3] },
  { name: 'Asus2', frets: [-1, 0, 2, 2, 0, 0] },
  // --- 7th / maj7 families ---------------------------------------------
  { name: 'Am7', frets: [-1, 0, 2, 0, 1, 0] },
  { name: 'Em7', frets: [0, 2, 0, 0, 0, 0] },
  { name: 'Dm7', frets: [-1, -1, 0, 2, 1, 1] },
  { name: 'Cmaj7', frets: [-1, 3, 2, 0, 0, 0] },
  { name: 'Bm7', frets: [-1, 2, 0, 2, 0, 2] },
];

// Review round 6a785b0 drive-by: the array is FROZEN at module load —
// the "immutable source" comments (the Toolbar module-load snapshot,
// the store doc's "frozen" tongue) are now TRUE, not aspirational.
Object.freeze(BUILT_IN_CHORD_LIBRARY);

/** Lookup by exact display name (case-sensitive — chord names are
 *  case-meaningful: "B7" ≠ "b7"). Null when absent. */
export function findChordShape(name: string): ChordShape | null {
  return BUILT_IN_CHORD_LIBRARY.find((shape) => shape.name === name) ?? null;
}

/** The library inventory size (FR-11.2 / 06 P3 exit: ≥ 20 shapes). */
export function chordLibrarySize(): number {
  return BUILT_IN_CHORD_LIBRARY.length;
}

/**
 * DISPLAY ORDER (owner lane, chord-list ordering): the chord lists
 * render ALPHABETICALLY — PLAIN STRING order (UTF-16 code units).
 * Ruling recorded in 05 FR-11.2: alphabetical = dictionary-
 * findable; the owner's report was that the authoring order "seem[s]
 * a bit random and thereby not intuitive to find in the list".
 *
 * Plain string order, NOT localeCompare: code-unit order is
 * deterministic on every engine (localeCompare's collation varies by
 * locale/ICU — a display order that shifts with the user's locale is
 * no understood order at all). Per root letter the suffix ranks are
 * '#' < '7' < 'b' < 'm' < 's', so 'A' < 'A#' < 'A7' < 'Ab' < 'Ab7' <
 * 'Am' < 'Asus2' < 'B' …; uppercase sorts before lowercase ('B7' <
 * 'b7' — case is meaningful in chord names, the store's own pin).
 *
 * The LIBRARY ARRAY keeps its insertion (authoring) order — that is
 * the storage truth (the unit pins assert it); sorting is
 * DISPLAY-ONLY, applied at render through {@link sortChordShapesForDisplay}.
 */
export function compareChordSymbols(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/**
 * The DISPLAY-ORDER copy of a chord list (owner lane): every display
 * surface — the toolbar ChordMenu, the sidebar chord-library grid,
 * the chord-manager list and the chord-dialog palette — renders
 * through THIS helper (one source; the four surfaces can't disagree,
 * pinned in library.test.ts + tests/e2e/chord-display-order.spec.
 * ts). The SOURCE array is never mutated: the copy is sorted, the
 * input keeps its order (the library's insertion order is the
 * storage truth). Custom entries join the sorted DISPLAY list — the
 * merge rule's own order (customChordsStore.mergeChordLibrary) is
 * unchanged; sorting is display-only.
 */
export function sortChordShapesForDisplay<T extends { readonly name: string }>(
  shapes: readonly T[],
): T[] {
  return [...shapes].sort((a, b) => compareChordSymbols(a.name, b.name));
}

/**
 * TUNING-AWARE DIAGRAMMING (owner review: the chord library belongs
 * to a specific instrument + tuning, so the sidebar glyphs must not
 * keep showing a standard-E guitar box on a banjo or Drop-D track).
 *
 * A shape's pitch content is instrument-agnostic; its FRETS are not.
 * These helpers re-voice a shape against any tuning: each string of
 * the target takes its lowest fret (within the diagram window) that
 * produces a chord tone, muting when none does. The standard guitar
 * tuning returns the authored shape untouched — the book shapes the
 * library unit-tests stay exactly as written there.
 *
 * REFERENCE TUNING (per-instrument authoring lane, owner report:
 * "the chords displaying are correct, but when I click 'Add custom
 * chord...' it goes back to the 6 guitar strings even though I had
 * the 5 string banjo selected"): a shape's frets are authored against
 * SOME reference box, and re-voicing must measure the pitch classes
 * against THAT box, not the guitar's. {@link shapePitchClasses} and
 * {@link deriveShapeForTuning} therefore take an optional reference
 * tuning; the DEFAULT stays the standard guitar box (the library's
 * own shapes are guitar-referenced — the unit tests are untouched and
 * the identity promise holds). The identity short-circuit is keyed on
 * the REFERENCE: a target tuning equal (by open pitches — names are
 * display metadata) to the reference returns the authored shape
 * untouched, so a banjo-authored shape re-voiced to the banjo diagram
 * tuning round-trips exactly, and the same shape derives when voiced
 * to guitar.
 */

import { getDefaultPreset } from '../instruments/registry';
import type { Tuning } from '../model/types';

/** Fret window the derived diagrams search (the authored inventory
 *  lives in 0..4; derived shapes may need a little more room). */
const DERIVED_WINDOW_MAX_FRET = 7;

/** The standard guitar open strings — the library's voicing
 *  reference (the registry is the single source of tuning data). */
export function guitarStandardStrings(): readonly number[] {
  const preset = getDefaultPreset('guitar');
  if (!preset) {
    throw new Error(
      'guitarStandardStrings: the guitar instrument definition is missing its default preset',
    );
  }
  return preset.tuning.strings;
}

/** The guitar standard reference as a FULL tuning (review round
 *  76dcb75 follow-up: ONE source for strings AND names — the store's
 *  default authoring reference and this library's voicing reference
 *  can never disagree again). */
export function guitarReferenceTuning(): Tuning {
  const preset = getDefaultPreset('guitar');
  if (!preset) {
    throw new Error(
      'guitarReferenceTuning: the guitar instrument definition is missing its default preset',
    );
  }
  return {
    strings: [...preset.tuning.strings],
    ...(preset.tuning.names !== undefined
      ? { names: [...preset.tuning.names] }
      : {}),
  };
}

/** The shape's pitch-class set, measured against the reference tuning
 *  (muted strings contribute nothing). Defaults to the standard guitar
 *  box — the library's own voicing reference. */
export function shapePitchClasses(
  shape: ChordShape,
  reference?: Tuning,
): ReadonlySet<number> {
  const referenceStrings = reference?.strings ?? guitarStandardStrings();
  const pcs = new Set<number>();
  shape.frets.forEach((fret, index) => {
    if (fret < 0) {
      return;
    }
    const open = referenceStrings[index];
    if (open !== undefined) {
      pcs.add((open + fret) % 12);
    }
  });
  return pcs;
}

/** Re-voice a shape for an arbitrary tuning / string count. The
 *  optional `reference` is the tuning the shape's frets were authored
 *  against (default: the standard guitar box); when the target tuning
 *  matches the reference, the authored shape is returned untouched. */
export function deriveShapeForTuning(
  shape: ChordShape,
  tuning: Tuning,
  reference?: Tuning,
): ChordShape {
  const referenceStrings = reference?.strings ?? guitarStandardStrings();
  const sameAsReference =
    tuning.strings.length === referenceStrings.length &&
    tuning.strings.every((midi, index) => midi === referenceStrings[index]);
  if (sameAsReference) {
    return shape;
  }
  const pcs = shapePitchClasses(shape, reference);
  const frets = tuning.strings.map((open) => {
    for (let fret = 0; fret <= DERIVED_WINDOW_MAX_FRET; fret++) {
      if (pcs.has((open + fret) % 12)) {
        return fret;
      }
    }
    return -1;
  });
  return { name: shape.name, frets };
}

/**
 * Banjo convention (owner review): chord diagrams OMIT the 5th
 * (drone) string — banjo chord books diagram the four melodic
 * strings; the drone shows up in the tab, not the box. Other
 * instruments (and 4-string banjos) diagram every string.
 */
export function diagramTuningForInstrument(
  instrumentId: string,
  tuning: Tuning,
  courses?: readonly (readonly number[])[],
): Tuning {
  if (instrumentId === 'banjo' && tuning.strings.length === 5) {
    return {
      strings: tuning.strings.slice(0, 4),
      ...(tuning.names !== undefined
        ? { names: tuning.names.slice(0, 4) }
        : {}),
    };
  }
  // Owner review: course instruments (mandolin: 4 courses of 2 unison
  // strings) diagram ONE column per course — the pairs sound the same
  // note, so eight identical columns buy nothing. Collapse to the
  // course heads (courses are ordered low→high).
  if (courses !== undefined && courses.length > 1) {
    const heads = courses.map((course) => course[0]);
    return {
      strings: heads.map((index) => tuning.strings[index]),
      ...(tuning.names !== undefined
        ? { names: heads.map((index) => tuning.names![index]) }
        : {}),
    };
  }
  return tuning;
}
