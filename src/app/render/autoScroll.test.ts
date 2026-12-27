/**
 * Auto-scroll helper pins (P4 follow-up) — the pure geometry that
 * keeps the playhead inside the canvas scroller's lead-margin window.
 *
 * The DOM side (the rAF loop, the scroller lookup) is pinned e2e
 * (tests/e2e/playhead-autoscroll.spec.ts); these pins own the MATH
 * contract: left/right edges, both vertical edges, the no-op inside,
 * the margin behavior, and the degenerate inputs (hidden scroller —
 * the print path — and non-finite state).
 */

import { describe, expect, it } from 'vitest';
import {
  AUTO_SCROLL_LEAD_MARGIN_PX,
  resolveAutoScroll,
  type AutoScrollViewportState,
} from './autoScroll';

/** The default lead margin (px) — the overlay passes it explicitly. */
const MARGIN = AUTO_SCROLL_LEAD_MARGIN_PX;

function viewport(
  overrides: Partial<AutoScrollViewportState> = {},
): AutoScrollViewportState {
  return {
    scrollLeft: 0,
    scrollTop: 0,
    clientWidth: 400,
    clientHeight: 300,
    ...overrides,
  };
}

describe('resolveAutoScroll — the lead margin constant', () => {
  it('is the documented ~32px lead', () => {
    // GIVEN the exported constant,
    // THEN it is the documented value (the scroll starts BEFORE the
    // line reaches the edge — the overlay passes it explicitly):
    expect(AUTO_SCROLL_LEAD_MARGIN_PX).toBe(32);
  });
});

describe('resolveAutoScroll — horizontal', () => {
  it('returns null while the playhead x is inside the margin window', () => {
    // GIVEN a viewport [0, 400) with margin 32 → window [32, 368],
    // and a playhead comfortably inside:
    const box = { x: 200, y0: 100, y1: 180 };

    // WHEN the helper resolves,
    // THEN nothing moves (the user's position is respected):
    expect(resolveAutoScroll(box, viewport())).toBeNull();
  });

  it('treats the window edges as inside (inclusive boundaries)', () => {
    // GIVEN a playhead exactly ON each window edge (x = 32 left,
    // x = 368 right) with the band inside:
    const leftEdge = { x: MARGIN, y0: 100, y1: 180 };
    const rightEdge = { x: 400 - MARGIN, y0: 100, y1: 180 };

    // WHEN the helper resolves,
    // THEN neither edge triggers a scroll (the window is inclusive —
    // the line scrolls only once it leaves the margin strip):
    expect(resolveAutoScroll(leftEdge, viewport())).toBeNull();
    expect(resolveAutoScroll(rightEdge, viewport())).toBeNull();
  });

  it('anchors the playhead at the margin when it leaves the LEFT edge', () => {
    // GIVEN a playhead at content x = 50 with the window at [32, 368]
    // (x is inside the window here — the trigger comes from a scroll
    // that pushed the window past the line):
    const scrolled = resolveAutoScroll(
      { x: 50, y0: 100, y1: 180 },
      viewport({ scrollLeft: 40 }),
    );

    // THEN the window is now [72, 408] — x = 50 is outside — and the
    // target anchors x at the margin: 50 − 32 = 18:
    expect(scrolled).toEqual({ scrollLeft: 18, scrollTop: 0 });

    // AND a playhead left of the content origin degrades to a
    // negative target — the PLATFORM clamps the assignment (the pure
    // helper stays unclamped):
    expect(resolveAutoScroll({ x: 10, y0: 100, y1: 180 }, viewport())).toEqual({
      scrollLeft: 10 - MARGIN,
      scrollTop: 0,
    });
  });

  it('anchors the playhead at the margin when it leaves the RIGHT edge', () => {
    // GIVEN a playhead at content x = 500 (window [32, 368] at
    // scrollLeft 0):
    const target = resolveAutoScroll({ x: 500, y0: 100, y1: 180 }, viewport());

    // THEN the target places the line at clientWidth − margin from
    // the viewport's left edge: 500 − 368 = 132 — and the NEW window
    // [164, 532] contains x (the anchor is stable, not a chase):
    expect(target).toEqual({ scrollLeft: 132, scrollTop: 0 });
    expect(
      resolveAutoScroll(
        { x: 500, y0: 100, y1: 180 },
        viewport({ scrollLeft: 132 }),
      ),
    ).toBeNull();
  });
});

