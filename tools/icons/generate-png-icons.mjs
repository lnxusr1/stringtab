#!/usr/bin/env node
/**
 * Installable-app icon generator (P2.14 review item 4 — the 06 Phase 2
 * exit criterion "installable on desktop + mobile Safari").
 *
 * WHY THIS EXISTS: the manifest shipped ONE 278-byte SVG (sizes "any")
 * — no 192/512 PNGs, no maskable variant, no apple-touch-icon. Desktop
 * installability wants raster icons (192 + 512, maskable recommended);
 * iOS Safari wants an opaque apple-touch-icon (it never fires
 * beforeinstallprompt — the InstallHintDialog is the manual path, but
 * the icon still has to exist for the Add-to-Home-Screen tile).
 *
 * GLYPH: the app's brand mark — the accent pick/teardrop path of
 * src/app/components/BrandMark.tsx (24-unit viewBox) — so the favicon
 * and the PWA tiles carry the same identity as the in-app header
 * logo (the P0 scaffold's three horizontal bars are retired).
 * public/brand/icon.svg places the 24-unit path with
 * translate(8, 8) scale(2) (24 * 2 = 48 + 8px padding per side = 64);
 * this generator mirrors that placement and rasterizes the same shape.
 *
 * HOW: dependency-free and DETERMINISTIC by construction —
 *  - the icon is simple geometry (public/brand/icon.svg: a 64x64
 *    rounded-rect background + the brand mark), drawn here
 *    pixel-by-pixel with 4x4 supersampling (premultiplied averaging —
 *    clean edges, no anti-alias library);
 *  - the path's cubic Béziers are flattened to a polyline
 *    (de Casteljau subdivision, FLATTEN_TOLERANCE below) and the
 *    polygon filled with a crossing-number point-in-polygon test —
 *    vector math, not a path rasterizer;
 *  - PNG encoding is hand-rolled: IHDR/IDAT/IEND chunks + CRC32 +
 *    zlib.deflateSync (node:zlib, fixed level) — no timestamps, no
 *    tEXt chunks, fixed sample positions → byte-identical output on
 *    every run (the script self-checks: it renders each icon twice
 *    and fails loudly on any difference);
 *  - no Playwright/browser render: the glyph is vector math, not a
 *    screenshot — re-runnable anywhere node runs, in CI or on a
 *    laptop, with zero downloads.
 *
 * USAGE:  npm run icons:generate   (writes public/brand/*.png)
 * The committed PNGs are the source of truth for the shipped app;
 * re-run only when the SVG geometry changes. src/pwa/icons.test.ts
 * pins the committed artifacts against the manifest list.
 */

import { deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT_DIR = join(ROOT, 'public', 'icons');

// --- icon geometry — mirrors public/brand/icon.svg (64x64 viewBox) ---
const VIEWBOX = 64;
const CORNER_RADIUS = 12;
const BG_COLOR = [0x0e, 0x13, 0x1b]; // #0e131b
const GLYPH_COLOR = [0xf5, 0x9e, 0x0b]; // #f59e0b = var(--accent)

// The brand mark: the SAME path data as src/app/components/BrandMark.tsx
// (the header logo). KEEP IN SYNC — if the header mark changes, this
// string and public/brand/icon.svg change with it.
const BRAND_PATH_D =
  'M12 2.5c4.7 0 8 3 8 7.2 0 5.9-4.7 10.4-8 11.8' +
  '-3.3-1.4-8-5.9-8-11.8 0-4.2 3.3-7.2 8-7.2z';

// The SVG placement of the 24-unit path inside the 64 viewBox:
// translate(8, 8) scale(2) — 24 * 2 = 48 + 8px padding per side = 64.
const GLYPH_PLACEMENT_SCALE = 2;
const GLYPH_PLACEMENT_OFFSET = 8;

/** Supersampling grid per pixel (4x4 = 16 samples — fixed positions,
 *  so the output is deterministic). */
const SUPER_SAMPLE = 4;

// --- brand path flattening (24-unit path space → 64 viewBox) ---------
//
// Each cubic is subdivided (de Casteljau at t = 0.5) until BOTH
// control points sit within FLATTEN_TOLERANCE of their chord; the
// curve then stays within tolerance of the chord: its signed
// deviation is 3(1-t)²t·d1 + 3(1-t)t²·d2 (the Bernstein weights peak
// at 4/9 each), so |deviation| ≤ 8/9 · max(|d1|, |d2|) ≤ tolerance.
//
// TOLERANCE CHOICE: 0.05 units in 24-space = 0.1 in 64-space. One
// 24-space unit is 6px at the 192 icon (×2 placement, ×3 raster) and
// 16px at 512, so 0.05 bounds the worst-case edge misplacement at
// ~0.3px/192 and ~0.8px/512 BEFORE subdivision; measured on this
// path the deviation is 0.037 units (24-space) ≈ 0.6px at 512 —
// sub-pixel at every shipped size, so the 4x4 supersampled edges
// stay clean. Judgment call, recorded: the first pass used 0.25 (the
// "e.g." tolerance) and it looked fine on paper but facetted the
// dome at 512 (~2.5px deviation — visible straight chords). The mark
// is smooth, so the subdivision buys its vertices cheaply: 44 at
// this tolerance.
const FLATTEN_TOLERANCE = 0.05;

/** Hard recursion guard — the tolerance test terminates long before
 *  this on any sane path (observed depth on the brand mark: 4). */
const MAX_FLATTEN_DEPTH = 24;

/**
 * Parse the brand path into absolute cubic control polygons.
 *
 * Supports exactly the command set BRAND_PATH_D uses — M (absolute
 * move), c (relative cubic; coordinate sextuples may repeat, the
 * command carrying over per the SVG path spec) and z (close — a
 * no-op here: the final cubic already lands on the M point).
 * Anything else throws: a path edit that drifts from this parser
 * must fail loudly at generation time, not render garbage.
 *
 * @param {string} d SVG path data in the 24-unit viewBox space.
 * @returns {number[][][]} control polygons [[P0, P1, P2, P3], ...],
 *   each point [x, y] in 24-space.
 */
function parseCubicPath(d) {
  const tokens = d.match(/[a-z]|-?\d*\.?\d+/gi) ?? [];
  const cubics = [];
  let x = 0;
  let y = 0;
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token === 'M') {
      x = Number(tokens[i + 1]);
      y = Number(tokens[i + 2]);
      i += 3;
      continue;
    }
    if (token === 'c') {
      i += 1;
      while (i < tokens.length && !/[a-z]/i.test(tokens[i])) {
        if (i + 6 > tokens.length) {
          throw new Error('brand path: cubic is missing coordinates');
        }
        const [dx1, dy1, dx2, dy2, dx, dy] = tokens.slice(i, i + 6).map(Number);
        cubics.push([
          [x, y],
          [x + dx1, y + dy1],
          [x + dx2, y + dy2],
          [x + dx, y + dy],
        ]);
        x += dx;
        y += dy;
        i += 6;
      }
      continue;
    }
    if (token === 'z' || token === 'Z') {
      i += 1; // the final cubic lands on the M point — nothing to close
      continue;
    }
    throw new Error(`brand path uses an unsupported command: ${token}`);
  }
  return cubics;
}

/**
 * Flatten one cubic into `points` by de Casteljau subdivision at
 * t = 0.5: split while either control point sits further than
 * `tolerance` from the P0-P3 chord (each half re-tests its own
 * chord). The leaf endpoints are the polyline vertices.
 *
 * @param {number[][]} cubic control polygon [P0, P1, P2, P3].
 * @param {number} tolerance max control-point-to-chord distance.
 * @param {number[][]} points accumulated polyline vertices.
 * @param {number} depth current subdivision depth.
 */
