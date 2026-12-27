/**
 * Instrument-aware chord voicing pins (owner report lane, verbatim
 * quote in chordVoicing.ts): the insert-chords dialog + chord manager
 * must be tied to the SELECTED track's instrument/tuning — the
 * sidebar library's derivation, not a raw guitar box.
 *
 * WHY THIS FILE PINS THE PURE PIPELINE (not the components): the
 * vitest env is node (vite.config.ts) and the project ships no DOM
 * test infrastructure — the house rule keeps .tsx components
 * e2e-covered (the AppHeader.test.ts split; the chord-neck lane's
 * pure-module split). What CAN live here is the pipeline BOTH
 * dialogs share: track → diagram tuning → derived shapes. The
 * CONSUMPTION half (palette/preview/manager actually render the
 * derived shapes) is pinned by the two-track e2e
 * (tests/e2e/chord-dialog-instrument.spec.ts).
 *
 * MUTATION PROOF (the lane's ask): the e2e pins concrete glyph ink
 * (string/dot/marker counts) read from the RENDERED svg — a dialog
 * that bypassed the derivation would render the authored 6-string box
 * on the banjo track and redden those pins; a derivation that drifted
 * (window, mute policy, tuning conventions) reddens the exact-value
 * pins below. The two halves together cover "the surfaces consume the
 * derived shape" without a DOM: pipeline here, consumption there.
 */

import { describe, expect, test } from 'vitest';
import {
  BUILT_IN_CHORD_LIBRARY,
  deriveShapeForTuning,
  guitarStandardStrings,
  shapePitchClasses,
  type ChordShape,
} from '../../core/chords/library';
import { getDefaultPreset } from '../../core/instruments/registry';
import type { Track, Tuning } from '../../core/model/types';
import {
  mergeChordLibrary,
  type CustomChordEntry,
} from '../state/customChordsStore';
import {
  authoringReferenceForTrack,
  diagramTuningForTrack,
} from './chordVoicing';

/** A minimal track (the diagram tuning reads instrument + tuning
 *  only — measures/connected are inert here). */
function trackOf(instrumentId: string, tuning: Tuning): Track {
  return {
    id: `track-${instrumentId}`,
    name: instrumentId,
    instrument: { kind: 'fretted', instrumentId, tuning },
    connected: true,
    measures: [],
  };
}

function presetTuning(instrumentId: string): Tuning {
  const preset = getDefaultPreset(instrumentId);
  if (!preset) {
    throw new Error(`presetTuning: no default preset for ${instrumentId}`);
  }
  return preset.tuning;
}

/** The shape the banjo pins key on (the library's stable Am). */
function shapeNamed(name: string): ChordShape {
  const shape = BUILT_IN_CHORD_LIBRARY.find(
    (candidate) => candidate.name === name,
  );
  if (!shape) {
    throw new Error(`shapeNamed: ${name} is not in the built-in library`);
  }
  return shape;
}

describe('diagramTuningForTrack — the track → diagram-tuning step', () => {
  test('diagramTuningForTrack_onStandardGuitarTrack_returnsTheTuningUntouched', () => {
    // GIVEN a track on the guitar's standard-E preset:
    const standard = presetTuning('guitar');
    const track = trackOf('guitar', standard);

    // WHEN the diagram tuning resolves,
    // THEN it is the authored tuning itself (the no-convention path
    // hands the object through — identity, not a copy):
    expect(diagramTuningForTrack(track)).toBe(standard);
    // AND it carries the library's voicing reference (the standard
    // guitar strings — the derivation's identity anchor):
    expect(diagramTuningForTrack(track).strings).toEqual(
      guitarStandardStrings(),
    );
  });

  test('diagramTuningForTrack_onBanjoOpenGTrack_omitsTheDroneString', () => {
    // GIVEN a track on the banjo's Open G preset (5 strings, drone last):
    const track = trackOf('banjo', presetTuning('banjo'));

    // WHEN the diagram tuning resolves,
    // THEN the drone (5th string, g4) is omitted — the banjo
    // chord-book convention (the four melodic strings only):
    const diagram = diagramTuningForTrack(track);
    expect(diagram.strings).toEqual([50, 55, 59, 62]);
    expect(diagram.names).toEqual(['D', 'G', 'B', 'D']);
  });

  test('diagramTuningForTrack_onFourStringBanjoTrack_keepsEveryString', () => {
    // GIVEN a track on the 4-string GDAE banjo preset (no drone, no
    // courses on that preset):
    const tuning: Tuning = {
      strings: [55, 62, 69, 76],
      names: ['G', 'D', 'A', 'E'],
    };
    const track = trackOf('banjo', tuning);

    // WHEN the diagram tuning resolves,
    // THEN every string is kept (the drone omission keys on the
    // 5-string count; the 4-string preset carries no courses):
    expect(diagramTuningForTrack(track)).toBe(tuning);
  });

  test('diagramTuningForTrack_onMandolinTrack_collapsesCoursesToOneColumnEach', () => {
    // GIVEN a track on the mandolin's standard-GDAE preset (4 courses
    // of 2 unison strings — 8 stored strings):
    const track = trackOf('mandolin', presetTuning('mandolin'));

    // WHEN the diagram tuning resolves,
    // THEN one column per course (the course heads) — the pairs sound
    // the same note, so eight identical columns buy nothing:
    const diagram = diagramTuningForTrack(track);
    expect(diagram.strings).toEqual([55, 62, 69, 76]);
    expect(diagram.names).toEqual(['G', 'D', 'A', 'E']);
  });

  test('diagramTuningForTrack_onCustomTuning_withoutPresetMatch_collapsesNothing', () => {
    // GIVEN a mandolin-shaped track whose tuning matches NO preset
    // (a custom tuning — FR-8.1.3: no course pairing rides it):
    const custom: Tuning = {
      strings: [56, 56, 63, 63, 70, 70, 77, 77],
      names: ['G#', 'G#', 'D#', 'D#', 'A#', 'A#', 'F', 'F'],
    };
    const track = trackOf('mandolin', custom);

    // WHEN the diagram tuning resolves,
    // THEN nothing collapses (the preset lookup misses → courses
    // undefined → the tuning passes through untouched):
    expect(diagramTuningForTrack(track)).toBe(custom);
  });
});