describe('resolveAutoScroll — vertical', () => {
  it('anchors the band top when the staff band leaves the TOP edge', () => {
    // GIVEN a band [50, 150] (fits the usable window: 100 ≤ 300 − 64)
    // scrolled down so the window top passed the band top:
    const target = resolveAutoScroll(
      { x: 200, y0: 50, y1: 150 },
      viewport({ scrollTop: 40 }),
    );

    // THEN the window [72, 308] left the band top (50) behind — the
    // target anchors y0 at the margin: 50 − 32 = 18:
    expect(target).toEqual({ scrollLeft: 0, scrollTop: 18 });
  });

  it('anchors the band bottom when the staff band leaves the BOTTOM edge', () => {
    // GIVEN a band [320, 400] below the window [32, 268] at scrollTop
    // 0 (a system jump landed the band under the fold):
    const target = resolveAutoScroll({ x: 200, y0: 320, y1: 400 }, viewport());

    // THEN the target places the band bottom at clientHeight −
    // margin from the viewport top: 400 − 268 = 132 — and the whole
    // band [320, 400] fits the NEW window [164, 432]:
    expect(target).toEqual({ scrollLeft: 0, scrollTop: 132 });
    expect(
      resolveAutoScroll(
        { x: 200, y0: 320, y1: 400 },
        viewport({ scrollTop: 132 }),
      ),
    ).toBeNull();
  });

  it('never fights both vertical edges at once for a fitting band', () => {
    // GIVEN a band that fits the usable window (y1 − y0 ≤ 236):
    const band = { x: 200, y0: 100, y1: 200 };

    // WHEN the band is inside,
    // THEN nothing moves:
    expect(resolveAutoScroll(band, viewport())).toBeNull();

    // The two edge rules are mutually exclusive for a FITTING band:
    // both firing would demand y1 − y0 > 268 − 32 = 236 — a
    // contradiction (proved in the module doc). A pathological tall
    // band violating both edges still resolves deterministically —
    // the TOP rule has priority:
    expect(resolveAutoScroll({ x: 200, y0: 10, y1: 400 }, viewport())).toEqual({
      scrollLeft: 0,
      scrollTop: 10 - MARGIN,
    });
  });

  it('chases only the band top for a band taller than the window', () => {
    // GIVEN a 6-string staff band (100px) in a short viewport
    // (clientHeight 100 → usable window 36px): the band can never
    // fit — chasing y1 would ping-pong the viewport:
    const short = viewport({ clientHeight: 100 });

    // WHEN the band top is below the window (a system jump below the
    // fold), the target anchors y0 at clientHeight − margin:
    expect(resolveAutoScroll({ x: 200, y0: 400, y1: 500 }, short)).toEqual({
      scrollLeft: 0,
      scrollTop: 400 - (100 - MARGIN),
    });

    // AND once anchored, the state is stable (y0 inside the window —
    // no ping-pong on the next frame):
    expect(
      resolveAutoScroll(
        { x: 200, y0: 400, y1: 500 },
        viewport({ clientHeight: 100, scrollTop: 400 - (100 - MARGIN) }),
      ),
    ).toBeNull();
  });

  it('skips a degenerate viewport (too small to host the margin window)', () => {
    // GIVEN viewports at or below 2×margin on an axis (the margins
    // overlap edge to edge — an inverted window would ping-pong the
    // viewport between two targets every frame):
    const degenerateVertical = viewport({ clientHeight: 2 * MARGIN });
    const degenerateHorizontal = viewport({ clientWidth: 2 * MARGIN });

    // THEN the axis is skipped entirely — no scroll, even with the
    // playhead far outside (the one pixel over the floor works):
    expect(
      resolveAutoScroll({ x: 200, y0: 5000, y1: 5100 }, degenerateVertical),
    ).toBeNull();
    expect(
      resolveAutoScroll({ x: 5000, y0: 100, y1: 180 }, degenerateHorizontal),
    ).toBeNull();
    expect(
      resolveAutoScroll(
        { x: 200, y0: 5000, y1: 5100 },
        viewport({ clientHeight: 2 * MARGIN + 1 }),
      ),
    ).not.toBeNull();
  });
});

