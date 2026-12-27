#!/usr/bin/env node
/**
 * Rest-glyph sheet generator — the REGENERABLE half of the rest-glyph
 * artifact sheet (review round d3370d4; "documented means regenerable").
 *
 * The committed v5 sheet (specs/screenshots/rest-glyph-redesign.png)
 * mixes two kinds of content:
 *  - HISTORICAL columns (OWNER REFERENCE JPGs, BEFORE-v4 glyphs, the
 *    quarter iteration path r1–r4): one-off captures of trees that no
 *    longer exist. Not regenerable from this tree, by definition; the
 *    recipe is recorded in the 05 amendment instead.
 *  - CURRENT-family columns (every duration at 2.5× and 1×, the 1×
 *    run-decomposition row, the bar-alignment row, the 1× hook
 *    legibility strip): pure functions of the shipped glyph sources.
 *    THIS script regenerates them, so the current-family evidence
 *    can never drift from the code it pictures.
 *
 * Output posture (recorded decision): the regenerated sheet lands
 * BESIDE the historical one at
 *   specs/screenshots/rest-glyph-current-family.png
 * — the historical sheet stays the owner's gate artifact (it carries
 * the reference comparisons), this one is the in-tree truth for the
 * current family. Reruns overwrite deterministically (fixed fixtures,
 * fixed viewport, no timing-dependent pixels, no timestamps).
 *
 * METHOD (same pattern the sheet lanes used, made committed):
 *  - the glyph geometry comes from the SHIPPED sources, never a
 *    hand-copied port: esbuild (the repo's existing bundler dependency
 *    — same tool tools/playback/render-ab.mjs uses) bundles
 *    src/core/layout/{paths,grid,metrics}.ts + src/core/edit/
 *    operations.ts into a temp ESM module at run time and imports it.
 *    A drifted copy would picture a family the tree no longer has.
 *  - the run-decomposition row runs the REAL decomposition
 *    (restsForWidth, greedy largest-first) over the real slot grid
 *    (computeSlotGrid 4/4) — onsets are derived, not typed.
 *  - the bar-alignment row anchors through the REAL middle-line rule
 *    (middleStringLineIndex) — the same helper SystemView rides.
 *  - the 1× hook strip rasterizes at TRUE 1× (unit 20) into a canvas
 *    and upscales ×4 with smoothing off (nearest), the canvas-scale
 *    legibility gate the owner reads.
 *  - chromium (playwright, the e2e suite's browser) captures the
 *    sheet element as one PNG.
 *
 * Usage:
 *   npm run sheet:rest                      # writes the PNG beside the sheet
 *   node tools/specs/render-rest-sheet.mjs <out.png>   # override output
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Recorded output posture: beside the historical sheet, never over it. */
const DEFAULT_OUT = join(
  REPO_ROOT,
  'specs',
  'screenshots',
  'rest-glyph-current-family.png',
);
const OUTPUT = process.argv[2] ?? DEFAULT_OUT;

/** Every duration base in engraving order (the sheet's row order). */
const DURATION_BASES = [
  'whole',
  'half',
  'quarter',
  'eighth',
  'sixteenth',
  'thirty-second',
  'sixty-fourth',
];
/** The 1× staff unit: the layout's line spacing at the seed zoom. */
const UNIT_1X = 20;
/** The magnified column: 2.5× the 1× unit (the sheet's 2.5× column). */
const UNIT_25X = UNIT_1X * 2.5;

/** Bundle the SHIPPED glyph/decomposition sources into one temp ESM
 *  module and import it (the render-ab.mjs pattern — a temp dir dies
 *  with the run; the artifact is the PNG, never the bundle). */
