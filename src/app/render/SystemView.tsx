/**
 * One system block of the tab score (P1.5): ruler strip, text-section
 * band (P5.12, 06 §P5.12 — TextLayer: small italic muted labels above
 * the chord band, reserved only where lines anchor), chord symbol
 * band (P3.3, FR-11.1/FR-12.7.3), string/course lines, opening-system
 * header (tuning letters + time signature, FR-12.7.2), bar lines
 * (FR-12.7.1) + repeat bar-line glyphs (P5.11, 06 §P5.11 —
 * RepeatBarLayer), measure numbers (FR-3.4.1), fret numbers with duration
 * decorations (dots, triplet "3", ties — FR-3.4.2/FR-12.5.4), rests
 * (FR-3.4.2), the technique glyph layer (P3.2, FR-12.6 — bend arrows,
 * h/p/s links, tremolo bar, P.M. markers; vibrato/harmonic fret-label
 * decorations; P5.9 grows the layer — ghost/dead/let-ring/slap/tap/
 * tremolo/staccato marks + the dead-note "X" label swap, techniques.ts
 * module doc), the brush/strum mark (FR-12.6.8 — owner oracle: painted
 * BEHIND the note glyphs so the digits' knockouts keep every digit
 * legible) and the stem/beam strip (FR-12.5.1–3).
 *
 * Pure painter: all coordinates come from the layout engine; all glyph
 * geometry from core/layout/paths.ts. v1 rendering conventions
 * (documented decisions, not spec violations):
 *  - fret numbers sit ON their string line with a background knockout
 *    so the line does not strike through the digit;
 *  - PRINT LANE (print-letter owner spec): the text FONT is
 *    decoupled from the layout unit — PrintScore passes a floored
 *    notation text size (textFontPx: fret digits, chord/text glyphs,
 *    measure numbers ≥ 8pt paper) while the unit shrinks around it;
 *    the label collision posture (slot-condense + isolated-label
 *    relief) is recorded at resolveFretLabelBox. Screen passes NO
 *    override → every screen glyph keeps its base size and geometry
 *    to the pixel (the screen layout is untouched by design).
 *  - rests are centered on the staff (a rest is not on a string,
 *    03 §Notes on fidelity) with duration-differentiated vector glyphs
 *    (v1 approximations — 05 does not pin engraving quality);
 *  - measure numbers render at each system's first measure (TablEdit
 *    convention; FR-3.4.1 requires measure numbers, not a frequency);
 *  - ties crossing a system break are not drawn (P1 limitation,
 *    noted for the P3 notation pass — see core/layout/ties.ts);
 *  - technique glyph geometry comes from core/layout/techniques.ts
 *    (pure plans); this layer only paints. Text items follow the
 *    mockup: vector marks in glyph color, letters/labels in muted.
 */

import { memo } from 'preact/compat';
import { computeSlotGrid } from '../../core/layout/grid';
import {
  CHORD_BAND_HEIGHT_PX,
  HEADER_LINE_START_PX,
  HEADER_WIDTH_PX,
  DOUBLE_BAR_THICK_LINE_HALF_STROKE_PX,
  DOUBLE_BAR_THICK_LINE_OFFSET_PX,
  REPEAT_COUNT_FONT_SIZE_PX,
  REPEAT_COUNT_Y_OFFSET_PX,
  REPEAT_DOT_GAP_PX,
  REPEAT_DOT_RADIUS_PX,
  REPEAT_DOT_SPREAD_RATIO,
  TECHNIQUE_ZONE_TOP_PX,
  TEXT_FONT_SIZE_PX,
  TEXT_LINE_HEIGHT_PX,
  middleStringLineIndex,
} from '../../core/layout/metrics';
import {
  arrowHeadPath,
  beamPath,
  brushArrowPath,
  flagPath,
  REST_GLYPH_METRICS,
  restGlyphDotOffsetU,
  restGlyphPath,
  tieArcPath,
} from '../../core/layout/paths';
import {
  computeTechniqueGlyphs,
  fretLabelDecoration,
  fretLabelOverride,
  linkArcPath,
  type BrushGlyph,
  type TechniqueGlyph,
  type TechniqueText,
} from '../../core/layout/techniques';
import { findTiePairs } from '../../core/layout/ties';
import type {
  LaidOutDocument,
  LaidOutMeasure,
  LaidOutNote,
  LaidOutSystem,
} from '../../core/layout/types';
import { midiToNoteName } from '../../core/model/pitch';

/** Vertical step between stacked flags (owner review: double flags
 *  must read as SEPARATE hooks, not one longer flag — a clear gap
 *  between the wedges). */
const FLAG_STACK_STEP_PX = 10;
/** Brush/strum arrow stroke (FR-12.6.8): ~1.2px — between the bend
 *  curve's 1 and the link connector's 1.5 (a brush is lighter than a
 *  link stroke; the owner-lane brief's ~1–1.5px band). */
const BRUSH_STROKE_WIDTH_PX = 1.2;
import type { KeySignature, Tuning } from '../../core/model/types';
import { computeMeasureRhythmGeometry } from './beamSegments';
import type { Palette } from './palette';

const FRET_FONT_SIZE = 13;
const DIGIT_WIDTH_PX = 7.5;
/** Knockout base height (owner report: "the background around each
 *  of the fret numbers is a little too much... reduced the padding in
 *  the box"). 15 was a FIXED height — at print spacing (13.0px at the
 *  readability-floor solve; was 11.45px unit-scaled) or sub-1 zoom the
 *  stack neighbours' knockouts overlapped. Now a base plus a
 *  unit-scaled cap: min(BASE, lineSpacing − GAP) keeps a gap between
 *  stacked knockouts at every scale. */
const KNOCKOUT_HEIGHT_BASE_PX = 12;
/** The cap's TWO jobs (owner crowding report, round 2): keep >= 1px
 *  between stacked knockouts, and still COVER the digit ink — cap
 *  height is ~CAP_HEIGHT_RATIO x font, so at print spacing the cap
 *  must be spacing - 1 (not - 3) or the ink pokes past its own
 *  knockout into the stem stub between stacked lines. */
const KNOCKOUT_GAP_PX = 1;

/** The digit cap-height ratio now lives in core/layout/metrics.ts —
 *  the print lane's line-spacing floor (PRINT_MIN_LINE_SPACING_PX)
 *  derives from the SAME constant (single source, readability-floor
 *  lane). Re-exported so the knockout pins keep their import site. */
export { CAP_HEIGHT_RATIO } from '../../core/layout/metrics';

/** Bottom padding for the knockout box (owner requests: "let's add
 *  some bottom padding to the note boxes as well, maybe 1px or 2px",
 *  then "there needs to be another pixel or two of bottom padding I
 *  think" — max 4 total). ROOM-AWARE: the stack-neighbour gap budget
 *  is spacing − height; the pad eats into it, so the pad is
 *  min(4, remaining gap − 1) clamped at 0 — full at screen spacing,
 *  auto-zero where the gap budget is already spent (print spacing),
 *  so boxes never overlap at any scale. */
export const KNOCKOUT_BOTTOM_PAD_MAX_PX = 4;

/** Pure pad rule (unit-pinned): the remaining gap after the box,
 *  minus the 1px stack-neighbour floor. */
export function knockoutPadPx(lineSpacing: number, height: number): number {
  return Math.max(
    0,
    Math.min(KNOCKOUT_BOTTOM_PAD_MAX_PX, lineSpacing - height - 1),
  );
}

/** Pure height rule (unit-pinned in SystemView-geometry tests): the
 *  stack-neighbour gap is the cap's whole job. */
export function knockoutHeightPx(lineSpacing: number): number {
  return Math.min(KNOCKOUT_HEIGHT_BASE_PX, lineSpacing - KNOCKOUT_GAP_PX);
}

