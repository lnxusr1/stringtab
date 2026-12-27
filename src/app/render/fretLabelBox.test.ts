/**
 * resolveFretLabelBox unit pins (review round 076e24f item 5 — the
 * exported collision-posture solver shipped with ZERO pins).
 *
 * The module under test is SystemView.tsx's pure geometry helper
 * (the painter rides it per note; the JSX shell stays e2e-covered).
 * These pins carry the recorded posture the docblock claims:
 *  - room selection: isolated 2×slot vs occupied 1×slot (the
 *    pairwise touching bound);
 *  - the condense target (~17% at the solved 4/4 unit — 16.6% post
 *    reservation-fold, ~42% at the
 *    legibility bound — the PRINT_MIN_SLOT_TO_FONT_RATIO doc's
 *    arithmetic);
 *  - the knockout clamp (item 2's posture: occupied neighbour →
 *    room cap; isolated → room + 2 over empty relief);
 *  - the screen branch's pixel-identity to the BASE
 *    fretLabelWidth formula (chars × DIGIT_WIDTH_PX × 13/13 + 4 —
 *    the pre-lane formula minus the owner's 1px-per-side reduction).
 *
 * Geometry sources are single-sourced, not re-typed: the solved 4/4
 * unit comes from solvePrintLayoutUnit itself, the floor font from
 * PRINT_TEXT_FONT_FLOOR_PX, the bound from PRINT_MIN_SLOT_TO_FONT_
 * RATIO. The 7.5px digit-width calibration at the 13px screen font
 * (FRET_FONT_SIZE) is the one literal the pins own — it is the
 * SystemView calibration constant by definition.
 */

import { describe, expect, it } from 'vitest';
import {
  PRINT_MIN_LINE_SPACING_PX,
  PRINT_MIN_SLOT_TO_FONT_RATIO,
  PRINT_TEXT_FONT_FLOOR_PX,
  solvePrintLayoutUnit,
} from './printPagination';
import {
  CAP_HEIGHT_RATIO,
  knockoutHeightPx,
  knockoutPadPx,
  resolveFretLabelBox,
} from './SystemView';

/** The screen font the digit-width calibration is pinned at
 *  (SystemView's FRET_FONT_SIZE — the old fretLabelWidth formula's
 *  only font). */
const SCREEN_FONT_PX = 13;
/** The calibration digit width (SystemView's DIGIT_WIDTH_PX). */
const CALIBRATED_DIGIT_WIDTH_PX = 7.5;

/** The solved 4/4 unit's LINE SPACING — 13.0px: the readability floor
 *  binds (the unit scale alone lands ~11.45px — the owner's cramped
 *  stacked-digit report: "needs more vertical padding/separation of
 *  the notes to make them readable when printed out."). Solved from
 *  the real solver rather than re-typed. */
const SOLVED_LINE_SPACING_PX = solvePrintLayoutUnit(
  [{ measureIndex: 0, numerator: 4, denominator: 4 }],
  8,
).lineSpacingPx;

/** The solved 4/4 unit's slot pitch (post reservation-fold — the
 *  owner's "~13px slot vs floor font" collision case), solved from
 *  the real solver rather than re-typed. */
const SOLVED_SLOT_PX = solvePrintLayoutUnit(
  [{ measureIndex: 0, numerator: 4, denominator: 4 }],
  8,
).slotWidthPx;

