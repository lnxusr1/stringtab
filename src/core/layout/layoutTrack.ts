/**
 * Track layout orchestrator (P1.4; 02 §Editor core).
 *
 * track + song-wide time signatures → fully resolved geometry
 * (LaidOutDocument):
 *   1. resolve the per-measure time-signature grid (03: song-wide
 *      events are the single source),
 *   2. derive the tab-line list (courses/drone — strings.ts),
 *   3. break measures into systems at the configured width
 *      (lineBreaking.ts),
 *   4. place every note on its string line at its duration-grid x,
 *   5. emit bar lines (FR-12.7.1–2), ruler ticks (FR-12.4.2) and the
 *      opening-system header metrics (FR-12.7.2).
 *
 * Vertical band layout (P3.2 + P3.3 + P5.12): ruler strip → TEXT band
 * (reserved ONLY where the system carries text-section lines —
 * P5.12) → CHORD_BAND_HEIGHT_PX chord symbol band (FR-11.1/FR-12.7.3)
 * → TECHNIQUE_ZONE_TOP_PX technique band (FR-12.6 glyphs live here;
 * reserved on every system) → staff → stem/beam zone below (FR-12.5.1).
 *
 * Single-track: 05 FR-12.3.4 — the score view shows one track; the
 * caller lays out each visible track separately. v1 is single-voice
 * per measure (03 Q1); extra voices are ignored by layout (document
 * legality is the model validation's job, P1.1).
 */

import { isRest } from '../model/notes';
import { repeatCountOf, repeatMarkerAt } from '../model/repeats';
import type {
  ChordEvent,
  Measure,
  Note,
  RepeatMarker,
  TextSection,
  TimeSignature,
  Track,
} from '../model/types';
import {
  computeSlotGrid,
  noteWidthInSlots,
  resolveMeasureTimeSignatures,
} from './grid';
import type { SlotGrid } from './grid';
import { breakMeasuresIntoSystems } from './lineBreaking';
import {
  BEAM_SPACING_PX,
  BEAM_THICKNESS_PX,
  CHORD_BAND_HEIGHT_PX,
  CHORD_CHAR_WIDTH_PX,
  DOUBLE_BAR_THICK_LINE_OFFSET_PX,
  HEADER_WIDTH_PX,
  RULER_HEIGHT_PX,
  SONG_END_DOUBLE_BAR_EXTENT_PX,
  STEM_LENGTH_PX,
  STEM_TOP_OFFSET_PX,
  TECHNIQUE_ZONE_TOP_PX,
  TEXT_CHAR_WIDTH_PX,
  TEXT_LINE_HEIGHT_PX,
  resolveLayoutOptions,
} from './metrics';
import { computeMeasureRulerTicks, mergeSystemRulerTicks } from './ruler';
import {
  buildStringLineIndexMap,
  deriveConsecutiveCourseGrouping,
  deriveStringLines,
} from './strings';
import { roundPx } from './paths';
import type {
  BarLine,
  LayoutOptions,
  LaidOutChord,
  LaidOutDocument,
  LaidOutMeasure,
  LaidOutNote,
  LaidOutSystem,
  LaidOutTextLine,
  RepeatBarLine,
  RulerTick,
} from './types';

/** First voice of a measure (v1 single-voice; 03 Q1). */
function measureNotes(measure: Measure): readonly Note[] {
  return measure.voices.length > 0 ? measure.voices[0].notes : [];
}

/** Tolerance for the grid-overflow check: slot widths are exact
 *  rationals, but float accumulation (triplets are 16/6 slots, etc.)
 *  can land a hair under a full measure. Anything beyond this is a
 *  genuine overflow. */
const GRID_OVERFLOW_EPSILON_SLOTS = 1e-9;

/** Gap between duplicate chord symbols sharing one beat position
 *  (judgment call — see the chord placement doc in layoutTrack). */
const CHORD_DUPLICATE_GAP_PX = 6;

/** Chord-grid positions per measure (P3.3; FR-11.1) — the shared
 *  grid.ts helper (the chord position unit is the sixteenth, NOT the
 *  note slot grid; see grid.ts's documented rationale). */

