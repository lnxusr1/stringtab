/**
 * Layout engine output types (P1.4; 02 §Editor core — `src/core/layout/`).
 *
 * The layout engine is pure and headless: it turns a track + the
 * song-wide time-signature events into a fully resolved geometry tree
 * (systems → measures → notes) that any renderer (SVG today, anything
 * else tomorrow) can draw without doing math of its own. All geometry is
 * in pixels at the base layout scale; zoom is a renderer concern (a scale
 * transform — see P1.5) and NEVER re-runs layout, so zoom cannot cause
 * reflow (FR-3.4.3).
 *
 * Pixel values are rounded to 2 decimals at the output boundary so
 * golden snapshots and replay comparisons stay stable despite float
 * noise from per-system stretch factors.
 */

import type { Note, TimeSignature } from '../model/types';
import type { StringLine } from './strings';

/** Knobs for {@link layoutTrack}; every field has a sensible default. */
export interface LayoutOptions {
  /** Maximum system width in px before measures wrap (FR-3.4.1). */
  readonly maxSystemWidthPx?: number;
  /** Natural width of one slot (finest grid division) in px. */
  readonly slotWidthPx?: number;
  /** Vertical distance between adjacent string lines in px. */
  readonly lineSpacingPx?: number;
  /** Vertical gap between system blocks in px (FR-12.7 system gutter). */
  readonly systemGutterPx?: number;
  /** Explicit course grouping (string-index pairs, low→high course
   *  order). When absent, layout derives consecutive pairing from the
   *  track's course count + drone string — see strings.ts for the
   *  derivation contract. Override exists for custom tunings whose
   *  grouping deviates from consecutive pairing. */
  readonly courseGrouping?: readonly (readonly number[])[];
}

/** LayoutOptions with all defaults resolved (internal). */
export interface ResolvedLayoutOptions {
  readonly maxSystemWidthPx: number;
  readonly slotWidthPx: number;
  readonly lineSpacingPx: number;
  readonly systemGutterPx: number;
  readonly courseGrouping?: readonly (readonly number[])[];
}

/** A placed note (or rest) with resolved geometry. */
export interface LaidOutNote {
  readonly note: Note;
  readonly isRest: boolean;
  readonly measureIndex: number;
  /**
   * Display-order tab line index (0 = top line; see StringLine doc).
   * `null` for rests — a rest is not on a string (03 §Notes on
   * fidelity); the renderer centers it on the staff instead.
   */
  readonly stringLineIndex: number | null;
  /** Left edge in px (system-local x). */
  readonly x: number;
  /** Width in px (duration-derived). */
  readonly width: number;
  /** Horizontal center in px (where the fret number goes). */
  readonly centerX: number;
  /** String-line y for notes; staff-center y for rests. */
  readonly y: number;
  /** Start offset within the measure, in slots (grid units; fractional
   *  for triplets/dots — the grid is exact rational, not integer). */
  readonly startSlot: number;
  /** Width in slots (duration-derived). */
  readonly widthInSlots: number;
}

/** Bar-line kinds (FR-12.7.1–2). */
export type BarLineKind =
  /** Between measures. */
  | 'single'
  /** Left end of a wrapped system (FR-12.7.2). */
  | 'system-start'
  /** Song end: thin line of the double bar (FR-12.7.1). */
  | 'end-thin'
  /** Song end: thick line of the double bar (FR-3.4.1/FR-12.7.1). */
  | 'end-thick';

export interface BarLine {
  readonly x: number;
  readonly kind: BarLineKind;
}

