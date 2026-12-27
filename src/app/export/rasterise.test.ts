/**
 * P5.7 rasteriser pins (06 §P5.7). The DOM pipeline (Image/canvas/
 * toDataURL) is e2e-covered (tests/e2e/pdf-export.spec.ts — vitest
 * runs node, no canvas); what pins HERE is the pure contract the
 * rasteriser rests on: the base64 tail decode and the computed-style
 * inlining walk (the font-carrying mechanism — the isolated SVG
 * document renders the inlined stacks because the page's CSS never
 * reaches it).
 */

import { describe, expect, it } from 'vitest';
import {
  base64ToBytes,
  inlineComputedStyles,
  RASTER_STYLE_PROPERTIES,
  type StyleableElement,
} from './rasterise';

describe('base64ToBytes — the JPEG data-URL tail decode', () => {
  it('decodes to the exact bytes', () => {
    expect(Array.from(base64ToBytes('aGVsbG8='))).toEqual(
      Array.from('hello', (char) => char.charCodeAt(0)),
    );
  });

  it('handles the empty payload', () => {
    expect(base64ToBytes('')).toHaveLength(0);
  });

  it('carries every byte value (the JPEG payloads are binary)', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    const binary = String.fromCharCode(...all);
    const base64 = btoa(binary);
    expect(Array.from(base64ToBytes(base64))).toEqual(Array.from(all));
  });
});

/** A fake element for the inlining walk (the DOM boundary is cast;
 *  the walker only needs childElements + setAttribute). */
interface FakeElement extends StyleableElement {
  readonly attrs: Record<string, string>;
  readonly children: FakeElement[];
}

function fakeElement(children: FakeElement[] = []): FakeElement {
  const attrs: Record<string, string> = {};
  return {
    attrs,
    children,
    childElements: children,
    setAttribute: (name, value) => {
      attrs[name] = value;
    },
  };
}

describe('inlineComputedStyles — the computed-style inlining walk', () => {
  it('applies the paint/font whitelist to source and clone in parallel', () => {
    // GIVEN a source tree (root + one text child) and an empty clone:
    const sourceChild = fakeElement();
    const source = fakeElement([sourceChild]);
    const targetChild = fakeElement();
    const target = fakeElement([targetChild]);
    const styles: Record<string, Record<string, string>> = {
      root: {
        fill: 'none',
        stroke: '#93a1b3',
        'stroke-width': '1px',
        'font-family': 'system-ui, sans-serif',
        'font-size': '',
      },
      child: {
        fill: '#243040',
        'font-family': 'ui-monospace, monospace',
        'font-size': '13px',
        'text-anchor': 'middle',
      },
    };

    // WHEN the walk runs,
    // THEN every non-empty whitelisted property lands on the clone
    // (empty computed values are skipped — nothing to inline):
    inlineComputedStyles(source, target, (el) =>
      el === source ? styles.root : styles.child,
    );
    expect(target.attrs['stroke']).toBe('#93a1b3');
    expect(target.attrs['font-family']).toBe('system-ui, sans-serif');
    expect(target.attrs['font-size']).toBeUndefined();
    expect(targetChild.attrs['fill']).toBe('#243040');
    expect(targetChild.attrs['font-size']).toBe('13px');
    expect(targetChild.attrs['text-anchor']).toBe('middle');
  });

  it('resolves currentColor through the computed color', () => {
    // GIVEN a source painting with currentColor and a computed color:
    const source = fakeElement();
    const target = fakeElement();
    // WHEN the walk runs,
    // THEN fill/stroke carry the RESOLVED color (the isolated
    // document has no page CSS to resolve currentColor for it):
    inlineComputedStyles(source, target, () => ({
      fill: 'currentColor',
      stroke: 'currentColor',
      color: '#243040',
    }));
    expect(target.attrs['fill']).toBe('#243040');
    expect(target.attrs['stroke']).toBe('#243040');
  });

  it('keeps currentColor when no color resolves', () => {
    const source = fakeElement();
    const target = fakeElement();
    inlineComputedStyles(source, target, () => ({ fill: 'currentColor' }));
    expect(target.attrs['fill']).toBe('currentColor');
  });

  it('survives a clone with fewer children (index misalignment)', () => {
    // GIVEN a source with two children and a clone with one:
    const source = fakeElement([fakeElement(), fakeElement()]);
    const target = fakeElement([fakeElement()]);
    // WHEN the walk runs,
    // THEN it does not throw (the missing child is skipped):
    expect(() =>
      inlineComputedStyles(source, target, () => ({ fill: 'red' })),
    ).not.toThrow();
  });

  it('keeps font-family in the whitelist (the font-carrying contract)', () => {
    // The isolated SVG document renders the INLINED stacks — if
    // 'font-family' ever leaves this list, notation text silently
    // falls back to the SVG default font:
    expect(RASTER_STYLE_PROPERTIES).toContain('font-family');
    expect(RASTER_STYLE_PROPERTIES).toContain('dominant-baseline');
    expect(RASTER_STYLE_PROPERTIES).toContain('text-anchor');
  });
});
