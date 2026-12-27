/**
 * Ruler strip geometry (P1.4; FR-12.4.2).
 *
 * The ruler is a continuous tick strip above the score: beat ticks,
 * subdivision (eighth-level) ticks and slot (finest) ticks — ticks
 * only, no beat numbers (FR-12.4.2 pins "ticks only"; the mockup's
 * beat numbers are illustrative chrome). Ticks are aligned to the slot
 * grid and RE-FLOW with system breaks: the strip is re-derived from
 * the placed measures at every width, so breaks and ticks can never
 * disagree. Owner reviews settled two conventions: the strip rides
 * the OPENING system only (a repeat above every wrapped system read
 * as a duplicated ruler), and ticks mark slot STARTS — the closing
 * edge of a measure belongs to the next bar line, not to the strip.
 */

import type { SlotGrid } from './grid';
import type { RulerTick, RulerTickLevel } from './types';

function tickLevelForSlot(slot: number, grid: SlotGrid): RulerTickLevel {
  if (slot % grid.slotsPerBeat === 0) {
    return 'beat';
  }
  if (grid.subdivisionSlots > 0 && slot % grid.subdivisionSlots === 0) {
    return 'subdivision';
  }
  return 'slot';
}

/**
 * Compute one measure's ruler tick strip: ticks at slot STARTS
 * 0..lastSlot (the caller passes the content span minus one — the
 * closing edge belongs to the next bar line, not to the strip).
 * Tick levels come from the measure's grid: beat / subdivision /
 * slot.
 */
export function computeMeasureRulerTicks(
  measureX: number,
  slotWidthPx: number,
  grid: SlotGrid,
  lastSlot: number,
): readonly RulerTick[] {
  const ticks: RulerTick[] = [];
  for (let slot = 0; slot <= lastSlot; slot += 1) {
    ticks.push({
      x: measureX + slot * slotWidthPx,
      level: tickLevelForSlot(slot, grid),
    });
  }
  return ticks;
}

/**
 * Merge per-measure tick runs into one system ruler strip. Adjacent
 * measures share a boundary (measure k's right edge = measure k+1's
 * slot 0); the shared x is kept once at the COARSER level (a boundary
 * is always a beat tick, so the merge simply drops the duplicate).
 */
export function mergeSystemRulerTicks(
  perMeasureTicks: readonly (readonly RulerTick[])[],
): readonly RulerTick[] {
  const merged: RulerTick[] = [];
  for (const run of perMeasureTicks) {
    for (const tick of run) {
      const previous = merged[merged.length - 1];
      if (previous !== undefined && previous.x === tick.x) {
        // Same boundary: keep the coarser level (beat > subdivision > slot).
        const rank: Record<RulerTickLevel, number> = {
          beat: 2,
          subdivision: 1,
          slot: 0,
        };
        if (rank[tick.level] > rank[previous.level]) {
          merged[merged.length - 1] = tick;
        }
        continue;
      }
      merged.push(tick);
    }
  }
  return merged;
}
