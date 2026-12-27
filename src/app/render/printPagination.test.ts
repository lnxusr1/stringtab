/**
 * P5.8 pagination planner pins (06 §P5.8) + the print-letter lane's
 * owner-spec pins (US Letter portrait, 4 measures per line, 7.5pt text
 * floor, the adaptive unit solver).
 *
 * The planner is the single source of truth for page breaks — the
 * print stylesheet's page blocks AND the PDF export's page placements
 * both derive from it, so these pins carry the "screen-print and PDF
 * agree" guarantee. The lane pins carry the geometry the owner
 * specified verbatim: Letter stock, 0.5" margins, up to 4 measures on
 * a line, text floored at 7.5pt paper. The floor is a SPEC, so the
 * pins carry it LITERALLY on BOTH print paths (browser print's paper
 * pt and the PDF writer's placed pt): the solver folds the song-end
 * double-bar reservation into its budget, the max-width cap never
 * binds on the print path, and the floor chain lands at exactly 7.5pt
 * (the reservation-fold pins — see solvePrintLayoutUnit's tests).
 */

import { describe, expect, it } from 'vitest';
import {
  CAP_HEIGHT_RATIO,
  DEFAULT_LINE_SPACING_PX,
  DEFAULT_SLOT_WIDTH_PX,
  SONG_END_DOUBLE_BAR_EXTENT_PX,
  resolveLayoutOptions,
} from '../../core/layout/metrics';
import { measure, note, track } from '../../core/layout/layoutTestFixtures';
import { layoutTrack } from '../../core/layout/layoutTrack';
import { buildSeedEditorSong } from '../state/seedEditorSong';
import {
  planPrintPages,
  PRINT_CONTENT_WIDTH_PX,
  PRINT_HEADER_BAND_PX,
  PRINT_PAGE_HEIGHT_MM,
  PRINT_PAGE_MARGIN_MM,
  PRINT_PAGE_SYSTEM_CAPACITY_PX,
  PRINT_PAGE_WIDTH_MM,
  PRINT_PX_TO_PT,
  PRINT_SCALE,
  PRINT_SYSTEM_GUTTER_PX,
  PRINT_TEXT_FONT_FLOOR_PX,
  PRINT_TEXT_FONT_FLOOR_PT,
  PX_PER_MM,
  PRINT_LAYOUT_BUDGET_PX,
  PRINT_LINE_SPACING_MARGIN_PX,
  PRINT_MIN_LINE_SPACING_PX,
  solvePrintLayoutUnit,
  systemRenderedHeightPx,
  systemRenderedSizePx,
  systemRenderedWidthPx,
  type PrintableLayoutGeometry,
  type PrintableSystemGeometry,
} from './printPagination';

/** A system `heightUnits` tall in LAYOUT units (rulerY 0 — the
 *  planner only reads the delta). */
function system(index: number, heightUnits: number): PrintableSystemGeometry {
  return { index, rulerY: 0, bottomY: heightUnits };
}

function layoutOf(
  systems: readonly PrintableSystemGeometry[],
  width = 800,
): PrintableLayoutGeometry {
  return { width, systems };
}

