import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getDefaultPreset,
  getInstrumentDefinition,
  getTuningPreset,
  layoutStringOrder,
  listInstrumentDefinitions,
  registerInstrument,
  registerP514InstrumentSet,
  resetRegistry,
  unregisterInstrument,
} from './registry';
import { buildInstrumentRef } from './types';
import { createCustomTuning, validateCustomTuning } from './custom-tuning';
import type { InstrumentDefinition, TuningPreset } from './types';

function presetOf(instrumentId: string, presetId: string): TuningPreset {
  const preset = getTuningPreset(instrumentId, presetId);
  if (!preset) {
    throw new Error(`missing preset ${instrumentId}/${presetId}`);
  }
  return preset;
}

// P1 review item 8: order-independence — every test starts from the
// pristine built-in set regardless of what earlier blocks registered
// (test-ukulele used to leak into later describe blocks).
afterEach(() => {
  resetRegistry();
});

describe('registry — built-in set (FR-8.1.1)', () => {
  it('registers the four v1 instruments at module load', () => {
    // The P5.14 stringed set is app-boot registered (see the
    // registerP514InstrumentSet doc — the TEF resolver collision
    // reason); the module-load set stays the FR-8.1.1 minimum.
    const ids = listInstrumentDefinitions().map((definition) => definition.id);
    expect(ids).toEqual(['guitar', 'bass', 'mandolin', 'banjo']);
  });

  it('returns undefined for unknown instrument ids', () => {
    expect(getInstrumentDefinition('sitar')).toBeUndefined();
    expect(getTuningPreset('sitar', 'anything')).toBeUndefined();
    expect(getDefaultPreset('sitar')).toBeUndefined();
  });

  it('gives every module-load instrument at least two tuning presets (06 P1 exit bar)', () => {
    // SCOPED EXPLICITLY (review round — ordering fragility): the bar
    // is the P1 exit bar for the v1 MODULE-LOAD four. The P5.14
    // additions register at RUNTIME (registerP514InstrumentSet, in
    // their own describe's beforeEach) — a whole-registry sweep would
    // pass only by test-order accident (this block runs first and the
    // file-level afterEach(resetRegistry) wipes the runtime set),
    // and fiddle LEGITIMATELY carries ONE preset (the recorded
    // single-preset judgment: fiddle.ts SINGLE-PRESET NOTE — pinned
    // explicitly in the P5.14 describe below).
    for (const id of ['guitar', 'bass', 'mandolin', 'banjo']) {
      const definition = getInstrumentDefinition(id);
      expect(
        definition,
        `missing module-load instrument "${id}"`,
      ).toBeDefined();
      expect(definition!.presets.length).toBeGreaterThanOrEqual(2);
      expect(definition!.defaultPresetId).toBeTruthy();
    }
  });
});

describe('registerP514InstrumentSet (P5.14 stringed additions)', () => {
  beforeEach(() => {
    registerP514InstrumentSet();
  });

  it('appends ukulele, fiddle and the dobro after the v1 four', () => {
    const ids = listInstrumentDefinitions().map((definition) => definition.id);
    expect(ids).toEqual([
      'guitar',
      'bass',
      'mandolin',
      'banjo',
      'ukulele',
      'fiddle',
      'dobro',
    ]);
  });

  it('dropped the 12-string from the roster (owner decision — preserved as custom recipes)', () => {
    // The roster lane (06 ledger) swapped the 12-string guitar out:
    // its module, registry entry and profile are GONE, and its two
    // real-world tunings live on as custom-reproduction recipes in
    // the 06 ledger. The id must resolve to NOTHING — the saved-song
    // degradation paths (generic playback profile, captured-ref
    // rendering, the sidebar's unavailable fallback row) all rest on
    // this lookup returning undefined.
    expect(getInstrumentDefinition('twelve-string')).toBeUndefined();
    expect(listInstrumentDefinitions().map((d) => d.id)).not.toContain(
      'twelve-string',
    );
  });

  it('is idempotent (a double call never throws)', () => {
    expect(() => registerP514InstrumentSet()).not.toThrow();
    expect(listInstrumentDefinitions()).toHaveLength(7);
  });

  it('resetRegistry drops the runtime set (back to the v1 four)', () => {
    // The P5.14 set is a runtime registration (the app boot owns it);
    // resetRegistry restores the module-load set, like test doubles.
    resetRegistry();
    expect(listInstrumentDefinitions().map((d) => d.id)).toEqual([
      'guitar',
      'bass',
      'mandolin',
      'banjo',
    ]);
  });
});

