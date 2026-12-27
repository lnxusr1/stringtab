/**
 * PDF export orchestration (P5.7; 06 §P5.7 — "a real .pdf download
 * alongside the TEF"). The thin view-layer action: the task brief
 * keeps editorStore untouched ("prefer a thin view-layer action"), so
 * this module reads nothing from the store — the CALLER (EditorShell,
 * which already owns the print layout memo and the PrintScore mount)
 * hands it the inputs.
 *
 * THE FLOW: plan pages with the SAME planner the print stylesheet
 * renders through (render/printPagination.ts — "print CSS and PDF
 * agree" is structural), rasterise the print DOM's system SVGs
 * (rasterise.ts), place them on the page plan (px → pt at 0.75, y
 * flipped), assemble the bytes (pdfWriter.ts) and hand them to the
 * anchor downloader (the tefFileDelivery precedent: Blob + revoke on
 * the next tick).
 *
 * ERROR POSTURE (the house one — useSafeLayout): the REAL error goes
 * to the console for debugging; the UI gets one honest line
 * (PdfExportError, titled by the failure). This module lives outside
 * the no-console lint scope (src/app/{state,render,components}), so
 * the console.error site is allowed here — same as useSafeLayout.
 *
 * RECORDED JUDGMENT CALLS:
 *  - The export reads the LIVE print DOM (`.print-score
 *    svg.print-system` — the very nodes the print stylesheet shows):
 *    "same system rasterisation" in the strongest sense, no second
 *    render to drift. The node count is guarded against the layout's
 *    system count (a stale DOM fails loudly, not silently wrong).
 *  - Filename: URL-style slug of the song title (lowercase, hyphens,
 *    80-codepoint clip) + '.pdf' — the brief says "song title slug";
 *    this differs from the .tef ER-4 stem rule on purpose (a download
 *    label, not a filesystem contract; both stay filesystem-safe).
 *  - Delivery: plain anchor Blob download (application/pdf). The
 *    File System Access save dialog is NOT wired here — the .tef
 *    writer owns that enhancement; a PDF export is a single click,
 *    and the browser's download shelf is the honest surface.
 */

import type { LaidOutDocument } from '../../core/layout/types';
import {
  planPrintPages,
  PRINT_FOOTER_TEXT_BASELINE_PX,
  PRINT_FOOTER_TEXT_SIZE_PX,
  PRINT_HEADER_TEXT_BASELINE_PX,
  PRINT_HEADER_TEXT_SIZE_PX,
  PRINT_PAGE_HEIGHT_PX,
  PRINT_PAGE_MARGIN_PX,
  PRINT_PAGE_WIDTH_PX,
  PRINT_PX_TO_PT,
  systemRenderedSizePx,
  type PrintPagePlan,
} from '../render/printPagination';
import { rasteriseSystemNodes } from './rasterise';
import {
  writePdfDocument,
  type PdfJpegImage,
  type PdfPageSpec,
} from './pdfWriter';

/** The export's honest failure type (the UI line is its message). */
export class PdfExportError extends Error {
  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = 'PdfExportError';
  }
}

export interface SongPdfInput {
  readonly title: string;
  /** The PRINT layout (the print-letter lane's solved unit —
   *  solvePrintLayoutUnit's layoutOptions reflow) — the same one
   *  PrintScore rendered the system nodes from. */
  readonly layout: LaidOutDocument;
  /** The print DOM's system SVGs, in document (= system) order. */
  readonly systemNodes: readonly SVGSVGElement[];
}

export interface SongPdfResult {
  readonly filename: string;
  readonly bytes: Uint8Array;
}

/** The print DOM's system SVGs, in document order (= system order —
 *  PrintScore renders pages, then systems within each page, in
 *  layout order). */
export function collectPrintSystemNodes(): SVGSVGElement[] {
  return Array.from(
    document.querySelectorAll<SVGSVGElement>('.print-score svg.print-system'),
  );
}

/** Filename: URL-style slug of the title + '.pdf' (module doc). */
export function pdfFilename(title: string): string {
  const slug = Array.from(
    title
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+/, '')
      .replace(/-+$/, ''),
  )
    .slice(0, 80)
    .join('')
    .replace(/-+$/, '');
  return `${slug === '' ? 'untitled' : slug}.pdf`;
}

/**
 * Build the PDF page specs from a page plan — PURE (the placement
 * arithmetic is pinned without a DOM). Each system lands at its
 * planned top offset (px from the content top) inside the margin box;
 * y is flipped to the PDF's bottom-up convention; the header carries
 * the song title (left) and the footer "Page n of m" (right).
 */