describe('planPrintPages — P5.8 greedy page packing', () => {
  it('keeps every system on one page when they all fit', () => {
    // GIVEN three 100-unit systems (80px each at PRINT_SCALE) in an
    // 800-unit layout (640px rendered — under the content width):
    const layout = layoutOf([system(0, 100), system(1, 100), system(2, 100)]);

    // WHEN the plan is computed,
    // THEN one page carries all three, offsets stacking under the
    // header band with the gutter between systems:
    const plan = planPrintPages(layout);
    expect(plan.pages).toHaveLength(1);
    expect(plan.pages[0].systemIndexes).toEqual([0, 1, 2]);
    const systemHeightPx = 100 * PRINT_SCALE;
    expect(plan.pages[0].systemTopOffsetsPx).toEqual([
      PRINT_HEADER_BAND_PX,
      PRINT_HEADER_BAND_PX + systemHeightPx + PRINT_SYSTEM_GUTTER_PX,
      PRINT_HEADER_BAND_PX + 2 * (systemHeightPx + PRINT_SYSTEM_GUTTER_PX),
    ]);
  });

  it('splits greedily when systems overflow the page capacity', () => {
    // GIVEN seven 250-unit systems (200px each): the capacity fits
    // FOUR (4×200 + 3×gutter ≤ capacity < 5×200 + 4×gutter):
    const systems = Array.from({ length: 7 }, (_, i) => system(i, 250));
    const layout = layoutOf(systems);
    const fourFit =
      4 * 200 + 3 * PRINT_SYSTEM_GUTTER_PX <= PRINT_PAGE_SYSTEM_CAPACITY_PX;
    const fiveDoNotFit =
      5 * 200 + 4 * PRINT_SYSTEM_GUTTER_PX > PRINT_PAGE_SYSTEM_CAPACITY_PX;
    expect(fourFit).toBe(true);
    expect(fiveDoNotFit).toBe(true);

    // WHEN the plan is computed,
    // THEN the split is 4 + 3 — the greedy break, deterministically:
    const plan = planPrintPages(layout);
    expect(plan.pages).toHaveLength(2);
    expect(plan.pages[0].systemIndexes).toEqual([0, 1, 2, 3]);
    expect(plan.pages[1].systemIndexes).toEqual([4, 5, 6]);
    // The second page restarts its offsets under the header band:
    expect(plan.pages[1].systemTopOffsetsPx[0]).toBe(PRINT_HEADER_BAND_PX);
  });

  it('never splits a system across pages (a system is atomic)', () => {
    // GIVEN a system taller than the whole page capacity plus two
    // normal ones: the oversized system owns a page alone (the
    // recorded degradation — unreachable at print scale, guarded),
    // and the next systems start a fresh page rather than joining it:
    const layout = layoutOf([system(0, 2000), system(1, 100), system(2, 100)]);
    const plan = planPrintPages(layout);
    expect(plan.pages).toHaveLength(2);
    expect(plan.pages[0].systemIndexes).toEqual([0]);
    expect(plan.pages[1].systemIndexes).toEqual([1, 2]);
  });

  it('plans zero pages for a layout with no systems', () => {
    expect(planPrintPages(layoutOf([])).pages).toHaveLength(0);
  });

  it('keeps every system exactly once, in order, for any packing', () => {
    // GIVEN a mixed layout (varying heights, wide enough to wrap —
    // 907.5 units render at 726px, past the Letter content width's
    // 720px, so the shrink path is exercised. 907.5 is a SYNTHETIC
    // over-wide input: the solver's reservation fold keeps real print
    // documents at or under 900 layout units, but the planner's
    // shrink-measurement CONTRACT must hold for ANY layout that
    // reaches it — the cap is the safety net, not the norm):
    const systems = [
      system(0, 100),
      system(1, 400),
      system(2, 50),
      system(3, 300),
      system(4, 100),
      system(5, 250),
    ];
    // WHEN the plan is computed,
    // THEN the flattened index list is exactly 0..5 (no system lost,
    // duplicated or reordered — the PDF page-parity pin depends on
    // it):
    const plan = planPrintPages(layoutOf(systems, 907.5));
    const flattened = plan.pages.flatMap((page) => page.systemIndexes);
    expect(flattened).toEqual([0, 1, 2, 3, 4, 5]);
    // And each page's systems region stays within capacity:
    for (const page of plan.pages) {
      let region = 0;
      for (const slot of page.systemIndexes) {
        const heightPx = systemRenderedHeightPx(907.5, systems[slot]);
        region +=
          (slot === page.systemIndexes[0] ? 0 : PRINT_SYSTEM_GUTTER_PX) +
          heightPx;
      }
      expect(region).toBeLessThanOrEqual(PRINT_PAGE_SYSTEM_CAPACITY_PX);
    }
  });
});