describe('registry — guitar presets (FR-8.1.2 pinned strings)', () => {
  it.each([
    ['standard-e', [40, 45, 50, 55, 59, 64]], // E A D G B E
    ['drop-d', [38, 45, 50, 55, 59, 64]], // D A D G B E
    ['half-step-down', [39, 44, 49, 54, 58, 63]], // Eb Ab Db Gb Bb Eb
    ['dadgad', [38, 45, 50, 55, 57, 62]], // D A D G A D
    ['open-g', [38, 43, 50, 55, 59, 62]], // D G D G B D
  ])('pins %s to the FR-8.1.2 pitches', (presetId, expected) => {
    expect(presetOf('guitar', presetId).tuning.strings).toEqual(expected);
  });

  it('defaults to Standard E', () => {
    expect(getDefaultPreset('guitar')?.id).toBe('standard-e');
  });
});

describe('registry — bass presets (FR-8.1.2 pinned strings)', () => {
  it.each([
    ['4-string-standard', [28, 33, 38, 43]], // E A D G
    ['5-string-standard', [23, 28, 33, 38, 43]], // +low B
    ['6-string-standard', [23, 28, 33, 38, 43, 48]], // +high C
  ])('pins %s to the FR-8.1.2 pitches', (presetId, expected) => {
    expect(presetOf('bass', presetId).tuning.strings).toEqual(expected);
  });
});

describe('registry — mandolin courses (FR-8.2.1, 03 course pairing pin)', () => {
  it('pins Standard GDAE to eight strings in unison course pairs', () => {
    // G3 G3 D4 D4 A4 A4 E5 E5, low→high by open pitch.
    expect(presetOf('mandolin', 'standard-gdae').tuning.strings).toEqual([
      55, 55, 62, 62, 69, 69, 76, 76,
    ]);
  });

  it('pins the course pairing: [0,1]=G course … [6,7]=E course (top, UI course 1)', () => {
    const preset = presetOf('mandolin', 'standard-gdae');
    expect(preset.courses).toEqual([
      [0, 1],
      [2, 3],
      [4, 5],
      [6, 7],
    ]);
    // Course order is low→high: first entry = 4th course (G3), last =
    // 1st course (E5) — 03 "internal 0 = 4th course (G) … 3 = 1st course (E)".
    const [gCourse, , , eCourse] =
      preset.courses as readonly (readonly number[])[];
    const strings = preset.tuning.strings;
    expect(gCourse.map((index) => strings[index])).toEqual([55, 55]);
    expect(eCourse.map((index) => strings[index])).toEqual([76, 76]);
  });

  it('pins the octave variant as octave-paired courses (FR-8.1.2)', () => {
    // G3/G4, D4/D5, A4/A5, E5/E6 — lower string = standard course pitch.
    expect(presetOf('mandolin', 'octave-gdae').tuning.strings).toEqual([
      55, 67, 62, 74, 69, 81, 76, 88,
    ]);
    expect(presetOf('mandolin', 'octave-gdae').courses).toEqual(
      presetOf('mandolin', 'standard-gdae').courses,
    );
  });

  it('stores octave courses course-ordered, NOT monotonic by pitch (P1 review item 1)', () => {
    const preset = presetOf('mandolin', 'octave-gdae');
    const strings = preset.tuning.strings;
    // Index 1 (G4) sits ABOVE index 2 (D4): course-ordered storage wins
    // over pitch order — consumers must never assume monotonic pitch for
    // course instruments (P1.4 layout, P2.6 course expansion).
    expect(strings[1]).toBeGreaterThan(strings[2]);
    // Within each course the lower string carries the standard pitch and
    // the upper string the octave (the only monotonicity guaranteed).
    for (const course of preset.courses as readonly (readonly number[])[]) {
      const [lower, upper] = course.map((index) => strings[index]);
      expect(upper).toBeGreaterThan(lower);
    }
  });
});

