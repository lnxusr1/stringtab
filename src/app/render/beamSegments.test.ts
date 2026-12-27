import { describe, expect, it } from 'vitest';
import { computeMeasureRhythmGeometry } from './beamSegments';
import { layoutTrack } from '../../core/layout/layoutTrack';
import {
  measure,
  note,
  rest,
  track,
} from '../../core/layout/layoutTestFixtures';
import { STEM_LENGTH_PX, STEM_TOP_OFFSET_PX } from '../../core/layout/metrics';
import type { LaidOutMeasure } from '../../core/layout/types';
import type { TimeSignature } from '../../core/model/types';

const FOUR_FOUR = [{ measureIndex: 0, numerator: 4, denominator: 4 }];

function firstMeasureOf(
  notes: Parameters<typeof measure>[0],
  timeSignatures: readonly TimeSignature[] = FOUR_FOUR,
): {
  measure: LaidOutMeasure;
  staffBottomY: number;
} {
  const layout = layoutTrack(track([measure(notes)]), timeSignatures);
  const system = layout.systems[0];
  return { measure: system.measures[0], staffBottomY: system.staffBottomY };
}

describe('computeMeasureRhythmGeometry — FR-12.5 stem/beam strip', () => {
  it('gives whole notes no stem and other notes a stem in the beam zone', () => {
    // GIVEN a whole note + a quarter. A whole note fills a 4/4 measure
    // by itself, so the pair only fits a 5/4 grid (20 slots = exactly
    // full; the overfull guard, P1 review item 2, rejects 20 slots in
    // 4/4):
    const { measure: m, staffBottomY } = firstMeasureOf(
      [note(0, 0, { base: 'whole', dots: 0, triplet: false }), note(1, 0)],
      [{ measureIndex: 0, numerator: 5, denominator: 4 }],
    );
    // WHEN rhythm geometry is computed,
    // THEN only the quarter has a stem — and it LEAVES THE NOTE on its
    // string line (mockup convention: the stem runs from the fret
    // number down into the beam zone below the staff):
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    expect(rhythm.stems).toHaveLength(1);
    expect(rhythm.stems[0].y1).toBe(m.notes[1].y);
    expect(rhythm.stems[0].y2).toBe(
      staffBottomY + STEM_TOP_OFFSET_PX + STEM_LENGTH_PX,
    );
    expect(rhythm.beams).toHaveLength(0);
  });

  it('gives rests no stem', () => {
    const { measure: m, staffBottomY } = firstMeasureOf([rest()]);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    expect(rhythm.stems).toHaveLength(0);
  });

  it('beams consecutive eighths within a beat (one beam)', () => {
    // Four eighths in 4/4: beat boundary splits [0,1] and [2,3]:
    const { measure: m, staffBottomY } = firstMeasureOf([
      note(0, 0, { base: 'eighth', dots: 0, triplet: false }),
      note(0, 1, { base: 'eighth', dots: 0, triplet: false }),
      note(0, 2, { base: 'eighth', dots: 0, triplet: false }),
      note(0, 3, { base: 'eighth', dots: 0, triplet: false }),
    ]);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    expect(rhythm.stems).toHaveLength(4);
    expect(rhythm.beams).toHaveLength(2);
    expect(rhythm.beams.every((beam) => beam.thickness > 0)).toBe(true);
    // Beam x-spans connect the outer stems of each group:
    expect(rhythm.beams[0].x1).toBe(rhythm.stems[0].x - 0.7);
    expect(rhythm.beams[0].x2).toBe(rhythm.stems[1].x + 0.7);
  });

  it('adds the finer beam above for sixteenth runs', () => {
    const { measure: m, staffBottomY } = firstMeasureOf([
      note(0, 0, { base: 'sixteenth', dots: 0, triplet: false }),
      note(0, 1, { base: 'sixteenth', dots: 0, triplet: false }),
      note(0, 2, { base: 'sixteenth', dots: 0, triplet: false }),
      note(0, 3, { base: 'sixteenth', dots: 0, triplet: false }),
    ]);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    // One group → coarse beam + finer beam above it:
    expect(rhythm.beams).toHaveLength(2);
    const [coarse, fine] = rhythm.beams;
    expect(fine.y).toBeLessThan(coarse.y);
    expect(fine.x1).toBe(coarse.x1);
    expect(fine.x2).toBe(coarse.x2);
  });

  it('leaves an isolated eighth stem-only (FR-12.5.3)', () => {
    // Eighth surrounded by quarters — no beam partner:
    const { measure: m, staffBottomY } = firstMeasureOf([
      note(0, 0),
      note(0, 1, { base: 'eighth', dots: 0, triplet: false }),
      note(0, 2),
    ]);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    expect(rhythm.beams).toHaveLength(0);
    expect(rhythm.stems).toHaveLength(3);
  });

  it('indexes plan results back to the right notes when rests are present', () => {
    // Rest first, then two eighths: the beam must span the EIGHTHS'
    // stems (indices 1,2), not shift onto the rest's position:
    const { measure: m, staffBottomY } = firstMeasureOf([
      rest(),
      note(0, 0, { base: 'eighth', dots: 0, triplet: false }),
      note(0, 1, { base: 'eighth', dots: 0, triplet: false }),
    ]);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    expect(rhythm.beams).toHaveLength(1);
    expect(rhythm.beams[0].x1).toBe(rhythm.stems[0].x - 0.7);
    expect(rhythm.beams[0].x2).toBe(rhythm.stems[1].x + 0.7);
  });
});

