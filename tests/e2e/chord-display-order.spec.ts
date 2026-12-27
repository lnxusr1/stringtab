/**
 * Chord display-order pins (owner lane, chord-list ordering — 05
 * FR-11.2 amendment / 06 ledger).
 *
 * Owner report (verbatim): "On the editor screen, in the Chord
 * dropdown in the top toolbar as well as the 'key' drop down on the
 * sidebar... are the chords in some sort of understood order? They
 * seem a bit random and thereby not intuitive to find in the list."
 *
 * ASSESSMENT (verified before the ruling): the CHORD lists rendered
 * BUILT_IN_CHORD_LIBRARY's AUTHORING order (insertion order —
 * genuinely arbitrary: open majors, minors, barre, 7ths, sus/add, 7th
 * families). The KEY dropdown renders KEY_SIGNATURE_VOCABULARY,
 * whose order IS the circle of fifths (sharps side then flats side,
 * 'C' once) — an understood order.
 *
 * RULING (05 FR-11.2 amendment): the four chord display lists render
 * ALPHABETICALLY — plain string order through the ONE shared
 * comparator/helper (core/chords/library.ts compareChordSymbols +
 * sortChordShapesForDisplay). These e2e pins hold the RENDERED order
 * on all four surfaces (the vitest env is node — the .tsx components
 * stay e2e-covered, house rule; the pure contract is pinned in
 * library.test.ts). The key dropdown's order is KEPT as-is and pinned
 * here as the circle of fifths — it is NOT alphabetical, by decision.
 *
 * Runs against `npm run preview` (the PROD build) per
 * playwright.config.ts, on the deterministic seed song. Fresh browser
 * contexts carry no custom chords — every list here is the built-in
 * inventory (the merged-list-with-customs path is pinned in
 * chord-manager.spec.ts; the merge rule itself in customChordsStore
 * .test.ts).
 */

import { expect, test, type Locator, type Page } from '@playwright/test';

/** The built-in inventory in DISPLAY order (alphabetical, plain
 *  string order — per root letter the suffix ranks are '#' < '7' <
 *  'b' < 'm' < 's'). Mirrors library.test.ts ALPHABETICAL_ORDER; the
 *  exact-array form is deliberate — a new library shape must arrive
 *  in the display order ON PURPOSE (the pin reddens otherwise). */
const ALPHABETICAL_ORDER: readonly string[] = [
  'A',
  'A7',
  'Am',
  'Am7',
  'Asus2',
  'B7',
  'Bm',
  'Bm7',
  'C',
  'C7',
  'Cmaj7',
  'Csus4',
  'D',
  'D7',
  'Dm',
  'Dm7',
  'Dsus4',
  'E',
  'E7',
  'Em',
  'Em7',
  'F',
  'F7',
  'G',
  'G7',
  'Gsus4',
];

/** The key vocabulary in RENDER order — the circle of fifths (sharps
 *  side, then flats side, 'C' once). KEPT as-is (owner question
 *  answered: this list IS in an understood order; it deliberately
 *  does NOT take the alphabetical comparator). */
const CIRCLE_OF_FIFTHS_ORDER: readonly string[] = [
  'C',
  'G',
  'D',
  'A',
  'E',
  'B',
  'F#',
  'C#',
  'F',
  'Bb',
  'Eb',
  'Ab',
  'Db',
  'Gb',
  'Cb',
];