/**
 * The NON-EMPTY rendered lines of one text section (P5.12; §P5.12):
 * the '\n'-separated segments, empty ones dropped (empty segments —
 *  legal corpus data, Blackberry Blossom — render no line and reserve
 *  no band space; the RECORDING is the metric the layout splits on,
 *  never the model's raw text — the editor edits the whole section).
 */
function textSectionSegments(text: string): readonly string[] {
  return text.split('\n').filter((segment) => segment.trim() !== '');
}

/**
 * Place one system's text-section lines (P5.12; 06 §P5.12; §22).
 *
 * THE ROW MODEL (owner ruling, 2026-12-26, TablEdit oracle — verbatim:
 * "each text line is on its on row... in tabledit these all get the
 * same vertical row unless a text line is entered has a linebreak
 * within it."): EVERY anchored section on a system shares ONE baseline
 * row (row 0 of the band) at its own x — sections NEVER stack on each
 * other. A section's '\n' segments are the ONLY extra rows: segment k
 * stacks DOWNWARD from row 0 (segment k at row k). Same-x sections
 * overlap AS PLACED — the owner's placement is TablEdit's too, so the
 * layout deliberately does NOT nudge duplicates apart (a nudge would
 * invent a position neither the file nor the owner asked for).
 *
 * Anchoring (recorded judgment calls): a measure-anchored section
 * rides the system containing its measure, at the measure's grid
 * origin PLUS its slot offset when the stream carries one (§22 — the
 * honest within-measure position from the 0x1d/0x39 component).
 * UNPOSITIONED sections (records the file never references — §22d)
 * render NOWHERE: the owner decision (2026-12-26, TablEdit oracle) —
 * created-but-unplaced text stays model/carry-only (re-import
 * restores it; the placement surface is the recorded follow-up), the
 * first-system fallback stack is REMOVED. A section anchored to a
 * measure outside this system renders there instead (the pre-pass
 * count and this walk share the SAME rules — the band height and the
 * line list can never disagree).
 */
function layoutSystemTextLines(
  textSections: readonly TextSection[],
  measures: readonly LaidOutMeasure[],
  systemY: number,
): readonly LaidOutTextLine[] {
  const bandTopY = systemY + RULER_HEIGHT_PX;
  const lines: LaidOutTextLine[] = [];
  for (const [sectionIndex, section] of textSections.entries()) {
    if (section.measureIndex === undefined) {
      // Unpositioned: model/carry-only, renders nowhere (owner
      // decision 2026-12-26 — §22e; the fallback stack is gone).
      continue;
    }
    const measure = measures.find(
      (candidate) => candidate.measureIndex === section.measureIndex,
    );
    if (measure === undefined) {
      // The anchor lives in another system (or is stale — validate.ts
      // flags that shape; the layout simply does not render it here).
      continue;
    }
    const x = measure.gridX + (section.slotOffset ?? 0) * measure.slotWidthPx;
    const segments = textSectionSegments(section.text);
    // The row model: EVERY section starts at row 0 (the shared
    // baseline); its '\n' segments stack DOWNWARD from there (segment
    // k at row k). The y is the section's OWN lineIndex — never a
    // running stack position — so two sections on one system share a
    // baseline instead of stacking (owner ruling, §22f).
    segments.forEach((segment, lineIndex) => {
      lines.push({
        textId: `t${sectionIndex}l${lineIndex}`,
        text: segment,
        sectionIndex,
        lineIndex,
        measureIndex: section.measureIndex,
        x: roundPx(x),
        y: roundPx(
          bandTopY + lineIndex * TEXT_LINE_HEIGHT_PX + TEXT_LINE_HEIGHT_PX / 2,
        ),
        widthPx: roundPx(segment.length * TEXT_CHAR_WIDTH_PX),
      });
    });
  }
  return lines;
}

