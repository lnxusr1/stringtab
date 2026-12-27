/**
 * P3.6 — Responsive & polish e2e (06 P3.6 work item; runs against
 * `npm run preview` — the PROD build — per playwright.config.ts).
 *
 * Coverage map:
 *   - capo UX (FR-8.1.4 finalization; P0.2f convention — as-written
 *     frets + measure-1 annotation, notes §11);
 *   - themes (FR-7.3 dark/light + persistence);
 *   - print (FR-7.2/7.3 + FR-12.1.2 Print slot — headless
 *     print-to-pdf assertion);
 *   - responsive phone-width editing flow + touch fret pad (FR-7.2,
 *     05 Q1 — touch capture evidence lives in
 *     specs/fixtures/demos/p3/responsive/).
 *
 * The measure auto-fill e2e (FR-3.2.3) lives with the placement tests
 * in editor.spec.ts — same interaction surface.
 */

import { expect, test } from '@playwright/test';

async function openEditor(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

test.describe('themes (P3.6, FR-7.3)', () => {
  test('the account-menu theme choices flip dark/light and the choice persists across reloads', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN the default theme (dark — the app's historic look):
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // WHEN the account-menu's explicit Light choice flips it (P4
    // review item 4: stable testids — the choices serve EVERY
    // session state; FR-12.1.2 lists them in the account menu; the
    // device choice is the anonymous posture until sign-in):
    await page.locator('[data-testid="account-menu-button"]').click();
    await expect(page.locator('[data-testid="theme-set-light"]')).toBeVisible();
    await page.locator('[data-testid="theme-set-light"]').click();

    // THEN the document theme flips — and the chrome follows (the
    // CSS tokens; the computed background proves the var() routing):
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    const lightBackground = await page
      .locator('[data-testid="editor-shell"]')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(lightBackground).toBe('rgb(238, 241, 245)'); // --bg light

    // AND the device choice persists (localStorage — the signed-in
    // account sync is the server suite's coverage).
    await page.reload();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    // AND flipping back works (round-trip — the explicit Dark choice).
    await page.locator('[data-testid="account-menu-button"]').click();
    await page.locator('[data-testid="theme-set-dark"]').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('the score palette follows the theme (the SVG paper/knockout colors)', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN the dark default: the note knockouts carry the dark paper
    // token (the string-line knockout behind each fret digit).
    const darkPaper = await page
      .locator('[data-zone="canvas"] svg g.note rect')
      .first()
      .getAttribute('fill');

    // WHEN the theme flips to light (the explicit choice — P4 review
    // item 4):
    await page.locator('[data-testid="account-menu-button"]').click();
    await page.locator('[data-testid="theme-set-light"]').click();

    // THEN the score repaints with the light palette (paper token —
    // the mockup's light --paper).
    await expect
      .poll(async () =>
        page
          .locator('[data-zone="canvas"] svg g.note rect')
          .first()
          .getAttribute('fill'),
      )
      .toBe('#fbfcfe');
    expect(darkPaper).toBe('#111826');
  });
});

test.describe('capo UX finalization (P3.6, FR-8.1.4)', () => {
  test('the sidebar stepper sets the capo and the score annotates measure 1', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN the seed track carries no capo (FR-12.3.2: capo is a
    // property of the selected track):
    await expect(page.locator('[data-testid="capo-value"]')).toHaveText('—');
    await expect(
      page.locator('[data-zone="canvas"] [data-testid="capo-annotation"]'),
    ).toHaveCount(0);

    // WHEN the stepper sets capo 2:
    await page.locator('[data-testid="capo-increase"]').click();
    await page.locator('[data-testid="capo-increase"]').click();
    await expect(page.locator('[data-testid="capo-value"]')).toHaveText('2');

    // THEN the score carries the measure-1 annotation (the P0.2f
    // convention, notes §11 — "Capo 2" above the string tunings;
    // fret numbers stay as written).
    await expect(
      page.locator('[data-zone="canvas"] [data-testid="capo-annotation"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-zone="canvas"] [data-testid="capo-annotation"]'),
    ).toHaveText('Capo 2');

    // AND the annotation is undoable like any document edit — each
    // stepper click is its own undo entry (no coalescing: the capo
    // stepper is not a held-key control like the tempo stepper).
    await page.locator('[data-testid="undo"]').click();
    await expect(page.locator('[data-testid="capo-value"]')).toHaveText('1');
    await page.locator('[data-testid="undo"]').click();
    await expect(page.locator('[data-testid="capo-value"]')).toHaveText('—');
    await expect(
      page.locator('[data-zone="canvas"] [data-testid="capo-annotation"]'),
    ).toHaveCount(0);
  });

  test('clear removes the annotation; the stepper bounds hold (1..24)', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator('[data-testid="capo-increase"]').click();
    await expect(
      page.locator('[data-zone="canvas"] [data-testid="capo-annotation"]'),
    ).toHaveText('Capo 1');

    // Clear removes the annotation field entirely.
    await page.locator('[data-testid="capo-clear"]').click();
    await expect(page.locator('[data-testid="capo-value"]')).toHaveText('—');
    await expect(
      page.locator('[data-zone="canvas"] [data-testid="capo-annotation"]'),
    ).toHaveCount(0);

    // The increase bound: 24 steps from 1 hits the UI cap (a judgment
    // call — 05 pins no capo bound; the model stays unbounded).
    for (let step = 0; step < 24; step++) {
      await page.locator('[data-testid="capo-increase"]').click();
    }
    await expect(page.locator('[data-testid="capo-value"]')).toHaveText('24');
    await expect(page.locator('[data-testid="capo-increase"]')).toBeDisabled();
    // The decrease bound: at 1 the stepper refuses further decrease
    // (Clear is the removal path).
    await page.locator('[data-testid="capo-clear"]').click();
    await page.locator('[data-testid="capo-increase"]').click();
    await expect(page.locator('[data-testid="capo-value"]')).toHaveText('1');
    await expect(page.locator('[data-testid="capo-decrease"]')).toBeDisabled();
  });
});
test.describe('responsive phone-width editing (P3.6, FR-7.2)', () => {
  // Phone-width context for the WHOLE describe (the reflow + touch
  // gates read matchMedia; hasTouch makes locator.tap real taps).
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the chrome reflows, the drawer stays closed, the fret pad auto-opens at 44px targets', async ({
    page,
  }) => {
    await openEditor(page);
    // FR-12.1.1's five zones survive the reflow (reflow, not removal).
    await expect(page.locator('[data-zone="header"]')).toBeVisible();
    await expect(page.locator('[data-zone="toolbar"]')).toBeVisible();
    await expect(page.locator('[data-zone="canvas"]')).toBeVisible();
    await expect(page.locator('[data-zone="statusbar"]')).toBeVisible();
    // The sidebar is a summoned drawer: closed on entry (canvas first).
    await expect(page.locator('[data-zone="sidebar"]')).toBeHidden();
    // The fret pad auto-opened (05 Q1 discoverability) with targets
    // at the ergonomics floor (Apple HIG 44px — recorded call).
    await expect(page.locator('[data-testid="fret-pad"]')).toBeVisible();
    const box = await page
      .locator('[data-testid="fret-pad-button-0"]')
      .boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.width).toBeGreaterThanOrEqual(44);
    // The toolbar toggle closes it and reopens it.
    await page.locator('[data-testid="fret-pad-toggle"]').tap();
    await expect(page.locator('[data-testid="fret-pad"]')).toBeHidden();
    await page.locator('[data-testid="fret-pad-toggle"]').tap();
    await expect(page.locator('[data-testid="fret-pad"]')).toBeVisible();
  });

  test('touch entry: tap a slot, tap a fret — the target lands (05 Q1 flow, owner item 1)', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN the seed's EMPTY measure (m4) — true empty slots only
    // exist where the rhythm says so under content-driven widths.
    const hit = page.locator('.canvas-zone [data-measure-hit="4"]');

    // WHEN the empty cell is tapped (real touch semantics),
    await hit.tap();

    // THEN NOTHING is created — tapping is TARGETING (owner item 1:
    // clicking is targeting, not creating): the cursor lands on the
    // tapped cell and the measure stays empty.
    await expect(
      page.locator('[data-zone="canvas"] [data-measure="4"] .note'),
    ).toHaveCount(0);
    await expect(page.locator('[data-testid="edit-cursor"]')).toBeVisible();

    // AND the pad edits the SELECTION: tap a note's glyph (it
    // selects — glyph taps keep selecting), then the fret digit.
    await page.locator('[data-zone="canvas"] [data-note="m0n0"]').tap();
    await expect(
      page.locator('[data-zone="canvas"] [data-note="m0n0"]'),
    ).toHaveAttribute('data-selected', 'true');
    await page.locator('[data-testid="fret-pad-button-5"]').tap();
    await expect(
      page.locator('[data-zone="canvas"] [data-note="m0n0"]'),
    ).toHaveText('5');

    // AND the empty measure stays bare — no auto-fill, no stray
    // note (the tap targeted it; nothing was created; the auto-fill
    // posture is gone — owner revision).
    await expect(
      page.locator('[data-zone="canvas"] [data-measure="4"] .rest'),
    ).toHaveCount(0);
  });

  test("touch entry: a pad tap with NOTHING selected inserts at the cursor cell (owner-report consistency — the pad shares the keyboard digit's routing)", async ({
    page,
  }) => {
    // The owner's fast-entry report named the keyboard digits; the
    // pad rides the SAME routing (one routing answer, two surfaces —
    // the same "tap a spot, then tap a fret" muscle memory). The
    // click-targeting amendment stands: the bare tap creates nothing.
    await openEditor(page);
    // GIVEN the seed's EMPTY measure (m4) tapped bare — TARGETING:
    // the cursor lands, no selection, no note created:
    const hit = page.locator('.canvas-zone [data-measure-hit="4"]');
    await hit.tap();
    await expect(page.locator('[data-testid="edit-cursor"]')).toBeVisible();
    await expect(
      page.locator('[data-zone="canvas"] [data-measure="4"] .note'),
    ).toHaveCount(0);

    // THEN the pad is LIVE for the bare cursor (the buttons enable —
    // the header says the fret tap inserts at the cursor cell; only
    // the no-selection-AND-no-cursor posture disables them):
    await expect(
      page.locator('[data-testid="fret-pad-selection"]'),
    ).toContainText('cursor');
    await expect(
      page.locator('[data-testid="fret-pad-button-3"]'),
    ).toBeEnabled();

    // WHEN the fret 3 is tapped,
    await page.locator('[data-testid="fret-pad-button-3"]').tap();

    // THEN a note of that fret appears AT the cursor cell (the same
    // fast entry the keyboard digit rides), landing selected:
    await expect(
      page.locator('[data-zone="canvas"] [data-measure="4"] .note'),
    ).toHaveCount(1);
    await expect(
      page.locator('[data-zone="canvas"] [data-note="m4n0"] text'),
    ).toHaveText('3');
    await expect(
      page.locator('[data-zone="canvas"] [data-note="m4n0"]'),
    ).toHaveAttribute('data-selected', 'true');
  });

  test('the sidebar drawer summons over the canvas at phone width', async ({
    page,
  }) => {
    await openEditor(page);
    await expect(page.locator('[data-zone="sidebar"]')).toBeHidden();
    await page.locator('[data-testid="sidebar-toggle"]').tap();
    await expect(page.locator('[data-zone="sidebar"]')).toBeVisible();
    await page.locator('[data-testid="sidebar-toggle"]').tap();
    await expect(page.locator('[data-zone="sidebar"]')).toBeHidden();
  });

  test('the drawer dismisses on a backdrop tap (P3.6 review nit — the toggle is not the only way out)', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN the drawer is summoned:
    await page.locator('[data-testid="sidebar-toggle"]').tap();
    await expect(page.locator('[data-zone="sidebar"]')).toBeVisible();
    await expect(
      page.locator('[data-testid="sidebar-backdrop"]'),
    ).toBeVisible();

    // WHEN the backdrop is tapped LEFT of the drawer (the drawer is
    // right-docked, min(320px, 86vw) wide at 390px — x=20 is canvas
    // territory, the backdrop is the topmost element there):
    await page.locator('[data-testid="sidebar-backdrop"]').tap({
      position: { x: 20, y: 400 },
    });

    // THEN the drawer AND its backdrop are gone:
    await expect(page.locator('[data-zone="sidebar"]')).toBeHidden();
    await expect(page.locator('[data-testid="sidebar-backdrop"]')).toBeHidden();
  });

  test('the fret pad rows wrap below 364px instead of overflowing (320px escape hatch, P3.6 review nit)', async ({
    page,
  }) => {
    // OVERRIDE the describe's 390px: the recorded judgment targets
    // 390px phones (two static rows hold at ≥ 364px — 7×44 targets +
    // 6×6 gaps + 20px padding). At 320px (iPhone SE 1st-gen class) the
    // first row WRAPS — every target stays reachable at the 44px
    // floor; scroll/mis-tap overflow never happens.
    await page.setViewportSize({ width: 320, height: 700 });
    await openEditor(page);
    await expect(page.locator('[data-testid="fret-pad"]')).toBeVisible();

    // No row overflows its box horizontally (the Q1 "error-free" bar —
    // scroll + mis-taps is the failure mode the design refuses):
    const rows = page.locator('[data-testid="fret-pad"] .fret-pad-row');
    await expect(rows).toHaveCount(2);
    for (const row of await rows.all()) {
      const metrics = await row.evaluate((element) => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      }));
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
    }

    // All 13 targets survive at the ergonomics floor:
    for (let fret = 0; fret <= 12; fret += 1) {
      const box = await page
        .locator(`[data-testid="fret-pad-button-${fret}"]`)
        .boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
    }
  });
});