describe('registry — banjo drone (FR-8.2.2, notes §8/§10 pins)', () => {
  it('pins Open G gDGBD: D3 G3 B3 D4 g4 with the drone last', () => {
    const preset = presetOf('banjo', 'open-g');
    expect(preset.tuning.strings).toEqual([50, 55, 59, 62, 67]);
    // Drone = last string index in the internal convention (notes §8).
    expect(preset.droneStringIndex).toBe(4);
    expect(preset.droneStringIndex).toBe(preset.tuning.strings.length - 1);
  });

  it('excludes the drone from course grouping (FR-8.2.2)', () => {
    const preset = presetOf('banjo', 'open-g');
    expect(preset.courses).toEqual([
      [0, 1],
      [2, 3],
    ]);
    const inAnyCourse = preset.courses!.some((course) =>
      course.includes(preset.droneStringIndex as number),
    );
    expect(inAnyCourse).toBe(false);
  });

  it('satisfies the pinned drone equivalence: drone open ≡ 1st-string fret 5 (notes §8)', () => {
    // Owner-confirmed in TablEdit: "a 0 on the 5th string matches a 5 on
    // the first string in tone." D4 + 5 semitones = G4 = drone open.
    const preset = presetOf('banjo', 'open-g');
    const tuning = preset.tuning;
    const droneOpen = tuning.strings[preset.droneStringIndex as number];
    const firstStringFret5 = tuning.strings[3] + 5;
    expect(droneOpen).toBe(67); // g4
    expect(droneOpen).toBe(firstStringFret5);
    // …and ≡ 3rd string fret 12 (G3 + octave).
    expect(tuning.strings[1] + 12).toBe(droneOpen);
  });

  it('pins the GDAE variant as a 4-string tuning without drone (owner decision)', () => {
    const preset = presetOf('banjo', 'gdae-4-string');
    expect(preset.tuning.strings).toEqual([55, 62, 69, 76]); // G3 D4 A4 E5
    expect(preset.droneStringIndex).toBeUndefined();
    expect(preset.courses).toBeUndefined();
  });
});

describe('buildInstrumentRef (registry → 03 InstrumentRef)', () => {
  it('derives course count and drone index from the preset', () => {
    const banjo = getInstrumentDefinition('banjo')!;
    const ref = buildInstrumentRef(banjo, 'open-g');
    expect(ref).toEqual({
      kind: 'fretted',
      instrumentId: 'banjo',
      tuning: banjo.presets[0].tuning,
      courses: 2,
      droneString: 4,
    });
  });

  it('carries an optional capo (FR-8.1.4)', () => {
    const guitar = getInstrumentDefinition('guitar')!;
    expect(buildInstrumentRef(guitar, 'standard-e', { capo: 2 }).capo).toBe(2);
  });

  it('omits courses/drone for non-course instruments', () => {
    const guitar = getInstrumentDefinition('guitar')!;
    const ref = buildInstrumentRef(guitar, 'standard-e');
    expect(ref.courses).toBeUndefined();
    expect(ref.droneString).toBeUndefined();
  });

  it('throws for an unknown preset id', () => {
    const guitar = getInstrumentDefinition('guitar')!;
    expect(() => buildInstrumentRef(guitar, 'nope')).toThrow(
      /no preset "nope"/,
    );
  });

  it('COPIES the preset tuning — the ref never aliases it (the "copies" record)', () => {
    // The recorded contract ("buildInstrumentRef copies it" — the
    // customInstrumentsStore / InstrumentInventoryDialog module docs,
    // the store test, specs 05 F8.2 amendment): a live track mutating
    // its captured tuning must never reach through to the definition.
    // GIVEN an UNFROZEN definition (the registry deep-freezes on
    // registration — the mutation probe needs a mutable source):
    const mutableDefinition = {
      kind: 'fretted' as const,
      id: 'alias-probe',
      name: 'Alias Probe',
      defaultPresetId: 'p1',
      presets: [
        {
          id: 'p1',
          name: 'P1',
          tuning: { strings: [40, 45], names: ['E', 'A'] },
        },
      ],
    };
    const ref = buildInstrumentRef(mutableDefinition, 'p1');

    // WHEN the source tuning is mutated AFTER the ref was built:
    mutableDefinition.presets[0].tuning.strings.push(99);
    mutableDefinition.presets[0].tuning.names[0] = 'H';

    // THEN the ref keeps the values it was built with — AND not the
    // same objects (an alias would survive the value checks but fail
    // the identity pins):
    expect(ref.tuning.strings).toEqual([40, 45]);
    expect(ref.tuning.names).toEqual(['E', 'A']);
    expect(ref.tuning).not.toBe(mutableDefinition.presets[0].tuning);
    expect(ref.tuning.strings).not.toBe(
      mutableDefinition.presets[0].tuning.strings,
    );
  });
});

