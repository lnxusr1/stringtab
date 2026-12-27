/**
 * Instrument-aware chord dialogs e2e (owner report lane, verbatim in
 * src/app/components/chordVoicing.ts): "the insert chords dialog isn't
 * tied to a specific instrument and should be. I have a guitar and
 * banjo track in one of my songs and when I go to the chord manager it
 * always shows the guitar chords, but the chord library in the sidebar
 * it is instrument aware."
 *
 * FIXTURE — the task's TWO-TRACK song: the seed guitar song + a banjo
 * track added through the REAL add-track dialog (the multitrack.spec.ts
 * precedent; FR-12.3.3 — the new track becomes selected, which is the
 * owner's exact scenario: a song carrying a guitar AND a banjo track).
 *
 * SUPERSEDED DECISION (owner report, verbatim): "the chords
 * displaying are correct, but when I click 'Add custom chord...' it
 * goes back to the 6 guitar strings even though I had the 5 string
 * banjo selected." — the authoring box follows the SELECTED TRACK's
 * chord-book convention (the form authors the banjo 4-string box on a
 * banjo track; the six-stop pins below the old guitar-box decision
 * were replaced accordingly — history kept in 05/06, not rewritten).
 *
 * PINS (the task's e2e inventory):
 *  - the banjo track's insert dialog re-voices the palette + preview
 *    (Am: authored [-1, 0, 2, 2, 1, 0] → banjo [2, 2, 1, 2] — the
 *    concrete-shape pin: 4 strings / 4 dots / no caps vs the guitar
 *    track's 6 / 3 / X+2O);
 *  - the manager list + the form preview re-voice likewise; the ADD
 *    FORM shows the 4-string banjo box with the banjo open-string
 *    labels (the chord-book convention — drone omitted);
 *  - the guitar track renders the AUTHORED shape (identity witness —
 *    the library doc's standard-tuning promise); its ADD FORM is the
 *    6-string identity witness;
 *  - submit carries the SYMBOL unchanged (FR-11.1 — symbols are
 *    instrument-agnostic; the derivation re-voices FRETS only);
 *  - a custom chord rides the same re-voicing path (merged library);
 *  - the authoring round trip: a banjo-authored box renders as
 *    authored on banjo (identity) and DERIVES on a guitar track
 *    (palette + list + the mismatched edit form's preview).
 *
 * MUTATION PROOF (derivation consumption): every pin reads the ink of
 * the RENDERED svg (string/dot/marker counts) — a dialog that rendered
 * the raw authored shape on the banjo track would show 6 strings / 3
 * dots for Am and redden the concrete pins here; the unit suite
 * (src/app/components/chordVoicing.test.ts) pins the pipeline these
 * surfaces consume.
 */

import { expect, test, type Locator, type Page } from '@playwright/test';

