import { describe, expect, it } from 'vitest';
import { layoutTrack } from './layoutTrack';
import {
  DOTTED_QUARTER,
  EIGHTH,
  HALF,
  QUARTER,
  TRIPLET_QUARTER,
  WHOLE,
  measure,
  note,
  rest,
  track,
} from './layoutTestFixtures';
import {
  CHORD_BAND_HEIGHT_PX,
  DEFAULT_MAX_SYSTEM_WIDTH_PX,
  DEFAULT_SLOT_WIDTH_PX,
  DOUBLE_BAR_THICK_LINE_HALF_STROKE_PX,
  DOUBLE_BAR_THICK_LINE_OFFSET_PX,
  HEADER_WIDTH_PX,
  RULER_HEIGHT_PX,
  SONG_END_DOUBLE_BAR_EXTENT_PX,
  TECHNIQUE_ZONE_TOP_PX,
} from './metrics';
import { roundPx } from './paths';
import type { NoteDuration } from '../model/duration';
import type { Measure, RepeatMarker, Track } from '../model/types';

const FOUR_FOUR = [{ measureIndex: 0, numerator: 4, denominator: 4 }];

function guitarDocument(measureCount = 4): Track {
  // Measures alternate full and deliberately underfull: EVEN measures
  // are EXACTLY full (quarter+quarter+2×eighth+quarter rest = 16 slots
  // in 4/4); ODD measures are dotted-quarter + 4×eighth = 14 slots,
  // leaving 2 empty slots before the bar line. The golden suite should
  // see both a full and an underfilled measure, and dotted coverage
  // also lives in the dedicated unit test below. (History: the odd
  // measures used to be quarter+quarter+eighth+eighth+dotted-quarter
  // = 18 slots — silently overfull; the grid-overflow guard, P1
  // review item 2, now rejects that.)
  const measures: Measure[] = Array.from({ length: measureCount }, (_, i) =>
    measure(
      i % 2 === 0
        ? [
            note(5, 0),
            note(4, 1),
            note(3, 2, EIGHTH),
            note(3, 3, EIGHTH),
            rest(QUARTER),
          ]
        : [
            note(5, 0, DOTTED_QUARTER),
            note(4, 1, EIGHTH),
            note(3, 2, EIGHTH),
            note(3, 3, EIGHTH),
            note(2, 0, EIGHTH),
          ],
    ),
  );
  return track(measures);
}

function banjoDocument(): Track {
  // Banjo Open G: course-ordered strings, drone = last index.
  return track(
    [
      measure([
        note(3, 0, EIGHTH), // D4 — top line
        note(2, 1, EIGHTH), // B3
        note(1, 2, EIGHTH), // G3
        note(0, 3, EIGHTH), // D3
        note(4, 0, QUARTER), // drone g4 — bottom line
      ]),
      measure([rest(HALF), note(4, 0, QUARTER), note(3, 2, QUARTER)]),
    ],
    {
      instrumentId: 'banjo',
      tuning: {
        strings: [50, 55, 59, 62, 67],
        names: ['D', 'G', 'B', 'D', 'g'],
      },
      courses: 2,
      droneString: 4,
    },
  );
}

function mandolinDocument(): Track {
  // Octave preset: strings NOT monotonic by pitch — layout must derive
  // from courses, never index order (chunk-1 invariant).
  return track(
    [
      measure([
        note(6, 0, EIGHTH),
        note(7, 0, EIGHTH),
        note(4, 2, EIGHTH),
        note(5, 2, EIGHTH),
        note(2, 0, TRIPLET_QUARTER),
        note(3, 0, TRIPLET_QUARTER),
      ]),
      measure([note(0, 0, HALF), note(1, 0, HALF)]),
    ],
    {
      instrumentId: 'mandolin',
      tuning: {
        strings: [55, 67, 62, 74, 69, 81, 76, 88],
        names: ['G', 'G', 'D', 'D', 'A', 'A', 'E', 'E'],
      },
      courses: 4,
    },
  );
}

describe('layoutTrack — golden layout snapshots', () => {
  it('single-instrument guitar (4/4, mixed durations, rests)', () => {
    const layout = layoutTrack(guitarDocument(), FOUR_FOUR);
    expect(JSON.stringify(layout, null, 2)).toMatchSnapshot();
  });

  it('banjo with drone (Open G courses + bottom drone line)', () => {
    const layout = layoutTrack(banjoDocument(), FOUR_FOUR);
    expect(JSON.stringify(layout, null, 2)).toMatchSnapshot();
  });

  it('mandolin with octave courses (non-monotonic tuning)', () => {
    const layout = layoutTrack(mandolinDocument(), FOUR_FOUR);
    expect(JSON.stringify(layout, null, 2)).toMatchSnapshot();
  });

  it('long document forcing system breaks (summary — full layout is 6 systems)', () => {
    // GIVEN a 12-measure document at the default width (2 measures per
    // system → 6 systems):
    const layout = layoutTrack(guitarDocument(12), FOUR_FOUR);
    // THEN the summary (system/measure/bar structure) is snapshotted —
    // the per-note detail lives in the small-document snapshots above:
    const summary = {
      width: layout.width,
      height: layout.height,
      systems: layout.systems.map((system) => ({
        index: system.index,
        isOpening: system.isOpening,
        measures: system.measures.map((m) => ({
          measureIndex: m.measureIndex,
          x: m.x,
          width: m.width,
          noteCount: m.notes.length,
        })),
        barLines: system.barLines,
        rulerTickLevels: system.rulerTicks.map((t) => t.level),
      })),
    };
    expect(JSON.stringify(summary, null, 2)).toMatchSnapshot();
  });
});