describe('registerInstrument — the 02 extension point', () => {
  function testDefinition(id: string): InstrumentDefinition {
    return {
      kind: 'fretted',
      id,
      name: 'Test',
      defaultPresetId: 'p1',
      presets: [
        { id: 'p1', name: 'P1', tuning: { strings: [40, 45] } },
        { id: 'p2', name: 'P2', tuning: { strings: [42, 47] } },
      ],
    };
  }

  it('accepts a new instrument without touching the core', () => {
    registerInstrument(testDefinition('test-ukulele'));
    expect(getInstrumentDefinition('test-ukulele')?.presets).toHaveLength(2);
  });

  it('rejects duplicate instrument ids', () => {
    expect(() => registerInstrument(testDefinition('guitar'))).toThrow(
      /already registered/,
    );
  });

  it('rejects definitions with no presets', () => {
    expect(() =>
      registerInstrument({ ...testDefinition('test-empty'), presets: [] }),
    ).toThrow(/at least one preset/);
  });

  it('rejects duplicate preset ids', () => {
    const definition = testDefinition('test-dup');
    expect(() =>
      registerInstrument({
        ...definition,
        presets: [definition.presets[0], definition.presets[0]],
      }),
    ).toThrow(/duplicate preset id/);
  });

  it('rejects a default preset that is not among the presets', () => {
    expect(() =>
      registerInstrument({
        ...testDefinition('test-default'),
        defaultPresetId: 'x',
      }),
    ).toThrow(/default preset/);
  });

  it('rejects an empty tuning', () => {
    expect(() =>
      registerInstrument({
        ...testDefinition('test-tuning'),
        presets: [{ id: 'p1', name: 'P1', tuning: { strings: [] } }],
        defaultPresetId: 'p1',
      }),
    ).toThrow(/empty tuning/);
  });

  it('deep-freezes registered definitions (P1 review item 8)', () => {
    registerInstrument(testDefinition('test-frozen'));
    const definition = getInstrumentDefinition('test-frozen')!;
    expect(Object.isFrozen(definition)).toBe(true);
    expect(Object.isFrozen(definition.presets)).toBe(true);
    const preset = definition.presets[0];
    expect(Object.isFrozen(preset)).toBe(true);
    expect(Object.isFrozen(preset.tuning.strings)).toBe(true);
    // Mutation attempts throw in strict mode (ES modules are strict):
    expect(() => {
      (preset.tuning.strings as number[]).push(99);
    }).toThrow(TypeError);
    expect(() => {
      (definition as { id: string }).id = 'hacked';
    }).toThrow(TypeError);
  });

  it('unregisters an instrument and reports unknown ids as false', () => {
    registerInstrument(testDefinition('test-gone'));
    expect(unregisterInstrument('test-gone')).toBe(true);
    expect(getInstrumentDefinition('test-gone')).toBeUndefined();
    expect(unregisterInstrument('test-gone')).toBe(false);
  });

  it('resetRegistry drops runtime registrations and restores the built-ins', () => {
    registerInstrument(testDefinition('test-ukulele'));
    expect(listInstrumentDefinitions()).toHaveLength(5);

    resetRegistry();
    expect(listInstrumentDefinitions().map((d) => d.id)).toEqual([
      'guitar',
      'bass',
      'mandolin',
      'banjo',
    ]);
  });
});

