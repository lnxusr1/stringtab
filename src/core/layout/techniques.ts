/**
 * Technique glyph placement plans (P3.2; FR-4.x vocabulary, FR-12.6
 * glyph shapes).
 *
 * Pure geometry: a measure's laid-out notes + the staff-top y become a
 * list of glyph plans the SVG renderer paints without doing math of
 * its own (same contract as ties.ts / beamSegments.ts). All glyphs
 * live ABOVE the staff, inside the layout's technique band
 * (metrics.ts TECHNIQUE_ZONE_TOP_PX) or between string lines — never
 * ON a fret number (the band exists exactly so these do not collide
 * with the ruler ticks) and never in the stem/beam zone below
 * (FR-12.5.1 owns that space). The ONE exception is the brush/strum
 * mark (FR-12.6.8): it crosses the string range BY DESIGN and is
 * painted BEHIND the note glyphs, so the digits' knockouts win the
 * z-order and no digit is ever obscured (recorded decision).
 *
 * Glyph vocabulary per FR-12.6 + the §11 bend conventions:
 *  - bend: vertical contour stroke rising from the note's string line
 *    into the band + up arrow head + ratio label (1/4, 1/2, 3/4, 1 —
 *    §11 whole-tone fractions; label absent = direction-only, the
 *    TEF record carries no magnitude, notes §15f).
 *  - bend-release: the release is a SEPARATE event (FR-4.1: a bend
 *    glyph never carries a return path) — a compact down-pointing
 *    arrow + fraction in the band (mockup/§11: "down-pointing arrow
 *    plus the fraction of how far down").
 *  - hammer-on / pull-off: arc + letter (h / p) over the joined notes
 *    (FR-12.6.1). The TEF effect rides the STARTING note (the TEF /
 *    TablEdit convention: an effect extends FORWARD from its note),
 *    so the join runs from the effect-carrying note to the nearest
 *    following same-string note; no joinable successor degrades to a
 *    letter-only marker above the note. Owner review (post-P4): the
 *    app used to MIRROR this (origin = preceding note), flipping
 *    every glyph against the exported .tef.
 *  - slide: straight line + arrow head + letter (s) (FR-12.6.2).
 *    Same forward join rules as h/p — and the owner's same-string
 *    rule: a slide crosses strings never (physically impossible), so
 *    the target is the nearest following same-string note.
 *  - tremolo bar: FR-4.2 names the technique but FR-12.6 pins NO
 *    glyph for it — documented judgment call: a double-headed
 *    vertical arrow in the band (the bar goes up AND down). Owner
 *    question recorded in tef-format-notes.md §17 if TablEdit parity
 *    demands a different mark.
 *  - vibrato: "∼" suffix on the fret number (FR-12.6.4) — a fret-label
 *    decoration, not a band glyph (see fretLabelDecoration).
 *  - harmonics: "<n>" wrap on the fret number (FR-12.6.4).
 *  - palm-mute: "P.M." marker above the staff at the note's column
 *    (FR-12.6.4 "palm-mute marker above the staff"; mockup styling:
 *    small, bold, muted).
 *  - brush/strum (FR-12.6.8 — owner oracle answer, brush lane:
 *    "drawing across the strings makes sense", and on the shape the
 *    owner's second ruling, verbatim: "the brush should be a straight
 *    arrow going straight up rather than the squiggly line"): a
 *    STRAIGHT arrow pointing up, drawn ACROSS THE STRINGS of the chord
 *    stack at the brush note's column. DECISIONS RECORDED:
 *     - SHAPE/AXIS: the shaft sits ON the brush note's column + 11px
 *       — clear of the fret digits' LABEL edge (a 1-digit label is
 *       ~13.5px wide, ±6.75 from centre) AND of the stack's stem
 *       (which rides the onset column). HONEST MARGIN (review round):
 *       the knockout rect pads the label by 2px per side (±8.75 for a
 *       1-digit label) — the shaft's ink (±0.6 for the 1.2px stroke)
 *       clears that edge outright (axis−0.6 ≈ +10.4); the head's LEFT
 *       WING tip (axis−3 ≈ +8, ink to ≈ +7.4) overlaps the padding by
 *       ~1.35px on the top-string row — absorbed by the recorded
 *       behind z-order (the digit's opaque knockout wins). An open V
 *       head hangs at the TOP (tip topmost; wings ±3px, 4px below the
 *       tip — inside the span). Wider labels (2-digit/decorated
 *       frets) degrade into the behind z-order (the digit wins —
 *       recorded).
 *     - DIRECTION: UP — the head points straight up (the shaft runs
 *       bottom→top); supersedes the first ruling's "no direction".
 *     - SPAN RULE: brush inside a chord stack (non-rest notes sharing
 *       its onset slot — the layout's stack identity in BOTH models)
 *       → the mark spans the stack's strings (topmost to bottommost
 *       member y); brush on a SINGLE note → the mark spans ALL strings
 *       of the track (staffTopY..staffBottomY — a brush stroke crosses
 *       the neck). The single-note span is the EXTENSION beyond the
 *       owner's stack instance (AB m37) — flagged for the owner's
 *       cross-check (tef-format-notes §23g).
 *     - MULTIPLE BRUSHES: one mark per onset (distinct onsets are
 *       never merged; two brush members sharing one onset would draw
 *       two identical overlapping arrows — the first carries the
 *       mark).
 *     - LAYERING: behind the note glyphs — the digits' knockouts keep
 *       every fret number legible (the mark must not obscure digits).
 *     - ENDPOINTS land ON the outermost stack strings' lines (no
 *       overshoot into the technique band / stem-beam zone — the span
 *       IS the stack's string range; recorded).
 *     - PLAYBACK: UNCHANGED by the glyph (the stack still strikes
 *       simultaneously); the audible companion (a strum-roll of small
 *       per-string attack offsets) is a recorded follow-up candidate,
 *       NOT built — the owner has not asked for it.
 *
 * P5.9 (06 §P5.9, TablEdit parity pass) grew the vocabulary in two
 * families (owner-question-backed judgment calls — OQ-2 lineage,
 * tef-format-notes.md §17c; the owner's TablEdit cross-check is the
 * pin path):
 *  - ghost-note: "(n)" wrap on the fret number — the parenthesized
 *    notehead is standard-notation ghost vocabulary; the digit stays
 *    legible (fretLabelDecoration).
 *  - dead-note: "X" notehead REPLACING the fret digit — the universal
 *    tab dead/muted convention; the string carries the pitch and the
 *    fret is irrelevant for a percussive dead strike (the renderer
 *    swaps the label via fretLabelOverride; no glyph-plan entry).
 *  - let-ring: a small "o" above the fret digit (knocked out) — the
 *    resonance mark; "∼" stays vibrato's (FR-12.6.4 pins it), so the
 *    ring mark is a per-note glyph, not a decoration.
 *  - staccato: a small dot above the fret digit — standard staccato
 *    placement (dot adjacent to the note, not in the far band).
 *  - slap / tap / tremolo (picking): band marker letters/abbreviation
 *    ("S" / "T" / "trem.") at the note's column — the P.M. marker
 *    family (FR-12.6.4 "above the staff"), one effect per note keeps
 *    same-column markers collision-free. Tremolo slashes on the stem
 *    were considered and REJECTED for tab: the stem starts ON the
 *    digit and crosses every line below, so there is no clean slash
 *    region; the band marker is the legible, established pattern.
 *  - tied notes are NOT an effect: the model carries Note.tie
 *    (starts/stops) and ties.ts pairs them — the tie arc is the glyph
 *    (distinct from the slide's straight line + arrow head).
 *
 * Effects OUTSIDE the pinned vocabulary (roll, choke, rasgueado)
 * still get NO glyph: FR-12.6 does not pin their marks and inventing
 * notation is out of bounds (clean-room discipline). They round-trip
 * through the model regardless; the owner question for their marks is
 * in tef-format-notes.md §17. BRUSH LEFT that list per the owner's
 * oracle answer (FR-12.6.8 / tef-format-notes §23g): the owner's
 * TablEdit reading pins the strum mark — "drawing across the strings
 * makes sense".
 *
 * Known corners (documented, not fixed):
 *  - a TRIPLET note that carries a link technique with no joinable
 *    predecessor stacks the "3" marker (renderer, y−13) and the
 *    fallback letter (y−11 baseline) in the same column — musically
 *    nonsensical input (a hammer-on from nothing), legible output.
 *  - P5.9 adds the same flavor of corner: a TRIPLET note carrying
 *    let-ring ("o", y−11) or staccato (dot, y−10) stacks the "3"
 *    (y−13) and the per-note mark in the same column — cramped but
 *    legible; the real fix is band re-flow (the same debt as the
 *    link-letter corner above).
 *  - P5.9 review round: the per-note marks of a TOP-STRING note reach
 *    into the band — let-ring "o" (note.y−11) and the staccato dot
 *    (note.y−10) sit a digit-height above the fret number, so on the
 *    top line they land inside the technique band where the trem./
 *    P.M./S/T markers live (baseline staffTopY−5): a column mixing a
 *    per-note mark with a band mark can crowd them. Same debt class
 *    as the band re-flow above.
 *  - a TOP-LINE link letter's knockout micro-collides with a bend/
 *    release ratio label: a top-line letter sits at staffTopY−11
 *    with its knockout rect spanning staffTopY−19..−8, while the
 *    ratio label (baseline staffTopY−9, no knockout) extends
 *    rightward from the bend note's column — when a top-line bend
 *    note and an ADJACENT top-line link note share columns, the
 *    letter's knockout (painted after the label when the link note
 *    follows it in column order) can clip the label's edge. Rare
 *    input; both marks stay legible. A real fix needs band re-flow
 *    or label knockouts — renderer polish, not worth the churn.
 */