export function buildPdfPageSpecs(
  plan: PrintPagePlan,
  renderedSystemSizesPx: readonly {
    readonly widthPx: number;
    readonly heightPx: number;
  }[],
  images: readonly PdfJpegImage[],
  title: string,
): PdfPageSpec[] {
  const pageCount = plan.pages.length;
  const marginPt = PRINT_PAGE_MARGIN_PX * PRINT_PX_TO_PT;
  const pageWidthPt = PRINT_PAGE_WIDTH_PX * PRINT_PX_TO_PT;
  const pageHeightPt = PRINT_PAGE_HEIGHT_PX * PRINT_PX_TO_PT;
  const headerBaselinePt =
    (PRINT_PAGE_HEIGHT_PX -
      PRINT_PAGE_MARGIN_PX -
      PRINT_HEADER_TEXT_BASELINE_PX) *
    PRINT_PX_TO_PT;
  const footerBaselinePt =
    (PRINT_PAGE_MARGIN_PX + PRINT_FOOTER_TEXT_BASELINE_PX) * PRINT_PX_TO_PT;

  return plan.pages.map((page, pageIndex) => ({
    images: page.systemIndexes.map((systemIndex, slot) => {
      const size = renderedSystemSizesPx[systemIndex];
      const topPx = PRINT_PAGE_MARGIN_PX + page.systemTopOffsetsPx[slot];
      const widthPt = size.widthPx * PRINT_PX_TO_PT;
      const heightPt = size.heightPx * PRINT_PX_TO_PT;
      return {
        xPt: marginPt,
        yBottomPt: pageHeightPt - topPx * PRINT_PX_TO_PT - heightPt,
        widthPt,
        heightPt,
        image: images[systemIndex],
      };
    }),
    texts: [
      {
        text: title,
        sizePt: PRINT_HEADER_TEXT_SIZE_PX * PRINT_PX_TO_PT,
        xPt: marginPt,
        yBaselinePt: headerBaselinePt,
        align: 'left',
      },
      {
        text: `Page ${pageIndex + 1} of ${pageCount}`,
        sizePt: PRINT_FOOTER_TEXT_SIZE_PX * PRINT_PX_TO_PT,
        xPt: pageWidthPt - marginPt,
        yBaselinePt: footerBaselinePt,
        align: 'right',
      },
    ],
  }));
}

/**
 * Build the song's PDF bytes. @throws PdfExportError with the honest
 * user-facing line (the real cause rides the console — module doc).
 */
export async function exportSongPdf(
  input: SongPdfInput,
): Promise<SongPdfResult> {
  if (input.systemNodes.length !== input.layout.systems.length) {
    throw new PdfExportError(
      `PDF export failed — the print score carries ${input.systemNodes.length} ` +
        `systems but the layout planned ${input.layout.systems.length}. ` +
        'Re-open the song and try again.',
    );
  }
  const plan = planPrintPages(input.layout);
  if (plan.pages.length === 0) {
    throw new PdfExportError(
      'PDF export failed — this song has no notation to export.',
    );
  }

  let images: PdfJpegImage[];
  try {
    images = await rasteriseSystemNodes(input.systemNodes);
  } catch (error) {
    console.error('PDF export: system rasterisation failed', error);
    throw new PdfExportError(
      'PDF export failed while rasterising the score — the file was not downloaded.',
      { cause: error },
    );
  }

  const renderedSizes = input.layout.systems.map((system) =>
    systemRenderedSizePx(input.layout.width, system),
  );
  const bytes = writePdfDocument({
    title: input.title,
    pageWidthPt: PRINT_PAGE_WIDTH_PX * PRINT_PX_TO_PT,
    pageHeightPt: PRINT_PAGE_HEIGHT_PX * PRINT_PX_TO_PT,
    pages: buildPdfPageSpecs(plan, renderedSizes, images, input.title),
  });
  return { filename: pdfFilename(input.title), bytes };
}

/**
 * Persist the bytes as a download (the tefFileDelivery anchor
 * precedent: Blob URL + click + revoke on the next tick — revoking
 * synchronously can race the scheduled download).
 */
export async function deliverPdfDownload(
  filename: string,
  bytes: Uint8Array,
): Promise<void> {
  // The cast bridges TS 5.7+'s generic Uint8Array<ArrayBufferLike>
  // to BlobPart's ArrayBufferView<ArrayBuffer> — the runtime accepts
  // both (the tefFileDelivery precedent hit the same seam).
  const blob = new Blob([bytes as unknown as BlobPart], {
    type: 'application/pdf',
  });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    queueMicrotask(() => URL.revokeObjectURL(url));
  }
}
