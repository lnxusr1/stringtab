/**
 * P5.12 (06 §P5.12) text-section band geometry.
 *
 * The layout reserves the text band ONLY where lines anchor (the
 * no-clutter contract): a textless system keeps its pre-P5.12 geometry
 * exactly (the golden snapshots gained ONLY the empty `textLines`/
 * `textBandHeightPx` fields — every y stayed put). The band sits
 * between the ruler strip and the chord band; measure-anchored
 * sections ride their measure's system at the measure's grid origin
 * PLUS the within-measure slot offset when the stream carries one
 * (§22 — the 0x1d/0x39 position components decode into the anchor).
 * UNPOSITIONED sections (records the file never references) render
 * NOWHERE and reserve no band — the owner decision 2026-12-26 (§22e)
 * removed the first-system fallback stack: created-but-unplaced text
 * is model/carry-only.
 *
 * THE ROW MODEL (owner ruling 2026-12-26, §22f — verbatim: "each text
 * line is on its on row... in tabledit these all get the same vertical
 * row unless a text line is entered has a linebreak within it."):
 * every section anchored on a system shares the band's row 0 at its
 * own x — sections NEVER stack on each other; only a section's '\n'
 * segments add rows, segment k stacking DOWNWARD from row 0. The band
 * height is the MAX row count across the system's sections × row
 * height (the tallest section sets it — never the sum), and same-x
 * sections overlap AS PLACED (no auto-nudge).
 */

import { describe, expect, it } from 'vitest';
import { layoutTrack } from './layoutTrack';
import {
  CHORD_BAND_HEIGHT_PX,
  RULER_HEIGHT_PX,
  TECHNIQUE_ZONE_TOP_PX,
  TEXT_LINE_HEIGHT_PX,
} from './metrics';
import { measure, note, track } from './layoutTestFixtures';
import type { TextSection } from '../model/types';

const FOUR_FOUR = [{ measureIndex: 0, numerator: 4, denominator: 4 }];

/** Two underfull measures (placement-free; the band is the subject). */
function twoMeasureTrack() {
  return track([measure([note(5, 0)]), measure([note(4, 1)])]);
}

/** Four measures — the default width breaks them into TWO systems
 *  (2 measures per system; the wrapped-system assertions need it). */
function fourMeasureTrack() {
  return track([
    measure([note(5, 0)]),
    measure([note(4, 1)]),
    measure([note(3, 2)]),
    measure([note(2, 3)]),
  ]);
}