import type { NoteEffect } from '../model/duration';
import { bendMagnitudeLabel } from '../model/duration';
import { roundPx, tieArcPath } from './paths';
import type { LaidOutNote } from './types';

/** A point in system-local coordinates. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** An arrow head (paths.ts arrowHeadPath consumes this). */
export interface ArrowheadPlan {
  readonly x: number;
  /** Tip y. */
  readonly y: number;
  /** Pointing direction in radians (0 = right, −π/2 = up, π/2 = down). */
  readonly angle: number;
  readonly length: number;
  readonly halfWidth: number;
}

/** A text item (ratio label, h/p/s letter, P.M. marker). */
export interface TechniqueText {
  readonly text: string;
  readonly x: number;
  /** Baseline y. */
  readonly y: number;
  readonly fontSize: number;
  readonly bold: boolean;
}

export interface BendGlyph {
  readonly kind: 'bend';
  readonly noteIndex: number;
  /** Vertical contour stroke: from the note's string line up to the
   *  arrow base (crosses the string lines above — the bend belongs to
   *  that string's column). */
  readonly strokeFromY: number;
  readonly strokeToY: number;
  readonly x: number;
  /** Stroke column: right of the fret digit (compact tab glyph). */
  readonly strokeX: number;
  /** §11 ratio label beside the stroke; absent = direction-only. */
  readonly label?: TechniqueText;
}