/**
 * Place one system's chord symbols (P3.3; FR-11.1 + FR-12.7.3).
 *
 * Filtering: an event belongs to the laid-out track when its trackId
 * matches OR is absent (song-wide chords render on every track view —
 * the 03 document-level shape has no track home; §18b).
 *
 * Centering: each symbol centers over its beat position
 * (measure.x + position/ppm × measure.width — FR-12.7.3). Duplicates
 * sharing one beat (rare: the corpus carries per-TRACK chord lines,
 * and the filter separates them) push right of the first — the band
 * stays one row tall on every system instead of growing for a rare
 * input (judgment call, documented).
 *
 * Edge clamp (judgment call, documented): a symbol whose center sits
 * within half its estimated width of the viewport edge is pushed
 * inward — a wrapped system's measure 0 starts at x=0, and a chord on
 * its beat 1 (THE common corpus position) would otherwise clip half
 * its glyph outside the SVG. FR-12.7.3 centering holds wherever there
 * is room; at the edge, legibility wins.
 *
 * @param viewportWidth the document width (the SVG viewport the
 *   renderer draws into — the clamp bounds).
 */
function layoutSystemChords(
  chords: readonly ChordEvent[],
  trackId: string,
  measures: readonly LaidOutMeasure[],
  measureTimeSignatures: readonly TimeSignature[],
  viewportWidth: number,
): readonly LaidOutChord[] {
  const visible = chords.filter(
    (chord) => chord.trackId === undefined || chord.trackId === trackId,
  );
  if (visible.length === 0) {
    return [];
  }
  const measureByIndex = new Map(
    measures.map((measure) => [measure.measureIndex, measure]),
  );
  // Document order within each (measure, position) group keeps the
  // occurrence indexing deterministic.
  const laidOut: LaidOutChord[] = [];
  const rightEdgeByPosition = new Map<string, number>();
  const occurrenceByPosition = new Map<string, number>();
  for (const chord of visible) {
    const measure = measureByIndex.get(chord.measureIndex);
    if (measure === undefined) {
      continue; // the chord's measure lives in another system
    }
    const baseX = measure.gridX + chord.position * measure.slotWidthPx;
    const groupKey = `${chord.measureIndex}:${chord.position}`;
    const occurrence = occurrenceByPosition.get(groupKey) ?? 0;
    occurrenceByPosition.set(groupKey, occurrence + 1);
    const width = chord.symbol.length * CHORD_CHAR_WIDTH_PX;
    const previousRightEdge = rightEdgeByPosition.get(groupKey);
    const unclampedCenter =
      previousRightEdge === undefined
        ? baseX
        : previousRightEdge + CHORD_DUPLICATE_GAP_PX + width / 2;
    const centerX = Math.min(
      Math.max(unclampedCenter, width / 2),
      viewportWidth - width / 2,
    );
    rightEdgeByPosition.set(groupKey, centerX + width / 2);
    laidOut.push({
      symbol: chord.symbol,
      measureIndex: chord.measureIndex,
      centerX: roundPx(centerX),
      chordId: `c${chord.measureIndex}p${chord.position}i${occurrence}`,
    });
  }
  return laidOut;
}

