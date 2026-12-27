/**
 * Chord-neck editor unit pins (P5.16 lane — owner request: click-to-
 * fret neck editor replacing the six per-string dropdowns).
 *
 * The vitest env is node and the project ships no DOM test infra, so
 * the PURE contract is pinned here (geometry, hit mapping, ladder,
 * gesture dispatch, reachability matrix) and the component's event
 * wiring is pinned e2e (tests/e2e/chord-manager.spec.ts) — the
 * AppHeader.test.ts coverage split, recorded.
 *
 * The geometry assertions ride the SHARED metrics (imported from
 * core/chords/diagram.ts and scaled by NECK_EDITOR_SCALE), so a
 * change to the family's constants or the editor scale reddens the
 * relationship pins rather than hard-coded pixels drifting silently.
 */

import { describe, expect, test } from 'vitest';
import { CUSTOM_CHORD_MAX_FRET } from '../state/customChordsStore';
import {
  DIAGRAM_FRET_HEIGHT_PX,
  DIAGRAM_MARKER_HEIGHT_PX,
  DIAGRAM_STRING_SPACING_PX,
} from '../../core/chords/diagram';
import {
  neckDotHitRadiusPx,
  NECK_EDITOR_SCALE,
  NECK_LADDER,
  NECK_PADDING_PX,
  NECK_REACHABILITY,
  applyCapToggle,
  applyDotRelease,
  applyNeckCell,
  computeNeckGeometry,
  hitTestNeck,
  neckPointFromClient,
  neckStateClass,
  neckStateText,
  nextLadderValue,
  resolveNeckGesture,
  type NeckGeometry,
} from './chordNeck';

/** The scaled family metrics the pins derive from. */
const SPACING = DIAGRAM_STRING_SPACING_PX * NECK_EDITOR_SCALE;
const FRET_HEIGHT = DIAGRAM_FRET_HEIGHT_PX * NECK_EDITOR_SCALE;
const GRID_TOP = NECK_PADDING_PX + DIAGRAM_MARKER_HEIGHT_PX * NECK_EDITOR_SCALE;
/** The default add-form box (the component's first guess). */
const DEFAULT_BOX = [-1, 0, 2, 2, 1, 0];

function geometryFor(frets: readonly number[]): NeckGeometry {
  return computeNeckGeometry(frets);
}

describe('computeNeckGeometry (the glyph family, editor scale)', () => {
  test('computeNeckGeometry_withDefaultBox_showsBaseWindowNutAndThreeDots', () => {
    // GIVEN the default add-form box (max used fret 2):
    const geometry = geometryFor(DEFAULT_BOX);

    // WHEN the geometry resolves,
    // THEN the window is the base four frets with the nut at gridTop
    // and one dot per fretted string (the glyph family's idiom):
    expect(geometry.fretCount).toBe(4);
    expect(geometry.fretRowYs).toHaveLength(5);
    expect(geometry.gridTopY).toBe(GRID_TOP);
    expect(geometry.stringXs.map((x) => x - NECK_PADDING_PX)).toEqual([
      0,
      SPACING,
      2 * SPACING,
      3 * SPACING,
      4 * SPACING,
      5 * SPACING,
    ]);
    expect(geometry.width).toBe(2 * NECK_PADDING_PX + 5 * SPACING);
    expect(geometry.height).toBe(GRID_TOP + 4 * FRET_HEIGHT + NECK_PADDING_PX);
    expect(geometry.dots).toHaveLength(3);
    // Fret 1's dot centres in the row between the nut and line 1:
    const fretOneDot = geometry.dots.find((dot) => dot.fret === 1);
    expect(fretOneDot?.y).toBe(geometry.fretRowYs[0] + FRET_HEIGHT / 2);
  });

  test('computeNeckGeometry_withHighFret_expandsWindowWithOneRowHeadroom', () => {
    // GIVEN shapes whose highest used fret varies:
    // WHEN the window resolves,
    // THEN it shows max(base, maxUsed + 1) rows (headroom above the
    // highest used fret), clamped to the store's bound:
    expect(geometryFor([6, -1, -1, -1, -1, -1]).fretCount).toBe(7);
    expect(geometryFor([3, -1, -1, -1, -1, -1]).fretCount).toBe(4);
    expect(geometryFor([-1, -1, -1, -1, -1, -1]).fretCount).toBe(4);
    expect(geometryFor([0, 0, 0, 0, 0, 0]).fretCount).toBe(4);
    expect(
      geometryFor([
        CUSTOM_CHORD_MAX_FRET,
        -1,
        -1,
        -1,
        -1,
        CUSTOM_CHORD_MAX_FRET,
      ]).fretCount,
    ).toBe(CUSTOM_CHORD_MAX_FRET);
  });

  test('computeNeckGeometry_atStoreCap_keepsEveryDotInsideTheWindow', () => {
    // GIVEN frets at the store's bound:
    const geometry = geometryFor([CUSTOM_CHORD_MAX_FRET, -1, -1, -1, -1, 1]);

    // WHEN the dots resolve,
    // THEN every dot sits inside the drawn rows (the clamp at the
    // bound never drops a dot out of the window):
    const gridBottom = GRID_TOP + geometry.fretCount * FRET_HEIGHT;
    for (const dot of geometry.dots) {
      expect(dot.y).toBeGreaterThan(GRID_TOP);
      expect(dot.y).toBeLessThan(gridBottom);
    }
  });
});