/** The fret-label collision box (print-letter lane — owner spec,
 *  RECORDED posture; see the solver's PRINT_MIN_SLOT_TO_FONT_RATIO
 *  doc in printPagination.ts for the unit-side bound).
 *
 * THE POSTURE — "slot-condense with isolated-label relief":
 *  - the label stays CENTERED ON ITS TICK (the grid contract: stems,
 *    ruler ticks and digits share one comb — never repositioned);
 *  - the digit-width estimate RIDES THE FONT IN FORCE (DIGIT_WIDTH_PX
 *    is calibrated at FRET_FONT_SIZE: screen font 13 → 7.5px/digit,
 *    the floor font 12.5 → 7.21px/digit);
 *  - the room a label may claim = its slot, PLUS one slot of relief
 *    per side when BOTH adjacent ticks are empty (an isolated label;
 *    the relief reaches one cell — a deeper run of empty cells is not
 *    chased. Recorded bound, stated ALGEBRAICALLY (the concrete
 *    post-fold numbers live in fretLabelBox.test.ts pins — hand-
 *    copied decimals went stale at the reservation fold, review
 *    round): with slot S, floor font F and digit width d = 7.5px, a
 *    two-digit ink is 2 × (12.5/13) × 7.5 ≈ 14.42px (digit width
 *    scales linearly from the 7.5px calibration at font 13; review
 *    round 2 re-derived after the floor moved to 7.5pt); the
 *    neighbour-of-
 *    neighbour's tick sits two slots (2S) out, so TICK-TO-INK is
 *    2S − ink/2 and INK-TO-INK is 2S − ink, each extra character on
 *    their tick eating another d/2 off the ink-to-ink figure (half a digit width — labels are CENTERED on their ticks: an extra character widens their ink by d but moves the facing edge by d/2; review round caught the d version). The
 *    relief is a ROOM bound, never an ink-clearance guarantee: the
 *    pairwise touching bound below is the only hard no-overlap
 *    promise —
 *    review round 076e24f item 3 corrected the vague "≥10px clear"
 *    overclaim, which held tick-to-ink only);
 *  - ANY occupied neighbour bounds the ink to the slot itself (the
 *    pairwise touching bound: two equally-wide neighbours meet at the
 *    tick midpoint with ZERO gap — no overlap, no erasure);
 *  - ink wider than the room CONDENSES via textLength
 *    (spacingAndGlyphs) — "engravers condense" (owner spec's own
 *    parenthetical). At the solved 4/4 unit a two-digit label
 *    condenses ~17% (post-fold, pinned); the solver's floor ratio keeps the candidate
 *    path's worst-case condense at ~42% — the 2-per-line FALLBACK
 *    (absurd densities, 12/4 and beyond) takes the fit unit anyway
 *    and runs past 42%: the owner's 8pt floor beats the condense
 *    preference there (see printPagination.ts);
 *  - the knockout rect hugs the RENDERED extent (full ink + 4px
 *    padding — 2px per side, owner: "reduce the left-right padding
 *    by 1px"; the condensed room when it does not —
 *    CLAMPED to the room itself whenever ANY neighbour is occupied:
 *    review round 076e24f item 2 chose the clamp over recording the
 *    bleed — the old uniform room+2 cap sat ~1px past the slot edge
 *    per side when condensed, and paint order can shave ~1px of the
 *    predecessor's ink box. Isolated labels keep the +2: their relief
 *    zone is empty by definition, so the hair of bleed lands on
 *    empty ticks) — a knockout wider than its room would erase the
 *    neighbour's ink, the very failure the posture exists to prevent.
 *
 * The slot bound applies ONLY when the print lane's text font is in
 * force (screen passes no font override → the base formula — the
 * pre-lane geometry MINUS the owner's 1px-per-side padding
 * reduction; the screen layout was touched by owner request,
 * reviewed).
 */
export function resolveFretLabelBox({
  labelChars,
  fontPx,
  slotWidthPx,
  leftNeighborOccupied,
  rightNeighborOccupied,
}: {
  /** Rendered label length (fret number or dead-note "X" + technique
   *  decoration characters — monospace, every character costs one
   *  digit width). */
  readonly labelChars: number;
  /** The text font in force (floor-clamped in print). */
  readonly fontPx: number;
  /** The slot pitch — undefined on screen (the base posture: no slot
   *  bound, the base formula). */
  readonly slotWidthPx?: number;
  /** Whether an adjacent tick carries an onset (measure-edge sides
   *  count as occupied — MeasureNotes' recorded conservatism). */
  readonly leftNeighborOccupied: boolean;
  readonly rightNeighborOccupied: boolean;
}): {
  readonly digitWidthPx: number;
  readonly inkWidthPx: number;
  readonly roomPx: number;
  readonly condensed: boolean;
  /** The textLength target when condensed; undefined otherwise. */
  readonly textLengthPx: number | undefined;
  readonly knockoutWidthPx: number;
} {
  const digitWidthPx = (DIGIT_WIDTH_PX * fontPx) / FRET_FONT_SIZE;
  const inkWidthPx = labelChars * digitWidthPx;
  if (slotWidthPx === undefined) {
    // Screen posture — the base formula, to the pixel (post the
    // owner's 1px-per-side padding reduction).
    return {
      digitWidthPx,
      inkWidthPx,
      roomPx: Number.POSITIVE_INFINITY,
      condensed: false,
      textLengthPx: undefined,
      knockoutWidthPx: inkWidthPx + 4,
    };
  }
  const isolated = !leftNeighborOccupied && !rightNeighborOccupied;
  const roomPx = isolated ? slotWidthPx * 2 : slotWidthPx;
  const condensed = inkWidthPx > roomPx;
  // The knockout cap (review round 076e24f item 2 — CLAMP chosen
  // over recording the bleed): an occupied neighbour bounds the cap
  // to the room itself; the old uniform room+2 let the knockout sit
  // ~1px past the slot edge per side when condensed (paint order can
  // shave ~1px of the predecessor's ink box). Isolated labels keep
  // the +2 — their relief zone is empty by definition.
  const knockoutCapPx = isolated ? roomPx + 2 : roomPx;
  return {
    digitWidthPx,
    inkWidthPx,
    roomPx,
    condensed,
    textLengthPx: condensed ? roomPx : undefined,
    knockoutWidthPx: Math.min(inkWidthPx + 4, knockoutCapPx),
  };
}

/** Whether an onset OTHER than the note's own sits within one slot on
 *  the given side — the collision posture's neighbour test. The
 *  adjacent TICK's onset counts, plus any FRACTIONAL onset inside the
 *  adjacent cell (a label landing between ticks collides harder than
 *  one on a tick). Chord members share the run's startSlot and never
 *  count as neighbours. */
function neighborOnsetOccupied(
  notes: readonly LaidOutNote[],
  startSlot: number,
  side: 'left' | 'right',
): boolean {
  return notes.some((other) => {
    const onset = other.startSlot;
    if (onset === startSlot) {
      return false;
    }
    return side === 'right'
      ? onset > startSlot && onset <= startSlot + 1
      : onset >= startSlot - 1 && onset < startSlot;
  });
}

/** Line spacing derived from the system geometry (the layout is the
 *  single source of truth — the renderer never re-derives metrics). */
function lineSpacing(layout: LaidOutDocument, system: LaidOutSystem): number {
  return (
    (system.staffBottomY - system.staffTopY) /
    Math.max(1, layout.stringLines.length - 1)
  );
}