function layoutMeasureNotes(
  measure: Measure,
  measureIndex: number,
  measureX: number,
  slotWidthPx: number,
  grid: SlotGrid,
  staffTopY: number,
  lineSpacingPx: number,
  staffCenterY: number,
  stringLineIndexOf: ReadonlyMap<number, number>,
): readonly LaidOutNote[] {
  const laidOut: LaidOutNote[] = [];
  // Chord runs (owner directive: the mockup stacks two fret numbers on
  // one stem): a run = an onset note plus its consecutive chordMember
  // followers. The run shares the onset's start slot; the measure
  // cursor advances ONCE per run (members are simultaneous strings,
  // not rhythm). A leading member with no onset before it opens the
  // run as the onset itself.
  let runOpen = false;
  let runStartSlot = 0;
  // ONSET model (owner, post-P3.6): notes carry absolute onsets and
  // their SPAN derives from the spacing — a note sustains until the
  // next onset (or the measure end), so deleting a note or rest
  // re-times the neighbours instead of pulling them left or leaving a
  // rest, and empty cells between onsets render as bare staff. Legacy
  // documents (no onsets) keep the cumulative walk.
  const notes = measureNotes(measure);
  const hasOnsets =
    notes.length > 0 && notes.every((note) => note.onset !== undefined);
  const onsetsList = hasOnsets ? notes.map((note) => note.onset as number) : [];
  for (const [index, onset] of onsetsList.entries()) {
    if (
      !Number.isInteger(onset) ||
      onset < 0 ||
      onset >= grid.slotsPerMeasure ||
      (index > 0 && onset < onsetsList[index - 1])
    ) {
      throw new Error(
        `layoutTrack: measure ${measureIndex} carries an out-of-range or ` +
          `non-monotonic onset (${onset}) in a ${grid.slotsPerMeasure}-slot grid`,
      );
    }
  }
  let cursorSlot = 0;
  for (const [index, note] of notes.entries()) {
    const rest = isRest(note);
    let widthInSlots: number;
    let startSlot: number;
    if (hasOnsets) {
      // Absolute onset; the note's OWN stored duration carries its
      // width in place (owner review: timing changes never move
      // notes) — holes between a note's end and the next onset
      // render as bare staff. Clamped to the available span so a
      // poisoned/imported overlong value can never overlap.
      startSlot = onsetsList[index];
      const nextOnset = onsetsList
        .slice(index + 1)
        .find((onset) => onset > startSlot);
      const available = (nextOnset ?? grid.slotsPerMeasure) - startSlot;
      widthInSlots = Math.min(noteWidthInSlots(note.duration, grid), available);
      runOpen = !rest;
      runStartSlot = startSlot;
    } else {
      widthInSlots = noteWidthInSlots(note.duration, grid);
      const member = note.chordMember === true && !rest;
      if (member && runOpen) {
        // Simultaneous string: share the run's start, don't advance.
        startSlot = runStartSlot;
      } else {
        // Onset (or a leading member, which opens the run): advance.
        startSlot = cursorSlot;
        cursorSlot += widthInSlots;
        runOpen = !rest;
        runStartSlot = startSlot;
      }
    }
    const x = measureX + startSlot * slotWidthPx;
    const width = widthInSlots * slotWidthPx;

    let stringLineIndex: number | null = null;
    let y: number;
    if (rest) {
      // A rest is not on a string (03 §Notes on fidelity): center it
      // on the staff instead.
      y = staffCenterY;
    } else {
      const lineIndex = stringLineIndexOf.get(note.string);
      if (lineIndex === undefined) {
        throw new Error(
          `layoutTrack: measure ${measureIndex} note references unknown string index ${note.string}`,
        );
      }
      stringLineIndex = lineIndex;
      y = staffTopY + lineIndex * lineSpacingPx;
    }

    laidOut.push({
      note,
      isRest: rest,
      measureIndex,
      stringLineIndex,
      x: roundPx(x),
      width: roundPx(width),
      centerX: roundPx(x + width / 2),
      y: roundPx(y),
      startSlot,
      widthInSlots,
    });
  }

  // Overfull guard (P1 review item 2): the layout layer owns the grid,
  // so a measure whose notes exceed its slots must fail LOUD here —
  // otherwise the overflow silently straddles the bar line (whole +
  // quarter in 4/4 used to "work"). P2.6's TEF import is untrusted
  // input and depends on this throw.
  // Overflow accounting mirrors the document-builder's onset model:
  // same-onset notes (chord stacks, polyphonic strings) share ONE slot
  // window — a voice running under a sustained stack no longer
  // double-counts into the measure width (owner-verified 2026-12-27,
  // Ban-AmazingGrace Banjo m4: sequential sum 16 slots in a 9-slot
  // 9/8 grid; TablEdit fits the measure). The guard is the UNION of
  // [onset, onset+width) intervals: a single voice genuinely exceeding
  // the grid still trips it (whole+quarter in 4/4 = end 20 > 16;
  // half+dotted-quarter in 6/8 = end 7 > 6).
  let spanEnd = 0;
  for (const laid of laidOut) {
    spanEnd = Math.max(spanEnd, laid.startSlot + laid.widthInSlots);
  }
  if (spanEnd > grid.slotsPerMeasure + GRID_OVERFLOW_EPSILON_SLOTS) {
    throw new Error(
      `layoutTrack: measure ${measureIndex} overflows its ${grid.numerator}/${grid.denominator} grid: notes total ${spanEnd} slots but the measure holds ${grid.slotsPerMeasure}`,
    );
  }
  return laidOut;
}

