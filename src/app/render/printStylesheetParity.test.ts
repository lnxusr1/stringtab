/**
 * The keep-in-sync fence (P5.7/P5.8 review round): app.css's
 * @media print block carries the planner's geometry as LITERAL
 * numbers — the stylesheet cannot import constants (the ⚠ keep in
 * sync markers in printPagination.ts and the CSS header record the
 * pair). These pins parse the CSS text and assert every synced
 * literal EQUALS the exported planner constant, so retuning a TS
 * constant (or letting a CSS literal drift) turns the suite red
 * instead of silently mis-paginating the print.
 *
 * Mutation-proven (review round): retune any constant pinned here
 * (e.g. PRINT_HEADER_BAND_PX) and the matching assertion fails —
 * the fence bites unaided, no browser needed.
 *
 * EXTRACTION: a brace-balanced scan isolates the @media print block
 * (it nests @page { ... }, so a naive "first closing brace" match
 * would stop inside the nested rule), then per-selector regexes read
 * the declarations inside the block. Declarations are matched
 * LINE-ANCHORED so "height" never matches inside "line-height".
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  PRINT_FOOTER_BAND_PX,
  PRINT_FOOTER_TEXT_SIZE_PX,
  PRINT_HEADER_BAND_PX,
  PRINT_HEADER_TEXT_SIZE_PX,
  PRINT_PAGE_BLOCK_HEIGHT_PX,
  PRINT_PAGE_MARGIN_MM,
  PRINT_PAGE_SIZE_NAME,
  PRINT_SYSTEM_GUTTER_PX,
  PX_PER_MM,
} from './printPagination';

const stylesheet = readFileSync(new URL('../app.css', import.meta.url), 'utf8');

/** The @media print block's body (brace-balanced — module doc). */
function printBlockBody(): string {
  const mediaStart = stylesheet.indexOf('@media print');
  if (mediaStart === -1) {
    throw new Error('app.css carries no @media print block');
  }
  const braceStart = stylesheet.indexOf('{', mediaStart);
  let depth = 0;
  for (let index = braceStart; index < stylesheet.length; index++) {
    const char = stylesheet[index];
    if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return stylesheet.slice(braceStart + 1, index);
      }
    }
  }
  throw new Error('app.css: the @media print block never closes');
}

const printBlock = printBlockBody();

/** One rule's declaration body (the selector is regex-escaped; the
 *  first match wins — the synced selectors are unique in the block). */
function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = printBlock.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  if (match === null) {
    throw new Error(`app.css @media print: no rule for "${selector}"`);
  }
  return match[1];
}

/** A line-anchored px declaration value (module doc — the anchor
 *  keeps "height" from matching inside "line-height"). */
function pxValue(body: string, property: string): number {
  const match = body.match(new RegExp(`^\\s*${property}:\\s*([\\d.]+)px`, 'm'));
  if (match === null || match[1] === undefined) {
    throw new Error(`app.css @media print: no "${property}" declaration`);
  }
  return Number(match[1]);
}

/** A line-anchored mm declaration value (the @page margin). */
function mmValue(body: string, property: string): number {
  const match = body.match(new RegExp(`^\\s*${property}:\\s*([\\d.]+)mm`, 'm'));
  if (match === null || match[1] === undefined) {
    throw new Error(`app.css @media print: no "${property}" in mm`);
  }
  return Number(match[1]);
}

describe("the print stylesheet's geometry — the keep-in-sync fence", () => {
  it('pins .print-page height to PRINT_PAGE_BLOCK_HEIGHT_PX', () => {
    // GIVEN the stylesheet's .print-page rule:
    // THEN its fixed height equals the planner's block height (the
    // content height floored minus the 2px fragmentation margin):
    expect(pxValue(ruleBody('.print-page'), 'height')).toBe(
      PRINT_PAGE_BLOCK_HEIGHT_PX,
    );
  });

  it('pins the header band height + font size to the planner constants', () => {
    // GIVEN the .print-page-header rule:
    // THEN the band height and text size equal the planner's header
    // band / header text size (the PDF places its title at the same
    // band):
    const header = ruleBody('.print-page-header');
    expect(pxValue(header, 'height')).toBe(PRINT_HEADER_BAND_PX);
    expect(pxValue(header, 'font-size')).toBe(PRINT_HEADER_TEXT_SIZE_PX);
  });

  it('pins the footer band height + font size to the planner constants', () => {
    // GIVEN the .print-page-footer rule:
    // THEN the band height and text size equal the planner's footer
    // band / footer text size (the PDF places "Page n of m" at the
    // same band):
    const footer = ruleBody('.print-page-footer');
    expect(pxValue(footer, 'height')).toBe(PRINT_FOOTER_BAND_PX);
    expect(pxValue(footer, 'font-size')).toBe(PRINT_FOOTER_TEXT_SIZE_PX);
  });

  it('pins the inter-system gutter to PRINT_SYSTEM_GUTTER_PX', () => {
    // GIVEN the svg.print-system rule's shorthand margin (the bottom
    // slot carries the gutter in mm):
    const margin = ruleBody('svg.print-system').match(
      /^\s*margin:\s*0\s+0\s+([\d.]+)mm\s+0/m,
    );
    expect(margin).not.toBeNull();
    // THEN the gutter in px equals the planner's constant (both
    // sides compute mm × PX_PER_MM — exact, no epsilon):
    expect(Number(margin?.[1]) * PX_PER_MM).toBe(PRINT_SYSTEM_GUTTER_PX);
  });

  it('pins the @page margin to PRINT_PAGE_MARGIN_MM', () => {
    // GIVEN the nested @page rule (the reason the block scan is
    // brace-balanced):
    // THEN its margin equals the planner's margin constant — the
    // content width derives from the same mm value:
    expect(mmValue(ruleBody('@page'), 'margin')).toBe(PRINT_PAGE_MARGIN_MM);
  });

  it('pins the @page size to PRINT_PAGE_SIZE_NAME (owner Letter spec)', () => {
    // GIVEN the nested @page rule:
    // THEN its declared paper equals the planner's page-size
    // constant — the browser print dialog defaults to the same
    // stock the layout unit was solved for. The A4 record is
    // superseded BY DESIGN (owner spec: "US Letter stock") — this
    // pin bites if the CSS and the constants ever drift apart:
    expect(ruleBody('@page')).toMatch(
      new RegExp(`size:\\s*${PRINT_PAGE_SIZE_NAME}\\b`),
    );
  });
});