/**
 * The MIDDLE STRING LINE's y — the anchor the whole/half rest bars
 * hang from / sit on (owner v4 report, verbatim: "a whole note rest
 * should be below the middle string line and a 1/2 note rest should
 * be above the middle string line. I think the alignment is off on
 * those two."). Derived from the system's string lines:
 *  - odd line counts have an EXACT middle line (index (n−1)/2);
 *  - even counts have two middle lines and no exact middle, so the
 *    RECORDED choice is the LOWER of the two (y-down: index n/2) —
 *    the bar pair then straddles a REAL string line exactly as on a
 *    5-line staff, where the middle line IS the exact middle. The
 *    staff center (what the rest's stored y carries) was the v3
 *    anchor and is the posture the owner reported: both bars float
 *    in the middle space instead of meeting on a line.
 * For odd counts this equals (staffTopY + staffBottomY) / 2; the
 * header's time-signature knockout rides the same y via this helper
 * (single source — the formula is never duplicated).
 *
 * Recorded corner (hit model, duration-agnostic): the row band
 * (±spacing/2 around the rest's stored y = the staff center) does
 * not move with the bars, so at even line counts one bar's ink sits
 * a half-space off the band's center row — the same looseness class
 * as the tall glyphs' ink extremes today (the band hugs the ROW, not
 * the ink); selection rides the row band, keyboard walks and the
 * menu, all unchanged.
 */
function middleStringLineY(
  layout: LaidOutDocument,
  system: LaidOutSystem,
): number {
  // Single-source index rule lives in core/layout/strings (review
  // round: the e2e mirrored the formula; both ride the helper now).
  // Hit-band corner disclosure (review round): the duration-agnostic
  // hit row band hugs the STORED row, not the bar ink — a click on a
  // bar's ink is rescued by the covering-CELL path (column identity),
  // which is why selection still lands under the bars.
  const middleLineIndex = middleStringLineIndex(layout.stringLines.length);
  return system.staffTopY + middleLineIndex * lineSpacing(layout, system);
}

function tuningLetter(tuning: Tuning, stringIndex: number): string {
  const name = tuning.names?.[stringIndex];
  if (name !== undefined && name !== '') {
    return name;
  }
  return midiToNoteName(tuning.strings[stringIndex]);
}

/** Chord symbol layer (P3.3; FR-11.1 + FR-12.7.3): paints the layout's
 *  placed chords — text centered over each beat position inside the
 *  reserved chord band (between the ruler strip and the technique
 *  band). The `data-chord` identifier addresses the event for the
 *  entry UX (edit/remove targeting). */
function ChordLayer({
  system,
  palette,
  textFontPx,
}: {
  system: LaidOutSystem;
  palette: Palette;
  /** The print lane's floored notation text size (owner spec) —
   *  undefined = the base 11px symbol size (screen). */
  textFontPx?: number;
}) {
  if (system.chords.length === 0) {
    return null;
  }
  return (
    <g class="chords">
      {system.chords.map((chord) => (
        <text
          key={chord.chordId}
          data-chord={chord.chordId}
          x={chord.centerX}
          y={system.chordBandY + CHORD_BAND_HEIGHT_PX / 2}
          fontSize={textFontPx ?? 11}
          fontWeight="bold"
          fill={palette.accent}
          textAnchor="middle"
          dominantBaseline="central"
          fontFamily="ui-monospace, monospace"
        >
          {chord.symbol}
        </text>
      ))}
    </g>
  );
}

/** Repeat bar-line glyph layer (P5.11; 06 §P5.11 — repeating
 *  sections). Paints the layout's placed repeat glyphs: a thin-thick
 *  double bar (the same stroke pair the song-end bar uses — the
 *  boundary's plain stroke is suppressed by the layout, so the edge
 *  never carries two bars) plus the two-dot stack facing INTO the
 *  repeated passage (start: right of the thick line; end: left of the
 *  thin line). The END glyph prints the pass count as a digit above
 *  the barline for counts other than the implicit default 2 — a count
 *  digit beats doubling the barline pair, which would read as two
 *  separate regions (TablEdit convention; recorded judgment call).
 *  The `data-repeat-*` attributes are the e2e pin's addressing hook. */
