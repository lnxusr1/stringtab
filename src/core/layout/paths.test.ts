import { describe, expect, it } from 'vitest';
import type { NoteDuration } from '../../core/model/duration';
import {
  beamPath,
  brushArrowPath,
  BRUSH_ARROW_HEAD_LENGTH_PX,
  BRUSH_ARROW_HEAD_WIDTH_PX,
  computeBeamPlans,
  REST_GLYPH_METRICS,
  restGlyphDotOffsetU,
  restGlyphPath,
  roundPx,
  stemPath,
  tieArcPath,
} from './paths';
import {
  DOTTED_QUARTER,
  EIGHTH,
  HALF,
  QUARTER,
  SIXTEENTH,
  THIRTY_SECOND,
  TRIPLET_QUARTER,
  WHOLE,
} from './layoutTestFixtures';
import type { BeamableNote } from './paths';

describe('roundPx — snapshot-stable output boundary', () => {
  it('rounds to 2 decimals', () => {
    // (1.005 is a float trap — 1.005*100 = 100.49999… — use 1.006.)
    expect(roundPx(1.006)).toBe(1.01);
    expect(roundPx(3.14159)).toBe(3.14);
    expect(roundPx(7)).toBe(7);
  });
});

describe('tieArcPath — FR-12.5.4 tie arcs', () => {
  it('builds a quadratic arc peaking above the endpoints', () => {
    const path = tieArcPath(10, 50, 90, 50);
    // Q control point sits above both endpoints (smaller y = higher):
    expect(path).toContain('Q');
    const peakY = Number(path.split('Q ')[1].split(' ')[1]);
    expect(peakY).toBeLessThan(50);
    expect(path.startsWith('M 10 50')).toBe(true);
    expect(path.endsWith('90 50')).toBe(true);
  });

  it('handles tied notes on different string lines', () => {
    const path = tieArcPath(0, 20, 40, 60);
    expect(path).toContain('M 0 20');
    expect(path.endsWith('40 60'));
  });
});

describe('computeBeamPlans — FR-12.5 stems/beams/note values', () => {
  const at = (base: BeamableNote['base'], startSlot: number): BeamableNote => ({
    base,
    startSlot,
  });

  it('isolated eighths take a stem only (beamCount 0)', () => {
    // FR-12.5.3: "an isolated eighth takes a stem only".
    const plans = computeBeamPlans([at('eighth', 0)], 4);
    expect(plans).toHaveLength(1);
    expect(plans[0].beamCount).toBe(0);
  });

  it('groups consecutive eighths within a beat into a single beam', () => {
    // 4/4 (4 slots/beat): four eighths = slots 0,2,4,6 → beat boundary
    // at slot 4 splits the group: [0,2] and [4,6].
    const plans = computeBeamPlans(
      [at('eighth', 0), at('eighth', 2), at('eighth', 4), at('eighth', 6)],
      4,
    );
    expect(plans.map((p) => p.noteIndices)).toEqual([
      [0, 1],
      [2, 3],
    ]);
    expect(plans.every((p) => p.beamCount === 1)).toBe(true);
  });

  it('sixteenths get a double beam; the fine beam spans the 16th run', () => {
    const plans = computeBeamPlans(
      [
        at('sixteenth', 0),
        at('sixteenth', 1),
        at('sixteenth', 2),
        at('sixteenth', 3),
      ],
      4,
    );
    expect(plans).toHaveLength(1);
    expect(plans[0].beamCount).toBe(2);
    expect(plans[0].fineRuns).toEqual([[0, 1, 2, 3]]);
  });

  it('mixed groups: finer beam stops at its sub-run, coarser continues', () => {
    // FR-12.5.2: eighth + two sixteenths inside one beat (4 slots in
    // 4/4): eighth@0 covers 0-2, sixteenths@2,@3 cover 2-4:
    const plans = computeBeamPlans(
      [at('eighth', 0), at('sixteenth', 2), at('sixteenth', 3)],
      4,
    );
    // One group (all inside beat 0..4):
    expect(plans).toHaveLength(1);
    expect(plans[0].beamCount).toBe(2);
    // The second beam spans only the sixteenth sub-run (indices 1,2):
    expect(plans[0].fineRuns).toEqual([[1, 2]]);
  });

  it('a lone sixteenth sub-run inside a mixed group gets its own stub', () => {
    // Owner review: a sixteenth among eighths keeps its double beam —
    // the partial beam is a stub over the lone stem.
    const plans = computeBeamPlans([at('sixteenth', 0), at('eighth', 2)], 4);
    expect(plans[0].beamCount).toBe(2);
    expect(plans[0].fineRuns).toEqual([[0]]);
  });

  it('non-adjacent sixteenths in one group get separate stubs', () => {
    // Owner review (timing_problems2.png, measure 4 last group):
    // sixteenth + eighth + sixteenth in one beat: two stubs, NOT one
    // beam through the eighth between them.
    const plans = computeBeamPlans(
      [at('sixteenth', 0), at('eighth', 2), at('sixteenth', 3)],
      4,
    );
    expect(plans[0].beamCount).toBe(2);
    expect(plans[0].fineRuns).toEqual([[0], [2]]);
  });

  it('breaks groups at beat boundaries', () => {
    // 3/4... use slotsPerBeat=4: eighth at 2 and eighth at 6 are in
    // different beats → two groups:
    const plans = computeBeamPlans([at('eighth', 2), at('eighth', 6)], 4);
    expect(plans).toHaveLength(2);
  });

  it('non-beamable values (whole/half/quarter/dotted) break groups', () => {
    const plans = computeBeamPlans(
      [at('eighth', 0), at('quarter', 2), at('eighth', 4), at('eighth', 6)],
      4,
    );
    // quarter at slot 6 splits: [0], then [2,3] (both beat 1):
    expect(plans.map((p) => p.noteIndices)).toEqual([[0], [2, 3]]);
  });

  it('rejects non-positive slotsPerBeat', () => {
    expect(() => computeBeamPlans([], 0)).toThrow(RangeError);
  });
});