export interface BendReleaseGlyph {
  readonly kind: 'bend-release';
  readonly noteIndex: number;
  readonly x: number;
  /** Stroke column: right of the fret digit (compact tab glyph). */
  readonly strokeX: number;
  /** Compact curved glyph beside the digit (owner review: thin
   *  slightly-curved line, NO arrow head — standard-notation bend
   *  vocabulary). */
  readonly strokeFromY: number;
  readonly strokeToY: number;
  readonly label?: TechniqueText;
}

export interface TremoloBarGlyph {
  readonly kind: 'tremolo-bar';
  readonly noteIndex: number;
  readonly x: number;
  readonly strokeFromY: number;
  readonly strokeToY: number;
  readonly topArrow: ArrowheadPlan;
  readonly bottomArrow: ArrowheadPlan;
}

/** A band marker: text at the note's column inside the technique
 *  band (P.M./S/T/trem. — the P5.9 family shares one geometry). */
export interface BandMarkerGlyph {
  readonly kind: 'band-marker';
  readonly noteIndex: number;
  readonly technique: 'palm-mute' | 'slap' | 'tap' | 'tremolo';
  readonly marker: TechniqueText;
}

/** Staccato: a small dot above the fret digit (standard staccato
 *  placement — adjacent to the note, not in the far band). */
export interface StaccatoGlyph {
  readonly kind: 'staccato';
  readonly noteIndex: number;
  readonly x: number;
  /** Dot centre y. */
  readonly y: number;
  readonly radius: number;
}

/** Let-ring: a small "o" above the fret digit (knocked out by the
 *  renderer like the link letters — it rides the string-line zone). */
export interface LetRingGlyph {
  readonly kind: 'let-ring';
  readonly noteIndex: number;
  readonly marker: TechniqueText;
}

export interface LinkGlyph {
  readonly kind: 'link';
  readonly noteIndex: number;
  readonly technique: 'hammer-on' | 'pull-off' | 'slide';
  /** Join origin (previous note's anchor); null = no joinable
   *  predecessor → letter-only fallback above the note. */
  readonly from: Point | null;
  readonly to: Point;
  /** Slide only: arrow head at the target end, pointing along the
   *  connector. */
  readonly arrow: ArrowheadPlan | null;
  readonly letter: TechniqueText;
  /** True when the letter needs a background knockout (cross-string
   *  slides can land the letter on a string line; the renderer draws
   *  the knockout for every link letter anyway — invisible where no
   *  line sits behind it). */
  readonly letterKnockout: boolean;
}

