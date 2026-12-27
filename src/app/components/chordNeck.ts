/**
 * Chord-neck editor logic (P5.16 lane — owner request, verbatim:
 * "Chord editor ... should work visually via clicking on strings at
 * frets offset from the nut rather than via the current dropdowns.
 * That would be much more intuitive. Just make sure to sort out how
 * to switch from muted to open strings along with fretted notes
 * (maybe doubleclick or shift+click?)").
 *
 * PURE module — no DOM, no Preact: the geometry, the hit mapping, the
 * keyboard ladder and the gesture transitions live here so the unit
 * suite can pin them (the vitest env is node and the project ships no
 * DOM test infrastructure — the house split: pure contracts unit-
 * pinned, component mechanics e2e-pinned). The dialog component owns
 * the rendering + event wiring only.
 *
 * GEOMETRY FAMILY (recorded): the neck rides the SAME diagram family
 * as the preview glyph (core/chords/diagram.ts metrics: vertical
 * strings, horizontal fret lines, dots, X/O caps above the nut) so
 * the editor and the preview share one visual language. The editor
 * renders the family's metrics at NECK_EDITOR_SCALE — a judgment
 * call, recorded: the sidebar glyph's 12px cells are sidebar-sized;
 * 3× keeps the family's proportions while making editor cells ~36px
 * (clickable). The preview glyph stays at natural size — one visual
 * language, two canvases.
 *
 * HIT MAPPING (recorded — the canvas cell-path house rule applied):
 * region floor, not round, riding the DRAWN origin. The cell between
 * fret lines k-1/k represents fret k: floor((y - gridTopY)/fretHeight)
 * + 1, so a click in a cell's upper half still lands on that cell's
 * fret (the half-cell report's lesson — the hit grid must ride the
 * drawn lines' origin). The string column is the region centred on
 * the drawn string line ([line - spacing/2, line + spacing/2)),
 * floored the same way. Both floors CLAMP into the surface (the
 * canvas fix's "clamped into the measure" rule) — edge clicks resolve
 * to the edge string/row, never to null inside the surface.
 *
 * GESTURE RULINGS (recorded, owner briefed):
 *  - CLICK a neck cell → frets[s] = the cell's fret (any state).
 *  - CLICK a string's cap marker (the X/O zone above the nut) →
 *    toggle muted (X) ⇄ open (O). A fretted string has NO cap marker
 *    (the glyph family draws caps only for -1/0), so its cap zone is
 *    inert — muting a fretted string is the documented TWO-STEP path
 *    (release the dot, then toggle the cap).
 *  - DOUBLE-CLICK or SHIFT+CLICK a fretted DOT → open (release).
 *    "On the dot" = within the dot radius + a recorded slop, so the
 *    gesture is forgiving without swallowing the cell around it.
 *    The component suppresses the second click of a double-click
 *    (event.detail >= 2) so the cap/cell gestures do not double-fire
 *    under the dblclick gesture.
 *  - KEYBOARD LADDER: one slider stop per string BELOW the neck (the
 *    SVG is aria-hidden; the six stops carry the assistive-tech
 *    semantics — one source of truth). ArrowUp/ArrowDown walk
 *    [muted, open, 1..CUSTOM_CHORD_MAX_FRET] LIVE (set on arrow, no
 *    commit key); the walk CLAMPS at both ends (NO wrap — recorded).
 *    Tab reaches the six stops in string order.
 *
 * REACHABILITY (pinned by NECK_REACHABILITY + the unit suite):
 * muted→fretted (neck cell), muted→open (cap), open→fretted (neck
 * cell), open→muted (cap), fretted→open (dot release), fretted→
 * fretted' (neck cell), fretted→muted (TWO-STEP: release → open,
 * then cap → muted; the direct cap gesture is inert on a fretted
 * string — that is why the two-step exists).
 *
 * EMERGENT SEQUENCE (review round afdd9b8 fix 2, recorded): a
 * DOUBLE-CLICK on a MUTED string's empty cell nets OPEN — click one
 * frets (the dot appears), click two's dblclick sees the refreshed
 * dot and releases it. Harmless (mute→open in one gesture) but NOT
 * in the matrix above: the matrix is single-gesture transitions and
 * this is a sequence; the help note documents it for the player.
 */

