/**
 * Download flyout vocabulary pins (owner lane, verbatim: "On the
 * editor, can we combine the 'download .tef' and 'download pdf'
 * header buttons into one button with either menu or dialog options?
 * Then on the library, I'm thinking to change the 'Download .tef' to
 * follow same logic, but let me know if you disagree.").
 *
 * WHY THIS FILE PINS A CONSTANT + A BUILDER (not the component): the
 * vitest env is node (vite.config.ts) and the project ships no DOM
 * test infrastructure — the house rule keeps .tsx components
 * e2e-covered. What CAN live here is the PURE contract BOTH surfaces
 * share: the row vocabulary (labels + order) and the label→action
 * mapping. The component's a11y mechanics (aria-expanded, Escape,
 * outside-click, focus-to-first-row) are pinned e2e instead
 * (tests/e2e/pdf-export.spec.ts + tests/e2e-sync/
 * library-download-flyout.spec.ts) — recorded here so the coverage
 * split is a decision, not an oversight.
 *
 * MUTATION PROOF (the lane's ask): the labels have NO second copy —
 * both surfaces (AppHeader's trigger + LibraryView's row trigger)
 * render their rows through downloadFlyoutRows, so the constant is
 * the single source; a hard-coded label drifting in either component
 * is caught by the e2e exact-text pins on BOTH surfaces (the flyout
 * must open with exactly these two rows). A swapped row mapping
 * reddens the mapping pins below.
 */

import { describe, expect, test } from 'vitest';
import { DOWNLOAD_ROW_LABELS, downloadFlyoutRows } from './AppHeader';

describe('download flyout row vocabulary (owner lane)', () => {
  test('DOWNLOAD_ROW_LABELS keeps the owner-quoted vocabulary exactly', () => {
    // GIVEN the shared vocabulary constant (the single source both
    // surfaces render through):
    // THEN the labels are the owner's quoted wording — the .tef row
    // keeps FR-2.2.1's quoted "Download .tef" form, the PDF row the
    // header button's "Download PDF" (no drift, no re-wording).
    expect(DOWNLOAD_ROW_LABELS.tef).toBe('Download .tef');
    expect(DOWNLOAD_ROW_LABELS.pdf).toBe('Download PDF');
  });

  test('downloadFlyoutRows maps each label to its OWN action (no swap)', () => {
    // GIVEN two recorder actions (the surfaces' real handlers are
    // tefIo.exportWorkingSong/exportSong + the shell's/pdf flow's):
    const tefAction = (): void => undefined;
    const pdfAction = (): void => undefined;

    // WHEN the rows are built:
    const rows = downloadFlyoutRows({
      tef: {
        testId: 'x-tef',
        title: 'tef title',
        disabled: false,
        onAction: tefAction,
      },
      pdf: {
        testId: 'x-pdf',
        title: 'pdf title',
        disabled: false,
        onAction: pdfAction,
      },
    });

    // THEN the flyout carries EXACTLY two flat rows (the 1-level cap
    // holds — no row nests), in the fixed order (.tef first, PDF
    // second — the order the header's two buttons occupied), and
    // each label fires ITS OWN action (a swapped row would download
    // the wrong format):
    expect(rows).toHaveLength(2);
    expect(rows[0]?.label).toBe(DOWNLOAD_ROW_LABELS.tef);
    expect(rows[0]?.onAction).toBe(tefAction);
    expect(rows[1]?.label).toBe(DOWNLOAD_ROW_LABELS.pdf);
    expect(rows[1]?.onAction).toBe(pdfAction);
  });

  test('downloadFlyoutRows passes testids, titles and busy flags through', () => {
    // GIVEN a config where the surface wiring differs per row (the
    // editor header + the library rows each carry their own testids,
    // tooltips and busy states):
    const rows = downloadFlyoutRows({
      tef: {
        testId: 'header-download-tef',
        title: 'Download the current song as a TablEdit file (.tef)',
        disabled: true,
        onAction: () => undefined,
      },
      pdf: {
        testId: 'library-row-download-pdf',
        title: 'Download this song as a PDF',
        disabled: false,
        onAction: () => undefined,
      },
    });

    // THEN the surface-specific wiring rides the rows verbatim — the
    // builder adds the VOCABULARY (labels + order) and changes
    // nothing else:
    expect(rows[0]?.testId).toBe('header-download-tef');
    expect(rows[0]?.title).toBe(
      'Download the current song as a TablEdit file (.tef)',
    );
    expect(rows[0]?.disabled).toBe(true);
    expect(rows[1]?.testId).toBe('library-row-download-pdf');
    expect(rows[1]?.title).toBe('Download this song as a PDF');
    expect(rows[1]?.disabled).toBe(false);
  });
});