/**
 * Lay out one track of a document.
 *
 * @param track The track to render (05 FR-12.3.4: one track per score
 *   view).
 * @param timeSignatureEvents Song-wide time-signature events (03
 *   `TabDocument.timeSignatures`).
 * @param chords Chord events to place (P3.3; 03 `TabDocument.chords`).
 *   Filtered to the track's chord line + song-wide chords (see
 *   layoutSystemChords). Defaults to none.
 * @param options Layout knobs; see {@link LayoutOptions}.
 * @param repeatMarkers Song-wide repeat markers (P5.11; 03
 *   `TabDocument.repeats`) — the layout emits one bar-line glyph per
 *   marker (start at the measure's left edge, end at its right edge)
 *   and suppresses the plain bar line a glyph replaces. LAST on
 *   purpose: every pre-P5.11 call site passes (track, signatures,
 *   chords, options) and must keep working untouched. Defaults to
 *   none (a document without repeats lays out exactly as before).
 * @param textSections Document-level text sections (P5.12; 03
 *   `TabDocument.texts`) — the layout reserves the text band ONLY
 *   where lines anchor (measure-anchored sections ride their measure's
 *   system; UNPOSITIONED sections render nowhere — the owner decision
 *   2026-12-26 removed the first-system fallback stack, §22e). Same
 *   LAST-on-purpose posture as repeatMarkers: pre-P5.12 call sites keep
 *   working untouched; a document without texts lays out exactly as
 *   before (the band height is 0).
 *
 * @throws Error when the track's instrument/course data is invalid
 *   (out-of-range string references, bad course groupings), a note
 *   references an unknown string, or a measure's notes overflow its
 *   time-signature grid (P1 review item 2 — overfull measures must
 *   fail loud for P2.6's untrusted TEF import).
 */