describe('hitTestNeck (region floor, not round — the canvas house rule)', () => {
  test.each([1, 2, 3, 4])(
    'hitTestNeck_withClickInCellKCentre_resolvesFretK',
    (fret) => {
      // GIVEN the default box's geometry (string 1 is open — no dot
      // sits in its cells, so the cell centre probes the CELL path;
      // the dot path has its own pin below):
      const geometry = geometryFor(DEFAULT_BOX);

      // WHEN the click lands in the centre of the cell between fret
      // lines fret-1/fret,
      // THEN the target is that cell's fret (the cell k space means
      // fret k):
      const target = hitTestNeck(
        geometry.stringXs[1],
        geometry.fretRowYs[fret - 1] + FRET_HEIGHT / 2,
        geometry,
      );
      expect(target).toEqual({
        kind: 'cell',
        stringIndex: 1,
        fret,
      });
    },
  );

  test('hitTestNeck_withClickInCellUpperHalf_resolvesSameFretNotTheOneAbove', () => {
    // GIVEN the default box's geometry:
    const geometry = geometryFor(DEFAULT_BOX);

    // WHEN the click lands one pixel below a row's top line (the
    // cell's upper half — the half-cell report's trap),
    // THEN the floor keeps the click on THAT cell's fret:
    const target = hitTestNeck(
      geometry.stringXs[0],
      geometry.fretRowYs[1] + 1,
      geometry,
    );
    expect(target).toEqual({ kind: 'cell', stringIndex: 0, fret: 2 });
    // And one pixel above the row's bottom line stays on the same
    // cell (floor, not round, at both ends of the cell):
    const lowTarget = hitTestNeck(
      geometry.stringXs[0],
      geometry.fretRowYs[2] - 1,
      geometry,
    );
    expect(lowTarget).toEqual({ kind: 'cell', stringIndex: 0, fret: 2 });
  });

  test.each([0, 1, 2, 3, 5])(
    'hitTestNeck_withClickOnStringLine_resolvesThatString',
    (stringIndex) => {
      // GIVEN the default box's geometry (fret 1's row is dot-free on
      // these strings — string 4's dot sits AT fret 1 and has its own
      // pin below):
      const geometry = geometryFor(DEFAULT_BOX);

      // WHEN the click rides a string line at fret 1's row,
      // THEN the column resolves to that string (the line bisects
      // its column region):
      const target = hitTestNeck(
        geometry.stringXs[stringIndex],
        geometry.fretRowYs[0] + FRET_HEIGHT / 2,
        geometry,
      );
      expect(target).toEqual({
        kind: 'cell',
        stringIndex,
        fret: 1,
      });
    },
  );

  test('hitTestNeck_withClickOnAFrettedStringsOwnDotCentre_resolvesTheDot', () => {
    // GIVEN the default box (string 4 frets fret 1 — its dot centres
    // in fret 1's row):
    const geometry = geometryFor(DEFAULT_BOX);
    const dot = geometry.dots.find((candidate) => candidate.stringIndex === 4);
    expect(dot).toBeDefined();

    // WHEN the click lands on the dot's centre,
    // THEN the target is the dot (the cell centre of a fretted cell
    // IS the dot — the gesture set distinguishes them by event, not
    // by position alone):
    expect(hitTestNeck(dot!.x, dot!.y, geometry)).toEqual({
      kind: 'dot',
      stringIndex: 4,
      fret: 1,
    });
  });

  test('hitTestNeck_withClickAtColumnMidpoint_resolvesTheUpperColumnFloor', () => {
    // GIVEN the default box's geometry:
    const geometry = geometryFor(DEFAULT_BOX);
    const midpoint = geometry.stringXs[1] + SPACING / 2;

    // WHEN the click lands exactly on the boundary between columns
    // 1 and 2,
    // THEN the region floor resolves the UPPER column (the region
    // [line - spacing/2, line + spacing/2) opens at the boundary);
    // one pixel left stays on column 1:
    expect(
      hitTestNeck(midpoint, GRID_TOP + FRET_HEIGHT / 2, geometry)?.stringIndex,
    ).toBe(2);
    expect(
      hitTestNeck(midpoint - 1, GRID_TOP + FRET_HEIGHT / 2, geometry)
        ?.stringIndex,
    ).toBe(1);
  });

  test('hitTestNeck_withClicksAtSurfaceEdges_clampsToEdgeStringsAndRows', () => {
    // GIVEN the default box's geometry:
    const geometry = geometryFor(DEFAULT_BOX);

    // WHEN the click lands in the padding margin (inside the surface
    // but outside the drawn columns/rows),
    // THEN the floor clamps into range (the canvas fix's "clamped
    // into the measure" rule) instead of returning null:
    expect(
      hitTestNeck(0, GRID_TOP + FRET_HEIGHT / 2, geometry)?.stringIndex,
    ).toBe(0);
    expect(
      hitTestNeck(geometry.width, GRID_TOP + FRET_HEIGHT / 2, geometry)
        ?.stringIndex,
    ).toBe(5);
    expect(
      hitTestNeck(geometry.stringXs[0], geometry.height - 1, geometry),
    ).toEqual({
      kind: 'cell',
      stringIndex: 0,
      fret: geometry.fretCount,
    });
  });

  test.each([0, 3, 5])(
    'hitTestNeck_withClickAboveNutLine_resolvesCapForThatStringColumn',
    (stringIndex) => {
      // GIVEN the default box's geometry:
      const geometry = geometryFor(DEFAULT_BOX);

      // WHEN the click lands above the nut line (the cap zone),
      // THEN the target is the cap for the resolved string column:
      const target = hitTestNeck(
        geometry.stringXs[stringIndex],
        GRID_TOP - 1,
        geometry,
      );
      expect(target).toEqual({ kind: 'cap', stringIndex });
    },
  );

  test('hitTestNeck_aroundADot_resolvesDotWithinRadiusPlusSlopAndCellOutside', () => {
    // GIVEN the default box's geometry (string 2 frets fret 2, dot
    // centred in its cell):
    const geometry = geometryFor(DEFAULT_BOX);
    const dot = geometry.dots.find((candidate) => candidate.stringIndex === 2);
    expect(dot).toBeDefined();
    // Review round afdd9b8 fix 3: the hit radius is the INSCRIBED
    // circle (scale-invariant), not a fixed slop that only stayed
    // inside the cell by coincidence of the 3× scale:
    const hitRadius = neckDotHitRadiusPx(geometry);

    // WHEN the click rides the dot centre,
    // THEN the target is the dot (string + fret):
    expect(hitTestNeck(dot!.x, dot!.y, geometry)).toEqual({
      kind: 'dot',
      stringIndex: 2,
      fret: 2,
    });
    // Inside the radius + slop it is still the dot ...
    expect(hitTestNeck(dot!.x + hitRadius - 1, dot!.y, geometry)?.kind).toBe(
      'dot',
    );
    // ... and just outside it falls back to the cell under it (the
    // probe rides VERTICALLY: horizontally the neighbour dot's hit
    // zone starts exactly half a string-spacing away — adjacent zones
    // touch by design, and a midpoint click between two dots is
    // ambiguous anyway):
    expect(hitTestNeck(dot!.x, dot!.y + hitRadius + 1, geometry)?.kind).toBe(
      'cell',
    );
  });

  test('hitTestNeck_withClickOutsideTheSurface_returnsNull', () => {
    // GIVEN the default box's geometry:
    const geometry = geometryFor(DEFAULT_BOX);

    // WHEN the click lands outside the drawn surface,
    // THEN there is no target (the handler ignores it):
    expect(hitTestNeck(-1, GRID_TOP, geometry)).toBeNull();
    expect(hitTestNeck(geometry.stringXs[0], -1, geometry)).toBeNull();
    expect(hitTestNeck(geometry.width + 1, GRID_TOP, geometry)).toBeNull();
    expect(
      hitTestNeck(geometry.stringXs[0], geometry.height + 1, geometry),
    ).toBeNull();
  });
});