test.describe('placement-path console hygiene (P3.6 review item 1)', () => {
  // Phone-width + touch: the review item is the TOUCH path's entry
  // flow (the DEBUG-PLACE console.error fired on every placeNoteAt —
  // the old tap-to-place surface). Owner item 1 re-shaped the flow:
  // a tap TARGETS (the cursor lands, no note is created); the pad
  // edits the selection (the setSelectedNoteFret surface).
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('touch targeting + fret edit emit NO console output (the DEBUG-PLACE class is gone)', async ({
    page,
  }) => {
    await openEditor(page);
    // Listeners attach POST-boot: the review item is the INTERACTION
    // path (boot-time SW/cache noise is out of scope; the prod build
    // is what `npm run preview` serves — per playwright.config.ts).
    const consoleOutput: string[] = [];
    page.on('console', (message) => consoleOutput.push(message.text()));
    page.on('pageerror', (error) => consoleOutput.push(String(error)));

    // WHEN the touch entry flow runs (empty-cell tap → the cursor
    // lands there and NO note is created — owner item 1; glyph tap →
    // the note selects; fret tap → the pad edits the selection):
    const hit = page.locator('.canvas-zone [data-measure-hit="4"]');
    await hit.tap();
    await expect(
      page.locator('[data-zone="canvas"] [data-measure="4"] .note'),
    ).toHaveCount(0);
    await expect(page.locator('[data-testid="edit-cursor"]')).toBeVisible();
    await page.locator('[data-zone="canvas"] [data-note="m0n0"]').tap();
    await expect(
      page.locator('[data-zone="canvas"] [data-note="m0n0"]'),
    ).toHaveAttribute('data-selected', 'true');
    await page.locator('[data-testid="fret-pad-button-7"]').tap();
    await expect(
      page.locator('[data-zone="canvas"] [data-note="m0n0"]'),
    ).toHaveText('7');

    // THEN nothing rode the console. (The compile-time half of the
    // same fix: the scoped no-console ESLint rule over the
    // interaction surface — eslint.config.js.)
    expect(consoleOutput).toEqual([]);
  });
});