/** Brush/strum mark (FR-12.6.8 — owner oracle: "drawing across the
 *  strings makes sense", shape: "a straight arrow going straight up"):
 *  a straight up-arrow drawn ACROSS THE STRINGS at the brush note's
 *  column, painted BEHIND the note glyphs
 *  (the digits' knockouts keep every digit legible). The span rule is
 *  recorded in the module doc: stack brush → the stack's strings;
 *  single-note brush → ALL strings of the track. */
export interface BrushGlyph {
  readonly kind: 'brush';
  readonly noteIndex: number;
  /** Wave axis column: the brush note's onset column + 11px — clear
   *  of the digit knockouts and the stack's stem (module doc). */
  readonly x: number;
  /** Top endpoint: the TOPMOST stack string's y (stack brush) or the
   *  staff's top string line (single-note brush). */
  readonly strokeFromY: number;
  /** Bottom endpoint: the BOTTOMMOST stack string's y (stack brush)
   *  or the staff's bottom string line (single-note brush — a brush
   *  stroke crosses the whole neck). */
  readonly strokeToY: number;
}

export type TechniqueGlyph =
  | BendGlyph
  | BendReleaseGlyph
  | TremoloBarGlyph
  | BandMarkerGlyph
  | StaccatoGlyph
  | LetRingGlyph
  | LinkGlyph
  | BrushGlyph;

// ---------------------------------------------------------------------------
// Geometry constants (band-relative; the band is
// [staffTopY − TECHNIQUE_ZONE_TOP_PX, staffTopY], 20px tall)
// ---------------------------------------------------------------------------

/** Bend stroke ends + arrow base this far above the staff top. */
const BEND_X_OFFSET_PX = 7;
/* The curve starts 2px above the fret digit (owner review) — the
   digit is 13px central-baselined, so its top sits ~7px over the
   line; the rise carries the curve to the right-turn. */
const BEND_STROKE_BASE_OFFSET_PX = 9;
const BEND_STROKE_TOP_OFFSET_PX = 19;
const BEND_LABEL_OFFSET_X_PX = 12;
const BEND_LABEL_OFFSET_Y_PX = 14;
/** Arrow heads: length + half width (shared by every arrow). */
const ARROW_LENGTH_PX = 5;
const ARROW_HALF_WIDTH_PX = 3;
/** Bend arrow tip: base + length above → staffTopY − 18 (in band). */
/** Ratio/fraction label: beside the stroke, baseline in the band. */
const LABEL_FONT_SIZE = 8;
const LABEL_BASELINE_OFFSET_PX = 9;
/** Release compact glyph: line + down arrow (tip 6 above the staff). */
const RELEASE_STROKE_TOP_OFFSET_PX = 19;
const RELEASE_STROKE_BOTTOM_OFFSET_PX = 9;
/** Tremolo-bar double arrow (FR-12.6 pins no shape — judgment call). */
const TREMOLO_STROKE_TOP_OFFSET_PX = 14;
const TREMOLO_STROKE_BOTTOM_OFFSET_PX = 6;
const TREMOLO_ARROW_LENGTH_PX = 4;
const TREMOLO_ARROW_HALF_WIDTH_PX = 2.5;
/** Band-marker baseline above the staff (P.M./S/T/trem. — one
 *  baseline for the whole marker family). */
const BAND_MARKER_BASELINE_OFFSET_PX = 5;
/** Staccato dot: centre + radius (above the digit, clear of its
 *  knockout; ~10px up keeps it between the digit and the line above).
 */
const STACCATO_DOT_OFFSET_Y_PX = 10;
const STACCATO_DOT_RADIUS_PX = 1.6;
/** Per-note marker baseline above the fret digit (let-ring "o" —
 *  the link fallback-letter band: above the digit, knockout-safe). */
const NOTE_MARKER_OFFSET_Y_PX = 11;
/** h/p/s letters. */
const LETTER_FONT_SIZE = 8;
/** Link arc rise (matches the tie arc so h/p and ties share a look). */
const LINK_ARC_RISE_PX = 10;
/** Letter baseline above the arc peak (joined case). */
const LINK_LETTER_PEAK_OFFSET_PX = 1;
/** Fallback letter baseline above the note (no joinable predecessor). */
const LINK_FALLBACK_LETTER_OFFSET_PX = 11;
/** Slide letter baseline above the connector midpoint. */
const SLIDE_LETTER_OFFSET_PX = 6;
/** Owner review: link glyphs (slide arrow, hammer/pull arc) ride the
 *  string line at their ends; lifting the whole glyph clear of the
 *  line keeps it readable. */