describe('nextLadderValue (the keyboard ladder, clamped — no wrap)', () => {
  test('neckLadder_keepsTheRetiredDropdownVocabulary', () => {
    // GIVEN the ladder constant (the dropdowns' semantics, kept):
    // THEN muted + open + every store fret, in order:
    expect(NECK_LADDER[0]).toBe(-1);
    expect(NECK_LADDER[1]).toBe(0);
    expect(NECK_LADDER).toHaveLength(CUSTOM_CHORD_MAX_FRET + 2);
    expect(NECK_LADDER[NECK_LADDER.length - 1]).toBe(CUSTOM_CHORD_MAX_FRET);
  });

  test('nextLadderValue_withRepeatedArrowDownFromMuted_walksLiveAndClampsAtMax', () => {
    // GIVEN the ladder's bottom (muted):
    let value = -1;
    // WHEN ArrowDown walks it,
    // THEN it steps muted → open → 1 → 2 ... and CLAMPS at the top
    // (recorded: no wrap):
    expect(nextLadderValue(value, 1)).toBe(0);
    value = nextLadderValue(value, 1);
    expect(nextLadderValue(value, 1)).toBe(1);
    value = nextLadderValue(value, 1);
    expect(nextLadderValue(value, 1)).toBe(2);
    for (let step = 0; step < 20; step += 1) {
      value = nextLadderValue(value, 1);
    }
    expect(value).toBe(CUSTOM_CHORD_MAX_FRET);
    expect(nextLadderValue(value, 1)).toBe(CUSTOM_CHORD_MAX_FRET);
  });

  test('nextLadderValue_withRepeatedArrowUpFromMax_clampsAtMuted', () => {
    // GIVEN the ladder's top:
    let value = CUSTOM_CHORD_MAX_FRET;
    // WHEN ArrowUp walks it back,
    // THEN it clamps at muted (no wrap around to the top):
    for (let step = 0; step < 20; step += 1) {
      value = nextLadderValue(value, -1);
    }
    expect(value).toBe(-1);
    expect(nextLadderValue(value, -1)).toBe(-1);
  });

  test('nextLadderValue_aroundTheOpenBoundary_stepsOneLadderStep', () => {
    // GIVEN the -1/0/1 neighbourhood:
    // WHEN single steps ride either direction,
    // THEN each side of open moves exactly one ladder step:
    expect(nextLadderValue(0, 1)).toBe(1);
    expect(nextLadderValue(0, -1)).toBe(-1);
    expect(nextLadderValue(1, -1)).toBe(0);
    expect(nextLadderValue(-1, 1)).toBe(0);
  });
});

