/**
 * Rhythm geometry for one measure (P1.5; FR-12.5).
 *
 * Pure assembly of stems + beams from the layout's note data and the
 * core beam plans (core/layout/paths.ts). No DOM — unit-testable.
 *
 * Stem placement (mockup convention, owner-directed revision of the
 * P1.5 "rhythmic strip" reading): a stem starts ON the note — at its
 * string line — and runs down into the beam zone below the bottom
 * staff line (FR-12.5.1 "stems run below the bottom staff line into a
 * beam zone": the beam zone is where they END, not where they start).
 * All stems share the beam zone's bottom edge; beams connect those
 * edges; a second (finer) beam sits above the first for
 * sixteenth-or-finer runs (FR-12.5.2). The mockup's sample score is
 * the reference: stems visibly leave the fret number on its line.
 */

import type { NoteDuration } from '../../core/model/duration';
import { computeBeamPlans } from '../../core/layout/paths';
import {
  BEAM_SPACING_PX,
  BEAM_THICKNESS_PX,
  STEM_LENGTH_PX,
  STEM_TOP_OFFSET_PX,
} from '../../core/layout/metrics';
import type { LaidOutMeasure } from '../../core/layout/types';

export interface StemSegment {
  /** Note index this stem belongs to. */
  readonly noteIndex: number;
  readonly x: number;
  readonly y1: number;
  readonly y2: number;
  /** Flag count for an ISOLATED (unbeamed) stem: eighth 1, sixteenth
   *  2, thirty-second 3, sixty-fourth 4 (standard notation, owner
   *  review); 0 when beamed (the beam carries the rhythm) or for
   *  whole/half/quarter (no flag at that value). */
  readonly flags: number;
}

export interface BeamSegment {
  readonly x1: number;
  readonly x2: number;
  readonly y: number;
  readonly thickness: number;
}

export interface MeasureRhythmGeometry {
  readonly stems: readonly StemSegment[];
  readonly beams: readonly BeamSegment[];
}

/**
 * @param slotsPerBeat Beat length in slots for the measure's time
 *   signature (beam groups break at beat boundaries — FR-12.5.2).
 */
