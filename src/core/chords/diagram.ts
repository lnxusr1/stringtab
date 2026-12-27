/**
 * Chord diagram glyph geometry (P3.3; FR-11.2).
 *
 * Pure geometry for the SVG fret-grid glyph — the sidebar library
 * (FR-12.3.1) renders it, and any future read-only surface (the P3.5
 * learn view) gets the same glyph for free. No DOM, no Preact: this
 * module returns coordinates; the renderer paints.
 *
 * The glyph is the standard chord-box convention: N string lines
 * (vertical), fret rows (horizontal), a nut bar when the shape starts
 * at fret 1, X/O markers above the nut for muted/open strings, and a
 * dot per fretted string. The library shapes all live in frets 1..4
 * (library.test.ts pins the bound), so the box shows frets 1..4 with
 * no position shift; a shape reaching higher would shift the window —
 * that path exists here for completeness but no library shape
 * exercises it yet.
 */

import type { ChordShape } from './library';

/** Default glyph metrics (px). The sidebar scales the whole glyph
 *  with a viewBox transform — these are the natural units. */
export const DIAGRAM_STRING_SPACING_PX = 12;
export const DIAGRAM_FRET_HEIGHT_PX = 12;
/** Fret rows shown when the shape fits inside them (the library
 *  inventory's bound — see the module doc). */
export const DIAGRAM_BASE_FRET_COUNT = 4;
/** Vertical space above the top fret row for the X/O markers. */
export const DIAGRAM_MARKER_HEIGHT_PX = 12;
/** Dot radius. */
export const DIAGRAM_DOT_RADIUS_PX = 4;

export interface ChordDiagramGlyph {
  readonly width: number;
  readonly height: number;
  /** X of each string line, left (low E) → right (high e). */
  readonly stringXs: readonly number[];
  /** Y of each fret-row TOP line (the nut is stringXs-adjacent at
   *  fretRowYs[0] - MARKER_HEIGHT when the shape starts at fret 1). */
  readonly fretRowYs: readonly number[];
  /** Y of the nut bar (null when the window starts above fret 1). */
  readonly nutY: number | null;
  /** Dot centers for fretted strings (fret ≥ 1). */
  readonly dots: readonly { readonly x: number; readonly y: number }[];
  /** Above-nut markers: 'open' = O, 'muted' = X. */
  readonly topMarkers: readonly {
    readonly x: number;
    readonly kind: 'open' | 'muted';
  }[];
  /** The first fret the window shows (1 for the library shapes). */
  readonly baseFret: number;
}

/**
 * Resolve one shape into glyph geometry.
 *
 * @param shape the library shape (6 frets, low→high; -1 = muted).
 */
export function computeChordDiagramGlyph(shape: ChordShape): ChordDiagramGlyph {
  const stringCount = shape.frets.length;
  const maxFret = shape.frets.reduce((max, fret) => Math.max(max, fret), 0);
  const fretCount = Math.max(DIAGRAM_BASE_FRET_COUNT, maxFret);
  // Window start: fret 1 when the shape fits the base window (the
  // library invariant); otherwise the shape's lowest fret - 1 so the
  // dots stay inside the box.
  const minFret = shape.frets.reduce(
    (min, fret) => (fret >= 0 && (min === -1 || fret < min) ? fret : min),
    -1,
  );
  const baseFret =
    maxFret <= DIAGRAM_BASE_FRET_COUNT ? 1 : Math.max(1, minFret);

  const stringXs = shape.frets.map(
    (_fret, index) => index * DIAGRAM_STRING_SPACING_PX,
  );
  const gridTopY = DIAGRAM_MARKER_HEIGHT_PX;
  const fretRowYs = Array.from(
    { length: fretCount + 1 },
    (_row, index) => gridTopY + index * DIAGRAM_FRET_HEIGHT_PX,
  );
  const dots: { x: number; y: number }[] = [];
  const topMarkers: { x: number; kind: 'open' | 'muted' }[] = [];
  shape.frets.forEach((fret, stringIndex) => {
    const x = stringXs[stringIndex];
    if (fret === -1) {
      topMarkers.push({ x, kind: 'muted' });
      return;
    }
    if (fret === 0) {
      topMarkers.push({ x, kind: 'open' });
      return;
    }
    // Fret f sits in the row between fretRowYs[f - baseFret] and the
    // next line; the dot centers in that row.
    const rowIndex = fret - baseFret;
    if (rowIndex < 0 || rowIndex >= fretCount) {
      return; // unreachable for well-formed shapes (baseFret guards)
    }
    dots.push({
      x,
      y: fretRowYs[rowIndex] + DIAGRAM_FRET_HEIGHT_PX / 2,
    });
  });

  return {
    width: (stringCount - 1) * DIAGRAM_STRING_SPACING_PX,
    height: DIAGRAM_MARKER_HEIGHT_PX + fretCount * DIAGRAM_FRET_HEIGHT_PX,
    stringXs,
    fretRowYs,
    nutY: baseFret === 1 ? fretRowYs[0] : null,
    dots,
    topMarkers,
    baseFret,
  };
}
