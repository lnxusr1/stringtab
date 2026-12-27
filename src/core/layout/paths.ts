/**
 * Pure glyph/beam geometry (P1.4/P1.5 shared).
 *
 * Everything here is a pure function of numbers → SVG path strings or
 * group plans: no DOM, no framework, fully unit-testable. The renderer
 * (src/app/render) consumes these; keeping the math in core means the
 * SVG layer stays a dumb painter and the geometry stays headless-
 * testable (task: "keep geometry math in testable pure functions").
 *
 * Rest glyphs are ENGRAVED STANDARD SHAPES (owner aesthetic lane —
 * the v1 polyline approximation is superseded): the band family is
 * a true-thickness band with crisp square terminals, the bars carry
 * subtle corner rounding. V4 OWNER-REFERENCE lane (third owner
 * report — "the symbols being used for 1/4, 1/8, and 1/16 are still
 * not following common notation"): the family follows the owner's
 * committed reference silhouettes (specs/screenshots/
 * symbol_quarter_note_rest.jpg, symbol_eigth_note_rest.jpg [owner's
 * filename typo, kept verbatim], symbol_sixteenth_note_rest.jpg):
 * the QUARTER is a curved zigzag — diagonal segments joined by
 * cubic S-bends — closing in a large crescent curl at the bottom
 * that sweeps open to the right; the EIGHTH is ONE round ball-hook
 * at the upper left flowing into a SINGLE long straight diagonal
 * (the v3 'slant body + stacked hook' is REPLACED); sixteenth and
 * finer stack two/three/four ball-hooks on that SAME diagonal.
 * V5 OWNER-FEEDBACK lane (fourth owner report — "the rests all look
 * correct except the 1/4 note rest... The quarter note rest doesn't
 * look like the image I shared" + "scaled down by about 30% of
 * their current sizes"): (1) the quarter is RE-MATCHED to the
 * reference's measured proportions (pixel-probed row runs: thin
 * zigzag stroke ↔ thick S-bend mass ↔ thin middle diagonal ↔ knob ↔
 * large tapered crescent — the band engine grew PER-NODE thickness
 * so one chain can carry the reference's thick-thin contrast);
 * (2) the WHOLE family is cut at FAMILY_SCALE_U = 0.7 (single
 * source constant in REST_GLYPH_METRICS: every u-multiple is
 * recorded as reference-space × family scale, re-tunable by editing
 * one number).
 * The band engine grew what the references need: curved segments
 * (cubic Béziers, G1-continuous nodes so the offset side stays
 * tangent-continuous with no join commands) and ball-hooks (round
 * blob merged into the stroke by positive-area contour overlap —
 * nonzero winding unions them, same-winding enforced by the
 * orientation guard). Whole/half bars keep their v1 shape; the v4
 * lane re-anchors them to the middle string line at the SystemView
 * call site (restGlyphPath's centerY contract is unchanged: the
 * caller owns the anchor). Proportions live in REST_GLYPH_METRICS
 * (unit multiples) so the pins and the artifact sheet read the
 * same numbers. 05 FR-3.4.2/F12.6.7 record the engraving-quality
 * posture lift; the before/after sheet lives in
 * specs/screenshots/rest-glyph-redesign.png (v4: reference | v3
 * before | v4 after).
 */

import {
  DURATION_BASES,
  type DurationBase,
  type NoteDuration,
} from '../model/duration';
import type { RulerTickLevel } from './types';