describe('systemRenderedWidthPx / systemRenderedHeightPx — the max-width shrink', () => {
  it('leaves a system under the content width alone', () => {
    // GIVEN an 800-unit layout (640px rendered — under the content
    // width):
    // THEN the rendered width is the natural scaled width:
    expect(systemRenderedWidthPx(800)).toBe(800 * PRINT_SCALE);
  });

  it('shrinks a packed system (plus end-bar extent) to the content width', () => {
    // GIVEN synthetic over-wide inputs at the FUNCTION's cap
    // contract: the content width in layout units (PRINT_CONTENT_
    // WIDTH_PX / PRINT_SCALE = 900.0000000000001 → the natural width
    // lands exactly on the cap) and one unit past it (901 → 720.8px
    // > the Letter content width of 720px). RE-DERIVED honestly:
    // these inputs no longer describe the print path's own documents
    // — the solver's reservation fold budgets the song-end extent out
    // of the system width, so a laid-out print document renders at
    // or under the cap and the cap never binds there (pinned below).
    // The cap STAYS the planner's safety net for any over-wide layout
    // that reaches it (a non-print layout, future drift):
    // THEN the rendered width caps at PRINT_CONTENT_WIDTH_PX:
    expect(systemRenderedWidthPx(PRINT_CONTENT_WIDTH_PX / PRINT_SCALE)).toBe(
      PRINT_CONTENT_WIDTH_PX,
    );
    expect(systemRenderedWidthPx(901)).toBe(PRINT_CONTENT_WIDTH_PX);
  });

  it('measures the SHRUNK height for an overflowing system', () => {
    // GIVEN a synthetic 901-unit layout (720.8px natural, the Letter
    // content width capped — the stylesheet's height:auto then scales
    // the height by the same factor; the print solver's fold keeps
    // real print documents at or under the cap — this pin carries
    // the planner's shrink-measurement CONTRACT for any over-wide
    // layout):
    const shrink = PRINT_CONTENT_WIDTH_PX / (901 * PRINT_SCALE);
    // THEN the rendered height carries the shrink (the planner must
    // measure this or pages overflow):
    expect(systemRenderedHeightPx(901, system(0, 100))).toBeCloseTo(
      100 * PRINT_SCALE * shrink,
      10,
    );
  });
});

describe('the owner-spec paper geometry — US Letter portrait', () => {
  it('pins the Letter sheet + 0.5in margins + the derived content box', () => {
    // GIVEN the owner's verbatim paper spec ("US Letter stock",
    // "0.5\" margins", portrait):
    // THEN the sheet is 8.5 × 11in in mm, the margin is 12.7mm, and
    // the content box derives from them (never a rounded literal):
    expect(PRINT_PAGE_WIDTH_MM).toBe(215.9);
    expect(PRINT_PAGE_HEIGHT_MM).toBe(279.4);
    expect(PRINT_PAGE_MARGIN_MM).toBe(12.7);
    expect(PRINT_CONTENT_WIDTH_PX).toBe((215.9 - 2 * 12.7) * PX_PER_MM);
    // The Letter sheet is WIDER than the old A4 content (the +22px
    // the solver spends on 4-per-line) and SHORTER (279.4 vs 297mm —
    // the pagination planner adapts by itself):
    expect(PRINT_CONTENT_WIDTH_PX).toBeCloseTo(720, 6);
    expect(PRINT_PAGE_HEIGHT_MM).toBeLessThan(297);
    // The page block + system capacity follow the shorter sheet:
    expect(PRINT_PAGE_SYSTEM_CAPACITY_PX).toBe(
      Math.floor(279.4 * PX_PER_MM - 2 * 12.7 * PX_PER_MM) - 2 - 26 - 22,
    );
  });

  it('keeps the px→pt chain and the MediaBox math on Letter points', () => {
    // GIVEN the PDF's single unit conversion (72/96):
    // THEN the Letter sheet is 612 × 792 pt — the e2e MediaBox pin's
    // numbers (the writer's formatPt rounds to 2 decimals, so the
    // float noise never reaches the PDF), derived here so the chain
    // stays single-sourced:
    expect(PRINT_PX_TO_PT).toBe(0.75);
    expect(PRINT_PAGE_WIDTH_MM * PX_PER_MM * PRINT_PX_TO_PT).toBeCloseTo(
      612,
      9,
    );
    expect(PRINT_PAGE_HEIGHT_MM * PX_PER_MM * PRINT_PX_TO_PT).toBeCloseTo(
      792,
      9,
    );
  });
});