async function openEditor(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** Right-click an empty position of measure `measureIndex` at the
 *  given fraction of the measure width; the measure menu opens (the
 *  chords.spec.ts helper). */
async function rightClickEmptySlot(
  page: Page,
  measureIndex: number,
  widthFraction: number,
): Promise<void> {
  const hit = page.locator(`.canvas-zone [data-measure-hit="${measureIndex}"]`);
  const box = await hit.boundingBox();
  await hit.click({
    button: 'right',
    position: { x: box!.width * widthFraction, y: box!.height * 0.5 },
  });
  await expect(page.locator('[data-testid="context-menu"]')).toBeVisible();
}

/** Open the chord dialog from the measure menu (m5, an empty slot —
 *  the chord-manager.spec.ts path; the palette + manager ride it). */
async function openChordDialog(page: Page): Promise<void> {
  await rightClickEmptySlot(page, 4, 0.15625);
  await page
    .locator('[data-testid="context-menu"] button', { hasText: 'Chord ▸' })
    .click();
  await page
    .locator('[data-testid="context-menu"] [data-action="chord-insert"]')
    .click();
  await expect(page.locator('[data-testid="chord-dialog"]')).toBeVisible();
}

/** The rendered names of a surface's items via their TEXT, in DOM
 *  order (the toolbar menu's buttons carry the symbol as text). */
async function textOrder(locator: Locator): Promise<string[]> {
  return locator.evaluateAll((elements) =>
    elements.map((element) => element.textContent ?? ''),
  );
}

/** The rendered names via a data attribute with a fixed testid
 *  prefix stripped (the sidebar grid + the manager list). */
async function testIdOrder(
  locator: Locator,
  prefix: string,
): Promise<string[]> {
  return locator.evaluateAll(
    (elements, testIdPrefix) =>
      elements.map((element) =>
        (element.getAttribute('data-testid') ?? '').slice(testIdPrefix.length),
      ),
    prefix,
  );
}

test.describe('chord display order (owner lane)', () => {
  test('the toolbar Chord dropdown lists the library ALPHABETICALLY', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator('[data-testid="toolbar-chord"]').click();
    // The pop is the trigger's following-sibling span (the
    // editor.spec.ts viewport-pin precedent).
    const pop = page
      .locator('[data-testid="toolbar-chord"]')
      .locator('xpath=following-sibling::span[1]');
    await expect(pop.locator('button')).toHaveCount(ALPHABETICAL_ORDER.length);
    // THEN the rendered option order IS the alphabetical list —
    // reversing the shared comparator reddens this pin.
    expect(await textOrder(pop.locator('button'))).toEqual([
      ...ALPHABETICAL_ORDER,
    ]);
  });

  test('the sidebar chord-library grid lists the library ALPHABETICALLY', async ({
    page,
  }) => {
    await openEditor(page);
    // The section starts collapsed (FR-12.3.1) — expand it.
    await page
      .locator('[data-section="chord-library"] .section-toggle')
      .click();
    const grid = page.locator('[data-testid="chord-library-grid"]');
    await expect(grid).toBeVisible();
    expect(
      await testIdOrder(
        grid.locator('button.chord-library-item'),
        'chord-library-',
      ),
    ).toEqual([...ALPHABETICAL_ORDER]);
  });

  test('the chord manager list lists the library ALPHABETICALLY', async ({
    page,
  }) => {
    await openEditor(page);
    await openChordDialog(page);
    await page.locator('[data-testid="chord-dialog-manage"]').click();
    const manager = page.locator('[data-testid="chord-manager"]');
    await expect(manager).toBeVisible();
    const list = manager.locator('[data-testid="chord-manager-list"]');
    expect(
      await testIdOrder(
        list.locator('.chord-manager-item'),
        'chord-manager-item-',
      ),
    ).toEqual([...ALPHABETICAL_ORDER]);
  });

  test('the chord dialog palette lists the library ALPHABETICALLY', async ({
    page,
  }) => {
    await openEditor(page);
    await openChordDialog(page);
    const palette = page.locator('[data-testid="chord-dialog-palette"]');
    const items = palette.locator('[data-chord-shape]');
    expect(await items.count()).toBe(ALPHABETICAL_ORDER.length);
    expect(
      await items.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-chord-shape')),
      ),
    ).toEqual([...ALPHABETICAL_ORDER]);
  });

  test('the key dropdown order is KEPT as the circle of fifths (not alphabetical)', async ({
    page,
  }) => {
    await openEditor(page);
    // The Song section is open by default; the key select renders
    // KEY_SIGNATURE_VOCABULARY as-is — the "—" (no key) option first,
    // then the circle (sharps side, then flats side, 'C' once).
    const options = await textOrder(
      page.locator('[data-testid="song-key"] option'),
    );
    expect(options.slice(1)).toEqual([...CIRCLE_OF_FIFTHS_ORDER]);
    // The ruling's edge, stated: alphabetical order would put 'B'
    // first — the circle does NOT, and must not be "fixed" into it.
    expect(CIRCLE_OF_FIFTHS_ORDER[0]).toBe('C');
  });
});