const LINK_ARROW_LABEL_LIFT_PX = 4;
/** Connector ends stop short of the fret numbers' knockouts by this. */
const CONNECTOR_END_INSET_PX = 3;
/** Brush/strum mark (FR-12.6.8): a STRAIGHT arrow pointing straight
 *  up (owner oracle: "the brush should be a straight arrow going
 *  straight up rather than the squiggly line") — the shaft's
 *  endpoints sit ON the axis (paths.brushArrowPath), so the plan's
 *  y-extent IS the span it covers; head geometry lives in paths. */
/** Brush arrow axis: the column + 11px — clear of BOTH the fret
 *  digits' knockouts (a 1-digit label is ~13.5px wide → ±6.75,
 *  padded to ±8.75) and the stack's stem (which rides the onset
 *  column): the shaft's ink (±0.6) clears the knockout edge outright;
 *  only the head's left wing tip (axis−3 ≈ +8) overlaps the padding
 *  by ~1.35px, on the top-string row — the behind z-order hides the
 *  overlap, the digit wins. Degradation (recorded): a wider label
 *  (2-digit fret, decorated fret) or a dense grid pushes more ink
 *  toward the axis — the behind-z-order still hides it. */
const BRUSH_X_OFFSET_PX = 11;

const UP_ANGLE = -Math.PI / 2;
const DOWN_ANGLE = Math.PI / 2;

function labelAt(text: string, x: number, staffTopY: number): TechniqueText {
  return {
    text,
    x: roundPx(x),
    y: roundPx(staffTopY - LABEL_BASELINE_OFFSET_PX),
    fontSize: LABEL_FONT_SIZE,
    bold: true,
  };
}

/** A band marker at the note's column (P5.9 family: the geometry is
 *  one plan shape — the technique discriminates the text). */
function bandMarkerGlyph(
  note: LaidOutNote,
  noteIndex: number,
  technique: BandMarkerGlyph['technique'],
  text: string,
  staffTopY: number,
): BandMarkerGlyph {
  return {
    kind: 'band-marker',
    noteIndex,
    technique,
    marker: {
      text,
      x: roundPx(note.x),
      y: roundPx(staffTopY - BAND_MARKER_BASELINE_OFFSET_PX),
      fontSize: LABEL_FONT_SIZE,
      bold: true,
    },
  };
}

/** The §11 ratio label for a bend/release effect, or undefined when
 *  the magnitude is absent (direction-only) or off-vocabulary. */
function bendLabelText(effect: NoteEffect): string | undefined {
  return effect.value === undefined
    ? undefined
    : bendMagnitudeLabel(effect.value);
}

/** The join TARGET for a link technique (owner rule: slides,
 *  hammer-ons and pull-offs are SAME-STRING only — you cannot hammer
 *  or slide across strings in the real world). The effect rides the
 *  STARTING note (TEF/TablEdit convention: an effect extends forward
 *  from its note), so the target is the NEAREST FOLLOWING fretted
 *  note ON THE SAME STRING with a strictly later onset: a note on
 *  another string can never be the target, and a chord member
 *  sharing the carrier's onset (a stack on its stem) cannot steal it
 *  either. No such note (last note of the measure, rest after,
 *  cross-string neighbours only) degrades to the letter-only marker —
 *  v1. Owner review (post-P4): the app previously joined BACKWARD
 *  (origin = preceding note), mirroring the exported .tef. */
function joinTarget(
  notes: readonly LaidOutNote[],
  noteIndex: number,
): { index: number; x: number; y: number } | null {
  const note = notes[noteIndex];
  for (let i = noteIndex + 1; i < notes.length; i++) {
    const candidate = notes[i];
    if (candidate.isRest) {
      continue; // rests are not on a string
    }
    if (candidate.note.string !== note.note.string) {
      continue; // same-string rule
    }
    if (candidate.startSlot <= note.startSlot) {
      continue; // same onset (a stack) or earlier — never a target
    }
    return { index: i, x: candidate.x, y: candidate.y };
  }
  return null;
}

/** Shorten one connector end inward along the line: the fret-number
 *  half width + inset, CAPPED at 30% of the connector length so two
 *  close notes (adjacent sixteenths, say) can never invert the line —
 *  a short connector keeps at least 40% of its span for the arrow. */
function insetEnd(anchor: Point, other: Point, halfWidth: number): Point {
  const dx = other.x - anchor.x;
  const dy = other.y - anchor.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) {
    return other;
  }
  const shrink =
    Math.min(halfWidth + CONNECTOR_END_INSET_PX, length * 0.3) / length;
  return { x: other.x - dx * shrink, y: other.y - dy * shrink };
}