describe('layoutTrack — text-section band (P5.12)', () => {
  it('a textless document reserves no band and keeps its geometry', () => {
    const layout = layoutTrack(twoMeasureTrack(), FOUR_FOUR, [], {}, [], []);
    for (const system of layout.systems) {
      expect(system.textLines).toEqual([]);
      expect(system.textBandHeightPx).toBe(0);
      expect(system.staffTopY).toBe(
        system.rulerY +
          RULER_HEIGHT_PX +
          CHORD_BAND_HEIGHT_PX +
          TECHNIQUE_ZONE_TOP_PX,
      );
    }
  });

  it('an unpositioned section renders NOWHERE and reserves no band (owner decision, §22e)', () => {
    // GIVEN two unpositioned sections (the v2 carry's shape — AB's
    // "D/F#"/"Basic"):
    const texts: readonly TextSection[] = [
      { text: 'Kickoff' },
      { text: 'Basic' },
    ];

    // WHEN the track lays out,
    const layout = layoutTrack(
      fourMeasureTrack(),
      FOUR_FOUR,
      [],
      {},
      [],
      texts,
    );

    // THEN the layout produces NO text lines for them — on the opening
    // system OR any other (the first-system fallback stack is REMOVED;
    // created-but-unplaced text renders nowhere on the canvas or in
    // print, owner decision 2026-12-26 — §22e):
    for (const system of layout.systems) {
      expect(system.textLines).toEqual([]);
      expect(system.textBandHeightPx).toBe(0);
    }
    // The staff geometry is the textless shape (no band reserved):
    for (const system of layout.systems) {
      expect(system.staffTopY).toBe(
        system.rulerY +
          RULER_HEIGHT_PX +
          CHORD_BAND_HEIGHT_PX +
          TECHNIQUE_ZONE_TOP_PX,
      );
    }
  });

  it('a measure-anchored section rides its measure system at the grid origin', () => {
    // GIVEN a 12-measure document at the default width (2 measures per
    // system — the line-breaking fixture) and a section anchored at
    // measure 3 (the SECOND system):
    const measures = Array.from({ length: 12 }, () => measure([note(5, 0)]));
    const texts: readonly TextSection[] = [{ text: 'Solo', measureIndex: 3 }];

    // WHEN the track lays out,
    const layout = layoutTrack(track(measures), FOUR_FOUR, [], {}, [], texts);

    // THEN the lines ride the system containing measure 3, at that
    // measure's grid origin — and the opening system reserves nothing:
    expect(layout.systems[0].textLines).toEqual([]);
    expect(layout.systems[0].textBandHeightPx).toBe(0);
    const second = layout.systems[1];
    expect(second.textLines).toHaveLength(1);
    const anchorMeasure = second.measures.find((m) => m.measureIndex === 3);
    expect(anchorMeasure).toBeDefined();
    expect(second.textLines[0].x).toBe(anchorMeasure!.gridX);
    expect(second.textLines[0].measureIndex).toBe(3);
    expect(second.textBandHeightPx).toBe(TEXT_LINE_HEIGHT_PX);
  });

  it('a slot offset shifts the line within its measure (§22)', () => {
    // GIVEN a 12-measure document (2 measures per system) and two
    // sections on the SECOND system's measures — one at the grid
    // origin, one at slot 8 of 16 (the §22 carry shape: pos 128 of
    // the 256-unit native grid floors onto slot 8):
    const measures = Array.from({ length: 12 }, () => measure([note(5, 0)]));
    const texts: readonly TextSection[] = [
      { text: 'Origin', measureIndex: 2 },
      { text: 'Beat 3', measureIndex: 3, slotOffset: 8 },
    ];

    // WHEN the track lays out,
    const layout = layoutTrack(track(measures), FOUR_FOUR, [], {}, [], texts);

    // THEN the slot offset rides the measure's own slot width (the
    // chord-position precedent) — and neither line joins a system-1
    // stack (the owner report's stacked block stays gone):
    const second = layout.systems[1];
    const originMeasure = second.measures.find((m) => m.measureIndex === 2);
    const beatMeasure = second.measures.find((m) => m.measureIndex === 3);
    expect(originMeasure).toBeDefined();
    expect(beatMeasure).toBeDefined();
    const originLine = second.textLines.find((l) => l.text === 'Origin');
    const beatLine = second.textLines.find((l) => l.text === 'Beat 3');
    expect(originLine!.x).toBe(originMeasure!.gridX);
    expect(beatLine!.x).toBe(beatMeasure!.gridX + 8 * beatMeasure!.slotWidthPx);
    // The line stays INSIDE its measure's span (the e2e pin's
    // "near its measure's x" contract, at core level):
    expect(beatLine!.x).toBeGreaterThanOrEqual(beatMeasure!.x);
    expect(beatLine!.x).toBeLessThan(beatMeasure!.x + beatMeasure!.width);
    // ROW MODEL (§22f): the two sections share the band's row 0 —
    // different x, ONE baseline y (they never stack):
    expect(beatLine!.y).toBe(originLine!.y);
    expect(layout.systems[0].textLines).toEqual([]);
  });

  it('multi-line sections stack downward from the shared row; empty segments reserve no space', () => {
    // GIVEN a section with a blank middle segment (the raw text stays
    // whole in the model — the layout splits for rendering), anchored
    // (an unpositioned section renders nowhere — §22e):
    const texts: readonly TextSection[] = [
      { text: 'Verse 1\n\nChorus', measureIndex: 0 },
      { text: '', measureIndex: 0 },
    ];

    // WHEN the track lays out,
    const layout = layoutTrack(twoMeasureTrack(), FOUR_FOUR, [], {}, [], texts);

    // THEN only the non-empty segments render (the empty body — legal
    // corpus data, Blackberry Blossom — reserves nothing):
    expect(layout.systems[0].textLines.map((line) => line.text)).toEqual([
      'Verse 1',
      'Chorus',
    ]);
    expect(layout.systems[0].textLines.map((line) => line.lineIndex)).toEqual([
      0, 1,
    ]);
    // The two rendered segments occupy rows 0 and 1 — the band is the
    // MAX row count (2), and the segments stack DOWNWARD from row 0:
    const system = layout.systems[0];
    expect(system.textBandHeightPx).toBe(2 * TEXT_LINE_HEIGHT_PX);
    const bandTopY = system.rulerY + RULER_HEIGHT_PX;
    expect(system.textLines[0].y).toBe(bandTopY + TEXT_LINE_HEIGHT_PX / 2);
    expect(system.textLines[1].y).toBe(
      bandTopY + TEXT_LINE_HEIGHT_PX + TEXT_LINE_HEIGHT_PX / 2,
    );
  });

  it('the row model: sections share ONE baseline row and the band is the MAX row count (owner ruling, §22f)', () => {
    // GIVEN a two-section system — one section carrying TWO linebreaks
    // (three rendered rows) and one plain section (one row), both
    // anchored on the first system:
    const texts: readonly TextSection[] = [
      { text: 'Verse 1\nPre-chorus\nChorus', measureIndex: 0 },
      { text: 'Intro', measureIndex: 1 },
    ];

    // WHEN the track lays out,
    const layout = layoutTrack(twoMeasureTrack(), FOUR_FOUR, [], {}, [], texts);
    const system = layout.systems[0];

    // THEN the band is the TALLEST section's row count — the MAX, not
    // the sum (3 rows, never 4):
    expect(system.textBandHeightPx).toBe(3 * TEXT_LINE_HEIGHT_PX);

    // AND every section's first segment shares the band's row 0 (the
    // shared baseline — TablEdit's row model, owner ruling): the plain
    // section's 'Intro' sits at the SAME y as 'Verse 1', not stacked
    // below it:
    const bandTopY = system.rulerY + RULER_HEIGHT_PX;
    const verseRow0 = system.textLines.find((line) => line.text === 'Verse 1');
    const intro = system.textLines.find((line) => line.text === 'Intro');
    expect(verseRow0).toBeDefined();
    expect(intro).toBeDefined();
    expect(verseRow0!.y).toBe(bandTopY + TEXT_LINE_HEIGHT_PX / 2);
    expect(intro!.y).toBe(verseRow0!.y);

    // AND the linebreak segments stack DOWNWARD from row 0 (segment k
    // at row k — the only rows the band grows for):
    const preChorus = system.textLines.find(
      (line) => line.text === 'Pre-chorus',
    );
    const chorus = system.textLines.find((line) => line.text === 'Chorus');
    expect(preChorus).toBeDefined();
    expect(chorus).toBeDefined();
    expect(preChorus!.lineIndex).toBe(1);
    expect(chorus!.lineIndex).toBe(2);
    expect(preChorus!.y).toBe(verseRow0!.y + TEXT_LINE_HEIGHT_PX);
    expect(chorus!.y).toBe(verseRow0!.y + 2 * TEXT_LINE_HEIGHT_PX);
    // The x stays the section's own anchor (the row model changes y,
    // never x):
    const measure0 = system.measures.find((m) => m.measureIndex === 0);
    const measure1 = system.measures.find((m) => m.measureIndex === 1);
    expect(verseRow0!.x).toBe(measure0!.gridX);
    expect(intro!.x).toBe(measure1!.gridX);
  });

  it('same-x sections overlap AS PLACED — no auto-nudge (owner ruling, §22f)', () => {
    // GIVEN two sections anchored at the SAME measure + slot (the
    // owner's placement is TablEdit's too — a duplicate placement is
    // the owner's business, not the layout's):
    const texts: readonly TextSection[] = [
      { text: 'D.C.', measureIndex: 0 },
      { text: 'al Fine', measureIndex: 0 },
    ];

    // WHEN the track lays out,
    const layout = layoutTrack(twoMeasureTrack(), FOUR_FOUR, [], {}, [], texts);
    const system = layout.systems[0];

    // THEN both render — at the SAME x AND the SAME baseline row
    // (overlap as placed; the layout invents no offset for them):
    expect(system.textLines).toHaveLength(2);
    const [first, second] = system.textLines;
    expect(first.x).toBe(second.x);
    expect(first.y).toBe(second.y);
    expect(first.lineIndex).toBe(0);
    expect(second.lineIndex).toBe(0);
    // The band stays ONE row tall (both sections are row 0):
    expect(system.textBandHeightPx).toBe(TEXT_LINE_HEIGHT_PX);
  });

  it('a stale measure anchor renders nowhere (validate.ts flags the shape)', () => {
    const texts: readonly TextSection[] = [
      { text: 'far', measureIndex: 9 },
      { text: 'near', measureIndex: 0 },
    ];
    const layout = layoutTrack(twoMeasureTrack(), FOUR_FOUR, [], {}, [], texts);
    expect(layout.systems[0].textLines.map((line) => line.text)).toEqual([
      'near',
    ]);
  });

  it('is deterministic (twice — the layout-engine posture)', () => {
    const texts: readonly TextSection[] = [
      { text: 'A\nB', measureIndex: 0 },
      { text: 'C', measureIndex: 1 },
      // An unpositioned section rides along — it renders nowhere (§22e)
      // and must not perturb the walk:
      { text: 'unplaced' },
    ];
    const first = layoutTrack(twoMeasureTrack(), FOUR_FOUR, [], {}, [], texts);
    const second = layoutTrack(twoMeasureTrack(), FOUR_FOUR, [], {}, [], texts);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });
});
