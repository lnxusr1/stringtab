/**
 * Measure→system line-breaking (P1.4; FR-3.4.1 "system breaks at
 * readable width", FR-12.4.2 reflow).
 *
 * Model: measures are ATOMIC — a measure never splits across systems
 * (tab convention; 05 does not pin intra-measure breaking, and P1 has
 * no measure auto-fill to reflow anyway — FR-3.2.3). Packing is
 * greedy: fill each system up to `maxWidthPx`, then break.
 *
 * Stretch: within a system, measures scale proportionally to their
 * natural widths to fill the available width (tab convention: systems
 * are justified), capped at MAX_MEASURE_STRETCH_FACTOR so a sparse
 * last system doesn't balloon. When the cap binds, the system is
 * left-aligned (ragged right) — documented judgment call.
 */

/**
 * Greedily pack measure indices into systems.
 *
 * @param naturalWidths Per-measure natural widths (px, base scale).
 * @param maxWidthPx Available width per system (header excluded).
 * @returns One entry per system: the measure indices it carries, in
 *   order. Every measure appears exactly once; a system never holds
 *   zero measures.
 *
 * A single measure wider than `maxWidthPx` gets a system to itself;
 * its stretch factor then computes below 1 and the measure shrinks to
 * fit the width (deterministic, no content dropped — the renderer
 * never has to clip).
 */
export function breakMeasuresIntoSystems(
  naturalWidths: readonly number[],
  maxWidthPx: number,
): readonly (readonly number[])[] {
  if (maxWidthPx <= 0) {
    throw new RangeError(
      `breakMeasuresIntoSystems: maxWidthPx must be positive, got ${maxWidthPx}`,
    );
  }
  const systems: number[][] = [];
  let current: number[] = [];
  let currentWidth = 0;

  for (const [measureIndex, width] of naturalWidths.entries()) {
    if (width <= 0) {
      throw new RangeError(
        `breakMeasuresIntoSystems: measure ${measureIndex} has non-positive width ${width}`,
      );
    }
    const exceedsAlone = width > maxWidthPx;
    if (
      current.length > 0 &&
      (exceedsAlone || currentWidth + width > maxWidthPx)
    ) {
      systems.push(current);
      current = [];
      currentWidth = 0;
    }
    current.push(measureIndex);
    currentWidth += width;
  }
  if (current.length > 0) {
    systems.push(current);
  }
  return systems;
}