describe('the voicing pipeline — track tuning → derived shapes', () => {
  test('deriveShapeForTuning_withStandardGuitarTrackReturnsEveryAuthoredShapeUntouched', () => {
    // GIVEN the guitar-standard track's diagram tuning:
    const tuning = diagramTuningForTrack(
      trackOf('guitar', presetTuning('guitar')),
    );

    // WHEN every built-in shape is voiced through it,
    // THEN each one is returned UNTOUCHED (identity — the library
    // doc's promise: standard tuning keeps the authored book shapes
    // the library unit-tests are written against):
    for (const shape of BUILT_IN_CHORD_LIBRARY) {
      expect(deriveShapeForTuning(shape, tuning)).toBe(shape);
    }
  });

  test('deriveShapeForTuning_withBanjoTrackReVoicesAmToTheBookFretting', () => {
    // GIVEN the banjo Open G track's diagram tuning (drone omitted):
    const tuning = diagramTuningForTrack(
      trackOf('banjo', presetTuning('banjo')),
    );
    const am = shapeNamed('Am');

    // WHEN Am is voiced through it,
    // THEN the frets DIFFER from the authored box and land on the
    // exact banjo fingering: authored [-1, 0, 2, 2, 1, 0] (6 strings)
    // → [2, 2, 1, 2] (4 strings — every string fretted, no caps):
    const derived = deriveShapeForTuning(am, tuning);
    expect(derived.frets).toEqual([2, 2, 1, 2]);
    expect(derived.frets).not.toEqual(am.frets);

    // AND every fretted string produces a chord tone of the shape
    // (the derivation's contract — pitch content survives re-voicing):
    const pcs = shapePitchClasses(am);
    derived.frets.forEach((fret, index) => {
      if (fret >= 0) {
        expect(pcs.has((tuning.strings[index] + fret) % 12)).toBe(true);
      }
    });
  });

  test('deriveShapeForTuning_keepsTheSymbolInstrumentAgnostic', () => {
    // GIVEN the banjo track's diagram tuning and a custom entry:
    const tuning = diagramTuningForTrack(
      trackOf('banjo', presetTuning('banjo')),
    );
    const custom: CustomChordEntry = {
      id: 'custom-1',
      name: 'Cadd9',
      frets: [-1, 3, 2, 0, 3, 0],
    };

    // WHEN built-ins + the custom shape are voiced,
    // THEN every derived shape keeps its NAME (FR-11.1 — symbols are
    // instrument-agnostic; the derivation re-voices FRETS only):
    const merged = mergeChordLibrary(BUILT_IN_CHORD_LIBRARY, [custom]);
    for (const shape of merged) {
      expect(deriveShapeForTuning(shape, tuning).name).toBe(shape.name);
    }
    // AND the custom shape rides the identical path — the Cadd9 box
    // voices to the exact banjo fretting [0, 0, 1, 0]:
    const cadd9 = merged.find((shape) => shape.name === 'Cadd9');
    expect(deriveShapeForTuning(cadd9!, tuning).frets).toEqual([0, 0, 1, 0]);
  });

  test('deriveShapeForTuning_customWinsCollision_andRidesTheSameDerivation', () => {
    // GIVEN a custom Am whose box differs from the built-in's (the
    // merge rule: custom wins the name collision, built-in Am is
    // replaced in place):
    const customAm: CustomChordEntry = {
      id: 'custom-am',
      name: 'Am',
      // A barre-style Am voicing (pitch classes A/E only — no C, so
      // the derivation's window search MUST diverge from the
      // built-in Am's voicing below).
      frets: [5, 7, 7, 9, 5, 5],
    };
    const tuning = diagramTuningForTrack(
      trackOf('banjo', presetTuning('banjo')),
    );

    // WHEN the merged library is voiced,
    // THEN the collision shadowing is unchanged (the merged Am IS
    // the custom box — one entry, custom's frets):
    const merged = mergeChordLibrary(BUILT_IN_CHORD_LIBRARY, [customAm]);
    const mergedAm = merged.filter((shape) => shape.name === 'Am');
    expect(mergedAm).toHaveLength(1);
    expect(mergedAm[0].frets).toEqual(customAm.frets);

    // AND the custom's pitch content drives the re-voicing (NOT the
    // built-in's — the built-in Am voices to [2, 2, 1, 2]; the custom
    // box — A/E chord tones only — voices to [2, 2, 5, 2]):
    expect(deriveShapeForTuning(shapeNamed('Am'), tuning).frets).toEqual([
      2, 2, 1, 2,
    ]);
    expect(deriveShapeForTuning(mergedAm[0], tuning).frets).toEqual([
      2, 2, 5, 2,
    ]);
  });
});