/** Round px to 2 decimals (layout output boundary contract). */
export function roundPx(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Tie arc (FR-12.5.4): a quadratic curve joining two tied notes,
 * arcing above them. `fromX/toX` are the tie endpoints, `y` the common
 * baseline (string-line y); the arc peaks `ARC_RISE_PX` above.
 */
export function tieArcPath(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): string {
  const midX = (fromX + toX) / 2;
  const peakY = Math.min(fromY, toY) - TIE_ARC_RISE_PX;
  return `M ${roundPx(fromX)} ${roundPx(fromY)} Q ${roundPx(midX)} ${roundPx(peakY)} ${roundPx(toX)} ${roundPx(toY)}`;
}

const TIE_ARC_RISE_PX = 10;

/**
 * Stem/beam plan for one measure's notes (FR-12.5).
 *
 * Stem rule (FR-12.5.1/3): every note except whole notes gets a stem;
 * isolated eighths take a stem only. Beam rule (FR-12.5.2): eighth =
 * one beam, sixteenth+ = a second (finer) beam; in mixed groups the
 * finer beam stops at its sub-run boundary while the coarser one
 * continues.
 *
 * Grouping rule (documented judgment call — 05 pins the look, not the
 * algorithm): consecutive beamable notes (eighth or finer) group
 * together; a group BREAKS at a beat boundary (floor(startSlot /
 * slotsPerBeat) changes), so beats stay visually separate.
 */
export interface BeamableNote {
  readonly base: DurationBase;
  readonly startSlot: number;
}

export interface BeamPlan {
  /** Input indices of the notes in this beam group. */
  readonly noteIndices: readonly number[];
  /** 0 = stem only (isolated), 1 = single beam, 2 = double beam. */
  readonly beamCount: 0 | 1 | 2;
  /** Every maximal contiguous sub-run of sixteenth-or-finer notes
   *  inside the group: each run carries its OWN partial second beam
   *  (owner review: a lone sixteenth inside a beamed group still reads
   *  as a sixteenth, and non-adjacent sixteenths get separate stubs,
   *  not one beam through the eighth between them). Empty when
   *  `beamCount` < 2. */
  readonly fineRuns: readonly (readonly number[])[];
}

const BEAMABLE_DENOMINATORS: ReadonlySet<DurationBase> = new Set([
  'eighth',
  'sixteenth',
  'thirty-second',
  'sixty-fourth',
]);

const FINER_BEAM_BASES: ReadonlySet<DurationBase> = new Set([
  'sixteenth',
  'thirty-second',
  'sixty-fourth',
]);

function isBeamable(base: DurationBase): boolean {
  return BEAMABLE_DENOMINATORS.has(base);
}

function isFinerBeam(base: DurationBase): boolean {
  return FINER_BEAM_BASES.has(base);
}

export function computeBeamPlans(
  notes: readonly BeamableNote[],
  slotsPerBeat: number,
): readonly BeamPlan[] {
  if (slotsPerBeat <= 0) {
    throw new RangeError(
      `computeBeamPlans: slotsPerBeat must be positive, got ${slotsPerBeat}`,
    );
  }

  const plans: BeamPlan[] = [];
  let group: number[] = [];

  const flushGroup = (): void => {
    if (group.length === 0) {
      return;
    }
    const groupNotes = group.map((index) => notes[index]);
    const beamCount: 0 | 1 | 2 =
      group.length === 1
        ? 0
        : groupNotes.some((note) => isFinerBeam(note.base))
          ? 2
          : 1;
    // Every maximal contiguous sub-run of sixteenth-or-finer notes
    // carries its own partial second beam — including LONE runs (a
    // sixteenth among eighths keeps its double beam) and separate
    // stubs for non-adjacent sixteenths (owner review).
    const fineRuns: number[][] = [];
    if (beamCount === 2) {
      let run: number[] = [];
      for (const index of group) {
        if (isFinerBeam(notes[index].base)) {
          run.push(index);
        } else {
          if (run.length > 0) {
            fineRuns.push(run);
          }
          run = [];
        }
      }
      if (run.length > 0) {
        fineRuns.push(run);
      }
    }
    plans.push({ noteIndices: group, beamCount, fineRuns });
    group = [];
  };

  let previousBeat = -1;
  for (const [index, note] of notes.entries()) {
    if (!isBeamable(note.base)) {
      flushGroup();
      previousBeat = -1;
      continue;
    }
    // ⚠ KNOWN LIMITATION (P1 review item 6, for the P3 notation
    // pass): grouping keys on floor(startSlot / slotsPerBeat), so a
    // note that STARTS before a beat boundary but SPANS it (a dotted
    // eighth across the beat, say) groups on the WRONG side — it lands
    // in the beat it starts in while the following note breaks the
    // group, producing beam groups that straddle beat boundaries.
    // Proper cross-beat splitting needs group-aware beat arithmetic;
    // documented as P3 work, not fixed here.
    const beat = Math.floor(note.startSlot / slotsPerBeat);
    if (previousBeat !== -1 && beat !== previousBeat) {
      flushGroup();
    }
    group.push(index);
    previousBeat = beat;
  }
  flushGroup();
  return plans;
}

/**
 * One flag of an isolated eighth-or-shorter stem (standard notation,
 * owner review): a curved wedge leaving the stem tip (down-stem) and
 * bulging right, stacking upward for double/triple/quad flags.
 */
export function flagPath(x: number, y: number): string {
  return [
    `M ${roundPx(x)} ${roundPx(y)}`,
    `C ${roundPx(x + 6)} ${roundPx(y - 1)}, ${roundPx(x + 7)} ${roundPx(y - 5)}, ${roundPx(x + 5)} ${roundPx(y - 8)}`,
    `C ${roundPx(x + 3)} ${roundPx(y - 6)}, ${roundPx(x + 2)} ${roundPx(y - 5)}, ${roundPx(x)} ${roundPx(y - 4)}`,
    'Z',
  ].join(' ');
}

/**
 * Horizontal beam as a filled quadrilateral between the outer stem
 * edges (FR-12.5.2 "beams span between the outer stem edges"). Stems
 * in a group share one length, so the beam is horizontal.
 */
export function beamPath(
  fromX: number,
  toX: number,
  y: number,
  thickness: number,
): string {
  const left = Math.min(fromX, toX);
  const right = Math.max(fromX, toX);
  return [
    `M ${roundPx(left)} ${roundPx(y)}`,
    `L ${roundPx(right)} ${roundPx(y)}`,
    `L ${roundPx(right)} ${roundPx(y + thickness)}`,
    `L ${roundPx(left)} ${roundPx(y + thickness)}`,
    'Z',
  ].join(' ');
}

/** Vertical stem line segment (from y1 to y2 at x). */
export function stemPath(x: number, y1: number, y2: number): string {
  return `M ${roundPx(x)} ${roundPx(y1)} L ${roundPx(x)} ${roundPx(y2)}`;
}

/** The family-scale constant (owner v5 feedback, verbatim: "scaled
 *  down by about 30% of their current sizes"): ONE number the whole
 *  glyph family is cut at — every u-multiple below (and the quarter
 *  chain nodes / hook-contour shape fractions) is recorded as its
 *  reference-space value × this, so a re-tune edits one line. */
const FAMILY_SCALE_U = 0.7;

/** Reference-space multiple → post-scale multiple (the family scale's
 *  single application point). */
const atScale = (valueU: number): number => valueU * FAMILY_SCALE_U;

/**
 * Rest glyph proportions (owner feedback lane — all values are
 * MULTIPLES OF unitPx, and unitPx IS the staff/line-spacing unit: the
 * renderer passes the layout's line spacing (SystemView's lineSpacing
 * primitive), so one unit == one staff space and the scale is
 * principled instead of a v1 constant. This closes the recorded unit
 * wart (06 ledger: SystemView used to pass unit=16 against a 20px
 * line spacing, so the family rendered ~25% off the staff).
 *
 * Recorded optical decisions (the before/after artifact sheet in
 * specs/screenshots/ is the owner's gate — these numbers are what a
 * reject would target). V5 = the owner-feedback round: the quarter is
 * re-matched to the reference's MEASURED proportions (pixel-probed
 * row runs of symbol_quarter_note_rest.jpg) and the WHOLE family is
 * cut at the single family-scale constant. Every value below is the
 * POST-SCALE multiple (reference-space value × familyScaleU); the
 * reference-space numbers live in the comments so a re-tune can find
 * them.
 *  - FAMILY SCALE (owner verbatim: "scaled down by about 30% of their
 *    current sizes"): familyScaleU 0.7 — ONE constant multiplied
 *    into every u-multiple (metrics below, the quarter chain nodes,
 *    the hook-contour shape fractions): single source, re-tunable by
 *    editing one number. At the default 20px line spacing the quarter
 *    renders ≈1.95u ≈ 39px tall (reference aspect held at 0.33);
 *  - bars: reference width 1.2u, height 0.36u, corner radius 0.08u →
 *    post-scale 0.84/0.252/0.056 — shape UNCHANGED (the v4 lane
 *    anchored them to the middle string line at the SystemView call
 *    site, whole hanging below / half above it). The post-scale
 *    half-width (0.42u = 8.4px) sits INSIDE the grid inset
 *    (slotWidth/2 = 11.2px), so a measure-onset bar never crosses the
 *    bar line (v4's 0.6u half-width did too — the scale only helps);
 *  - bandThicknessU reference 0.34u → post-scale 0.238u: the hook
 *    family's true PERPENDICULAR stroke thickness (the quarter no
 *    longer rides it — the reference's quarter is thin-stroked, see
 *    below);
 *  - QUARTER (v5 re-match): the reference's thick-thin profile per
 *    node (pixel-probed chords of the owner JPG). The SINGLE RECORD
 *    of the profile is the emitted chains' per-node `th` literals
 *    (reference multiples × familyScaleU): QUARTER_ZIGZAG
 *    0.14/0.32/0.56/0.16/0.16 (top diagonal / vertex / S-bend mass /
 *    middle diagonal / joint) and QUARTER_CURL 0.44/0.54/0.28/0.14
 *    (head/knob / belly / mid / tail flick) — the reference's mass
 *    chord is 0.56–0.64 of the glyph width (the v4 uniform 0.34u
 *    band read as a chunky squiggle against it). Vertex half-width
 *    is a CHAIN constant (0.30u reference); the crescent spans chain
 *    nodes 0.46u→1.44u reference (≈35% of the 2.79u glyph height —
 *    the task's "roughly a third"), belly sweeps left and the tail
 *    flicks out to the chain tip (+0.44u, +1.44u). G1 handles at
 *    quarterHandleU reference 0.26u; the vertex bend carries TIGHT
 *    handles (0.35) so it renders as the reference's rounded CORNER,
 *    not v4's wave-crest;
 *  - HOOK FAMILY (eighth-and-finer, reference silhouettes, owner
 *    "acceptable" — kept in kind, scaled): ONE long straight
 *    diagonal at the reference's lean (direction (−0.2496, +0.9684)
 *    ≈ 14.5° off vertical, top-right to bottom-left), top at
 *    reference (+0.32u, −1.22u), length 2.55u, with a sharp taper tip
 *    0.38u past the top along the diagonal axis; ball-hooks ride its
 *    UPPER portion on the west side: reference ball radius 0.24u,
 *    center offset 0.51u west of the axis, first ball at axis-distance
 *    0.42u, stack pitch 0.62u — post-scale the rim gap is 0.098u
 *    (1.96px at unit 20): RECORDED 1× LEGIBILITY CORNER — the gap
 *    shrinks with the family (the owner asked for the scale; his eye
 *    decides — the artifact sheet's 1× hook strip is the witness);
 *    hook k's tail merges into the diagonal with POSITIVE-area
 *    overlap (the far end sinks reference 0.06u inside the band) so
 *    nonzero winding unions it without hairlines. RECORDED REACHES
 *    (post-scale, sampled-ink verified in paths.test): top ink is the
 *    taper tip at ≈−1.11u — INSIDE the default 6-line staff band
 *    (±2.5u) at EVERY hook count with ≥1.3u of margin (the v4 ≥0.9u
 *    margin only grows at the smaller scale); left ink grows with the
 *    stack (−0.36u eighth → −0.69u 64th), right ink ≈+0.32u;
 *  - dotGapU: reference 0.18u → post-scale 0.126u: the renderer's dot
 *    rides this many units right of the glyph's right ink
 *    (restGlyphDotOffsetU) — clear of the bar AND of every silhouette
 *    at every duration.
 */
export const REST_GLYPH_METRICS = Object.freeze({
  /** The family-scale constant (owner v5: "scaled down by about 30%
   *  of their current sizes"): every u-multiple in this family is
   *  recorded as reference-space × this. Pinned in paths.test. */
  familyScaleU: FAMILY_SCALE_U,
  barWidthU: atScale(1.2),
  barHeightU: atScale(0.36),
  barCornerRU: atScale(0.08),
  bandThicknessU: atScale(0.34),
  /** Quarter bend handle length (G1 tangent handles along the zigzag
   *  and crescent chains — reference 0.26u). */
  quarterHandleU: atScale(0.26),
  /** Hook-family diagonal: top vertex, direction (unit), length. */
  hookDiagTopXU: atScale(0.32),
  hookDiagTopYU: atScale(-1.22),
  hookDiagDirXU: -0.2496,
  hookDiagDirYU: 0.9684,
  hookDiagLenU: atScale(2.55),
  /** Taper tip extension past the diagonal top, along the axis. */
  hookTipExtU: atScale(0.38),
  /** Ball-hook: blob radius, west offset from the diagonal axis,
   *  first-ball axis distance, stack pitch (reference multiples). */
  hookBallRadiusU: atScale(0.24),
  hookBallOffsetU: atScale(0.51),
  hookFirstSU: atScale(0.42),
  hookPitchU: atScale(0.62),
  /** How deep a tail's far end sinks inside the band (positive-area
   *  union, no hairline) and the notch/merge spans along the axis. */
  hookTailDepthU: atScale(0.06),
  hookNotchSpanU: atScale(0.2),
  hookLowerTailSpanU: atScale(0.34),
  /** Recorded right-ink reaches the dot offset must clear (sampled-
   *  ink verified in paths.test; reference multiples × family scale). */
  quarterRightInkU: atScale(0.5),
  hookRightInkU: atScale(0.45),
  dotGapU: atScale(0.18),
});

interface Pt {
  readonly x: number;
  readonly y: number;
}

function add(a: Pt, b: Pt): Pt {
  return { x: a.x + b.x, y: a.y + b.y };
}

function scale(v: Pt, s: number): Pt {
  return { x: v.x * s, y: v.y * s };
}

/** 90° rotation, consistent across the module (SVG y-down). */
function perp(v: Pt): Pt {
  return { x: -v.y, y: v.x };
}

function unitVec(v: Pt): Pt {
  const len = Math.hypot(v.x, v.y);
  if (len === 0) {
    throw new RangeError('restGlyphPath: degenerate zero-length segment');
  }
  return { x: v.x / len, y: v.y / len };
}

/** Centerline node of a curved band: position, unit tangent (G1 —
 *  shared by both adjacent segments) and the in/out handle lengths
 *  that place the cubic controls. A shared tangent is what keeps the
 *  offset sides tangent-continuous across nodes, so a curved band
 *  needs NO join commands between segments (the v3 band engine's
 *  round-join arcs + cubic fillets existed only to paper over
 *  polyline kinks; v4's centerlines are smooth by construction). */
interface ChainNode {
  readonly p: Pt;
  readonly t: Pt;
  readonly inLen: number;
  readonly outLen: number;
  /** Per-node PERPENDICULAR band thickness (px at the conversion):
   *  one chain can carry a thickness profile — the reference quarter's
   *  thick-thin contrast (thin diagonals ↔ thick belly mass ↔
   *  tapered tail) is ONE band, not stacked ones. A node carries a
   *  SINGLE thickness shared by both adjacent segments' offset sides,
   *  so the offset chain stays G1 exactly as a constant-thickness
   *  band's does. */
  readonly th: number;
}

interface CubicSeg {
  readonly p0: Pt;
  readonly c0: Pt;
  readonly c1: Pt;
  readonly p1: Pt;
}

function chainCubics(chain: readonly ChainNode[]): CubicSeg[] {
  const segs: CubicSeg[] = [];
  for (let i = 0; i + 1 < chain.length; i += 1) {
    const a = chain[i];
    const b = chain[i + 1];
    segs.push({
      p0: a.p,
      c0: add(a.p, scale(a.t, a.outLen)),
      c1: add(b.p, scale(b.t, -b.inLen)),
      p1: b.p,
    });
  }
  return segs;
}

/**
 * Filled band around a CURVED centerline — the v4 engraved stroke.
 *
 * Each cubic segment is offset by moving all four controls by the
 * node normal (perpendicular of the shared tangent) at their node:
 * endpoints AND their adjacent controls shift by the SAME vector, so
 * the offset curve's tangents equal the centerline's (tangent
 * preservation under a per-node shift) — the offset chain stays G1
 * and no join commands appear. Terminals are crisp square cuts across
 * the end node's offset pair (the v1/v3 terminal contract kept).
 *
 * Winding: the fill is a single contour per call; restGlyphPath's
 * orientation guard merges multi-contour glyphs with nonzero winding,
 * so overlapping contours must share a sign — reverseContourPath
 * flips one when the guard says so.
 *
 * Thickness: per NODE (chain[i].th, px at the call site) — the v5
 * band engine grew a thickness profile so one chain can taper the way
 * the owner's reference quarter does. The offset is still a per-node
 * shift of the node normal, so tangent preservation (and therefore
 * G1 continuity of both offset sides) is unchanged from the
 * constant-thickness band.
 */
function curvedBandOutline(chain: readonly ChainNode[]): string {
  const segs = chainCubics(chain);
  const half = (i: number): number => chain[i].th / 2;
  const normals = chain.map((n) => perp(n.t));
  const off = (p: Pt, nodeIndex: number, side: 1 | -1): Pt =>
    add(p, scale(normals[nodeIndex], side * half(nodeIndex)));
  const parts: string[] = [];
  const pushC = (seg: CubicSeg, i: number, side: 1 | -1): void => {
    const c0 = off(seg.c0, i, side);
    const c1 = off(seg.c1, i + 1, side);
    const p1 = off(seg.p1, i + 1, side);
    parts.push(
      `C ${roundPx(c0.x)} ${roundPx(c0.y)}, ${roundPx(c1.x)} ${roundPx(c1.y)}, ${roundPx(p1.x)} ${roundPx(p1.y)}`,
    );
  };
  const push = (cmd: string, p: Pt): void => {
    parts.push(`${cmd} ${roundPx(p.x)} ${roundPx(p.y)}`);
  };
  // Forward side (+1): chain start → chain end.
  push('M', off(chain[0].p, 0, 1));
  for (const [i, seg] of segs.entries()) {
    pushC(seg, i, 1);
  }
  // Far terminal: crisp square cut across the end node's offset pair.
  const last = chain.length - 1;
  push('L', off(chain[last].p, last, -1));
  // Backward side (-1): end → start, controls reversed per cubic.
  for (let i = segs.length - 1; i >= 0; i -= 1) {
    const seg = segs[i];
    const c1 = off(seg.c1, i + 1, -1);
    const c0 = off(seg.c0, i, -1);
    const p0 = off(seg.p0, i, -1);
    parts.push(
      `C ${roundPx(c1.x)} ${roundPx(c1.y)}, ${roundPx(c0.x)} ${roundPx(c0.y)}, ${roundPx(p0.x)} ${roundPx(p0.y)}`,
    );
  }
  parts.push('Z');
  return parts.join(' ');
}

/** Shoelace sign of a contour's command ENDPOINTS (winding guard).
 *  Control pairs are skipped per command shape so the polygon stays
 *  the boundary skeleton — enough to detect winding flips. */
function contourWindingSign(path: string): number {
  const tokens = path.match(/[MLACZ]|-?\d*\.?\d+/g);
  if (tokens === null) {
    return 0;
  }
  const points: Pt[] = [];
  let i = 0;
  let cursor: Pt = { x: 0, y: 0 };
  const take = (): number => Number(tokens[i++]);
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M' || cmd === 'L') {
      cursor = { x: take(), y: take() };
      points.push(cursor);
    } else if (cmd === 'C') {
      take();
      take();
      take();
      take(); // two control pairs
      cursor = { x: take(), y: take() };
      points.push(cursor);
    } else if (cmd === 'A') {
      take();
      take();
      take();
      take();
      take(); // rx ry rot large sweep
      cursor = { x: take(), y: take() };
      points.push(cursor);
    } else if (cmd === 'Z') {
      // close: the shoelace wraps last→first automatically
    }
  }
  let area = 0;
  for (let j = 0; j < points.length; j += 1) {
    const a = points[j];
    const b = points[(j + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area === 0 ? 0 : Math.sign(area);
}

/**
 * Reverse a contour's command sequence (the winding guard's flip):
 * re-emit the same geometry traversed the other way — cubics swap
 * control pairs, lines swap endpoints, arcs flip their sweep flag,
 * and the start moves to the last endpoint. Nonzero fill unions
 * same-winding contours and HOLES opposite-winding overlaps, so every
 * contour of a multi-contour glyph must share the first contour's
 * sign (the v3 band engine's reverseCenterline, grown to the command
 * level now that contours carry cubics and arcs).
 */
function reverseContourPath(path: string): string {
  const tokens = path.match(/[MLACZ]|-?\d*\.?\d+/g) ?? [];
  const segs: { cmd: string; nums: number[]; from: Pt; to: Pt }[] = [];
  let i = 0;
  let cursor: Pt = { x: 0, y: 0 };
  while (i < tokens.length) {
    const cmd = tokens[i++];
    const count = cmd === 'C' ? 6 : cmd === 'A' ? 7 : cmd === 'Z' ? 0 : 2;
    const nums = tokens.slice(i, i + count).map(Number);
    i += count;
    const to: Pt =
      count >= 2 ? { x: nums[count - 2], y: nums[count - 1] } : cursor;
    segs.push({ cmd, nums, from: cursor, to });
    cursor = to;
  }
  if (segs.length === 0) {
    return path;
  }
  const last = segs[segs.length - 1].to;
  const parts: string[] = [`M ${roundPx(last.x)} ${roundPx(last.y)}`];
  for (let s = segs.length - 1; s >= 0; s -= 1) {
    const seg = segs[s];
    const n = seg.nums;
    if (seg.cmd === 'C') {
      parts.push(
        `C ${roundPx(n[2])} ${roundPx(n[3])}, ${roundPx(n[0])} ${roundPx(n[1])}, ${roundPx(seg.from.x)} ${roundPx(seg.from.y)}`,
      );
    } else if (seg.cmd === 'A') {
      parts.push(
        `A ${roundPx(n[0])} ${roundPx(n[1])} 0 ${n[2]} ${1 - n[4]} ${roundPx(seg.from.x)} ${roundPx(seg.from.y)}`,
      );
    } else if (seg.cmd === 'L') {
      parts.push(`L ${roundPx(seg.from.x)} ${roundPx(seg.from.y)}`);
    }
    // 'M' only ever starts the contour — never re-emitted.
  }
  parts.push('Z');
  return parts.join(' ');
}

/** The orientation guard's single decision: keep a contour, or flip
 *  it to the glyph's reference winding sign. */
function orientTo(contour: string, referenceSign: number): string {
  return contourWindingSign(contour) === referenceSign
    ? contour
    : reverseContourPath(contour);
}

/** Ball-hook arc angles (radians, y-down): the tail leaves the blob
 *  at BALL_TOP (northeast shoulder) and merges back at BALL_BOTTOM
 *  (southeast); the exposed ball arc runs the long way over the west
 *  between them, so the hidden span is exactly where the tail band
 *  overlaps (positive-area union, no hairline). */
const BALL_TOP_ANGLE = -Math.PI / 3;
const BALL_BOTTOM_ANGLE = (53 * Math.PI) / 180;

/** Quarter zigzag centerline (REFERENCE units × family scale, y-down,
 *  anchor-relative): the v5 re-match to the owner JPG's measured row
 *  runs — steep top diagonal (≈41° off horizontal, chord 0.043 of the
 *  glyph height) to a rounded CORNER vertex at (0.30, −0.65) [tight
 *  handles: the v4 loose ones rendered a wave-crest, not a vertex],
 *  an S-bend back left whose belly is the reference's THICK mass
 *  (chain th 0.56 reference — probed chord 0.56–0.64 of the width),
 *  a thin middle diagonal running down-right into the crescent
 *  joint. Handle lengths are fractions of quarterHandleU; th is the
 *  per-node perpendicular thickness (reference multiple × family
 *  scale). Positions/thicknesses are reference-space ×
 *  FAMILY_SCALE_U — the single family-scale source; the th literals
 *  below (0.14/0.32/0.56/0.16/0.16) ARE the thickness record —
 *  docblocks and specs quote them, they never re-state folklore. */
const QUARTER_ZIGZAG: readonly ChainNode[] = [
  {
    p: { x: atScale(-0.4), y: atScale(-1.25) },
    t: { x: 0.759, y: 0.651 },
    inLen: 0,
    outLen: 0.55,
    th: atScale(0.14),
  },
  {
    p: { x: atScale(0.3), y: atScale(-0.65) },
    t: { x: 0.05, y: 0.9987 },
    inLen: 0.25,
    outLen: 0.25,
    th: atScale(0.32),
  },
  {
    p: { x: atScale(-0.22), y: atScale(-0.19) },
    t: { x: 0, y: 1 },
    inLen: 0.6,
    outLen: 0.4,
    th: atScale(0.56),
  },
  {
    p: { x: atScale(0.1), y: atScale(0.15) },
    t: { x: 0.695, y: 0.72 },
    inLen: 0.35,
    outLen: 0.35,
    th: atScale(0.16),
  },
  {
    p: { x: atScale(0.38), y: atScale(0.44) },
    t: { x: 0.695, y: 0.72 },
    inLen: 0.5,
    outLen: 0,
    th: atScale(0.16),
  },
];

/** Quarter crescent curl centerline (reference units × family scale):
 *  starts at the zigzag's last terminal with a THICK head (chain th
 *  0.44 — its cap corner protrudes right as the reference's knob at
 *  ≈0.97 of the width, 0.64 of the height), sweeps the belly left at
 *  0.54 (the reference's thickest band, ≈0.19 of the glyph height),
 *  tapers through 0.28 at the mid and flicks the tail out bottom-right
 *  at 0.14 at the tip (the reference tail chord falls 0.30 → 0.03 of
 *  the width over the last 0.1 of the height). Curl spans chain nodes
 *  0.46→1.44 reference ≈ 35% of the glyph height (0.98u/2.79u);
 *  the th literals
 *  below (0.44/0.54/0.28/0.14) ARE the thickness record. The curl
 *  head overlaps the zigzag terminal so the union shows no seam at
 *  the joint. */
const QUARTER_CURL: readonly ChainNode[] = [
  {
    p: { x: atScale(0.36), y: atScale(0.46) },
    t: { x: -0.867, y: 0.499 },
    inLen: 0,
    outLen: 0.5,
    th: atScale(0.44),
  },
  {
    p: { x: atScale(-0.26), y: atScale(0.72) },
    t: { x: -0.1, y: 0.995 },
    inLen: 0.7,
    outLen: 0.7,
    th: atScale(0.54),
  },
  {
    p: { x: atScale(-0.06), y: atScale(1.12) },
    t: { x: 0.62, y: 0.785 },
    inLen: 0.7,
    outLen: 0.7,
    th: atScale(0.28),
  },
  {
    p: { x: atScale(0.44), y: atScale(1.44) },
    t: { x: 0.86, y: 0.51 },
    inLen: 0.7,
    outLen: 0,
    th: atScale(0.14),
  },
];

/** Scale a unit-multiple chain to px at the anchor, handles and
 *  per-node thicknesses in px. */
function pxChain(
  chain: readonly ChainNode[],
  cx: number,
  cy: number,
  unitPx: number,
  handleU: number,
): ChainNode[] {
  return chain.map((n) => ({
    p: { x: cx + n.p.x * unitPx, y: cy + n.p.y * unitPx },
    t: n.t,
    inLen: n.inLen * handleU * unitPx,
    outLen: n.outLen * handleU * unitPx,
    th: n.th * unitPx,
  }));
}

/** QUARTER (v5): curved zigzag + bottom crescent curl, two bands
 *  unioned by nonzero winding (the curl's thick head overlaps the
 *  zigzag terminal; both carry per-node thickness profiles). */
function quarterPath(cx: number, cy: number, unitPx: number): string {
  const m = REST_GLYPH_METRICS;
  const zig = curvedBandOutline(
    pxChain(QUARTER_ZIGZAG, cx, cy, unitPx, m.quarterHandleU),
  );
  const curl = curvedBandOutline(
    pxChain(QUARTER_CURL, cx, cy, unitPx, m.quarterHandleU),
  );
  return [zig, orientTo(curl, contourWindingSign(zig))].join(' ');
}

interface HookGeom {
  vt: Pt;
  d: Pt;
  east: Pt;
  tip: Pt;
  vb: Pt;
}

/** Hook-family frame: the diagonal's top vertex, unit direction,
 *  east perpendicular, taper tip and bottom vertex (units). */
function hookGeometry(m: typeof REST_GLYPH_METRICS): HookGeom {
  const d = { x: m.hookDiagDirXU, y: m.hookDiagDirYU };
  const vt = { x: m.hookDiagTopXU, y: m.hookDiagTopYU };
  return {
    vt,
    d,
    east: scale(perp(d), -1),
    tip: add(vt, scale(d, -m.hookTipExtU)),
    vb: add(vt, scale(d, m.hookDiagLenU)),
  };
}

/**
 * ONE ball-hook + its share of the diagonal (hook k, 0-based).
 *
 * k = 0 carries the taper tip and the diagonal itself in the SAME
 * contour (the reference's top hook flows into the long diagonal —
 * one stroke, one sharp tip); the tail's underside meets the
 * diagonal's left edge at the notch, sunk `hookTailDepthU` inside the
 * band so the union has positive overlap. k ≥ 1 is ball + tail alone:
 * the tail merges into the diagonal's left edge at hookNotchSpanU
 * above the ball and sinks back inside the band at
 * hookLowerTailSpanU — the reference's stacked-hook pitch.
 */
function hookContour(
  k: number,
  g: HookGeom,
  m: typeof REST_GLYPH_METRICS,
  at: (p: Pt) => Pt,
): string {
  const r = m.hookBallRadiusU;
  const halfBand = m.bandThicknessU / 2;
  const inside = -(halfBand - m.hookTailDepthU);
  const s = m.hookFirstSU + k * m.hookPitchU;
  const axis = add(g.vt, scale(g.d, s));
  const ball = add(axis, scale(g.east, -m.hookBallOffsetU));
  const jt = add(ball, {
    x: r * Math.cos(BALL_TOP_ANGLE),
    y: r * Math.sin(BALL_TOP_ANGLE),
  });
  const jb = add(ball, {
    x: r * Math.cos(BALL_BOTTOM_ANGLE),
    y: r * Math.sin(BALL_BOTTOM_ANGLE),
  });
  // Arc tangent at jb (increasing-angle direction) — the bottom edge
  // joins the exposed ball arc tangent-continuous here.
  const arcT = {
    x: -Math.sin(BALL_BOTTOM_ANGLE),
    y: Math.cos(BALL_BOTTOM_ANGLE),
  };
  const rPx = Math.hypot(at(ball).x - at(jt).x, at(ball).y - at(jt).y);
  const parts: string[] = [`M ${roundPx(at(jt).x)} ${roundPx(at(jt).y)}`];
  const cubic = (c0: Pt, c1: Pt, p: Pt): void => {
    const a = at(c0);
    const b = at(c1);
    const e = at(p);
    parts.push(
      `C ${roundPx(a.x)} ${roundPx(a.y)}, ${roundPx(b.x)} ${roundPx(b.y)}, ${roundPx(e.x)} ${roundPx(e.y)}`,
    );
  };
  const line = (p: Pt): void => {
    const a = at(p);
    parts.push(`L ${roundPx(a.x)} ${roundPx(a.y)}`);
  };
  if (k === 0) {
    // Top edge: ball shoulder → sharp taper tip (the reference's
    // pointed tip sits on the diagonal axis, extended past the top).
    const leave = unitVec({ x: arcT.x + 0.82, y: arcT.y - 0.57 });
    cubic(
      add(jt, scale(leave, atScale(0.3))),
      add(g.tip, scale(unitVec({ x: 0.55, y: -0.83 }), atScale(-0.2))),
      g.tip,
    );
    // The diagonal: right edge down, square cap across, left edge up
    // to the notch (the taper makes both edges meet at the tip).
    line(add(g.vb, scale(g.east, halfBand)));
    line(add(g.vb, scale(g.east, -halfBand)));
    const notch = add(
      add(g.vt, scale(g.d, m.hookFirstSU - atScale(0.07))),
      scale(g.east, inside),
    );
    line(notch);
    // Bottom edge: notch → ball's southeast shoulder.
    cubic(
      add(
        notch,
        scale(unitVec({ x: jb.x - notch.x, y: jb.y - notch.y }), atScale(0.12)),
      ),
      add(jb, scale(arcT, atScale(-0.12))),
      jb,
    );
  } else {
    const merge = add(
      add(g.vt, scale(g.d, s - m.hookNotchSpanU)),
      scale(g.east, inside),
    );
    const notch = add(
      add(g.vt, scale(g.d, s - m.hookLowerTailSpanU)),
      scale(g.east, inside),
    );
    const leave = unitVec({ x: arcT.x + 0.6, y: arcT.y - 0.8 });
    cubic(
      add(jt, scale(leave, atScale(0.2))),
      add(merge, scale(unitVec({ x: 0.6, y: -0.8 }), atScale(-0.12))),
      merge,
    );
    line(notch);
    cubic(
      add(
        notch,
        scale(unitVec({ x: jb.x - notch.x, y: jb.y - notch.y }), atScale(0.12)),
      ),
      add(jb, scale(arcT, atScale(-0.12))),
      jb,
    );
  }
  // Exposed ball arc: the long way (west) from jb back to jt.
  const end = at(jt);
  parts.push(
    `A ${roundPx(rPx)} ${roundPx(rPx)} 0 1 1 ${roundPx(end.x)} ${roundPx(end.y)}`,
  );
  parts.push('Z');
  return parts.join(' ');
}

/** HOOK FAMILY (v4): one long straight diagonal + one..four
 *  ball-hooks stacked along its upper portion (the owner's reference
 *  silhouettes). Contour count grows 1 + 2·(hookCount − 1): the top
 *  hook chains onto the diagonal; every further hook adds a ball +
 *  tail contour (unioned by nonzero winding). */
function hookFamilyPath(
  cx: number,
  cy: number,
  unitPx: number,
  hookCount: number,
): string {
  const m = REST_GLYPH_METRICS;
  const g = hookGeometry(m);
  const at = (p: Pt): Pt => ({
    x: cx + p.x * unitPx,
    y: cy + p.y * unitPx,
  });
  const contours = [hookContour(0, g, m, at)];
  const referenceSign = contourWindingSign(contours[0]);
  for (let k = 1; k < hookCount; k += 1) {
    contours.push(orientTo(hookContour(k, g, m, at), referenceSign));
  }
  return contours.join(' ');
}

/**
 * Rest glyph path centered at (centerX, centerY), scaled by
 * `unitPx` (the staff/line-spacing unit — the renderer passes the
 * layout's line spacing). centerX is the ONSET COLUMN: the same tick
 * column note stems ride (layoutTrack's note.x), NOT the covered
 * span's center — the owner feedback lane moved the rest onto its
 * onset so a decomposition run reads left-to-right like notes. The
 * glyph's ink is centered on that column; restGlyphDotOffsetU gives
 * the renderer the per-duration right reach so dots clear the glyph.
 *
 * centerY is the CALLER-OWNED anchor (v4 owner report): the whole/half
 * bars must hang/sit on the middle STRING LINE, so the SystemView call
 * site derives that line from the staff's string lines and passes it
 * here (v3 passed the rest's stored staff-center y, which left both
 * bars floating in the middle space — "the alignment is off on those
 * two"); quarter-and-finer keep the family's centered staff posture.
 *
 * V5 silhouettes per the owner's reference JPGs (v4 KINDS, the quarter
 * re-matched to the reference's measured proportions and the whole
 * family cut at familyScaleU; REST_GLYPH_METRICS records every optical
 * decision; the 05 FR-3.4.2 amendment quotes the owner verbatim):
 *  - whole:   crisp bar hanging BELOW the anchor line
 *  - half:    crisp bar sitting ABOVE the anchor line
 *  - quarter: curved zigzag closing in a bottom crescent curl
 *  - eighth:  one ball-hook flowing into a single long diagonal
 *  - sixteenth+: two/three/four ball-hooks on the same diagonal
 * Dots are the renderer's addition (it knows the text metrics); this
 * function draws the glyph body only (triplet rests carry no body
 * marker — the renderer's existing treatment, unchanged).
 */
export function restGlyphPath(
  duration: NoteDuration,
  centerX: number,
  centerY: number,
  unitPx: number,
): string {
  const m = REST_GLYPH_METRICS;

  if (duration.base === 'whole' || duration.base === 'half') {
    const barWidth = unitPx * m.barWidthU;
    const barHeight = unitPx * m.barHeightU;
    const left = centerX - barWidth / 2;
    // Semantics unchanged from v1: whole hangs BELOW the anchor line,
    // half sits ABOVE it — the v4 lane moves the LINE (the middle
    // string line), not the shape.
    const top = duration.base === 'whole' ? centerY : centerY - barHeight;
    return roundedBarPath(
      left,
      top,
      barWidth,
      barHeight,
      unitPx * m.barCornerRU,
    );
  }

  if (duration.base === 'quarter') {
    return quarterPath(centerX, centerY, unitPx);
  }

  const baseIndex = DURATION_BASES.indexOf(duration.base);
  return hookFamilyPath(centerX, centerY, unitPx, Math.max(0, baseIndex - 2));
}

/** The renderer's dot x-offset for a rest, in units of `unitPx`, from
 *  the onset column: the glyph's right ink reach plus dotGapU. The
 *  dot ride stays a renderer concern (it owns the text metrics); this
 *  is the glyph-side half of the handshake so the call site never
 *  re-derives the ink width. V4 reaches are RECORDED per silhouette
 *  family (sampled-ink verified in paths.test): the hook family's
 *  right ink is its taper tip + diagonal shoulder, the quarter's its
 *  zigzag vertex shoulder — hooks stack along the diagonal now, so
 *  the hook family's reach no longer grows with hook count (the v3
 *  rightward cascade is gone with the v3 hooks). */
export function restGlyphDotOffsetU(duration: NoteDuration): number {
  const m = REST_GLYPH_METRICS;
  if (duration.base === 'whole' || duration.base === 'half') {
    return m.barWidthU / 2 + m.dotGapU;
  }
  const reachU =
    duration.base === 'quarter' ? m.quarterRightInkU : m.hookRightInkU;
  return reachU + m.dotGapU;
}
/** Crisp bar with SUBTLE corner rounding (whole/half rests): the
 *  radius is a small fraction of the bar height — engraved, not
 *  bubbly. Corners are exact quarter arcs. */
function roundedBarPath(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): string {
  const r = Math.min(radius, height / 2, width / 2);
  return [
    `M ${roundPx(x + r)} ${roundPx(y)}`,
    `L ${roundPx(x + width - r)} ${roundPx(y)}`,
    `A ${roundPx(r)} ${roundPx(r)} 0 0 1 ${roundPx(x + width)} ${roundPx(y + r)}`,
    `L ${roundPx(x + width)} ${roundPx(y + height - r)}`,
    `A ${roundPx(r)} ${roundPx(r)} 0 0 1 ${roundPx(x + width - r)} ${roundPx(y + height)}`,
    `L ${roundPx(x + r)} ${roundPx(y + height)}`,
    `A ${roundPx(r)} ${roundPx(r)} 0 0 1 ${roundPx(x)} ${roundPx(y + height - r)}`,
    `L ${roundPx(x)} ${roundPx(y + r)}`,
    `A ${roundPx(r)} ${roundPx(r)} 0 0 1 ${roundPx(x + r)} ${roundPx(y)}`,
    'Z',
  ].join(' ');
}

/** Ruler tick stroke lengths by level (FR-12.4.2 hierarchy). */
export const RULER_TICK_LENGTH_PX: Record<RulerTickLevel, number> = {
  beat: 10,
  subdivision: 7,
  slot: 4,
};

/** Arrow-head geometry for the brush mark (FR-12.6.8): open V wings,
 *  head length down from the tip, half-width each side. */
export const BRUSH_ARROW_HEAD_LENGTH_PX = 4;
export const BRUSH_ARROW_HEAD_WIDTH_PX = 3;

/**
 * Brush/strum mark (FR-12.6.8 — owner oracle: "drawing across the
 * strings makes sense", then "the brush should be a straight arrow
 * going straight up rather than the squiggly line"): a STRAIGHT
 * vertical shaft from `toY` (bottom, the span's far end) up to
 * `fromY` (top, the arrow's TIP) on the column axis `x`, with an open
 * V head at the top pointing up.
 *
 * Shape decisions (recorded): the shaft sits ON the axis and its
 * endpoints ARE the span the layout pins (the stack's string range;
 * a single-note brush spans the whole staff), so the renderer's bbox
 * and the span agree exactly; the head wings sit below the tip so
 * the y-extent stays the span (the tip is the topmost point).
 *
 * Caveat (recorded, review round): the y-extent invariant holds
 * whenever the span exceeds the head length (4px) — a shorter span
 * would push the wings below the bottom endpoint. The layout's string
 * spacing makes shorter spans unreachable; no guard, just the record.
 *
 * Degenerate span (fromY >= toY — cannot arise from the layout's span
 * rules, defensive only): the shaft alone, no head.
 */
export function brushArrowPath(x: number, fromY: number, toY: number): string {
  const shaft = `M ${roundPx(x)} ${roundPx(toY)} L ${roundPx(x)} ${roundPx(fromY)}`;
  // Span convention: fromY is the TOP (tip), toY the bottom — the
  // shaft runs bottom→top, so the degenerate guard is the span's sign.
  if (toY - fromY <= 0) {
    return shaft;
  }
  const head =
    ` M ${roundPx(x - BRUSH_ARROW_HEAD_WIDTH_PX)} ${roundPx(fromY + BRUSH_ARROW_HEAD_LENGTH_PX)}` +
    ` L ${roundPx(x)} ${roundPx(fromY)}` +
    ` L ${roundPx(x + BRUSH_ARROW_HEAD_WIDTH_PX)} ${roundPx(fromY + BRUSH_ARROW_HEAD_LENGTH_PX)}`;
  return shaft + head;
}

/**
 * Arrow head as a filled triangle (P3.2 technique glyphs: bend/release
 * direction, slide terminations, tremolo-bar double arrows).
 *
 * The tip sits at (x, y); the base center lies `length` px BEHIND the
 * tip along `angle` (radians: 0 = pointing right, −π/2 = up,
 * +π/2 = down); the base corners offset ±`halfWidth` perpendicular.
 */
export function arrowHeadPath(
  x: number,
  y: number,
  angle: number,
  length: number,
  halfWidth: number,
): string {
  const baseX = x - Math.cos(angle) * length;
  const baseY = y - Math.sin(angle) * length;
  const perpX = -Math.sin(angle) * halfWidth;
  const perpY = Math.cos(angle) * halfWidth;
  return [
    `M ${roundPx(x)} ${roundPx(y)}`,
    `L ${roundPx(baseX + perpX)} ${roundPx(baseY + perpY)}`,
    `L ${roundPx(baseX - perpX)} ${roundPx(baseY - perpY)}`,
    'Z',
  ].join(' ');
}