function RepeatBarLayer({
  system,
  palette,
}: {
  system: LaidOutSystem;
  palette: Palette;
}) {
  if (system.repeatBarLines.length === 0) {
    return null;
  }
  const staffCenterY = (system.staffTopY + system.staffBottomY) / 2;
  const dotSpread =
    (system.staffBottomY - system.staffTopY) * REPEAT_DOT_SPREAD_RATIO;
  return (
    <g class="repeat-barlines">
      {system.repeatBarLines.map((glyph, i) => {
        const thickLineX = glyph.x + DOUBLE_BAR_THICK_LINE_OFFSET_PX;
        const dotX =
          glyph.kind === 'start'
            ? thickLineX + REPEAT_DOT_GAP_PX
            : glyph.x - REPEAT_DOT_GAP_PX;
        // The implicit default (2) prints no digit — the numberless
        // glyph IS the standard repeat; any other count states itself.
        const countLabel =
          glyph.kind === 'end' && glyph.count !== undefined && glyph.count !== 2
            ? String(glyph.count)
            : null;
        return (
          <g
            key={i}
            data-testid="repeat-barline"
            data-repeat-kind={glyph.kind}
            data-repeat-measure={glyph.measureIndex}
            data-repeat-count={glyph.count ?? undefined}
          >
            <line
              x1={glyph.x}
              y1={system.staffTopY}
              x2={glyph.x}
              y2={system.staffBottomY}
              stroke={palette.line}
              strokeWidth={1.5}
            />
            <line
              x1={thickLineX}
              y1={system.staffTopY}
              x2={thickLineX}
              y2={system.staffBottomY}
              stroke={palette.line}
              strokeWidth={4}
            />
            <circle
              cx={dotX}
              cy={staffCenterY - dotSpread}
              r={REPEAT_DOT_RADIUS_PX}
              fill={palette.line}
            />
            <circle
              cx={dotX}
              cy={staffCenterY + dotSpread}
              r={REPEAT_DOT_RADIUS_PX}
              fill={palette.line}
            />
            {countLabel !== null ? (
              <text
                x={glyph.x + DOUBLE_BAR_THICK_LINE_OFFSET_PX / 2}
                y={system.staffTopY - REPEAT_COUNT_Y_OFFSET_PX}
                fontSize={REPEAT_COUNT_FONT_SIZE_PX}
                fill={palette.line}
                textAnchor="middle"
              >
                {countLabel}
              </text>
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

/** Text-section layer (P5.12; 06 §P5.12 — text sections in the app).
 *  Paints the layout's placed text rows in the reserved band above
 *  the chord band: SMALL ITALIC in the palette's muted color (the
 *  P5.12 brief — annotation chrome, not notation), left-anchored at
 *  the row's x. ROW MODEL (owner ruling, §22f — verbatim: "each text
 *  line is on its on row... in tabledit these all get the same
 *  vertical row unless a text line is entered has a linebreak within
 *  it."): every section on a system shares the band's row 0 at its own
 *  x (the layout supplies the y — row 0, plus one row per '\n'
 *  segment, stacking downward); the renderer adds NO row math of its
 *  own. SAME-X SECTIONS OVERLAP AS PLACED — recorded decision (owner
 *  ruling, §22f): the placement is the owner's, TablEdit's too, so
 *  there is deliberately NO auto-nudge (later document order paints
 *  on top). The band exists ONLY where lines anchor (the layout
 *  reserves nothing on a textless system — no clutter). The
 *  `data-text-line` id (`t<sectionIndex>l<lineIndex>`) addresses the
 *  line for the editor's click fast path; the transparent hit rect
 *  (interactive mode only — the measure-hit precedent) gives the line
 *  a stable click surface, the glyph itself stays pointer-transparent. */
function TextLayer({
  system,
  palette,
  interactive,
  textFontPx,
}: {
  system: LaidOutSystem;
  palette: Palette;
  interactive: boolean;
  /** The print lane's floored notation text size (owner spec) —
   *  undefined = TEXT_FONT_SIZE_PX (screen). The band geometry is
   *  the layout's (TEXT_LINE_HEIGHT_PX rows) and does not ride the
   *  font — recorded: a 12.5px glyph fits the 14px row. */
  textFontPx?: number;
}) {
  if (system.textLines.length === 0) {
    return null;
  }
  return (
    <g class="text-lines">
      {system.textLines.map((line) => (
        // The `data-text-line` id carries the section + line indices
        // (t<sectionIndex>l<lineIndex>) — the click fast path parses
        // it; bare index attributes were written and never read
        // (review-round nit — dropped).
        <g key={line.textId} data-text-line={line.textId}>
          {interactive ? (
            <rect
              class="text-hit"
              data-text-hit={line.textId}
              x={line.x - 2}
              y={line.y - TEXT_LINE_HEIGHT_PX / 2}
              width={line.widthPx + 4}
              height={TEXT_LINE_HEIGHT_PX}
              fill="transparent"
              style={{ pointerEvents: 'all' }}
            />
          ) : null}
          <text
            x={line.x}
            y={line.y}
            fontSize={textFontPx ?? TEXT_FONT_SIZE_PX}
            fontStyle="italic"
            fill={palette.muted}
            textAnchor="start"
            dominantBaseline="central"
            style={{ pointerEvents: 'none' }}
          >
            {line.text}
          </text>
        </g>
      ))}
    </g>
  );
}

function StringLines({
  system,
  layout,
  palette,
}: {
  system: LaidOutSystem;
  layout: LaidOutDocument;
  palette: Palette;
}) {
  const lastMeasure = system.measures[system.measures.length - 1];
  // The staff lines start LEFT of the grid (owner review, final: the
  // gutter keeps its staff lines "to be consistent with other apps" —
  // the time signature sits on the staff head, knocked out of the
  // lines). The stray-rectangle artifact the owner reported twice
  // came from the course brackets crossing the gutter with the lines;
  // the brackets are withdrawn, so the gutter lines are safe.
  // The line END runs past the song-end double bar so BOTH closing
  // bars sit on the lines (owner review).
  const x1 = HEADER_LINE_START_PX;
  // The line end stops exactly at the thick bar's OUTER edge (offset +
  // half stroke — no slack): owner review caught the extent reserve's
  // +1 jutting 1px past the closing bar.
  const x2 =
    lastMeasure.x +
    lastMeasure.width +
    DOUBLE_BAR_THICK_LINE_OFFSET_PX +
    DOUBLE_BAR_THICK_LINE_HALF_STROKE_PX;
  const spacing = lineSpacing(layout, system);

  return (
    <g class="string-lines">
      {layout.stringLines.map((line, lineIndex) => (
        <line
          key={lineIndex}
          /* Stable identifier (the data-note precedent): the per-track
             string-line count is the e2e's "renders with its own
             tuning/courses/drone" assertion (P3.4). */
          data-string-line={lineIndex}
          data-drone={line.isDrone ? 'true' : undefined}
          x1={x1}
          y1={system.staffTopY + lineIndex * spacing}
          x2={x2}
          y2={system.staffTopY + lineIndex * spacing}
          stroke={palette.line}
          strokeWidth={line.isDrone ? 1.6 : 1}
        />
      ))}
      {/* Course brackets (FR-8.2.1) sit AT the staff's left edge —
          touching where the string lines start — so they read as the
          staff head's bracket group. Owner review: drawn 6px further
          left they floated in the header gutter between the tuning
          letters and the time signature as stray broken lines. */}
    </g>
  );
}

function HeaderInfo({
  system,
  layout,
  tuning,
  palette,
  capoFret,
}: {
  system: LaidOutSystem;
  layout: LaidOutDocument;
  tuning: Tuning;
  palette: Palette;
  /** FR-8.1.4 (P3.6): the track's capo, for the measure-1 annotation
   *  (the P0.2f convention, notes §11: as-written frets + annotation).
   *  null/undefined/0 = no annotation (0 IS no capo — TEF's field
   *  convention). */
  capoFret?: number | null;
}) {
  // FR-12.7.2: only the first system carries tuning letters + the time
  // signature; wrapped systems omit both.
  if (!system.isOpening) {
    return null;
  }
  const timeSignature = layout.measureTimeSignatures[0];
  // The time signature sits ON the staff head (mockup convention),
  // knocked out of the lines, bold in the text color.
  const centerX = (HEADER_LINE_START_PX + HEADER_WIDTH_PX) / 2;
  // Same middle-line y the rest bars anchor to (single source).
  const staffMiddleY = middleStringLineY(layout, system);
  const spacing = lineSpacing(layout, system);
  return (
    <g class="header-info">
      {layout.stringLines.map((line, lineIndex) => (
        <text
          key={lineIndex}
          x={4}
          y={system.staffTopY + lineIndex * spacing}
          fontSize={11}
          fill={palette.text}
          dominantBaseline="central"
          textAnchor="start"
        >
          {`-${tuningLetter(tuning, line.stringIndex)}`}
        </text>
      ))}
      {/* Traditional time signature (owner review): LARGER and SERIF
          so it reads as notation chrome, not as fret numbers (the
          13px monospace digits it used to mirror were confusable
          with notes). The knockout still clears the staff lines. */}
      <rect
        x={centerX - 12}
        y={staffMiddleY - 23}
        width={24}
        height={46}
        fill={palette.background}
      />
      <text
        x={centerX}
        y={staffMiddleY - 10}
        fontSize={20}
        fontWeight="bold"
        fill={palette.text}
        fontFamily="Georgia, 'Times New Roman', serif"
        dominantBaseline="central"
        textAnchor="middle"
      >
        {timeSignature.numerator}
      </text>
      <text
        x={centerX}
        y={staffMiddleY + 10}
        fontSize={20}
        fontWeight="bold"
        fill={palette.text}
        fontFamily="Georgia, 'Times New Roman', serif"
        dominantBaseline="central"
        textAnchor="middle"
      >
        {timeSignature.denominator}
      </text>
      {/* FR-8.1.4 measure-1 annotation (P0.2f convention, notes §11):
        TablEdit annotates the capo above the string tunings — this
        lands in the header column above the top string line (the
        technique band's header-column half is free: technique glyphs
        sit at measure x, never in the gutter). Fret numbers stay
        AS WRITTEN — the annotation is the only capo footprint on the
        score. */}
      {capoFret !== undefined && capoFret !== null && capoFret > 0 ? (
        <text
          x={8}
          y={system.staffTopY - 6}
          fontSize={9}
          fill={palette.muted}
          textAnchor="start"
          data-testid="capo-annotation"
        >
          Capo {capoFret}
        </text>
      ) : null}
    </g>
  );
}

function dotCircles(
  note: LaidOutNote,
  startX: number,
  y: number,
  palette: Palette,
) {
  return Array.from({ length: note.note.duration.dots }, (_, i) => (
    <circle key={i} cx={startX + i * 5} cy={y} r={1.7} fill={palette.glyph} />
  ));
}

/** Technique text item (ratio label, h/p/s letter, P.M. marker) —
 *  shared painter for the plan's TechniqueText entries. */
function TechniqueTextItem({
  text,
  palette,
  anchor = 'middle',
  knockOut = false,
}: {
  readonly text: TechniqueText;
  readonly palette: Palette;
  /** 'start' for the bend/release ratio labels (they sit beside the
   *  stroke); 'middle' for letters and markers. */
  readonly anchor?: 'start' | 'middle';
  /** Background knockout behind the text (link letters can land on a
   *  string line on cross-string joins; elsewhere the knockout is
   *  invisible — score paper on score paper). */
  readonly knockOut?: boolean;
}) {
  const width = text.text.length * DIGIT_WIDTH_PX + 4;
  return (
    <>
      {knockOut ? (
        <rect
          x={text.x - (anchor === 'middle' ? width / 2 : 0)}
          y={text.y - 8}
          width={width}
          height={11}
          fill={palette.background}
        />
      ) : null}
      <text
        x={text.x}
        y={text.y}
        fontSize={text.fontSize}
        fontWeight={text.bold ? 'bold' : undefined}
        fill={palette.muted}
        textAnchor={anchor}
        // Same family as the fret numbers: the knockout width above
        // is a per-character monospace advance — the assumption only
        // holds when the text actually renders monospace.
        fontFamily="ui-monospace, monospace"
      >
        {text.text}
      </text>
    </>
  );
}

/** Technique glyph layer (P3.2, FR-12.6): paints the pure plans from
 *  core/layout/techniques.ts. Painted AFTER ties (technique marks own
 *  the space above the staff; the band is reserved by the layout).
 *  The BRUSH mark never reaches this layer — it paints BEHIND the
 *  note glyphs (BrushMarkLayer), so the split happens in MeasureNotes. */
function TechniqueLayer({
  glyphs,
  palette,
}: {
  glyphs: readonly TechniqueGlyph[];
  palette: Palette;
}) {
  return (
    <g class="techniques" aria-hidden="true">
      {glyphs.map((glyph) => {
        const key = `${glyph.kind}-${glyph.noteIndex}`;
        switch (glyph.kind) {
          case 'brush':
            // Unreachable by construction (MeasureNotes splits the
            // brush glyphs out for BrushMarkLayer) — the case keeps
            // the switch honest against the union instead of
            // silently dropping a future glyph kind.
            return null;
          case 'bend':
          case 'bend-release':
            // Both share one painter: a THIN slightly-curved line
            // beside the digit + optional §11 ratio label (owner
            // review: no arrow head — standard-notation bend
            // vocabulary; the curve bulges right of the chord).
            return (
              <g
                key={key}
                class="technique"
                data-technique={glyph.kind}
                data-note-index={glyph.noteIndex}
              >
                {/* Owner review: the curve STARTS vertical (2px above
                    the fret digit) and BENDS TO THE RIGHT — control
                    point under the start, endpoint at the reach. */}
                <path
                  d={`M ${glyph.x} ${glyph.strokeFromY} Q ${glyph.x} ${
                    glyph.strokeToY
                  } ${glyph.strokeX} ${glyph.strokeToY}`}
                  fill="none"
                  stroke={palette.glyph}
                  strokeWidth={1}
                />
                {glyph.label !== undefined ? (
                  <TechniqueTextItem
                    text={glyph.label}
                    palette={palette}
                    anchor="start"
                  />
                ) : null}
              </g>
            );
          case 'tremolo-bar':
            return (
              <g
                key={key}
                class="technique"
                data-technique="tremolo-bar"
                data-note-index={glyph.noteIndex}
              >
                <line
                  x1={glyph.x}
                  y1={glyph.strokeFromY}
                  x2={glyph.x}
                  y2={glyph.strokeToY}
                  stroke={palette.glyph}
                  strokeWidth={1.5}
                />
                <path
                  d={arrowHeadPath(
                    glyph.topArrow.x,
                    glyph.topArrow.y,
                    glyph.topArrow.angle,
                    glyph.topArrow.length,
                    glyph.topArrow.halfWidth,
                  )}
                  fill={palette.glyph}
                />
                <path
                  d={arrowHeadPath(
                    glyph.bottomArrow.x,
                    glyph.bottomArrow.y,
                    glyph.bottomArrow.angle,
                    glyph.bottomArrow.length,
                    glyph.bottomArrow.halfWidth,
                  )}
                  fill={palette.glyph}
                />
              </g>
            );
          case 'band-marker':
            // P5.9: one painter for the whole band-marker family
            // (P.M./S/T/trem.) — the geometry is one plan shape, the
            // technique discriminates the text. The data-technique
            // attribute keeps the per-technique identity the e2e pins
            // address.
            return (
              <g
                key={key}
                class="technique"
                data-technique={glyph.technique}
                data-note-index={glyph.noteIndex}
              >
                <TechniqueTextItem text={glyph.marker} palette={palette} />
              </g>
            );
          case 'staccato':
            // P5.9: the dot above the fret digit (standard staccato
            // placement — adjacent to the note, not in the far band).
            return (
              <g
                key={key}
                class="technique"
                data-technique="staccato"
                data-note-index={glyph.noteIndex}
              >
                <circle
                  cx={glyph.x}
                  cy={glyph.y}
                  r={glyph.radius}
                  fill={palette.glyph}
                />
              </g>
            );
          case 'let-ring':
            // P5.9: the resonance "o" above the fret digit — knocked
            // out like the link letters (it rides the string-line
            // zone).
            return (
              <g
                key={key}
                class="technique"
                data-technique="let-ring"
                data-note-index={glyph.noteIndex}
              >
                <TechniqueTextItem
                  text={glyph.marker}
                  palette={palette}
                  knockOut
                />
              </g>
            );
          case 'link':
            return (
              <g
                key={key}
                class="technique"
                data-technique={glyph.technique}
                data-note-index={glyph.noteIndex}
              >
                {glyph.from !== null ? (
                  glyph.technique === 'slide' ? (
                    <line
                      x1={glyph.from.x}
                      y1={glyph.from.y}
                      x2={glyph.to.x}
                      y2={glyph.to.y}
                      stroke={palette.glyph}
                      strokeWidth={1.5}
                    />
                  ) : (
                    <path
                      d={linkArcPath(glyph.from, glyph.to)}
                      fill="none"
                      stroke={palette.glyph}
                      strokeWidth={1.5}
                    />
                  )
                ) : null}
                {glyph.arrow !== null ? (
                  <path
                    d={arrowHeadPath(
                      glyph.arrow.x,
                      glyph.arrow.y,
                      glyph.arrow.angle,
                      glyph.arrow.length,
                      glyph.arrow.halfWidth,
                    )}
                    fill={palette.glyph}
                  />
                ) : null}
                <TechniqueTextItem
                  text={glyph.letter}
                  palette={palette}
                  knockOut={glyph.letterKnockout}
                />
              </g>
            );
        }
      })}
    </g>
  );
}

/** Brush/strum mark layer (FR-12.6.8 — owner oracle: "drawing across
 *  the strings makes sense", shape "a straight arrow going straight
 *  up"): the up-arrow strokes from the layout's brush glyph plans.
 *  PAINTED FIRST in the measure — BEHIND stems, note glyphs, ties
 *  and the technique layer (recorded decision): the digits' opaque
 *  knockouts win the z-order wherever the arrow crosses a fret
 *  number, so the mark reads as passing
 *  BEHIND the chord and no digit is ever obscured. Pointer-transparent
 *  like the other rhythm/technique decorations (canvas targeting is
 *  geometric — interaction.ts — never DOM-hit). */
function BrushMarkLayer({
  glyphs,
  palette,
}: {
  glyphs: readonly BrushGlyph[];
  palette: Palette;
}) {
  if (glyphs.length === 0) {
    return null;
  }
  return (
    <g class="brush-marks" aria-hidden="true">
      {glyphs.map((glyph) => (
        <g
          key={`brush-${glyph.noteIndex}`}
          class="technique"
          data-technique="brush"
          data-note-index={glyph.noteIndex}
          style={{ pointerEvents: 'none' }}
        >
          <path
            d={brushArrowPath(glyph.x, glyph.strokeFromY, glyph.strokeToY)}
            fill="none"
            stroke={palette.glyph}
            strokeWidth={BRUSH_STROKE_WIDTH_PX}
          />
        </g>
      ))}
    </g>
  );
}

function NoteGlyph({
  note,
  noteIndex,
  measureIndex,
  palette,
  selected,
  unitPx,
  restAnchorY,
  textFontPx,
  slotWidthPx,
  leftNeighborOccupied,
  rightNeighborOccupied,
  knockoutHeightPx,
  knockoutPadPx,
}: {
  note: LaidOutNote;
  /** Position of this note within its measure's laid-out note list. */
  noteIndex: number;
  measureIndex: number;
  palette: Palette;
  /** P1.6 (FR-12.8): selection highlight behind the glyph. */
  selected: boolean;
  /** The staff/line-spacing unit (one unit == one staff space): the
   *  rest family's scale source (owner feedback lane — the v1
   *  unit=16 constant against a 20px spacing is closed, 06 ledger). */
  unitPx: number;
  /** The middle string line's y (owner v4 report): the whole/half
   *  bars anchor to it (whole hangs below / half sits above); the
   *  rest's stored y (the staff center) is wrong for them — v3
   *  passed note.y as centerY and left both bars floating in the
   *  middle space. Undefined for note glyphs (they ride note.y). */
  restAnchorY?: number;
  /** The print lane's floored notation text size (owner spec: fret
   *  digits ≥ 8pt paper). Undefined = the base FRET_FONT_SIZE —
   *  screen geometry untouched. Its PRESENCE is also the posture
   *  gate: the slot-bound condense applies to the print lane only. */
  textFontPx?: number;
  /** The measure's slot pitch (the posture's room unit). */
  slotWidthPx?: number;
  /** Collision-posture neighbour flags (MeasureNotes computes them;
   *  measure-edge sides count as occupied — recorded conservatism). */
  leftNeighborOccupied: boolean;
  rightNeighborOccupied: boolean;
  /** Unit-scaled knockout height (owner report lane): min(base,
   *  lineSpacing − gap) — stacked knockouts keep a gap at every
   *  scale (print spacing and sub-1 zoom included). MeasureNotes
   *  computes it per system. */
  knockoutHeightPx: number;
  /** Room-aware bottom padding (owner request) — see knockoutPadPx. */
  knockoutPadPx: number;
}) {
  // Stable per-note identifier for P1.6 mouse editing (P1 review
  // item 5): hit targets address notes as `m<measureIndex>n<noteIndex>`
  // — don't make chunk 3 retrofit identifiers onto the glyphs.
  const noteId = `m${measureIndex}n${noteIndex}`;
  if (note.isRest) {
    // OWNER BUG REPORT (specs/screenshots/rest_error.png, verbatim:
    // "I don't think the highlight bar is needed for a rest."): a
    // selected rest draws NO selection chrome — the span-wide
    // note-highlight band over the rest's covered timing is GONE
    // (every body family, bar and centered alike). data-selected
    // stays on the group as the STATE marker (the pins and the
    // menu gates read selection through the store, not this rect).
    // ONSET alignment (owner feedback): the rest rides the tick column
    // its note stems ride — layoutTrack's note.x — NOT the covered
    // span's centerX, so a decomposition run reads left-to-right like
    // notes. The glyph's ink centers on that column; the dot rides the
    // glyph's right reach (paths owns the ink width, never re-derived).
    // V4 ANCHOR (owner report): the bars hang/sit on the MIDDLE STRING
    // LINE (restAnchorY, derived by the caller from the staff's string
    // lines), not on the stored staff-center y — the v3 anchor left
    // both bars floating in the middle space.
    const unit = unitPx;
    const base = note.note.duration.base;
    const isBar = base === 'whole' || base === 'half';
    const glyphY = isBar && restAnchorY !== undefined ? restAnchorY : note.y;
    // The dot rides the BAR's own center (a bar dot at the staff center
    // would float off the bar); the centered family keeps its v3 ride.
    const dotY = isBar
      ? glyphY +
        (base === 'whole' ? 1 : -1) *
          ((unit * REST_GLYPH_METRICS.barHeightU) / 2)
      : note.y - 3;
    return (
      <g class="rest" data-note={noteId} data-selected={selected || undefined}>
        <path
          d={restGlyphPath(note.note.duration, note.x, glyphY, unit)}
          fill={palette.glyph}
        />
        {dotCircles(
          note,
          note.x + unit * restGlyphDotOffsetU(note.note.duration),
          dotY,
          palette,
        )}
      </g>
    );
  }
  const decoration = fretLabelDecoration(note.note.effect);
  const decorationText = `${decoration?.prefix ?? ''}${decoration?.suffix ?? ''}`;
  // P5.9: the dead-note "X" notehead REPLACES the fret digit (the
  // universal tab dead/muted convention — techniques.ts module doc).
  const label = fretLabelOverride(note.note.effect) ?? String(note.note.fret);
  const fontPx = textFontPx ?? FRET_FONT_SIZE;
  const box = resolveFretLabelBox({
    labelChars: label.length + decorationText.length,
    fontPx,
    // The slot bound is the PRINT lane's posture — screen (no font
    // override) keeps the base formula to the pixel.
    slotWidthPx: textFontPx !== undefined ? slotWidthPx : undefined,
    leftNeighborOccupied,
    rightNeighborOccupied,
  });
  const width = box.knockoutWidthPx;
  // ONSET convention (mockup + owner review): the fret number and its
  // stem sit ON the note's onset — the ruler tick that starts its
  // timing cell — so the number begins the timing pattern instead of
  // floating at the cell's centre. The highlight hugs the glyph.
  const glyphX = note.x;
  const highlight = selected ? (
    <rect
      class="note-highlight"
      x={glyphX - width / 2 - 2}
      y={note.y - 9}
      width={width + 4}
      height={18}
      rx={3}
      fill={palette.selection}
      opacity={0.4}
    />
  ) : null;
  return (
    <g class="note" data-note={noteId} data-selected={selected || undefined}>
      {highlight}
      {/* Knockout: the string line must not strike through the digit. */}
      <rect
        class="note-knockout"
        x={glyphX - width / 2}
        y={note.y - knockoutHeightPx / 2}
        width={width}
        height={knockoutHeightPx + knockoutPadPx}
        fill={palette.background}
      />
      <text
        x={glyphX}
        y={note.y}
        fontSize={fontPx}
        fill={palette.glyph}
        dominantBaseline="central"
        textAnchor="middle"
        fontFamily="ui-monospace, monospace"
        // The condense posture (print lane only): a label wider than
        // its room renders at the room's width — engraver condensing,
        // the owner spec's parenthetical. Screen never condenses (the
        // slot bound does not apply) → textLength stays undefined.
        textLength={box.textLengthPx}
        lengthAdjust={box.condensed ? 'spacingAndGlyphs' : undefined}
      >
        {`${decoration?.prefix ?? ''}${label}${decoration?.suffix ?? ''}`}
      </text>
      {dotCircles(note, glyphX + width / 2 + 4, note.y - 4, palette)}
      {note.note.duration.triplet ? (
        <text
          x={glyphX}
          y={note.y - 13}
          fontSize={9}
          fill={palette.glyph}
          dominantBaseline="central"
          textAnchor="middle"
        >
          3
        </text>
      ) : null}
    </g>
  );
}

function MeasureNotes({
  measure,
  layout,
  system,
  palette,
  interactive,
  selectedNoteId,
  textFontPx,
}: {
  measure: LaidOutMeasure;
  layout: LaidOutDocument;
  system: LaidOutSystem;
  palette: Palette;
  interactive: boolean;
  selectedNoteId: string | null;
  /** The print lane's floored notation text size (owner spec) —
   *  undefined = the base fret/chord/text sizes (screen). */
  textFontPx?: number;
}) {
  const grid = computeSlotGrid(
    layout.measureTimeSignatures[measure.measureIndex],
  );
  const rhythm = computeMeasureRhythmGeometry(
    measure,
    system.staffBottomY,
    grid.slotsPerBeat,
  );
  // Hoisted per measure (review round): the middle-line anchor is a
  // per-system constant — deriving it inside the note map re-ran the
  // formula per note for nothing.
  const restAnchorY = middleStringLineY(layout, system);
  // Unit-scaled knockout height (owner report lane): per system.
  const knockoutHeight = knockoutHeightPx(lineSpacing(layout, system));
  const knockoutPad = knockoutPadPx(
    lineSpacing(layout, system),
    knockoutHeight,
  );
  // The staff/line-spacing unit the rest family rides (one unit == one
  // staff space): the layout's own geometry is the source — the same
  // primitive the string lines and the staff band ride. The v1
  // unit=16 constant (06 ledger unit wart) is closed by this lane.
  const unit = lineSpacing(layout, system);
  const ties = findTiePairs(measure.notes);
  // ONE glyph-plan computation per measure, split by paint order:
  // the brush mark paints BEHIND the note glyphs (BrushMarkLayer —
  // the digits' knockouts keep every digit legible, FR-12.6.8),
  // everything else paints on top (TechniqueLayer, the P3.2 order).
  const techniqueGlyphs = computeTechniqueGlyphs(
    measure.notes,
    system.staffTopY,
    system.staffBottomY,
  );
  const brushGlyphs = techniqueGlyphs.filter(
    (glyph): glyph is BrushGlyph => glyph.kind === 'brush',
  );
  const staffGlyphs = techniqueGlyphs.filter((glyph) => glyph.kind !== 'brush');

  return (
    <g class="measure" data-measure={measure.measureIndex}>
      {interactive ? (
        // P1.6 hit target: transparent rect over the measure's staff
        // band so empty-slot clicks (and e2e) have a stable surface.
        // Rendered FIRST (painter's order) — note glyphs paint on top.
        <rect
          class="measure-hit"
          data-measure-hit={measure.measureIndex}
          x={measure.x}
          y={system.staffTopY}
          width={measure.width}
          height={system.staffBottomY - system.staffTopY}
          fill="transparent"
          style={{ pointerEvents: 'all' }}
        />
      ) : null}
      {/* The brush/strum mark (FR-12.6.8) paints FIRST — behind stems,
          digits and every other layer (recorded layering decision). */}
      <BrushMarkLayer glyphs={brushGlyphs} palette={palette} />
      {rhythm.stems.map((stem) => (
        <line
          key={`stem-${stem.noteIndex}`}
          x1={stem.x}
          y1={stem.y1}
          x2={stem.x}
          y2={stem.y2}
          stroke={palette.glyph}
          strokeWidth={1.4}
          /* Rhythm decoration, not a hit target: stems/beams must
             never intercept a click meant for the slot grid (an
             onset-placed stem sits exactly on its tick). */
          style={{ pointerEvents: 'none' }}
        />
      ))}
      {rhythm.stems.flatMap((stem, i) =>
        Array.from({ length: stem.flags }, (_unused, f) => (
          <path
            key={`flag-${i}-${f}`}
            d={flagPath(stem.x, stem.y2 - f * FLAG_STACK_STEP_PX)}
            fill={palette.glyph}
          />
        )),
      )}
      {rhythm.beams.map((beam, i) => (
        <path
          key={`beam-${i}`}
          d={beamPath(beam.x1, beam.x2, beam.y, beam.thickness)}
          fill={palette.glyph}
          style={{ pointerEvents: 'none' }}
        />
      ))}
      {measure.notes.map((note, i) => (
        <NoteGlyph
          key={i}
          note={note}
          noteIndex={i}
          measureIndex={measure.measureIndex}
          palette={palette}
          selected={selectedNoteId === `m${measure.measureIndex}n${i}`}
          unitPx={unit}
          restAnchorY={restAnchorY}
          textFontPx={textFontPx}
          slotWidthPx={measure.slotWidthPx}
          knockoutHeightPx={knockoutHeight}
          knockoutPadPx={knockoutPad}
          // Measure-edge sides count as OCCUPIED (recorded
          // conservatism — the in-measure onset scan is the only
          // honest source here; chasing the neighbouring measure's
          // first onset across the system boundary would couple the
          // layers for a rare sparse-edge case). The scan is the
          // PRINT posture's input only: screen (no font override)
          // never reads the flags (the slot bound is print-only), so
          // the gate skips the O(n)-per-note scan entirely there —
          // review round 076e24f item 6 (dead-weight elimination;
          // screen geometry pixel-identical: it never consumed them).
          leftNeighborOccupied={
            textFontPx !== undefined &&
            (i === 0 ||
              neighborOnsetOccupied(measure.notes, note.startSlot, 'left'))
          }
          rightNeighborOccupied={
            textFontPx !== undefined &&
            (i === measure.notes.length - 1 ||
              neighborOnsetOccupied(measure.notes, note.startSlot, 'right'))
          }
        />
      ))}
      {ties.map(([from, to], i) => {
        const a = measure.notes[from];
        const b = measure.notes[to];
        // Center-to-center: adjacent notes share a boundary
        // (a.x + a.width === b.x), so edge-to-edge would degenerate
        // to a point. Centers join the fret numbers visibly.
        return (
          <path
            key={`tie-${i}`}
            class="tie"
            d={tieArcPath(a.x, a.y, b.x, b.y)}
            fill="none"
            stroke={palette.glyph}
            strokeWidth={1.5}
          />
        );
      })}
      <TechniqueLayer glyphs={staffGlyphs} palette={palette} />
    </g>
  );
}

/**
 * One system block. Memoized (P1 review item 4): the layout object
 * identity is stable across zoom changes (zoom is a scale transform,
 * FR-3.4.3 — the layout never re-runs), so memoized systems bail out
 * of re-rendering entirely on zoom; only the SVG root's scaled
 * dimensions change. `memo` comes from preact/compat because preact
 * core does not export one.
 */
/**
 * Mid-song change markers (P3.4; FR-3.1.2 completion).
 *
 * At every measure where the song structure changes, the new values
 * are printed at the measure's left edge in the technique zone (the
 * band the layout reserves on EVERY system — uniform, predictable).
 * 05 pins no marker treatment (FR-12.7.2 covers the OPENING system
 * only), so this is a recorded judgment call: standard-notation
 * practice puts a change at its change point; the knockout keeps the
 * label legible over technique glyphs (the TechniqueTextItem
 * precedent). The opening (measure 0) never carries a marker — the
 * first system header owns the opening signature (FR-12.7.2), and
 * the P1.5 pin keeps the opening key stored-only (no system label).
 *
 * Z-ORDER (P3.4 review): the system paints these LAST — after the
 * measures' technique layers — so the knockout rect wins over any
 * technique glyph landing in the same band (the marker shares the
 * technique zone with bend arrows / P.M. markers at a measure's left
 * edge; painting markers first let the glyphs strike through the
 * label). The markers carry no pointer-event surface that matters:
 * canvas targeting is geometric (interaction.ts), never DOM-hit.
 */
function ChangeMarkers({
  system,
  layout,
  keySignatureEvents,
  palette,
}: {
  system: LaidOutSystem;
  layout: LaidOutDocument;
  keySignatureEvents: readonly KeySignature[] | undefined;
  palette: Palette;
}) {
  const markerY = system.staffTopY - TECHNIQUE_ZONE_TOP_PX / 2;
  const markers: { measureIndex: number; text: string }[] = [];
  for (const measure of system.measures) {
    const parts: string[] = [];
    // Time-signature change: the measure's resolved signature differs
    // from the previous measure's (layout.measureTimeSignatures is the
    // song-wide resolved list — 03 authoritative-source rule).
    if (measure.measureIndex > 0) {
      const current = layout.measureTimeSignatures[measure.measureIndex];
      const previous = layout.measureTimeSignatures[measure.measureIndex - 1];
      if (
        current.numerator !== previous.numerator ||
        current.denominator !== previous.denominator
      ) {
        parts.push(`${current.numerator}/${current.denominator}`);
      }
      // Key change: an event anchored exactly at this measure.
      const keyEvent = keySignatureEvents?.find(
        (event) => event.measureIndex === measure.measureIndex,
      );
      if (keyEvent !== undefined) {
        parts.push(keyEvent.key);
      }
    }
    if (parts.length > 0) {
      markers.push({
        measureIndex: measure.measureIndex,
        text: parts.join(' · '),
      });
    }
  }
  return (
    <g class="change-markers" data-testid="change-markers">
      {markers.map((marker) => {
        const measure = system.measures.find(
          (m) => m.measureIndex === marker.measureIndex,
        );
        if (!measure) {
          return null;
        }
        const x = measure.x + 2;
        const width = marker.text.length * DIGIT_WIDTH_PX + 4;
        return (
          <g key={marker.measureIndex} data-change-marker={marker.measureIndex}>
            <rect
              x={x - 2}
              y={markerY - 7}
              width={width}
              height={11}
              fill={palette.background}
            />
            <text
              x={x}
              y={markerY + 3}
              fontSize={9}
              fill={palette.muted}
              textAnchor="start"
              fontFamily="ui-monospace, monospace"
            >
              {marker.text}
            </text>
          </g>
        );
      })}
    </g>
  );
}

export const SystemView = memo(function SystemView({
  system,
  layout,
  tuning,
  palette,
  interactive,
  selectedNoteId,
  keySignatureEvents,
  capoFret,
  hoverCell,
  textFontPx,
}: {
  system: LaidOutSystem;
  layout: LaidOutDocument;
  tuning: Tuning;
  palette: Palette;
  interactive: boolean;
  selectedNoteId: string | null;
  /** P3.4 (FR-3.1.2): song-wide key-signature events — the change
   *  markers paint the ones anchored at this system's measures
   *  (measure > 0; the opening key stays stored-only per the P1.5
   *  pin). Optional: the P1.5 dev demo passes none. */
  keySignatureEvents?: readonly KeySignature[];
  /** FR-8.1.4 (P3.6): the track's capo — the opening system's header
   *  annotates it (notes §11). Optional; 0/null = no annotation. */
  capoFret?: number | null;
  /** The hovered grid cell (owner review: placement preview box). */
  hoverCell?: {
    readonly measureIndex: number;
    readonly slotOffset: number;
    readonly stringIndex: number;
  } | null;
  /** The print lane's floor-clamped notation text size (owner spec:
   *  fret digits, chord/text glyphs, measure numbers ≥ 8pt paper —
   *  PrintScore passes PRINT_TEXT_FONT_FLOOR_PX). Undefined = the
   *  renderer's base sizes (screen) — screen geometry untouched.
   *  NOT covered: the rest/notehead glyph shapes (they scale with
   *  the staff unit via the layout's line spacing — engraving
   *  convention), the time signature + tuning letters (notation
   *  chrome) and the small decoration labels (triplet "3", capo,
   *  repeat count) — recorded scope: the floor is the owner's list.
   *  The vertical knockout posture is unchanged too: at the print
   *  unit the staff shrinks around the 15px knockout (chord-stack
   *  digits lose ≤0.5px of bottom ink to the neighbour's knockout —
   *  within side-bearing tolerance, recorded). */
  textFontPx?: number;
}) {
  return (
    <g class="system" data-system={system.index}>
      {/* The ruler lives in the STICKY overlay box (EditorCanvas) —
          owner review: a contained bar pinned to the canvas top while
          the score scrolls. The opening system keeps its reserved
          ruler zone so the chord/technique bands and measure number
          keep their P1 positions. */}
      <ChordLayer system={system} palette={palette} textFontPx={textFontPx} />
      {/* P5.12: the text-section band (above the chord band — the
          layout reserves it only where lines anchor). */}
      <TextLayer
        system={system}
        palette={palette}
        interactive={interactive}
        textFontPx={textFontPx}
      />
      <HeaderInfo
        system={system}
        layout={layout}
        tuning={tuning}
        palette={palette}
        capoFret={capoFret}
      />
      <StringLines system={system} layout={layout} palette={palette} />
      {/* The hovered grid cell (owner review): the placement preview
          box — the space a click targets. Painted under the notes so
          glyphs stay legible; pointer-transparent so it never
          intercepts the click it previews. */}
      {hoverCell !== null && hoverCell !== undefined
        ? (() => {
            const measure = system.measures.find(
              (m) => m.measureIndex === hoverCell.measureIndex,
            );
            if (measure === undefined) {
              return null;
            }
            // The box hugs ONE string row (owner review: an
            // individual box, not the whole column) and CENTERS on the
            // onset so the fret number sits in its middle — half a
            // slot back from the stem line.
            const lineIndex = layout.stringLines.findIndex(
              (line) => line.stringIndex === hoverCell.stringIndex,
            );
            const spacing = lineSpacing(layout, system);
            const rowY =
              lineIndex < 0
                ? system.staffTopY - 2
                : system.staffTopY + lineIndex * spacing - spacing / 2;
            return (
              <rect
                class="hover-cell"
                data-testid="hover-cell"
                x={
                  measure.gridX +
                  hoverCell.slotOffset * measure.slotWidthPx -
                  measure.slotWidthPx / 2
                }
                y={rowY}
                width={measure.slotWidthPx}
                height={spacing}
                fill={palette.accent}
                opacity={0.12}
                stroke={palette.accent}
                strokeOpacity={0.45}
                strokeWidth={1}
                style={{ pointerEvents: 'none' }}
              />
            );
          })()
        : null}
      {/* Measure numbers (FR-3.4.1) at each system's first measure.
          P3.2: the y stays ruler-relative (rulerY + RULER_HEIGHT − 6,
          its P1 position) — the technique band opened up BELOW it. */}
      {system.measures.length > 0 ? (
        <text
          x={system.measures[0].x}
          y={system.staffTopY - 6}
          fontSize={textFontPx ?? 10}
          fill={palette.muted}
          textAnchor="start"
        >
          {system.measures[0].measureIndex + 1}
        </text>
      ) : null}
      {/* Bar lines span staff height only (FR-12.7.1). */}
      {system.barLines.map((bar, i) => (
        <line
          key={i}
          x1={bar.x}
          y1={system.staffTopY}
          x2={bar.x}
          y2={system.staffBottomY}
          stroke={palette.line}
          strokeWidth={bar.kind === 'end-thick' ? 4 : 1.5}
        />
      ))}
      <RepeatBarLayer system={system} palette={palette} />
      {system.measures.map((measure) => (
        <MeasureNotes
          key={measure.measureIndex}
          measure={measure}
          layout={layout}
          system={system}
          palette={palette}
          interactive={interactive}
          selectedNoteId={selectedNoteId}
          textFontPx={textFontPx}
        />
      ))}
      {/* Change markers paint LAST (P3.4 review z-order decision — see
          the component doc): the knockout must win over the technique
          glyphs the measure layers just painted. */}
      <ChangeMarkers
        system={system}
        layout={layout}
        keySignatureEvents={keySignatureEvents}
        palette={palette}
      />
    </g>
  );
});