/** A repeat bar-line glyph (P5.11; 06 §P5.11 — repeating sections).
 *
 * SEPARATE from {@link BarLine} on purpose: a plain bar line is one
 * stroke, a repeat glyph is a thin-thick double bar PLUS dots (and,
 * on the end marker, a count digit) — the renderer draws a different
 * shape per kind, and the layout keeps the two vocabularies apart so
 * no consumer has to switch on a bar-line kind that may or may not
 * carry repeat decoration.
 *
 * PLACEMENT (recorded judgment calls): a START glyph sits at the
 * measure's LEFT edge (the boundary with the previous measure — the
 * bar line the plain 'single' stroke would have drawn; the layout
 * suppresses that stroke so the boundary never carries two bars).
 * An END glyph sits at the measure's RIGHT edge. At the SONG END the
 * end glyph REPLACES the end-thin/end-thick pair: the glyph's thick
 * line IS the final thick line (the dots ride to its left) — the
 * song still ends on a double bar (FR-12.7.1 holds in shape), it just
 * carries the repeat decoration.
 */
export interface RepeatBarLine {
  readonly x: number;
  readonly kind: 'start' | 'end';
  /** Pass count for END glyphs (the marker's count; the model
   *  default when absent). The renderer prints the digit for counts
   *  other than the implicit default 2 — start glyphs carry none. */
  readonly count?: number;
  readonly measureIndex: number;
}

/** Ruler tick weight (FR-12.4.2): beat > subdivision > slot. */
export type RulerTickLevel = 'beat' | 'subdivision' | 'slot';

export interface RulerTick {
  readonly x: number;
  readonly level: RulerTickLevel;
}

/** A measure as placed inside a system (x/width already stretched). */
export interface LaidOutMeasure {
  readonly measureIndex: number;
  /** The measure BOX's left edge (the opening/closing bar line). */
  readonly x: number;
  readonly width: number;
  /** The note grid's origin: half a slot inside the box edge, so the
   *  bar line falls midway between adjacent stems across a boundary
   *  while ticks and stems share one uniform comb (mockup geometry,
   *  owner review: "the measure start/ends are offset, but the ticks
   *  from the ruler and the note stems are perfectly aligned"). */
  readonly gridX: number;
  /** Slot width in px for this system. */
  readonly slotWidthPx: number;
  readonly notes: readonly LaidOutNote[];
}

/** A placed chord symbol (P3.3; FR-11.1 beat position + FR-12.7.3
 *  centering). The renderer paints the text at centerX inside the
 *  system's chord band. */
export interface LaidOutChord {
  readonly symbol: string;
  readonly measureIndex: number;
  /** Horizontal center in px (system-local) — FR-12.7.3 anchors the
   *  symbol's center here. */
  readonly centerX: number;
  /** Stable identifier for the renderer's data attributes:
   *  `c<measureIndex>p<position>i<occurrence>` (occurrence breaks
   *  same-beat duplicates deterministically). */
  readonly chordId: string;
}

/** A rendered text-section line (P5.12; 06 §P5.12 — text sections in
 *  the app). One entry per NON-EMPTY '\n'-separated segment of a
 *  {@link TextSection from the model}: the section's raw text stays
 *  whole in the model (the editor edits the whole section); the layout
 *  splits it into ROWS. ROW MODEL (owner ruling, §22f): every section
 *  anchored on a system shares the band's row 0 at its own x; only a
 *  section's '\n' segments add rows — segment k sits at row k,
 *  stacking DOWNWARD from the shared baseline. */
export interface LaidOutTextLine {
  /** Stable identifier for the renderer's data attributes + the editor
   *  overlay's targeting: `t<sectionIndex>l<renderedLineIndex>` (the
   *  line index counts the section's NON-EMPTY rendered lines). */
  readonly textId: string;
  readonly text: string;
  /** Index into document.texts (the editor addresses the SECTION —
   *  the raw text — by this index). */
  readonly sectionIndex: number;
  /** The rendered line's index within the section (0-based, non-empty
   *  segments only). */
  readonly lineIndex: number;
  /** The section's measure anchor — rendered lines are ALWAYS
   *  anchored (unpositioned sections render NOWHERE, owner decision
   *  2026-12-26 §22e); optional only for legacy-shape compatibility. */
  readonly measureIndex?: number;
  /** Left edge in px (system-local document x): the anchored measure's
   *  grid origin (+ the slot offset when the section carries one).
   *  Same-x sections overlap AS PLACED (owner ruling, §22f — no
   *  auto-nudge: the placement is the owner's, TablEdit's too). */
  readonly x: number;
  /** Vertical center in px (document-absolute y — the note-y
   *  convention): the section's row within the band — row 0 (shared
   *  baseline) for the first segment, +TEXT_LINE_HEIGHT_PX per
   *  '\n' segment. */
  readonly y: number;
  /** Estimated text width in px (the hit-box width; the renderer
   *  paints the real text). */
  readonly widthPx: number;
}