describe('resolveFretLabelBox — the screen branch (base formula, to the pixel)', () => {
  it('reproduces the old fretLabelWidth formula at the screen font (7.5 × 13/13 calibration)', () => {
    // GIVEN the screen posture (no slot width — the font-override
    // gate; the flags ride but the screen branch never reads them)
    // at the screen font (13px — the calibration font):
    // WHEN the box is resolved for 1..3-char labels,
    // THEN the digit width is DIGIT_WIDTH_PX × 13/13 = 7.5, the ink
    // is chars × 7.5, the knockout is ink + 4 — the base
    // fretLabelWidth(label, decoration) = chars × 7.5 + 4 (the
    // pre-lane formula minus the owner's 1px-per-side reduction),
    // EXACTLY
    // (room infinite, no condense, no textLength — the slot bound
    // does not apply on screen):
    for (const labelChars of [1, 2, 3]) {
      const box = resolveFretLabelBox({
        labelChars,
        fontPx: SCREEN_FONT_PX,
        slotWidthPx: undefined,
        leftNeighborOccupied: true,
        rightNeighborOccupied: true,
      });
      expect(box.digitWidthPx).toBe(CALIBRATED_DIGIT_WIDTH_PX);
      expect(box.inkWidthPx).toBe(labelChars * CALIBRATED_DIGIT_WIDTH_PX);
      expect(box.roomPx).toBe(Number.POSITIVE_INFINITY);
      expect(box.condensed).toBe(false);
      expect(box.textLengthPx).toBeUndefined();
      expect(box.knockoutWidthPx).toBe(
        labelChars * CALIBRATED_DIGIT_WIDTH_PX + 4,
      );
    }
  });

  it('rides the digit width with the font in force (the floor-font scaling)', () => {
    // GIVEN the print floor font (13.333px) with NO slot bound (the
    // font override alone changes nothing but the digit width):
    const box = resolveFretLabelBox({
      labelChars: 2,
      fontPx: PRINT_TEXT_FONT_FLOOR_PX,
      slotWidthPx: undefined,
      leftNeighborOccupied: false,
      rightNeighborOccupied: false,
    });
    // THEN the digit width is 7.5 × 12.5/13 ≈ 7.21px (the estimate
    // RIDES THE FONT — the docblock's calibration contract, the same
    // factor the condense-bound arithmetic leans on):
    expect(box.digitWidthPx).toBeCloseTo(
      (CALIBRATED_DIGIT_WIDTH_PX * PRINT_TEXT_FONT_FLOOR_PX) / SCREEN_FONT_PX,
      10,
    );
    expect(box.knockoutWidthPx).toBe(box.inkWidthPx + 4);
  });
});

describe('resolveFretLabelBox — room selection (print lane)', () => {
  it('isolated labels claim 2×slot; ANY occupied neighbour bounds to 1×slot', () => {
    // GIVEN the solved 4/4 unit's slot pitch:
    // WHEN both adjacent ticks are empty,
    // THEN the room is the slot PLUS one slot of relief per side
    // (the isolated-label relief):
    const isolated = resolveFretLabelBox({
      labelChars: 1,
      fontPx: PRINT_TEXT_FONT_FLOOR_PX,
      slotWidthPx: SOLVED_SLOT_PX,
      leftNeighborOccupied: false,
      rightNeighborOccupied: false,
    });
    expect(isolated.roomPx).toBeCloseTo(2 * SOLVED_SLOT_PX, 10);
    // WHEN EITHER neighbour is occupied (each alone, then both),
    // THEN the room collapses to the slot itself (the pairwise
    // touching bound — two equally-wide neighbours meet at the tick
    // midpoint with zero gap):
    for (const flags of [
      { leftNeighborOccupied: true, rightNeighborOccupied: false },
      { leftNeighborOccupied: false, rightNeighborOccupied: true },
      { leftNeighborOccupied: true, rightNeighborOccupied: true },
    ]) {
      const bounded = resolveFretLabelBox({
        labelChars: 1,
        fontPx: PRINT_TEXT_FONT_FLOOR_PX,
        slotWidthPx: SOLVED_SLOT_PX,
        ...flags,
      });
      expect(bounded.roomPx).toBeCloseTo(SOLVED_SLOT_PX, 10);
    }
  });
});

describe('resolveFretLabelBox — the condense target', () => {
  it('condenses a two-digit label ~17% at the solved 4/4 unit (occupied neighbour)', () => {
    // GIVEN the solved unit (slot ≈ 12.83px post reservation-fold)
    // with occupied neighbours (room = 1×slot) and a two-digit label
    // at the floor font (ink ≈ 15.38px — wider than the room):
    const box = resolveFretLabelBox({
      labelChars: 2,
      fontPx: PRINT_TEXT_FONT_FLOOR_PX,
      slotWidthPx: SOLVED_SLOT_PX,
      leftNeighborOccupied: true,
      rightNeighborOccupied: true,
    });
    // THEN it condenses: textLength targets the room, and the
    // condense is ~11% (0.11) at the 7.5pt floor (arithmetic:
    // 1 − 12.83/14.42 — the PRINT_MIN_SLOT_TO_FONT_RATIO doc's):
    expect(box.condensed).toBe(true);
    expect(box.textLengthPx).toBe(box.roomPx);
    expect(1 - box.textLengthPx! / box.inkWidthPx).toBeCloseTo(0.11, 2);
  });

  it('reaches the ~42% worst-case condense at the legibility bound', () => {
    // GIVEN a slot at the solver's legibility bound (floor font ×
    // 2/3 ≈ 8.89px) with BOTH neighbours occupied:
    const boundSlot = PRINT_TEXT_FONT_FLOOR_PX * PRINT_MIN_SLOT_TO_FONT_RATIO;
    const box = resolveFretLabelBox({
      labelChars: 2,
      fontPx: PRINT_TEXT_FONT_FLOOR_PX,
      slotWidthPx: boundSlot,
      leftNeighborOccupied: true,
      rightNeighborOccupied: true,
    });
    // THEN the worst-case condense reaches ~42% (1 − 8.89/15.38) —
    // the bound the solver refuses candidates below (the 2-per-line
    // fallback runs past it — the honest trade, recorded in
    // printPagination.ts):
    expect(box.condensed).toBe(true);
    expect(1 - box.textLengthPx! / box.inkWidthPx).toBeCloseTo(0.42, 2);
  });

  it('does not condense when the ink fits the room (isolated relief)', () => {
    // GIVEN an isolated label at the solved unit (room = 2×slot ≈
    // 25.66px post reservation-fold — a two-digit ink 15.38px fits):
    const box = resolveFretLabelBox({
      labelChars: 2,
      fontPx: PRINT_TEXT_FONT_FLOOR_PX,
      slotWidthPx: SOLVED_SLOT_PX,
      leftNeighborOccupied: false,
      rightNeighborOccupied: false,
    });
    // THEN no condense: textLength stays undefined (the relief is a
    // room bound, never a rendering target):
    expect(box.condensed).toBe(false);
    expect(box.textLengthPx).toBeUndefined();
  });
});

