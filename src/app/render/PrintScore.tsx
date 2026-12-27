/**
 * Print render path (P3.6; P5.8 pagination; the print-letter lane's
 * owner spec; FR-7.2/7.3 print stylesheet, FR-3.4.3).
 *
 * WHY A SEPARATE PATH: the screen score is ONE svg per track — a tall
 * svg paginates wherever the browser feels like cutting it, mid-
 * system included. The exit criterion is "page-break at systems" +
 * "sane PDF", so the print path re-lays the track at the PRINT unit
 * (solvePrintLayoutUnit solves the slot/line-spacing unit for the
 * owner's 4-measures-per-line target on Letter portrait; the editor
 * shell memoizes the solve and feeds it through useSafeLayout) and
 * renders EACH SYSTEM AS ITS OWN svg block.
 *
 * The print path also carries the TEXT-FONT FLOOR (owner spec: 8pt
 * paper minimum): SystemView's notation-text classes (fret digits,
 * chord/text glyphs, measure numbers) ride PRINT_TEXT_FONT_FLOOR_PX
 * here while the screen keeps its base sizes — the floor is a PRINT
 * policy, so it rides as a prop, not a renderer global.
 *
 * P5.8 (06 §P5.8) adds EXPLICIT PAGINATION on top: the page plan
 * comes from render/printPagination.ts (the same planner the PDF
 * export places systems through — "print CSS and PDF agree" is
 * structural, not aspirational). Each planned page renders as ONE
 * fixed-height block (`.print-page`): header band (the song title —
 * REPEATED on every page, recorded judgment), the page's systems,
 * footer band ("Page n of m", pinned via margin-top:auto). The block
 * carries break-inside:avoid + break-after:page, so the browser emits
 * exactly one printed page per planned page and never splits a
 * system. The geometry constants (band heights, gutter, block height)
 * live in the planner — the stylesheet mirrors them (⚠ keep in sync).
 *
 * The palette is forced LIGHT (paper is white; a dark-theme score on
 * white paper is unreadable — judgment call, recorded). The container
 * is display:none on screen and display:block in print media; the
 * chrome-hide list lives in app.css's @media print block.
 *
 * Cost note (judgment call, recorded): the print layout is a SECOND
 * layout computation per document change (memo deps identical to the
 * screen layout's). The layout engine is pure math over measures —
 * sub-millisecond at song sizes; the alternative (lazy print layout)
 * fights the synchronous beforeprint contract. The page plan is a
 * pure pass over the layout's system geometry — memoized on the
 * layout identity, same story.
 */

import { useMemo } from 'preact/hooks';
import type { KeySignature, Tuning } from '../../core/model/types';
import type { LaidOutDocument } from '../../core/layout/types';
import { LIGHT_PALETTE } from './palette';
import {
  planPrintPages,
  PRINT_SCALE,
  PRINT_TEXT_FONT_FLOOR_PX,
} from './printPagination';
import { SystemView } from './SystemView';

export interface PrintScoreProps {
  readonly layout: LaidOutDocument;
  readonly tuning: Tuning;
  /** The song title — the repeated per-page header (P5.8). */
  readonly songTitle: string;
  /** FR-8.1.4: the measure-1 capo annotation prints like any glyph. */
  readonly capoFret?: number | null;
  readonly keySignatureEvents?: readonly KeySignature[];
  /** Accessible name for the print region. */
  readonly label?: string;
}

export function PrintScore({
  layout,
  tuning,
  songTitle,
  capoFret,
  keySignatureEvents,
  label = 'Tablature (print)',
}: PrintScoreProps) {
  // The plan is pure over the layout identity (stable across re-
  // renders — the layout memo owns that), so the memo keeps the plan
  // identity stable too.
  const plan = useMemo(() => planPrintPages(layout), [layout]);

  return (
    <div class="print-score" data-testid="print-score" aria-label={label}>
      {plan.pages.map((page, pageIndex) => (
        <section
          class="print-page"
          data-page={pageIndex + 1}
          key={pageIndex}
          aria-label={`${label} — page ${pageIndex + 1} of ${plan.pages.length}`}
        >
          {/* P5.8 header: the song title REPEATS on every page
              (recorded judgment — pages get separated; a titled page
              self-identifies). */}
          <div class="print-page-header">{songTitle}</div>
          {page.systemIndexes.map((systemIndex) => {
            const system = layout.systems[systemIndex];
            return (
              <svg
                key={systemIndex}
                class="print-system"
                // Uniform print scale: explicit px width/height at 0.8×
                // the viewBox units shrink EVERYTHING (geometry,
                // glyphs, rules) without re-flowing the layout;
                // max-width:100% in the stylesheet caps systems that
                // cannot fit the page.
                width={layout.width * PRINT_SCALE}
                height={(system.bottomY - system.rulerY) * PRINT_SCALE}
                // The viewBox starts at the system's top edge —
                // SystemView paints in document-absolute coordinates,
                // so the shifted origin maps them into this block.
                viewBox={`0 ${system.rulerY} ${layout.width} ${
                  system.bottomY - system.rulerY
                }`}
                role="img"
                aria-label={`${label} — system ${systemIndex + 1}`}
              >
                <SystemView
                  system={system}
                  layout={layout}
                  tuning={tuning}
                  palette={LIGHT_PALETTE}
                  interactive={false}
                  selectedNoteId={null}
                  keySignatureEvents={keySignatureEvents}
                  capoFret={capoFret}
                  // The print lane's floored notation text (owner
                  // spec: fret digits, chord/text glyphs, measure
                  // numbers ≥ 8pt paper) — derived constant, single
                  // source in printPagination.
                  textFontPx={PRINT_TEXT_FONT_FLOOR_PX}
                />
              </svg>
            );
          })}
          {/* P5.8 footer: "Page n of m" — pinned to the page bottom by
              margin-top:auto inside the fixed-height block. */}
          <div class="print-page-footer">
            Page {pageIndex + 1} of {plan.pages.length}
          </div>
        </section>
      ))}
    </div>
  );
}