async function importRestSheetModules() {
  const result = await build({
    stdin: {
      contents: `
        export { restGlyphPath, REST_GLYPH_METRICS } from './src/core/layout/paths.ts';
        export { restsForWidth } from './src/core/edit/operations.ts';
        export { computeSlotGrid, noteWidthInSlots } from './src/core/layout/grid.ts';
        export { middleStringLineIndex } from './src/core/layout/metrics.ts';
      `,
      resolveDir: REPO_ROOT,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    write: false,
    logLevel: 'silent',
  });
  const bundleDir = mkdtempSync(join(tmpdir(), 'rest-sheet-bundle-'));
  const bundleFile = join(bundleDir, 'rest-sheet-modules.mjs');
  try {
    writeFileSync(bundleFile, result.outputFiles[0].text);
    return await import(pathToFileURL(bundleFile).href);
  } finally {
    rmSync(bundleDir, { recursive: true, force: true });
  }
}

/** One glyph cell: the shipped path at `unit` px, in a viewBox hugging
 *  the family's ink box (x −0.8u…+0.5u, y −1.2u…+1.15u — every base's
 *  recorded reach sits inside it). Rendered at viewBox size = true
 *  scale between the 2.5× and 1× columns. */
function glyphSvg(pathD, unit) {
  const x = -0.8 * unit;
  const y = -1.2 * unit;
  const w = 1.3 * unit;
  const h = 2.35 * unit;
  return (
    `<svg width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}" ` +
    `xmlns="http://www.w3.org/2000/svg">` +
    `<path d="${pathD}" fill="#e6edf3"/></svg>`
  );
}

/** The per-duration table: one row per base, 2.5× and 1× cells. */
function perDurationRows(modules) {
  const { restGlyphPath } = modules;
  const rows = DURATION_BASES.map((base) => {
    const duration = { base, dots: 0, triplet: false };
    return (
      `<tr><td class="label">${base}</td>` +
      `<td>${glyphSvg(restGlyphPath(duration, 0, 0, UNIT_25X), UNIT_25X)}</td>` +
      `<td>${glyphSvg(restGlyphPath(duration, 0, 0, UNIT_1X), UNIT_1X)}</td>` +
      '</tr>'
    );
  });
  return (
    `<section><h2>PER DURATION — CURRENT FAMILY at 2.5× (unit ${UNIT_25X}) ` +
    `and 1× (unit ${UNIT_1X})</h2>` +
    `<table id="durations"><tr><th></th><th>2.5×</th><th>1×</th></tr>` +
    rows.join('') +
    '</table></section>'
  );
}

/** The 1× run-decomposition row: the REAL restsForWidth decomposition
 *  of a 15-slot span over the real 4/4 slot grid, onset-aligned at
 *  1× (the glyph rides its onset column centre, the app's posture). */
function runDecompositionRow(modules) {
  const {
    restsForWidth,
    computeSlotGrid,
    noteWidthInSlots,
    restGlyphPath,
    middleStringLineIndex,
  } = modules;
  const grid = computeSlotGrid({ numerator: 4, denominator: 4 });
  const rests = restsForWidth(15, grid);
  const slotPx = 14;
  const spacing = UNIT_1X;
  const lineCount = 6;
  const staffTopY = 12;
  const staffWidth = 16 * slotPx + 24;
  const staffHeight = staffTopY * 2 + (lineCount - 1) * spacing;
  const middleLineY = staffTopY + middleStringLineIndex(lineCount) * spacing;
  const lines = Array.from({ length: lineCount }, (_, i) => {
    const y = staffTopY + i * spacing;
    return `<line x1="8" y1="${y}" x2="${staffWidth - 8}" y2="${y}" stroke="#58606b" stroke-width="1"/>`;
  }).join('');

  let cursor = 0;
  const glyphs = rests.map((rest, index) => {
    const onsetSlot = cursor;
    cursor += noteWidthInSlots(rest.duration, grid);
    const centerX = 12 + (onsetSlot + 0.5) * slotPx;
    // Bars anchor to the middle string line; quarter-and-finer keep
    // the family's centered staff posture (SystemView's rule).
    const isBar =
      rest.duration.base === 'whole' || rest.duration.base === 'half';
    const anchorY = isBar
      ? middleLineY
      : staffTopY + ((lineCount - 1) / 2) * spacing;
    const path = restGlyphPath(rest.duration, centerX, anchorY, UNIT_1X);
    // Onsets land close together (eighth@12 / sixteenth@14), so the
    // tick labels stagger in two rows instead of colliding.
    const labelY = staffHeight + 14 + (index % 2) * 12;
    return {
      label: `${rest.duration.base}@${onsetSlot}`,
      path,
      centerX,
      labelY,
    };
  });
  const glyphsSvg = glyphs
    .map(
      (g) =>
        `<path d="${g.path}" fill="#e6edf3"/>` +
        `<text x="${g.centerX}" y="${g.labelY}" class="tick">${g.label}</text>`,
    )
    .join('');
  return (
    `<section><h2>RUN DECOMPOSITION (15-slot span, slot 0 of a 16-slot ` +
    `4/4 bar, restsForWidth greedy largest-first) — ${glyphs
      .map((g) => g.label)
      .join(' + ')}, 1× onset-aligned</h2>` +
    // Headroom for the rightmost tick label (sixteenth@14 centred
    // near the staff edge would clip at staffWidth — review round 2).
    `<svg width="${staffWidth + 48}" height="${staffHeight + 36}" ` +
    `xmlns="http://www.w3.org/2000/svg">${lines}${glyphsSvg}</svg></section>`
  );
}

/** The bar-alignment row: whole bar TOP and half bar BOTTOM on the
 *  drawn middle line (middleStringLineIndex — SystemView's single
 *  source), owner v4 report re-checked at 0.7×. */
function barAlignmentRow(modules) {
  const { restGlyphPath, middleStringLineIndex } = modules;
  const spacing = UNIT_1X;
  const lineCount = 6;
  const staffTopY = 12;
  const staffWidth = 320;
  const middleLineY = staffTopY + middleStringLineIndex(lineCount) * spacing;
  const lines = Array.from({ length: lineCount }, (_, i) => {
    const y = staffTopY + i * spacing;
    const middle = i === middleStringLineIndex(lineCount);
    return (
      `<line x1="8" y1="${y}" x2="${staffWidth - 8}" y2="${y}" ` +
      `stroke="${middle ? '#4d9fff' : '#58606b'}" stroke-width="${middle ? 2 : 1}"/>`
    );
  }).join('');
  const whole = restGlyphPath(
    { base: 'whole', dots: 0, triplet: false },
    80,
    middleLineY,
    UNIT_1X,
  );
  const half = restGlyphPath(
    { base: 'half', dots: 0, triplet: false },
    220,
    middleLineY,
    UNIT_1X,
  );
  return (
    `<section><h2>BAR ALIGNMENT vs the drawn middle line (blue): whole ` +
    `bar TOP == middle line y; half bar BOTTOM == middle line y</h2>` +
    `<svg width="${staffWidth}" height="${staffTopY * 2 + (lineCount - 1) * spacing + 8}" ` +
    `xmlns="http://www.w3.org/2000/svg">${lines}` +
    `<path d="${whole}" fill="#e6edf3"/><path d="${half}" fill="#e6edf3"/></svg>`
  );
}

/** The in-page helper that rasterizes the 1× hook strip: each glyph
 *  lands on a canvas at TRUE 1× (unit 20), then upscales ×4 nearest.
 *  Resolves window.__sheetReady when every canvas has pixels. */
const RASTERIZE_HOOK_STRIP = `
  window.__sheetReady = (async () => {
    const entries = window.__hookStrip;
    const host = document.getElementById('hook-strip');
    for (const entry of entries) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + entry.w +
        '" height="' + entry.h + '" viewBox="' + entry.x + ' ' + entry.y + ' ' +
        entry.w + ' ' + entry.h + '"><path d="' + entry.d + '" fill="#e6edf3"/></svg>';
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await img.decode();
      const src = document.createElement('canvas');
      src.width = entry.w;
      src.height = entry.h;
      src.getContext('2d').drawImage(img, 0, 0);
      const out = document.createElement('canvas');
      out.width = entry.w * 4;
      out.height = entry.h * 4;
      const ctx = out.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(src, 0, 0, entry.w * 4, entry.h * 4);
      const figure = document.createElement('figure');
      const caption = document.createElement('figcaption');
      caption.textContent = entry.label;
      figure.appendChild(out);
      figure.appendChild(caption);
      host.appendChild(figure);
    }
  })();
`;

/** The 1× hook-legibility strip data: eighth…64th at true 1×, ink box
 *  wide enough for every stack's recorded reach. */
function hookStripEntry(modules, base, label) {
  const { restGlyphPath } = modules;
  const unit = UNIT_1X;
  const x = -0.8 * unit;
  const y = -1.2 * unit;
  const w = 1.3 * unit;
  const h = 2.35 * unit;
  return {
    label,
    d: restGlyphPath({ base, dots: 0, triplet: false }, 0, 0, unit),
    x,
    y,
    w,
    h,
  };
}

/** Assemble the full sheet HTML (dark theme + monospace, the lane's
 *  artifact look) around the node-computed sections. */
function sheetHtml(modules) {
  const hookEntries = [
    hookStripEntry(modules, 'eighth', 'eighth 1×'),
    hookStripEntry(modules, 'sixteenth', 'sixteenth 1×'),
    hookStripEntry(modules, 'thirty-second', '32nd 1×'),
    hookStripEntry(modules, 'sixty-fourth', '64th 1×'),
  ];
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
  body { background: #0d1117; color: #c9d1d9; font-family: monospace; margin: 0; }
  #sheet { padding: 16px; display: inline-block; }
  h1 { font-size: 15px; color: #e6edf3; }
  h2 { font-size: 12px; color: #f0883e; font-weight: normal; }
  p { font-size: 11px; }
  table { border-collapse: collapse; }
  td, th { padding: 6px 14px; text-align: center; vertical-align: middle; }
  td.label { text-align: left; font-size: 12px; }
  figure { display: inline-block; margin: 8px 16px 8px 0; }
  figcaption { font-size: 11px; text-align: center; }
  .tick { font-size: 10px; fill: #8b949e; text-anchor: middle; }
  #hook-strip { display: block; }
</style></head>
<body><div id="sheet">
<h1>Rest glyphs — CURRENT FAMILY (regenerable columns, review round d3370d4)</h1>
<p>Historical columns (OWNER REFERENCE | BEFORE | iteration path) live in the
one-off sheet specs/screenshots/rest-glyph-redesign.png — their recipe is
recorded in the 05 amendment; this sheet regenerates from the shipped
sources via tools/specs/render-rest-sheet.mjs (npm run sheet:rest).</p>
${perDurationRows(modules)}
<h2>1× HOOK LEGIBILITY (true 1× raster, nearest ×4) — the canvas-scale legibility gate</h2>
<div id="hook-strip"></div>
${runDecompositionRow(modules)}
${barAlignmentRow(modules)}
</div>
<script>window.__hookStrip = ${JSON.stringify(hookEntries)};</script>
<script>${RASTERIZE_HOOK_STRIP}</script>
</body></html>`;
}

async function main() {
  mkdirSync(dirname(OUTPUT), { recursive: true });
  const modules = await importRestSheetModules();
  const html = sheetHtml(modules);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1200, height: 1400 },
    });
    await page.setContent(html);
    await page.evaluate(() => window.__sheetReady);
    await page.locator('#sheet').screenshot({ path: OUTPUT });
  } finally {
    await browser.close();
  }
  console.log(`rest sheet written to ${OUTPUT}`);
}

main().catch((error) => {
  console.error(
    `render-rest-sheet: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