describe('registry — P5.14 stringed additions (ukulele, fiddle, dobro)', () => {
  // The P5.14 set is runtime-registered (app boot owns it); the
  // file-level afterEach(resetRegistry) drops it after every test.
  beforeEach(() => {
    registerP514InstrumentSet();
  });

  it('pins ukulele Standard GCEA as the REENTRANT gCEA (P5.14)', () => {
    // g4 C4 E4 A4 — the G string sits an octave ABOVE C (the documented
    // reentrant exception to the low→high convention; ukulele.ts doc).
    const preset = presetOf('ukulele', 'standard-gcea');
    expect(preset.tuning.strings).toEqual([67, 60, 64, 69]);
    expect(preset.tuning.strings[0]).toBeGreaterThan(preset.tuning.strings[1]);
  });

  it('pins ukulele Low G as the linear variant (monotonic)', () => {
    const preset = presetOf('ukulele', 'low-g');
    expect(preset.tuning.strings).toEqual([55, 60, 64, 69]);
    expect(getDefaultPreset('ukulele')?.id).toBe('standard-gcea');
  });

  it('pins fiddle Standard GDAE at the violin spacing', () => {
    // G3 D4 A4 E5 — monotonic low→high (non-course instrument).
    expect(presetOf('fiddle', 'standard-gdae').tuning.strings).toEqual([
      55, 62, 69, 76,
    ]);
  });

  it('pins the recorded SINGLE-preset judgment for fiddle (fiddle.ts doc)', () => {
    // The ≥2-preset exit bar is scoped to the v1 module-load four
    // (see the built-in-set describe above): P5.14 pins ONE fiddle
    // tuning — no second scordatura is documented in the corpus, and
    // the repo's culture never invents preset values. This pin makes
    // the carve-out explicit so the scoped bar can never silently
    // rot into a whole-registry sweep that fiddle would fail.
    expect(getInstrumentDefinition('fiddle')?.presets).toHaveLength(1);
  });

  it('pins the dobros Open G default: D2 G2 D3 G3 B3 D4, six single strings', () => {
    // The resonator-standard Open G — the guitar Open G's pitch
    // family (identical MIDI multiset; the registry keys on
    // pitch-strings, not labels). Non-course instrument: monotonic
    // low→high, NO courses, NO drone.
    const preset = presetOf('dobro', 'open-g');
    expect(preset.tuning.strings).toEqual([38, 43, 50, 55, 59, 62]);
    expect(preset.tuning.names).toEqual(['D', 'G', 'D', 'G', 'B', 'D']);
    expect(preset.courses).toBeUndefined();
    expect(preset.droneStringIndex).toBeUndefined();
    expect(getDefaultPreset('dobro')?.id).toBe('open-g');
  });

  it('pins the dobros Open D variant: D2 A2 D3 F#3 A3 D4', () => {
    // The guitar DADGAD octave placements with G3 → F#3 (the one
    // pitch that differs); still six single strings, no courses.
    const preset = presetOf('dobro', 'open-d');
    expect(preset.tuning.strings).toEqual([38, 45, 50, 54, 57, 62]);
    expect(preset.tuning.names).toEqual(['D', 'A', 'D', 'F#', 'A', 'D']);
    expect(preset.courses).toBeUndefined();
  });

  it('builds a dobro ref without courses or drone', () => {
    const definition = getInstrumentDefinition('dobro')!;
    const ref = buildInstrumentRef(definition, 'open-g');
    expect(ref.courses).toBeUndefined();
    expect(ref.droneString).toBeUndefined();
  });

  it('reads display order (String 1 = top tab line) for non-banjo instruments', () => {
    // Owner ruling (2026-12-28): every surface reads the canvas string
    // order — internal reversed, String 1 = top line.
    expect(layoutStringOrder('ukulele', 4)).toEqual([3, 2, 1, 0]);
    expect(layoutStringOrder('fiddle', 4)).toEqual([3, 2, 1, 0]);
    expect(layoutStringOrder('dobro', 6)).toEqual([5, 4, 3, 2, 1, 0]);
  });
});

describe('custom tuning (FR-8.1.3)', () => {
  it('builds a tuning from per-string semitone values', () => {
    const tuning = createCustomTuning({ strings: [40, 45, 50, 55, 59, 64] });
    expect(tuning.strings).toEqual([40, 45, 50, 55, 59, 64]);
    expect(tuning.names).toBeUndefined();
  });

  it('carries optional display names', () => {
    const tuning = createCustomTuning({
      strings: [55, 62],
      names: ['G', 'D'],
    });
    expect(tuning.names).toEqual(['G', 'D']);
  });

  it('rejects an empty tuning', () => {
    expect(validateCustomTuning({ strings: [] })).toEqual([
      'custom tuning needs at least one string',
    ]);
    expect(() => createCustomTuning({ strings: [] })).toThrow(RangeError);
  });

  it('rejects non-integer and out-of-range semitone values', () => {
    const errors = validateCustomTuning({ strings: [40.5, 200, -1] });
    expect(errors).toHaveLength(3);
    expect(errors[0]).toMatch(/not an integer/);
    expect(errors[1]).toMatch(/outside MIDI range/);
    expect(errors[2]).toMatch(/outside MIDI range/);
  });

  it('rejects more than the maximum string count', () => {
    const errors = validateCustomTuning({ strings: Array(17).fill(40) });
    expect(errors[0]).toMatch(/at most 16 strings/);
  });

  it('rejects name/strings length mismatch and empty names', () => {
    expect(validateCustomTuning({ strings: [40, 45], names: ['E'] })).toEqual([
      'names length 1 does not match strings length 2',
    ]);
    expect(validateCustomTuning({ strings: [40], names: [' '] })).toEqual([
      'string 0: name must not be empty',
    ]);
  });

  it('accepts a valid custom input with no errors', () => {
    expect(validateCustomTuning({ strings: [40, 45, 50] })).toEqual([]);
  });
});

describe('layoutStringOrder (owner ruling 2026-12-28: canvas string order)', () => {
  it('reads the banjo top→bottom D4 B3 G3 D3 g4 (drone = string 5, bottom)', () => {
    expect(layoutStringOrder('banjo', 5)).toEqual([3, 2, 1, 0, 4]);
  });

  it('reads display order for 4-string banjos and other instruments', () => {
    expect(layoutStringOrder('banjo', 4)).toEqual([3, 2, 1, 0]);
    expect(layoutStringOrder('guitar', 6)).toEqual([5, 4, 3, 2, 1, 0]);
  });
});