function linkGlyph(
  notes: readonly LaidOutNote[],
  noteIndex: number,
): LinkGlyph | undefined {
  const note = notes[noteIndex];
  const effect = note.note.effect;
  if (
    effect === undefined ||
    (effect.type !== 'hammer-on' &&
      effect.type !== 'pull-off' &&
      effect.type !== 'slide')
  ) {
    return undefined;
  }

  // The carrier note is the START of the join; the target is the
  // nearest following same-string note (joinTarget).
  const from: Point = { x: note.x, y: note.y };
  const target = joinTarget(notes, noteIndex);
  const letter =
    effect.type === 'hammer-on' ? 'h' : effect.type === 'pull-off' ? 'p' : 's';

  if (target === null) {
    // Letter-only fallback (documented corner — module doc).
    return {
      kind: 'link',
      noteIndex,
      technique: effect.type,
      from: null,
      to: from,
      arrow: null,
      letter: {
        text: letter,
        x: roundPx(note.x),
        y: roundPx(note.y - LINK_FALLBACK_LETTER_OFFSET_PX),
        fontSize: LETTER_FONT_SIZE,
        bold: true,
      },
      letterKnockout: true,
    };
  }

  const to: Point = { x: target.x, y: target.y };
  const targetWidth = notes[target.index].width;

  if (effect.type === 'slide') {
    // Straight connector + arrow head at the target end (FR-12.6.2).
    // Owner review: the ENTIRE arrow (connector AND head) rides the
    // lift above the string line so it reads clearly instead of
    // lying on the line it belongs to.
    const start0 = insetEnd(to, from, note.width / 2);
    const end0 = insetEnd(from, to, targetWidth / 2);
    const start = { x: start0.x, y: start0.y - LINK_ARROW_LABEL_LIFT_PX };
    const end = { x: end0.x, y: end0.y - LINK_ARROW_LABEL_LIFT_PX };
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const midY = (from.y + to.y) / 2;
    return {
      kind: 'link',
      noteIndex,
      technique: 'slide',
      from: start,
      to: end,
      arrow: {
        x: roundPx(end.x),
        y: roundPx(end.y),
        angle,
        length: ARROW_LENGTH_PX,
        halfWidth: ARROW_HALF_WIDTH_PX,
      },
      letter: {
        text: letter,
        x: roundPx((from.x + to.x) / 2),
        y: roundPx(midY - SLIDE_LETTER_OFFSET_PX) - LINK_ARROW_LABEL_LIFT_PX,
        fontSize: LETTER_FONT_SIZE,
        bold: true,
      },
      // Cross-string slides can land the letter on a string line;
      // same-string letters sit between lines where the knockout is
      // invisible. Always knock out — safe in both cases.
      letterKnockout: true,
    };
  }

  // Hammer-on / pull-off: arc over the joined notes + letter (FR-12.6.1).
  // Owner review: the arc's ends stop CLEAR of the fret numbers —
  // inset from each centre by half a glyph (plus the connector end
  // inset) — instead of starting on top of the digits.
  const start0 = insetEnd(to, from, note.width / 2);
  const end0 = insetEnd(from, to, targetWidth / 2);
  // Same lift as the slide arrow (owner review): the arc rides clear
  // of the string line at both ends.
  const start = {
    x: start0.x,
    y: start0.y - LINK_ARROW_LABEL_LIFT_PX,
  };
  const end = { x: end0.x, y: end0.y - LINK_ARROW_LABEL_LIFT_PX };
  const peakY = Math.min(start.y, end.y) - LINK_ARC_RISE_PX;
  return {
    kind: 'link',
    noteIndex,
    technique: effect.type,
    from: start,
    to: end,
    arrow: null,
    letter: {
      text: letter,
      x: roundPx((start.x + end.x) / 2),
      y: roundPx(peakY - LINK_LETTER_PEAK_OFFSET_PX),
      fontSize: LETTER_FONT_SIZE,
      bold: true,
    },
    letterKnockout: true,
  };
}

/** The stack a brush note sits in: the NON-REST notes sharing its
 *  onset slot — the layout's stack identity in BOTH models (a
 *  chordMember run shares its run's startSlot; the onset model shares
 *  the onset). Rests are not on a string and never extend the span
 *  (a rest sharing the onset is a corrupt-input edge — excluded). */
function stackMembers(
  notes: readonly LaidOutNote[],
  noteIndex: number,
): readonly LaidOutNote[] {
  const { startSlot } = notes[noteIndex];
  return notes.filter(
    (candidate) => !candidate.isRest && candidate.startSlot === startSlot,
  );
}

