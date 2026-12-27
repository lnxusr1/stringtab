/**
 * Canvas hit-testing (P1.6; FR-3.2.1 mouse-first entry, FR-12.8
 * selection affordances).
 *
 * Pure geometry — no DOM. The editor canvas converts a pointer event
 * into viewBox coordinates (see clientToViewBox) and asks
 * {@link resolveCanvasTarget} what lives under that point:
 *
 *  - a NOTE occupying the slot (click selects it),
 *  - an EMPTY-SLOT position (click places the default-duration note),
 *  - or nothing (outside any staff band / measure — clears selection).
 *
 * The note-vs-empty distinction comes from the laid-out note geometry
 * (startSlot/widthInSlots), so clicking ANYWHERE in a note's slot
 * column selects it — not just precisely on the glyph. The renderer's
 * `data-note="m<i>n<j>"` identifiers (P1 review item 5) address the
 * same notes via parseNoteId for the event-target fast path.
 */

import { computeSlotGrid } from '../../core/layout/grid';
import type { LaidOutDocument, LaidOutNote } from '../../core/layout/types';

/** Parsed `data-note` identifier: `m<measureIndex>n<noteIndex>`. */
export interface NoteIdParts {
  readonly measureIndex: number;
  readonly noteIndex: number;
}

const NOTE_ID_PATTERN = /^m(\d+)n(\d+)$/;

/** Parse a `data-note` attribute; null when malformed. */
export function parseNoteId(id: string): NoteIdParts | null {
  const match = NOTE_ID_PATTERN.exec(id);
  if (!match) {
    return null;
  }
  return {
    measureIndex: Number(match[1]),
    noteIndex: Number(match[2]),
  };
}

/** Parsed `data-text-line` identifier: `t<sectionIndex>l<lineIndex>`
 *  (P5.12 — the rendered line's id; the SECTION index is what the
 *  editor addresses: the raw text is edited whole, the line index is
 *  the stack position within it). */
export interface TextLineIdParts {
  readonly sectionIndex: number;
  readonly lineIndex: number;
}

const TEXT_LINE_ID_PATTERN = /^t(\d+)l(\d+)$/;

/** Parse a `data-text-line` attribute; null when malformed (the
 *  defensive posture the data-note fast path shares: a mis-tagged id
 *  falls through to the geometric resolve, never to a wrong target). */
export function parseTextLineId(id: string): TextLineIdParts | null {
  const match = TEXT_LINE_ID_PATTERN.exec(id);
  if (!match) {
    return null;
  }
  return {
    sectionIndex: Number(match[1]),
    lineIndex: Number(match[2]),
  };
}

/**
 * Map client (page) coordinates to SVG viewBox coordinates.
 *
 * The viewBox is `0 0 layoutWidth layoutHeight` and the rendered size
 * is layout × zoom (P1.5 scale-transform decision), so the ratio is
 * zoom-independent — a pure rect-relative computation.
 */
export function clientToViewBox(
  rect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
  viewBox: { readonly width: number; readonly height: number },
  clientX: number,
  clientY: number,
): { readonly x: number; readonly y: number } {
  return {
    x: ((clientX - rect.left) / rect.width) * viewBox.width,
    y: ((clientY - rect.top) / rect.height) * viewBox.height,
  };
}

/** Half-width (px) of the glyph hit box around a fret number: the
 *  click surface for SELECTION is the number itself, not the note's
 *  time span (owner review: clicking the white space right of a note
 *  must not select it — that space belongs to the placement grid). */
export const GLYPH_HIT_HALF_PX = 8;

/** Clamp a slot coordinate into the measure's column range
 *  [0, slotsPerMeasure − 1] — both hit mappings share the clamp,
 *  each at its own edge: the GLYPH path's round of the tick-grid
 *  coordinate reaches −0/0 at the left inset and slotsPerMeasure at
 *  the right (the measure box extends half a slot of grid past its
 *  edges on each side — a click in an inset resolves to the edge
 *  column); the CELL path's region floor reaches slotsPerMeasure at
 *  the measure's right edge (x = measure.x + width → v = slots →
 *  the clamp folds it into the last region). */
