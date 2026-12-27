/**
 * Built-in chord library tests (P3.3; FR-11.2).
 *
 * The shape data is verified against music theory, not vibes: every
 * library shape's sounding pitch classes (open strings + frets, mod
 * 12) must equal the chord's expected interval set. A mistyped fret
 * fails here instead of shipping a wrong diagram.
 */

import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_CHORD_LIBRARY,
  chordLibrarySize,
  compareChordSymbols,
  deriveShapeForTuning,
  diagramTuningForInstrument,
  findChordShape,
  guitarStandardStrings,
  shapePitchClasses,
  sortChordShapesForDisplay,
  type ChordShape,
} from './library';
import { computeChordDiagramGlyph } from './diagram';
import type { Tuning } from '../model/types';
import { CHORD_SYMBOL_MAX_LENGTH, isValidChordSymbol } from './symbol';

/** Guitar open strings, MIDI note numbers, low→high (E2 A2 D3 G3 B3 E4). */
const OPEN_STRING_MIDI = [40, 45, 50, 55, 59, 64] as const;

/** Pitch-class sets (0 = C … 11 = B). */
const PC = {
  C: 0,
  Cs: 1,
  D: 2,
  Ds: 3,
  E: 4,
  F: 5,
  Fs: 6,
  G: 7,
  Gs: 8,
  A: 9,
  As: 10,
  B: 11,
} as const;

function pitchClassesOf(shape: { frets: readonly number[] }): Set<number> {
  const classes = new Set<number>();
  shape.frets.forEach((fret, stringIndex) => {
    if (fret >= 0) {
      classes.add((OPEN_STRING_MIDI[stringIndex] + fret) % 12);
    }
  });
  return classes;
}

/** Per-shape theory: `full` = every pitch class the chord may sound;
 *  `required` = the defining tones that MUST sound. Voicings may omit
 *  the 5th (standard practice — the open C7 grip x32310 has no G), so
 *  the test checks `sounding ⊆ full` + `required ⊆ sounding` rather
 *  than exact equality. */
interface ChordTheory {
  readonly full: readonly number[];
  readonly required: readonly number[];
}

/** name → theory (the music, spelled out). */
const EXPECTED_CHORD_THEORY: Readonly<Record<string, ChordTheory>> = {
  // Open majors / minors
  C: { full: [PC.C, PC.E, PC.G], required: [PC.C, PC.E, PC.G] },
  D: { full: [PC.D, PC.Fs, PC.A], required: [PC.D, PC.Fs, PC.A] },
  E: { full: [PC.E, PC.Gs, PC.B], required: [PC.E, PC.Gs, PC.B] },
  G: { full: [PC.G, PC.B, PC.D], required: [PC.G, PC.B, PC.D] },
  A: { full: [PC.A, PC.Cs, PC.E], required: [PC.A, PC.Cs, PC.E] },
  Am: { full: [PC.A, PC.C, PC.E], required: [PC.A, PC.C, PC.E] },
  Em: { full: [PC.E, PC.G, PC.B], required: [PC.E, PC.G, PC.B] },
  Dm: { full: [PC.D, PC.F, PC.A], required: [PC.D, PC.F, PC.A] },
  // Barre
  F: { full: [PC.F, PC.A, PC.C], required: [PC.F, PC.A, PC.C] },
  Bm: { full: [PC.B, PC.D, PC.Fs], required: [PC.B, PC.D, PC.Fs] },
  // Dominant 7ths
  B7: {
    full: [PC.B, PC.Ds, PC.Fs, PC.A],
    required: [PC.B, PC.Ds, PC.Fs, PC.A],
  },
  E7: { full: [PC.E, PC.Gs, PC.B, PC.D], required: [PC.E, PC.Gs, PC.B, PC.D] },
  A7: { full: [PC.A, PC.Cs, PC.E, PC.G], required: [PC.A, PC.Cs, PC.E, PC.G] },
  D7: { full: [PC.D, PC.Fs, PC.A, PC.C], required: [PC.D, PC.Fs, PC.A, PC.C] },
  G7: { full: [PC.G, PC.B, PC.D, PC.F], required: [PC.G, PC.B, PC.D, PC.F] },
  // The open C7 grip (x32310) omits the 5th — textbook voicing.
  C7: { full: [PC.C, PC.E, PC.G, PC.As], required: [PC.C, PC.E, PC.As] },
  F7: { full: [PC.F, PC.A, PC.C, PC.Ds], required: [PC.F, PC.A, PC.C, PC.Ds] },
  // sus / add (no 3rd — the sus tone IS the defining color)
  Csus4: { full: [PC.C, PC.F, PC.G], required: [PC.C, PC.F, PC.G] },
  Gsus4: { full: [PC.G, PC.C, PC.D], required: [PC.G, PC.C, PC.D] },
  Dsus4: { full: [PC.D, PC.G, PC.A], required: [PC.D, PC.G, PC.A] },
  Asus2: { full: [PC.A, PC.B, PC.E], required: [PC.A, PC.B, PC.E] },
  // 7th / maj7 families
  Am7: { full: [PC.A, PC.C, PC.E, PC.G], required: [PC.A, PC.C, PC.E, PC.G] },
  Em7: { full: [PC.E, PC.G, PC.B, PC.D], required: [PC.E, PC.G, PC.B, PC.D] },
  Dm7: { full: [PC.D, PC.F, PC.A, PC.C], required: [PC.D, PC.F, PC.A, PC.C] },
  Cmaj7: { full: [PC.C, PC.E, PC.G, PC.B], required: [PC.C, PC.E, PC.G, PC.B] },
  Bm7: { full: [PC.B, PC.D, PC.Fs, PC.A], required: [PC.B, PC.D, PC.Fs, PC.A] },
};

