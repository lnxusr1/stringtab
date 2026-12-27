/**
 * Layout geometry constants + option resolution (P1.4).
 *
 * Values are the layout engine's base-scale defaults. Per 05 F12 the
 * mockup's pixel values are illustrative only — implementations derive
 * geometry from the document model (grid, measure content, viewport
 * width), which is exactly what these constants feed. Zoom scales the
 * finished layout (renderer concern) and never touches these numbers.
 */

import type { LayoutOptions, ResolvedLayoutOptions } from './types';

/** Default natural width of one slot (finest grid division). */
/** Slot pitch (tick/note spacing). Owner review: 20% tighter than the
 *  original 28px — more measures (and notes) per screen width without
 *  crowding the fret digits. */
export const DEFAULT_SLOT_WIDTH_PX = 22.4;

/** Default maximum system width before measures wrap (FR-3.4.1). */
export const DEFAULT_MAX_SYSTEM_WIDTH_PX = 1000;

/** Default vertical distance between adjacent string lines. */
export const DEFAULT_LINE_SPACING_PX = 20;

/** Approximate cap height of the digit font as a fraction of the font
 *  size (ui-monospace caps ~0.72 em). SINGLE SOURCE — two consumers:
 *  SystemView's knockout-coverage rule (the digit ink must stay inside
 *  its knockout) and the print lane's line-spacing floor
 *  (printPagination.ts's PRINT_MIN_LINE_SPACING_PX — stacked digit ink
 *  clearance on paper). Moved here from render/SystemView.tsx in the
 *  print readability-floor lane: the floor derivation and the coverage
 *  pin must not drift apart, and core/layout is where layout metrics
 *  live (02 §Editor core). */
export const CAP_HEIGHT_RATIO = 0.72;

/** Vertical gap between system blocks (FR-12.7 gutter). Owner review:
 *  48px read as more air than needed between wrapped systems; 24px
 *  keeps a clear separation while fitting more systems (and notes)
 *  on screen. */
export const DEFAULT_SYSTEM_GUTTER_PX = 24;

/** Height of the ruler strip above each system (FR-12.4.2). */
export const RULER_HEIGHT_PX = 20;

/**
 * Technique glyph band above the staff (P3.2, FR-12.6).
 *
 * Bend arrows, h/p letters, P.M. markers and tremolo-bar glyphs live
 * in the band between the ruler strip and the top string line; the
 * layout reserves it on EVERY system (uniform, predictable — a
 * system without technique-bearing notes simply carries the empty
 * band). Without the reservation the glyphs would collide with the
 * ruler ticks (which reach down to rulerY + 10) and the measure
 * numbers. Beams/stems own the space BELOW the staff (FR-12.5.1) and
 * are untouched. The measure number keeps its P1 position (rulerY +
 * RULER_HEIGHT_PX − 6), above the band.
 */
export const TECHNIQUE_ZONE_TOP_PX = 20;

/**
 * Chord symbol band (P3.3; FR-11.1 + FR-12.7.3).
 *
 * Chord symbols sit ABOVE the technique band, between the ruler
 * strip and the technique glyphs: ruler → chord band → technique band
 * → staff. Reserved on EVERY system (the P3.2 technique-band
 * precedent — uniform and predictable; a system without chords
 * simply carries the empty band). The order keeps the two bands from
 * colliding: bend arrows rise INTO the technique band from the staff,
 * chord text never reaches it, and the ruler ticks stay clear above.
 * 18px fits an 11px symbol with breathing room; duplicate chords on
 * one beat offset horizontally (layoutTrack doc) rather than stacking
 * (the band stays one row tall on every system).
 */
export const CHORD_BAND_HEIGHT_PX = 18;

/** Estimated width of one chord-symbol character (11px font, ~monospace
 *  digits). The LAYOUT uses it only to offset duplicate chords on the
 *  same beat (§FR-12.7.3 centering applies to the first); the renderer
 *  paints the real text. Keep in sync with the renderer's font size. */