export function layoutTrack(
  track: Track,
  timeSignatureEvents: readonly TimeSignature[],
  chords: readonly ChordEvent[] = [],
  options: LayoutOptions = {},
  repeatMarkers: readonly RepeatMarker[] = [],
  textSections: readonly TextSection[] = [],
): LaidOutDocument {
  const {
    maxSystemWidthPx,
    slotWidthPx,
    lineSpacingPx,
    systemGutterPx,
    courseGrouping,
  } = resolveLayoutOptions(options);

  const measureCount = track.measures.length;
  const measureTimeSignatures = resolveMeasureTimeSignatures(
    timeSignatureEvents,
    measureCount,
  );

  // The document width (the SVG viewport the renderer draws into) —
  // computed up front because the chord edge-clamp bounds need it
  // (layoutSystemChords). The song-end double bar extends BEYOND the
  // last measure's right edge (offset + stroke); reserve that extent
  // so a fully-justified system's end bar is never clipped (P1 review
  // item 1). Documents without measures have no end bar → no reserve.
  const documentWidthPx =
    maxSystemWidthPx + (measureCount > 0 ? SONG_END_DOUBLE_BAR_EXTENT_PX : 0);

  // --- String/course lines (display order, top→bottom) --------------
  const { tuning } = track.instrument;
  const droneStringIndex = track.instrument.droneString;
  const effectiveCourseGrouping =
    courseGrouping ??
    (track.instrument.courses !== undefined
      ? deriveConsecutiveCourseGrouping(
          tuning.strings.length,
          track.instrument.courses,
          droneStringIndex,
        )
      : undefined);
  const stringLines = deriveStringLines(
    tuning,
    effectiveCourseGrouping,
    droneStringIndex,
  );
  const stringLineIndexOf = buildStringLineIndexMap(stringLines);

  // --- Grids + measure box widths ------------------------------------
  // MOCKUP GEOMETRY (owner review): measure boxes are CONTIGUOUS and
  // uniform (time-signature capacity), the tick comb is one uniform
  // pitch across the whole system, and stems ride the ticks — while
  // the measure START/END are OFFSET from the note pattern: each
  // measure's grid begins half a slot inside its box edge, so every
  // bar line falls midway in the gap between the previous measure's
  // last stem and the next one's first stem. No stem ever sits on a
  // measure indicator, the comb never gaps at a boundary, and notes
  // stay exactly on ticks.
  const grids = measureTimeSignatures.map(computeSlotGrid);
  const naturalWidths = grids.map((grid) => grid.slotsPerMeasure * slotWidthPx);
  const gridInset = slotWidthPx / 2;

  // --- Line-breaking (natural widths; no stretch) --------------------
  const headerWidth = measureCount > 0 ? HEADER_WIDTH_PX : 0;
  const availableWidth = maxSystemWidthPx - headerWidth;
  const systemGroups = breakMeasuresIntoSystems(naturalWidths, availableWidth);

  const staffCenterOffset =
    (Math.max(0, stringLines.length - 1) * lineSpacingPx) / 2;

  const systems: LaidOutSystem[] = [];
  let systemY = 0;
  const lastMeasureIndex = measureCount - 1;

  for (const [systemIndex, group] of systemGroups.entries()) {
    const isOpening = systemIndex === 0;
    // EVERY system starts its measure grid at the same x (the header
    // width): wrapped systems must line up with the opening system's
    // measures AND with the ruler's tick columns (owner review — the
    // wrapped line used to start at x=0, 72px left of the grid the
    // ruler marks, and left of its own staff-line start).
    const measuresOriginX = headerWidth;

    // P5.12 text band: reserved ONLY where lines anchor (the
    // no-clutter contract — a textless system keeps its pre-P5.12
    // geometry exactly). The HEIGHT is the MAX rendered-row count of
    // the system's anchored sections (owner ruling, §22f: every
    // section shares row 0; only its '\n' segments add rows — the
    // band grows with the TALLEST section, never the SUM). The count
    // shares layoutSystemTextLines' rules (anchored-to-this-system
    // sections ONLY — unpositioned sections render nowhere, owner
    // decision 2026-12-26; §22e), so the band height and the line
    // list never disagree.
    const textBandHeightPx =
      textSections.reduce((maxRows, section) => {
        const anchoredHere =
          section.measureIndex !== undefined &&
          group.includes(section.measureIndex);
        return anchoredHere
          ? Math.max(maxRows, textSectionSegments(section.text).length)
          : maxRows;
      }, 0) * TEXT_LINE_HEIGHT_PX;

    const staffTopY =
      systemY +
      RULER_HEIGHT_PX +
      textBandHeightPx +
      CHORD_BAND_HEIGHT_PX +
      TECHNIQUE_ZONE_TOP_PX;
    const chordBandY = staffTopY - TECHNIQUE_ZONE_TOP_PX - CHORD_BAND_HEIGHT_PX;
    const staffBottomY =
      staffTopY + Math.max(0, stringLines.length - 1) * lineSpacingPx;
    const stemBottomY = staffBottomY + STEM_TOP_OFFSET_PX + STEM_LENGTH_PX;
    const beamZoneBottomY = stemBottomY + BEAM_SPACING_PX + BEAM_THICKNESS_PX;

    const measures: LaidOutMeasure[] = [];
    let measureX = measuresOriginX;
    for (const measureIndex of group) {
      const width = naturalWidths[measureIndex];
      // The bar line sits at measureX; the note grid (and the ruler
      // ticks above it) start half a slot inside the box — the box
      // edge is the indicator, the grid is the rhythm.
      const gridOrigin = measureX + gridInset;
      measures.push({
        measureIndex,
        x: roundPx(measureX),
        width: roundPx(width),
        gridX: roundPx(gridOrigin),
        slotWidthPx: roundPx(slotWidthPx),
        notes: layoutMeasureNotes(
          track.measures[measureIndex],
          measureIndex,
          gridOrigin,
          slotWidthPx,
          grids[measureIndex],
          staffTopY,
          lineSpacingPx,
          staffTopY + staffCenterOffset,
          stringLineIndexOf,
        ),
      });
      measureX += width;
    }

    // --- Bar lines (FR-12.7.1–2) ------------------------------------
    // P5.11: a measure may carry a repeat glyph (start at its left
    // edge, end at its right edge). The glyph IS the boundary's bar
    // line — the plain stroke at a glyphed boundary is suppressed so
    // the edge never carries two bars (the RepeatBarLine doc records
    // the placement calls, including the song-end replacement).
    const repeatBarLines: RepeatBarLine[] = [];
    for (const measure of measures) {
      const startMarker = repeatMarkerAt(
        repeatMarkers,
        measure.measureIndex,
        'start',
      );
      if (startMarker !== undefined) {
        repeatBarLines.push({
          x: roundPx(measure.x),
          kind: 'start',
          measureIndex: measure.measureIndex,
        });
      }
      const endMarker = repeatMarkerAt(
        repeatMarkers,
        measure.measureIndex,
        'end',
      );
      if (endMarker !== undefined) {
        repeatBarLines.push({
          x: roundPx(measure.x + measure.width),
          kind: 'end',
          count: repeatCountOf(endMarker),
          measureIndex: measure.measureIndex,
        });
      }
    }
    const hasStartGlyphAt = (measureIndex: number): boolean =>
      repeatMarkerAt(repeatMarkers, measureIndex, 'start') !== undefined;
    const hasEndGlyphAt = (measureIndex: number): boolean =>
      repeatMarkerAt(repeatMarkers, measureIndex, 'end') !== undefined;

    const barLines: BarLine[] = [];
    if (
      !isOpening &&
      measures.length > 0 &&
      !hasStartGlyphAt(measures[0].measureIndex)
    ) {
      // Wrapped systems close their left end with a bar line — unless
      // a repeat-start glyph owns that edge (P5.11).
      barLines.push({ x: measures[0].x, kind: 'system-start' });
    }
    for (const [i, measure] of measures.entries()) {
      const rightEdge = measure.x + measure.width;
      if (measure.measureIndex === lastMeasureIndex) {
        if (!hasEndGlyphAt(measure.measureIndex)) {
          // Song end: double bar (thin + thick; FR-12.7.1). An end
          // repeat glyph at this edge REPLACES the pair — the glyph's
          // thick line is the final thick line (recorded call).
          barLines.push({ x: roundPx(rightEdge), kind: 'end-thin' });
          barLines.push({
            x: roundPx(rightEdge + DOUBLE_BAR_THICK_LINE_OFFSET_PX),
            kind: 'end-thick',
          });
        }
      } else if (i < measures.length - 1) {
        const nextMeasure = measures[i + 1];
        const boundaryGlyphed =
          hasEndGlyphAt(measure.measureIndex) ||
          (nextMeasure !== undefined &&
            hasStartGlyphAt(nextMeasure.measureIndex));
        if (!boundaryGlyphed) {
          barLines.push({ x: roundPx(rightEdge), kind: 'single' });
        }
      }
    }

    // --- Ruler (FR-12.4.2): re-flowed with the system breaks --------
    const rulerTickRuns: readonly (readonly RulerTick[])[] = measures.map(
      (measure) =>
        computeMeasureRulerTicks(
          measure.gridX,
          measure.slotWidthPx,
          grids[measure.measureIndex],
          // Ticks mark slot STARTS only: 0 .. capacity-1. The closing
          // edge belongs to the next bar line, not to the strip.
          grids[measure.measureIndex].slotsPerMeasure - 1,
        ),
    );

    systems.push({
      index: systemIndex,
      isOpening,
      measures,
      barLines,
      repeatBarLines,
      rulerTicks: mergeSystemRulerTicks(rulerTickRuns),
      chords: layoutSystemChords(
        chords,
        track.id,
        measures,
        measureTimeSignatures,
        documentWidthPx,
      ),
      textLines: layoutSystemTextLines(textSections, measures, systemY),
      textBandHeightPx,
      rulerY: roundPx(systemY),
      chordBandY: roundPx(chordBandY),
      staffTopY: roundPx(staffTopY),
      staffBottomY: roundPx(staffBottomY),
      beamZoneTopY: roundPx(staffBottomY),
      beamZoneBottomY: roundPx(beamZoneBottomY),
      bottomY: roundPx(beamZoneBottomY),
    });

    systemY = beamZoneBottomY + systemGutterPx;
  }

  const height = systems.length > 0 ? systems[systems.length - 1].bottomY : 0;

  return {
    width: roundPx(documentWidthPx),
    height: roundPx(height),
    stringLines,
    measureTimeSignatures,
    systems,
  };
}