describe('built-in chord library', () => {
  it('holds at least 20 common shapes (FR-11.2 / 06 P3 exit)', () => {
    expect(chordLibrarySize()).toBeGreaterThanOrEqual(20);
  });

  it('has unique names', () => {
    const names = BUILT_IN_CHORD_LIBRARY.map((shape) => shape.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('shapes every library entry to the expected chord theory', () => {
    // The inventory and the theory table must stay in lockstep — a
    // missing key is a test bug, not a library gap.
    expect(Object.keys(EXPECTED_CHORD_THEORY).sort()).toEqual(
      BUILT_IN_CHORD_LIBRARY.map((shape) => shape.name).sort(),
    );
    for (const shape of BUILT_IN_CHORD_LIBRARY) {
      const theory = EXPECTED_CHORD_THEORY[shape.name];
      const sounding = pitchClassesOf(shape);
      // No note outside the chord...
      for (const pc of sounding) {
        expect(theory.full, `${shape.name}: sounding ${pc}`).toContain(pc);
      }
      // ...and the defining tones all sound.
      for (const pc of theory.required) {
        expect(sounding, `${shape.name}: missing ${pc}`).toContain(pc);
      }
    }
  });

  it('shapes use 6 guitar strings with frets in -1..24', () => {
    for (const shape of BUILT_IN_CHORD_LIBRARY) {
      expect(shape.frets).toHaveLength(6);
      for (const fret of shape.frets) {
        expect(fret).toBeGreaterThanOrEqual(-1);
        expect(fret).toBeLessThanOrEqual(24);
      }
    }
  });

  it('findChordShape resolves by exact name and rejects unknown names', () => {
    expect(findChordShape('Am')?.name).toBe('Am');
    expect(findChordShape('C/E')).toBeNull();
    expect(findChordShape('am')).toBeNull(); // case-sensitive by design
  });
});

describe('chord diagram glyph geometry', () => {
  it('renders a dot per fretted string and a marker per open/muted string', () => {
    for (const shape of BUILT_IN_CHORD_LIBRARY) {
      const glyph = computeChordDiagramGlyph(shape);
      const fretted = shape.frets.filter((fret) => fret > 0).length;
      const open = shape.frets.filter((fret) => fret === 0).length;
      const muted = shape.frets.filter((fret) => fret === -1).length;
      expect(glyph.dots).toHaveLength(fretted);
      expect(glyph.topMarkers).toHaveLength(open + muted);
      expect(glyph.topMarkers.filter((m) => m.kind === 'muted')).toHaveLength(
        muted,
      );
    }
  });

  it('library shapes fit the base fret window with a nut at fret 1', () => {
    for (const shape of BUILT_IN_CHORD_LIBRARY) {
      const glyph = computeChordDiagramGlyph(shape);
      expect(glyph.baseFret).toBe(1);
      expect(glyph.nutY).not.toBeNull();
      expect(glyph.width).toBeGreaterThan(0);
      expect(glyph.height).toBeGreaterThan(0);
    }
  });
});

describe('chord symbol grammar', () => {
  it.each([
    'C',
    'Am',
    'F#m7',
    'C/E',
    'B7',
    'Csus4',
    'Cmaj7',
    'Dm7b5',
    'G#aug',
    'Eb9',
    'A7sus2',
  ])('accepts the plausible symbol %s', (symbol) => {
    expect(isValidChordSymbol(symbol)).toBe(true);
  });

  it.each(['', ' ', 'H', 'am', 'C major', 'chord', '123', 'C#m7$'])(
    'rejects the implausible symbol %j',
    (symbol) => {
      expect(isValidChordSymbol(symbol)).toBe(false);
    },
  );

  it('enforces the total length cap', () => {
    expect(isValidChordSymbol('C'.repeat(CHORD_SYMBOL_MAX_LENGTH))).toBe(true);
    expect(isValidChordSymbol('C'.repeat(CHORD_SYMBOL_MAX_LENGTH + 1))).toBe(
      false,
    );
  });
});

describe('tuning-aware diagramming (owner review)', () => {
  it('keeps the authored shape on the standard guitar tuning', () => {
    const standard = guitarStandardStrings();
    const shape = BUILT_IN_CHORD_LIBRARY[0];
    expect(deriveShapeForTuning(shape, { strings: standard })).toBe(shape);
  });

  it('re-voices a shape onto the banjo open-G tuning', () => {
    const banjoOpenG: Tuning = { strings: [50, 55, 59, 62, 67] };
    const am = BUILT_IN_CHORD_LIBRARY.find((shape) => shape.name === 'Am');
    expect(am).toBeDefined();
    const derived = deriveShapeForTuning(am!, banjoOpenG);
    expect(derived.frets).toHaveLength(5);
    const pcs = shapePitchClasses(am!);
    derived.frets.forEach((fret, index) => {
      if (fret >= 0) {
        expect(pcs.has((banjoOpenG.strings[index] + fret) % 12)).toBe(true);
      }
    });
  });
});

it('omits the banjo 5th (drone) string from diagrams', () => {
  const banjoOpenG: Tuning = {
    strings: [50, 55, 59, 62, 67],
    names: ['D', 'G', 'B', 'D', 'G'],
  };
  const diagram = diagramTuningForInstrument('banjo', banjoOpenG);
  expect(diagram.strings).toHaveLength(4);
  expect(diagram.names).toEqual(['D', 'G', 'B', 'D']);
  // 4-string banjos and other instruments keep every string.
  const four: Tuning = { strings: [55, 62, 69, 76] };
  expect(diagramTuningForInstrument('banjo', four)).toBe(four);
  expect(diagramTuningForInstrument('guitar', banjoOpenG)).toBe(banjoOpenG);
});

it('collapses mandolin courses to one diagram column per course', () => {
  const mandolin: Tuning = {
    strings: [55, 55, 62, 62, 69, 69, 76, 76],
    names: ['G', 'g', 'D', 'd', 'A', 'a', 'E', 'e'],
  };
  const courses = [
    [0, 1],
    [2, 3],
    [4, 5],
    [6, 7],
  ];
  const diagram = diagramTuningForInstrument('mandolin', mandolin, courses);
  expect(diagram.strings).toEqual([55, 62, 69, 76]);
  expect(diagram.names).toEqual(['G', 'D', 'A', 'E']);
  // Without courses (custom tuning) nothing collapses.
  expect(diagramTuningForInstrument('mandolin', mandolin)).toBe(mandolin);
});

describe('reference-parameter derivation (per-instrument authoring lane)', () => {
  // Owner report (verbatim, 05 FR-11.2 amendment): "the chords
  // displaying are correct, but when I click 'Add custom chord...' it
  // goes back to the 6 guitar strings even though I had the 5 string
  // banjo selected." The derivation measures a shape's pitch classes
  // against the box its frets were AUTHORED against — the optional
  // reference tuning. The library's own tests above are untouched:
  // the default reference stays the standard guitar box (identity
  // promise holds).

  /** The banjo chord-book box (drone omitted — the library's pinned
   *  convention): D3 G3 B3 D4. */
  const BANJO_DIAGRAM: Tuning = {
    strings: [50, 55, 59, 62],
    names: ['D', 'G', 'B', 'D'],
  };
  /** The standard guitar box (the derivation's default reference). */
  const GUITAR_STANDARD: Tuning = { strings: [40, 45, 50, 55, 59, 64] };
  /** A banjo-authored Am box — the e2e's concrete voicing: D string
   *  fret 2 (E3), G string fret 2 (A3), B string fret 1 (C4), D string
   *  fret 2 (E4). */
  const BANJO_AM: ChordShape = { name: 'Am', frets: [2, 2, 1, 2] };

  it('shapePitchClasses measures against the given reference, not the guitar default', () => {
    // GIVEN the banjo-authored Am box:
    // WHEN measured against the banjo chord-book box,
    // THEN the pitch classes are the banjo box's sounding tones
    // (E, A, C — Am):
    expect(
      [...shapePitchClasses(BANJO_AM, BANJO_DIAGRAM)].sort((a, b) => a - b),
    ).toEqual([PC.C, PC.E, PC.A]);
    // AND measured against the guitar default it reads a DIFFERENT
    // box (the same fret numbers over E A D G … are not Am) — the
    // reference is what makes the measurement honest:
    const guitarReferenced = shapePitchClasses(BANJO_AM);
    expect([...shapePitchClasses(BANJO_AM, BANJO_DIAGRAM)]).not.toEqual([
      ...guitarReferenced,
    ]);
  });

  it('deriveShapeForTuning with the target equal to the reference returns the authored shape (identity)', () => {
    // GIVEN a banjo-authored shape re-voiced TO the banjo tuning:
    // WHEN the reference and the target carry the same open pitches,
    // THEN the authored shape comes back UNTOUCHED (toBe — the
    // round-trip identity; names are display metadata, never the
    // comparator):
    const renamed: Tuning = {
      strings: [50, 55, 59, 62],
      names: ['x', 'y', 'z', 'w'],
    };
    expect(deriveShapeForTuning(BANJO_AM, BANJO_DIAGRAM, BANJO_DIAGRAM)).toBe(
      BANJO_AM,
    );
    expect(deriveShapeForTuning(BANJO_AM, renamed, BANJO_DIAGRAM)).toBe(
      BANJO_AM,
    );
  });

  it('deriveShapeForTuning from a banjo reference to guitar derives and cross-checks', () => {
    // GIVEN the banjo-authored Am box voiced to the guitar box with
    // the banjo reference:
    const derived = deriveShapeForTuning(
      BANJO_AM,
      GUITAR_STANDARD,
      BANJO_DIAGRAM,
    );
    // THEN the frets DIFFER from the authored box and land on the
    // guitar voicing of the chord the banjo box sounds:
    expect(derived.frets).toEqual([0, 0, 2, 2, 1, 0]);
    // CROSS-CHECK: every fretted string produces a chord tone of the
    // REFERENCE-measured pitch set (the derivation's contract):
    const pcs = shapePitchClasses(BANJO_AM, BANJO_DIAGRAM);
    derived.frets.forEach((fret, index) => {
      if (fret >= 0) {
        expect(pcs.has((GUITAR_STANDARD.strings[index] + fret) % 12)).toBe(
          true,
        );
      }
    });
  });

  it('the default reference stays the standard guitar box (the library promise)', () => {
    // WITHOUT a reference the derivation is guitar-referenced exactly
    // as before the lane — the built-in Am voices to the banjo book
    // fretting (the no-reference path the existing pins above cover):
    const am = BUILT_IN_CHORD_LIBRARY.find((shape) => shape.name === 'Am')!;
    const derived = deriveShapeForTuning(am, {
      strings: [50, 55, 59, 62],
    });
    expect(derived.frets).toEqual([2, 2, 1, 2]);
    // AND shapePitchClasses' default reads the guitar box:
    expect(shapePitchClasses(am)).toEqual(
      shapePitchClasses(am, GUITAR_STANDARD),
    );
  });
});

/**
 * DISPLAY ORDER (owner lane, chord-list ordering — 05 FR-11.2
 * amendment). Owner report (verbatim): "On the editor screen, in the
 * Chord dropdown in the top toolbar as well as the 'key' drop down on
 * the sidebar... are the chords in some sort of understood order?
 * They seem a bit random and thereby not intuitive to find in the
 * list."
 *
 * These pins hold THREE things:
 *  1. the LIBRARY ARRAY keeps its insertion (authoring) order — the
 *     storage truth (the merge pins in customChordsStore.test.ts
 *     assert the same order downstream; nothing may sort the source);
 *  2. the comparator is PLAIN STRING order (deterministic code-unit
 *     order — no locale traps) with the documented accidental/suffix/
 *     case ranks;
 *  3. the shared display helper sorts a COPY — the four display
 *     surfaces (toolbar menu, sidebar grid, manager list, dialog
 *     palette) render through it; the rendered-order pins live e2e
 *     (tests/e2e/chord-display-order.spec.ts — the vitest env is
 *     node, the .tsx components stay e2e-covered, house rule).
 *
 * MUTATION PROOF (the lane's ask): reversing compareChordSymbols
 * reddens every pin below (sorted order inverts) AND the four e2e
 * order pins — tried, reddens, reverted.
 */

/** The library's AUTHORING order (insertion order — storage truth). */
const AUTHORING_ORDER: readonly string[] = [
  'C',
  'D',
  'E',
  'G',
  'A',
  'Am',
  'Em',
  'Dm',
  'F',
  'Bm',
  'B7',
  'E7',
  'A7',
  'D7',
  'G7',
  'C7',
  'F7',
  'Csus4',
  'Gsus4',
  'Dsus4',
  'Asus2',
  'Am7',
  'Em7',
  'Dm7',
  'Cmaj7',
  'Bm7',
];

/** The same inventory in the DISPLAY order the owner asked for:
 *  alphabetical (plain string order). Per root letter the suffix
 *  ranks are '#' < '7' < 'b' < 'm' < 's'. */
const ALPHABETICAL_ORDER: readonly string[] = [
  'A',
  'A7',
  'Am',
  'Am7',
  'Asus2',
  'B7',
  'Bm',
  'Bm7',
  'C',
  'C7',
  'Cmaj7',
  'Csus4',
  'D',
  'D7',
  'Dm',
  'Dm7',
  'Dsus4',
  'E',
  'E7',
  'Em',
  'Em7',
  'F',
  'F7',
  'G',
  'G7',
  'Gsus4',
];

describe('chord display order (owner lane, chord-list ordering)', () => {
  it('the library array keeps its authoring (insertion) order — storage truth', () => {
    // GIVEN the built-in library:
    // THEN its order is the authored browse order, NOT the display
    // order — sorting is display-only (the source array is never
    // reordered; the merge pins downstream assert the same order):
    expect(BUILT_IN_CHORD_LIBRARY.map((shape) => shape.name)).toEqual(
      AUTHORING_ORDER,
    );
  });

  it('compareChordSymbols orders the owner-quoted chain A < A7 < Ab < Ab7 < Am < B', () => {
    // GIVEN the chain from the lane's ruling (plain string order):
    const chain = ['A', 'A7', 'Ab', 'Ab7', 'Am', 'B'] as const;
    // THEN every adjacent pair compares in chain order — and the
    // reverse compares the other way (antisymmetry):
    for (let i = 0; i < chain.length - 1; i++) {
      expect(compareChordSymbols(chain[i], chain[i + 1])).toBe(-1);
      expect(compareChordSymbols(chain[i + 1], chain[i])).toBe(1);
    }
    // AND equality is zero:
    expect(compareChordSymbols('Am', 'Am')).toBe(0);
  });

  it('compareChordSymbols ranks accidentals, suffixes and case deterministically', () => {
    // Accidental rank '#' < '7' < 'b' (code units 0x23 < 0x37 <
    // 0x62 — NOT music-theory sharp-before-flat; plain string order
    // is the ruling, and it is what makes the list dictionary-
    // findable):
    expect(compareChordSymbols('A#', 'A7')).toBe(-1);
    expect(compareChordSymbols('A7', 'Ab')).toBe(-1);
    // Suffix rank '7' < 'm' < 's':
    expect(compareChordSymbols('Am', 'Am7')).toBe(-1);
    expect(compareChordSymbols('Am7', 'Asus2')).toBe(-1);
    expect(compareChordSymbols('Cmaj7', 'Csus4')).toBe(-1);
    // Case is meaningful (the store's own "B7" ≠ "b7" pin) and
    // uppercase sorts before lowercase — code-unit order, the SAME
    // answer on every locale (localeCompare could disagree):
    expect(compareChordSymbols('B7', 'b7')).toBe(-1);
  });

  it('sortChordShapesForDisplay sorts a COPY — the source array is untouched', () => {
    // GIVEN a shuffled input list (deliberately NOT in display
    // order) plus the real library:
    const shuffled = [
      { name: 'Gsus4', frets: [3, 3, 0, 0, 1, 3] },
      { name: 'A', frets: [-1, 0, 2, 2, 2, 0] },
      { name: 'Cmaj7', frets: [-1, 3, 2, 0, 0, 0] },
    ];
    const sourceBefore = BUILT_IN_CHORD_LIBRARY.map((s) => s.name);
    // WHEN the display sort runs on both:
    const sortedShuffled = sortChordShapesForDisplay(shuffled);
    const sortedLibrary = sortChordShapesForDisplay(BUILT_IN_CHORD_LIBRARY);
    // THEN the results are alphabetical…
    expect(sortedShuffled.map((shape) => shape.name)).toEqual([
      'A',
      'Cmaj7',
      'Gsus4',
    ]);
    expect(sortedLibrary.map((shape) => shape.name)).toEqual(
      ALPHABETICAL_ORDER,
    );
    // …the inputs are UNTOUCHED (insertion order survives — the
    // source-array pin above stays green)…
    expect(shuffled.map((shape) => shape.name)).toEqual([
      'Gsus4',
      'A',
      'Cmaj7',
    ]);
    expect(BUILT_IN_CHORD_LIBRARY.map((shape) => shape.name)).toEqual(
      sourceBefore,
    );
    // …and the result is a NEW array (not the input reference):
    expect(sortedLibrary).not.toBe(BUILT_IN_CHORD_LIBRARY);
  });

  it('sortChordShapesForDisplay rides merged shapes (extra fields preserved)', () => {
    // GIVEN merged-library entries (ChordShape + authoring — the
    // sidebar/manager/dialog payload) and a custom entry that sorts
    // between built-ins:
    const merged = [
      { name: 'C', frets: [-1, 3, 2, 0, 1, 0], authoring: null },
      { name: 'Bm', frets: [-1, 2, 4, 4, 3, 2], authoring: null },
      { name: 'Cadd9', frets: [0, 0, 2, 0, 3, 0], authoring: null },
    ];
    // THEN the display sort orders by name and KEEPS the extra
    // fields (custom entries join the sorted display list — the
    // merge rule's own order is unchanged):
    expect(sortChordShapesForDisplay(merged)).toEqual([
      merged[1],
      merged[0],
      merged[2],
    ]);
  });
});