test.describe('print (P3.6, FR-7.2/7.3 + FR-12.1.2 Print slot)', () => {
  test('the header Print slot is live and headless print-to-pdf yields a sane document', async ({
    page,
  }) => {
    await openEditor(page);
    // FR-12.1.2: the Print slot activated with the print stylesheet.
    await expect(page.locator('[data-testid="header-print"]')).toBeEnabled();

    // The print render path is mounted (screen-hidden, print-visible).
    await expect(page.locator('[data-testid="print-score"]')).toBeHidden();
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('[data-testid="print-score"]')).toBeVisible();
    // The print medium forces the LIGHT color scheme (P3.6 review
    // item 2): :root's dark value painted the page-margin canvas dark
    // around the white page — the "dark margin ring" the print
    // stylesheet's color-scheme fix refuses.
    const printColorScheme = await page.evaluate(
      () => getComputedStyle(document.documentElement).colorScheme,
    );
    expect(printColorScheme).toBe('light');
    await expect(
      page.locator('[data-testid="print-score"] svg.print-system').first(),
    ).toBeVisible();
    await expect(page.locator('[data-zone="header"]')).toBeHidden();
    await expect(page.locator('[data-zone="toolbar"]')).toBeHidden();
    await page.emulateMedia({ media: null });

    // The exit criterion's mechanical half: a real headless
    // print-to-pdf — non-trivial document with at least one page
    // (format Letter — the owner-spec stock; the A4 value changed
    // BY DESIGN with the printPagination constants).
    const pdf = await page.pdf({
      format: 'Letter',
      margin: {
        top: '12.7mm',
        right: '12.7mm',
        bottom: '12.7mm',
        left: '12.7mm',
      },
      printBackground: true,
    });
    expect(pdf.length).toBeGreaterThan(4096);
    const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) ?? [])
      .length;
    expect(pages).toBeGreaterThanOrEqual(1);
  });
});
