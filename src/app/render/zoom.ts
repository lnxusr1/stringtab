/**
 * Zoom strategy (P1.5; FR-3.4.3 "zoom without reflow bugs", 06 P1.5).
 *
 * DECISION (documented per task): scale transform, NOT re-layout.
 * The layout engine computes geometry ONCE at the base scale; zoom
 * scales the finished SVG via a fixed viewBox + scaled width/height
 * attributes. Consequences:
 *  - line-breaking, snap math and ruler ticks can NEVER change under
 *    zoom — the reflow bug class FR-3.4.3 forbids is structurally
 *    impossible, not just unlikely;
 *  - zoom is O(1) (no layout recomputation) and pixel-crisp (SVG
 *    vector scaling);
 *  - the cost: text scales with the score (FR-3.4.3 explicitly allows
 *    "font/scale" zoom — this IS font/scale zoom).
 * A re-layout strategy would re-run line-breaking at the new width,
 * making every zoom step a reflow event — the exact bug the spec
 * names. Revisit only if P1.9's stress test shows SVG scaling is too
 * slow (it won't: scaling is compositor work).
 */

export interface ZoomedSize {
  readonly width: number;
  readonly height: number;
  readonly viewBox: string;
}

/**
 * Compute the scaled SVG dimensions + viewBox for a layout.
 *
 * @throws RangeError on a non-positive zoom factor.
 */
export function computeZoomedSize(
  layout: { readonly width: number; readonly height: number },
  zoom: number,
): ZoomedSize {
  if (!Number.isFinite(zoom) || zoom <= 0) {
    throw new RangeError(`computeZoomedSize: zoom must be > 0, got ${zoom}`);
  }
  return {
    width: layout.width * zoom,
    height: layout.height * zoom,
    viewBox: `0 0 ${layout.width} ${layout.height}`,
  };
}