describe('beam/stem geometry', () => {
  it('beamPath spans between the outer stem edges as a filled quad', () => {
    const path = beamPath(10, 90, 100, 5);
    expect(path.startsWith('M 10 100')).toBe(true);
    expect(path).toContain('L 90 100');
    expect(path).toContain('L 90 105');
    expect(path.endsWith('Z'));
  });

  it('beamPath normalizes reversed edges', () => {
    const path = beamPath(90, 10, 100, 5);
    expect(path.startsWith('M 10 100')).toBe(true);
  });

  it('stemPath is a vertical segment', () => {
    expect(stemPath(42, 100, 130)).toBe('M 42 100 L 42 130');
  });
});

describe('restGlyphPath — engraved standard rest shapes (FR-3.4.2)', () => {
  const cx = 50;
  const cy = 60;
  const unit = 20;
  const m = REST_GLYPH_METRICS;

  /** Bounding box from command ENDPOINT coordinates only: control
   *  pairs and arc flags are not on the boundary and would poison a
   *  naive numeric sweep. */
  function bbox(path: string): {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  } {
    const tokens = path.match(/[MLACZ]|-?\d*\.?\d+/g) ?? [];
    let i = 0;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const take = (): number => Number(tokens[i++]);
    const see = (x: number, y: number): void => {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    };
    while (i < tokens.length) {
      const cmd = tokens[i++];
      if (cmd === 'M' || cmd === 'L') {
        see(take(), take());
      } else if (cmd === 'C') {
        take();
        take();
        take();
        take();
        see(take(), take());
      } else if (cmd === 'A') {
        take();
        take();
        take();
        take();
        take();
        see(take(), take());
      }
    }
    return { minX, minY, maxX, maxY };
  }

  /** SAMPLED ink cloud — the raster truth: M/L endpoints plus cubics
   *  and arcs flattened at 24 samples each. The endpoint-only bbox
   *  helper misses cubic bulges and arc rims, which is exactly where
   *  the v4 silhouettes' left reach and ball blobs live. */
  function sampledInk(path: string): { x: number; y: number }[] {
    const tokens = path.match(/[MLACZ]|-?\d*\.?\d+/g) ?? [];
    const pts: { x: number; y: number }[] = [];
    let i = 0;
    let cur = { x: 0, y: 0 };
    const take = (n: number): number[] => tokens.slice(i, i + n).map(Number);
    while (i < tokens.length) {
      const cmd = tokens[i++];
      const count = cmd === 'C' ? 6 : cmd === 'A' ? 7 : cmd === 'Z' ? 0 : 2;
      const nums = take(count);
      i += count;
      if (cmd === 'M' || cmd === 'L') {
        cur = { x: nums[0], y: nums[1] };
        pts.push(cur);
      } else if (cmd === 'C') {
        const p0 = cur;
        const c0 = { x: nums[0], y: nums[1] };
        const c1 = { x: nums[2], y: nums[3] };
        const p1 = { x: nums[4], y: nums[5] };
        for (let s = 1; s <= 24; s += 1) {
          const t = s / 24;
          const u = 1 - t;
          pts.push({
            x:
              u * u * u * p0.x +
              3 * u * u * t * c0.x +
              3 * u * t * t * c1.x +
              t * t * t * p1.x,
            y:
              u * u * u * p0.y +
              3 * u * u * t * c0.y +
              3 * u * t * t * c1.y +
              t * t * t * p1.y,
          });
        }
        cur = p1;
      } else if (cmd === 'A') {
        // rot is 0 on every arc this module emits: endpoint→center is
        // the midpoint plus the perpendicular bisector offset.
        const p0 = cur;
        const p1 = { x: nums[5], y: nums[6] };
        const r = nums[0];
        const chord = { x: p1.x - p0.x, y: p1.y - p0.y };
        const cl = Math.hypot(chord.x, chord.y);
        const sag = Math.sqrt(Math.max(0, r * r - (cl / 2) * (cl / 2)));
        const sign = nums[3] !== nums[4] ? 1 : -1;
        const c = {
          x: (p0.x + p1.x) / 2 + (sign * sag * -chord.y) / cl,
          y: (p0.y + p1.y) / 2 + (sign * sag * chord.x) / cl,
        };
        const a0 = Math.atan2(p0.y - c.y, p0.x - c.x);
        const a1 = Math.atan2(p1.y - c.y, p1.x - c.x);
        const twoPi = 2 * Math.PI;
        let delta =
          nums[4] === 1
            ? (a1 - a0 + twoPi) % twoPi
            : -((a0 - a1 + twoPi) % twoPi);
        if (nums[3] === 1 && Math.abs(delta) < Math.PI) {
          delta += nums[4] === 1 ? twoPi : -twoPi;
        }
        for (let s = 1; s <= 24; s += 1) {
          const a = a0 + (delta * s) / 24;
          pts.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
        }
        cur = p1;
      }
    }
    return pts;
  }

  /** Straight runs (L commands) in unit multiples with their unit
   *  direction — the "dominant straight diagonal" probe. */
  function straightRunsInU(
    path: string,
  ): { lenU: number; dir: readonly [number, number] }[] {
    const tokens = path.match(/[MLACZ]|-?\d*\.?\d+/g) ?? [];
    const runs: { lenU: number; dir: readonly [number, number] }[] = [];
    let i = 0;
    let cur = { x: 0, y: 0 };
    const take = (n: number): number[] => tokens.slice(i, i + n).map(Number);
    while (i < tokens.length) {
      const cmd = tokens[i++];
      const count = cmd === 'C' ? 6 : cmd === 'A' ? 7 : cmd === 'Z' ? 0 : 2;
      const nums = take(count);
      i += count;
      if (cmd === 'L') {
        const to = { x: nums[0], y: nums[1] };
        const dx = to.x - cur.x;
        const dy = to.y - cur.y;
        const len = Math.hypot(dx, dy);
        runs.push({ lenU: len / unit, dir: [dx / len, dy / len] });
        cur = to;
      } else if (cmd === 'M') {
        cur = { x: nums[0], y: nums[1] };
      } else if (cmd === 'C') {
        cur = { x: nums[4], y: nums[5] };
      } else if (cmd === 'A') {
        cur = { x: nums[5], y: nums[6] };
      }
    }
    return runs;
  }

  /** Ball-hook center k in unit multiples, anchor-relative (mirrors
   *  paths.ts hookGeometry: axis point + west offset). */
  function ballCenterU(k: number): { x: number; y: number } {
    const d = { x: m.hookDiagDirXU, y: m.hookDiagDirYU };
    const east = { x: d.y, y: -d.x };
    const s = m.hookFirstSU + k * m.hookPitchU;
    return {
      x: m.hookDiagTopXU + s * d.x - m.hookBallOffsetU * east.x,
      y: m.hookDiagTopYU + s * d.y - m.hookBallOffsetU * east.y,
    };
  }

  const countCmd = (path: string, cmd: string): number =>
    (path.match(new RegExp(cmd, 'g')) ?? []).length;
  const subpaths = (path: string): number => path.split('M').length - 1;
  const sixtyFourth = {
    base: 'sixty-fourth',
    dots: 0,
    triplet: false,
  } as const;

  it('whole rest hangs below the anchor line at bar proportions', () => {
    const box = bbox(restGlyphPath(WHOLE, cx, cy, unit));
    // Semantics pinned from v1: the bar's TOP edge sits ON centerY —
    // the caller (SystemView) passes the middle string line as the
    // anchor (owner v4 report), so this pin is the anchor contract's
    // glyph half.
    expect(box.minY).toBe(cy);
    expect(box.maxY).toBe(cy + unit * m.barHeightU);
    // EXACT grid pins (review round d3370d4 — no epsilon): the bar is
    // straight-sided, so every boundary x the path emits is a roundPx
    // output on the 2-decimal grid, and the 0.42u post-scale half-width
    // lands ON that grid at unit 20 (roundPx(50 ∓ 8.4) = 41.6 / 58.4).
    // Pin the emitted edges themselves, not a float-subtraction
    // difference of two roundPx values (16.799999999999997 vs 16.8).
    const halfWidthU = m.barWidthU / 2; // 0.42u post-scale
    expect(box.minX).toBe(roundPx(cx - unit * halfWidthU));
    expect(box.maxX).toBe(roundPx(cx + unit * halfWidthU));
  });

  it('half rest sits above the anchor line at bar proportions', () => {
    const box = bbox(restGlyphPath(HALF, cx, cy, unit));
    expect(box.maxY).toBe(cy);
    expect(box.minY).toBe(cy - unit * m.barHeightU);
    // Same exact-grid x pins as the whole bar (roundPx edges, review
    // round d3370d4): the half bar shares the bar-width contract.
    const halfWidthU = m.barWidthU / 2;
    expect(box.minX).toBe(roundPx(cx - unit * halfWidthU));
    expect(box.maxX).toBe(roundPx(cx + unit * halfWidthU));
  });

  it('bars carry subtle corner rounding, not bubbly radii', () => {
    const path = restGlyphPath(WHOLE, cx, cy, unit);
    // Four exact quarter-arc corners…
    expect(countCmd(path, 'A')).toBe(4);
    // …with a radius a small fraction of the bar height.
    const radius = Number(path.match(/A ([\d.]+) /)?.[1]);
    expect(radius).toBeLessThanOrEqual(unit * m.barCornerRU + 0.01);
    expect(radius).toBeGreaterThan(0);
  });

  it('quarter is the reference CURVED zigzag closing in a bottom crescent curl', () => {
    const path = restGlyphPath(QUARTER, cx, cy, unit);
    // Curved segments: the owner reference's S-bends are cubics —
    // the v3 straight-segment lightning carried 2 C (fillets at the
    // kinks only); the v5 zigzag+curl bands emit EXACTLY 14 (the
    // chains carry 5 + 4 nodes → seven segments × two offset sides,
    // each chain carrying a per-node thickness profile) and NO join
    // arcs (G1 by construction). The count is stable because the
    // chain constants are the single record: editing a chain moves
    // this pin on purpose, not by drift.
    expect(countCmd(path, 'C')).toBe(14);
    expect(countCmd(path, 'A')).toBe(0);
    // Two contours unioned by nonzero winding (zigzag band + curl).
    expect(subpaths(path)).toBe(2);
    // The bottom-most ink lobe (the reference's defining feature):
    // the crescent's belly sweeps LEFT of the anchor below the joint
    // (probed reference chord: belly left edge at 0.05-0.09 of the
    // glyph width) — v3's bottom ink was a single square cut right of
    // center.
    const ink = sampledInk(path);
    const below = ink.filter((p) => p.y > cy + unit * 0.4);
    expect(Math.min(...below.map((p) => p.x))).toBeLessThan(cx - unit * 0.25);
    // FLICK PIN (where the flick lives, review round d3370d4): the
    // v5 cut of this test kept only "some ink east of the anchor
    // below the joint", which the crescent HEAD satisfies on its own
    // — deleting the tail flick (tip swung west, height preserved)
    // stayed green. The flick's signature is positional: the glyph's
    // RIGHTMOST ink is the tail tip, at the very bottom. So sample
    // the bottom decile of the glyph height and require its rightward
    // reach to span 0.9 of the glyph width from the left edge (the
    // tip sits at 1.0 of the width; the tip-swing mutation (height
    // preserved) collapses the ratio to ≈0.46 of width (≈51% of the
    // 0.9 bar) and reddens HERE alone — deleting the flick NODE
    // outright is a different mutation (three pins red, C count
    // drops), review round 2).
    const inkXs = ink.map((p) => p.x);
    const inkYs = ink.map((p) => p.y);
    const inkMinX = Math.min(...inkXs);
    const inkWidth = Math.max(...inkXs) - inkMinX;
    const inkMinY = Math.min(...inkYs);
    const inkHeight = Math.max(...inkYs) - inkMinY;
    const bottomDecile = ink.filter((p) => p.y > inkMinY + 0.9 * inkHeight);
    const flickReach = Math.max(...bottomDecile.map((p) => p.x)) - inkMinX;
    expect(flickReach).toBeGreaterThan(0.9 * inkWidth);
  });

  it('quarter proportions sit inside the recorded v5 optical bounds', () => {
    const ink = sampledInk(restGlyphPath(QUARTER, cx, cy, unit));
    const xs = ink.map((p) => (p.x - cx) / unit);
    const ys = ink.map((p) => (p.y - cy) / unit);
    const height = Math.max(...ys) - Math.min(...ys);
    const width = Math.max(...xs) - Math.min(...xs);
    // Recorded (v5, post-scale): height 1.962u = familyScaleU 0.7 ×
    // the reference-space sampled span 2.80u; width 0.704u (aspect
    // 0.36 against the reference JPG's 0.34); centered on the onset
    // column (center −0.019u).
    expect(height).toBeGreaterThan(1.8);
    expect(height).toBeLessThan(2.1);
    expect(width).toBeGreaterThan(0.6);
    expect(width).toBeLessThan(0.8);
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(0, 1);
  });

  it('the family-scale constant pins the rendered quarter at scale × its reference span', () => {
    // OWNER v5 FEEDBACK PIN ("scaled down by about 30% of their current
    // sizes"): the constant is the single source (0.7) and the
    // RENDERED quarter obeys it — sampled height == familyScaleU ×
    // the reference-space sampled span (2.80u, the v5 chain's own
    // ink extent before the scale), within sampling sag.
    expect(m.familyScaleU).toBe(0.7);
    const ink = sampledInk(restGlyphPath(QUARTER, cx, cy, unit));
    const ys = ink.map((p) => (p.y - cy) / unit);
    const heightU = Math.max(...ys) - Math.min(...ys);
    expect(heightU).toBeCloseTo(m.familyScaleU * 2.8, 2);
  });

  it('the glyph ink hugs the onset column anchor at recorded v5 reaches', () => {
    // ONSET-ALIGNMENT PIN (family-wide, RE-RECORDED for v5 post-scale):
    // the left ink reach per silhouette family, sampled-ink truth
    // (reference reach × familyScaleU 0.7). Bars are exact on the
    // roundPx grid; the curved/arc families carry the sampling sag
    // (±0.02u). Left reach grows with the hook stack (the balls ride
    // the west side of the diagonal) and the quarter owns the crescent
    // belly — v3's per-body reach table is gone with the v3 bodies.
    const recordedLeftU: Record<string, number> = {
      whole: -0.42,
      half: -0.42,
      quarter: -0.371,
      eighth: -0.362,
      sixteenth: -0.471,
      'thirty-second': -0.579,
      'sixty-fourth': -0.688,
    };
    for (const [base, leftU] of Object.entries(recordedLeftU)) {
      const ink = sampledInk(
        restGlyphPath(
          { base, dots: 0, triplet: false } as NoteDuration,
          cx,
          cy,
          unit,
        ),
      );
      const minXU = (Math.min(...ink.map((p) => p.x)) - cx) / unit;
      expect(minXU, `${base}: left ink off the onset anchor`).toBeCloseTo(
        leftU,
        2,
      );
    }
  });

  it('eighth: ONE ball-hook flows into a single long straight diagonal', () => {
    const path = restGlyphPath(EIGHTH, cx, cy, unit);
    // One contour: the reference's top hook chains onto the diagonal
    // (one stroke, one sharp taper tip).
    expect(subpaths(path)).toBe(1);
    // Exactly one ball: one rim arc at the recorded radius…
    const rimRadii = (path.match(/A ([\d.]+) /g) ?? []).map((s) =>
      Number(s.match(/([\d.]+)/)?.[1]),
    );
    expect(rimRadii).toHaveLength(1);
    expect(rimRadii[0]).toBeCloseTo(unit * m.hookBallRadiusU, 2);
    // …and no ink anywhere near the would-be second ball center (the
    // v3 stacked-hook ghost must not linger). Window RE-RECORDED for
    // v5: 0.25u — at 0.7× ball 0's own rim sits 5.3px from the
    // hypothetical ball-1 center (pitch 8.7px − rim 3.4px), inside a
    // 0.35u window; a real second ball's rim would still land inside
    // 0.25u (5px), so the pin keeps its KIND.
    const c2 = ballCenterU(1);
    const near = sampledInk(path).filter(
      (p) =>
        Math.hypot(p.x - (cx + c2.x * unit), p.y - (cy + c2.y * unit)) <
        unit * 0.25,
    );
    expect(near).toHaveLength(0);
    // Dominant straight run: the diagonal's two taper edges —
    // exactly two runs ≥ 1.4u (post-scale: 2.055u and 1.541u — the
    // v4 2.4u floor scaled with the family), the longest ≥ 2.0u and
    // within 8° of the recorded diagonal direction (the reference's
    // long lean).
    const runs = straightRunsInU(path);
    expect(runs.filter((r) => r.lenU >= 1.4)).toHaveLength(2);
    const top = runs.reduce((a, b) => (b.lenU > a.lenU ? b : a));
    expect(top.lenU).toBeGreaterThan(2.0);
    const cosAngle = Math.abs(
      top.dir[0] * m.hookDiagDirXU + top.dir[1] * m.hookDiagDirYU,
    );
    expect((Math.acos(Math.min(1, cosAngle)) * 180) / Math.PI).toBeLessThan(8);
  });

  it('sixteenth+ stack two/three/four ball-hooks on the same diagonal', () => {
    const stack: [NoteDuration, number][] = [
      [SIXTEENTH, 2],
      [THIRTY_SECOND, 3],
      [sixtyFourth, 4],
    ];
    for (const [duration, hookCount] of stack) {
      const path = restGlyphPath(duration, cx, cy, unit);
      // Contour count == hook count: the top hook chains onto the
      // diagonal, every further hook adds one ball+tail contour
      // (monotonic 1/2/3/4 across eighth→64th, the v3 pin's numbers
      // kept with v4 semantics).
      expect(subpaths(path), `${duration.base}: contour count`).toBe(hookCount);
      // One rim arc per hook — every ball present…
      expect(countCmd(path, 'A'), `${duration.base}: ball rim count`).toBe(
        hookCount,
      );
      // …and every ball's west belly reaches the rim (the blob is
      // ink, not a ghost center).
      const ink = sampledInk(path);
      for (let k = 0; k < hookCount; k += 1) {
        const c = ballCenterU(k);
        const westOfBall = ink
          .filter((p) => Math.abs(p.y - (cy + c.y * unit)) < unit * 0.3)
          .map((p) => p.x);
        expect(
          Math.min(...westOfBall) < cx + (c.x - 0.8 * m.hookBallRadiusU) * unit,
          `${duration.base}: ball ${k} west belly`,
        ).toBe(true);
      }
    }
    // The SAME diagonal at every hook count: hooks stack ALONG it,
    // not above it — the taper tip is the top ink everywhere.
    const tops = [EIGHTH, SIXTEENTH, THIRTY_SECOND, sixtyFourth].map(
      (duration) =>
        Math.min(
          ...sampledInk(restGlyphPath(duration, cx, cy, unit)).map((p) => p.y),
        ),
    );
    expect(new Set(tops.map((t) => t.toFixed(2))).size).toBe(1);
  });

  it('the family tops stay inside the default staff band (v5 keeps the v3 64th corner closed with margin to spare)', () => {
    // RECORDED REACHES (v5 post-scale): the hook family's top ink is
    // the taper tip at −1.111u (the diagonal's top vertex + tip
    // extension, ×0.7) and the quarter's is the zigzag cap at
    // −0.912u — the default 6-line staff band (±2.5u around centerY)
    // holds EVERY duration with ≥1.3u (26px at unit 20) of margin:
    // the v4 ≥0.9u margin only GROWS at the smaller scale, and the v3
    // 64th corner (hooks stacked above a short body, −2.545u
    // analytic) stays closed — v5 hooks ride the diagonal's upper
    // portion instead.
    const bandHalfU = 2.5;
    const topU = (duration: NoteDuration): number =>
      (Math.min(
        ...sampledInk(restGlyphPath(duration, cx, cy, unit)).map((p) => p.y),
      ) -
        cy) /
      unit;
    expect(topU({ base: 'eighth', dots: 0, triplet: false })).toBeCloseTo(
      -1.111,
      2,
    );
    expect(topU(QUARTER)).toBeCloseTo(-0.912, 2);
    for (const duration of [
      QUARTER,
      EIGHTH,
      SIXTEENTH,
      THIRTY_SECOND,
      sixtyFourth,
    ]) {
      expect(
        topU(duration),
        `${duration.base}: top ink inside the staff band`,
      ).toBeGreaterThan(-bandHalfU);
    }
  });

  it('dot offsets clear the recorded right ink at every duration', () => {
    // The dot ride (renderer dotCircles) anchors at onset + this
    // offset: it must clear the bar AND every silhouette's right ink
    // (sampled truth). V4 reaches are recorded per family — hooks
    // stack along the diagonal now, so the hook family's right ink
    // is its taper tip + shoulder and no longer grows with hook
    // count (the v3 rightward cascade is gone with the v3 hooks).
    const offset = (base: NoteDuration['base']): number =>
      restGlyphDotOffsetU({ base, dots: 0, triplet: false });
    const rightInkU = (base: NoteDuration['base']): number =>
      Math.max(
        ...sampledInk(
          restGlyphPath(
            { base, dots: 0, triplet: false } as NoteDuration,
            cx,
            cy,
            unit,
          ),
        ).map((p) => (p.x - cx) / unit),
      );
    expect(offset('whole')).toBeGreaterThan(m.barWidthU / 2);
    expect(offset('half')).toBe(offset('whole'));
    for (const base of [
      'quarter',
      'eighth',
      'sixteenth',
      'thirty-second',
      'sixty-fourth',
    ] as const) {
      expect(
        offset(base) - m.dotGapU > rightInkU(base),
        `${base}: dot offset must clear the right ink`,
      ).toBe(true);
    }
    // The quarter's zigzag shoulder outruns the hook family's tip:
    // its recorded offset stays the family's widest.
    expect(offset('quarter')).toBeGreaterThan(offset('eighth'));
  });

  it('sixteenth+ contour count maps to the hook stack (monotonic)', () => {
    expect(subpaths(restGlyphPath(QUARTER, cx, cy, unit))).toBe(2);
    expect(subpaths(restGlyphPath(EIGHTH, cx, cy, unit))).toBe(1);
    expect(subpaths(restGlyphPath(SIXTEENTH, cx, cy, unit))).toBe(2);
    expect(subpaths(restGlyphPath(THIRTY_SECOND, cx, cy, unit))).toBe(3);
    expect(subpaths(restGlyphPath(sixtyFourth, cx, cy, unit))).toBe(4);
    // Duration distinction: each finer base grows the stack.
    const sixteenth = restGlyphPath(SIXTEENTH, cx, cy, unit);
    const thirtySecond = restGlyphPath(THIRTY_SECOND, cx, cy, unit);
    const sixtyFourthPath = restGlyphPath(sixtyFourth, cx, cy, unit);
    expect(sixteenth).not.toBe(thirtySecond);
    expect(thirtySecond).not.toBe(sixtyFourthPath);
  });

  it('dotted and triplet durations share the base glyph (renderer-owned markers)', () => {
    expect(restGlyphPath(DOTTED_QUARTER, cx, cy, unit)).toBe(
      restGlyphPath(QUARTER, cx, cy, unit),
    );
    expect(restGlyphPath(TRIPLET_QUARTER, cx, cy, unit)).toBe(
      restGlyphPath(QUARTER, cx, cy, unit),
    );
  });
});
describe('brushArrowPath — FR-12.6.8 brush/strum up-arrow', () => {
  // Owner oracle: "the brush should be a straight arrow going
  // straight up rather than the squiggly line." The shaft sits ON the
  // axis and its endpoints ARE the span the layout pins; the open V
  // head hangs BELOW the tip so the y-extent stays the span.

  it('shaft is straight on the axis, tip at the top endpoint', () => {
    const path = brushArrowPath(100, 40, 100);
    expect(path.startsWith('M 100 100 L 100 40')).toBe(true);
    // The tip is the topmost point of the whole path:
    expect(Math.min(...path.match(/-?\d+(\.\d+)?/g)!.map(Number))).toBe(40);
  });

  it('head is an open V of the recorded size, wings below the tip', () => {
    const path = brushArrowPath(100, 40, 100);
    const hl = BRUSH_ARROW_HEAD_LENGTH_PX;
    const hw = BRUSH_ARROW_HEAD_WIDTH_PX;
    expect(
      path.includes(
        `M ${100 - hw} ${40 + hl} L 100 40 L ${100 + hw} ${40 + hl}`,
      ),
    ).toBe(true);
  });

  it('every vertex sits on the axis or on the head wings (no squiggle)', () => {
    const path = brushArrowPath(100, 40, 100);
    const xs = path
      .split(/[ML]\s+/)
      .slice(1)
      .map((pair) => Number(pair.split(' ')[0]));
    const axis = 100;
    const wing = BRUSH_ARROW_HEAD_WIDTH_PX;
    for (const x of xs) {
      expect([axis, axis - wing, axis + wing]).toContain(x);
    }
  });

  it('degrades a non-positive span to the shaft alone (no head)', () => {
    const path = brushArrowPath(0, 60, 60);
    expect(path).toBe('M 0 60 L 0 60');
  });
});