/**
 * Build the technique glyph plan for one measure.
 *
 * @param notes The measure's laid-out notes (order = voice order).
 * @param staffTopY System staff-top y — anchors the technique band AND
 *   is the single-note brush's top endpoint (the top string line).
 * @param staffBottomY System bottom string-line y — the single-note
 *   brush's bottom endpoint (a brush stroke crosses the WHOLE neck:
 *   all strings of the track, drone included; FR-12.6.8 span rule).
 */
export function computeTechniqueGlyphs(
  notes: readonly LaidOutNote[],
  staffTopY: number,
  staffBottomY: number,
): readonly TechniqueGlyph[] {
  const glyphs: TechniqueGlyph[] = [];
  // One brush mark per onset (FR-12.6.8, recorded): the set keeps the
  // onsets that already carry a mark — a second brush member on the
  // SAME onset would draw an identical overlapping arrow.
  const markedBrushOnsets = new Set<number>();

  for (const [noteIndex, note] of notes.entries()) {
    const effect = note.note.effect;
    if (effect === undefined || note.isRest) {
      continue;
    }
    const x = note.x;

    // Owner review: open strings (fret 0) cannot bend — no glyph, and
    // the menu rows disable too (menuItems). Imported documents can
    // carry the effect on an open string; the renderer must not lie.
    if (
      note.note.fret === 0 &&
      (effect.type === 'bend' || effect.type === 'bend-release')
    ) {
      continue;
    }

    switch (effect.type) {
      case 'bend': {
        const label = bendLabelText(effect);
        glyphs.push({
          kind: 'bend',
          noteIndex,
          x: roundPx(x),
          strokeX: roundPx(x + BEND_X_OFFSET_PX),
          strokeFromY: roundPx(note.y - BEND_STROKE_BASE_OFFSET_PX),
          strokeToY: roundPx(note.y - BEND_STROKE_TOP_OFFSET_PX),
          ...(label !== undefined
            ? {
                label: labelAt(
                  label,
                  x + BEND_LABEL_OFFSET_X_PX,
                  note.y - BEND_LABEL_OFFSET_Y_PX,
                ),
              }
            : {}),
        });
        break;
      }
      case 'bend-release': {
        const label = bendLabelText(effect);
        glyphs.push({
          kind: 'bend-release',
          noteIndex,
          x: roundPx(x),
          strokeX: roundPx(x + BEND_X_OFFSET_PX),
          strokeFromY: roundPx(note.y - RELEASE_STROKE_TOP_OFFSET_PX),
          strokeToY: roundPx(note.y - RELEASE_STROKE_BOTTOM_OFFSET_PX),
          ...(label !== undefined
            ? {
                label: labelAt(
                  label,
                  x + BEND_LABEL_OFFSET_X_PX,
                  note.y - BEND_LABEL_OFFSET_Y_PX,
                ),
              }
            : {}),
        });
        break;
      }
      case 'tremolo-bar': {
        glyphs.push({
          kind: 'tremolo-bar',
          noteIndex,
          x: roundPx(x),
          strokeFromY: roundPx(staffTopY - TREMOLO_STROKE_TOP_OFFSET_PX),
          strokeToY: roundPx(staffTopY - TREMOLO_STROKE_BOTTOM_OFFSET_PX),
          topArrow: {
            x: roundPx(x),
            y: roundPx(
              staffTopY -
                TREMOLO_STROKE_TOP_OFFSET_PX -
                TREMOLO_ARROW_LENGTH_PX,
            ),
            angle: UP_ANGLE,
            length: TREMOLO_ARROW_LENGTH_PX,
            halfWidth: TREMOLO_ARROW_HALF_WIDTH_PX,
          },
          bottomArrow: {
            x: roundPx(x),
            y: roundPx(
              staffTopY -
                TREMOLO_STROKE_BOTTOM_OFFSET_PX +
                TREMOLO_ARROW_LENGTH_PX,
            ),
            angle: DOWN_ANGLE,
            length: TREMOLO_ARROW_LENGTH_PX,
            halfWidth: TREMOLO_ARROW_HALF_WIDTH_PX,
          },
        });
        break;
      }
      case 'palm-mute': {
        glyphs.push(
          bandMarkerGlyph(note, noteIndex, 'palm-mute', 'P.M.', staffTopY),
        );
        break;
      }
      // P5.9 band-marker family (slap/tap/tremolo — the P.M. pattern).
      case 'slap': {
        glyphs.push(bandMarkerGlyph(note, noteIndex, 'slap', 'S', staffTopY));
        break;
      }
      case 'tap': {
        glyphs.push(bandMarkerGlyph(note, noteIndex, 'tap', 'T', staffTopY));
        break;
      }
      case 'tremolo': {
        glyphs.push(
          bandMarkerGlyph(note, noteIndex, 'tremolo', 'trem.', staffTopY),
        );
        break;
      }
      // P5.9 per-note marks (staccato dot, let-ring "o") — adjacent to
      // the digit, not in the far band.
      case 'staccato': {
        glyphs.push({
          kind: 'staccato',
          noteIndex,
          x: roundPx(x),
          y: roundPx(note.y - STACCATO_DOT_OFFSET_Y_PX),
          radius: STACCATO_DOT_RADIUS_PX,
        });
        break;
      }
      case 'let-ring': {
        glyphs.push({
          kind: 'let-ring',
          noteIndex,
          marker: {
            text: 'o',
            x: roundPx(x),
            y: roundPx(note.y - NOTE_MARKER_OFFSET_Y_PX),
            fontSize: LETTER_FONT_SIZE,
            bold: true,
          },
        });
        break;
      }
      case 'hammer-on':
      case 'pull-off':
      case 'slide': {
        const glyph = linkGlyph(notes, noteIndex);
        if (glyph !== undefined) {
          glyphs.push(glyph);
        }
        break;
      }
      case 'brush': {
        // FR-12.6.8 (owner oracle): the strum mark ACROSS THE STRINGS.
        // One mark per onset — distinct onsets are never merged (each
        // stroke states itself); two brush members sharing one onset
        // collapse to the first brush note's mark (identical geometry
        // twice would be two inks on one stroke).
        if (markedBrushOnsets.has(note.startSlot)) {
          break;
        }
        markedBrushOnsets.add(note.startSlot);
        const members = stackMembers(notes, noteIndex);
        // SPAN RULE (recorded): inside a chord stack → the stack's
        // strings; on a single note → ALL strings of the track (the
        // staff's full string range — a brush stroke crosses the neck).
        const stackBrush = members.length > 1;
        const memberYs = members.map((member) => member.y);
        const strokeFromY = stackBrush ? Math.min(...memberYs) : staffTopY;
        const strokeToY = stackBrush ? Math.max(...memberYs) : staffBottomY;
        glyphs.push({
          kind: 'brush',
          noteIndex,
          x: roundPx(x + BRUSH_X_OFFSET_PX),
          strokeFromY: roundPx(strokeFromY),
          strokeToY: roundPx(strokeToY),
        });
        break;
      }
      default:
        // Vibrato/harmonics/ghost decorate the fret label
        // (fretLabelDecoration); dead-note swaps the label
        // (fretLabelOverride); brush has its own case above (FR-12.6.8,
        // owner oracle); roll/choke/rasgueado have no FR-12.6-pinned
        // mark (module doc).
        break;
    }
  }

  return glyphs;
}

