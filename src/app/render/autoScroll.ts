/**
 * Playhead auto-scroll (P4 follow-up; owner: "the playhead line works
 * but the canvas doesn't follow it").
 *
 * PURE geometry: given the playhead's content-pixel box (the ticking
 * x plus the current system's staff band) and the scroller's viewport
 * state, resolve the scroll offsets that keep the playhead inside a
 * lead-margin window — or null when it is already inside, so the
 * user's manual scrolling during playback is never fought.
 *
 * WHY IT LIVES IN render/ (same seam judgment as playheadMapping.ts):
 * the input is geometry (content px — the renderer's native language)
 * and the output is geometry (scroll px); the playback lane stays
 * pure audio. The overlay (PlayheadOverlay.tsx) owns the DOM side:
 * it converts the playhead geometry into scroller-content px and
 * ASSIGNS the returned offsets.
 *
 * WHY THE OVERLAY APPLIES IT INSTANTLY PER FRAME (not smooth
 * behavior): `scroll-behavior: smooth` (or scrollTo({behavior:
 * 'smooth'})) restarted on every animation frame fights the previous
 * animation — the viewport lags the ticking playhead and jitters
 * while each new target re-targets the in-flight scroll. Instant
 * assignment follows the playhead 1:1, which is the whole point of a
 * lead margin: the line never reaches the edge.
 *
 * CONTRACT:
 *  - All positions are CONTENT px: the playhead box measured from the
 *    scroller's scrollable-content origin (the overlay composes
 *    wrapper offset in content + the score svg's origin + the
 *    mapping's content geometry × zoom). The viewport is the
 *    scroller's own box (scroll offsets + client size).
 *  - The margin window is the viewport inset by the lead margin on
 *    each edge: [scrollLeft + margin, scrollLeft + clientWidth −
 *    margin] horizontally; the staff band is checked against
 *    [scrollTop + margin, scrollTop + clientHeight − margin].
 *  - x outside the window → the target scrollLeft anchors x at the
 *    margin on the edge it left through (the line stops that many px
 *    short of the edge instead of hitting it).
 *  - Vertical, in order: if the band FITS the usable window
 *    (y1 − y0 ≤ clientHeight − 2×margin), the TOP edge rule fires
 *    first and the BOTTOM edge rule only when the top rule did not —
 *    for a fitting band they are mutually exclusive (both firing
 *    would demand y1 − y0 > clientHeight − 2×margin, a contradiction;
 *    pinned in autoScroll.test.ts). A band TALLER than the usable
 *    window cannot fit, so only y0 is anchored: chasing y1 would
 *    ping-pong the viewport between two targets every frame.
 *  - A system jump falls out: the new band's y0 lands outside the
 *    window and the target scrolls to it.
 *  - null = already inside: no scroll write. Also null for a
 *    non-finite input, a zero-sized viewport (the print path sets
 *    .canvas-zone display:none — a hidden scroller has no window to
 *    protect), or a viewport too small to host the margin window
 *    (client size ≤ 2×margin — the inverted-edge window would
 *    ping-pong the viewport between two targets every frame).
 *  - Targets are NOT clamped: the platform clamps scrollLeft/
 *    scrollTop assignment to the scrollable range (a negative target
 *    lands at 0 — the playhead stays visible either way). Keeping
 *    the math unclamped keeps the helper pure and testable.
 *  - The 32px lead margin exceeds the sticky ruler's 20px lid, so a
 *    vertically anchored band clears the ruler while the score
 *    scrolls beneath it.
 */

/** Lead margin (px): how far short of the viewport edge the playhead
 *  is kept — the scroll starts BEFORE the line would reach the edge.
 *  Judgment call: ~32px ≈ one-and-a-half measure indicators — early
 *  enough that the follow never looks reactive, small enough that the
 *  viewport still shows music ahead of the line. */
export const AUTO_SCROLL_LEAD_MARGIN_PX = 32;

/** The playhead box in scroller-CONTENT px: the ticking x (the line
 *  left edge) plus the current system's staff band top/bottom. */
export interface AutoScrollPlayheadGeometry {
  readonly x: number;
  readonly y0: number;
  readonly y1: number;
}

/** The scroller's viewport state (live DOM reads — the overlay
 *  samples them every frame). */
export interface AutoScrollViewportState {
  readonly scrollLeft: number;
  readonly scrollTop: number;
  readonly clientWidth: number;
  readonly clientHeight: number;
}

/** The desired scroll offsets. Axes that are already inside keep
 *  their CURRENT value (assigning them is a harmless no-op); the
 *  overlay assigns both. */
export interface AutoScrollTarget {
  readonly scrollLeft: number;
  readonly scrollTop: number;
}

/** Resolve the scroll offsets that keep the playhead box inside the
 *  margin window; null when nothing needs to move (or the input
 *  cannot be trusted / the scroller is hidden). See the module doc
 *  for the full contract. */
export function resolveAutoScroll(
  geometry: AutoScrollPlayheadGeometry,
  viewport: AutoScrollViewportState,
  marginPx: number = AUTO_SCROLL_LEAD_MARGIN_PX,
): AutoScrollTarget | null {
  const { scrollLeft, scrollTop, clientWidth, clientHeight } = viewport;
  const finite = [
    geometry.x,
    geometry.y0,
    geometry.y1,
    scrollLeft,
    scrollTop,
    clientWidth,
    clientHeight,
  ];
  if (!finite.every(Number.isFinite)) {
    return null;
  }
  if (clientWidth <= 0 || clientHeight <= 0) {
    // Hidden scroller (the print path) — no viewport to protect.
    return null;
  }

  let nextScrollLeft = scrollLeft;
  let nextScrollTop = scrollTop;
  let moved = false;

  // A viewport too small to host the margin window (the margins
  // overlap edge to edge) cannot protect one: the axis is skipped
  // rather than chased between inverted-edge targets.
  const horizontalWindowUsable = clientWidth > 2 * marginPx;
  const verticalWindowUsable = clientHeight > 2 * marginPx;

  // Horizontal: the ticking x against the left/right margin window.
  if (horizontalWindowUsable) {
    const windowLeft = scrollLeft + marginPx;
    const windowRight = scrollLeft + clientWidth - marginPx;
    if (geometry.x < windowLeft) {
      nextScrollLeft = geometry.x - marginPx;
      moved = true;
    } else if (geometry.x > windowRight) {
      nextScrollLeft = geometry.x - (clientWidth - marginPx);
      moved = true;
    }
  }

  // Vertical: the staff band against the top/bottom margin window.
  if (verticalWindowUsable) {
    const usableHeight = clientHeight - 2 * marginPx;
    const bandFits = geometry.y1 - geometry.y0 <= usableHeight;
    const bandTop = scrollTop + marginPx;
    const bandBottom = scrollTop + clientHeight - marginPx;
    if (geometry.y0 < bandTop) {
      // Band top above the window → anchor it at the margin.
      nextScrollTop = geometry.y0 - marginPx;
      moved = true;
    } else if (bandFits) {
      if (geometry.y1 > bandBottom) {
        // Band bottom below the window → anchor it at the margin.
        nextScrollTop = geometry.y1 - (clientHeight - marginPx);
        moved = true;
      }
    } else if (geometry.y0 > bandBottom) {
      // Tall band (cannot fit): chase y0 only — it left through the
      // bottom (a system jump below the fold). Anchoring y1 instead
      // would ping-pong the viewport every frame.
      nextScrollTop = geometry.y0 - (clientHeight - marginPx);
      moved = true;
    }
  }

  return moved
    ? { scrollLeft: nextScrollLeft, scrollTop: nextScrollTop }
    : null;
}