describe('resolveAutoScroll — axis independence', () => {
  it('moves only the axis that left the window', () => {
    // GIVEN a playhead outside horizontally but vertically inside:
    const target = resolveAutoScroll(
      { x: 500, y0: 100, y1: 180 },
      viewport({ scrollTop: 10 }),
    );

    // THEN the target carries the NEW scrollLeft and the CURRENT
    // scrollTop (assigning it is a harmless no-op):
    expect(target).toEqual({ scrollLeft: 132, scrollTop: 10 });
  });

  it('moves both axes when both leave the window', () => {
    // GIVEN a playhead outside on both axes:
    const target = resolveAutoScroll({ x: 500, y0: 400, y1: 480 }, viewport());

    // THEN both offsets are resolved in one target:
    expect(target).toEqual({ scrollLeft: 132, scrollTop: 480 - 268 });
  });
});

describe('resolveAutoScroll — degenerate inputs', () => {
  it('returns null for a hidden scroller (the print path)', () => {
    // GIVEN a zero-sized viewport (.canvas-zone display:none in
    // print) with a playhead far outside any window,
    // THEN the helper refuses to scroll it (no window to protect):
    expect(
      resolveAutoScroll(
        { x: 5000, y0: 5000, y1: 5100 },
        viewport({ clientWidth: 0, clientHeight: 0 }),
      ),
    ).toBeNull();
    expect(
      resolveAutoScroll(
        { x: 5000, y0: 100, y1: 180 },
        viewport({ clientWidth: 0 }),
      ),
    ).toBeNull();
    expect(
      resolveAutoScroll(
        { x: 200, y0: 5000, y1: 5100 },
        viewport({ clientHeight: 0 }),
      ),
    ).toBeNull();
  });

  it('returns null for non-finite geometry or viewport state', () => {
    // GIVEN NaN/Infinity anywhere in the inputs,
    // THEN the helper refuses rather than writing garbage scrolls:
    expect(
      resolveAutoScroll({ x: Number.NaN, y0: 100, y1: 180 }, viewport()),
    ).toBeNull();
    expect(
      resolveAutoScroll({ x: 200, y0: Number.NaN, y1: 180 }, viewport()),
    ).toBeNull();
    expect(
      resolveAutoScroll(
        { x: 200, y0: 100, y1: Number.POSITIVE_INFINITY },
        viewport(),
      ),
    ).toBeNull();
    expect(
      resolveAutoScroll(
        { x: 5000, y0: 100, y1: 180 },
        viewport({ scrollLeft: Number.NaN }),
      ),
    ).toBeNull();
  });

  it('honors a custom margin (zero margin = the raw window)', () => {
    // GIVEN margin 0 — the window is the full viewport:
    const zero = viewport();

    // THEN x at the very edge is inside, and one pixel past it
    // triggers a raw-edge anchor:
    expect(resolveAutoScroll({ x: 399, y0: 100, y1: 180 }, zero, 0)).toBeNull();
    expect(resolveAutoScroll({ x: 401, y0: 100, y1: 180 }, zero, 0)).toEqual({
      scrollLeft: 1,
      scrollTop: 0,
    });
  });
});
