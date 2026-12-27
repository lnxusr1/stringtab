/**
 * P5.7 export orchestration pins (06 §P5.7). The DOM-bound flow
 * (rasterisation + delivery) is e2e-covered; what pins HERE is the
 * pure half: the filename slug and the page-placement arithmetic
 * (px → pt, y flip, header/footer text) that makes the PDF agree
 * with the print plan.
 */

import { describe, expect, it } from 'vitest';
import type { LaidOutDocument } from '../../core/layout/types';
import {
  PRINT_PAGE_HEIGHT_PX,
  PRINT_PAGE_MARGIN_PX,
  PRINT_PAGE_WIDTH_PX,
  PRINT_PX_TO_PT,
  PRINT_SYSTEM_GUTTER_PX,
  type PrintPagePlan,
} from '../render/printPagination';
import {
  buildPdfPageSpecs,
  exportSongPdf,
  pdfFilename,
  PdfExportError,
  type SongPdfInput,
} from './exportSongPdf';
import type { PdfJpegImage } from './pdfWriter';

function fakeImage(tag: number): PdfJpegImage {
  return {
    pixelWidth: 100 + tag,
    pixelHeight: 50,
    bytes: Uint8Array.from([0xff, 0xd8, tag, 0xff, 0xd9]),
  };
}

describe('pdfFilename — the song-title slug + .pdf', () => {
  it.each([
    ['Seed Riff', 'seed-riff.pdf'],
    ['', 'untitled.pdf'],
    ['   ', 'untitled.pdf'],
    ['Hello, World!!', 'hello-world.pdf'],
    ['Ábécé Song', 'ábécé-song.pdf'],
    ['Song -- ', 'song.pdf'],
    ['a'.repeat(100), `${'a'.repeat(80)}.pdf`],
  ])('slugs %j to %s', (title, expected) => {
    expect(pdfFilename(title)).toBe(expected);
  });
});

describe('buildPdfPageSpecs — the placement arithmetic', () => {
  const plan: PrintPagePlan = {
    pages: [
      {
        systemIndexes: [0, 1],
        systemTopOffsetsPx: [26, 26 + 80 + PRINT_SYSTEM_GUTTER_PX],
      },
      { systemIndexes: [2], systemTopOffsetsPx: [26] },
    ],
  };
  const sizes = [
    { widthPx: 698, heightPx: 80 },
    { widthPx: 698, heightPx: 80 },
    { widthPx: 698, heightPx: 100 },
  ];
  const images = [fakeImage(0), fakeImage(1), fakeImage(2)];
  const marginPt = PRINT_PAGE_MARGIN_PX * PRINT_PX_TO_PT;
  const pageHeightPt = PRINT_PAGE_HEIGHT_PX * PRINT_PX_TO_PT;

  it('places each system at its planned offset (px → pt, y flipped)', () => {
    // GIVEN the two-page plan above:
    const specs = buildPdfPageSpecs(plan, sizes, images, 'Song');

    // WHEN the specs are built,
    // THEN page 1's first system sits at the header band's bottom
    // (offset 26px inside the margin box), measured from the page
    // BOTTOM in PDF convention:
    expect(specs).toHaveLength(2);
    const first = specs[0].images[0];
    const topPx = PRINT_PAGE_MARGIN_PX + 26;
    expect(first.xPt).toBe(marginPt);
    expect(first.yBottomPt).toBeCloseTo(
      pageHeightPt - topPx * PRINT_PX_TO_PT - 80 * PRINT_PX_TO_PT,
      9,
    );
    expect(first.widthPt).toBeCloseTo(698 * PRINT_PX_TO_PT, 9);
    expect(first.heightPt).toBeCloseTo(80 * PRINT_PX_TO_PT, 9);
    // The second system stacks under the gutter:
    const second = specs[0].images[1];
    expect(second.yBottomPt).toBeCloseTo(
      first.yBottomPt -
        (80 * PRINT_PX_TO_PT + PRINT_SYSTEM_GUTTER_PX * PRINT_PX_TO_PT),
      9,
    );
    // Page 2 restarts at the header band — the TOPS align (its
    // system is 100px tall vs page 1's 80px, so the bottoms differ
    // by exactly that 20px × 0.75):
    const pageSecondTop =
      specs[1].images[0].yBottomPt + specs[1].images[0].heightPt;
    const pageFirstTop = first.yBottomPt + first.heightPt;
    expect(pageSecondTop).toBeCloseTo(pageFirstTop, 9);
  });

  it('carries the title header and the "Page n of m" footer', () => {
    const specs = buildPdfPageSpecs(plan, sizes, images, 'Seed Riff');
    expect(specs[0].texts[0].text).toBe('Seed Riff');
    expect(specs[0].texts[0].align).toBe('left');
    expect(specs[0].texts[1].text).toBe('Page 1 of 2');
    expect(specs[0].texts[1].align).toBe('right');
    expect(specs[1].texts[1].text).toBe('Page 2 of 2');
    // The footer's right edge is the right margin:
    const pageWidthPt = PRINT_PAGE_WIDTH_PX * PRINT_PX_TO_PT;
    expect(specs[0].texts[1].xPt).toBeCloseTo(pageWidthPt - marginPt, 9);
  });
});

describe('exportSongPdf — the honest failure guards', () => {
  // The guards fire BEFORE any DOM work (rasterisation), so these
  // pins run in the node vitest env. The layout fakes carry only the
  // fields the planner reads (structural subset — printPagination's
  // PrintableLayoutGeometry contract).
  function fakeLayout(systemCount: number): LaidOutDocument {
    return {
      width: 800,
      systems: Array.from({ length: systemCount }, (_, index) => ({
        index,
        rulerY: 0,
        bottomY: 200,
      })),
    } as unknown as LaidOutDocument;
  }

  it('refuses a stale print DOM (node count ≠ layout systems)', async () => {
    // GIVEN a layout with 3 systems but a print DOM carrying 2:
    const input: SongPdfInput = {
      title: 'Song',
      layout: fakeLayout(3),
      systemNodes: [],
    };
    // WHEN the export runs,
    // THEN it fails loudly with the honest line (never silently
    // wrong):
    await expect(exportSongPdf(input)).rejects.toThrow(PdfExportError);
    await expect(exportSongPdf(input)).rejects.toThrow(
      /print score carries 0 systems but the layout planned 3/,
    );
  });

  it('refuses a song with no notation', async () => {
    // GIVEN an empty layout (0 systems, 0 nodes — guards agree):
    const input: SongPdfInput = {
      title: 'Empty',
      layout: fakeLayout(0),
      systemNodes: [],
    };
    // WHEN the export runs,
    // THEN it fails with the no-notation line:
    await expect(exportSongPdf(input)).rejects.toThrow(/no notation to export/);
  });
});