describe('gesture transitions + the reachability matrix', () => {
  test('applyCapToggle_withMutedOpenAndFretted_pinsXOAndTheInertFrettedCap', () => {
    // GIVEN a fret per cap state:
    // WHEN the cap gesture rides it,
    // THEN X ⇄ O toggle and a fretted string's (marker-less) cap is
    // inert — the two-step path exists because of this:
    expect(applyCapToggle(-1)).toBe(0);
    expect(applyCapToggle(0)).toBe(-1);
    expect(applyCapToggle(2)).toBe(2);
  });

  test('applyDotRelease_withFrettedOpensAndLeavesCapsUntouched', () => {
    // GIVEN a fret per state:
    // WHEN the release gesture rides it,
    // THEN only fretted strings open:
    expect(applyDotRelease(3)).toBe(0);
    expect(applyDotRelease(0)).toBe(0);
    expect(applyDotRelease(-1)).toBe(-1);
  });

  test('neckStateText_pinsTheStopVocabulary', () => {
    expect(neckStateText(-1)).toBe('muted');
    expect(neckStateText(0)).toBe('open');
    expect(neckStateText(7)).toBe('fret 7');
    expect(neckStateClass(7)).toBe('fretted');
  });

  test('neckReachability_matrixAgreesWithTheTransitionFunctions', () => {
    // GIVEN a representative fret per state class:
    const representative = { muted: -1, open: 0, fretted: 3 } as const;
    const applyGesture = (
      gesture: (typeof NECK_REACHABILITY)[number]['gesture'],
      from: number,
    ): number => {
      if (gesture === 'neck-cell') {
        return applyNeckCell(5);
      }
      return gesture === 'cap-toggle'
        ? applyCapToggle(from)
        : applyDotRelease(from);
    };
    // WHEN every matrix row's gesture rides its from-state,
    // THEN the result lands in the row's to-class; two-step rows also
    // prove the direct gesture inert AND the two-step path valid:
    for (const entry of NECK_REACHABILITY) {
      const from = representative[entry.from];
      const result = applyGesture(entry.gesture, from);
      expect(neckStateClass(result)).toBe(
        entry.twoStep === true ? entry.from : entry.to,
      );
      if (entry.twoStep === true) {
        // The documented two-step: release first, then the gesture.
        const twoStep = applyCapToggle(applyDotRelease(from));
        expect(neckStateClass(twoStep)).toBe(entry.to);
      }
    }
  });
});