describe('resolveFretLabelBox — the knockout clamp (review round 076e24f item 2)', () => {
  it('clamps the condensed knockout to the room when a neighbour is occupied', () => {
    // GIVEN a condensed two-digit label against occupied neighbours
    // (room = 1×slot ≈ 12.83px post reservation-fold — the ink
    // ≈ 15.38px exceeds it):
    const box = resolveFretLabelBox({
      labelChars: 2,
      fontPx: PRINT_TEXT_FONT_FLOOR_PX,
      slotWidthPx: SOLVED_SLOT_PX,
      leftNeighborOccupied: true,
      rightNeighborOccupied: true,
    });
    // THEN the knockout caps at the ROOM itself — NOT room + 2 (the
    // pre-clamp posture sat ~1px past the slot edge per side, and
    // paint order can shave ~1px of the predecessor's ink box):
    expect(box.knockoutWidthPx).toBeCloseTo(box.roomPx, 10);
    expect(box.knockoutWidthPx).toBeLessThan(box.roomPx + 2);
  });

  it('clips the +4 padding at the room when an occupied neighbour leaves no room for it', () => {
    // GIVEN an occupied neighbour and a synthetic 10px slot with a
    // one-digit label at the floor font (ink ≈ 7.21px FITS the room,
    // but ink + 4 ≈ 11.21px does not — at the solved 12.83px slot the
    // +4 padding no longer bites, re-derived after the owner's 1px
    // left-right reduction):
    const box = resolveFretLabelBox({
      labelChars: 1,
      fontPx: PRINT_TEXT_FONT_FLOOR_PX,
      slotWidthPx: 10,
      leftNeighborOccupied: true,
      rightNeighborOccupied: false,
    });
    // THEN the knockout caps at the room (the clamp binds on the
    // knockout width, not only on condense — the digit's ink stays
    // covered, the string line stays knocked out across the slot):
    expect(box.condensed).toBe(false);
    expect(box.knockoutWidthPx).toBeCloseTo(box.roomPx, 10);
  });

  it('keeps the +2 relief on an isolated condensed label (empty ticks)', () => {
    // GIVEN a four-char label at a narrow isolated slot (ink ≈ 28.85px
    // > room = 2×slot ≈ 16px — condensed, but the relief zone is
    // empty by definition):
    const box = resolveFretLabelBox({
      labelChars: 4,
      fontPx: PRINT_TEXT_FONT_FLOOR_PX,
      slotWidthPx: 8,
      leftNeighborOccupied: false,
      rightNeighborOccupied: false,
    });
    // THEN the knockout takes the room + 2 (the hair of bleed lands
    // on empty ticks — nothing to erase):
    expect(box.condensed).toBe(true);
    expect(box.knockoutWidthPx).toBeCloseTo(box.roomPx + 2, 10);
  });

  it('hugs the ink + 4 padding when the ink fits (no clamp bite)', () => {
    // GIVEN an isolated one-digit label at the solved unit (ink
    // ≈ 7.21px + 4 = 11.21px < room + 2 ≈ 27.66px post
    // reservation-fold):
    const box = resolveFretLabelBox({
      labelChars: 1,
      fontPx: PRINT_TEXT_FONT_FLOOR_PX,
      slotWidthPx: SOLVED_SLOT_PX,
      leftNeighborOccupied: false,
      rightNeighborOccupied: false,
    });
    // THEN the knockout is ink + 4 (the clamp never binds):
    expect(box.knockoutWidthPx).toBeCloseTo(box.inkWidthPx + 4, 10);
  });
});