export function computeMeasureRhythmGeometry(
  measure: LaidOutMeasure,
  staffBottomY: number,
  slotsPerBeat: number,
): MeasureRhythmGeometry {
  const notes = measure.notes;
  const stemBottomY = staffBottomY + STEM_TOP_OFFSET_PX + STEM_LENGTH_PX;

  // Chord runs (owner directive: the mockup stacks two fret numbers on
  // one stem): consecutive chordMember notes share ONE stem with their
  // run's leader — drawn from the topmost member's line down into the
  // beam zone. A rest closes the run (layout mirrors this: the cursor
  // advance and run-open state follow the same rule).
  const runs: number[][] = [];
  let runOpen = false;
  for (const [index, note] of notes.entries()) {
    const member = note.isRest ? false : note.note.chordMember === true;
    if (member && runOpen) {
      runs[runs.length - 1].push(index);
      continue;
    }
    // A non-rest note opens a run (its followers may be members);
    // a rest closes one — mirrors the layout cursor.
    runOpen = !note.isRest;
    runs.push([index]);
  }

  const stems: StemSegment[] = [];
  // Parallel arrays over the STEM list: beamableStemIndex[k] is the
  // stem a beam plan entry k belongs to; beamableEntries[k] carries
  // the run leader's rhythm data for the beam plan.
  const beamableStemIndex: number[] = [];
  const beamableEntries: { base: NoteDuration['base']; startSlot: number }[] =
    [];
  for (const run of runs) {
    const leader = notes[run[0]];
    if (leader.isRest) {
      continue; // rests carry glyphs, not stems
    }
    if (leader.note.duration.base === 'whole') {
      continue; // FR-12.5.1: whole notes take no stem
    }
    // One stem per run: the run's leader x, from the TOPMOST member's
    // line down to the beam zone (mockup convention — the stem leaves
    // the note on its line and the beam connects the stem bottoms).
    const topY = Math.min(...run.map((index) => notes[index].y));
    stems.push({
      noteIndex: run[0],
      x: leader.x,
      y1: topY,
      y2: stemBottomY,
      flags: 0, // set after the beam plans (beamed runs carry none)
    });
    beamableStemIndex.push(stems.length - 1);
    beamableEntries.push({
      base: leader.note.duration.base,
      startSlot: leader.startSlot,
    });
  }

  const plans = computeBeamPlans(beamableEntries, slotsPerBeat);

  // Beams span between the OUTER stem edges (FR-12.5.2): stems are
  // 1.4px strokes centred on their x, so each beam end extends half a
  // stem width past the centre line (owner review: without this the
  // beam stopped 0.7px short of each stem's outer edge and read as
  // "not quite connected").
  const STEM_STROKE_HALF_PX = 0.7;
  /** Top-most beam of a multi-beam group is slightly thinner (owner
   *  review: standard notation reads the upper beam of a pair lighter). */
  const FINE_BEAM_THINNESS_RATIO = 0.5;
  /** Half-width of a partial-beam stub over a lone fine note. */
  const FINE_FRAGMENT_HALF_PX = 10;

  // Isolated stems carry FLAGS (standard notation); beamed runs carry
  // none — the beam IS their rhythm glyph (FR-12.5.2/3, owner review).
  const FLAG_COUNTS: Partial<Record<NoteDuration['base'], number>> = {
    eighth: 1,
    sixteenth: 2,
    'thirty-second': 3,
    'sixty-fourth': 4,
  };
  // Plans are indexed by BEAT GROUP, stems by note: walk each group's
  // entry indices through the entry→stem map (a plan index is NOT a
  // stem index — a stem before the group shifts it; owner-reported
  // orphan flag beside a beam).
  for (const plan of plans) {
    if (plan.beamCount !== 0) {
      continue; // beamed: the beam is the glyph
    }
    for (const entryIndex of plan.noteIndices) {
      const stemIndex = beamableStemIndex[entryIndex];
      if (stemIndex !== undefined) {
        stems[stemIndex] = {
          ...stems[stemIndex],
          flags: FLAG_COUNTS[beamableEntries[entryIndex].base] ?? 0,
        };
      }
    }
  }

  // Plan indices point into the COMPACTED beamable list, so translate
  // back through it before looking up stem x positions:
  const stemXForPlanIndex = (planIndex: number): number | undefined =>
    stems[beamableStemIndex[planIndex]]?.x;
  const beams: BeamSegment[] = [];
  for (const plan of plans) {
    if (plan.beamCount === 0) {
      continue; // isolated eighth: stem only (FR-12.5.3)
    }
    const groupXs = plan.noteIndices
      .map(stemXForPlanIndex)
      .filter((x): x is number => x !== undefined);
    if (groupXs.length < 2) {
      continue;
    }
    // Coarse beam spans the whole group (outer stem edges, FR-12.5.2):
    beams.push({
      x1: Math.min(...groupXs) - STEM_STROKE_HALF_PX,
      x2: Math.max(...groupXs) + STEM_STROKE_HALF_PX,
      y: stemBottomY,
      thickness: BEAM_THICKNESS_PX,
    });
    // Finer beam ABOVE it (top-most of the stack), spanning only the
    // sixteenth+ sub-run. Owner review (notation experience): the
    // top-most beam of a multi-beam group reads THINNER than the
    // lower ones — owner review: roughly HALF the thickness of the
    // eighth-note connector — so the pair never reads as two
    // identical slabs.
    for (const fineRun of plan.fineRuns) {
      const fineXs = fineRun
        .map(stemXForPlanIndex)
        .filter((x): x is number => x !== undefined);
      if (fineXs.length === 0) {
        continue;
      }
      const fineThickness = BEAM_THICKNESS_PX * FINE_BEAM_THINNESS_RATIO;
      // A lone sixteenth gets a short STUB (standard partial beam);
      // longer runs span their stems' outer edges. The stub reaches
      // INWARD, toward the group's non-fine neighbour (owner review:
      // a symmetric stub jutted past the beam group's ends and read
      // as a misplaced bar); a lone fine note in the middle extends
      // both ways.
      const position = plan.noteIndices.indexOf(fineRun[0]);
      const first = position <= 0;
      const last = position >= plan.noteIndices.length - 1;
      const [x1, x2] =
        fineXs.length === 1
          ? first && !last
            ? [
                fineXs[0] - STEM_STROKE_HALF_PX,
                fineXs[0] + FINE_FRAGMENT_HALF_PX,
              ]
            : !first && last
              ? [
                  fineXs[0] - FINE_FRAGMENT_HALF_PX,
                  fineXs[0] + STEM_STROKE_HALF_PX,
                ]
              : [
                  fineXs[0] - FINE_FRAGMENT_HALF_PX,
                  fineXs[0] + FINE_FRAGMENT_HALF_PX,
                ]
          : [
              Math.min(...fineXs) - STEM_STROKE_HALF_PX,
              Math.max(...fineXs) + STEM_STROKE_HALF_PX,
            ];
      beams.push({
        x1,
        x2,
        // Keep the GAP between the beams constant regardless of the
        // thin top beam (the gap is measured bottom-edge to top-edge).
        y: stemBottomY - BEAM_SPACING_PX - fineThickness,
        thickness: fineThickness,
      });
    }
  }

  return { stems, beams };
}