/**
 * Fret-label decoration (FR-12.6.4 + P5.9): vibrato takes a "∼"
 * suffix, harmonics wrap the fret number in angle brackets ("<n>"),
 * ghost notes wrap it in parentheses ("(n)" — the parenthesized
 * notehead is standard-notation ghost vocabulary and keeps the digit
 * legible). The renderer widens the fret-number knockout by the extra
 * characters. Returns undefined for every other effect (no label
 * decoration).
 */
export function fretLabelDecoration(
  effect: NoteEffect | undefined,
): { readonly prefix?: string; readonly suffix?: string } | undefined {
  if (effect === undefined) {
    return undefined;
  }
  switch (effect.type) {
    case 'vibrato':
      return { suffix: '∼' };
    case 'natural-harmonic':
    case 'artificial-harmonic':
      return { prefix: '<', suffix: '>' };
    case 'ghost-note':
      return { prefix: '(', suffix: ')' };
    default:
      return undefined;
  }
}

/**
 * P5.9 dead-note label swap: the "X" notehead REPLACES the fret digit
 * (the universal tab dead/muted convention — the string carries the
 * pitch, the fret is irrelevant for a percussive dead strike). The
 * renderer paints this label instead of the number; no decoration
 * applies on top (dead-note has none). Returns undefined for every
 * other effect.
 */
export function fretLabelOverride(
  effect: NoteEffect | undefined,
): string | undefined {
  return effect?.type === 'dead-note' ? 'X' : undefined;
}

/** Arc path for a link glyph's hammer-on/pull-off join (re-exports the
 *  tie-arc geometry so h/p and ties share one curve vocabulary). */
export function linkArcPath(from: Point, to: Point): string {
  return tieArcPath(from.x, from.y, to.x, to.y);
}
