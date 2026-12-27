/**
 * Manual-validation fixture integrity tests (P1.12; 06 exit criterion
 * "P1.12 manual song authored and committed").
 *
 * Reads the COMMITTED files from specs/fixtures/manual/ (not the
 * authoring script's in-memory output): whatever ships is what gets
 * checked. The e2e load check (tests/e2e/validation-songs.spec.ts)
 * covers the app-side hydration path; this test pins the model-side
 * contract: structural validity, full 4/4 measures, registry-matched
 * tunings, and the 2–3 minute duration band at the stated tempo.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getInstrumentDefinition } from '../instruments/registry';
import { durationAsWholeNoteFraction, type Fraction } from './duration';
import type { TabDocument } from './types';
import { validateDocument } from './validate';

interface FixtureFile {
  readonly id: string;
  readonly title: string;
  readonly document: TabDocument;
}

const FIXTURE_DIR = resolve(process.cwd(), 'specs/fixtures/manual');

const FIXTURE_FILES = [
  'ode-to-joy-guitar.json',
  'mary-lamb-mandolin.json',
] as const;

function loadFixture(fileName: string): FixtureFile {
  const raw = readFileSync(resolve(FIXTURE_DIR, fileName), 'utf8');
  return JSON.parse(raw) as FixtureFile;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** Exact fraction addition (the model keeps durations exact; the
 *  measure-fill check must not drift on floats). */
function addFractions(a: Fraction, b: Fraction): Fraction {
  const numerator = a.numerator * b.denominator + b.numerator * a.denominator;
  const denominator = a.denominator * b.denominator;
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

/** Whole-note total of one measure's first voice (4/4 = exactly 1). */
function measureWholeNoteTotal(document: TabDocument, measureIndex: number) {
  const notes = document.tracks[0].measures[measureIndex].voices[0].notes;
  return notes.reduce(
    (total, note) =>
      addFractions(total, durationAsWholeNoteFraction(note.duration)),
    { numerator: 0, denominator: 1 } satisfies Fraction,
  );
}

function countNotes(document: TabDocument): number {
  return document.tracks.reduce(
    (total, track) =>
      total +
      track.measures.reduce(
        (measureTotal, measure) =>
          measureTotal + measure.voices[0].notes.length,
        0,
      ),
    0,
  );
}

/** Decodes one measure's first voice back to MIDI pitches through the
 *  track's own tuning (the renderer's decode path): strings[s] + fret. */
function measureMelodyPitches(
  document: TabDocument,
  measureIndex: number,
): number[] {
  const track = document.tracks[0];
  return track.measures[measureIndex].voices[0].notes.map(
    (note) => track.instrument.tuning.strings[note.string] + note.fret,
  );
}

/** Spot-checked measures (0-based index) with the tune's KNOWN pitches
 *  hand-derived from the public-domain melodies — a quality-drift
 *  check alongside the quantity pins below. The chunk-5 review found
 *  corrupted fret maps that every structural check passed; only a
 *  pitch decode catches that class of bug. */
const SPOT_CHECK_MEASURES: Record<
  (typeof FIXTURE_FILES)[number],
  readonly (readonly [
    measureIndex: number,
    expectedPitches: readonly number[],
  ])[]
> = {
  'ode-to-joy-guitar.json': [
    [0, [64, 64, 65, 67]], // m1: E E F G
    [1, [67, 65, 64, 62]], // m2: G F E D
    [2, [60, 60, 62, 64]], // m3: C C D E
    [16, [69, 69, 70, 72]], // m17 (F section): A A Bb C
    [63, [64, 62, 60]], // m64: closed cadence E D C
  ],
  'mary-lamb-mandolin.json': [
    [0, [64, 62, 60, 62]], // m1: E D C D
    [3, [64, 67, 67]], // m4: E G G
    [16, [69, 67, 65, 67]], // m17 (F section): A G F G
    [59, [64, 67, 60]], // m60: tonic resolution E G C
  ],
};

describe.each(FIXTURE_FILES)('manual validation fixture: %s', (fileName) => {
  const fixture = loadFixture(fileName);
  const document = fixture.document;

  it('passes core document validation with zero issues', () => {
    expect(validateDocument(document)).toEqual([]);
  });

  it('fills every measure exactly (no overfull/underfull grid)', () => {
    document.tracks[0].measures.forEach((_measure, measureIndex) => {
      const total = measureWholeNoteTotal(document, measureIndex);
      expect(total.numerator === total.denominator).toBe(true);
    });
  });

  it('matches its instrument to a registry definition + default tuning', () => {
    const track = document.tracks[0];
    const definition = getInstrumentDefinition(track.instrument.instrumentId);
    expect(definition).toBeDefined();
    const preset = definition?.presets.find(
      (candidate) =>
        // The fixture tunes are the preset tunings (exact arrays).
        JSON.stringify(candidate.tuning.strings) ===
        JSON.stringify(track.instrument.tuning.strings),
    );
    expect(preset).toBeDefined();
    if (preset?.courses !== undefined) {
      expect(track.instrument.courses).toBe(preset.courses.length);
    }
  });

  it('plays for 2–3 minutes at its stated tempo', () => {
    const measures = document.tracks[0].measures.length;
    const bpm = document.tempo[0].bpm;
    const seconds = (measures * 4 * 60) / bpm; // 4/4
    expect(seconds).toBeGreaterThanOrEqual(120);
    expect(seconds).toBeLessThanOrEqual(180);
  });

  it('carries the pinned note count (regeneration must be intentional)', () => {
    // Pinned per fixture: the authoring script's data decides these;
    // a change means the melody data changed — update the script AND
    // this pin in the same commit (README "Gotchas").
    const expectedNotes = fileName === 'ode-to-joy-guitar.json' ? 240 : 195;
    expect(countNotes(document)).toBe(expectedNotes);
    expect(document.tracks[0].measures.length).toBe(
      fileName === 'ode-to-joy-guitar.json' ? 64 : 60,
    );
  });

  it("decodes spot-checked measures to the tune's known pitches", () => {
    // Given the committed fixture's own tuning, decoding each
    // spot-checked measure through strings[s] + fret must yield the
    // melody's hand-derived pitches — the round-trip the authoring
    // script now asserts, checked here against what actually ships.
    for (const [measureIndex, expectedPitches] of SPOT_CHECK_MEASURES[
      fileName
    ]) {
      expect(measureMelodyPitches(document, measureIndex)).toEqual(
        expectedPitches,
      );
    }
  });
});