function clampSlotOffset(slot: number, slotsPerMeasure: number): number {
  return Math.min(slotsPerMeasure - 1, Math.max(0, slot));
}

/** The laid-out note indices whose SPAN covers `slot` (a chord run's
 *  members share the onset span — the caller hit-tests each one's
 *  glyph box). */
function noteIndicesCoveringSlot(
  notes: readonly LaidOutNote[],
  slot: number,
): number[] {
  const covering: number[] = [];
  for (const [index, note] of notes.entries()) {
    if (note.startSlot <= slot && slot < note.startSlot + note.widthInSlots) {
      covering.push(index);
    }
  }
  return covering;
}

/** What the pointer is over, in layout terms.
 *
 *  The owner's grid model (post-P3.6 review): the canvas is a logical
 *  grid of slot spaces. A click resolves to EITHER a note glyph (the
 *  fret number's box — selection) OR a grid CELL (the placement
 *  target: the hovered space, highlighted). Note durations never
 *  block a cell: white space inside a note's span is a cell too —
 *  placement subdivides the covering note in place instead of
 *  selecting it. */
export type CanvasTarget =
  | {
      readonly kind: 'note';
      readonly measureIndex: number;
      readonly noteIndex: number;
      /** The NEAREST-onset slot offset under the click (hover box +
       *  armed chord flow target it even on a glyph): the glyph box
       *  is centred on its onset tick, so the box path maps with
       *  round — for any box hit this IS the matched note's onset
       *  column (the box never reaches the neighbouring tick). */
      readonly slotOffset: number;
      /** The cursor's string row (hover box row). */
      readonly stringIndex: number;
    }
  | {
      readonly kind: 'cell';
      readonly measureIndex: number;
      /** The CLICKED cell region's slot offset within the measure
       *  (0-based — region-floor mapping against the measure box's
       *  left edge: the drawn slot region the pointer was in, never
       *  the neighbour a rounding boundary dusted into — and never
       *  the region to the LEFT the tick-grid origin used to hand
       *  back on a left-half click, the owner's half-cell report). */
      readonly slotOffset: number;
      /** Internal string index of the nearest tab line. */
      readonly stringIndex: number;
      /** The note whose SPAN covers the cell, if any (null = empty
       *  space): placement subdivides it; a click on a DIFFERENT
       *  string inside a covered cell is chord entry instead.
       *  RESTS NEVER COVER (owner bug report — rest_error.png): a
       *  rest is not a stringed note, so a cell in a rest's span is
       *  a plain cell (null covering), never a covering-selection
       *  target. */
      readonly coveringIndex: number | null;
      readonly coveringString: number | null;
    }
  | { readonly kind: 'outside' };

/** A cell on the visible grid: the measure + slot + string position
 *  the drag-drop targets (P5.4) and the edit cursor (P5.6) address.
 *  Both note and cell targets carry one — a glyph sits ON a cell, the
 *  cell grid is the ruler's logical tick space. `outside` targets
 *  carry none ({@link cellOfTarget} returns null). */
export interface CellPosition {
  readonly measureIndex: number;
  /** Snapped slot offset within the measure (0-based). */
  readonly slotOffset: number;
  /** Internal string index (model `Note.string` space). */
  readonly stringIndex: number;
}

/** The cell a target addresses; null for `outside` (the drop/cursor
 *  cannot land where no measure exists — the drag snaps back). */
export function cellOfTarget(target: CanvasTarget): CellPosition | null {
  if (target.kind === 'outside') {
    return null;
  }
  return {
    measureIndex: target.measureIndex,
    slotOffset: target.slotOffset,
    stringIndex: target.stringIndex,
  };
}