function flattenCubic(cubic, tolerance, points, depth) {
  const [p0, p1, p2, p3] = cubic;
  const chordX = p3[0] - p0[0];
  const chordY = p3[1] - p0[1];
  const chordLength = Math.hypot(chordX, chordY);
  const offsetOf = (p) =>
    Math.abs((p[0] - p0[0]) * chordY - (p[1] - p0[1]) * chordX) / chordLength;
  const flatEnough =
    Math.max(offsetOf(p1), offsetOf(p2)) <= tolerance ||
    depth >= MAX_FLATTEN_DEPTH;
  if (flatEnough) {
    points.push(p3);
    return;
  }
  const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const m01 = midpoint(p0, p1);
  const m12 = midpoint(p1, p2);
  const m23 = midpoint(p2, p3);
  const m012 = midpoint(m01, m12);
  const m123 = midpoint(m12, m23);
  const mid = midpoint(m012, m123);
  flattenCubic([p0, m01, m012, mid], tolerance, points, depth + 1);
  flattenCubic([mid, m123, m23, p3], tolerance, points, depth + 1);
}

/**
 * The glyph as a flat polygon ([x0, y0, x1, y1, ...]) in 64-viewbox
 * space: the 24-unit brand path flattened at FLATTEN_TOLERANCE, then
 * placed with the SVG's translate(8, 8) scale(2).
 *
 * @returns {number[]} flat vertex list (implicitly closed — see
 *   pointInPolygon).
 */
function buildGlyphPolygon() {
  const points = [];
  for (const cubic of parseCubicPath(BRAND_PATH_D)) {
    flattenCubic(cubic, FLATTEN_TOLERANCE, points, 0);
  }
  // The path closes on itself (z): the final leaf endpoint lands back
  // on the M point (up to float dust) — that vertex IS the glyph's
  // top point, so no dedup: the loop closes via the wraparound edge
  // in pointInPolygon.
  return points.flatMap(([x, y]) => [
    x * GLYPH_PLACEMENT_SCALE + GLYPH_PLACEMENT_OFFSET,
    y * GLYPH_PLACEMENT_SCALE + GLYPH_PLACEMENT_OFFSET,
  ]);
}

const GLYPH_POLYGON = buildGlyphPolygon();
const GLYPH_BOUNDS = {
  xMin: Math.min(...GLYPH_POLYGON.filter((_, i) => i % 2 === 0)),
  xMax: Math.max(...GLYPH_POLYGON.filter((_, i) => i % 2 === 0)),
  yMin: Math.min(...GLYPH_POLYGON.filter((_, i) => i % 2 === 1)),
  yMax: Math.max(...GLYPH_POLYGON.filter((_, i) => i % 2 === 1)),
};

// --- maskable safe zone ------------------------------------------------
// The OS masks a maskable icon to a circle/squircle; the safe area is
// the CENTRAL circle of 80% diameter (WICG manifest guidance). The
// glyph's bounding circle must fit inside it, so the glyph is scaled
// around the icon center by this factor for the maskable variant.
//
// The radius estimate is the distance from the icon center to the
// glyph bbox's FARTHEST corner — an upper bound on the center-to-
// glyph distance (the farthest point of a rectangle from any point
// is one of its corners, and the glyph lies inside its bbox, up to
// the flatten tolerance). Same estimate shape the three-bars glyph
// used (hypot of the half-extents); only the geometry feeding it
// changed with the brand mark.
const GLYPH_CENTER = VIEWBOX / 2;
const GLYPH_MAX_RADIUS = Math.max(
  ...[
    [GLYPH_BOUNDS.xMin, GLYPH_BOUNDS.yMin],
    [GLYPH_BOUNDS.xMin, GLYPH_BOUNDS.yMax],
    [GLYPH_BOUNDS.xMax, GLYPH_BOUNDS.yMin],
    [GLYPH_BOUNDS.xMax, GLYPH_BOUNDS.yMax],
  ].map(([x, y]) => Math.hypot(x - GLYPH_CENTER, y - GLYPH_CENTER)),
);
// The safe-zone bound is the bbox-CORNER distance — ~30% loose for
// this glyph (the dome's corners are empty air), so the bound already
// exceeds the glyph's true extent. Clamped to 1: the maskable tile
// must not silently ENLARGE the glyph relative to the standard tile
// (review note: the old unclamped 1.0306 made the maskable glyph ~3%
// bigger than every other raster).
const MASKABLE_GLYPH_SCALE = Math.min(1, (VIEWBOX * 0.4) / GLYPH_MAX_RADIUS);