describe('the text-font floor — 7.5pt paper, derived not magic', () => {
  it('pins the floor chain: floor × PRINT_SCALE × px→pt === 7.5pt', () => {
    // GIVEN the owner's second floor ruling ("reduce the font size to
    // 7.5pt instead of 8pt to make it all fit then that's acceptable"):
    expect(PRINT_TEXT_FONT_FLOOR_PT).toBe(7.5);
    // THEN the layout-px floor is the pt chain inverted EXACTLY —
    // retuning PRINT_SCALE or the px→pt factor moves the floor with
    // it (no magic 13.33 literal anywhere):
    expect(PRINT_TEXT_FONT_FLOOR_PX * PRINT_SCALE * PRINT_PX_TO_PT).toBe(7.5);
    expect(PRINT_TEXT_FONT_FLOOR_PX).toBeCloseTo(7.5 / (0.75 * 0.8), 10);
  });

  it('lifts every floored text class above its PRINT base size', () => {
    // RE-DERIVED (owner 7.5pt ruling): the old intent ("never below
    // the SCREEN size") is superseded — at 4-per-line the print unit
    // scales ~0.57, so the print BASE of the digit class is ~7.5
    // layout px and the floor (12.5) lifts it; the floor is a paper
    // spec (7.5pt), not a screen-size promise.
    const scale = PRINT_LAYOUT_BUDGET_PX / 4 / 16 / DEFAULT_SLOT_WIDTH_PX;
    expect(PRINT_TEXT_FONT_FLOOR_PX).toBeGreaterThanOrEqual(13 * scale);
    expect(PRINT_TEXT_FONT_FLOOR_PX).toBeGreaterThanOrEqual(11 * scale);
    expect(PRINT_TEXT_FONT_FLOOR_PX).toBeGreaterThanOrEqual(10 * scale);
  });
});

describe('the print line-spacing floor — vertical separation for paper readability (owner report)', () => {
  const fourFour = [{ measureIndex: 0, numerator: 4, denominator: 4 }];

  it('derives the floor from the cap height + the ink-gap margin (0.72 × 12.5 + 4 = 13.0)', () => {
    // GIVEN the floor constant's derivation chain:
    // THEN the margin is the one judgment number (4px of clear paper
    // between stacked digit cap-heights reads as separation on Letter
    // stock) and every other term derives — the cap ratio (the SAME
    // constant the knockout coverage pin rides) × the floor font, plus
    // the margin:
    expect(PRINT_LINE_SPACING_MARGIN_PX).toBe(4);
    expect(PRINT_MIN_LINE_SPACING_PX).toBe(
      CAP_HEIGHT_RATIO * PRINT_TEXT_FONT_FLOOR_PX +
        PRINT_LINE_SPACING_MARGIN_PX,
    );
    expect(PRINT_MIN_LINE_SPACING_PX).toBeCloseTo(13, 10);
  });

  it("binds where the unit scale alone left the owner's cramped ~2.45px ink gap", () => {
    // GIVEN the solved 4/4 unit (slot ≈ 12.83px → unit scale ≈ 0.573):
    const solve = solvePrintLayoutUnit(fourFour, 8);
    const unitScaledSpacingPx =
      DEFAULT_LINE_SPACING_PX * (solve.slotWidthPx / DEFAULT_SLOT_WIDTH_PX);
    // THEN the unit-scaled spacing (~11.45px) lands UNDER the floor —
    // its stacked-digit ink gap (~2.45px) is the owner's cramped
    // report — and the solve takes the floor instead:
    expect(unitScaledSpacingPx).toBeLessThan(PRINT_MIN_LINE_SPACING_PX);
    expect(
      unitScaledSpacingPx - CAP_HEIGHT_RATIO * PRINT_TEXT_FONT_FLOOR_PX,
    ).toBeCloseTo(2.45, 1);
    expect(solve.lineSpacingPx).toBe(PRINT_MIN_LINE_SPACING_PX);
  });

  it('keeps >= 3px of stacked-digit ink clearance at print (the clearance pin)', () => {
    // GIVEN digits render dominant-baseline:central on their string
    // line (SystemView): the clear ink gap between two stacked digits
    // is spacing − cap height:
    const solve = solvePrintLayoutUnit(fourFour, 8);
    const inkGapPx =
      solve.lineSpacingPx - CAP_HEIGHT_RATIO * PRINT_TEXT_FONT_FLOOR_PX;
    // THEN the gap clears the 3px pin (actual 4.0 = the margin — the
    // pin carries 1px of slack under the target because the cap ratio
    // is an estimate and rendering rounds):
    expect(inkGapPx).toBeGreaterThanOrEqual(3);
  });

  it('binds on BOTH solver branches (legibility AND the 2-per-line fallback)', () => {
    // GIVEN a legible 4/4 document and a fallback 12/4 document (the
    // solver's two solved branches — the unit scales land ~11.45px and
    // ~7.64px, both under the floor):
    const legible = solvePrintLayoutUnit(fourFour, 8);
    const fallback = solvePrintLayoutUnit(
      [{ measureIndex: 0, numerator: 12, denominator: 4 }],
      8,
    );
    // THEN BOTH branches take the floor (the max() lives in one place
    // — printLineSpacingPx — and every solved branch rides it):
    expect(legible.lineSpacingPx).toBe(PRINT_MIN_LINE_SPACING_PX);
    expect(fallback.lineSpacingPx).toBe(PRINT_MIN_LINE_SPACING_PX);
  });

  it('keeps the screen path at the base spacing (the floor is print-only)', () => {
    // GIVEN the screen path resolves layout options with no print
    // overrides (the screen layout never calls solvePrintLayoutUnit):
    // THEN the base spacing stands — the floor decouples PRINT staff
    // height only; screen geometry is pixel-identical:
    expect(resolveLayoutOptions().lineSpacingPx).toBe(DEFAULT_LINE_SPACING_PX);
    expect(resolveLayoutOptions().lineSpacingPx).toBe(20);
  });
});