/**
 * Resolve a viewBox point to a canvas target.
 *
 * The staff band of each system is tested with a half-line-spacing
 * tolerance (clicks slightly above/below the outer lines still land
 * on the nearest string); within a system, the measure containing x
 * decides the slot; the slot decides note-vs-empty.
 */
export function resolveCanvasTarget(
  layout: LaidOutDocument,
  x: number,
  y: number,
): CanvasTarget {
  const lineCount = layout.stringLines.length;
  for (const system of layout.systems) {
    const spacing =
      lineCount > 1
        ? (system.staffBottomY - system.staffTopY) / (lineCount - 1)
        : 0;
    const tolerance = spacing > 0 ? spacing / 2 : 10;
    if (
      y < system.staffTopY - tolerance ||
      y > system.staffBottomY + tolerance
    ) {
      continue;
    }

    for (const measure of system.measures) {
      if (x < measure.x || x > measure.x + measure.width) {
        continue;
      }
      const grid = computeSlotGrid(
        layout.measureTimeSignatures[measure.measureIndex],
      );
      // TWO mappings, TWO contracts — over THREE alignment truths
      // (owner half-cell report, verbatim: "if I click the right
      // half of the cell it highlights the cell I'm targeting, but
      // if I click the left side of the cell it highlights the cell
      // to the left of the one I'm targeting"):
      //
      //  1. The DRAWN cell-family boxes (edit cursor, hover cell —
      //     EditorCanvas/SystemView paint gridX + s·w − w/2; the
      //     GHOST box rides the GLYPH idiom — tick-centred,
      //     label-width — not the region idiom, review round bf41c1f)
      //     are measure-box slot REGIONS: with layoutTrack's gridInset
      //     (gridX = measure.x + w/2 — "the box edge is the
      //     indicator, the grid is the rhythm"), slot s's box spans
      //     [measure.x + s·w, measure.x + (s + 1)·w). That box is
      //     what the owner perceives as "the cell".
      //  2. The GLYPH boxes are TICK-CENTERED: a note's onset tick
      //     sits at gridX + s·w — the CENTRE of drawn region s — so
      //     the glyph's ±GLYPH_HIT_HALF_PX box straddles the tick
      //     inside its own region (8px < w/2 = 11.2px at the seed).
      //  3. The tick grid (and the ruler's columns) start at gridX —
      //     half a slot RIGHT of the measure box's left edge. THE
      //     ROOT CAUSE: the cell path used to floor the TICK-GRID
      //     coordinate (truth 3's origin), so the hit grid sat half
      //     a slot right of the drawn grid — a click in the LEFT half
      //     of drawn region s (v_grid ∈ [s − 0.5, s)) floored to
      //     s − 1: the cell to the LEFT of the target lit up. The
      //     owner's exact symptom. (layoutTrack's gridInset is NOT
      //     the bug — the DRAWN grid is right; the hit mapping rode
      //     the wrong origin.)
      //
      //  - CELL path — THE REGION THE USER CLICKED: floor of the
      //    REGION coordinate (x − measure.x)/w — truth 1's origin,
      //    the same edge the drawn boxes paint from — clamped into
      //    the measure. Region s spans [s, s+1), so its centre
      //    (v = s + 0.5) stays the floor mapping's robust interior:
      //    the old round mapping's dust story at the column centres
      //    (probe v=0.5000000000000001 → slot 1 — the four-rest
      //    decomposition at beats 1.25/3.25/4.25/4.75 from the
      //    owner's first-beat rest report) is what FLOOR replaced;
      //    the origin fix keeps floor and moves the origin.
      //  - GLYPH/BOX path — NEAREST onset: truth 2. round of the
      //    tick-grid coordinate (x − gridX)/w keeps a click anywhere
      //    in a glyph's box landing on the box's OWN onset (the box
      //    straddles the tick; round holds the hit on its own
      //    column). The box is hit-tested separately (covering
      //    candidates + ±GLYPH_HIT_HALF_PX), never by the cell
      //    mapping. Because truth 2 makes each region centred on its
      //    own tick, round(v) and floor(v + 0.5) coincide — the two
      //    mappings address the SAME column for one click; they
      //    differ in ROLE (nearest-onset box selection vs the
      //    clicked region's placement identity), and the 4.75-beat
      //    decomposition contract (a box hit reports its own onset)
      //    is unchanged under the new origin.
      const regionCoordinate = (x - measure.x) / measure.slotWidthPx;
      const cellSlotOffset = clampSlotOffset(
        Math.floor(regionCoordinate),
        grid.slotsPerMeasure,
      );
      const gridCoordinate = (x - measure.gridX) / measure.slotWidthPx;
      const nearestSlotOffset = clampSlotOffset(
        Math.round(gridCoordinate),
        grid.slotsPerMeasure,
      );
      const lineIndex =
        spacing > 0
          ? Math.min(
              lineCount - 1,
              Math.max(0, Math.round((y - system.staffTopY) / spacing)),
            )
          : 0;
      const stringIndex = layout.stringLines[lineIndex].stringIndex;
      // The glyph path: covering candidates under the NEAREST-onset
      // mapping (the box straddles its tick — under the cell path's
      // floor mapping a click on the box's left reach would land in
      // the previous column); a box hit on ANY candidate is
      // selection.
      for (const noteIndex of noteIndicesCoveringSlot(
        measure.notes,
        nearestSlotOffset,
      )) {
        const note = measure.notes[noteIndex];
        // The glyph sits ON its onset column — the tick column the
        // stems ride (rests ride it too since the owner feedback
        // lane); the hit box hugs the number on its own line.
        const hitX = note.x;
        if (
          Math.abs(x - hitX) <= GLYPH_HIT_HALF_PX &&
          Math.abs(y - note.y) <= Math.max(spacing / 2, 6)
        ) {
          return {
            kind: 'note',
            measureIndex: measure.measureIndex,
            noteIndex,
            // The nearest-onset mapping: for any box hit this IS the
            // matched note's onset column. The BINDING bound is the
            // rounding MIDPOINT (half a slot — 11.2px at the seed
            // zoom): ±GLYPH_HIT_HALF_PX (8px) keeps 3.2px of margin
            // inside it. The neighbouring tick (22.4px) is NOT the
            // constraint — citing it would let a future box widening
            // walk silently into column flips (review round).
            slotOffset: nearestSlotOffset,
            // The cursor's row: the hover box hugs the string line
            // under the pointer, not the whole column.
            stringIndex,
          };
        }
      }
      // The cell path: the CLICKED region's own covering — the span
      // predicate runs on the region-floor mapping (a chord run's
      // members share the onset span; floor keeps the cell identity
      // honest).
      // RESTS ARE EXCLUDED (owner bug report — specs/screenshots/
      // rest_error.png): a rest is not a stringed note, so a cell
      // inside a rest's span is a plain CELL (cursor/placement
      // target), never a covering-SELECTION target. The glyph path
      // above still addresses rests on their box — rests stay
      // selectable — but the SPAN predicate is notes-only. (The
      // placement/truncation covering is a SEPARATE consumer: the
      // store's planRestInsertion keys off noteSpanCoversSlot, which
      // keeps counting rests — untouched by this exclusion.)
      const covering = noteIndicesCoveringSlot(
        measure.notes,
        cellSlotOffset,
      ).filter((index) => !measure.notes[index].isRest);
      const first = covering[0];
      return {
        kind: 'cell',
        measureIndex: measure.measureIndex,
        slotOffset: cellSlotOffset,
        stringIndex,
        coveringIndex: first ?? null,
        coveringString:
          first === undefined ? null : measure.notes[first].note.string,
      };
    }
    // y lands in this system's staff band but x is outside every
    // measure (header gutter, inter-measure gaps beyond the last
    // measure, double-bar extent).
    return { kind: 'outside' };
  }
  return { kind: 'outside' };
}