export const CHORD_CHAR_WIDTH_PX = 7;

/**
 * Text-section band (P5.12; 06 §P5.12 — text sections in the app).
 *
 * The band sits between the ruler strip and the chord band (ruler →
 * TEXT → chord → technique → staff — the text reads as a label layer
 * above the notation chrome). UNLIKE the chord/technique bands (reserved
 * on EVERY system — uniform and predictable), the text band is reserved
 * ONLY where the system carries text lines: a system without text keeps
 * its pre-P5.12 geometry exactly (no clutter, no golden churn for the
 * textless majority). Judgment calls recorded:
 *  - one row per non-empty '\n'-separated segment (empty segments —
 *    legal corpus data, Blackberry Blossom — render no row and reserve
 *    no space);
 *  - ROW MODEL (owner ruling 2026-12-26, §22f — verbatim: "each text
 *    line is on its on row... in tabledit these all get the same
 *    vertical row unless a text line is entered has a linebreak within
 *    it."): every section anchored on a system shares the band's row 0
 *    at its own x — sections never stack on each other; only a
 *    section's '\n' segments add rows, segment k stacking DOWNWARD
 *    from row 0 (segment k at row k). The band height is therefore
 *    the MAX row count across the system's sections × this row height
 *    (the tallest section sets it — never the sum);
 *  - same-x sections overlap AS PLACED (owner ruling, §22f — the
 *    placement is the owner's, TablEdit's too; no auto-nudge);
 *  - unpositioned sections (the v2 carry's shape — no position bytes,
 *    §18f) render NOWHERE (owner decision 2026-12-26, §22e — the
 *    first-system fallback stack is removed); measure-anchored
 *    sections ride the system containing their measure, at the
 *    measure's grid origin;
 *  - the char-width estimate feeds the hit-box width only (the renderer
 *    paints the real text).
 */
export const TEXT_LINE_HEIGHT_PX = 14;

/** Text-section font size (small italic — the P5.12 rendering brief;
 *  keep in sync with the renderer's font size). */
export const TEXT_FONT_SIZE_PX = 11;

/** Estimated width of one text-section character (11px italic). Feeds
 *  the hit-box width + the editor overlay's sizing; the renderer paints
 *  the real text. */
export const TEXT_CHAR_WIDTH_PX = 6.5;

/** Floor for the responsive system width: below this the score
 *  scrolls horizontally instead of crushing measures into an
 *  illegible system (the canvas zone feeds the measured width in;
 *  this is the clamp). */
export const MIN_SYSTEM_WIDTH_PX = 640;

/** Left header area of the opening system: tuning letters + time
 *  signature (FR-12.7.2). Wrapped systems omit it. */
export const HEADER_WIDTH_PX = 72;

/** Where the string lines START (owner review, final: the gutter
 *  keeps its staff lines "to be consistent with other apps" — the
 *  time signature sits ON the staff head, knocked out of the lines;
 *  the header gutter carries letters + signature over them). */
export const HEADER_LINE_START_PX = 28;

/** Gap between the bottom string line and the top of a stem. */
export const STEM_TOP_OFFSET_PX = 4;

/** Stem length inside the beam zone (FR-12.5.1: stems run below the
 *  bottom staff line into the beam zone). */
export const STEM_LENGTH_PX = 24;

/** Beam thickness; the zone holds two beams (sixteenths) + spacing. */
export const BEAM_THICKNESS_PX = 5;

/** Vertical gap between a first and second beam (FR-12.5.2). */
export const BEAM_SPACING_PX = 6;

/** Thickness of the thick line of a song-end double bar (FR-12.7.1). */
export const DOUBLE_BAR_THICK_LINE_OFFSET_PX = 4;

/** Half the stroke width the renderer draws for the thick double-bar
 *  line (4px stroke → 2px each side of the line center; see
 *  render/SystemView.tsx). The layout reserves this so the stroke is
 *  never clipped at the viewport edge. */
export const DOUBLE_BAR_THICK_LINE_HALF_STROKE_PX = 2;