describe('solvePrintLayoutUnit — the adaptive measures-per-line solver', () => {
  const fourFour = [{ measureIndex: 0, numerator: 4, denominator: 4 }];

  it('lands on 4 measures per line for 4/4 at the Letter budget', () => {
    // GIVEN the owner's target meter (4/4) on the Letter budget:
    const solve = solvePrintLayoutUnit(fourFour, 8);

    // THEN the solver lands on 4 (verified with the real layout math
    // below — this pin carries the solve's own output):
    expect(solve.measuresPerLine).toBe(4);
    // The solved unit: the FOLDED budget (the content width in layout
    // units minus the song-end double-bar extent the reservation fold
    // budgets out — then the 72px header the layout charges every
    // system) over 4 × 16 slots = 12.828125px (float safety aside) —
    // the owner's "~13px slot" collision case:
    const budgetPx = PRINT_LAYOUT_BUDGET_PX;
    expect(solve.slotWidthPx).toBeCloseTo((budgetPx / 64) * (1 - 1e-9), 9);
    // Line spacing: max(base × unit scale, the readability floor) —
    // ONE derivation, pinned in its max() form. At the 4/4 solve the
    // unit scale lands ~11.45px, UNDER the floor (13.0px) — the FLOOR
    // binds (owner report: "needs more vertical padding/separation of
    // the notes to make them readable when printed out."):
    expect(solve.lineSpacingPx).toBe(
      Math.max(
        DEFAULT_LINE_SPACING_PX * (solve.slotWidthPx / DEFAULT_SLOT_WIDTH_PX),
        PRINT_MIN_LINE_SPACING_PX,
      ),
    );
    expect(solve.lineSpacingPx).toBe(PRINT_MIN_LINE_SPACING_PX);
    expect(solve.lineSpacingPx).toBeLessThan(20);
    expect(solve.layoutOptions).toMatchObject({
      maxSystemWidthPx:
        PRINT_CONTENT_WIDTH_PX / PRINT_SCALE - SONG_END_DOUBLE_BAR_EXTENT_PX,
      slotWidthPx: solve.slotWidthPx,
      lineSpacingPx: solve.lineSpacingPx,
    });
  });

  it('drops to 3 per line when a 7/4 measure breaks the legibility bound', () => {
    // RE-DERIVED (owner 7.5pt ruling): at the 12.5px floor the bound
    // is 8.333px — a 6/4 measure (24 slots) now SOLVES 4-per-line at
    // 8.552px (condense ~41%, inside the bound); the drop case moves
    // to 7/4 (28 slots): N=4 solves 7.33px (< bound), N=3 solves
    // 9.77px (≥ bound) → 3 per line (the recorded non-4/4 posture:
    // the worst window forces the unit, the floor bound the count):
    const sevenFour = [{ measureIndex: 0, numerator: 7, denominator: 4 }];

    // WHEN the solver runs,
    // THEN it lands on 3:
    const solve = solvePrintLayoutUnit(sevenFour, 8);
    expect(solve.measuresPerLine).toBe(3);
    const budgetPx = PRINT_LAYOUT_BUDGET_PX;
    expect(solve.slotWidthPx).toBeCloseTo((budgetPx / 84) * (1 - 1e-9), 9);

    // AND the 6/4 case is recorded where it now lands (4 per line):
    const sixFour = solvePrintLayoutUnit(
      [{ measureIndex: 0, numerator: 6, denominator: 4 }],
      8,
    );
    expect(sixFour.measuresPerLine).toBe(4);
  });

  it('forces the worst window on mixed meters (per-measure width)', () => {
    // GIVEN a mixed song (4/4 with a 6/4 at measure 4 — and the
    // signature PERSISTS until the next event, so the 4/4 at measure
    // 5 ends the excursion: the heaviest 4-window carries
    // 3×16 + 24 = 72 slots):
    const mixed = [
      { measureIndex: 0, numerator: 4, denominator: 4 },
      { measureIndex: 4, numerator: 6, denominator: 4 },
      { measureIndex: 5, numerator: 4, denominator: 4 },
    ];

    // WHEN the solver runs,
    // THEN it solves the WORST window (72 slots → 11.4028px folded
    // budget ÷ 72, above the bound) and keeps 4 per line — the light
    // 4/4 windows fit with room to spare (the solver handles
    // per-measure width):
    const solve = solvePrintLayoutUnit(mixed, 8);
    expect(solve.measuresPerLine).toBe(4);
    const budgetPx = PRINT_LAYOUT_BUDGET_PX;
    expect(solve.slotWidthPx).toBeCloseTo((budgetPx / 72) * (1 - 1e-9), 9);
  });

  it('implements the 2-per-line fallback for 12/4 (TEF-importable): 2 per line AND the floor survives shrink-free', () => {
    // GIVEN a 12/4 document (48 slots/measure — TEF-importable, so
    // the fallback posture is reachable, not the "~47 slots per
    // measure" theoretical the old comment claimed): N=4 solves
    // 4.28px, N=3 5.70px, N=2 8.55px (folded budget ÷ slots) — ALL
    // under the legibility bound (floor font × 2/3 ≈ 8.889px):
    const twelveFour = [{ measureIndex: 0, numerator: 12, denominator: 4 }];

    // WHEN the solver runs,
    // THEN it lands on 2 per line AND the fallback posture SOLVES
    // the N=2 fit unit (review round 076e24f item 1 — the pre-fix
    // code left the slot at DEFAULT 22.4px here while its comment
    // claimed "the fit still holds"):
    const solve = solvePrintLayoutUnit(twelveFour, 8);
    expect(solve.measuresPerLine).toBe(2);
    const budgetPx = PRINT_LAYOUT_BUDGET_PX;
    expect(solve.slotWidthPx).toBeCloseTo((budgetPx / 96) * (1 - 1e-9), 9);

    // AND the readability floor binds on the FALLBACK branch too (the
    // unit scale there lands ~7.64px — far under the floor; the max()
    // pin carries BOTH branches' derivation):
    expect(solve.lineSpacingPx).toBe(
      Math.max(
        DEFAULT_LINE_SPACING_PX * (solve.slotWidthPx / DEFAULT_SLOT_WIDTH_PX),
        PRINT_MIN_LINE_SPACING_PX,
      ),
    );
    expect(solve.lineSpacingPx).toBe(PRINT_MIN_LINE_SPACING_PX);

    // AND the fit invariant the fallback exists for: the worst
    // 2-window packs into the budget by construction (the float
    // safety keeps the greedy packer from bouncing the 2nd measure
    // on representation noise):
    expect(96 * solve.slotWidthPx).toBeLessThanOrEqual(budgetPx);

    // AND the observable outcome through layoutTrack itself (the
    // real packing path, not a mirror of it): the packer keeps 2
    // measures per line — the pre-fix DEFAULT-slot geometry emitted
    // ONE measure per system (1075px of notation against the 821px
    // folded budget):
    const layout = layoutTrack(
      track(Array.from({ length: 8 }, () => measure([note(5, 0)]))),
      twelveFour,
      [],
      solve.layoutOptions,
    );
    expect(layout.systems).toHaveLength(4);
    expect(layout.systems[0].measures).toHaveLength(2);

    // AND the floor text survives at ≥ 7.5pt paper via SHRINK-FREE
    // geometry: the packed system's content extent (header + 2
    // measures + the song-end double-bar reservation) never exceeds
    // the document width the svg's viewBox carries — the fallback
    // adds NO content-driven shrink. The floor rides the floor chain
    // (12.5 layout px × 0.8 × 0.75 = 7.5pt — pinned exact above)
    // through the RESERVATION FOLD's budget: the extent lives inside
    // the document width (layout.width × PRINT_SCALE ≤ the content
    // width — pinned on the seed below), so the max-width cap never
    // binds and the chain lands literal on paper — never a content
    // overflow past the viewBox, never a shrink under 7.5pt.
    const lastSystem = layout.systems[layout.systems.length - 1];
    const lastMeasure = lastSystem.measures[lastSystem.measures.length - 1];
    const contentRightEdgePx =
      lastMeasure.x + lastMeasure.width + SONG_END_DOUBLE_BAR_EXTENT_PX;
    expect(contentRightEdgePx).toBeLessThanOrEqual(layout.width);
  });

  it('records the same 2-per-line fallback posture for 47/4 (the solved fit unit, not the DEFAULT slot)', () => {
    // GIVEN an absurd 47/4 document (188 slots/measure): even N=2
    // solves a 2.2px slot — far under the bound:
    const absurd = [{ measureIndex: 0, numerator: 47, denominator: 4 }];

    // WHEN the solver runs,
    // THEN it lands on 2 per line AND — the SAME posture as 12/4 —
    // SOLVES the N=2 fit unit (folded budget ÷ 376 ≈ 2.18px): the worst
    // 2-window packs the budget, the packer keeps 2 per line, the
    // floor text survives shrink-free, and the condense runs far
    // past the 42% bound — the honest trade at absurd densities
    // (the owner's 8pt floor beats the condense preference):
    const solve = solvePrintLayoutUnit(absurd, 4);
    expect(solve.measuresPerLine).toBe(2);
    const budgetPx = PRINT_LAYOUT_BUDGET_PX;
    expect(solve.slotWidthPx).toBeCloseTo((budgetPx / 376) * (1 - 1e-9), 9);
    expect(376 * solve.slotWidthPx).toBeLessThanOrEqual(budgetPx);

    const layout = layoutTrack(
      track(Array.from({ length: 4 }, () => measure([note(5, 0)]))),
      absurd,
      [],
      solve.layoutOptions,
    );
    expect(layout.systems).toHaveLength(2);
    expect(layout.systems[0].measures).toHaveLength(2);
  });

  it('guards the vacuous solve (a document without measures)', () => {
    // GIVEN zero measures (nothing to pack):
    const solve = solvePrintLayoutUnit(fourFour, 0);
    // THEN the solve is vacuous — base unit, target count, no crash.
    // The vacuous path keeps the FULL content width: no measures →
    // no end bar → no double-bar reservation to fold (mirrors
    // layoutTrack's own measureCount > 0 condition):
    expect(solve.slotWidthPx).toBe(DEFAULT_SLOT_WIDTH_PX);
    expect(solve.lineSpacingPx).toBe(20);
    expect(solve.layoutOptions).toEqual({
      maxSystemWidthPx: PRINT_CONTENT_WIDTH_PX / PRINT_SCALE,
    });
  });

  it('packs the 4/4 seed at 4 measures per line on the real layout', () => {
    // GIVEN the product seed (Seed Riff — five 4/4 measures) laid
    // out with the SOLVED options through layoutTrack itself (the
    // real packing path, not a mirror of it):
    const seed = buildSeedEditorSong();
    const track = seed.document.tracks[0];
    const solve = solvePrintLayoutUnit(
      seed.document.timeSignatures ?? [],
      track.measures.length,
    );
    const layout = layoutTrack(
      track,
      seed.document.timeSignatures ?? [],
      seed.document.chords ?? [],
      solve.layoutOptions,
    );

    // THEN the opening system carries exactly 4 measures (the owner's
    // target — the float-safety margin keeps the greedy packer from
    // bouncing the 4th on representation noise) and the leftover
    // measure opens the second line:
    expect(layout.systems).toHaveLength(2);
    expect(layout.systems[0].measures).toHaveLength(4);
    expect(layout.systems[1].measures).toHaveLength(1);
    // The laid-out unit IS the solved unit (the grid geometry
    // contract rides it: stems/ticks aligned, barline midway):
    expect(layout.systems[0].measures[0].slotWidthPx).toBeCloseTo(
      solve.slotWidthPx,
      2,
    );
    // AND the cap does NOT bind (the reservation fold — owner 8pt
    // floor is a SPEC): the laid-out document's natural width
    // (header + 4 measures + the end-bar reservation) renders at or
    // under the content width, so the planner's max-width shrink
    // never engages and the floor chain survives to paper. The seed
    // lands STRICTLY under (720 < 720.0000000000001); the epsilon
    // absorbs float noise if the constants are ever retuned:
    const naturalWidthPx = layout.width * PRINT_SCALE;
    expect(naturalWidthPx).toBeLessThanOrEqual(PRINT_CONTENT_WIDTH_PX + 1e-9);
    expect(systemRenderedWidthPx(layout.width)).toBe(naturalWidthPx);
  });

  it('keeps the floor text at the literal 8pt on BOTH print paths (the cap never binds)', () => {
    // GIVEN the seed laid out with the SOLVED options through
    // layoutTrack itself (the real packing path):
    const seed = buildSeedEditorSong();
    const track = seed.document.tracks[0];
    const solve = solvePrintLayoutUnit(
      seed.document.timeSignatures ?? [],
      track.measures.length,
    );
    const layout = layoutTrack(
      track,
      seed.document.timeSignatures ?? [],
      seed.document.chords ?? [],
      solve.layoutOptions,
    );

    // The ONLY thing between the svg's scaled width and the paper is
    // the stylesheet's max-width shrink factor — computed here from
    // the SAME planner constant the cap reads:
    const shrink =
      systemRenderedWidthPx(layout.width) / (layout.width * PRINT_SCALE);

    // THEN the cap does not bind (the reservation fold): the shrink
    // is 1, and the browser-print floor (svg width attr → paper px →
    // pt at 0.75) rides the chain LITERAL — the pre-fold code put
    // this at ~7.94pt (725.6px of natural width against the 720px
    // cap):
    expect(shrink).toBe(1);
    const browserPrintFloorPt =
      PRINT_TEXT_FONT_FLOOR_PX * PRINT_SCALE * shrink * PRINT_PX_TO_PT;
    expect(browserPrintFloorPt).toBeGreaterThanOrEqual(
      PRINT_TEXT_FONT_FLOOR_PT,
    );

    // AND the PDF writer path: the system rasterises at the svg's
    // width attribute (layout.width × PRINT_SCALE) and is placed at
    // systemRenderedWidthPx × px→pt — with the cap non-binding the
    // placement scale equals the browser's, so the SAME chain holds
    // (the floor is ≥ 8pt on paper in the PDF too, not just the
    // browser print):
    const placement = systemRenderedSizePx(layout.width, layout.systems[0]);
    const pdfFloorPt =
      PRINT_TEXT_FONT_FLOOR_PX *
      PRINT_SCALE *
      (placement.widthPx / (layout.width * PRINT_SCALE)) *
      PRINT_PX_TO_PT;
    expect(pdfFloorPt).toBeGreaterThanOrEqual(PRINT_TEXT_FONT_FLOOR_PT);
  });
});