/** One system block: ruler strip + staff + beam zone, plus its
 *  separators. Vertical geometry is absolute (document y). */
export interface LaidOutSystem {
  readonly index: number;
  /** First system of the track: carries tuning letters + time
   *  signature (FR-12.7.2); wrapped systems omit both. */
  readonly isOpening: boolean;
  readonly measures: readonly LaidOutMeasure[];
  readonly barLines: readonly BarLine[];
  /** Repeat bar-line glyphs for THIS system (P5.11; 06 §P5.11) — the
   *  repeat decoration the plain bar lines defer to (a boundary
   *  carrying a glyph has its 'single'/'system-start' stroke
   *  suppressed; the song-end end-glyph replaces the end pair). */
  readonly repeatBarLines: readonly RepeatBarLine[];
  /** Ruler ticks for THIS system (re-flowed with the system breaks,
   *  FR-12.4.2). */
  readonly rulerTicks: readonly RulerTick[];
  /** Chord symbols for THIS system (P3.3; filtered to the laid-out
   *  track's chord line + song-wide chords). */
  readonly chords: readonly LaidOutChord[];
  /** Text-section lines for THIS system (P5.12; 06 §P5.12): the
   *  non-empty rendered rows anchored here — every section shares the
   *  band's row 0 at its own x (owner ruling, §22f); a section's
   *  '\n' segments stack downward from row 0 (segment k at row k).
   *  Emitted in document order (sections, then their segments). Empty
   *  = the system reserves NO text band (the pre-P5.12 geometry stands
   *  — no clutter for the textless majority). */
  readonly textLines: readonly LaidOutTextLine[];
  /** Height in px of the reserved text band: the MAX rendered-row
   *  count across the system's anchored sections × TEXT_LINE_HEIGHT_PX
   *  (owner ruling, §22f — the band grows with the TALLEST section,
   *  never the SUM; 0 when the system carries no text). */
  readonly textBandHeightPx: number;
  /** Top of the ruler strip. */
  readonly rulerY: number;
  /** Top of the chord symbol band (P3.3; CHORD_BAND_HEIGHT_PX tall,
   *  between the ruler strip and the technique band). */
  readonly chordBandY: number;
  /** y of the top string line. The technique band (FR-12.6 glyphs,
   *  P3.2) occupies [staffTopY − TECHNIQUE_ZONE_TOP_PX, staffTopY]. */
  readonly staffTopY: number;
  /** y of the bottom string line. */
  readonly staffBottomY: number;
  /** Top of the stem/beam zone (just below the bottom string line,
   *  FR-12.5.1). */
  readonly beamZoneTopY: number;
  /** Bottom of the stem/beam zone. */
  readonly beamZoneBottomY: number;
  /** Bottom edge of the whole system block (gutter excluded). */
  readonly bottomY: number;
}

/** A laid-out track: the renderer's only input. */
export interface LaidOutDocument {
  /** Content width: max system width (header included), PLUS the
   *  song-end double-bar extent (SONG_END_DOUBLE_BAR_EXTENT_PX) when
   *  the document has measures — the end bar is drawn beyond the last
   *  measure's right edge, so the viewport must cover it (P1 review
   *  item 1). */
  readonly width: number;
  /** Content height (all systems + gutters). */
  readonly height: number;
  /** Tab lines top→bottom in display order (banjo drone last/bottom;
   *  courses grouped — see strings.ts). */
  readonly stringLines: readonly StringLine[];
  /** Effective time signature per measure (resolved from the
   *  song-wide events; default 4/4 where no event applies). */
  readonly measureTimeSignatures: readonly TimeSignature[];
  readonly systems: readonly LaidOutSystem[];
}