/** Horizontal extent the song-end double bar occupies BEYOND the last
 *  measure's right edge: thick-line offset + half stroke + 1px slack.
 *  A fully-packed justified system ends its last measure at exactly
 *  maxSystemWidthPx, so the document width must reserve this extent
 *  or the double bar (and half the thin bar's stroke) lands outside
 *  the SVG viewport — the clipping bug P1 review item 1 caught.
 *
 * ⚠ KNOWN DEBT (→ P3): DOUBLE_BAR_THICK_LINE_HALF_STROKE_PX above is
 * a hardcoded copy of the renderer's stroke geometry — SystemView.tsx
 * draws the thick bar at strokeWidth={4} (→ 2px per side). Nothing
 * links the two: change the renderer's strokeWidth without changing
 * this constant and the extent silently mis-reserves, bringing the
 * clipping bug back. The P3 notation pass should source bar stroke
 * widths from a shared constant the renderer reads, instead of
 * duplicating them. */
export const SONG_END_DOUBLE_BAR_EXTENT_PX =
  DOUBLE_BAR_THICK_LINE_OFFSET_PX + DOUBLE_BAR_THICK_LINE_HALF_STROKE_PX + 1;

/** Repeat bar-line glyph geometry (P5.11; 06 §P5.11). The layout
 *  emits the glyph's x/kind/count (core/layout/types.ts
 *  RepeatBarLine); these knobs feed the RENDERER's painting (the
 *  SystemView bar-line block) — kept here beside the double-bar
 *  constants they decorate. Judgment calls recorded: the dots straddle
 *  the staff centre (one above, one below — the standard two-dot
 *  stack, at a quarter of the staff height either side, so a 6-line
 *  tab staff keeps them off the outer lines); the count digit rides
 *  the technique band just above the top string line (the band is the
 *  reserved glyph zone — the chord band above stays clear). */
export const REPEAT_DOT_RADIUS_PX = 1.8;
/** Gap between the double bar's thick line and the dot stack (start
 *  glyphs: dots face INTO the repeated passage; end glyphs: the stack
 *  sits left of the thin line, facing back into it). */
export const REPEAT_DOT_GAP_PX = 4;
/** Dot stack spread as a fraction of the staff height (centre ±
 *  fraction). */
export const REPEAT_DOT_SPREAD_RATIO = 0.25;
/** Count-digit font size (above the top string line). */
export const REPEAT_COUNT_FONT_SIZE_PX = 9;
/** Count-digit baseline offset above the staff top edge. */
export const REPEAT_COUNT_Y_OFFSET_PX = 5;

/** Measures in a system may stretch up to this factor of their natural

/** Resolve user options against the defaults. */
export function resolveLayoutOptions(
  options: LayoutOptions = {},
): ResolvedLayoutOptions {
  return {
    maxSystemWidthPx: options.maxSystemWidthPx ?? DEFAULT_MAX_SYSTEM_WIDTH_PX,
    slotWidthPx: options.slotWidthPx ?? DEFAULT_SLOT_WIDTH_PX,
    lineSpacingPx: options.lineSpacingPx ?? DEFAULT_LINE_SPACING_PX,
    systemGutterPx: options.systemGutterPx ?? DEFAULT_SYSTEM_GUTTER_PX,
    ...(options.courseGrouping !== undefined
      ? { courseGrouping: options.courseGrouping }
      : {}),
  };
}

/** Middle string-line index for rest bar anchoring (owner report:
 *  whole hangs BELOW the middle line, half ABOVE it). Odd line
 *  counts have an exact middle ((n-1)/2); even counts take the LOWER
 *  of the two middle lines (n/2) — recorded choice, SystemView's
 *  rest anchor and the e2e painted-line reader both ride THIS
 *  function (review round: the e2e used to mirror the formula and
 *  would false-green if the rule ever moved). */
export function middleStringLineIndex(lineCount: number): number {
  return Math.ceil((lineCount - 1) / 2);
}