describe('resolveNeckGesture (the single dispatch source the component rides)', () => {
  const capTarget = { kind: 'cap', stringIndex: 0 } as const;
  const dotTarget = { kind: 'dot', stringIndex: 2, fret: 2 } as const;
  const cellTarget = { kind: 'cell', stringIndex: 4, fret: 5 } as const;

  test('resolveNeckGesture_withCapTarget_togglesOpenMutedRegardlessOfShift', () => {
    // GIVEN cap targets on both cap states:
    // WHEN the click rides them (shift irrelevant on caps),
    // THEN X ⇄ O toggle:
    expect(
      resolveNeckGesture(-1, capTarget, { release: false, shiftKey: false }),
    ).toBe(0);
    expect(
      resolveNeckGesture(0, capTarget, { release: false, shiftKey: true }),
    ).toBe(-1);
  });

  test('resolveNeckGesture_withDotTarget_releasesOnShiftOrDblclickAndSetsOnPlainClick', () => {
    // GIVEN a dot target on a fretted string:
    // WHEN shift+click or the dblclick gesture rides it,
    // THEN the string releases to open;
    // WHEN a plain click rides it,
    // THEN the click just re-sets its own fret (no-op by value):
    expect(
      resolveNeckGesture(2, dotTarget, { release: false, shiftKey: true }),
    ).toBe(0);
    expect(
      resolveNeckGesture(2, dotTarget, { release: true, shiftKey: false }),
    ).toBe(0);
    expect(
      resolveNeckGesture(2, dotTarget, { release: false, shiftKey: false }),
    ).toBe(2);
  });

  test('resolveNeckGesture_withCellTarget_setsTheCellFretAndNeverReleases', () => {
    // GIVEN a cell target:
    // WHEN any click rides it,
    // THEN the cell's fret wins and shift/dblclick never release a
    // non-dot target (release is dot-only, structurally):
    expect(
      resolveNeckGesture(1, cellTarget, { release: false, shiftKey: false }),
    ).toBe(5);
    expect(
      resolveNeckGesture(1, cellTarget, { release: false, shiftKey: true }),
    ).toBe(5);
    expect(
      resolveNeckGesture(3, cellTarget, { release: true, shiftKey: false }),
    ).toBe(5);
  });
});

describe('neckPointFromClient (client coords → geometry units)', () => {
  test('neckPointFromClient_withScaledRect_mapsProportionallyToGeometryUnits', () => {
    // GIVEN a surface rendered at 2× its geometry units (a CSS-
    // scaled svg):
    const surface = { width: 216, height: 216 };
    const rect = { left: 10, top: 20, width: 432, height: 432 };

    // WHEN the client point maps through,
    // THEN it lands on the proportionally identical geometry point
    // (the centre of the surface):
    expect(neckPointFromClient(10 + 216, 20 + 216, rect, surface)).toEqual({
      x: 108,
      y: 108,
    });
  });

  test('neckPointFromClient_withDegenerateRect_returnsNull', () => {
    // GIVEN a zero-sized rect or surface:
    // WHEN the conversion is asked,
    // THEN it refuses (null) instead of dividing by zero:
    expect(
      neckPointFromClient(
        0,
        0,
        { left: 0, top: 0, width: 0, height: 10 },
        {
          width: 10,
          height: 10,
        },
      ),
    ).toBeNull();
    expect(
      neckPointFromClient(
        0,
        0,
        { left: 0, top: 0, width: 10, height: 10 },
        {
          width: 0,
          height: 10,
        },
      ),
    ).toBeNull();
  });
});

describe('neckDotHitRadiusPx (review round afdd9b8 fix 3)', () => {
  test('the dot hit circle is inscribed in the cell at ANY scale', () => {
    // GIVEN the default geometry:
    const geometry = geometryFor(DEFAULT_BOX);
    // THEN the hit radius is the cell's in-radius (the dot can never
    // reach outside its own cell — the guarantee the fixed 6px slop
    // only held at 3× by coincidence):
    expect(neckDotHitRadiusPx(geometry)).toBe(
      Math.min(geometry.fretHeight, geometry.stringSpacing) / 2,
    );
    expect(neckDotHitRadiusPx(geometry)).toBeLessThanOrEqual(
      geometry.fretHeight / 2,
    );
    expect(neckDotHitRadiusPx(geometry)).toBeLessThanOrEqual(
      geometry.stringSpacing / 2,
    );
  });
});