// --- shape tests (64-space coordinates) ---------------------------------

function insideRoundedRect(x, y) {
  if (x < 0 || x >= VIEWBOX || y < 0 || y >= VIEWBOX) {
    return false;
  }
  const r = CORNER_RADIUS;
  if ((x >= r && x <= VIEWBOX - r) || (y >= r && y <= VIEWBOX - r)) {
    return true;
  }
  const cx = x < r ? r : VIEWBOX - r;
  const cy = y < r ? r : VIEWBOX - r;
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

/**
 * Crossing-number point-in-polygon against the flat glyph vertex list
 * (implicitly closed): a ray cast from (x, y) in the -x direction
 * crosses an odd number of edges iff the point is inside. The
 * half-open `>` comparison keeps vertices exactly at the sample's y
 * from counting twice. The caller bbox-rejects first (insideGlyph),
 * so this runs only on samples landing in the glyph's neighborhood.
 *
 * @param {number} x sample x.
 * @param {number} y sample y.
 * @param {number[]} polygon flat vertex list [x0, y0, x1, y1, ...].
 * @returns {boolean} true iff (x, y) is inside the polygon.
 */
function pointInPolygon(x, y, polygon) {
  const vertexCount = polygon.length >> 1;
  let inside = false;
  let previousX = polygon[(vertexCount - 1) * 2];
  let previousY = polygon[(vertexCount - 1) * 2 + 1];
  for (let i = 0; i < vertexCount; i += 1) {
    const currentX = polygon[i * 2];
    const currentY = polygon[i * 2 + 1];
    if (currentY > y !== previousY > y) {
      const edgeX =
        ((previousX - currentX) * (y - currentY)) / (previousY - currentY) +
        currentX;
      if (x < edgeX) {
        inside = !inside;
      }
    }
    previousX = currentX;
    previousY = currentY;
  }
  return inside;
}

function insideGlyph(x, y) {
  if (
    x < GLYPH_BOUNDS.xMin ||
    x > GLYPH_BOUNDS.xMax ||
    y < GLYPH_BOUNDS.yMin ||
    y > GLYPH_BOUNDS.yMax
  ) {
    return false;
  }
  return pointInPolygon(x, y, GLYPH_POLYGON);
}

// --- renderer -----------------------------------------------------------

/**
 * Render one icon to RGBA bytes.
 *
 * @param {object} options
 * @param {number} options.size output edge in px (square).
 * @param {boolean} options.opaqueBackground full-bleed background
 *   (maskable + apple-touch-icon: the OS masks the tile itself;
 *   transparent corners would show through).
 * @param {number} options.glyphScale glyph scale around the center
 *   (the maskable variant shrinks the glyph into the safe zone).
 * @returns {Uint8Array} size*size*4 RGBA bytes.
 */
function renderIcon({ size, opaqueBackground, glyphScale }) {
  const rgba = new Uint8Array(size * size * 4);
  const steps = SUPER_SAMPLE;
  const sampleCount = steps * steps;

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0; // 255 per opaque sample (premultiplied accumulation)

      for (let sy = 0; sy < steps; sy += 1) {
        for (let sx = 0; sx < steps; sx += 1) {
          const x = ((px + (sx + 0.5) / steps) / size) * VIEWBOX;
          const y = ((py + (sy + 0.5) / steps) / size) * VIEWBOX;

          // Glyph first (it paints OVER the background). A scaled
          // glyph inverse-transforms the sample point: the sample is
          // inside the scaled glyph iff the unscaled point, pulled
          // toward the center by 1/scale, is inside the glyph.
          let color = null;
          if (glyphScale !== 1) {
            const gx = GLYPH_CENTER + (x - GLYPH_CENTER) / glyphScale;
            const gy = GLYPH_CENTER + (y - GLYPH_CENTER) / glyphScale;
            if (insideGlyph(gx, gy)) {
              color = GLYPH_COLOR;
            }
          } else if (insideGlyph(x, y)) {
            color = GLYPH_COLOR;
          }

          const background = opaqueBackground || insideRoundedRect(x, y);
          if (color === null && background) {
            color = BG_COLOR;
          }
          if (color !== null) {
            sumR += color[0];
            sumG += color[1];
            sumB += color[2];
            sumA += 255;
          }
        }
      }

      if (sumA === 0) {
        continue; // fully transparent pixel — stay zeroed
      }
      const offset = (py * size + px) * 4;
      // Premultiplied averages: color = Σc/Σa rescaled to 0-255,
      // alpha = opaque-sample fraction.
      rgba[offset] = Math.round((sumR * 255) / sumA);
      rgba[offset + 1] = Math.round((sumG * 255) / sumA);
      rgba[offset + 2] = Math.round((sumB * 255) / sumA);
      rgba[offset + 3] = Math.round(sumA / sampleCount);
    }
  }
  return rgba;
}