async function openEditor(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** Right-click an empty position of measure `measureIndex` at the
 *  given fraction of the measure width; the measure menu opens
 *  (the chords.spec.ts helper). */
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

/** Open the insert-chord dialog from the measure menu (m5, an empty
 *  slot — the chords.spec.ts target; "Insert chord…" is never
 *  condition-disabled, so the reopen pins below ride the same slot). */
async function openInsertChordDialog(page: Page): Promise<void> {
  await rightClickEmptySlot(page, 4, 0.15625);
  // The chord rows ride the Chord ▸ family (owner rework).
  await page
    .locator('[data-testid="context-menu"] button', { hasText: 'Chord ▸' })
    .click();
  await page
    .locator('[data-testid="context-menu"] [data-action="chord-insert"]')
    .click();
  await expect(page.locator('[data-testid="chord-dialog"]')).toBeVisible();
}

/** Build the lane's two-track fixture: the seed guitar song + a banjo
 *  track through the real add-track dialog (FR-12.3.3 — the new track
 *  becomes selected). */
async function addBanjoTrack(page: Page): Promise<void> {
  await page.locator('[data-testid="add-track-button"]').click();
  const dialog = page.locator('[data-testid="add-track-dialog"]');
  await expect(dialog).toBeVisible();
  await dialog
    .locator('[data-testid="add-track-instrument"]')
    .selectOption('banjo');
  await dialog.locator('[data-testid="add-track-confirm"]').click();
  await expect(dialog).toHaveCount(0);
}

/** The rendered glyph's ink — the pins' concrete evidence: vertical
 *  line count = string count (the multitrack.spec.ts idiom); dots =
 *  filled circles; X markers = fill-none groups above the nut; O
 *  markers = fill-none circles. */
interface GlyphInk {
  readonly strings: number;
  readonly dots: number;
  readonly muted: number;
  readonly open: number;
}

async function glyphInk(svg: Locator): Promise<GlyphInk> {
  return svg.evaluate((element) => {
    const glyph = element as SVGSVGElement;
    let strings = 0;
    for (const line of glyph.querySelectorAll('line')) {
      if (line.getAttribute('x1') === line.getAttribute('x2')) {
        strings += 1;
      }
    }
    return {
      strings,
      dots: glyph.querySelectorAll('circle[fill="currentColor"]').length,
      muted: glyph.querySelectorAll('g[fill="none"]').length,
      open: glyph.querySelectorAll('circle[fill="none"]').length,
    };
  });
}

/** The ink the authored Am box ([-1, 0, 2, 2, 1, 0]) renders: 6
 *  strings, 3 dots (frets 2/2/1), 1 muted + 2 open caps. */
const AUTHORED_AM: GlyphInk = { strings: 6, dots: 3, muted: 1, open: 2 };

/** The ink the banjo re-voicing of Am ([2, 2, 1, 2] — drone omitted,
 *  every string fretted) renders: 4 strings, 4 dots, no caps. */
const BANJO_VOICED_AM: GlyphInk = { strings: 4, dots: 4, muted: 0, open: 0 };

test.describe('instrument-aware chord dialogs (owner report lane)', () => {
  test('two-track song: the banjo track re-voices dialog + preview + manager; the guitar track keeps the authored box', async ({
    page,
  }) => {
    await openEditor(page);
    await addBanjoTrack(page);

    // --- BANJO TRACK (selected by FR-12.3.3) ------------------------
    await openInsertChordDialog(page);
    const dialog = page.locator('[data-testid="chord-dialog"]');

    // The palette's Am re-voices — the concrete-shape pin: authored
    // [-1, 0, 2, 2, 1, 0] → banjo [2, 2, 1, 2].
    await expect
      .poll(async () =>
        glyphInk(
          dialog.locator(
            '[data-testid="chord-dialog-palette"] [data-chord-shape="Am"] svg',
          ),
        ),
      )
      .toEqual(BANJO_VOICED_AM);

    // The preview re-voices through the same derived list:
    await dialog.locator('[data-testid="chord-dialog-input"]').fill('Am');
    expect(
      await glyphInk(
        dialog.locator('[data-testid="chord-dialog-preview"] svg'),
      ),
    ).toEqual(BANJO_VOICED_AM);

    // SUBMIT carries the SYMBOL unchanged (FR-11.1 — the derivation
    // re-voices frets, never the symbol):
    await dialog.locator('[data-testid="chord-dialog-ok"]').click();
    await expect(page.locator('.canvas-zone [data-chord="c4p2i0"]')).toHaveText(
      'Am',
    );

    // --- MANAGER (opened inside the dialog — its only open path) ---
    await openInsertChordDialog(page);
    await dialog.locator('[data-testid="chord-dialog-manage"]').click();
    const manager = page.locator('[data-testid="chord-manager"]');
    await expect(manager).toBeVisible();
    await manager.locator('[data-testid="chord-manager-search"]').fill('Am');
    // The list glyph re-voices like the palette:
    expect(
      await glyphInk(
        manager.locator('[data-testid="chord-manager-item-Am"] svg'),
      ),
    ).toEqual(BANJO_VOICED_AM);

    // The FORM authors the SELECTED TRACK's chord-book box (owner
    // report supersedes the guitar-box decision): the banjo add form
    // shows the 4-string box — drone omitted — with the banjo
    // open-string labels, seeded with the derived Am voicing
    // ([-1, 0, 2, 2, 1, 0] on guitar → [2, 2, 1, 2] here):
    await manager.locator('[data-testid="chord-manager-add"]').click();
    const form = manager.locator('[data-testid="chord-manager-form"]');
    await expect(form.locator('[data-testid^="chord-neck-stop-"]')).toHaveCount(
      4,
    );
    await expect(form.locator('[data-testid="chord-neck-stop-4"]')).toHaveCount(
      0,
    );
    await expect(
      form.locator('[data-testid="chord-neck-stop-0"]'),
    ).toHaveAttribute('aria-label', 'String D — fret 2');
    await expect(
      form.locator('[data-testid="chord-neck-stop-1"]'),
    ).toHaveAttribute('aria-label', 'String G — fret 2');
    await expect(
      form.locator('[data-testid="chord-neck-stop-2"]'),
    ).toHaveAttribute('aria-label', 'String B — fret 1');
    await expect(
      form.locator('[data-testid="chord-neck-stop-3"]'),
    ).toHaveAttribute('aria-label', 'String D — fret 2');
    // The note states the convention explicitly (the shipped wording):
    const note = form.locator('[data-testid="chord-form-note"]');
    await expect(note).toContainText('chord-book string set');
    await expect(note).toContainText(
      'banjo omits the 5th drone string, as every banjo chord book does',
    );
    await expect(note).toContainText('6-string box untouched');
    // The preview re-voices the authored box for the selected track —
    // identity here (the box IS the banjo diagram tuning):
    expect(
      await glyphInk(form.locator('[data-testid="chord-manager-preview"] svg')),
    ).toEqual(BANJO_VOICED_AM);

    // Clean close (form → manager → dialog):
    await form.locator('[data-testid="chord-manager-cancel"]').click();
    await manager.locator('[data-testid="chord-manager-close"]').click();
    await dialog.locator('[data-testid="chord-dialog-cancel"]').click();
    await expect(dialog).toHaveCount(0);

    // --- GUITAR TRACK: the identity witness -------------------------
    await page.locator('[data-testid="track-row-seed-guitar"]').click();
    await openInsertChordDialog(page);
    // The palette renders the AUTHORED Am box — untouched (the
    // library doc's promise: standard tuning keeps the book shapes):
    expect(
      await glyphInk(
        dialog.locator(
          '[data-testid="chord-dialog-palette"] [data-chord-shape="Am"] svg',
        ),
      ),
    ).toEqual(AUTHORED_AM);
    await dialog.locator('[data-testid="chord-dialog-input"]').fill('Am');
    expect(
      await glyphInk(
        dialog.locator('[data-testid="chord-dialog-preview"] svg'),
      ),
    ).toEqual(AUTHORED_AM);
  });

  test('a custom chord rides the same re-voicing on the banjo track', async ({
    page,
  }) => {
    await openEditor(page);
    await addBanjoTrack(page);
    await openInsertChordDialog(page);
    const dialog = page.locator('[data-testid="chord-dialog"]');

    // Add a custom chord through the manager (the default box is the
    // Am voicing DERIVED into the banjo chord-book box — [2, 2, 1, 2]
    // on banjo, authored against the banjo reference):
    await dialog.locator('[data-testid="chord-dialog-manage"]').click();
    const manager = page.locator('[data-testid="chord-manager"]');
    await manager.locator('[data-testid="chord-manager-add"]').click();
    const form = manager.locator('[data-testid="chord-manager-form"]');
    await form.locator('[data-testid="chord-manager-name"]').fill('Gadd9');
    await form.locator('[data-testid="chord-manager-save"]').click();

    // The list glyph rides the re-voicing path (custom shapes go
    // through the identical derivation):
    expect(
      await glyphInk(
        manager.locator('[data-testid="chord-manager-item-Gadd9"] svg'),
      ),
    ).toEqual(BANJO_VOICED_AM);

    await manager.locator('[data-testid="chord-manager-close"]').click();
    // The palette rides it too — and clicking it inserts the SYMBOL
    // unchanged (FR-11.1):
    const paletteItem = dialog.locator(
      '[data-testid="chord-dialog-palette"] [data-chord-shape="Gadd9"]',
    );
    await expect(paletteItem).toHaveCount(1);
    expect(await glyphInk(paletteItem.locator('svg'))).toEqual(BANJO_VOICED_AM);
    await paletteItem.click();
    await expect(
      dialog.locator('[data-testid="chord-dialog-input"]'),
    ).toHaveValue('Gadd9');
    await dialog.locator('[data-testid="chord-dialog-ok"]').click();
    await expect(page.locator('.canvas-zone [data-chord="c4p2i0"]')).toHaveText(
      'Gadd9',
    );
  });

  test('authoring round trip: a banjo-authored box renders on banjo and derives on guitar', async ({
    page,
  }) => {
    await openEditor(page);
    await addBanjoTrack(page);
    await openInsertChordDialog(page);
    const dialog = page.locator('[data-testid="chord-dialog"]');

    // --- AUTHOR on the banjo track: the 4-string chord-book box ----
    await dialog.locator('[data-testid="chord-dialog-manage"]').click();
    const manager = page.locator('[data-testid="chord-manager"]');
    await manager.locator('[data-testid="chord-manager-add"]').click();
    const form = manager.locator('[data-testid="chord-manager-form"]');
    await form.locator('[data-testid="chord-manager-name"]').fill('BanjoBox');
    // Author one fret through the neck (the low D string → fret 1 on
    // top of the seeded [2, 2, 1, 2] → [1, 2, 1, 2]):
    await form.locator('[data-testid="chord-neck-cell-0-1"]').click();
    await expect(
      form.locator('[data-testid="chord-neck-stop-0"]'),
    ).toHaveAttribute('aria-label', 'String D — fret 1');
    await form.locator('[data-testid="chord-manager-save"]').click();

    // SUBMIT: the manager list shows it — the list glyph renders the
    // authored box AS AUTHORED on banjo (the identity re-voicing: the
    // target tuning equals the entry's reference):
    const item = manager.locator('[data-testid="chord-manager-item-BanjoBox"]');
    await expect(item).toBeVisible();
    expect(await glyphInk(item.locator('svg'))).toEqual({
      strings: 4,
      dots: 4,
      muted: 0,
      open: 0,
    });

    await manager.locator('[data-testid="chord-manager-close"]').click();
    await dialog.locator('[data-testid="chord-dialog-cancel"]').click();
    await expect(dialog).toHaveCount(0);

    // --- SIDEBAR (review round 76dcb75 fix): the grid rides the
    // shape's OWN authoring reference — BanjoBox renders the authored
    // box here too. The guitar-referenced derivation used to measure
    // its pitch classes against E A D G and show a NON-chord diagram
    // on the banjo track:
    // The sidebar section is COLLAPSED by default — open it:
    await page
      .locator('[data-section="chord-library"] .section-toggle')
      .click();
    const sidebarGlyph = page.locator(
      '[data-testid="chord-library-BanjoBox"] svg',
    );
    await expect(sidebarGlyph).toHaveCount(1);
    expect(await glyphInk(sidebarGlyph)).toEqual({
      strings: 4,
      dots: 4,
      muted: 0,
      open: 0,
    });

    // --- GUITAR TRACK: the custom chord DERIVES --------------------
    await page.locator('[data-testid="track-row-seed-guitar"]').click();
    await openInsertChordDialog(page);
    // The palette carries it, derived for guitar (the banjo box's
    // chord tones {D#, A, C, E} voiced on the 6 strings →
    // [0, 0, 2, 2, 1, 0]: 6 strings / 3 dots / 3 open caps):
    const paletteItem = dialog.locator(
      '[data-testid="chord-dialog-palette"] [data-chord-shape="BanjoBox"]',
    );
    await expect(paletteItem).toHaveCount(1);
    expect(await glyphInk(paletteItem.locator('svg'))).toEqual({
      strings: 6,
      dots: 3,
      muted: 0,
      open: 3,
    });

    // The manager list derives it through the same path:
    await dialog.locator('[data-testid="chord-dialog-manage"]').click();
    expect(
      await glyphInk(
        manager.locator('[data-testid="chord-manager-item-BanjoBox"] svg'),
      ),
    ).toEqual({ strings: 6, dots: 3, muted: 0, open: 3 });

    // The EDIT form on a mismatched track: the box stays the entry's
    // OWN chord-book set (4 stops, banjo labels — the stored frets
    // only make sense in their box; recorded judgment), while the
    // preview RE-VOICES for the selected track (the derivation, live):
    await manager
      .locator('[data-testid^="chord-manager-edit-"]')
      .first()
      .click();
    const editForm = manager.locator('[data-testid="chord-manager-form"]');
    await expect(
      editForm.locator('[data-testid^="chord-neck-stop-"]'),
    ).toHaveCount(4);
    await expect(
      editForm.locator('[data-testid="chord-neck-stop-0"]'),
    ).toHaveAttribute('aria-label', 'String D — fret 1');
    expect(
      await glyphInk(
        editForm.locator('[data-testid="chord-manager-preview"] svg'),
      ),
    ).toEqual({ strings: 6, dots: 3, muted: 0, open: 3 });
    await editForm.locator('[data-testid="chord-manager-cancel"]').click();

    // The guitar track's ADD FORM: the 6-string IDENTITY WITNESS —
    // standard guitar renders the 6-string box untouched (the
    // library doc's promise; the default box is the authored Am):
    await manager.locator('[data-testid="chord-manager-add"]').click();
    const addForm = manager.locator('[data-testid="chord-manager-form"]');
    await expect(
      addForm.locator('[data-testid^="chord-neck-stop-"]'),
    ).toHaveCount(6);
    await expect(
      addForm.locator('[data-testid="chord-neck-stop-6"]'),
    ).toHaveCount(0);
    await expect(
      addForm.locator('[data-testid="chord-neck-stop-0"]'),
    ).toHaveAttribute('aria-label', 'String E — muted');
    await expect(
      addForm.locator('[data-testid="chord-neck-stop-5"]'),
    ).toHaveAttribute('aria-label', 'String e — open');

    await manager.locator('[data-testid="chord-manager-close"]').click();
    await dialog.locator('[data-testid="chord-dialog-cancel"]').click();
    await expect(dialog).toHaveCount(0);
  });
});