describe('layoutTrack — determinism', () => {
  it('produces identical output for identical input (twice)', () => {
    const doc = guitarDocument(8);
    const first = layoutTrack(doc, FOUR_FOUR);
    const second = layoutTrack(doc, FOUR_FOUR);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it('does not mutate the input document', () => {
    const doc = guitarDocument(4);
    const before = JSON.stringify(doc);
    layoutTrack(doc, FOUR_FOUR);
    expect(JSON.stringify(doc)).toBe(before);
  });
});

describe('layoutTrack — note placement math', () => {
  it('places fret numbers on their string line (display order, top→bottom)', () => {
    // GIVEN banjo Open G (display [3,2,1,0,4]):
    const layout = layoutTrack(banjoDocument(), FOUR_FOUR);
    const system = layout.systems[0];
    const [d4, b3, g3, d3, drone] = system.measures[0].notes;
    // WHEN checking line indices and y:
    expect(d4.stringLineIndex).toBe(0);
    expect(b3.stringLineIndex).toBe(1);
    expect(g3.stringLineIndex).toBe(2);
    expect(d3.stringLineIndex).toBe(3);
    expect(drone.stringLineIndex).toBe(4);
    expect(d4.y).toBe(system.staffTopY);
    expect(drone.y).toBe(system.staffBottomY);
    // THEN the lines are evenly spaced:
    expect(b3.y - d4.y).toBe(d3.y - g3.y);
  });

  it('centers rests on the staff (a rest is not on a string)', () => {
    const layout = layoutTrack(banjoDocument(), FOUR_FOUR);
    const restNote = layout.systems[0].measures[1].notes[0];
    expect(restNote.isRest).toBe(true);
    expect(restNote.stringLineIndex).toBeNull();
    const system = layout.systems[0];
    expect(restNote.y).toBe((system.staffTopY + system.staffBottomY) / 2);
  });

  it('derives x from the duration grid (quarter = 4 slots in 4/4)', () => {
    // GIVEN a measure of two quarters at default slot width:
    const layout = layoutTrack(
      track([measure([note(0, 0), note(1, 1)])]),
      FOUR_FOUR,
    );
    const notes = layout.systems[0].measures[0].notes;
    const slotWidth = layout.systems[0].measures[0].slotWidthPx;
    // The second quarter starts 4 slots after the first (the emitted
    // slotWidth already includes the system's stretch factor):
    expect(notes[1].x - notes[0].x).toBeCloseTo(4 * slotWidth, 6);
    expect(notes[0].widthInSlots).toBe(4);
    expect(notes[0].centerX).toBeCloseTo(notes[0].x + notes[0].width / 2, 6);
  });

  it('honours dotted and triplet widths on the grid', () => {
    const layout = layoutTrack(
      track([
        measure([note(0, 0, DOTTED_QUARTER), note(1, 0, TRIPLET_QUARTER)]),
      ]),
      FOUR_FOUR,
    );
    const notes = layout.systems[0].measures[0].notes;
    expect(notes[0].widthInSlots).toBe(6);
    expect(notes[1].startSlot).toBe(6);
    expect(notes[1].widthInSlots).toBeCloseTo(16 / 6, 10);
  });

  it('throws on a note referencing an unknown string index', () => {
    expect(() =>
      layoutTrack(track([measure([note(9, 0)])]), FOUR_FOUR),
    ).toThrow(/unknown string index 9/);
  });

  // M1 (P3.5 review): the learn view lays out STORED documents — the
  // API's opaque-JSON contract can store a malformed duration (a bare
  // number). The pre-fix code recursed in gcd() until the stack died
  // (white screen on the shared link); the model guard turns every
  // malformed shape into a NAMED RangeError the view can degrade on.
  const MALFORMED_DURATIONS: [string, unknown][] = [
    ['a bare number', 1],
    ['missing dots', { base: 'quarter', triplet: false }],
    ['an unknown base', { base: 'crotchet', dots: 0, triplet: false }],
  ];

  for (const [label, duration] of MALFORMED_DURATIONS) {
    it(`throws a named RangeError on a stored duration of ${label} (M1)`, () => {
      const poisoned = track([measure([note(0, 0, duration as NoteDuration)])]);

      expect(() => layoutTrack(poisoned, FOUR_FOUR)).toThrow(RangeError);
      expect(() => layoutTrack(poisoned, FOUR_FOUR)).toThrow(
        /duration is not representable/,
      );
    });
  }

  it('throws on a course shape that does not fit the tuning', () => {
    expect(() =>
      layoutTrack(
        track([measure([note(0, 0)])], { courses: 2, droneString: 4 }),
        FOUR_FOUR,
      ),
    ).toThrow(/do not fit 2 courses/);
  });
});

describe('layoutTrack — bar lines & system geometry (FR-12.7.1–2)', () => {
  it('puts the header (tuning letters + time signature) on the opening system only', () => {
    const layout = layoutTrack(guitarDocument(6), FOUR_FOUR);
    // 14/16-slot measures: 2 per system at the default width:
    expect(layout.systems.length).toBe(3);
    expect(layout.systems[0].isOpening).toBe(true);
    expect(layout.systems[0].measures[0].x).toBe(HEADER_WIDTH_PX);
    expect(layout.systems[1].isOpening).toBe(false);
    // Wrapped systems start at x=0 with a system-start bar line:
    expect(layout.systems[1].measures[0].x).toBe(HEADER_WIDTH_PX);
    expect(
      layout.systems[1].barLines.some((b) => b.kind === 'system-start'),
    ).toBe(true);
    // The opening system has no left bar line:
    expect(
      layout.systems[0].barLines.some((b) => b.kind === 'system-start'),
    ).toBe(false);
  });

  it('spans bar lines to the staff height only and doubles at song end', () => {
    const layout = layoutTrack(guitarDocument(4), FOUR_FOUR);
    const lastSystem = layout.systems[layout.systems.length - 1];
    const kinds = lastSystem.barLines.map((b) => b.kind);
    // Single bars between measures, double bar (thin+thick) at the end:
    expect(kinds).toContain('single');
    expect(kinds[kinds.length - 2]).toBe('end-thin');
    expect(kinds[kinds.length - 1]).toBe('end-thick');
    const thin = lastSystem.barLines[kinds.length - 2];
    const thick = lastSystem.barLines[kinds.length - 1];
    expect(thick.x).toBeGreaterThan(thin.x);
  });

  it('stacks systems with the configured gutter', () => {
    const layout = layoutTrack(guitarDocument(6), FOUR_FOUR, [], {
      systemGutterPx: 60,
    });
    const first = layout.systems[0];
    const second = layout.systems[1];
    const last = layout.systems[layout.systems.length - 1];
    // System blocks: ruler + staff + beam zone; gutter between:
    expect(second.rulerY).toBe(first.bottomY + 60);
    // Height spans to the LAST system's bottom edge:
    expect(layout.height).toBe(last.bottomY);
  });

  it('keeps the ruler strip + chord band + technique band above each staff (P3.2/P3.3)', () => {
    const layout = layoutTrack(guitarDocument(4), FOUR_FOUR);
    for (const system of layout.systems) {
      // The staff top sits below the ruler strip, the reserved chord
      // band (FR-11.1/FR-12.7.3) AND the reserved technique band
      // (FR-12.6 glyphs) — in that order, top to bottom.
      expect(system.staffTopY - system.rulerY).toBe(
        RULER_HEIGHT_PX + CHORD_BAND_HEIGHT_PX + TECHNIQUE_ZONE_TOP_PX,
      );
      expect(system.chordBandY).toBe(
        system.staffTopY - TECHNIQUE_ZONE_TOP_PX - CHORD_BAND_HEIGHT_PX,
      );
      expect(system.chordBandY).toBeGreaterThan(system.rulerY);
      expect(system.beamZoneBottomY).toBeGreaterThan(system.staffBottomY);
    }
  });

  it('handles an empty track (no measures) without crashing', () => {
    const layout = layoutTrack(track([]), FOUR_FOUR);
    expect(layout.systems).toHaveLength(0);
    expect(layout.height).toBe(0);
    // No measures → no song-end double bar → no width reserve:
    expect(layout.width).toBe(DEFAULT_MAX_SYSTEM_WIDTH_PX);
  });
});

describe('layoutTrack — repeat bar-line glyphs (P5.11, 06 §P5.11)', () => {
  function repeat(
    measureIndex: number,
    kind: RepeatMarker['kind'],
    count?: number,
  ): RepeatMarker {
    return count === undefined
      ? { measureIndex, kind }
      : { measureIndex, kind, count };
  }

  it('emits a start glyph at the measure left edge and an end glyph at the right edge, suppressing the plain stroke at the glyphed boundary', () => {
    // GIVEN a 6-measure song (3 systems at the default width) with a
    // region opening at m1 and closing at m2:
    const layout = layoutTrack(guitarDocument(6), FOUR_FOUR, [], {}, [
      repeat(1, 'start'),
      repeat(2, 'end'),
    ]);

    // THEN the opening system carries the START glyph at m1's left
    // edge — and the plain 'single' stroke at that boundary is gone
    // (the glyph IS the bar line; the edge never carries two bars):
    const opening = layout.systems[0];
    const startGlyph = opening.repeatBarLines.find((g) => g.kind === 'start');
    expect(startGlyph).toBeDefined();
    expect(startGlyph!.measureIndex).toBe(1);
    expect(startGlyph!.x).toBeCloseTo(opening.measures[1].x, 6);
    expect(
      opening.barLines.some(
        (b) => b.kind === 'single' && b.x === startGlyph!.x,
      ),
    ).toBe(false);

    // AND the second system carries the END glyph at m2's right edge
    // (the boundary with m3), with the plain stroke suppressed there:
    const second = layout.systems[1];
    const endGlyph = second.repeatBarLines.find((g) => g.kind === 'end');
    expect(endGlyph).toBeDefined();
    expect(endGlyph!.measureIndex).toBe(2);
    expect(endGlyph!.x).toBeCloseTo(
      second.measures[0].x + second.measures[0].width,
      6,
    );
    expect(
      second.barLines.some((b) => b.kind === 'single' && b.x === endGlyph!.x),
    ).toBe(false);
    // The wrapped system's LEFT edge keeps its system-start stroke (an
    // END marker does not suppress it — only a start glyph does):
    expect(second.barLines.some((b) => b.kind === 'system-start')).toBe(true);
  });

  it('keeps the plain stroke at boundaries NO glyph owns', () => {
    // GIVEN a region far from the song's front (start@4, end@5 — the
    // third system at the default width):
    const layout = layoutTrack(guitarDocument(6), FOUR_FOUR, [], {}, [
      repeat(4, 'start'),
      repeat(5, 'end'),
    ]);

    // WHEN the layout runs,
    // THEN the front boundaries keep their plain strokes (the opening
    // system's m0|m1 single):
    expect(layout.systems[0].barLines.some((b) => b.kind === 'single')).toBe(
      true,
    );
    // AND the glyphed system keeps the single at the boundary the
    // glyphs do NOT own (m4's right edge — the m4|m5 boundary; the
    // start glyph owns m4's LEFT edge, the end glyph m5's right):
    const third = layout.systems[2];
    const m4 = third.measures[0];
    expect(
      third.barLines.some(
        (b) => b.kind === 'single' && b.x === roundPx(m4.x + m4.width),
      ),
    ).toBe(true);
  });

  it('carries the end marker count onto the glyph (absent = the default 2)', () => {
    const layout = layoutTrack(guitarDocument(4), FOUR_FOUR, [], {}, [
      repeat(0, 'start'),
      repeat(3, 'end', 3),
    ]);
    const lastSystem = layout.systems[layout.systems.length - 1];
    const endGlyph = lastSystem.repeatBarLines.find((g) => g.kind === 'end');
    expect(endGlyph!.count).toBe(3);

    // The default count rides an absent marker's count:
    const defaultLayout = layoutTrack(guitarDocument(4), FOUR_FOUR, [], {}, [
      repeat(0, 'start'),
      repeat(1, 'end'),
    ]);
    const defaultGlyph = defaultLayout.systems[0].repeatBarLines.find(
      (g) => g.kind === 'end',
    );
    expect(defaultGlyph!.count).toBe(2);
  });

  it('replaces the song-end double bar with the end glyph when the repeat closes at the song end', () => {
    // GIVEN a region closing at the LAST measure:
    const layout = layoutTrack(guitarDocument(4), FOUR_FOUR, [], {}, [
      repeat(0, 'start'),
      repeat(3, 'end'),
    ]);
    const lastSystem = layout.systems[layout.systems.length - 1];

    // WHEN the layout runs,
    // THEN the end-thin/end-thick pair is GONE (the glyph's thick line
    // IS the final thick line — recorded judgment call) and the end
    // glyph sits at the last measure's right edge:
    expect(
      lastSystem.barLines.some(
        (b) => b.kind === 'end-thin' || b.kind === 'end-thick',
      ),
    ).toBe(false);
    const endGlyph = lastSystem.repeatBarLines.find((g) => g.kind === 'end');
    const lastMeasure = lastSystem.measures[lastSystem.measures.length - 1];
    expect(endGlyph!.x).toBeCloseTo(lastMeasure.x + lastMeasure.width, 6);
  });

  it('suppresses the wrapped-system start bar line when a start glyph owns that edge', () => {
    // GIVEN a 6-measure song (3 systems at the default width — m2 opens
    // the second system) with a start marker at m2:
    const layout = layoutTrack(guitarDocument(6), FOUR_FOUR, [], {}, [
      repeat(2, 'start'),
      repeat(3, 'end'),
    ]);
    const wrapped = layout.systems[1];

    // WHEN the layout runs,
    // THEN the wrapped system's 'system-start' stroke is suppressed
    // (the glyph owns the edge) and the start glyph sits there:
    expect(wrapped.barLines.some((b) => b.kind === 'system-start')).toBe(false);
    const startGlyph = wrapped.repeatBarLines.find((g) => g.kind === 'start');
    expect(startGlyph).toBeDefined();
    expect(startGlyph!.x).toBeCloseTo(wrapped.measures[0].x, 6);
  });

  it('emits no glyphs for a document without markers (the pre-P5.11 shape)', () => {
    const layout = layoutTrack(guitarDocument(4), FOUR_FOUR);
    expect(
      layout.systems.every((system) => system.repeatBarLines.length === 0),
    ).toBe(true);
  });
});

describe('layoutTrack — ruler reflow with system breaks (FR-12.4.2)', () => {
  it('re-derives systems AND ruler ticks when the width changes', () => {
    const doc = guitarDocument(8);
    const wide = layoutTrack(doc, FOUR_FOUR, [], { maxSystemWidthPx: 1200 });
    const narrow = layoutTrack(doc, FOUR_FOUR, [], { maxSystemWidthPx: 600 });
    // Narrower width → more systems, each with its own tick strip:
    expect(narrow.systems.length).toBeGreaterThan(wide.systems.length);
    for (const system of narrow.systems) {
      expect(system.rulerTicks.length).toBeGreaterThan(0);
      // Ticks stay inside the system's measure span:
      const firstMeasure = system.measures[0];
      const lastMeasure = system.measures[system.measures.length - 1];
      expect(system.rulerTicks[0].x).toBe(firstMeasure.gridX);
      // The strip's last tick marks the LAST slot's start (the closing
      // edge belongs to the next bar line, not to the strip).
      const capacity = Math.round(lastMeasure.width / lastMeasure.slotWidthPx);
      expect(system.rulerTicks[system.rulerTicks.length - 1].x).toBeCloseTo(
        lastMeasure.gridX + (capacity - 1) * lastMeasure.slotWidthPx,
        1,
      );
    }
  });
});

describe('layoutTrack — time-signature resolution (03 events)', () => {
  it('resolves song-wide events into per-measure grids', () => {
    // GIVEN 4/4 for measures 0-1 then 3/4:
    const events = [
      { measureIndex: 0, numerator: 4, denominator: 4 },
      { measureIndex: 2, numerator: 3, denominator: 4 },
    ];
    const doc = track([
      measure([note(0, 0), note(1, 0), note(2, 0), note(3, 0)]), // 4 quarters
      measure([note(0, 0), note(1, 0), note(2, 0), note(3, 0)]),
      measure([note(0, 0), note(1, 0), note(2, 0)]), // 3 quarters in 3/4
    ]);
    // Wide enough to keep all three measures in one system:
    const layout = layoutTrack(doc, events, [], { maxSystemWidthPx: 1400 });
    expect(layout.measureTimeSignatures.map((t) => t.numerator)).toEqual([
      4, 4, 3,
    ]);
    // The 3/4 measure is narrower (12 slots vs 16):
    const widths = layout.systems[0].measures.map((m) => m.width);
    expect(widths[2]).toBeLessThan(widths[0]);
  });

  // P3.4 (FR-3.1.2 completion): mid-song changes must reflow the
  // whole system chain — per-measure widths, note placement on the
  // measure's OWN grid, ruler ticks, and the overfull guard all
  // follow the change point.
  describe('mid-song change reflow (P3.4, FR-3.1.2)', () => {
    // 4/4 (m0-1) → 6/8 (m2-3) → 4/4 (m4-5); every measure grid-legal.
    const MIXED_EVENTS = [
      { measureIndex: 0, numerator: 4, denominator: 4 },
      { measureIndex: 2, numerator: 6, denominator: 8 },
      { measureIndex: 4, numerator: 4, denominator: 4 },
    ];
    const mixedDocument = (): Track =>
      track([
        measure([note(0, 0), note(1, 0), note(2, 0), note(3, 0)]),
        measure([note(0, 0), note(1, 0), note(2, 0), note(3, 0)]),
        // 6/8: slot = eighth → 6 slots; three quarters = 6 slots.
        measure([
          note(0, 0, QUARTER),
          note(1, 0, QUARTER),
          note(2, 0, QUARTER),
        ]),
        measure([
          note(0, 0, QUARTER),
          note(1, 0, QUARTER),
          note(2, 0, QUARTER),
        ]),
        measure([note(0, 0), note(1, 0), note(2, 0), note(3, 0)]),
        measure([note(0, 0), note(1, 0), note(2, 0), note(3, 0)]),
      ]);

    it('bar widths differ per measure in proportion to their grids', () => {
      const layout = layoutTrack(mixedDocument(), MIXED_EVENTS, [], {
        maxSystemWidthPx: 2400,
      });
      expect(layout.systems).toHaveLength(1);
      const measures = layout.systems[0].measures;
      // One system → one uniform stretch: widths stay in the natural
      // 16:6:16-slot ratio (4/4 vs 6/8; the slot width is uniform).
      expect(measures.map((m) => m.measureIndex)).toEqual([0, 1, 2, 3, 4, 5]);
      expect(measures[2].width / measures[0].width).toBeCloseTo(6 / 16, 1);
      expect(measures[3].width / measures[0].width).toBeCloseTo(6 / 16, 1);
      expect(measures[4].width).toBeCloseTo(measures[0].width, 1);
    });

    it("places notes on the measure's OWN grid (the 6/8 eighth grid)", () => {
      const layout = layoutTrack(mixedDocument(), MIXED_EVENTS, [], {
        maxSystemWidthPx: 2400,
      });
      const measure2 = layout.systems[0].measures[2];
      const slotWidth = measure2.slotWidthPx;
      // Three quarters in 6/8 = 2 slots each (slot = eighth):
      expect(measure2.notes.map((n) => n.startSlot)).toEqual([0, 2, 4]);
      for (const [i, n] of measure2.notes.entries()) {
        expect(n.x).toBeCloseTo(measure2.gridX + i * 2 * slotWidth, 1);
      }
      // The 4/4 neighbours keep the sixteenth grid (quarters = 4 slots):
      const measure0 = layout.systems[0].measures[0];
      expect(measure0.notes.map((n) => n.startSlot)).toEqual([0, 4, 8, 12]);
    });

    it("ruler ticks follow each measure's grid (6/8 beats every slot)", () => {
      const layout = layoutTrack(mixedDocument(), MIXED_EVENTS, [], {
        maxSystemWidthPx: 2400,
      });
      const system = layout.systems[0];
      const measure2 = system.measures[2];
      // Ticks inside the 6/8 span: one per slot START (slots 0..5 =
      // 6 ticks — the closing edge belongs to the next bar line, not
      // to the strip), and EVERY one is a beat tick — 6/8
      // slotsPerBeat = 1, the slot IS the beat.
      const inside = system.rulerTicks.filter(
        (t) =>
          t.x >= measure2.x - 0.01 && t.x <= measure2.x + measure2.width + 0.01,
      );
      expect(inside.length).toBe(6);
      expect(inside.every((t) => t.level === 'beat')).toBe(true);
      // The 4/4 neighbours keep the sixteenth grid: beat ticks every
      // 4 slots PLUS subdivision/slot ticks between them.
      const measure0 = system.measures[0];
      const inside0 = system.rulerTicks.filter(
        (t) =>
          t.x >= measure0.x - 0.01 && t.x <= measure0.x + measure0.width + 0.01,
      );
      expect(inside0.some((t) => t.level !== 'beat')).toBe(true);
    });

    it('the overfull guard uses the CHANGED grid (loud across the change)', () => {
      // Seven eighths in 6/8 = 7 slots > 6 → overfull. The same seven
      // eighths in 4/4 = 14 slots ≤ 16 → legal. The guard must fire
      // on the NEW grid from the change measure onward.
      const sevenEighths = measure(
        Array.from({ length: 7 }, () => note(0, 0, EIGHTH)),
      );
      const doc = track([
        measure([note(0, 0), note(1, 0), note(2, 0), note(3, 0)]),
        sevenEighths,
      ]);
      const withChange = [
        { measureIndex: 0, numerator: 4, denominator: 4 },
        { measureIndex: 1, numerator: 6, denominator: 8 },
      ];
      expect(() => layoutTrack(doc, withChange)).toThrow(/6\/8/);
      // Without the change event the measure is 4/4 and legal:
      expect(() => layoutTrack(doc, FOUR_FOUR)).not.toThrow();
    });

    it('systems reflow across the change at a narrow width', () => {
      // Narrow enough that the six measures cannot share one system
      // (a 4/4 measure alone is 16 × 28px = 448 + header 72):
      const layout = layoutTrack(mixedDocument(), MIXED_EVENTS, [], {
        maxSystemWidthPx: 800,
      });
      expect(layout.systems.length).toBeGreaterThan(1);
      // The per-system invariant: ONE uniform slot width per system —
      // every measure's width divides by its own slot count to the
      // same px-per-slot (the 6/8 measures stay proportional, never
      // distorted by the break).
      const slotsFor = (measureIndex: number): number => {
        const sig = layout.measureTimeSignatures[measureIndex];
        return sig.denominator <= 4 ? sig.numerator * 4 : sig.numerator;
      };
      for (const system of layout.systems) {
        const perSlot = system.measures.map(
          (m) => m.width / slotsFor(m.measureIndex),
        );
        for (const width of perSlot) {
          expect(width).toBeCloseTo(perSlot[0], 1);
        }
      }
    });
  });
});

describe('layoutTrack — song-end double bar never clips (P1 review item 1)', () => {
  it('keeps the song-end double bar inside the viewport', () => {
    // GIVEN a one-measure document in a system WIDER than the
    // measure's content width (content-driven widths: nothing
    // stretches anymore — the measure spans its rhythm):
    const maxSystemWidthPx = 1200;
    const layout = layoutTrack(
      track([measure([note(0, 0), note(1, 0), note(2, 0), note(3, 0)])]),
      FOUR_FOUR,
      [],
      { maxSystemWidthPx },
    );

    // THEN the single system is the opening system, and its measure
    // spans exactly its 16 slots of rhythm (no justification):
    expect(layout.systems).toHaveLength(1);
    const system = layout.systems[0];
    expect(system.isOpening).toBe(true);
    const lastMeasure = system.measures[0];
    const rightEdge = lastMeasure.x + lastMeasure.width;
    expect(rightEdge).toBeCloseTo(
      HEADER_WIDTH_PX + 16 * DEFAULT_SLOT_WIDTH_PX,
      6,
    );

    // The document width still reserves the double-bar extent beyond
    // the system width, so the bars + strokes never cross the edge:
    expect(layout.width).toBe(
      roundPx(maxSystemWidthPx + SONG_END_DOUBLE_BAR_EXTENT_PX),
    );
    expect(rightEdge + SONG_END_DOUBLE_BAR_EXTENT_PX).toBeLessThanOrEqual(
      layout.width,
    );

    // Neither bar line nor its stroke crosses the viewport edge:
    const thin = system.barLines.find((b) => b.kind === 'end-thin');
    const thick = system.barLines.find((b) => b.kind === 'end-thick');
    expect(thin).toBeDefined();
    expect(thick).toBeDefined();
    expect(thick!.x).toBeCloseTo(
      rightEdge + DOUBLE_BAR_THICK_LINE_OFFSET_PX,
      6,
    );
    // Thin bar: 1.5px stroke → 0.75px each side; thick bar: 4px → 2px:
    expect(thin!.x + 0.75).toBeLessThanOrEqual(layout.width);
    expect(thick!.x + DOUBLE_BAR_THICK_LINE_HALF_STROKE_PX).toBeLessThanOrEqual(
      layout.width,
    );
  });
});

describe('layoutTrack — overfull measures fail loud (P1 review item 2)', () => {
  it("throws when a measure's notes exceed its grid (whole + quarter in 4/4)", () => {
    // GIVEN a measure holding 16 + 4 = 20 slots in a 16-slot 4/4 grid:
    // WHEN it is laid out,
    // THEN it throws instead of silently straddling the bar line:
    expect(() =>
      layoutTrack(track([measure([note(0, 0, WHOLE), note(1, 0)])]), FOUR_FOUR),
    ).toThrow(
      /measure 0 overflows its 4\/4 grid: notes total 20 slots but the measure holds 16/,
    );
  });

  it('passes an exactly-full measure (4 quarters in 4/4)', () => {
    // GIVEN four quarters = 16 slots = the full 4/4 grid:
    // THEN layout succeeds and the last note ends exactly at the bar:
    const layout = layoutTrack(
      track([measure([note(0, 0), note(1, 0), note(2, 0), note(3, 0)])]),
      FOUR_FOUR,
    );
    const notes = layout.systems[0].measures[0].notes;
    expect(notes).toHaveLength(4);
    expect(notes[3].startSlot + notes[3].widthInSlots).toBe(16);
  });

  it('throws for an overfull compound measure (half + dotted quarter in 6/8)', () => {
    // GIVEN 6/8 (slot = eighth → 6 slots per measure) and a measure
    // holding half (4) + dotted quarter (3) = 7 slots:
    const sixEight = [{ measureIndex: 0, numerator: 6, denominator: 8 }];
    expect(() =>
      layoutTrack(
        track([measure([note(0, 0, HALF), note(1, 0, DOTTED_QUARTER)])]),
        sixEight,
      ),
    ).toThrow(
      /measure 0 overflows its 6\/8 grid: notes total 7 slots but the measure holds 6/,
    );
  });

  it('passes an exactly-full compound measure (six eighths in 6/8)', () => {
    const sixEight = [{ measureIndex: 0, numerator: 6, denominator: 8 }];
    const layout = layoutTrack(
      track([
        measure([
          note(0, 0, EIGHTH),
          note(1, 0, EIGHTH),
          note(2, 0, EIGHTH),
          note(3, 0, EIGHTH),
          note(4, 0, EIGHTH),
          note(5, 0, EIGHTH),
        ]),
      ]),
      sixEight,
    );
    expect(layout.systems[0].measures[0].notes).toHaveLength(6);
  });

  it('accepts an exactly-full measure whose float slot sum lands a hair under (6 triplet quarters in 4/4)', () => {
    // GIVEN 6 × 16/6 slots: float accumulation lands at ~15.999999999999998,
    // a hair UNDER the 16-slot grid — the exact-rational epsilon must
    // absorb it rather than throw on a legal measure:
    expect(() =>
      layoutTrack(
        track([
          measure([
            note(0, 0, TRIPLET_QUARTER),
            note(1, 0, TRIPLET_QUARTER),
            note(2, 0, TRIPLET_QUARTER),
            note(3, 0, TRIPLET_QUARTER),
            note(4, 0, TRIPLET_QUARTER),
            note(5, 0, TRIPLET_QUARTER),
          ]),
        ]),
        FOUR_FOUR,
      ),
    ).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Chord symbol placement (P3.3; FR-11.1 beat positions + FR-12.7.3
// centering)
// ---------------------------------------------------------------------------

describe('layoutTrack — chord symbol placement (P3.3)', () => {
  const CHORD_DOC = track([
    measure([note(0, 0), note(1, 0), note(2, 0), note(3, 0)]),
    measure([note(0, 1), note(1, 1), note(2, 1), note(3, 1)]),
  ]);

  it('centers a chord over its beat position (FR-12.7.3)', () => {
    // GIVEN one chord at beat 3 (position 8 = the third quarter in 4/4):
    const layout = layoutTrack(CHORD_DOC, FOUR_FOUR, [
      { measureIndex: 0, position: 8, symbol: 'Am' },
    ]);
    const system = layout.systems[0];
    const measure0 = system.measures[0];
    // THEN the symbol centers over the position-8 x (the grid origin
    // + 8 slots), and the band geometry sits between the ruler and
    // the technique band.
    const expectedCenter = measure0.gridX + 8 * measure0.slotWidthPx;
    expect(system.chords).toHaveLength(1);
    expect(system.chords[0].centerX).toBe(roundPx(expectedCenter));
    expect(system.chords[0].symbol).toBe('Am');
    expect(system.chords[0].measureIndex).toBe(0);
    expect(system.chordBandY).toBe(
      system.staffTopY - TECHNIQUE_ZONE_TOP_PX - CHORD_BAND_HEIGHT_PX,
    );
  });

  it('filters chords to the laid-out track + song-wide chords', () => {
    // GIVEN chords on this track, another track, and song-wide (no
    // trackId — the 03 document-level shape):
    const layout = layoutTrack(
      CHORD_DOC,
      FOUR_FOUR,
      [
        { measureIndex: 0, position: 0, symbol: 'G', trackId: 'track-1' },
        { measureIndex: 0, position: 4, symbol: 'C', trackId: 'track-2' },
        { measureIndex: 0, position: 8, symbol: 'D', trackId: 'track-1' },
        { measureIndex: 1, position: 0, symbol: 'Em' },
      ],
      // The edge insets widen each measure (+24px); the two-measure
      // system still needs its old headroom.
      { maxSystemWidthPx: 1200 },
    );
    // THEN only the track's own + song-wide chords render (the track
    // fixture's id is 'track-1'; both measures fit one system at the
    // default width).
    expect(layout.systems[0].chords.map((c) => c.symbol)).toEqual([
      'G',
      'D',
      'Em',
    ]);
    expect(layout.systems).toHaveLength(1);
  });

  it('filters chords across MIXED instruments (P3.4, FR-8.4.1)', () => {
    // GIVEN a banjo track (courses + drone — FR-8.2.x structure) laid
    // out against chords anchored to a GUITER track, a BANJO track and
    // song-wide: the filtering is trackId-based and instrument-
    // agnostic (the P3.3 chord band + the P3.4 mixed-instrument songs
    // — FR-11.1 "available on any instrument track").
    const banjoTrack: Track = {
      ...track([measure([note(0, 0)]), measure([note(1, 0)])], {
        instrumentId: 'banjo',
        tuning: {
          strings: [50, 55, 59, 62, 67],
          names: ['D', 'G', 'B', 'D', 'g'],
        },
        courses: 2,
        droneString: 4,
      }),
      id: 'banjo-1',
      name: 'Banjo (Open G)',
    };
    const layout = layoutTrack(banjoTrack, FOUR_FOUR, [
      { measureIndex: 0, position: 0, symbol: 'G', trackId: 'guitar-1' },
      { measureIndex: 0, position: 4, symbol: 'C', trackId: 'banjo-1' },
      { measureIndex: 1, position: 0, symbol: 'Am' }, // song-wide
    ]);
    // THEN the banjo track's own chord + the song-wide one render;
    // the guitar track's chord does not (different instrument AND
    // different trackId).
    expect(layout.systems[0].chords.map((c) => c.symbol)).toEqual(['C', 'Am']);
    // The banjo structure survives the chord band (5 lines + drone).
    expect(layout.stringLines).toHaveLength(5);
  });

  it('offsets duplicate chords sharing one beat instead of stacking', () => {
    const layout = layoutTrack(CHORD_DOC, FOUR_FOUR, [
      { measureIndex: 0, position: 0, symbol: 'C' },
      { measureIndex: 0, position: 0, symbol: 'C#dim' },
    ]);
    const chords = layout.systems[0].chords;
    expect(chords).toHaveLength(2);
    // First stays centered on the beat; the second pushes right.
    expect(chords[1].centerX).toBeGreaterThan(chords[0].centerX);
    expect(chords[0].chordId).toBe('c0p0i0');
    expect(chords[1].chordId).toBe('c0p0i1');
  });

  it('places chords in the system that holds their measure', () => {
    // A wide-enough doc keeps both measures in one system; narrow it so
    // the second measure wraps, and the chord follows its measure.
    const layout = layoutTrack(
      CHORD_DOC,
      FOUR_FOUR,
      [{ measureIndex: 1, position: 0, symbol: 'A7' }],
      { maxSystemWidthPx: 400 },
    );
    expect(layout.systems.length).toBeGreaterThan(1);
    expect(layout.systems[0].chords).toHaveLength(0);
    expect(layout.systems[1].chords.map((c) => c.symbol)).toEqual(['A7']);
  });
});

describe('layoutTrack — chord edge clamp (P3.3 judgment call)', () => {
  const clampDoc = track([
    measure([note(0, 0), note(1, 0), note(2, 0), note(3, 0)]),
    measure([note(0, 1), note(1, 1), note(2, 1), note(3, 1)]),
  ]);

  it('pushes a beat-1 chord of a WRAPPED system inward instead of clipping it', () => {
    // A narrow viewport wraps the measures; the chord sits on beat 1
    // of the WRAPPED measure (system x = 0) — unclamped it would put
    // half the glyph outside the SVG.
    const layout = layoutTrack(
      clampDoc,
      FOUR_FOUR,
      [{ measureIndex: 1, position: 0, symbol: 'Am' }],
      { maxSystemWidthPx: 400 },
    );
    const wrapped = layout.systems[layout.systems.length - 1];
    const chord = wrapped.chords[0];
    expect(chord).toBeDefined();
    // 'Am' = 2 chars × CHORD_CHAR_WIDTH_PX → half-width 7: the center
    // is clamped to ≥ 7 (the glyph stays fully inside the viewport).
    expect(chord.centerX).toBeGreaterThanOrEqual(7);
    expect(chord.centerX).toBeLessThanOrEqual(layout.width - 7);
  });

  it('leaves an interior chord centered (FR-12.7.3 holds where there is room)', () => {
    const layout = layoutTrack(clampDoc, FOUR_FOUR, [
      { measureIndex: 0, position: 8, symbol: 'C' },
    ]);
    const measure0 = layout.systems[0].measures[0];
    const expected = measure0.gridX + 8 * measure0.slotWidthPx;
    expect(layout.systems[0].chords[0].centerX).toBe(roundPx(expected));
  });
});

describe('chord runs (owner directive — stacked simultaneous strings)', () => {
  it('members share the run start; the measure cursor advances once', () => {
    const layout = layoutTrack(
      track([
        measure([
          note(5, 0),
          { ...note(4, 2), chordMember: true },
          { ...note(3, 2), chordMember: true },
          note(0, 2),
        ]),
      ]),
      FOUR_FOUR,
    );
    const notes = layout.systems[0].measures[0].notes;
    // The run (onset + two members) occupies ONE quarter slot...
    expect(notes[0].startSlot).toBe(0);
    expect(notes[1].startSlot).toBe(0);
    expect(notes[2].startSlot).toBe(0);
    // ...and the same x: the mockup stacks the fret numbers on one
    // stem at the run's position.
    expect(notes[1].x).toBe(notes[0].x);
    expect(notes[2].x).toBe(notes[0].x);
    // The next onset starts where the RUN ended (slot 4), not after
    // three quarter widths.
    expect(notes[3].startSlot).toBe(4);
  });

  it('a leading member with no onset opens its own run', () => {
    const layout = layoutTrack(
      track([measure([{ ...note(4, 0), chordMember: true }, note(0, 2)])]),
      FOUR_FOUR,
    );
    const notes = layout.systems[0].measures[0].notes;
    expect(notes[0].startSlot).toBe(0);
    expect(notes[1].startSlot).toBe(4);
  });
});