import { CUSTOM_CHORD_MAX_FRET } from '../state/customChordsStore';
import {
  DIAGRAM_BASE_FRET_COUNT,
  DIAGRAM_DOT_RADIUS_PX,
  DIAGRAM_FRET_HEIGHT_PX,
  DIAGRAM_MARKER_HEIGHT_PX,
  DIAGRAM_STRING_SPACING_PX,
} from '../../core/chords/diagram';

/** The editor scale over the glyph family's metrics (see module doc). */
export const NECK_EDITOR_SCALE = 3;

/** Scale a family metric, keeping the rendered values clean (0.8×3 is
 *  2.4000000000000004 in binary floats — the DOM attribute would wear
 *  it; roundPx's 2-decimal idiom, the interaction.ts precedent). */
function scaledPx(value: number): number {
  return Math.round(value * NECK_EDITOR_SCALE * 100) / 100;
}

/** Padding around the grid — the glyph's 6px padding, scaled. */
export const NECK_PADDING_PX = scaledPx(6);

/** Review round afdd9b8 fix 3: the "on the dot" hit radius is DERIVED,
 *  not a fixed slop — the INSCRIBED circle of the string × fret cell.
 *  The old fixed 6px slop only stayed inside the cell by coincidence
 *  of the 3× editor scale (12 + 6 = 18 = 36/2); at any other scale the
 *  slop circle overflows the cell and a dot steals a neighbour's
 *  click. Inscribed, the guarantee is scale-invariant by construction. */
export function neckDotHitRadiusPx(geometry: NeckGeometry): number {
  return Math.min(geometry.fretHeight, geometry.stringSpacing) / 2;
}

/** Stroke widths — the glyph's natural strokes, scaled by the editor. */
export const NECK_NUT_STROKE_PX = scaledPx(2.5);
export const NECK_LINE_STROKE_PX = scaledPx(0.8);
export const NECK_MARKER_STROKE_PX = scaledPx(1.4);
/** The X/O marker half-size — the glyph's 3px marker, scaled. */
export const NECK_MARKER_HALF_PX = scaledPx(3);

/** The keyboard ladder's vocabulary: muted, open, then every fret the
 *  store accepts (the retired dropdowns' semantics, kept). */
export const NECK_LADDER: readonly number[] = [
  -1,
  0,
  ...Array.from({ length: CUSTOM_CHORD_MAX_FRET }, (_item, index) => index + 1),
];

/** A dot in the editor's geometry: which string, which fret, where. */
export interface NeckDot {
  readonly x: number;
  readonly y: number;
  readonly stringIndex: number;
  readonly fret: number;
}

/** The neck editor's resolved geometry (absolute SVG units). */
export interface NeckGeometry {
  readonly width: number;
  readonly height: number;
  /** X of each string line (absolute, padding included). */
  readonly stringXs: readonly number[];
  readonly stringSpacing: number;
  readonly fretHeight: number;
  /** Y of the nut line (the window ALWAYS starts at fret 1). */
  readonly gridTopY: number;
  /** Y of each fret-row top line (fretRowYs[0] is the nut). */
  readonly fretRowYs: readonly number[];
  /** Y centre of the cap markers (the zone above the nut line). */
  readonly capCenterY: number;
  readonly dotRadius: number;
  /** Displayed frets: 1..fretCount. */
  readonly fretCount: number;
  readonly dots: readonly NeckDot[];
}

/** What the pointer landed on (null = outside the surface). */
export type NeckHitTarget =
  | { readonly kind: 'cap'; readonly stringIndex: number }
  | {
      readonly kind: 'dot';
      readonly stringIndex: number;
      readonly fret: number;
    }
  | {
      readonly kind: 'cell';
      readonly stringIndex: number;
      readonly fret: number;
    };