describe("authoringReferenceForTrack — the form's box source", () => {
  // Owner report (verbatim): "the chords displaying are correct, but
  // when I click 'Add custom chord...' it goes back to the 6 guitar
  // strings even though I had the 5 string banjo selected." The form
  // authors against the SELECTED track's instrument — the seam is the
  // track's instrumentId + its chord-book (diagram) tuning.

  test('authoringReferenceForTrack_onBanjoTrack_returnsTheDroneOmittedChordBookBox', () => {
    // GIVEN a banjo Open G track:
    const track = trackOf('banjo', presetTuning('banjo'));

    // WHEN the authoring reference resolves,
    // THEN it names the instrument and carries the CHORD-BOOK box —
    // the drone-omitted 4 melodic strings (the diagram convention the
    // owner accepts as correct), not the physical 5:
    const reference = authoringReferenceForTrack(track);
    expect(reference.instrumentId).toBe('banjo');
    expect(reference.tuning.strings).toEqual([50, 55, 59, 62]);
    expect(reference.tuning.names).toEqual(['D', 'G', 'B', 'D']);
  });

  test('authoringReferenceForTrack_onGuitarTrack_returnsTheStandardBox', () => {
    // GIVEN a standard-E guitar track:
    const track = trackOf('guitar', presetTuning('guitar'));

    // WHEN the reference resolves,
    // THEN it is the library's voicing reference box (6 strings — the
    // identity witness the form's default box rides):
    const reference = authoringReferenceForTrack(track);
    expect(reference.instrumentId).toBe('guitar');
    expect(reference.tuning.strings).toEqual([...guitarStandardStrings()]);
  });

  test('authoringReferenceForTrack_onMandolinTrack_returnsTheCourseCollapsedBox', () => {
    // GIVEN a mandolin standard-GDAE track (4 courses of 2):
    const track = trackOf('mandolin', presetTuning('mandolin'));

    // WHEN the reference resolves,
    // THEN one column per course (the course heads — the diagram
    // convention), not all 8 strings:
    const reference = authoringReferenceForTrack(track);
    expect(reference.instrumentId).toBe('mandolin');
    expect(reference.tuning.strings).toEqual([55, 62, 69, 76]);
    expect(reference.tuning.names).toEqual(['G', 'D', 'A', 'E']);
  });
});

