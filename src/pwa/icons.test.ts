/**
 * Installable-app icon artifact tests (P2.14 review item 4 — the 06
 * Phase 2 exit criterion "installable on desktop + mobile Safari").
 *
 * Pins the COMMITTED artifacts against the manifest list
 * (src/pwa/icons.ts — the single source of truth vite.config.ts
 * builds the manifest from):
 *  - every manifest icon exists under public/ (the SVG + the 192/512
 *    PNGs + the maskable PNG);
 *  - every PNG carries a valid signature + IHDR dimensions matching
 *    its declared `sizes` (a manifest entry pointing at a 64px file
 *    is an installability lie — desktop installers poll icons at the
 *    declared size);
 *  - the maskable variant exists (the OS adaptive-masking entry);
 *  - the apple-touch-icon exists at 180x180 AND index.html links it
 *    (iOS Safari never fires beforeinstallprompt — the tile icon is
 *    the mobile-Safari half of the exit criterion).
 *
 * The generator itself (tools/icons/generate-png-icons.mjs)
 * self-checks determinism on every run; these tests pin the output
 * that ships.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APPLE_TOUCH_ICON, MANIFEST_ICONS } from './icons';

const PUBLIC_DIR = join(process.cwd(), 'public');
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function readPublic(publicPath: string): Uint8Array {
  return new Uint8Array(readFileSync(join(PUBLIC_DIR, publicPath)));
}

/** Validates the PNG signature + returns the IHDR dimensions. */
function pngDimensions(bytes: Uint8Array): {
  width: number;
  height: number;
} {
  expect(
    Array.from(bytes.slice(0, 8)),
    'the artifact must be a real PNG (signature)',
  ).toEqual(PNG_SIGNATURE);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // 8-byte signature + 4-byte chunk length + 4-byte 'IHDR' + w/h:
  expect(
    String.fromCharCode(...bytes.slice(12, 16)),
    'the first chunk must be IHDR',
  ).toBe('IHDR');
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

describe('manifest icon set (06 P2 exit: installable on desktop + mobile Safari)', () => {
  it('every manifest icon exists under public/ at a real file', () => {
    // GIVEN the manifest list vite.config.ts builds from:
    for (const icon of MANIFEST_ICONS) {
      // WHEN each src is resolved against public/,
      const bytes = readPublic(icon.src.replace(/^\//, ''));
      // THEN the file is real and non-empty:
      expect(
        bytes.length,
        `${icon.src} must be a non-empty file`,
      ).toBeGreaterThan(0);
    }
  });

  it('the PNG icons match their declared sizes (IHDR dimensions)', () => {
    // GIVEN the raster manifest entries:
    const rasterIcons = MANIFEST_ICONS.filter(
      (icon) => icon.type === 'image/png',
    );
    expect(rasterIcons.length, 'the PNG set must not be empty').toBeGreaterThan(
      0,
    );

    // WHEN each is decoded,
    for (const icon of rasterIcons) {
      const { width, height } = pngDimensions(
        readPublic(icon.src.replace(/^\//, '')),
      );
      const [declaredWidth, declaredHeight] = icon.sizes.split('x').map(Number);
      // THEN the IHDR dimensions match the declared sizes:
      expect(width, `${icon.src} width`).toBe(declaredWidth);
      expect(height, `${icon.src} height`).toBe(declaredHeight);
    }
  });

  it('ships the desktop install pair (192 + 512) AND a maskable variant', () => {
    // GIVEN the manifest list:
    const purposes = MANIFEST_ICONS.map((icon) => icon.purpose);
    const sizes = MANIFEST_ICONS.map((icon) => icon.sizes);
    // THEN the desktop installability pair is present (192 + 512 —
    // the Chrome install-criteria icons) and the maskable variant
    // exists for adaptive OS masking:
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
    expect(purposes).toContain('maskable');
  });

  it('the apple-touch-icon is a 180x180 PNG AND index.html links it', () => {
    // GIVEN the apple-touch-icon constant (mirrored in index.html):
    const { width, height } = pngDimensions(
      readPublic(APPLE_TOUCH_ICON.href.replace(/^\//, '')),
    );
    const indexHtml = readFileSync(join(process.cwd(), 'index.html'), 'utf8');

    // THEN the artifact is the declared opaque tile, and the static
    // HTML actually links it (iOS reads the <link>, not the manifest):
    expect(width).toBe(180);
    expect(height).toBe(180);
    expect(indexHtml).toContain(`href="${APPLE_TOUCH_ICON.href}"`);
    expect(indexHtml).toContain('rel="apple-touch-icon"');
    expect(indexHtml).toContain(`sizes="${APPLE_TOUCH_ICON.sizes}"`);
  });
});

describe('brand path drift guard (review refactor suggestion)', () => {
  // The path data lives in FOUR places: BrandMark.tsx (the header),
  // the generator's BRAND_PATH_D (the PNGs), public/icons/icon.svg
  // (the tab favicon — the file the browser actually loads), and the
  // mockup snapshots (exempt). The guard pins all three live copies:
  // edit one without the others and the suite fails instead of
  // shipping a favicon that diverges from the logo (review: the
  // first guard version pinned two of three).
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');
  // Anchored to the <path tag: a stray d="…" earlier in the file must
  // not win the extraction (review nit; fails loudly either way).
  const firstD = (src: string) =>
    src.match(/<path[^>]*\bd="([^"]+)"/)?.[1] ?? null;

  it('all three live copies carry the SAME path data', () => {
    const brand = firstD(read('src/app/components/BrandMark.tsx'));
    const generator = read('tools/icons/generate-png-icons.mjs');
    const decl = generator.match(/const BRAND_PATH_D =([\s\S]*?);/);
    expect(decl).not.toBeNull();
    // Segment-agnostic: join every SINGLE-QUOTED literal in the
    // declaration (prettier may re-split the concat any way it likes).
    // A template literal would yield '' and fail this test loudly —
    // convert back to quoted concat if that ever happens.
    const genPath = decl
      ? [...decl[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).join('')
      : null;
    const svg = firstD(read('public/icons/icon.svg'));
    expect(brand).not.toBeNull();
    expect(genPath).toBe(brand);
    expect(svg).toBe(brand);
  });

  it('the glyph color and placement agree across svg, generator and theme', () => {
    const svg = read('public/icons/icon.svg');
    const generator = read('tools/icons/generate-png-icons.mjs');
    const css = read('src/app/app.css');
    const accent = css.match(/--accent:\s*(#[0-9a-f]{6})/)?.[1] ?? null;
    // The PATH's fill, not the tile's background rect (first fill=
    // in the file is the dark tile).
    const svgFill = svg.match(/<path[^>]*\bfill="(#[0-9a-f]{6})"/)?.[1] ?? null;
    const genHex = generator.match(
      /const GLYPH_COLOR = \[0x([0-9a-f]{2}), 0x([0-9a-f]{2}), 0x([0-9a-f]{2})\]/,
    );
    expect(accent).not.toBeNull();
    expect(svgFill).toBe(accent);
    expect(genHex ? `#${genHex[1]}${genHex[2]}${genHex[3]}` : null).toBe(
      accent,
    );
    // Placement: the svg's translate/scale must equal the generator's
    // constants (the PNGs and the favicon place the glyph the same).
    const t = svg.match(/translate\((\d+),\s*(\d+)\) scale\((\d+)\)/);
    expect(t).not.toBeNull();
    expect(Number(t?.[1])).toBe(
      Number(generator.match(/const GLYPH_PLACEMENT_OFFSET = (\d+)/)?.[1]),
    );
    expect(Number(t?.[2])).toBe(
      Number(generator.match(/const GLYPH_PLACEMENT_OFFSET = (\d+)/)?.[1]),
    );
    expect(Number(t?.[3])).toBe(
      Number(generator.match(/const GLYPH_PLACEMENT_SCALE = (\d+)/)?.[1]),
    );
  });
});