/** How the pointer gesture arrived (the component's event wiring). */
export interface NeckGestureOptions {
  /** The dblclick gesture (the component suppresses detail >= 2
   *  single clicks, so this is the only double-click path). */
  readonly release: boolean;
  readonly shiftKey: boolean;
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** The string's state class — the reachability matrix's vocabulary. */
export type NeckStringState = 'muted' | 'open' | 'fretted';

export function neckStateClass(fret: number): NeckStringState {
  if (fret === -1) {
    return 'muted';
  }
  return fret === 0 ? 'open' : 'fretted';
}

/** The stop's live state text ("muted" / "open" / "fret N"). */
export function neckStateText(fret: number): string {
  return fret === -1 ? 'muted' : fret === 0 ? 'open' : `fret ${fret}`;
}

/**
 * Resolve the editor's geometry from the current frets.
 *
 * The display window is 1..max(DIAGRAM_BASE_FRET_COUNT, maxUsed + 1)
 * clamped to CUSTOM_CHORD_MAX_FRET: one row above the highest used
 * fret so the player can move up, never past the store's bound.
 * Review round afdd9b8 honesty correction: the headroom row and the
 * clamp are THIS editor's invention — the glyph's window is
 * max(BASE, maxUsed) with no headroom row and no store clamp; the
 * old comment attributed the improvement to the ancestor.
 */
export function computeNeckGeometry(frets: readonly number[]): NeckGeometry {
  const stringCount = frets.length;
  const maxUsedFret = frets.reduce(
    (max, fret) => Math.max(max, fret >= 1 ? fret : 0),
    0,
  );
  const fretCount = Math.min(
    Math.max(DIAGRAM_BASE_FRET_COUNT, maxUsedFret + 1),
    CUSTOM_CHORD_MAX_FRET,
  );
  const stringSpacing = scaledPx(DIAGRAM_STRING_SPACING_PX);
  const fretHeight = scaledPx(DIAGRAM_FRET_HEIGHT_PX);
  const markerHeight = scaledPx(DIAGRAM_MARKER_HEIGHT_PX);
  const padding = NECK_PADDING_PX;
  const stringXs = frets.map((_fret, index) => padding + index * stringSpacing);
  const gridTopY = padding + markerHeight;
  const fretRowYs = Array.from(
    { length: fretCount + 1 },
    (_row, index) => gridTopY + index * fretHeight,
  );
  // The window always starts at fret 1 (the nut is the top line), so
  // fret k's dot centres in the row between fretRowYs[k - 1] and the
  // next line — the glyph's row idiom.
  const dots: NeckDot[] = frets.flatMap((fret, stringIndex) =>
    fret >= 1
      ? [
          {
            x: stringXs[stringIndex],
            y: fretRowYs[fret - 1] + fretHeight / 2,
            stringIndex,
            fret,
          },
        ]
      : [],
  );
  return {
    width: padding * 2 + (stringCount - 1) * stringSpacing,
    height: gridTopY + fretCount * fretHeight + padding,
    stringXs,
    stringSpacing,
    fretHeight,
    gridTopY,
    fretRowYs,
    capCenterY: padding + markerHeight / 2,
    dotRadius: scaledPx(DIAGRAM_DOT_RADIUS_PX),
    fretCount,
    dots,
  };
}

/**
 * What lives under the point (geometry units). Null outside the
 * surface; inside it, the floors clamp (the canvas house rule).
 */
export function hitTestNeck(
  x: number,
  y: number,
  geometry: NeckGeometry,
): NeckHitTarget | null {
  if (x < 0 || x > geometry.width || y < 0 || y > geometry.height) {
    return null;
  }
  // String column: region floor riding the drawn lines (each line
  // bisects its column), clamped into the string range.
  const columnOrigin = geometry.stringXs[0] - geometry.stringSpacing / 2;
  const stringIndex = clampInt(
    Math.floor((x - columnOrigin) / geometry.stringSpacing),
    0,
    geometry.stringXs.length - 1,
  );
  // Cap zone: anywhere above the nut line.
  if (y < geometry.gridTopY) {
    return { kind: 'cap', stringIndex };
  }
  // Dots first (a refinement of the cell under them): the inscribed
  // circle (review round afdd9b8 fix 3 — scale-invariant by
  // construction, never a coincidental fixed slop).
  const hitRadius = neckDotHitRadiusPx(geometry);
  const dot = geometry.dots.find(
    (candidate) =>
      (x - candidate.x) ** 2 + (y - candidate.y) ** 2 <= hitRadius ** 2,
  );
  if (dot !== undefined) {
    return { kind: 'dot', stringIndex: dot.stringIndex, fret: dot.fret };
  }
  // Fret cell: the row floor + 1 (the window starts at fret 1).
  const rowIndex = clampInt(
    Math.floor((y - geometry.gridTopY) / geometry.fretHeight),
    0,
    geometry.fretCount - 1,
  );
  return { kind: 'cell', stringIndex, fret: rowIndex + 1 };
}

/**
 * Walk the keyboard ladder one step (recorded: NO wrap — the walk
 * clamps at both ends). ArrowDown walks toward higher frets (the neck
 * draws the nut on top); ArrowUp walks back.
 */
export function nextLadderValue(current: number, direction: 1 | -1): number {
  const index = NECK_LADDER.indexOf(current);
  if (index === -1) {
    return current; // defensive: the ladder is total over valid frets
  }
  return NECK_LADDER[clampInt(index + direction, 0, NECK_LADDER.length - 1)];
}

/** Cap gesture: X ⇄ O. A fretted string has no cap marker — inert. */
export function applyCapToggle(fret: number): number {
  if (fret === -1) {
    return 0;
  }
  return fret === 0 ? -1 : fret;
}

/** Dot release gesture: fretted → open; anything else untouched. */
export function applyDotRelease(fret: number): number {
  return fret >= 1 ? 0 : fret;
}

/** Cell gesture: any state → the clicked cell's fret (identity). */
export function applyNeckCell(cellFret: number): number {
  return cellFret;
}

/**
 * The gesture dispatch: the single source both the component's click
 * and dblclick handlers ride (the unit suite pins it per gesture).
 */
export function resolveNeckGesture(
  currentFret: number,
  target: NeckHitTarget,
  options: NeckGestureOptions,
): number {
  if (target.kind === 'cap') {
    return applyCapToggle(currentFret);
  }
  // Release rides DOT targets only (both gestures): a cap/cell click
  // never releases, whatever the event carried.
  const wantsRelease =
    target.kind === 'dot' && (options.release || options.shiftKey);
  if (wantsRelease) {
    return applyDotRelease(currentFret);
  }
  return applyNeckCell(target.fret);
}

/** One reachability row (the matrix the form's help note documents). */
export interface NeckReachabilityEntry {
  readonly from: NeckStringState;
  readonly gesture: 'neck-cell' | 'cap-toggle' | 'dot-release';
  readonly to: NeckStringState;
  /** The one-step gesture is INERT from the from-state: the row needs
   *  the two-step path (recorded: release the dot first). */
  readonly twoStep?: boolean;
}

/** The reachability matrix (pinned against the transition functions
 *  by the unit suite — a drift between matrix and functions reddens). */
export const NECK_REACHABILITY: readonly NeckReachabilityEntry[] = [
  { from: 'muted', gesture: 'neck-cell', to: 'fretted' },
  { from: 'muted', gesture: 'cap-toggle', to: 'open' },
  { from: 'open', gesture: 'neck-cell', to: 'fretted' },
  { from: 'open', gesture: 'cap-toggle', to: 'muted' },
  { from: 'fretted', gesture: 'dot-release', to: 'open' },
  { from: 'fretted', gesture: 'neck-cell', to: 'fretted' },
  { from: 'fretted', gesture: 'cap-toggle', to: 'muted', twoStep: true },
];

/**
 * Client coordinates → geometry units. Pure over a rect-like object
 * (the component passes getBoundingClientRect()) so the unit suite can
 * pin the conversion without a DOM; null on a degenerate rect.
 */
export function neckPointFromClient(
  clientX: number,
  clientY: number,
  rect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
  surface: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number } | null {
  if (
    rect.width <= 0 ||
    rect.height <= 0 ||
    surface.width <= 0 ||
    surface.height <= 0
  ) {
    return null;
  }
  return {
    x: ((clientX - rect.left) / rect.width) * surface.width,
    y: ((clientY - rect.top) / rect.height) * surface.height,
  };
}