// --- minimal PNG encoder (8-bit RGBA, no filtering, level-9 deflate) ----

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) {
    c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/**
 * Encode RGBA bytes as a PNG. Fixed settings everywhere (bit depth 8,
 * color type 6, filter 0, deflate level 9) — deterministic output.
 */
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    // Filter byte 0 (none) per scanline:
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(
      raw,
      y * (stride + 1) + 1,
    );
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: truecolor + alpha
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- the icon set --------------------------------------------------------

const ICON_VARIANTS = [
  {
    file: 'icon-192.png',
    size: 192,
    opaqueBackground: false,
    glyphScale: 1,
    purpose: 'manifest 192 (desktop install)',
  },
  {
    file: 'icon-512.png',
    size: 512,
    opaqueBackground: false,
    glyphScale: 1,
    purpose: 'manifest 512 (desktop install / splash)',
  },
  {
    file: 'icon-maskable-512.png',
    size: 512,
    opaqueBackground: true,
    glyphScale: MASKABLE_GLYPH_SCALE,
    purpose: 'manifest maskable (adaptive OS masking)',
  },
  {
    file: 'apple-touch-icon-180.png',
    size: 180,
    opaqueBackground: true,
    glyphScale: 1,
    purpose: 'apple-touch-icon (iOS Add to Home Screen)',
  },
];

function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  let failures = 0;

  for (const variant of ICON_VARIANTS) {
    const options = {
      size: variant.size,
      opaqueBackground: variant.opaqueBackground,
      glyphScale: variant.glyphScale,
    };
    const first = encodePng(variant.size, variant.size, renderIcon(options));
    const second = encodePng(variant.size, variant.size, renderIcon(options));

    // Determinism self-check: two renders of the same icon MUST be
    // byte-identical (fixed samples, fixed zlib settings, no
    // timestamps). A difference here means the generator is not
    // re-runnable — fail loudly.
    if (!first.equals(second)) {
      console.error(
        `DETERMINISM FAILURE: ${variant.file} rendered differently on two passes`,
      );
      failures += 1;
      continue;
    }

    const outPath = join(OUT_DIR, variant.file);
    let status;
    try {
      const existing = readFileSync(outPath);
      status = existing.equals(first) ? 'unchanged' : 'UPDATED';
    } catch {
      status = 'created';
    }
    writeFileSync(outPath, first);
    const sha = createHash('sha256').update(first).digest('hex');
    console.log(
      `${variant.file.padEnd(28)} ${String(variant.size).padStart(3)}x${String(
        variant.size,
      ).padEnd(
        3,
      )} ${String(first.length).padStart(7)} B  ${status.padEnd(9)} sha256:${sha.slice(0, 16)}…  (${variant.purpose})`,
    );
  }

  if (failures > 0) {
    console.error(`icon generation failed (${failures} variant(s))`);
    process.exit(1);
  }
  console.log(`\n${ICON_VARIANTS.length} icons written to public/brand/`);
}

main();