describe('rest glyph degeneracy — the v1 spike fix is pinned (review round)', () => {
  it('no consecutive duplicate points and no degenerate cubic controls on any base', () => {
    // The claim that took the band engine to build: v1's offset
    // polyline produced spike-prone kinks/degenerate segments; v2's
    // fillets must never collapse. Scan every coordinate pair of
    // every emitted path across the whole family — including the v3
    // slant bodies and their hook stacks (the '32nd'/'64th' literals
    // this pin used to carry were NOT DurationBase values: indexOf
    // returned −1 and the scan silently re-scanned the quarter four
    // times; real bases now bite the new geometry).
    const pairs: number[][] = [];
    for (const base of [
      'whole',
      'half',
      'quarter',
      'eighth',
      'sixteenth',
      'thirty-second',
      'sixty-fourth',
    ] as const) {
      const duration = { base, dots: 0, triplet: false } as NoteDuration;
      const path = restGlyphPath(duration, 100, 100, 16);
      const nums = (path.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
      for (let i = 0; i + 1 < nums.length; i += 2) {
        pairs.push([nums[i], nums[i + 1]]);
      }
      // Command-aware degenerate cubic scan: C controls equal to each
      // other or to their on-curve endpoints collapse the fillet.
      const cubs = path.match(/C[^ACLMZ]*/g) ?? [];
      for (const cub of cubs) {
        const n = (cub.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
        expect(n).toHaveLength(6);
        const [x1, y1, x2, y2, x, y] = n;
        const dist = (ax: number, ay: number, bx: number, by: number) =>
          Math.hypot(ax - bx, ay - by);
        expect(dist(x1, y1, x2, y2)).toBeGreaterThan(0.5);
        expect(dist(x2, y2, x, y)).toBeGreaterThan(0.5);
      }
    }
    expect(pairs.length).toBeGreaterThan(0);
  });

  it('arc commands carry a positive radius and distinct endpoints (ball rims + bar corners)', () => {
    // V4 DEGENERACY EXTENSION: the ball-hooks are circles/arcs — the
    // C scan above cannot see them. Every A command across the family
    // (ball rim arcs + the bars' corner arcs) must carry a positive
    // radius (rx == ry > 0) and endpoints that are not the current
    // point (a zero-chord arc collapses the rim).
    for (const base of [
      'whole',
      'half',
      'quarter',
      'eighth',
      'sixteenth',
      'thirty-second',
      'sixty-fourth',
    ] as const) {
      const path = restGlyphPath(
        { base, dots: 0, triplet: false } as NoteDuration,
        100,
        100,
        16,
      );
      const tokens = path.match(/[MLACZ]|-?\d*\.?\d+/g) ?? [];
      let i = 0;
      let cursor = { x: 0, y: 0 };
      const take = (n: number): number[] => tokens.slice(i, i + n).map(Number);
      while (i < tokens.length) {
        const cmd = tokens[i++];
        const count = cmd === 'C' ? 6 : cmd === 'A' ? 7 : cmd === 'Z' ? 0 : 2;
        const nums = take(count);
        i += count;
        if (cmd === 'A') {
          expect(nums[0], `${base}: arc rx positive`).toBeGreaterThan(0);
          expect(nums[1], `${base}: arc ry == rx`).toBe(nums[0]);
          expect(nums[2], `${base}: arc rotation`).toBe(0);
          const end = { x: nums[5], y: nums[6] };
          expect(
            Math.hypot(end.x - cursor.x, end.y - cursor.y),
            `${base}: zero-chord arc`,
          ).toBeGreaterThan(0.5);
        }
        if (count >= 2) {
          cursor = { x: nums[count - 2], y: nums[count - 1] };
        }
      }
    }
  });

  it('no zero-length segment anywhere in the family (segment-aware scan)', () => {
    for (const base of [
      'whole',
      'half',
      'quarter',
      'eighth',
      'sixteenth',
      'thirty-second',
      'sixty-fourth',
    ] as const) {
      const path = restGlyphPath(
        { base, dots: 0, triplet: false } as NoteDuration,
        100,
        100,
        16,
      );
      // Split on command letters; within each command's coordinate
      // list, consecutive identical pairs are zero-length segments.
      const commands = path.split(/(?=[ACLMZ])/g);
      for (const cmd of commands) {
        const nums = (cmd.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
        for (let i = 0; i + 3 < nums.length; i += 2) {
          const same = nums[i] === nums[i + 2] && nums[i + 1] === nums[i + 3];
          // A→arc commands may legitimately start where they end only
          // for a full circle (radius>0 prevents it); C/L segments
          // must never collapse.
          if (cmd.startsWith('A')) continue;
          expect(same, `${base}: zero-length segment in ${cmd}`).toBe(false);
        }
      }
    }
  });
});