describe('the authoring round trip — stored reference, re-voiced per track', () => {
  // The lane's contract end to end: the entry stores its authoring
  // reference, the merged library carries it, and the derivation
  // measures against it — identity on the authoring instrument,
  // derivation elsewhere.

  /** The banjo chord-book reference (drone omitted): D3 G3 B3 D4. */
  const BANJO_AUTHORING = {
    instrumentId: 'banjo',
    tuning: { strings: [50, 55, 59, 62], names: ['D', 'G', 'B', 'D'] },
  };

  function banjoTrackTuning(): Tuning {
    return diagramTuningForTrack(trackOf('banjo', presetTuning('banjo')));
  }

  function guitarTrackTuning(): Tuning {
    return diagramTuningForTrack(trackOf('guitar', presetTuning('guitar')));
  }

  test('banjoAuthoredEntry_reVoicedToBanjo_isIdentity_andToGuitar_derives', () => {
    // GIVEN an entry authored against the banjo chord-book box (the
    // 4-fret Am voicing — every string fretted):
    const entry: CustomChordEntry = {
      id: 'banjo-am',
      name: 'Am',
      frets: [2, 2, 1, 2],
      authoring: BANJO_AUTHORING,
    };
    const mergedAm = mergeChordLibrary(BUILT_IN_CHORD_LIBRARY, [entry]).find(
      (shape) => shape.name === 'Am',
    )!;

    // WHEN re-voiced on the banjo track,
    // THEN the authored shape comes back UNTOUCHED (identity — the
    // target equals the reference):
    const onBanjo = deriveShapeForTuning(
      mergedAm,
      banjoTrackTuning(),
      mergedAm.authoring?.tuning,
    );
    expect(onBanjo.frets).toEqual([2, 2, 1, 2]);

    // WHEN re-voiced on the guitar track,
    // THEN it derives — the guitar voicing of the chord the banjo box
    // sounds (A/C/E), measured against the BANJO reference:
    const derived = deriveShapeForTuning(
      mergedAm,
      guitarTrackTuning(),
      mergedAm.authoring?.tuning,
    );
    expect(derived.frets).toEqual([0, 0, 2, 2, 1, 0]);
    // CROSS-CHECK: every fretted string produces a chord tone of the
    // reference-measured pitch set:
    const pcs = shapePitchClasses(mergedAm, BANJO_AUTHORING.tuning);
    derived.frets.forEach((fret, index) => {
      if (fret >= 0) {
        expect(pcs.has((guitarTrackTuning().strings[index] + fret) % 12)).toBe(
          true,
        );
      }
    });
  });

  test('legacyEntry_defaultsToTheGuitarReference_andVoicesAsBeforeOnBanjo', () => {
    // GIVEN a legacy entry (NO authoring field — pre-lane data):
    const legacyAm: CustomChordEntry = {
      id: 'legacy-am',
      name: 'Am',
      frets: [-1, 0, 2, 2, 1, 0],
    };
    const mergedAm = mergeChordLibrary(BUILT_IN_CHORD_LIBRARY, [legacyAm]).find(
      (shape) => shape.name === 'Am',
    )!;

    // WHEN the merge resolves its reference,
    // THEN the guitar standard default rides (migration by read):
    expect(mergedAm.authoring?.instrumentId).toBe('guitar');
    expect(mergedAm.authoring?.tuning.strings).toEqual([
      40, 45, 50, 55, 59, 64,
    ]);

    // AND on the banjo track it voices exactly as the pre-lane path
    // did (the guitar-referenced derivation — the built-in Am's book
    // fretting):
    expect(
      deriveShapeForTuning(
        mergedAm,
        banjoTrackTuning(),
        mergedAm.authoring?.tuning,
      ).frets,
    ).toEqual([2, 2, 1, 2]);
  });

  test('customWinsCollision_withMixedReferences_measuresAgainstTheWinnersReference', () => {
    // GIVEN a banjo-authored custom Am whose box DIFFERS from the
    // built-in's banjo derivation (the collision shadow must not be
    // able to pass by coincidence): authored [3, 2, 1, 0] — pcs
    // {F, A, C, D} against the banjo box, while the built-in Am
    // voices to [2, 2, 1, 2].
    const banjoAm: CustomChordEntry = {
      id: 'banjo-am',
      name: 'Am',
      frets: [3, 2, 1, 0],
      authoring: BANJO_AUTHORING,
    };

    // WHEN merged,
    // THEN the custom wins in place CARRYING the banjo reference:
    const mergedAm = mergeChordLibrary(BUILT_IN_CHORD_LIBRARY, [banjoAm]).find(
      (shape) => shape.name === 'Am',
    )!;
    expect(mergedAm.frets).toEqual([3, 2, 1, 0]);
    expect(mergedAm.authoring?.instrumentId).toBe('banjo');

    // AND re-voiced on banjo it is the WINNER's box (identity — not
    // the built-in's book fretting):
    expect(
      deriveShapeForTuning(
        mergedAm,
        banjoTrackTuning(),
        mergedAm.authoring?.tuning,
      ).frets,
    ).toEqual([3, 2, 1, 0]);

    // AND on guitar it derives from the banjo-measured pitch content
    // (F/A/C/D → the lowest-fret guitar voicing of those tones):
    expect(
      deriveShapeForTuning(
        mergedAm,
        guitarTrackTuning(),
        mergedAm.authoring?.tuning,
      ).frets,
    ).toEqual([1, 0, 0, 2, 1, 1]);
  });
});
