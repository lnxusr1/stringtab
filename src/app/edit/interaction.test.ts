/**
 * P1.6 canvas hit-testing — unit tests.
 *
 * The layout engine gives us a real LaidOutDocument to test against;
 * test geometry is DERIVED from that layout (measure x/width/slot
 * spacing), never hardcoded — the line-breaking engine stretches
 * measures to fill the system width, so fixed pixel guesses would be
 * wrong by construction.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hasCorpusFixture } from '../../core/tef/testCorpus';
import { describe, expect, it } from 'vitest';
import { layoutTrack } from '../../core/layout/layoutTrack';
import { parseTef } from '../../core/tef/index';
import {
  EIGHTH,
  HALF,
  measure,
  note,
  QUARTER,
  rest,
  SIXTEENTH,
  track,
} from '../../core/layout/layoutTestFixtures';
import {
  cellOfTarget,
  clientToViewBox,
  GLYPH_HIT_HALF_PX,
  parseNoteId,
  resolveCanvasTarget,
} from './interaction';

// Two-measure 4/4 guitar track: m0 full (4 quarters), m1 half-full
// (2 eighths). Geometry below is read off the produced layout.
const TRACK = track([
  measure([note(5, 0), note(4, 0), note(3, 0), note(2, 0)]), // m0: full
  // m1: eighths (slots 0..4) + a half rest (4..12) — the box still
  // spans the full 16-slot grid (naturalWidths = slotsPerMeasure·w);
  // slots 12..16 are bare staff.
  measure([note(5, 2, EIGHTH), note(4, 2, EIGHTH), rest(HALF)]),
  // m2: empty — the minimal span carries true empty slots.
  measure([]),
]);
// The half-slot grid insets place every grid half a slot inside its
// box edge; the fixture's three measures still need ONE system for
// the measure-index expectations below.
const LAYOUT = layoutTrack(
  TRACK,
  [{ measureIndex: 0, numerator: 4, denominator: 4 }],
  [],
  { maxSystemWidthPx: 1600 },
);

describe('parseNoteId', () => {
  it.each([
    ['m0n0', { measureIndex: 0, noteIndex: 0 }],
    ['m12n3', { measureIndex: 12, noteIndex: 3 }],
  ])('parses %s', (id, expected) => {
    expect(parseNoteId(id)).toEqual(expected);
  });

  it.each(['', 'note-3', 'm3', 'n3', 'm-1n2', 'mxn2', 'm3n'])(
    'rejects malformed id %s',
    (id) => {
      expect(parseNoteId(id)).toBeNull();
    },
  );
});

describe('clientToViewBox', () => {
  it('maps client coords proportionally (zoom-independent)', () => {
    const rect = { left: 100, top: 50, width: 400, height: 200 };
    const viewBox = { width: 800, height: 400 };
    expect(clientToViewBox(rect, viewBox, 200, 100)).toEqual({
      x: 200,
      y: 100,
    });
    expect(clientToViewBox(rect, viewBox, 100, 50)).toEqual({ x: 0, y: 0 });
    expect(clientToViewBox(rect, viewBox, 500, 250)).toEqual({
      x: 800,
      y: 400,
    });
  });
});

// System 0 geometry is DERIVED from the layout (the line-breaking
// engine stretches measures to fill the system width — hardcoding
// pixel assumptions here would just re-derive the wrong numbers).
const SYSTEM = LAYOUT.systems[0];
const M0 = SYSTEM.measures[0];
const M1 = SYSTEM.measures[1];
const M2 = SYSTEM.measures[2];
const LINE_SPACING =
  (SYSTEM.staffBottomY - SYSTEM.staffTopY) / (LAYOUT.stringLines.length - 1);
function lineY(lineIndex: number): number {
  return SYSTEM.staffTopY + lineIndex * LINE_SPACING;
}

// v3 hit-family layout: one rest per body family (bar / zigzag /
// slant+hooks), each sitting at its measure's slot-0 onset column —
// the column the glyph rides and the hit box hugs.
const HIT_TRACK = track([
  measure([rest(HALF)]),
  measure([rest(QUARTER)]),
  measure([rest(EIGHTH)]),
  measure([rest(SIXTEENTH)]),
]);
const HIT_LAYOUT = layoutTrack(
  HIT_TRACK,
  [{ measureIndex: 0, numerator: 4, denominator: 4 }],
  [],
  { maxSystemWidthPx: 1600 },
);

describe('resolveCanvasTarget', () => {
  it('resolves a point inside a note slot column to the CELL (not the note)', () => {
    // m0 note 1 (quarter, slots 4..8): drawn region 5's CENTRE x
    // (measure.x + 5.5·w → v = 5.5 — the region-floor mapping's
    // robust interior, not a region boundary), y on line 2 — white
    // space inside a note's span is a placement CELL (the owner's
    // grid model), not a selection target.
    expect(
      resolveCanvasTarget(LAYOUT, M0.x + 5.5 * M0.slotWidthPx, lineY(2)),
    ).toEqual({
      kind: 'cell',
      measureIndex: 0,
      slotOffset: 5,
      stringIndex: 3,
      coveringIndex: 1,
      coveringString: 4,
    });
  });

  it('resolves a click ON a fret number to that note', () => {
    // The glyph box hugs the number: m0 note 1's onset at slot 4.
    const onsetX = M0.x + M0.slotWidthPx / 2 + 4 * M0.slotWidthPx;
    expect(resolveCanvasTarget(LAYOUT, onsetX, lineY(1))).toEqual({
      kind: 'note',
      measureIndex: 0,
      noteIndex: 1,
      slotOffset: 4,
      stringIndex: LAYOUT.stringLines[1].stringIndex,
    });
  });

  it('resolves an empty position to the measure + nearest string', () => {
    // m2 is empty (minimal span); drawn region 1's CENTRE x
    // (measure.x + 1.5·w → v = 1.5), y on line 3.
    const target = resolveCanvasTarget(
      LAYOUT,
      M2.x + 1.5 * M2.slotWidthPx,
      lineY(3),
    );
    expect(target).toEqual({
      kind: 'cell',
      measureIndex: 2,
      slotOffset: 1,
      stringIndex: LAYOUT.stringLines[3].stringIndex,
      coveringIndex: null,
      coveringString: null,
    });
  });

  it('maps a click right of the region centre to THAT region (floor — round would say the next)', () => {
    // THE CELL PATH'S CONTRACT (owner rest-decomposition report,
    // re-derived under the region origin): the region the user
    // clicked. v = 3.7 sits right of region 3's centre (3.5), where
    // the old nearest-onset (round) mapping jumped to slot 4; floor
    // keeps the clicked region honest (m2 is empty: coveringIndex
    // null). The click rides the REGION coordinate (measure.x +
    // 3.7·w) — the old "+ gridX" offset was the tick-grid origin's
    // half-slot inset, the owner's half-cell root cause.
    const target = resolveCanvasTarget(
      LAYOUT,
      M2.x + 3.7 * M2.slotWidthPx,
      lineY(1),
    );
    expect(target.kind).toBe('cell');
    expect(target.kind === 'cell' && target.slotOffset).toBe(3);
  });

  it('tolerates half a line spacing above/below the outer lines', () => {
    const emptyX = M2.x + 1.5 * M2.slotWidthPx;
    // Within the tolerance above the top line.
    const above = resolveCanvasTarget(
      LAYOUT,
      emptyX,
      SYSTEM.staffTopY - LINE_SPACING * 0.45,
    );
    expect(above.kind).toBe('cell');
    // Beyond the tolerance → outside.
    expect(
      resolveCanvasTarget(LAYOUT, emptyX, SYSTEM.staffTopY - LINE_SPACING).kind,
    ).toBe('outside');
    expect(
      resolveCanvasTarget(LAYOUT, emptyX, SYSTEM.staffBottomY + LINE_SPACING)
        .kind,
    ).toBe('outside');
  });

  it('resolves outside for the header gutter and beyond the last measure', () => {
    // x inside the header area (y in the staff band).
    expect(resolveCanvasTarget(LAYOUT, M0.x - 20, lineY(2)).kind).toBe(
      'outside',
    );
    // x past the LAST measure's right edge (double-bar extent).
    expect(
      resolveCanvasTarget(LAYOUT, M2.x + M2.width + 1, lineY(2)).kind,
    ).toBe('outside');
  });

  it('keeps a cell inside a rest span a PLAIN cell — the covering predicate excludes rests (owner bug report)', () => {
    // OWNER REPORT (specs/screenshots/rest_error.png): clicking
    // inside a rest's covered timing used to address the covering
    // rest (coveringIndex 2) — the span-highlight selection a rest
    // must not carry. A rest is not a stringed note: the cell path's
    // covering predicate is notes-only, so region 6 of m1 (centre
    // measure.x + 6.5·w, inside its half rest, slots 4..12)
    // resolves to a bare cell — the cursor/placement target. The
    // onset column still selects the rest (the pin below is
    // untouched).
    const target = resolveCanvasTarget(
      LAYOUT,
      M1.x + 6.5 * M1.slotWidthPx,
      lineY(2),
    );
    expect(target.kind === 'cell' && target.measureIndex).toBe(1);
    expect(target.kind === 'cell' && target.slotOffset).toBe(6);
    expect(target.kind === 'cell' && target.coveringIndex).toBeNull();
    expect(target.kind === 'cell' && target.coveringString).toBeNull();
  });

  it('still covers a NOTE span on the cell path (the exclusion is rests-only)', () => {
    // Regression twin: m1's second eighth (onset 2, slots 2..4)
    // still covers region 2's centre (measure.x + 2.5·w) — the
    // covering-SELECTION contract for notes stands exactly as the
    // owner report found it; only the rest member of the predicate
    // went away.
    const target = resolveCanvasTarget(
      LAYOUT,
      M1.x + 2.5 * M1.slotWidthPx,
      lineY(2),
    );
    expect(target.kind === 'cell' && target.slotOffset).toBe(2);
    expect(target.kind === 'cell' && target.coveringIndex).toBe(1);
    expect(target.kind === 'cell' && target.coveringString).toBe(4);
  });

  it('resolves a click ON the rest onset column as the rest note', () => {
    // ONSET-ALIGNMENT PIN (owner feedback lane): the rest glyph rides
    // its OWN onset tick column (slot 4 of m1's half rest), the same
    // column note stems ride — so the glyph box hugs THAT column and
    // a click on the visible glyph selects the rest (the old span-
    // center hit box made the glyph itself unclickable).
    const onsetX = M1.x + M1.slotWidthPx / 2 + 4 * M1.slotWidthPx;
    const target = resolveCanvasTarget(LAYOUT, onsetX, lineY(2));
    expect(target.kind === 'note' && target.noteIndex).toBe(2);
    expect(target.kind === 'note' && target.measureIndex).toBe(1);
  });

  it('resolves clicks on every rest body family onset column as the rest note', () => {
    // HIT-MODEL PIN (v3 per-duration bodies): the click box is
    // duration-agnostic — ±GLYPH_HIT_HALF_PX around the ONSET column
    // (the stem column the glyph rides; the marquee mirror in
    // EditorCanvas builds the SAME box, so one model covers click +
    // marquee) — so the v3 slant bodies' onsets select exactly like
    // the bars' do. The tolerance is NOT re-derived from the glyph
    // bbox and the new bodies do not shift it: the box hugs the
    // COLUMN, not the ink. The family-scale relationship is
    // duration-agnostic and UNAFFECTED by the v5 0.7× cut: the 8px
    // HALF-box stays under the HALF-slot (slotWidth/2 = 11.2px at
    // the seed zoom) — equivalently the 16px box under the 22.4px
    // slot. (Review round d3370d4: this sentence used to compare
    // the FULL box against the half-slot — "2×8px stays under
    // 11.2px" — and 16 is NOT under 11.2; the pin below compares
    // like with like.) Recorded posture at v5 scale: the quarter's
    // ink half-width (0.371u ≈ 7.4px at the default 20px unit) now
    // sits INSIDE the 8px half-box (the v4 quarter's 11.1px
    // half-reach exceeded it by design); the hook family's left
    // reach still exceeds it (−0.688u ≈ 13.8px at the 64th) and the
    // bar's half-width (0.42u = 8.4px) pokes 0.4px past — both by
    // design: the box hugs the COLUMN, not the ink.
    const hitSystem = HIT_LAYOUT.systems[0];
    const hitSpacing =
      (hitSystem.staffBottomY - hitSystem.staffTopY) /
      (HIT_LAYOUT.stringLines.length - 1);
    const midY = hitSystem.staffTopY + 2 * hitSpacing;
    for (const measureIndex of [0, 1, 2, 3]) {
      const hitMeasure = hitSystem.measures.find(
        (candidate) => candidate.measureIndex === measureIndex,
      );
      if (hitMeasure === undefined) {
        throw new Error(`unreachable: measure ${measureIndex} missing`);
      }
      const onsetX = hitMeasure.x + hitMeasure.slotWidthPx / 2;
      const target = resolveCanvasTarget(HIT_LAYOUT, onsetX, midY);
      expect(
        target.kind === 'note' &&
          target.noteIndex === 0 &&
          target.measureIndex === measureIndex,
        `measure ${measureIndex}: onset column must select its rest`,
      ).toBe(true);
    }
  });

  it('maps the CENTRE of every drawn region to that region (floor — dust can never flip a boundary again)', () => {
    // THE OWNER-REPORT REGRESSION (rest decomposition), RE-DERIVED
    // against the region origin: the cell path's centre click used
    // to round — the centre of a column (v = s + 0.5) sat exactly on
    // a rounding boundary, and float dust decided s vs s+1 (probe:
    // v=0.5000000000000001 → slot 1 — the owner's first-beat rest
    // came back as a four-rest decomposition at beats
    // 1.25/3.25/4.25/4.75: [1, 16) instead of ONE whole rest at
    // [0, 16)). FLOOR is the fix that story bought; THIS lane moves
    // the ORIGIN: the centre of drawn region s is
    // measure.x + (s + 0.5)·w. The first-beat witness is the centre
    // of region 0 itself (v = 0.5 → floor 0 → ONE whole rest — the
    // 4.75 run was the ROUND mapping's, not floor's, and the origin
    // fix does not disturb it). Under region-floor EVERY region
    // centre must resolve to THAT region — all 16 regions × all
    // string lines of the empty measure (m2), cheaply. Every centre
    // is a robust interior now (the region boundaries sit a full
    // half slot away on each side); under the OLD tick-grid origin
    // region 15's centre had coincided with the measure box's right
    // edge (the half-slot gridInset), which is why the pre-re-
    // derivation pin looped 0..14 and pinned column 15 separately —
    // the region origin retires that special case.
    for (
      let lineIndex = 0;
      lineIndex < LAYOUT.stringLines.length;
      lineIndex += 1
    ) {
      const y = lineY(lineIndex);
      for (let slot = 0; slot <= 15; slot += 1) {
        const x = M2.x + (slot + 0.5) * M2.slotWidthPx;
        const target = resolveCanvasTarget(LAYOUT, x, y);
        expect(
          target.kind === 'cell' &&
            target.slotOffset === slot &&
            target.coveringIndex === null,
          `region ${slot} centre on line ${lineIndex} must resolve to region ${slot}`,
        ).toBe(true);
      }
    }
  });

  it('a click on the glyph box LEFT reach still selects the note (the box hugs the NUMBER — the column mappings never decide a box hit)', () => {
    // THE GLYPH-PATH INDEPENDENCE PIN, re-derived under the region
    // origin: the highlight box is centred on its onset tick
    // (±8px around it), and the tick sits at the CENTRE of the
    // box's own drawn region — so the box's left reach (0.3 slots =
    // 6.7px left of the tick) is INSIDE the box's own region under
    // BOTH mappings (the pre-fix tick-grid floor had dropped it
    // into the previous column — that split is gone with the origin
    // fix: round(v) and floor(v + 0.5) coincide once the region is
    // tick-centred). The pin's job now: the box hit is decided by
    // |x − note.x| ≤ GLYPH_HIT_HALF_PX, never by the column
    // arithmetic — a future box widening or mapping refactor must
    // not be able to walk a box click off its own note. m0 note 1's
    // onset is slot 4; the click must select it.
    const leftReachX = M0.gridX + 3.7 * M0.slotWidthPx;
    const target = resolveCanvasTarget(LAYOUT, leftReachX, lineY(1));
    expect(
      target.kind === 'note' &&
        target.noteIndex === 1 &&
        target.measureIndex === 0 &&
        target.slotOffset === 4,
    ).toBe(true);
  });

  describe('the drawn slot-region origin (owner half-cell report)', () => {
    // OWNER REPORT, verbatim: "on the note canvas when I click in a
    // cell it's a little weird. if I click the right half of the
    // cell it highlights the cell I'm targeting, but if I click the
    // left side of the cell it highlights the cell to the left of
    // the one I'm targeting." Root cause: the cell path floored the
    // TICK-GRID coordinate (gridX = measure.x + gridInset, half a
    // slot inside the box), while the drawn cell-family boxes span
    // the measure-box slot regions [measure.x + s·w, measure.x +
    // (s + 1)·w) — the hit grid sat half a slot right of the drawn
    // grid. These pins ride the drawn origin (m2 is empty: every
    // region is a bare cell).
    it('maps a click in the LEFT half of a drawn region to THAT region (the old gridX origin said the region to the left)', () => {
      // Mutation witness: under the old tick-grid origin a click at
      // measure.x + (s + 0.25)·w computed v ∈ [s − 0.5, s) → floor
      // s − 1 — the owner's exact symptom. Region-floor says s.
      // (s starts at 1: at s = 0 the old mapping's clamp also said
      // 0, so the first region cannot witness the mutation.)
      for (let slot = 1; slot <= 15; slot += 1) {
        const x = M2.x + (slot + 0.25) * M2.slotWidthPx;
        const target = resolveCanvasTarget(LAYOUT, x, lineY(1));
        expect(
          target.kind === 'cell' && target.slotOffset === slot,
          `left half of region ${slot} must resolve to region ${slot} (the old mapping said ${slot - 1})`,
        ).toBe(true);
      }
    });

    it('maps a click in the RIGHT half of a drawn region to THAT region', () => {
      // The half the owner reported as working — it must STAY
      // working under the origin fix (the old mapping's right half
      // agreed by construction: v ∈ [s, s + 0.5) → floor s).
      for (let slot = 0; slot <= 15; slot += 1) {
        const x = M2.x + (slot + 0.75) * M2.slotWidthPx;
        const target = resolveCanvasTarget(LAYOUT, x, lineY(1));
        expect(
          target.kind === 'cell' && target.slotOffset === slot,
          `right half of region ${slot} must resolve to region ${slot}`,
        ).toBe(true);
      }
    });

    it('maps the EXACT region boundary measure.x + s·w to region s (floor semantics — the boundary belongs to the region it opens)', () => {
      // Dust honesty (probe-verified against the seed layout):
      // roundPx rounds to 2 decimals, so
      // (M2.x + s·w − M2.x)/M2.slotWidthPx lands 1 ulp BELOW s for
      // most s (probe: s=1 → 0.999999999999999 → floor 0 — a real
      // coordinate that sits left of the boundary, not a mapping
      // bug) and exact-or-above for the rest. The pin rides the s
      // values whose arithmetic divides exactly; the floor
      // contract itself is origin-correct at EVERY boundary — the
      // old gridX origin said s − 1 there (v = s − 0.5) with no
      // dust help. Re-probe this list if the layout constants move.
      // s starts at 3 because s = 0 is a MEASURE seam, not a
      // region seam: x = measure.x is also the previous measure's
      // right edge (the extent guard admits both edges), and the
      // loop hands it to the previous measure — the seam is owned
      // by the extent guard, the region floor by this pin.
      for (const slot of [3, 4, 5, 8, 9, 10, 13, 15]) {
        const x = M2.x + slot * M2.slotWidthPx;
        const target = resolveCanvasTarget(LAYOUT, x, lineY(1));
        expect(
          target.kind === 'cell' && target.slotOffset === slot,
          `boundary at region ${slot}'s left edge must resolve to region ${slot} (the old mapping said ${slot - 1})`,
        ).toBe(true);
      }
    });

    it('folds the measure box right edge into the last region (the clamp, not a phantom column 16)', () => {
      // x = measure.x + width → v = slots → floor slots; the clamp
      // folds it into region 15 either way the division's dust
      // lands (the extent guard admits x == width). The old
      // tick-grid origin reached its own edge variant (v = 15.5 →
      // round 16) by a different route — the clamp owns both.
      const target = resolveCanvasTarget(LAYOUT, M2.x + M2.width, lineY(1));
      expect(
        target.kind === 'cell' && target.slotOffset === 15,
        'the right edge must fold into region 15',
      ).toBe(true);
    });
  });
});

describe('cellOfTarget (P5.4 drop cells / P5.6 cursor cells)', () => {
  it('addresses a NOTE target by its grid cell', () => {
    // The same glyph click the note-target test above resolves: the
    // cell underneath it (onset slot + the hover row's string).
    const onsetX = M0.x + M0.slotWidthPx / 2 + 4 * M0.slotWidthPx;
    const target = resolveCanvasTarget(LAYOUT, onsetX, lineY(1));
    expect(target.kind).toBe('note');
    expect(cellOfTarget(target)).toEqual({
      measureIndex: 0,
      slotOffset: 4,
      stringIndex: LAYOUT.stringLines[1].stringIndex,
    });
  });

  it('addresses a CELL target by its grid cell (the covering note is irrelevant)', () => {
    // Region 5's centre x on line 2 (measure.x + 5.5·w): a placement
    // cell inside a note's span — the drop/cursor cell is the CELL,
    // not the covering note.
    const target = resolveCanvasTarget(
      LAYOUT,
      M0.x + 5.5 * M0.slotWidthPx,
      lineY(2),
    );
    expect(cellOfTarget(target)).toEqual({
      measureIndex: 0,
      slotOffset: 5,
      stringIndex: 3,
    });
  });

  it('returns null for the outside (no measure exists to drop on)', () => {
    expect(cellOfTarget({ kind: 'outside' })).toBeNull();
  });
});

describe('dense-song census — the insert-rest row is never dead (owner report 2026-12-26)', () => {
  it.skipIf(!hasCorpusFixture('Ban-AngelineBaker-Bas.tef'))(
    'Ban-AngelineBaker-Bas track 0 has ZERO free cells (every clickable cell covered)',
    () => {
    // The census behind 586d93f: on a dense tab every clickable cell
    // sits inside some note's span (cellFree = 0), which is why the
    // covered-cell truncation semantics had to exist. If the covering
    // predicate ever changes, this pin tells the truth first.
    const bytes = new Uint8Array(
      readFileSync(
        join(
          process.cwd(),
          'specs/fixtures/tef-samples/Ban-AngelineBaker-Bas.tef',
        ),
      ),
    );
    const doc = parseTef(bytes).document;
    const track = doc.tracks[0];
    const layout = layoutTrack(track, doc.timeSignatures);
    const lineCount = layout.stringLines.length;
    const spacing =
      lineCount > 1
        ? (layout.systems[0].staffBottomY - layout.systems[0].staffTopY) /
          (lineCount - 1)
        : 0;
    let free = 0;
    let total = 0;
    for (const system of layout.systems) {
      for (const measure of system.measures) {
        for (let li = 0; li < lineCount; li++) {
          const y = system.staffTopY + li * spacing;
          for (let slot = 0; slot < 16; slot++) {
            // The centre of drawn region `slot` (measure.x +
            // (slot + 0.5)·w) — each region visited exactly once
            // under the region-floor origin (the pre-fix formula
            // rode the tick grid and visited the region BOUNDARIES).
            const x = measure.x + (slot + 0.5) * measure.slotWidthPx;
            total++;
            const t = resolveCanvasTarget(layout, x, y);
            if (t.kind === 'cell' && t.coveringIndex === null) free++;
          }
        }
      }
    }
    expect(total).toBe(3040);
    expect(free).toBe(0);
  });
});

describe('glyph-box hit half-width vs the rounding midpoint (review round)', () => {
  it('±GLYPH_HIT_HALF_PX stays inside half a slot at the seed layout', () => {
    // The nearest-onset (glyph/box) path's binding bound is the
    // rounding midpoint = half a slotWidthPx — NOT the neighbouring
    // tick. If the box ever widens past it, round() can flip columns
    // on a box hit; this pin makes that drift fail here, not in a
    // owner report.
    const slotWidthPx = LAYOUT.systems[0].measures[0].slotWidthPx;
    expect(2 * GLYPH_HIT_HALF_PX).toBeLessThan(slotWidthPx);
  });
});