describe('chord runs carry ONE stem (mockup: stacked fret numbers)', () => {
  it('the run shares the leader stem, drawn from the topmost member', () => {
    // A quarter chord: onset on the top line + a member one line down.
    const { measure: m, staffBottomY } = firstMeasureOf([
      note(5, 0),
      { ...note(4, 2), chordMember: true },
    ]);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    expect(rhythm.stems).toHaveLength(1);
    expect(rhythm.stems[0].noteIndex).toBe(0);
    // The stem leaves the TOPMOST member's line (string 5 = top line).
    expect(rhythm.stems[0].y1).toBe(m.notes[0].y);
    expect(rhythm.stems[0].y1).toBeLessThan(m.notes[1].y);
    expect(rhythm.stems[0].x).toBe(m.notes[0].x);
  });

  it('the run counts once in the beam plan (isolated eighth = stem only)', () => {
    const { measure: m, staffBottomY } = firstMeasureOf([
      note(5, 0, { base: 'eighth', dots: 0, triplet: false }),
      {
        ...note(4, 0, { base: 'eighth', dots: 0, triplet: false }),
        chordMember: true,
      },
      note(0, 2), // a quarter: its own run, no beam partner
    ]);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    // Two runs (the chord + the quarter) → two stems...
    expect(rhythm.stems).toHaveLength(2);
    // ...but no beam: each run is one rhythmic position, and the
    // isolated eighth takes a stem only (FR-12.5.3).
    expect(rhythm.beams).toHaveLength(0);
  });
});

describe('isolated stems carry flags (standard notation, owner review)', () => {
  it('an isolated eighth gets one flag', () => {
    const { measure: m, staffBottomY } = firstMeasureOf([
      { ...note(5, 0, { base: 'eighth', dots: 0, triplet: false }) },
      note(0, 0), // a quarter: the eighth stays isolated (no beam mate)
    ]);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    expect(rhythm.stems[0].flags).toBe(1);
    expect(rhythm.stems[1].flags).toBe(0);
  });

  it('an isolated sixteenth gets two flags', () => {
    const { measure: m, staffBottomY } = firstMeasureOf([
      note(5, 0, { base: 'sixteenth', dots: 0, triplet: false }),
      note(0, 0),
    ]);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    expect(rhythm.stems[0].flags).toBe(2);
  });

  it('beamed runs carry no flags (the beam is their glyph)', () => {
    const { measure: m, staffBottomY } = firstMeasureOf([
      note(5, 0, { base: 'eighth', dots: 0, triplet: false }),
      note(4, 1, { base: 'eighth', dots: 0, triplet: false }),
    ]);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    expect(rhythm.stems.every((stem) => stem.flags === 0)).toBe(true);
    expect(rhythm.beams.length).toBe(1);
  });
});

describe('beam span reaches the outer stem edges (owner review)', () => {
  it('extends half a stem width past each centre line', () => {
    const { measure: m, staffBottomY } = firstMeasureOf([
      note(5, 0, { base: 'eighth', dots: 0, triplet: false }),
      note(4, 1, { base: 'eighth', dots: 0, triplet: false }),
    ]);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    const [beam] = rhythm.beams;
    const xs = rhythm.stems.map((stem) => stem.x);
    expect(beam.x1).toBe(Math.min(...xs) - 0.7);
    expect(beam.x2).toBe(Math.max(...xs) + 0.7);
  });
});

