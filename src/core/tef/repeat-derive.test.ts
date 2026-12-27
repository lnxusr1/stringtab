/**
 * Unit pins for the conservative 0xb7 repeat-derivation rule
 * (repeat-derive.ts). CI-safe: the rule is pure — no fixture needed.
 * The end-to-end import proof (alices_waltz.tef) lives in
 * import-repeats.test.ts, gated on the local-only fixture.
 */
import { describe, expect, it } from 'vitest';
import {
  deriveRepeatMarkers,
  repeatComponentsFromExtras,
  type RepeatComponent,
} from './repeat-derive';

const c = (measure: number, position = 0): RepeatComponent => ({
  measure,
  position,
});

describe('deriveRepeatMarkers (conservative 0xb7 rule)', () => {
  it('derives the owner-verified alices pattern (start + same-measure pair)', () => {
    // alices_waltz.tef: m0 p0 (start), m15 p0 + m15 p11 (the pair),
    // m16 p0 (second ending), m40 p11 (unattributed leftover).
    const markers = deriveRepeatMarkers([
      c(0),
      c(15, 0),
      c(15, 11),
      c(16),
      c(40, 11),
    ]);
    expect(markers).toEqual([
      { measureIndex: 0, kind: 'start' },
      { measureIndex: 15, kind: 'end' },
    ]);
  });

  it('derives nothing from singleton components (WhenTheRoll posture)', () => {
    expect(deriveRepeatMarkers([c(2), c(18), c(34, 14)])).toBeNull();
  });

  it('derives nothing from fewer than two components', () => {
    expect(deriveRepeatMarkers([])).toBeNull();
    expect(deriveRepeatMarkers([c(4)])).toBeNull();
  });

  it('ignores a pair AT the start measure (the end must follow it)', () => {
    expect(deriveRepeatMarkers([c(0, 0), c(0, 11), c(8)])).toBeNull();
  });

  it('takes the FIRST pair strictly after the start', () => {
    const markers = deriveRepeatMarkers([
      c(1),
      c(4, 0),
      c(4, 5),
      c(9, 0),
      c(9, 5),
    ]);
    expect(markers).toEqual([
      { measureIndex: 1, kind: 'start' },
      { measureIndex: 4, kind: 'end' },
    ]);
  });

  it('orders by (measure, position) regardless of stream order', () => {
    const shuffled = [c(15, 11), c(0), c(16), c(15, 0)];
    expect(deriveRepeatMarkers(shuffled)).toEqual([
      { measureIndex: 0, kind: 'start' },
      { measureIndex: 15, kind: 'end' },
    ]);
  });
});

describe('repeatComponentsFromExtras', () => {
  it('collects only 0xb7 components with a numeric measure', () => {
    const components = repeatComponentsFromExtras([
      { kind: 'v3-ending', detail: { type: '0xb7', measure: 15, position: 11 } },
      { kind: 'v3-ending', detail: { type: '0xb7', measure: 16, position: 0 } },
      { kind: 'v3-page-header-1', detail: { measure: 3 } },
      { kind: 'v3-ending', detail: {} },
    ]);
    expect(components).toEqual([
      { measure: 15, position: 11 },
      { measure: 16, position: 0 },
    ]);
  });

  it('defaults a missing position to 0', () => {
    expect(
      repeatComponentsFromExtras([
        { kind: 'v3-ending', detail: { measure: 2 } },
      ]),
    ).toEqual([{ measure: 2, position: 0 }]);
  });
});