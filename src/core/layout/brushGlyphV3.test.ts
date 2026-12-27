/**
 * v3 brush glyph pin — the brush/strum mark on the V3 decode path
 * (FR-12.6.8 / tef-format-notes §23g).
 *
 * WHY A CORPUS FIXTURE AND NOT THE SYNTHETIC ONE: the v3 SYNTHETIC
 * fixture (synthetic-techniques-v3.tef) carries NO brush — the builder's
 * effect1 vocabulary has no code 5 (tools/ is not this lane's; the
 * fixture stays as generated — the synthetic pin is skipped honestly,
 * recorded in §23g). The v3 CORPUS does: are_you_washed.tef (the
 * owner's fixture — t4 m64, a chordMember stack of three) and
 * WhenTheRoll.tef (t3 m38, a five-note stack) both attribute brush
 * through EFFECT1_MODEL_MAP[5]. This pin rides those fixtures:
 * decode → layout → computeTechniqueGlyphs.
 *
 * The glyph plan is effect-source AGNOSTIC (Note.effect 'brush' is
 * Note.effect 'brush' whether it rode the v2 gesture byte or the v3
 * effect1 slot) — but the v2 path's canvas proof (e2e-sync AB m37) and
 * the v3 decode's corpus pins (corpus-sweep TECHNIQUE_PINS) live in
 * different layers; this file pins the v3 side END TO END at the plan
 * level, and the stack brushes exercise the span rule on REAL chord
 * stacks (the owner's instance shape).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTef } from '../tef/index';
import { layoutTrack } from './layoutTrack';
import { computeTechniqueGlyphs, type BrushGlyph } from './techniques';
import { hasCorpusFixture } from '../tef/testCorpus';

const FIXTURES = join(process.cwd(), 'specs/fixtures/tef-samples');

function load(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(FIXTURES, file)));
}

describe('v3 corpus brush glyphs — FR-12.6.8 span rule on real stacks', () => {
  const brushCases = [
    { file: 'are_you_washed.tef', trackIndex: 4, measureIndex: 64 },
    { file: 'WhenTheRoll.tef', trackIndex: 3, measureIndex: 38 },
  ].filter((c) => hasCorpusFixture(c.file));
  // Vitest errors on suites collecting zero tests — register a visible
  // placeholder when both brush fixtures are local-only and absent.
  if (brushCases.length === 0) {
    it.skip(
      'local-only brush fixtures absent — skipped on this checkout',
      () => {},
    );
  }
  it.each(brushCases)(
    '$file: the brush mark spans its chord stack strings (v3 decode path)',
    ({ file, trackIndex, measureIndex }) => {
      // GIVEN a v3 fixture whose decode attributes a brush on a
      // chordMember stack (the stack case of the span rule):
      const result = parseTef(load(file));
      const track = result.document.tracks[trackIndex];
      const measureNotes = track.measures[measureIndex].voices[0].notes;
      const brushNote = measureNotes.find(
        (note) => note.effect?.type === 'brush',
      );
      expect(
        brushNote,
        `${file}: the fixture attributes a brush`,
      ).toBeDefined();
      expect(brushNote?.chordMember).toBe(true);

      // WHEN the track lays out and the measure's glyph plan is
      // computed (the renderer's exact path — SystemView MeasureNotes):
      const layout = layoutTrack(track, result.document.timeSignatures);
      const system = layout.systems.find((candidate) =>
        candidate.measures.some((m) => m.measureIndex === measureIndex),
      );
      const measure = system?.measures.find(
        (m) => m.measureIndex === measureIndex,
      );
      expect(system, 'the brush measure lays out').toBeDefined();
      expect(measure).toBeDefined();
      const glyphs = computeTechniqueGlyphs(
        measure!.notes,
        system!.staffTopY,
        system!.staffBottomY,
      );
      const brush = glyphs.find(
        (glyph): glyph is BrushGlyph => glyph.kind === 'brush',
      );

      // THEN the mark exists on the brush's column and spans the
      // STACK's strings (the non-rest notes sharing its onset slot) —
      // a real stack (>1 string), so NOT the whole-staff single-note
      // span:
      expect(brush, 'the plan carries the brush mark').toBeDefined();
      const brushLaid = measure!.notes.find((laid) => laid.note === brushNote);
      expect(brushLaid).toBeDefined();
      const stackYs = measure!.notes
        .filter(
          (laid) => !laid.isRest && laid.startSlot === brushLaid!.startSlot,
        )
        .map((laid) => laid.y);
      expect(
        stackYs.length,
        'the brush sits in a multi-string stack',
      ).toBeGreaterThan(1);
      expect(brush!.x).toBe(brushLaid!.x + 11); // clear of the knockouts
      expect(brush!.strokeFromY).toBe(Math.min(...stackYs));
      expect(brush!.strokeToY).toBe(Math.max(...stackYs));
      // The stack span stops at the stack — the whole-staff span is
      // the SINGLE-note rule's, not this one's. STRONG pin (review
      // round): the old ±1 staff guards passed even when the stack
      // covered every string, so the negative case now bites via the
      // string count — a stack shorter than the staff must sit
      // STRICTLY inside it; a stack covering every string must span
      // exactly the staff (the two rules coincide there, recorded).
      // The span rule bites through the string INDICES, not the note
      // count and not absolute position (review round: a stack is
      // shorter than the staff yet can still span it end to end when
      // its extreme strings are the outer ones — WhenTheRoll t3 rides
      // top+bottom of a 5-string staff). A stack whose extreme strings
      // sit strictly inside the staff must span strictly less than the
      // staff; a stack riding the outer strings spans exactly it.
      const staffStringCount = track.instrument.tuning.strings.length;
      const staffSpan = system!.staffBottomY - system!.staffTopY;
      const lineSpacing = staffSpan / (staffStringCount - 1);
      const stackSpan = brush!.strokeToY - brush!.strokeFromY;
      const topStringIdx = Math.round(
        (Math.min(...stackYs) - system!.staffTopY) / lineSpacing,
      );
      const bottomStringIdx = Math.round(
        (Math.max(...stackYs) - system!.staffTopY) / lineSpacing,
      );
      if (topStringIdx > 0 || bottomStringIdx < staffStringCount - 1) {
        expect(stackSpan).toBeLessThan(staffSpan);
      } else {
        expect(stackSpan).toBeCloseTo(staffSpan, 6);
      }
    },
  );
});

describe('synthetic v3 brush gap (explicit skip — review round)', () => {
  // The synthetic fixture builder (tools/tef-fixtures/build-synthetic
  // .mjs) has no effect1 code 5 in its vocabulary, so a SYNTHETIC v3
  // brush pin cannot exist until tools/ grows one — out of the brush
  // lane's ownership. The v3 CORPUS pins (are_you_washed t4 m64,
  // WhenTheRoll t3 m38) carry the real coverage above; this skip
  // marker makes the gap discoverable without reading the header.
  it.skip('synthetic v3 fixture carries an effect1 code-5 brush', () => {
    throw new Error('unreachable — the skip marker is the pin');
  });
});