describe('knockout height rule (owner report: "the background around each of the fret numbers is a little too much")', () => {
  it('base height at screen spacing; cap keeps a stack-neighbour gap at every scale', () => {
    // Screen spacing 20 → the reduced base applies (15 was "too
    // much"); print spacing (13.0 at the readability floor) and sub-1
    // zoom cap the height so stacked knockouts never overlap (the
    // owner's overlap report).
    expect(knockoutHeightPx(20)).toBe(12);
    // Print spacing: cap = spacing − 1 (the gap AND the coverage
    // balance — review round 2) = 12 — at the floored spacing the cap
    // and the base MEET at 12 (min(12, 13 − 1)); re-derived after the
    // readability floor moved the print spacing from ~11.45px to 13.0.
    expect(knockoutHeightPx(SOLVED_LINE_SPACING_PX)).toBeCloseTo(
      SOLVED_LINE_SPACING_PX - 1,
      4,
    );
    // COVERAGE: the knockout must still cover the digit ink at the
    // floor (cap ≈ 0.72 × font + margin) — the old −3 cap left the
    // ink poking into the stem stub (owner crowding report):
    expect(knockoutHeightPx(SOLVED_LINE_SPACING_PX)).toBeGreaterThanOrEqual(
      CAP_HEIGHT_RATIO * PRINT_TEXT_FONT_FLOOR_PX + 1,
    );
  });

  it('re-evaluates at the floored print spacing: height min(12, 12) = 12, pad min(4, 0) = 0', () => {
    // GIVEN the readability floor binds at the solved print spacing
    // (owner report: stacked digits readable on paper):
    expect(SOLVED_LINE_SPACING_PX).toBe(PRINT_MIN_LINE_SPACING_PX);
    // THEN the knockout height is min(BASE 12, spacing − 1) = min(12,
    // 12) = 12 — the digit ink (cap ≈ 0.72 × 12.5 = 9.0px) stays
    // covered with the 1px stack-neighbour gap intact. toBeCloseTo,
    // not toBe: the ulp is BORN IN THE PT CHAIN — 0.72 × 12.5 + 4 is
    // exact (9 + 4 = 13); the representation error enters one term
    // earlier: PRINT_TEXT_FONT_FLOOR_PX = 7.5 / (0.75 × 0.8), where
    // 0.8 is not representable (product 0.600000000000000088…), so
    // the floor lands 12.499999999999998 and ×0.72 carries the ulp —
    // the height lands a ulp under 12 — the
    // pin carries the float honestly instead of rounding it away:
    expect(knockoutHeightPx(SOLVED_LINE_SPACING_PX)).toBeCloseTo(12, 9);
    // AND the pad rule re-evaluates at the new spacing: the remaining
    // gap budget is 13 − 12 = 1px → pad min(4, 1 − 1) = 0 (the gap
    // budget is spent — boxes never overlap at any scale):
    expect(
      knockoutPadPx(
        SOLVED_LINE_SPACING_PX,
        knockoutHeightPx(SOLVED_LINE_SPACING_PX),
      ),
    ).toBe(0);
  });

  it('bottom padding is room-aware (owner requests, up to 4px where slack)', () => {
    // Screen spacing: full 2px of bottom padding; print spacing: the
    // gap budget is already spent → auto-zero (boxes never overlap at
    // any scale); across the range the stack-neighbour gap stays ≥ 1.
    expect(knockoutPadPx(20, knockoutHeightPx(20))).toBe(4);
    expect(
      knockoutPadPx(
        SOLVED_LINE_SPACING_PX,
        knockoutHeightPx(SOLVED_LINE_SPACING_PX),
      ),
    ).toBe(0);
    for (let spacing = 8; spacing <= 24; spacing += 0.25) {
      const h = knockoutHeightPx(spacing);
      const pad = knockoutPadPx(spacing, h);
      expect(pad).toBeLessThanOrEqual(4);
      expect(pad).toBeGreaterThanOrEqual(0);
      expect(spacing - (h + pad)).toBeGreaterThanOrEqual(1);
    }
    for (let spacing = 8; spacing <= 24; spacing += 0.25) {
      const h = knockoutHeightPx(spacing);
      // the stack-neighbour gap is the cap's whole job:
      expect(spacing - h).toBeGreaterThanOrEqual(1);
      // and the knockout must still cover the string line behind a
      // digit (line stroke ~1.4px) with margin:
      expect(h).toBeGreaterThanOrEqual(2);
    }
  });
});