describe('multi-beam groups: top beam slightly thinner (owner review)', () => {
  it('the top-most beam of a sixteenth group is half thickness', () => {
    const { measure: m, staffBottomY } = firstMeasureOf([
      note(5, 0, { base: 'sixteenth', dots: 0, triplet: false }),
      note(4, 1, { base: 'sixteenth', dots: 0, triplet: false }),
    ]);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    expect(rhythm.beams.length).toBe(2);
    // Push order: coarse (lower) first, fine (top-most) second.
    const [lower, top] = rhythm.beams;
    expect(top.thickness).toBe(lower.thickness * 0.5);
    expect(top.y + top.thickness).toBeLessThan(lower.y); // stacked above
  });
});

describe('flag/beam alignment (owner-reported orphan flag)', () => {
  it('flags land on the isolated stem, never on a beamed one', () => {
    // m4-like: quarter, then eighth pair (beamed), then isolated
    // eighth, then a dotted half: a quarter stem BEFORE the group
    // shifts plan indices relative to stem indices.
    const durs = [
      { base: 'quarter', dots: 0, triplet: false },
      { base: 'eighth', dots: 0, triplet: false },
      { base: 'eighth', dots: 0, triplet: false },
      { base: 'eighth', dots: 0, triplet: false },
      { base: 'quarter', dots: 1, triplet: false },
    ] as const;
    // Cumulative layout puts them at onsets 0, 4, 6, 8, 10.
    const notes = durs.map((duration) => note(0, 0, duration));
    const { measure: m, staffBottomY } = firstMeasureOf(notes);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    expect(rhythm.stems.map((stem) => stem.flags)).toEqual([0, 0, 0, 1, 0]);
    expect(rhythm.beams.length).toBe(1);
  });
});

describe('partial beams inside mixed groups (owner review, timing_problems2)', () => {
  it('a sixteenth under a dotted eighth gets its own stub', () => {
    const notes = [
      note(0, 0, { base: 'sixteenth', dots: 0, triplet: false }),
      note(0, 1, { base: 'eighth', dots: 1, triplet: false }),
    ];
    const { measure: m, staffBottomY } = firstMeasureOf(notes);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    // Coarse beam across the group + thin stub over the sixteenth.
    expect(rhythm.beams.length).toBe(2);
    const [coarse, stub] = rhythm.beams;
    expect(coarse.thickness).not.toBe(stub.thickness);
    expect(stub.x1).toBeLessThan(rhythm.stems[0].x);
    expect(stub.x2).toBeGreaterThan(rhythm.stems[0].x);
  });

  it('sixteenth + eighth + sixteenth beams as coarse + two stubs', () => {
    const notes = [
      note(0, 0, { base: 'sixteenth', dots: 0, triplet: false }),
      note(0, 1, { base: 'eighth', dots: 0, triplet: false }),
      note(0, 2, { base: 'sixteenth', dots: 0, triplet: false }),
    ];
    const { measure: m, staffBottomY } = firstMeasureOf(notes);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    expect(rhythm.beams.length).toBe(3);
  });
});

describe('partial-beam stubs reach inward (owner review, timing_problems3)', () => {
  it('a leading lone sixteenth stubs toward its neighbour, not outward', () => {
    const notes = [
      note(0, 0, { base: 'sixteenth', dots: 0, triplet: false }),
      note(0, 1, { base: 'eighth', dots: 1, triplet: false }),
    ];
    const { measure: m, staffBottomY } = firstMeasureOf(notes);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    const stub = rhythm.beams[1];
    const [stem] = rhythm.stems;
    // Inward: starts at the stem edge, reaches right toward the
    // dotted eighth — never left of the group's first stem.
    expect(stub.x1).toBe(stem.x - 0.7);
    expect(stub.x2).toBe(stem.x + 10);
  });

  it('a trailing lone sixteenth stubs toward its neighbour', () => {
    const notes = [
      note(0, 0, { base: 'eighth', dots: 1, triplet: false }),
      note(0, 3, { base: 'sixteenth', dots: 0, triplet: false }),
    ];
    const { measure: m, staffBottomY } = firstMeasureOf(notes);
    const rhythm = computeMeasureRhythmGeometry(m, staffBottomY, 4);
    const stub = rhythm.beams[1];
    const stem = rhythm.stems[1];
    expect(stub.x1).toBe(stem.x - 10);
    expect(stub.x2).toBe(stem.x + 0.7);
  });
});
