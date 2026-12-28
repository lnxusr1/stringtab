/**
 * P1.6/P1.7 editor e2e (runs against `npm run preview` — the PROD
 * build — per playwright.config.ts; the editor is the main view in
 * prod, not dev-gated).
 *
 * The seed song (state/seedEditorSong.ts) is deterministic:
 *  - m0: 4 quarters (full), m1: 2 quarters + half empty,
 *  - m2: half + half, m3: eighths + quarters.
 * Tests mutate the document, so each test starts from a fresh
 * page load (fresh store state).
 */

import { expect, test } from '@playwright/test';
import type { TabDocument } from '../../src/core/model/types';
import { buildSeededDocument, seedSongs } from './seed-songs';

async function openEditor(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** A seeded document whose track tuning FAILS the custom-tuning
 *  contract: 17 strings — past MAX_TUNING_STRINGS. The cache read's
 *  structural validation (isDocumentValid) does not range-check tuning
 *  counts, so the tampered record survives to the editor; the tuning
 *  editor then seeds it and must render the validation error exactly
 *  once (the double-render bug this pins — review round item 2). */
function poisonedTuningDocument(): TabDocument {
  const base = buildSeededDocument(1);
  const stringCount = 17;
  return {
    ...base,
    tracks: [
      {
        ...base.tracks[0],
        instrument: {
          ...base.tracks[0].instrument,
          tuning: {
            strings: Array.from(
              { length: stringCount },
              (_unused, index) => 40 + index,
            ),
            names: Array.from(
              { length: stringCount },
              (_unused, index) => `S${index}`,
            ),
          },
        },
      },
    ],
  };
}

test.describe('editor shell (P1.10)', () => {
  test('renders the five chrome zones as the main view', async ({ page }) => {
    await openEditor(page);
    await expect(page.locator('[data-zone="header"]')).toBeVisible();
    await expect(page.locator('[data-zone="toolbar"]')).toBeVisible();
    await expect(page.locator('[data-zone="sidebar"]')).toBeVisible();
    await expect(page.locator('[data-zone="canvas"]')).toBeVisible();
    await expect(page.locator('[data-zone="statusbar"]')).toBeVisible();
    // The P1.5 render demo stays reachable but is NOT the main view.
    await expect(
      page.locator('[data-zone="canvas"] [data-testid="score-svg"]'),
    ).toBeVisible();
  });

  test('sidebar sections collapse (FR-12.3.1) and chord library starts collapsed', async ({
    page,
  }) => {
    await openEditor(page);
    const chordToggle = page.locator(
      '[data-section="chord-library"] .section-toggle',
    );
    await expect(chordToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(
      page.locator('[data-section="chord-library"] .section-body'),
    ).toHaveCount(0);
    await chordToggle.click();
    await expect(chordToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(
      page.locator('[data-section="chord-library"] .section-body'),
    ).toBeVisible();
  });

  test('tempo stepper updates the document tempo (FR-12.2.1)', async ({
    page,
  }) => {
    await openEditor(page);
    await expect(page.locator('[data-testid="tempo-value"]')).toHaveValue(
      '120 BPM',
    );
    await page
      .locator(
        '[data-testid="tempo-stepper"] button[aria-label="Increase tempo"]',
      )
      .click();
    await expect(page.locator('[data-testid="tempo-value"]')).toHaveValue(
      '130 BPM',
    );
    // The − button resets (the readout is display-only text now —
    // owner decision 2026-12-26 removed the hidden reset click).
    await page
      .locator(
        '[data-testid="tempo-stepper"] button[aria-label="Decrease tempo"]',
      )
      .click();
    await expect(page.locator('[data-testid="tempo-value"]')).toHaveValue(
      '120 BPM',
    );
    await expect(page.locator('[data-testid="tempo-value"]')).not.toHaveRole(
      'button',
    );
  });
});

test.describe('mouse-first editing (P1.6)', () => {
  test('clicking an empty cell is TARGETING — no note appears, the cursor sits there (owner item 1)', async ({
    page,
  }) => {
    await openEditor(page);
    // The seed's EMPTY measure (m4) carries the true empty slots
    // (the box spans the full 16-slot grid — the seed just writes no
    // rhythm into it).
    const measureHit = page.locator('.canvas-zone [data-measure-hit="4"]');
    await expect(measureHit).toBeVisible();
    const box = await measureHit.boundingBox();
    expect(box).not.toBeNull();
    // Region 7's centre (fraction 7.5/16 — the region-floor mapping's
    // robust interior; the pre-fix 0.5 was the tick-grid column's
    // centre = the boundary between drawn regions 7 and 8).
    await measureHit.click({
      position: { x: box!.width * (7.5 / 16), y: box!.height * 0.5 },
    });
    // OWNER ITEM 1 (specs/05 FR-3.2.1): clicking is targeting, not
    // creating — "the likelihood of a zero fret number being the
    // correct value is very low so we'd be changing it as often as
    // it'd be right." NO note is placed (the old click-placement is
    // gone); the cursor lands on the clicked cell instead — pin the
    // cursor testid's position (inside the measure's span).
    await expect(
      page.locator('.canvas-zone [data-measure="4"] .note'),
    ).toHaveCount(0);
    await expect(
      page.locator('.canvas-zone [data-measure="4"] .rest'),
    ).toHaveCount(0);
    const cursor = page.locator('[data-testid="edit-cursor"]');
    await expect(cursor).toBeVisible();
    const cursorBox = await cursor.boundingBox();
    expect(cursorBox).not.toBeNull();
    expect(cursorBox!.x).toBeGreaterThanOrEqual(box!.x - 2);
    expect(cursorBox!.x).toBeLessThanOrEqual(box!.x + box!.width);
    // AND the click mints no command (the undo stack stays clean).
    await expect(page.locator('[data-testid="undo"]')).toBeDisabled();
  });
  test('clicking another string inside an occupied slot targets the cell — the menu flyout stacks the member (owner item 1)', async ({
    page,
  }) => {
    await openEditor(page);
    // m0 slot 0 holds the onset on the TOP line; the hit rect spans
    // the staff band (6 lines, 5 spacings): line 3 sits at 3/5 of the
    // band, and mid-slot-0 at half a slot width in.
    const measureHit = page.locator('.canvas-zone [data-measure-hit="0"]');
    const box = await measureHit.boundingBox();
    expect(box).not.toBeNull();
    const slotX = box!.width / 32; // mid-slot-0 of a 16-slot measure
    const lineY = box!.height * 0.6;

    // OWNER ITEM 1: a plain click on the cell is TARGETING — the
    // covering note is string 5 (top line); clicking a lower line
    // inside the same slot no longer stacks anything (the chord
    // entry moved to the explicit menu path); the cursor lands on
    // the cell and the measure is untouched.
    await measureHit.click({ position: { x: slotX, y: lineY } });
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(4);
    await expect(page.locator('[data-testid="edit-cursor"]')).toBeVisible();

    // The explicit insert path: right-click the cell (off the glyph —
    // the measure menu opens over ANY cell) → "Insert note ▸" (the
    // cell-scope flyout — named by scope after the owner rework) → a
    // number stacks a chord member on the free string at the
    // occupied onset, carrying the clicked fret.
    await measureHit.click({
      button: 'right',
      position: { x: slotX, y: lineY },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-fret"]').click();
    await menu.locator('[data-action="set-fret-5"]').click();
    await expect(page.locator('[data-testid="context-menu"]')).toHaveCount(0);
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(5);
    await expect(
      page.locator('.canvas-zone [data-note="m0n1"]'),
    ).toHaveAttribute('data-selected', 'true');
    // Both glyphs sit at the SAME x (one stem, two strings) — compare
    // the fret-number text (the member's group also carries its
    // selection highlight, which is wider than the glyph).
    const onset = await page
      .locator('.canvas-zone [data-note="m0n0"] text')
      .boundingBox();
    const member = await page
      .locator('.canvas-zone [data-note="m0n1"] text')
      .boundingBox();
    expect(onset).not.toBeNull();
    expect(member).not.toBeNull();
    expect(Math.abs(onset!.x - member!.x)).toBeLessThan(4);
    // AND the member carries the flyout's fret (the addChordMemberAt
    // follow-through — owner item 1's insert path never drops the
    // chosen number).
    await expect(
      page.locator('.canvas-zone [data-note="m0n1"] text'),
    ).toHaveText('5');

    // Clicking the string the run already carries still SELECTS that
    // member (glyph clicks keep selecting as today — never stacks a
    // third). The member's selection highlight paints over the hit
    // rect at that point (a note click by design), so the click is
    // forced past actionability.
    await measureHit.click({
      position: { x: slotX, y: lineY },
      force: true,
    });
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(5);
    await expect(
      page.locator('.canvas-zone [data-note="m0n1"]'),
    ).toHaveAttribute('data-selected', 'true');
  });
  test('placement never auto-fills the measure remainder (the insert path)', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN the empty measure (m4):
    const measureHit = page.locator('.canvas-zone [data-measure-hit="4"]');
    const box = await measureHit.boundingBox();
    expect(box).not.toBeNull();

    // WHEN a note is inserted at a cell (the left click TARGETS the
    // cell; the measure menu's "Insert note ▸" flyout places at the
    // CLICKED cell — the retired "Insert note at cursor…" row's
    // target: the click moves the cursor there anyway, owner rework).
    // Region 7's centre (fraction 7.5/16 — the region-floor mapping's
    // robust interior; the pre-fix 0.5 rode the drawn regions 7/8
    // boundary):
    await measureHit.click({
      position: { x: box!.width * (7.5 / 16), y: box!.height * 0.5 },
    });
    await measureHit.click({
      button: 'right',
      position: { x: box!.width * (7.5 / 16), y: box!.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await menu.locator('[data-action="insert-fret"]').click();
    await menu.locator('[data-action="set-fret-5"]').click();

    // THEN the measure takes exactly the one note at the clicked
    // cell — the empty cells before it stay bare staff (no auto-rest,
    // no auto-fill of the remainder; owner revision: the measure
    // filled itself and editing meant deleting the fill).
    await expect(
      page.locator('.canvas-zone [data-measure="4"] .note'),
    ).toHaveCount(1);
    await expect(
      page.locator('.canvas-zone [data-measure="4"] .rest'),
    ).toHaveCount(0);

    // AND undo removes the placement — one command, one undo entry.
    await page.locator('[data-testid="undo"]').click();
    await expect(
      page.locator('.canvas-zone [data-measure="4"] .note'),
    ).toHaveCount(0);
  });
  test('the insert path never overflows the measure — the placed note clamps to the span (owner item 1 path)', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN m1 (two quarters at onsets 0 and 4 — slots 8..15 bare)
    // and the toolbar's duration picker set to WHOLE: the picker
    // never gates placement (the placed duration derives from the
    // spacing — the unit pins "derives the placed duration from the
    // spacing, not the picker").
    await page.locator('[data-testid="default-duration"]').click();
    await page
      .locator('[data-testid="default-duration-pop"] button', {
        hasText: 'Whole',
      })
      .click();
    const measureHit = page.locator('.canvas-zone [data-measure-hit="1"]');
    const box = await measureHit.boundingBox();
    expect(box).not.toBeNull();

    // WHEN a note is inserted at slot 12 (the gap's tail — the span
    // the cell leaves is 4 slots, far narrower than a whole). The
    // click lands on region 12's CENTRE (fraction (12 + 0.5)/16 →
    // v = 12.5 — the region-floor mapping's robust interior). The
    // pre-fix (12 + 1)/16 was the tick-grid column's centre = the
    // BOUNDARY between drawn regions 12 and 13 under the origin fix.
    await measureHit.click({
      position: { x: box!.width * (12.5 / 16), y: box!.height * 0.5 },
    });
    await measureHit.click({
      button: 'right',
      position: { x: box!.width * (12.5 / 16), y: box!.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await menu.locator('[data-action="insert-fret"]').click();
    await menu.locator('[data-action="set-fret-3"]').click();

    // THEN the note lands at the cell (clamped to the span — a whole
    // would overflow, the planner never produces one), the measure
    // stays LEGAL (the overfull guard's error line stays away) and
    // the placed note is selected (cursor-consistent).
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(3);
    await expect(
      page.locator('[data-testid="canvas-layout-error"]'),
    ).toHaveCount(0);
    await expect(
      page.locator('.canvas-zone [data-measure="1"] [data-note="m1n2"]'),
    ).toHaveAttribute('data-selected', 'true');
  });

  test('the cell flyout places at the CLICKED cell — not the cursor cell (owner rework: the at-cursor row retired)', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN the cursor parked on m4's cell at region 3's centre
    // (fraction 3.5/16 — the left click targeted it, no note was
    // created; the pre-fix 0.25 rode the drawn regions 3/4 boundary):
    const measureHit = page.locator('.canvas-zone [data-measure-hit="4"]');
    const box = await measureHit.boundingBox();
    expect(box).not.toBeNull();
    await measureHit.click({
      position: { x: box!.width * (3.5 / 16), y: box!.height * 0.5 },
    });
    await expect(
      page.locator('.canvas-zone [data-measure="4"] .note'),
    ).toHaveCount(0);
    await expect(page.locator('[data-testid="edit-cursor"]')).toBeVisible();

    // WHEN the measure menu opens over a DIFFERENT cell of the same
    // measure and "Insert note ▸" inserts fret 3 — Region 11's
    // centre (fraction 11.5/16 — robust interior; the pre-fix 0.75
    // rode the drawn regions 11/12 boundary). The retired "Insert
    // note at cursor…" row's target is THIS row now: the click moves
    // the cursor to where it lands, so the cell-scope flyout already
    // places at the clicked cell (owner report: the cursor row was
    // "unnecessary and uninituitive").
    await measureHit.click({
      button: 'right',
      position: { x: box!.width * (11.5 / 16), y: box!.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-fret"]').click();
    await menu.locator('[data-action="set-fret-3"]').click();

    // THEN the note lands AT THE CLICKED CELL (region 11 — NOT the
    // cursor's region 3), carrying the chosen fret:
    const placed = page.locator('.canvas-zone [data-measure="4"] .note');
    await expect(placed).toHaveCount(1);
    await expect(placed).toHaveText('3');
    // The glyph centres on region 11's tick column (the regions are
    // tick-centred), and the cursor FOLLOWS the right-click to
    // region 11: the owner's selection report (item 1) rules that a
    // right click ACTIVATES the cell it targets, like a left one —
    // the pre-fix posture ("the right-click only opened the menu, it
    // never moved the cursor") is superseded.
    const slotWidth = box!.width / 16;
    const regionCentre = (region: number): number =>
      box!.x + (region + 0.5) * slotWidth;
    const placedBox = await placed.boundingBox();
    expect(placedBox).not.toBeNull();
    expect(
      Math.abs(placedBox!.x + placedBox!.width / 2 - regionCentre(11)),
    ).toBeLessThan(12);
    const cursorBox = await page
      .locator('[data-testid="edit-cursor"]')
      .boundingBox();
    expect(cursorBox).not.toBeNull();
    expect(
      Math.abs(cursorBox!.x + cursorBox!.width / 2 - regionCentre(11)),
    ).toBeLessThan(12);

    // AND the note-scope surface: right-clicking the note's glyph
    // opens the NOTE menu — "Set fret ▸" is LIVE over the note (the
    // note-scope flyout sets the selected note's fret; the retired
    // row's occupied-gate shrug is gone — a note right-click is a
    // select + set surface, never a dead insert row).
    await page
      .locator('.canvas-zone [data-note="m4n0"]')
      .click({ button: 'right' });
    const menu2 = page.locator('[data-testid="context-menu"]');
    await expect(menu2).toBeVisible();
    const row = menu2.locator('[data-action="insert-fret"]');
    await expect(row).toBeEnabled();
    await row.click();
    await menu2.locator('[data-action="set-fret-7"]').click();
    await expect(page.locator('.canvas-zone [data-note="m4n0"]')).toHaveText(
      '7',
    );
  });
  test('right-click on a note opens the menu with scope labels', async ({
    page,
  }) => {
    await openEditor(page);
    await page
      .locator('.canvas-zone [data-note="m0n0"]')
      .click({ button: 'right' });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    // FR-12.8.2: scope-labeled rows.
    await expect(menu.locator('[data-scope-header="note"]')).toHaveText('Note');
    await expect(
      menu.locator('[data-action="cut"][data-scope="note"]'),
    ).toBeVisible();
    await expect(
      menu.locator('[data-action="delete-note"][data-scope="note"]'),
    ).toContainText('Delete note');
    // FR-12.8.2: the delete-note row carries the shortcut.
    await expect(
      menu.locator('[data-action="delete-note"] .menu-shortcut'),
    ).toHaveText('Del');
    // P3.2: the technique entry is live (FR-4.x submenu). The old
    // dead "Properties…" placeholder row is gone (nothing behind it).
    await expect(menu.locator('[data-action="technique"]')).toBeEnabled();
    await expect(menu.locator('[data-action="insert-fret"]')).toBeEnabled();
    // The measure families are SYMMETRIC (owner rework): the note
    // menu carries them too — the delete-measure row rides the
    // Measure ▸ family flyout now.
    await menu.locator('button', { hasText: 'Measure ▸' }).click();
    await expect(menu.locator('[data-action="delete-measure"]')).toBeEnabled();
    // Right-click also selected the note (TablEdit-style).
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"]'),
    ).toHaveAttribute('data-selected', 'true');
  });

  test('the sidebar changes the song signature and key', async ({ page }) => {
    await openEditor(page);
    // ONE dropdown per property (owner review): a GROWING signature
    // fits the seed's full measures: 5/4 applies (capacity 20 >= 16).
    await page
      .locator('[data-testid="song-time-signature"]')
      .selectOption('5/4');
    await expect(
      page.locator('[data-testid="song-time-signature"]'),
    ).toHaveValue('5/4');
    // The song key is a sidebar control too (circle-of-fifths
    // vocabulary; "—" removes the opening key event).
    await page.locator('[data-testid="song-key"]').selectOption('G');
    await expect(page.locator('[data-testid="song-key"]')).toHaveValue('G');
    // SHRINKING below the notes' span is refused inline (fit gate,
    // owner bug report): 3/4 (12 slots) cannot hold m0's 16-slot
    // content — and the dropdown keeps its applied value.
    await page
      .locator('[data-testid="song-time-signature"]')
      .selectOption('3/4');
    await expect(page.locator('[data-testid="song-ts-refusal"]')).toBeVisible();
    await expect(
      page.locator('[data-testid="song-time-signature"]'),
    ).toHaveValue('5/4');
  });

  test('custom tunings save into the dropdown and reuse across tracks', async ({
    page,
  }) => {
    await openEditor(page);
    const select = page.locator('[data-testid="track-tuning-select"]');
    await select.selectOption('__editor__');
    // Diverge from the stock preset so the saved tuning (not the
    // preset) is what the dropdown reflects.
    await page.locator('[data-testid="tuning-string-0"]').selectOption('43');
    await page.locator('[data-testid="tuning-save-name"]').fill('Drop-C test');
    await page.locator('[data-testid="tuning-editor-apply"]').click();
    // The saved entry rides an optgroup; the editor entry sits last.
    await expect(
      select.locator('optgroup[label="Saved tunings"] option'),
    ).toHaveCount(1);
    const savedValue = await select
      .locator('optgroup[label="Saved tunings"] option')
      .evaluate((el) => (el as HTMLSelectElement).value);
    // The dropdown reflects the saved tuning as active.
    await expect(select).toHaveValue(savedValue);
    // A second track reuses the saved tuning from its own dropdown.
    await page.locator('[data-testid="add-track-button"]').click();
    const dialog = page.locator('[data-testid="add-track-dialog"]');
    await dialog
      .locator('[data-testid="add-track-instrument"]')
      .selectOption('guitar');
    await dialog.locator('[data-testid="add-track-confirm"]').click();
    await expect(dialog).toHaveCount(0);
    await expect(select).toHaveCount(1);
    await select.selectOption(savedValue);
    await expect(select).toHaveValue(savedValue);
  });

  test('Manage Instruments opens the registry inventory', async ({ page }) => {
    await openEditor(page);
    await page.locator('[data-testid="manage-instruments-button"]').click();
    const dialog = page.locator('[data-testid="instrument-inventory"]');
    await expect(dialog).toBeVisible();
    // The registry's fretted instruments, TRIMMED to one compact line
    // each (owner space budget): name + default-tuning string count.
    // The preset family (preset names, per-preset counts, the default
    // marker) is information this window can't act on — Add-track owns
    // preset choice (the default preset pre-selects there).
    await expect(dialog).toContainText('Banjo');
    await expect(dialog).toContainText('5 strings'); // Banjo's default Open G
    await expect(dialog).not.toContainText('DADGAD');
    await expect(dialog).not.toContainText('— default');
    // Roster swap (owner decision, 06 ledger): SEVEN built-in rows —
    // the count survives the swap (the 12-string out, the dobro in);
    // one row per built-in is the trim lane's contract.
    await expect(dialog.locator('.inventory-built-in-row')).toHaveCount(7);
    await expect(dialog).toContainText('Dobro');
    await expect(dialog).not.toContainText('12-String');
    await page.locator('[data-testid="instrument-inventory-close"]').click();
    await expect(dialog).toHaveCount(0);
  });

  test('the roster swap reaches the Add-track picker: Dobro in, 12-String gone', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator('[data-testid="add-track-button"]').click();
    const dialog = page.locator('[data-testid="add-track-dialog"]');
    const instrument = dialog.locator('[data-testid="add-track-instrument"]');
    // The picker reads the registry — the swap shows up with no
    // dialog-specific logic (the P5.15 chain, re-proven for the
    // roster lane):
    await expect(
      instrument.locator('option', { hasText: 'Dobro' }),
    ).toHaveCount(1);
    await expect(
      instrument.locator('option', { hasText: '12-String' }),
    ).toHaveCount(0);
    // Selecting the dobro drives the tuning dropdown with its two
    // presets, the default (Open G) pre-selected (FR-12.3.3):
    await instrument.selectOption({ label: 'Dobro' });
    await expect(
      dialog.locator('[data-testid="add-track-tuning"] option'),
    ).toHaveCount(2);
    await expect(
      dialog.locator('[data-testid="add-track-tuning"]'),
    ).toHaveValue('open-g');
  });

  test('the custom tuning editor applies per-string tunings (FR-8.1.3)', async ({
    page,
  }) => {
    await openEditor(page);
    const select = page.locator('[data-testid="track-tuning-select"]');
    await select.selectOption('__editor__');
    const dialog = page.locator('[data-testid="tuning-editor"]');
    await expect(dialog).toBeVisible();
    // Retune string 1 and shrink the instrument to a single string:
    // the orphan gate must fire on apply (string-1 notes exist).
    await page.locator('[data-testid="tuning-string-0"]').selectOption('43');
    // 6 strings → 5 orphans the seed's string-5 notes (m0n0, m1n0).
    await page.locator('[data-testid="tuning-strings-minus"]').click();
    await expect(page.locator('[data-testid="migration-dialog"]')).toHaveCount(
      0,
    );
    await page.locator('[data-testid="tuning-editor-apply"]').click();
    await expect(page.locator('[data-testid="migration-dialog"]')).toHaveCount(
      1,
    );
    await page.locator('[data-testid="migration-keep"]').click();
    await expect(select).toHaveValue('custom');
    // keep: the string-5 notes drop; the rest re-index (m0 keeps 3,
    // m1 keeps 1).
    await expect(
      page.locator('[data-zone="canvas"] [data-note^="m0n"]'),
    ).toHaveCount(3);
    await expect(
      page.locator('[data-zone="canvas"] [data-note^="m1n"]'),
    ).toHaveCount(1);
  });

  test('the tuning editor renders poisoned-seed validation errors ONCE (single presentation owner)', async ({
    page,
  }) => {
    // GIVEN a cached song whose track tuning FAILS the custom-tuning
    // contract (tampered record — the cache read's structural
    // validation does not range-check tuning counts): the switcher is
    // the REAL open route (the song-switch pin's pattern —
    // open → openSongById → hydrateSong):
    await openEditor(page);
    await seedSongs(page, [
      {
        id: 'e2e-poisoned-tuning',
        title: 'Poisoned Tuning',
        document: poisonedTuningDocument(),
      },
    ]);
    await page.locator('[data-testid="song-switcher-button"]').click();
    await page
      .locator('[data-testid="switcher-recent-song"]')
      .filter({ hasText: 'Poisoned Tuning' })
      .click();
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      'Poisoned Tuning',
    );

    // WHEN the custom tuning editor opens on that track,
    await page
      .locator('[data-testid="track-tuning-select"]')
      .selectOption('__editor__');
    const dialog = page.locator('[data-testid="tuning-editor"]');
    await expect(dialog).toBeVisible();

    // THEN the shared TuningStringsEditor renders the validation
    // error exactly ONCE (the wrapper's duplicate render block is
    // gone — presentation belongs to the shared component; both used
    // to render the same validateCustomTuning output with role=alert)
    // AND the Apply gate still binds (the wrapper keeps `errors` for
    // the disabled state only):
    await expect(dialog.locator('[role="alert"]')).toHaveCount(1);
    await expect(dialog.locator('[role="alert"]')).toContainText(
      'at most 16 strings',
    );
    await expect(
      page.locator('[data-testid="tuning-editor-apply"]'),
    ).toBeDisabled();
  });

  test('the mouse indicator line follows the grid and the ruler stays pinned', async ({
    page,
  }) => {
    // Short viewport forces vertical scroll (measure accumulation).
    await page.setViewportSize({ width: 1440, height: 480 });
    await openEditor(page);
    const zone = page.locator('.canvas-zone');
    await zone.hover({ position: { x: 300, y: 140 } });
    await expect(page.locator('[data-testid="cursor-line"]')).toHaveCount(1);
    // Leaving the canvas hides the line.
    await page.mouse.move(5, 5);
    await expect(page.locator('[data-testid="cursor-line"]')).toHaveCount(0);
    // Sticky ruler: the canvas zone scrolls (measure accumulation);
    // the ruler stays pinned at the viewport top.
    const scrollable = await zone.evaluate(
      (el) => el.scrollHeight - el.clientHeight,
    );
    expect(scrollable).toBeGreaterThan(0);
    await zone.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await page.waitForTimeout(100);
    const ruler = await page.locator('.sticky-ruler svg').boundingBox();
    const zoneBox = await zone.boundingBox();
    if (ruler === null || zoneBox === null) {
      throw new Error('unreachable');
    }
    // Flush with the canvas viewport top (owner review: no gap above
    // the pinned bar) and a contained background separating it from
    // the scrolling content.
    expect(Math.abs(ruler.y - zoneBox.y)).toBeLessThan(4);
    const bg = await page
      .locator('.sticky-ruler')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).not.toBe('rgba(0, 0, 0, 0)');
  });

  test('menu rows align their labels past a fixed check gutter', async ({
    page,
  }) => {
    await openEditor(page);
    const note = page.locator('.canvas-zone [data-note="m0n0"]');
    await note.click();
    await note.click({ button: 'right' });
    let menu = page.locator('[data-testid="context-menu"]');
    await menu.locator('button', { hasText: 'Duration' }).first().hover();
    await menu
      .locator('.menu-flyout')
      .first()
      .locator('button', { hasText: 'Eighth' })
      .click();
    // Reopen: one checked row, the rest unchecked — every label must
    // start at the same x.
    await note.click({ button: 'right' });
    menu = page.locator('[data-testid="context-menu"]');
    await menu.locator('button', { hasText: 'Duration' }).first().hover();
    const flyout = menu.locator('.menu-flyout').first();
    const xs = await flyout
      .locator('button .menu-label')
      .evaluateAll((els) =>
        els.map((el) => Math.round(el.getBoundingClientRect().x)),
      );
    expect(xs.length).toBeGreaterThan(2);
    expect(new Set(xs).size).toBe(1);
    // Owner review: the ROOT list carries no checks — no gutter
    // indent there; flyouts with checks keep it.
    await page.keyboard.press('Escape');
    await note.click({ button: 'right' });
    menu = page.locator('[data-testid="context-menu"]');
    await expect(menu.locator(':scope > button .menu-check')).toHaveCount(0);
  });

  test('hovering an unrelated row drops the flyouts it orphaned', async ({
    page,
  }) => {
    await openEditor(page);
    await page
      .locator('.canvas-zone [data-note="m0n0"]')
      .click({ button: 'right' });
    const menu = page.locator('[data-testid="context-menu"]');
    // The menus are ONE level deep now (owner ruling — the old
    // Technique ▸ → Bend ▸ → magnitudes nesting flattened into
    // Technique ▸): the orphan-pin re-derives to the single flyout
    // level.
    await menu.locator('button', { hasText: 'Technique' }).first().hover();
    const flyout = menu.locator('.menu-flyout').first();
    await expect(flyout).toHaveCount(1);
    // A leaf row INSIDE the flyout keeps it open (hover-then-click
    // never collapses the panel under the pointer):
    await flyout.locator('button', { hasText: 'Slide' }).first().hover();
    await expect(flyout).toHaveCount(1);
    // A leaf row at the ROOT drops the open flyout.
    await menu.locator('button', { hasText: 'Cut note' }).first().hover();
    await expect(flyout).toHaveCount(0);
  });

  test('the context menu windows itself near the screen bottom', async ({
    page,
  }) => {
    // Short screen + click near the bottom edge: the menu must stay
    // fully on-screen; when it is taller than the screen it scrolls
    // internally instead of hanging off the viewport.
    // RE-DERIVED (owner rework): the family submenus SHRANK the
    // measure menu (the root's ~22 rows became 9 + the families) —
    // at the old 300px viewport it no longer overflowed the cap
    // (max-height: 100vh - 24px), so the pin's screen shrank to
    // 240px: the SAME claims (fully on-screen + internal scroll when
    // taller than the screen) bite again.
    await page.setViewportSize({ width: 1200, height: 240 });
    await openEditor(page);
    const zone = page.locator('.canvas-zone');
    // Scroll to the bottom so the LAST measure sits near the screen
    // bottom: the right-click then lands low, exactly the case the
    // windowing must handle.
    await zone.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await page.waitForTimeout(100);
    const hit = page.locator('.canvas-zone [data-measure-hit="4"]');
    const hitBox = await hit.boundingBox();
    if (hitBox === null) {
      throw new Error('unreachable');
    }
    await page.mouse.click(
      hitBox.x + hitBox.width / 2,
      hitBox.y + hitBox.height - 6,
      { button: 'right' },
    );
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toHaveCount(1);
    const box = await menu.boundingBox();
    if (box === null) {
      throw new Error('unreachable');
    }
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(240);
    const scrollable = await menu.evaluate(
      (el) => el.scrollHeight > el.clientHeight,
    );
    expect(scrollable).toBe(true);
  });

  test('cascade flyouts align with their row and survive the gap', async ({
    page,
  }) => {
    await openEditor(page);
    await page
      .locator('.canvas-zone [data-note="m0n0"]')
      .click({ button: 'right' });
    const menu = page.locator('[data-testid="context-menu"]');
    const durationRow = menu.locator('button', { hasText: 'Duration' }).first();
    await durationRow.hover();
    const flyout = menu.locator('.menu-flyout').first();
    await expect(flyout).toHaveCount(1);
    // The flyout aligns with the ROW that opened it (owner review:
    // no more upside-down-L drag to reach it).
    const rowBox = await durationRow.boundingBox();
    const flyBox = await flyout.boundingBox();
    if (rowBox === null || flyBox === null) {
      throw new Error('unreachable');
    }
    expect(Math.abs(flyBox.y - rowBox.y)).toBeLessThan(8);
    // Travel through the 4px gap: the cascade stays open.
    const gapX = (rowBox.x + rowBox.width + flyBox.x) / 2;
    await page.mouse.move(gapX, rowBox.y + 4);
    await expect(flyout).toHaveCount(1);
    // Onto the flyout: still open.
    await page.mouse.move(flyBox.x + flyBox.width / 2, flyBox.y + 10);
    await expect(flyout).toHaveCount(1);
    // Far away (left of the ROOT, outside the whole union): the
    // flyouts drop; the root survives until click/Escape.
    const menuBox = await menu.boundingBox();
    if (menuBox === null) {
      throw new Error('unreachable');
    }
    await page.mouse.move(menuBox.x - 40, menuBox.y + 40);
    await expect(flyout).toHaveCount(0);
    await expect(menu).toHaveCount(1);
  });

  test('toolbar dropdowns fit the viewport and scroll when long', async ({
    page,
  }) => {
    // Short screen: the chord library's 28 shapes must not run off
    // the viewport — the pop caps at the trigger and scrolls.
    await page.setViewportSize({ width: 900, height: 420 });
    await openEditor(page);
    await page.locator('[data-testid="toolbar-chord"]').click();
    const pop = page
      .locator('[data-testid="toolbar-chord"]')
      .locator('xpath=following-sibling::span[1]');
    const box = await pop.boundingBox();
    const viewport = page.viewportSize()!;
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
    const scrollable = await pop.evaluate(
      (el) => el.scrollHeight > el.clientHeight,
    );
    expect(scrollable).toBe(true);
  });

  test('the sidebar edits the song title', async ({ page }) => {
    await openEditor(page);
    const input = page.locator('[data-testid="song-title-input"]');
    await input.fill('My Song');
    await input.press('Enter');
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      'My Song',
    );
    // An empty title is refused (the header keeps the last good one).
    await input.fill('   ');
    await input.press('Enter');
    await expect(page.locator('[data-testid="song-title"]')).toHaveText(
      'My Song',
    );
  });

  test('the Set fret ▸ flyout (note scope) sets the note fret by clicking a number', async ({
    page,
  }) => {
    await openEditor(page);
    await page
      .locator('.canvas-zone [data-note="m0n0"]')
      .click({ button: 'right' });
    const menu = page.locator('[data-testid="context-menu"]');
    await menu.locator('[data-action="insert-fret"]').click();
    // The v3 type-byte cap (0..24) — the flyout must not offer 25-28
    // (owner report: fret 28 failed TEF export with a range error):
    await expect(menu.locator('[data-action="set-fret-24"]')).toBeVisible();
    await expect(menu.locator('[data-action="set-fret-28"]')).toHaveCount(0);
    await menu.locator('[data-action="set-fret-7"]').click();
    await expect(page.locator('[data-testid="context-menu"]')).toHaveCount(0);
    await expect(page.locator('.canvas-zone [data-note="m0n0"]')).toHaveText(
      '7',
    );
  });

  test('the measure menu carries the fret flyout: a number places the note at the cell', async ({
    page,
  }) => {
    await openEditor(page);
    // Right-click an EMPTY cell of the empty measure (m4): the measure
    // menu must offer "Insert note ▸" (the cell-scope flyout — named
    // by scope after the owner rework) — clicking a number PLACES the
    // note at the clicked cell with that fret (no pre-placed note).
    const measureHit = page.locator('.canvas-zone [data-measure-hit="4"]');
    const box = await measureHit.boundingBox();
    expect(box).not.toBeNull();
    await measureHit.click({
      button: 'right',
      position: {
        x: box!.x === 0 ? 0 : 11.2 + 8 * 22.4 + 10,
        y: box!.height / 2,
      },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-fret"]').click();
    await menu.locator('[data-action="set-fret-5"]').click();
    await expect(page.locator('[data-testid="context-menu"]')).toHaveCount(0);
    const placed = page.locator('.canvas-zone [data-measure="4"] .note');
    await expect(placed).toHaveCount(1);
    await expect(placed).toHaveText('5');
  });

  test('right-click on an empty position opens the measure menu', async ({
    page,
  }) => {
    await openEditor(page);
    const measureHit = page.locator('.canvas-zone [data-measure-hit="4"]');
    const box = await measureHit.boundingBox();
    await measureHit.click({
      button: 'right',
      position: { x: box!.width * 0.9, y: box!.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await expect(menu.locator('[data-scope-header="measure"]')).toHaveText(
      'Measure',
    );
    // The measure ops live in the Measure ▸ family now (owner rework
    // — the families group the insert/edit/delete rows, once each).
    await menu.locator('button', { hasText: 'Measure ▸' }).click();
    await expect(
      menu.locator(
        '[data-action="insert-measure-before"][data-scope="measure"]',
      ),
    ).toBeVisible();
    await expect(menu.locator('[data-action="delete-measure"]')).toBeVisible();
  });

  test('duration submenu: dotted toggle decorates the note', async ({
    page,
  }) => {
    await openEditor(page);
    await page
      .locator('.canvas-zone [data-note="m1n0"]')
      .click({ button: 'right' });
    const menu = page.locator('[data-testid="context-menu"]');
    // Drill into the Duration submenu (the row carries no action id —
    // it is a submenu trigger).
    await menu.locator('button', { hasText: 'Duration' }).click();
    await expect(menu.locator('[data-action="duration-dot"]')).toBeVisible();
    await expect(
      menu.locator('[data-action="duration-triplet"]'),
    ).toBeVisible();
    await menu.locator('[data-action="duration-dot"]').click();
    // The note now renders a dot circle (×1.5 duration).
    await expect(
      page.locator('.canvas-zone [data-note="m1n0"] circle'),
    ).toHaveCount(1);
  });

  test('the song title IS the switcher trigger (borderless)', async ({
    page,
  }) => {
    await openEditor(page);
    const trigger = page.locator('[data-testid="song-switcher-button"]');
    // Owner review: no button chrome around the title — the title
    // itself opens the quick-switch popover.
    await expect(trigger).toHaveCSS('border-top-width', '0px');
    await expect(trigger).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    // Clicking the TITLE text (not a separate ▾ button) opens it.
    await page.locator('[data-testid="song-title"]').click();
    await expect(
      page.locator('[data-testid="song-switcher-pop"]'),
    ).toBeVisible();
    // Pop rows match the app's menu text size (the UA 16px base must
    // not leak in — same 13px convention as the context menu).
    const itemSize = await page
      .locator('[data-testid="switcher-recent-song"], .song-switcher-empty')
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize);
    expect(itemSize).toBe('13px');
  });

  test('duration submenu: base change re-values the note IN PLACE', async ({
    page,
  }) => {
    await openEditor(page);
    // m2: half + half. Owner review: timing changes NEVER move notes —
    // the follower keeps its cell while the changed note shrinks in
    // place (the freed cells become a hole before it).
    const firstNote = page.locator('.canvas-zone [data-note="m2n0"]');
    const secondNote = page.locator('.canvas-zone [data-note="m2n1"]');
    const xBefore = (await secondNote.boundingBox())!.x;

    await firstNote.click({ button: 'right' });
    const menu = page.locator('[data-testid="context-menu"]');
    await menu.locator('button', { hasText: 'Duration' }).click();
    await menu.locator('[data-action="duration-quarter"]').click();

    await expect(
      page.locator('.canvas-zone [data-measure="2"] .note'),
    ).toHaveCount(2);
    // The follower did NOT move.
    await expect
      .poll(async () => (await secondNote.boundingBox())!.x)
      .toBe(xBefore);
    // (The glyph box doesn't carry span width — the re-valuing itself
    // is pinned by the checkmark moving below and the follower not
    // moving above.)

    // The menu's checkmark moved with the note (FR-3.2.2).
    await page
      .locator('.canvas-zone [data-note="m2n0"]')
      .click({ button: 'right' });
    await menu.locator('button', { hasText: 'Duration' }).click();
    // The check gutter is now FIXED on every row (labels align): the
    // pin reads the glyph itself, not the span's presence.
    await expect(
      menu.locator('[data-action="duration-quarter"] .menu-check'),
    ).toHaveText('✓');
    await expect(
      menu.locator('[data-action="duration-half"] .menu-check'),
    ).toHaveText('');
  });

  test('duration submenu: triplet toggle renders the triplet marker', async ({
    page,
  }) => {
    await openEditor(page);
    await page
      .locator('.canvas-zone [data-note="m1n0"]')
      .click({ button: 'right' });
    const menu = page.locator('[data-testid="context-menu"]');
    await menu.locator('button', { hasText: 'Duration' }).click();
    await menu.locator('[data-action="duration-triplet"]').click();
    // The fret digit plus the triplet "3" marker (SystemView renders
    // the triplet flag as text above the glyph).
    await expect(
      page.locator('.canvas-zone [data-note="m1n0"] text'),
    ).toHaveCount(2);
    await expect(
      page.locator('.canvas-zone [data-note="m1n0"] text').nth(1),
    ).toHaveText('3');
  });
});

test.describe('active-state chrome (owner item 2 — FR-12.8.3)', () => {
  // Escape's fallback role hides the active-state chrome — the
  // selection highlight box AND the edit-cursor marker ("the active
  // state's visible obviousness") — while the selection/cursor STATE
  // stands; every acting action re-shows it. The role ladder's unit
  // pins live in useEditorKeyboardShortcuts.test.ts.

  test('Escape hides the highlight + the cursor marker; the STATE stands; a number re-shows + performs', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN a selected note with its cursor (both chrome surfaces
    // visible):
    await page.locator('.canvas-zone [data-note="m0n0"]').click();
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"]'),
    ).toHaveAttribute('data-selected', 'true');
    await expect(page.locator('[data-testid="edit-cursor"]')).toHaveCount(1);

    // WHEN Escape is pressed (nothing else claims it — no dialog,
    // menu or text editor open),
    await page.keyboard.press('Escape');

    // THEN the chrome is GONE — the highlight box (the renderer's
    // data-selected highlight withholds) and the cursor marker:
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"]'),
    ).not.toHaveAttribute('data-selected', 'true');
    await expect(page.locator('[data-testid="edit-cursor"]')).toHaveCount(0);
    await expect(page.locator('[data-overlay-note]')).toHaveCount(0);

    // AND Escape while hidden is a NO-OP (recorded: re-showing on
    // Escape would fight the hide):
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="edit-cursor"]')).toHaveCount(0);

    // WHEN a number is pressed, the chrome RE-SHOWS and the action
    // performs on the selection that survived the hide (owner: "if
    // you were to arrow in any direction or press a number then
    // it'd re-highlight and perform the action") — the fret edit
    // landing on m0n0 proves the selection STATE stood:
    await page.keyboard.press('7');
    await expect(page.locator('[data-testid="edit-cursor"]')).toHaveCount(1);
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"]'),
    ).toHaveAttribute('data-selected', 'true');
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"] text'),
    ).toHaveText('7');
  });

  test('an arrow re-shows the chrome and moves the cursor one step', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator('.canvas-zone [data-note="m0n0"]').click();
    const cursor = page.locator('[data-testid="edit-cursor"]');
    await expect(cursor).toHaveCount(1);
    const before = await cursor.boundingBox();
    expect(before).not.toBeNull();
    await page.keyboard.press('Escape');
    await expect(cursor).toHaveCount(0);

    // WHEN an arrow is pressed (ArrowDown: the next display line at
    // the same tick — an empty cell there),
    await page.keyboard.press('ArrowDown');

    // THEN the chrome re-shows (the cursor marker is back) and the
    // cursor MOVED one string row (the column held — one row = the
    // staff band's fifth, the drag-move spec's row precedent):
    await expect(cursor).toHaveCount(1);
    const after = await cursor.boundingBox();
    expect(after).not.toBeNull();
    const band = await page
      .locator('.canvas-zone [data-measure-hit="0"]')
      .boundingBox();
    expect(band).not.toBeNull();
    expect(after!.y - before!.y).toBeCloseTo(band!.height / 5, 0);
    expect(Math.abs(after!.x - before!.x)).toBeLessThan(2);
  });

  test('Escape with the menu open keeps its old role — the menu closes, the chrome stands (precedence pin)', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator('.canvas-zone [data-note="m0n0"]').click();
    await expect(page.locator('[data-testid="edit-cursor"]')).toHaveCount(1);

    // WHEN the context menu opens over the note and Escape is
    // pressed, the menu's own dismissal (the capture-phase useDismiss)
    // claims the keypress FIRST — the hide fallback never runs:
    await page.locator('.canvas-zone [data-note="m0n0"]').click({
      button: 'right',
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');

    // THEN the menu is gone (its old role) and the chrome STOOD
    // (the hide did not fire — the roles never stack):
    await expect(menu).toHaveCount(0);
    await expect(page.locator('[data-testid="edit-cursor"]')).toHaveCount(1);
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"]'),
    ).toHaveAttribute('data-selected', 'true');
  });
});

test.describe('editing operations (P1.7)', () => {
  test('delete removes the note and undo restores it', async ({ page }) => {
    await openEditor(page);
    // Select m0n0, delete via keyboard shortcut.
    const lastX = (await page
      .locator('.canvas-zone [data-note="m0n3"]')
      .boundingBox())!.x;
    await page.locator('.canvas-zone [data-note="m0n0"]').click();
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"]'),
    ).toHaveAttribute('data-selected', 'true');
    await page.keyboard.press('Delete');
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(3);
    // The onset is GONE (no rest appears) and the right-hand notes
    // keep their cells (sequence indices renumber; onsets don't move).
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .rest'),
    ).toHaveCount(0);
    await expect(
      (await page.locator('.canvas-zone [data-note="m0n2"]').boundingBox())!.x,
    ).toBe(lastX);

    // Undo (Ctrl+Z) restores it.
    await page.keyboard.press('Control+z');
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(4);
    await expect(page.locator('.canvas-zone [data-note="m0n0"]')).toBeVisible();

    // Redo removes it again.
    await page.keyboard.press('Control+Shift+z');
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(3);
  });

  test('context-menu delete removes the note', async ({ page }) => {
    await openEditor(page);
    await page
      .locator('.canvas-zone [data-note="m1n0"]')
      .click({ button: 'right' });
    await page.locator('[data-action="delete-note"]').click();
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(1);
  });

  test('copy + paste duplicates the note before the selection', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator('.canvas-zone [data-note="m1n0"]').click();
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    // m1 had 2 notes; the paste inserted one BEFORE index 0 → 3 notes,
    // and the selection shifted to index 1.
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(3);
    await expect(
      page.locator('.canvas-zone [data-note="m1n1"]'),
    ).toHaveAttribute('data-selected', 'true');
  });

  test('context-menu cut absorbs the gap by timing; paste-back into the full measure refuses (P5.2)', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN m1 holding two quarters:
    await page
      .locator('.canvas-zone [data-note="m1n1"]')
      .click({ button: 'right' });
    await page.locator('[data-action="cut"][data-scope="note"]').click();
    // Cut = copy + delete in one flow (FR-3.3.1); the OWNER RULE
    // absorbs the gap by TIMING — the preceding note sustains across
    // the freed cells (no rest appears), so the measure is FULL
    // afterwards (the stretched note spans all 16 slots).
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(1);
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .rest'),
    ).toHaveCount(0);

    // WHEN paste runs on the full measure (the selection fell back
    // to the stretched note),
    await page.keyboard.press('Control+v');

    // THEN it honestly REFUSES: the measure cannot hold the note
    // without truncating the stretched tail. The OLD gate allowed
    // this paste and deriveDurations clamped the whole note to a
    // dotted half — silent data loss (the P5.2 planner refuses
    // lossy pastes; the unit pins hold the refusal).
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(1);

    // AND the restoration path is undo, not paste (the cut is one
    // undoable operation — copy touches no document state):
    await page.keyboard.press('Control+z');
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(2);
  });

  test('context-menu delete-measure shrinks the track', async ({ page }) => {
    await openEditor(page);
    // Right-click the EMPTY half of m1 → measure scope (region 11's
    // centre, fraction 11.5/16 — robust interior; the pre-fix 0.75
    // rode the drawn regions 11/12 boundary).
    const measureHit = page.locator('.canvas-zone [data-measure-hit="1"]');
    const box = await measureHit.boundingBox();
    expect(box).not.toBeNull();
    await measureHit.click({
      button: 'right',
      position: { x: box!.width * (11.5 / 16), y: box!.height * 0.5 },
    });
    // The delete-measure row rides the Measure ▸ family (owner rework
    // — the families group the measure ops).
    await page
      .locator('[data-testid="context-menu"] button', { hasText: 'Measure ▸' })
      .click();
    await page.locator('[data-action="delete-measure"]').click();
    await expect(page.locator('.canvas-zone g.measure')).toHaveCount(4);
    // What used to be m2 (half + half) is now m1.
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(2);
  });

  test('insert measure after from the context menu grows the track', async ({
    page,
  }) => {
    await openEditor(page);
    const measureHit = page.locator('.canvas-zone [data-measure-hit="1"]');
    const box = await measureHit.boundingBox();
    await measureHit.click({
      button: 'right',
      position: { x: box!.width * 0.9, y: box!.height * 0.5 },
    });
    // The insert-measure-after row rides the Measure ▸ family (owner
    // rework — the families group the measure ops).
    await page
      .locator('[data-testid="context-menu"] button', { hasText: 'Measure ▸' })
      .click();
    await page.locator('[data-action="insert-measure-after"]').click();
    await expect(page.locator('.canvas-zone g.measure')).toHaveCount(6);
    // The inserted measure is empty.
    await expect(
      page.locator('.canvas-zone [data-measure="2"] .note'),
    ).toHaveCount(0);
  });

  test('toolbar undo/redo buttons track the history', async ({ page }) => {
    await openEditor(page);
    await expect(page.locator('[data-testid="undo"]')).toBeDisabled();
    await page.locator('.canvas-zone [data-note="m0n0"]').click();
    // The toolbar carries no clipboard/delete buttons anymore (the
    // mockup's toolbar has none — they live in the context menu);
    // the keyboard is the fast path.
    await page.keyboard.press('Delete');
    await expect(page.locator('[data-testid="undo"]')).toBeEnabled();
    await page.locator('[data-testid="undo"]').click();
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(4);
    await expect(page.locator('[data-testid="redo"]')).toBeEnabled();
  });

  test('Measure popover dismisses on outside click, trigger toggle, and Escape', async ({
    page,
  }) => {
    await openEditor(page);
    // The toolbar carries TWO pop-up menus (Measure + Chord) — the
    // testid pins the measure one.
    const trigger = page.locator('[data-testid="measure-menu-trigger"]');
    const popupItem = page.locator(
      '[data-testid="measure-menu-pop"] [data-action="insert-measure-before"]',
    );

    await trigger.click();
    await expect(popupItem).toBeVisible();
    // Outside pointerdown dismisses — a note FAR from the popup (the
    // menu legitimately overlaps the score beneath its trigger; the
    // click target must sit outside the popup rect).
    await page.locator('.canvas-zone [data-note="m3n0"]').click();
    await expect(popupItem).toHaveCount(0);
    // Clicking the trigger itself toggles (no dismiss-then-reopen).
    await trigger.click();
    await expect(popupItem).toBeVisible();
    await trigger.click();
    await expect(popupItem).toHaveCount(0);
    // Escape dismisses — and is swallowed, so it never reaches the
    // auxiliary keyboard layer (the selection survives).
    await page.locator('.canvas-zone [data-note="m3n0"]').click();
    await trigger.click();
    await expect(popupItem).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(popupItem).toHaveCount(0);
    await expect(
      page.locator('.canvas-zone [data-note="m3n0"]'),
    ).toHaveAttribute('data-selected', 'true');
  });
});

test.describe('clipboard operations (P5.2 — owner report: "paste in the right-click menu doesn\'t work?")', () => {
  // The three operations pinned END-TO-END through the MENU (the
  // keyboard path keeps its own pins in 'editing operations'):
  // copy → paste round trip at another cell, cut moves the note,
  // and the measure menu's Paste row appends at the measure end (ONE
  // "Paste" row in both menus — the scope decides the target, owner
  // rework). Plus the honest refusal the owner saw: a full measure
  // disables the row with its condition stated (FR-12.8.2). The P5.2
  // fix makes that answer identical before and after an edit
  // normalizes the measure's onsets — the old gate split enabled the
  // same paste post-edit while silently truncating the tail note (the
  // unit pins in editorStore.test.ts hold the pre/post agreement).

  test('menu copy then menu paste round-trips the note into another measure', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN a quarter copied from m0n0 THROUGH THE MENU, and the
    // old position of m1's first note (the round trip's target):
    await page
      .locator('.canvas-zone [data-note="m0n0"]')
      .click({ button: 'right' });
    await page.locator('[data-action="copy"][data-scope="note"]').click();
    const oldFirstX = (await page
      .locator('.canvas-zone [data-note="m1n0"]')
      .boundingBox())!.x;

    // WHEN the menu's paste row runs on m1n0 (a DIFFERENT measure):
    await page
      .locator('.canvas-zone [data-note="m1n0"]')
      .click({ button: 'right' });
    await expect(page.locator('[data-action="paste"]')).toBeEnabled();
    await page.locator('[data-action="paste"]').click();

    // THEN the paste landed: m1 gained a note, the selection
    // shifted right past the pasted note, the pasted note took the
    // selection's old cell, and the OLD first note (now m1n1)
    // shifted right by the pasted width (the onset model).
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(3);
    await expect(
      page.locator('.canvas-zone [data-note="m1n1"]'),
    ).toHaveAttribute('data-selected', 'true');
    const shiftedX = (await page
      .locator('.canvas-zone [data-note="m1n1"]')
      .boundingBox())!.x;
    expect(shiftedX).toBeGreaterThan(oldFirstX);
  });

  test('menu cut moves the note: gone from the source measure, landed in the target', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN m0 (four quarters) and m1 (two quarters — half empty):
    // WHEN m0n0 is cut THROUGH THE MENU,
    await page
      .locator('.canvas-zone [data-note="m0n0"]')
      .click({ button: 'right' });
    await page.locator('[data-action="cut"][data-scope="note"]').click();
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(3);

    // WHEN the clipboard is pasted into m1 through the measure
    // menu's ONE "Paste" row (owner rework: the scope decides the
    // target — the measure menu appends at the measure end; right-
    // click the empty half — region 11's centre, fraction 11.5/16,
    // robust interior),
    const hit = page.locator('[data-measure-hit="1"]');
    const box = await hit.boundingBox();
    expect(box).not.toBeNull();
    await hit.click({
      button: 'right',
      position: { x: box!.width * (11.5 / 16), y: box!.height * 0.5 },
    });
    await expect(page.locator('[data-action="paste"]')).toBeEnabled();
    await page.locator('[data-action="paste"]').click();

    // THEN the note MOVED: m0 stays at 3 (cut deletes; paste does
    // not duplicate) and m1 gained it.
    await expect(
      page.locator('.canvas-zone [data-measure="0"] .note'),
    ).toHaveCount(3);
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(3);
  });

  test('the measure menu\u2019s Paste appends at the measure end (after the last notated note)', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN m1's first quarter copied through the menu and the x
    // of m1's LAST notated note:
    await page
      .locator('.canvas-zone [data-note="m1n0"]')
      .click({ button: 'right' });
    await page.locator('[data-action="copy"][data-scope="note"]').click();
    const lastX = (await page
      .locator('.canvas-zone [data-note="m1n1"]')
      .boundingBox())!.x;

    // WHEN the measure menu's ONE "Paste" row runs on m1 (region
    // 11's centre, fraction 11.5/16, robust interior),
    const hit = page.locator('[data-measure-hit="1"]');
    const box = await hit.boundingBox();
    expect(box).not.toBeNull();
    await hit.click({
      button: 'right',
      position: { x: box!.width * (11.5 / 16), y: box!.height * 0.5 },
    });
    await expect(page.locator('[data-action="paste"]')).toBeEnabled();
    await page.locator('[data-action="paste"]').click();

    // THEN the pasted note APPENDED at the measure end: m1 gained
    // a note and it sits RIGHT of the last notated note (the
    // append lands after the last note's stored width — not at the
    // measure start).
    await expect(
      page.locator('.canvas-zone [data-measure="1"] .note'),
    ).toHaveCount(3);
    const appendedX = (await page
      .locator('.canvas-zone [data-note="m1n2"]')
      .boundingBox())!.x;
    expect(appendedX).toBeGreaterThan(lastX);
  });

  test('the paste row states its condition on a full measure (the owner-seen "doesn\'t work")', async ({
    page,
  }) => {
    await openEditor(page);
    // GIVEN a quarter copied from m0 and m2 (half + half — FULL):
    await page
      .locator('.canvas-zone [data-note="m0n0"]')
      .click({ button: 'right' });
    await page.locator('[data-action="copy"][data-scope="note"]').click();

    // WHEN the note menu opens on m2n0,
    await page
      .locator('.canvas-zone [data-note="m2n0"]')
      .click({ button: 'right' });

    // THEN the paste row is disabled WITH its condition stated
    // (FR-12.8.2): a disabled row reads as "paste doesn't work", but
    // it is the honest no-room refusal — and the P5.2 planner gives
    // the same answer before AND after an edit normalizes m2's
    // onsets (the old gate enabled the row post-edit, then the
    // paste silently truncated the tail half note).
    await expect(page.locator('[data-action="paste"]')).toBeDisabled();
    await expect(page.locator('[data-action="paste"]')).toHaveAttribute(
      'title',
      'The selected note\u2019s measure cannot hold the pasted notes',
    );
  });
});

test.describe('canvas affordances + zoom (FR-12.8, FR-3.4.3)', () => {
  test('zoom stepper changes the SVG scale without reflow', async ({
    page,
  }) => {
    await openEditor(page);
    const svg = page.locator('[data-zone="canvas"] [data-testid="score-svg"]');
    const widthBefore = Number(await svg.getAttribute('width'));
    await page.locator('[data-testid="zoom-in"]').click();
    const widthAfter = Number(await svg.getAttribute('width'));
    expect(widthAfter).toBeCloseTo(widthBefore * 1.5, 1);
    // ViewBox is unchanged — zoom is a scale transform, not a re-layout.
    await expect(svg).toHaveAttribute('viewBox', /0 0 \d+(\.\d+)? \d+(\.\d+)?/);
    // Reset via the − button: the readout is display-only text now
    // (owner decision 2026-12-26 — the hidden reset click went with
    // the hover highlight that suggested it).
    await page.locator('[data-testid="zoom-out"]').click();
    expect(Number(await svg.getAttribute('width'))).toBeCloseTo(widthBefore, 1);
    // And the readout is not interactive: no button role, no hover
    // affordance.
    await expect(page.locator('[data-testid="zoom-value"]')).not.toHaveRole(
      'button',
    );
  });

  test('arrow keys step the cursor by the ruler tick (P5.6 navigation rework)', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator('.canvas-zone [data-note="m0n0"]').click();
    // The cursor marker appears on the clicked note's cell (P5.6 —
    // the overlay owns the marker; it may sit on an EMPTY cell).
    await expect(page.locator('[data-testid="edit-cursor"]')).toBeVisible();

    // ArrowRight steps ONE tick (slot 1 — an EMPTY cell): the cursor
    // moves AND the single-note selection CLEARS (owner item 3 — the
    // selection follows the cursor; nothing strands on a passed
    // note; the old "landing on bare staff never destroys the edit
    // set" posture is superseded).
    const cursor = page.locator('[data-testid="edit-cursor"]');
    const before = await cursor.boundingBox();
    await page.keyboard.press('ArrowRight');
    const after = await cursor.boundingBox();
    expect(before).not.toBeNull();
    expect(after).not.toBeNull();
    expect(after!.x).toBeGreaterThan(before!.x);
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"]'),
    ).not.toHaveAttribute('data-selected', 'true');

    // ArrowLeft steps back ONTO the note's cell — the selection
    // FOLLOWS it back (the note under the cursor IS the selection).
    await page.keyboard.press('ArrowLeft');
    const back = await cursor.boundingBox();
    expect(back).not.toBeNull();
    expect(Math.abs(back!.x - before!.x)).toBeLessThan(2);
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"]'),
    ).toHaveAttribute('data-selected', 'true');
  });

  test('modifier chords stay honest: ctrl+arrow is OURS, the rest belongs to the browser', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator('.canvas-zone [data-note="m0n1"]').click();
    await expect(
      page.locator('.canvas-zone [data-note="m0n1"]'),
    ).toHaveAttribute('data-selected', 'true');
    // Ctrl+ArrowLeft: P5.6's note-onset jump — from m0n1 the previous
    // onset is m0n0. (A leaked bare ArrowLeft would have tick-stepped
    // the cursor instead — the selection would NOT have moved; an
    // ignored chord would have left m0n1 selected.)
    await page.keyboard.press('Control+ArrowLeft');
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"]'),
    ).toHaveAttribute('data-selected', 'true');
    // Alt+Arrow is back/forward history, not selection navigation.
    await page.keyboard.press('Alt+ArrowRight');
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"]'),
    ).toHaveAttribute('data-selected', 'true');
    // Ctrl+digit switches browser tabs — it must not ALSO mutate the
    // document. (The tab switch itself is browser-owned territory the
    // e2e cannot observe; the doc-side leak is what we can assert.)
    await page.keyboard.press('Control+2');
    await expect(
      page.locator('.canvas-zone [data-note="m0n1"] text'),
    ).toHaveText('0');
  });

  test('fret-digit typing sets the selected note fret (auxiliary)', async ({
    page,
  }) => {
    await openEditor(page);
    await page.locator('.canvas-zone [data-note="m0n0"]').click();
    await page.keyboard.press('7');
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"] text'),
    ).toHaveText('7');
    // Coalesced editing: one undo restores the seed fret.
    await page.keyboard.press('Control+z');
    await expect(
      page.locator('.canvas-zone [data-note="m0n0"] text'),
    ).toHaveText('0');
  });

  test('digit typing with no selection inserts a note at the cursor cell (owner report — fast entry restored)', async ({
    page,
  }) => {
    // The owner: "Now when I type a number via the keyboard it
    // doesn't insert it into the field. That should still work, we
    // just didn't want to add a '0' automatically when you mouse
    // click into a spot." The digit INSERTS at the bare cursor —
    // the click-targeting amendment (clicks create nothing) stands.
    await openEditor(page);
    // GIVEN the seed's EMPTY measure (m4) — clicking a cell of it
    // TARGETS (owner item 1): the cursor lands, nothing is created,
    // the selection stays empty (an empty-cell landing clears it):
    const measureHit = page.locator('.canvas-zone [data-measure-hit="4"]');
    const box = await measureHit.boundingBox();
    expect(box).not.toBeNull();
    // Region 3's centre (fraction 3.5/16 — robust interior; the
    // pre-fix 0.25 rode the drawn regions 3/4 boundary).
    await measureHit.click({
      position: { x: box!.width * (3.5 / 16), y: box!.height * 0.5 },
    });
    await expect(page.locator('[data-testid="edit-cursor"]')).toBeVisible();
    await expect(
      page.locator('[data-zone="canvas"] [data-measure="4"] .note'),
    ).toHaveCount(0);
    // DIVERGENCE (review round): walk the cursor two slots RIGHT of
    // the clicked cell — the insert must ride the MOVED cursor, not
    // the stale click cell (the click-and-type-same-cell posture
    // cannot tell the two apart).
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');

    // WHEN a digit is typed at the bare cursor,
    await page.keyboard.press('3');

    // THEN a note of that fret appears AT the cursor cell (the
    // insert family rides the digit — the fast entry is restored):
    // the note lands selected (the insert posture — cursor-
    // consistent, the note now sits ON the cursor cell),
    await expect(
      page.locator('[data-zone="canvas"] [data-measure="4"] .note'),
    ).toHaveCount(1);
    await expect(
      page.locator('[data-zone="canvas"] [data-note="m4n0"] text'),
    ).toHaveText('3');
    await expect(
      page.locator('[data-zone="canvas"] [data-note="m4n0"]'),
    ).toHaveAttribute('data-selected', 'true');
    // GEOMETRY (review round): the glyph centres on the CURSOR's
    // column two slots right of the click — a stale-click or
    // measure-start insert would fail this distance check (the
    // editor.spec insert-row precedent's alignment assertion):
    const cursorBox = await page
      .locator('[data-testid="edit-cursor"]')
      .boundingBox();
    const placedBox = await page
      .locator('.canvas-zone [data-measure="4"] .note')
      .boundingBox();
    expect(cursorBox).not.toBeNull();
    expect(placedBox).not.toBeNull();
    expect(
      Math.abs(
        cursorBox!.x +
          cursorBox!.width / 2 -
          (placedBox!.x + placedBox!.width / 2),
      ),
    ).toBeLessThan(12);

    // AND the insert is ONE undoable command (the undo pin the
    // set-fret digit test above carries): undo empties m4 again.
    await page.keyboard.press('Control+z');
    await expect(
      page.locator('[data-zone="canvas"] [data-measure="4"] .note'),
    ).toHaveCount(0);
  });

  test('digit at an occupied cursor cell refuses honestly — no note appears', async ({
    page,
  }) => {
    // The insert family's gates refuse honestly and the key does
    // NOTHING on refusal (the menu rows remain the gated/communicated
    // surface) — the occupied gate is the reachable one through the
    // digit path: a cursor on an occupied cell with nothing selected.
    await openEditor(page);
    // GIVEN m0n0 selected by a plain click (the glyph fast path syncs
    // the cursor to its cell):
    const first = page.locator('[data-zone="canvas"] [data-note="m0n0"]');
    await first.click();
    await expect(first).toHaveAttribute('data-selected', 'true');

    // WHEN ctrl+click toggles the SAME glyph OFF (the selection
    // empties; the fast path keeps the cursor on the cell — the
    // cursor now sits on an OCCUPIED cell with nothing selected),
    await first.click({ modifiers: ['Control'] });
    await expect(first).not.toHaveAttribute('data-selected', 'true');

    // AND a digit is typed,
    await page.keyboard.press('3');

    // THEN the occupancy gate refuses: NO note appears in m0, and
    // the digit did not sneak a set-fret onto the deselected note
    // either (its fret stands — the refusal is total).
    await expect(
      page.locator('[data-zone="canvas"] [data-measure="0"] .note'),
    ).toHaveCount(4);
    await expect(first.locator('text')).toHaveText('0');
  });

  test('text selection is disabled on chrome and canvas (FR-12.8.1)', async ({
    page,
  }) => {
    await openEditor(page);
    await expect
      .poll(async () =>
        page
          .locator('[data-zone="canvas"]')
          .evaluate((el) => getComputedStyle(el).userSelect),
      )
      .toBe('none');
    await expect
      .poll(async () =>
        page
          .locator('[data-zone="header"]')
          .evaluate((el) => getComputedStyle(el).userSelect),
      )
      .toBe('none');
  });

  test('notes use a pointer cursor (FR-12.8.1)', async ({ page }) => {
    await openEditor(page);
    await expect
      .poll(async () =>
        page
          .locator('.canvas-zone [data-note="m0n0"]')
          .evaluate((el) => getComputedStyle(el).cursor),
      )
      .toBe('pointer');
  });

  test('sidebar toggle hides and restores the sidebar', async ({ page }) => {
    await openEditor(page);
    const toggle = page.locator('[data-testid="sidebar-toggle"]');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await toggle.click();
    await expect(page.locator('[data-zone="sidebar"]')).toBeHidden();

    await toggle.click();
    await expect(page.locator('[data-zone="sidebar"]')).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('technique entry + glyphs (P3.2, FR-4.x/FR-12.6)', () => {
  async function openNoteMenu(page: import('@playwright/test').Page) {
    // A FRETTED note (m2n1, fret 1): open strings cannot bend (owner
    // review), so the technique tests must select a bendable note.
    await page
      .locator('.canvas-zone [data-note="m2n1"]')
      .click({ button: 'right' });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    return menu;
  }

  test('the Technique submenu carries the FR-4.x vocabulary', async ({
    page,
  }) => {
    await openEditor(page);
    const menu = await openNoteMenu(page);
    await menu.locator('[data-action="technique"]').click();
    // ONE level deep now (owner ruling — the old Bend ▸ / Release ▸
    // sub-submenus flattened into the family): the FR-4.x vocabulary
    // AND the §11 magnitudes share the single flyout.
    await expect(menu.locator('[data-action="technique-slide"]')).toBeVisible();
    await expect(menu.getByText('Hammer-on')).toBeVisible();
    await expect(menu.getByText('Tremolo bar')).toBeVisible();
    await expect(menu.getByText('Palm mute')).toBeVisible();
    await expect(menu.getByText('Bend 1/4')).toBeVisible();
    await expect(menu.getByText('Bend 1/2')).toBeVisible();
    await expect(menu.getByText('Bend (unspecified magnitude)')).toBeVisible();
    await expect(menu.getByText('Release 1/2')).toBeVisible();
  });

  test('applying a bend renders the glyph + §11 ratio label', async ({
    page,
  }) => {
    await openEditor(page);
    const menu = await openNoteMenu(page);
    await menu.locator('[data-action="technique"]').click();
    await menu.getByText('Bend 1/2').click();
    // The menu closed; the glyph is on the canvas.
    await expect(page.locator('[data-testid="context-menu"]')).toHaveCount(0);
    const glyph = page.locator('.canvas-zone [data-technique="bend"]');
    await expect(glyph).toHaveCount(1);
    await expect(glyph).toContainText('1/2');
    // Undo removes it (one coalesced entry).
    await page.locator('[data-testid="undo"]').click();
    await expect(glyph).toHaveCount(0);
  });

  test('remove technique clears the glyph', async ({ page }) => {
    await openEditor(page);
    let menu = await openNoteMenu(page);
    await menu.locator('[data-action="technique"]').click();
    await menu.getByText('Palm mute').click();
    await expect(
      page.locator('.canvas-zone [data-technique="palm-mute"]'),
    ).toHaveCount(1);

    menu = await openNoteMenu(page);
    await menu.locator('[data-action="technique"]').click();
    await menu.getByText('Remove technique').click();
    await expect(
      page.locator('.canvas-zone [data-technique="palm-mute"]'),
    ).toHaveCount(0);
  });

  test('vibrato decorates the fret label with ∼ (FR-12.6.4)', async ({
    page,
  }) => {
    await openEditor(page);
    const menu = await openNoteMenu(page);
    await menu.locator('[data-action="technique"]').click();
    await menu.getByText('Vibrato').click();
    // openNoteMenu selects m2n1 (fret 1) → the label becomes "1∼".
    await expect(page.locator('.canvas-zone [data-note="m2n1"]')).toContainText(
      '1∼',
    );
  });
});

/**
 * P5.9 (06 §P5.9, TablEdit parity pass): the technique vocabulary
 * grew — ONE e2e pin walking a couple of inserts through the real
 * menus: a ghost note (parenthesized fret), a dead note (the "X"
 * notehead) and an explicit rest RUN at a 5-slot gap, then the undo
 * walk back. The 5-slot gap is deliberate: no single base+dots value
 * represents it, so the pin bites the decomposition regression (the
 * old code fell back to a quarter and left a bare slot). The glyph
 * GEOMETRY is pinned per technique in core/layout/techniques.test.ts;
 * this walk pins the entry UX end to end.
 */
test.describe('P5.9 vocabulary inserts (ghost / dead / rest)', () => {
  test('the menus insert the P5.9 marks and undo walks them back', async ({
    page,
  }) => {
    await openEditor(page);

    // 1. GHOST note on m2n1 (fret 1): the fret label gains the
    //    parentheses (the standard-notation ghost vocabulary).
    await page
      .locator('.canvas-zone [data-note="m2n1"]')
      .click({ button: 'right' });
    let menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="technique"]').click();
    await menu.locator('[data-action="technique-ghost-note"]').click();
    await expect(page.locator('[data-testid="context-menu"]')).toHaveCount(0);
    await expect(page.locator('.canvas-zone [data-note="m2n1"]')).toHaveText(
      '(1)',
    );

    // 2. DEAD note on m2n0 (fret 0): the "X" notehead REPLACES the
    //    digit (the universal tab dead/muted convention).
    await page
      .locator('.canvas-zone [data-note="m2n0"]')
      .click({ button: 'right' });
    menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="technique"]').click();
    await menu.locator('[data-action="technique-dead-note"]').click();
    await expect(page.locator('.canvas-zone [data-note="m2n0"]')).toHaveText(
      'X',
    );

    // 3. EXPLICIT REST RUN at a 5-slot gap of m1 (two quarters + a
    //    free half): the measure menu places a notated rest — the
    //    glyph appears where bare staff used to be. The 5-slot span
    //    (slot 11 → the barline) is NOT representable by one
    //    duration, so the placement must decompose into a RUN
    //    (quarter + 16th) — the old quarter fallback left a hole.
    const measureHit = page.locator('.canvas-zone [data-measure-hit="1"]');
    const hitBox = await measureHit.boundingBox();
    if (hitBox === null) {
      throw new Error('unreachable');
    }
    // Region 11's CENTRE of the 16-slot grid (fraction
    // (11 + 0.5)/16 → v = 11.5 — the region-floor mapping's robust
    // interior; the pre-fix 12/16 was the tick-grid column's centre
    // = the boundary between drawn regions 11 and 12), mid-staff: a
    // free cell (the chord spec's right-click-empty-slot pattern).
    await measureHit.click({
      button: 'right',
      position: { x: hitBox.width * (11.5 / 16), y: hitBox.height * 0.5 },
    });
    menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-rest"]').click();
    await expect(page.locator('.canvas-zone .rest')).toHaveCount(2);

    // 4. The undo walk: three entries back to the seed (rest, dead,
    //    ghost — newest first).
    await page.locator('[data-testid="undo"]').click();
    await page.locator('[data-testid="undo"]').click();
    await page.locator('[data-testid="undo"]').click();
    await expect(page.locator('.canvas-zone .rest')).toHaveCount(0);
    await expect(page.locator('.canvas-zone [data-note="m2n1"]')).toHaveText(
      '1',
    );
    await expect(page.locator('.canvas-zone [data-note="m2n0"]')).toHaveText(
      '0',
    );
  });

  test('a covered cell ENABLES the insert-rest row — the covering run truncates (owner report)', async ({
    page,
  }) => {
    // OWNER REPORT: "The 'insert rest' option in the context menu
    // appears to do nothing (it's always disabled)." The verified root
    // cause: on a dense song EVERY clickable cell sits inside some
    // note's span, so the old coverage gate (disabled = coveringIndex
    // !== null, "rests cannot split one") made the row dead EVERYWHERE
    // except empty measures. The fix: a covered cell TRUNCATES the
    // covering run at the clicked onset and inserts the rest AT the
    // clicked cell — ONE undoable command. The census evidence (Ban-
    // AngelineBaker-Bas.tef track 0, the owner's playing surface):
    // glyph 0 / cellFree 0 / cellCovered 2945 / other 95 — 2945+95 =
    // 3040 = 38 measures × 16 slots × 5 strings; ZERO free cells.
    await page.goto('/#/');
    await expect(page.locator('.canvas-zone')).toBeVisible();
    const measureHit = page.locator('.canvas-zone [data-measure-hit="0"]');
    const hitBox = await measureHit.boundingBox();
    if (hitBox === null) {
      throw new Error('unreachable');
    }
    // Slot 2 of m0 — INSIDE the first quarter's span (onset 0, spans
    // slots 0–3) and clear of the glyph hit box: a COVERED cell. The
    // row must now be ENABLED (the covering run truncates). Grid
    // math, RE-DERIVED under the region origin: the drawn cell-family
    // box for slot k spans [measure.x + k·w, measure.x + (k + 1)·w),
    // so region k's CENTRE is fraction (k + 0.5)/16 (v = k + 0.5 —
    // the region-floor mapping's robust interior). The pre-fix
    // house rule said (k + 1)/16 — the tick-grid column's centre —
    // which is the BOUNDARY between drawn regions k and k+1 under
    // the origin fix (the owner's half-cell root cause).
    await measureHit.click({
      button: 'right',
      position: { x: hitBox.width * (2.5 / 16), y: hitBox.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    const row = menu.locator('[data-action="insert-rest"]');
    // THE OWNER-REPORT PIN: the row is no longer dead over a covered
    // cell. The old "rests cannot split one" title is SUPERSEDED — a
    // rest now DOES split a note, by truncation, explicitly and
    // undoably — so the enabled row carries no refusal title.
    await expect(row).toBeEnabled();
    await expect(row).not.toHaveAttribute('title', /inside a note/);

    // Insert: the quarter at onset 0 truncates (width 2 — an eighth)
    // and the rest lands AT the clicked cell — a rest glyph appears
    // (the seed carries none). The covering note survives (truncated,
    // not deleted): ONE undoable command carries both edits.
    await row.click();
    await expect(page.locator('.canvas-zone .rest')).toHaveCount(1);
    await expect(page.locator('.canvas-zone [data-note="m0n0"]')).toBeVisible();

    // ONE undo restores: the rest is gone and the covering note's
    // duration is back byte-exact (the measure re-renders the
    // original quarter; the rest count returns to zero).
    await page.locator('[data-testid="undo"]').click();
    await expect(page.locator('.canvas-zone .rest')).toHaveCount(0);
    await expect(page.locator('.canvas-zone [data-note="m0n0"]')).toBeVisible();
  });

  test('rest glyphs ride their onset tick column — decomposition runs read left-to-right (owner feedback)', async ({
    page,
  }) => {
    // ONSET-ALIGNMENT PIN (render level): m4 ships empty; an
    // insert-rest at slot 4 fills slots 4..16 with the greedy run
    // (half@4 + quarter@12). Each element's glyph ink centers on
    // ITS OWN onset tick column — the column note stems ride — not
    // the covered span's center, so the run reads left-to-right like
    // notes (owner feedback: "on the start of the note rather than
    // 1/2 way through the note's duration").
    await page.goto('/#/');
    await expect(page.locator('.canvas-zone')).toBeVisible();
    const measureHit = page.locator('.canvas-zone [data-measure-hit="4"]');
    const hitBox = await measureHit.boundingBox();
    if (hitBox === null) {
      throw new Error('unreachable');
    }
    // Region 4's CENTRE (fraction (4 + 0.5)/16 → v = 4.5 — the
    // region-floor mapping's robust interior; the pre-fix
    // (4 + 1)/16 was the tick-grid column's centre = the boundary
    // between drawn regions 4 and 5).
    await measureHit.click({
      button: 'right',
      position: { x: hitBox.width * (4.5 / 16), y: hitBox.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-rest"]').click();
    await expect(page.locator('.canvas-zone .rest')).toHaveCount(2);

    const slotWidth = hitBox.width / 16;
    const tickX = (slot: number): number =>
      hitBox.x + slotWidth / 2 + slot * slotWidth;
    const glyphBoxes: ({
      x: number;
      width: number;
    } | null)[] = await Promise.all(
      [0, 1].map((i) =>
        page
          .locator('.canvas-zone [data-measure="4"] .rest path')
          .nth(i)
          .boundingBox(),
      ),
    );
    for (const [index, onset] of [4, 12].entries()) {
      const box = glyphBoxes[index];
      if (box === null) {
        throw new Error('unreachable');
      }
      // Tolerance: the layout rounds to the roundPx grid and the
      // glyph centers EXACTLY on the anchor — 1px is slack, not a
      // shift allowance (recorded with the pin).
      expect(
        Math.abs(box.x + box.width / 2 - tickX(onset)),
      ).toBeLessThanOrEqual(1);
    }
  });

  test('the owner first-beat rest: a centre click on the FIRST column inserts ONE whole rest — nothing at beats 3/4/4.75 (owner report)', async ({
    page,
  }) => {
    // OWNER REPORT + CORRECTION: "when I add a rest as the first beat
    // in a 4/4 measure with nothing else in it auto-adds a rest at
    // beat 3, 4, 4.5 [corrected: 4.75]. Those extra rests seem
    // wrong." The cell path's round mapping let the centre of column
    // 0 (v = 0.5 — exactly a rounding boundary) fall to slot 1 on
    // float dust: [1, 16) = 15 slots decomposed into the greedy
    // half/quarter/eighth/sixteenth run at onsets 1/9/13/15 = beats
    // 1.25/3.25/4.25/4.75. The floor mapping resolves the centre to
    // the column the owner clicked: slot 0.
    await page.goto('/#/');
    await expect(page.locator('.canvas-zone')).toBeVisible();
    const measureHit = page.locator('.canvas-zone [data-measure-hit="4"]');
    const hitBox = await measureHit.boundingBox();
    if (hitBox === null) {
      throw new Error('unreachable');
    }
    // Region 0's CENTRE (fraction (0 + 0.5)/16 → v = 0.5),
    // mid-staff — the exact click the owner reported: the centre of
    // the FIRST drawn cell. RE-DERIVED under the region origin — the
    // pre-fix fraction 1/16 was the tick-grid column 0's centre =
    // the right EDGE of drawn region 0 — which the region-floor
    // mapping decides by DUST at exactly 1/16 (the fixture's doubles
    // land 1 ulp below 1 → floor 0; mathematically the boundary
    // opens region 1) (the four-rest decomposition at
    // beats 1.25/3.25/4.25/4.75 — the owner's ORIGINAL bug, now the
    // pin's mutation witness in reverse: v = 0.5 → floor 0 → ONE
    // whole rest at [0, 16)).
    await measureHit.click({
      button: 'right',
      position: { x: hitBox.width * (0.5 / 16), y: hitBox.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-rest"]').click();

    // ONE rest glyph — and it rides beat 1's onset tick column. The
    // count alone disproves the owner's extra rests at beats
    // 3/4/4.75 (the buggy run had four glyphs at 1.25/3.25/4.25/
    // 4.75); the position check pins WHERE the single glyph sits.
    const rests = page.locator('.canvas-zone [data-measure="4"] .rest');
    await expect(rests).toHaveCount(1);
    const slotWidth = hitBox.width / 16;
    const tickX = hitBox.x + slotWidth / 2; // onset tick of column 0
    const box = await rests.locator('path').first().boundingBox();
    if (box === null) {
      throw new Error('unreachable');
    }
    // Tolerance: the layout rounds to the roundPx grid and the glyph
    // centres EXACTLY on the anchor — 1px is slack, not a shift
    // allowance (the onset-tick pin's recorded tolerance).
    expect(Math.abs(box.x + box.width / 2 - tickX)).toBeLessThanOrEqual(1);
  });

  test('insert rest at a LEFT-HALF cell click targets the CLICKED cell (owner half-cell report — the gridX-origin mapping sent it one cell left)', async ({
    page,
  }) => {
    // OWNER HALF-CELL REPORT (verbatim): "if I click the left side
    // of the cell it highlights the cell to the left of the one I'm
    // targeting." The cell path used to floor the TICK-GRID
    // coordinate (gridX = measure.x + half a slot), so a click in
    // the LEFT half of drawn region s computed v ∈ [s − 0.5, s) →
    // slot s − 1. Companion to the owner-flow pin (review round):
    // this coordinate fails the old mapping DETERMINISTICALLY — the
    // pin is a mutation detector, not a coin flip.
    // m4 is empty: click centre-minus-ε — the LEFT half of region 4
    // (fraction 4.25/16 → v = 4.25 → floor 4). The old mapping saw
    // v = 3.75 → slot 3 → [3, 16) = 13 slots → THREE rests (half@3
    // + quarter@11 + sixteenth@15); region-floor says slot 4 →
    // [4, 16) = 12 slots → the greedy run's TWO rests (half@4 +
    // quarter@12) — the same run the centre pin above pins.
    await page.goto('/#/');
    await expect(page.locator('.canvas-zone')).toBeVisible();
    const measureHit = page.locator('.canvas-zone [data-measure-hit="4"]');
    const hitBox = await measureHit.boundingBox();
    if (hitBox === null) {
      throw new Error('unreachable');
    }
    await measureHit.click({
      button: 'right',
      position: { x: hitBox.width * (4.25 / 16), y: hitBox.height * 0.5 },
    });
    const menu = page.locator('[data-testid="context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="insert-rest"]').click();
    await expect(
      page.locator('.canvas-zone [data-measure="4"] .rest'),
    ).toHaveCount(2);
  });
});

/**
 * P3.5 RESIDUAL (P3.6): the owner editor's honest degradation. The
 * cache gate runs validateDocument, which does NOT check measure fill
 * — an overfull-grid document (5 quarters in 4/4 = 20 slots of 16)
 * passes the gate, hydrates, and layoutTrack's deliberate overfull
 * guard (P1 review item 2) throws. Pre-fix that white-screened the
 * editor; the shared useSafeLayout hook (LearnView's M1 pattern,
 * unified) degrades it to an error line + the hidden download
 * affordance (layoutHealthStore).
 *
 * The poison is injected through the REAL boot path: an IndexedDB
 * cached-song record + the currentSongId pointer, then a reload —
 * the same hydration the P1 walkthrough demo driver uses.
 */
test.describe('poisoned-document degradation (P3.5 residual)', () => {
  async function injectPoisonedCachedSong(
    page: import('@playwright/test').Page,
  ): Promise<void> {
    await page.evaluate(async () => {
      // IDB constants mirror src/app/storage/idb.ts (the standalone
      // evaluate context cannot import them — the P1 walkthrough
      // driver duplicates them the same way ON PURPOSE).
      const poisonedDocument = {
        tempo: [{ measureIndex: 0, bpm: 120 }],
        timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
        tracks: [
          {
            id: 'poison-guitar',
            name: 'Poisoned Guitar',
            instrument: {
              kind: 'fretted',
              instrumentId: 'guitar',
              tuning: {
                strings: [40, 45, 50, 55, 59, 64],
                names: ['E', 'A', 'D', 'G', 'B', 'e'],
              },
            },
            connected: true,
            measures: [
              {
                clef: 'tab',
                voices: [
                  {
                    // FIVE quarters in 4/4 — the overfull grid.
                    notes: Array.from({ length: 5 }, () => ({
                      string: 0,
                      fret: 0,
                      duration: { base: 'quarter', dots: 0, triplet: false },
                    })),
                  },
                ],
              },
            ],
          },
        ],
      };
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('stringtab', 2);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['songs', 'meta'], 'readwrite');
        tx.objectStore('songs').put({
          id: 'poisoned-song-0001',
          title: 'Poisoned Riff',
          document: poisonedDocument,
          updatedAt: 1735689600000,
        });
        tx.objectStore('meta').put('poisoned-song-0001', 'currentSongId');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    });
    await page.reload();
  }

  test('an overfull-grid cached song degrades to an error line, never a white screen', async ({
    page,
  }) => {
    // GIVEN the editor is up (and the IDB schema exists):
    await openEditor(page);

    // WHEN a poisoned cached song is injected through the real boot
    // path and the page reloads:
    await injectPoisonedCachedSong(page);

    // THEN the shell survives — five-zone chrome intact:
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await expect(page.locator('[data-zone="header"]')).toBeVisible();
    await expect(page.locator('[data-zone="toolbar"]')).toBeVisible();
    await expect(page.locator('[data-zone="statusbar"]')).toBeVisible();

    // AND the canvas shows the honest degradation line:
    await expect(
      page.locator('[data-testid="canvas-layout-error"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-testid="canvas-layout-error"]'),
    ).toContainText('could not be displayed');

    // AND the score is NOT rendered (the canvas is the error line):
    await expect(page.locator('[data-zone="canvas"] svg')).toHaveCount(0);

    // AND the download affordance hides with it (the LearnView M1
    // precedent — a song that cannot render cannot promise a
    // download either). Owner flyout lane: the affordance is now the
    // combined trigger (the format-specific testids ride the rows —
    // which never exist while the trigger itself is gated out).
    await expect(page.locator('[data-testid="header-download"]')).toHaveCount(
      0,
    );
  });
});

test('header buttons are icon-first and go icon-only on small screens', async ({
  page,
}) => {
  await openEditor(page);
  // Every header button carries an icon (owner review: icon-only
  // collapse on small screens requires the icon to exist).
  const ids = [
    'new-song',
    'header-print',
    'header-share',
    // Owner flyout lane: the combined download trigger (the two old
    // button testids moved onto the flyout rows).
    'header-download',
    'account-menu-button',
  ];
  const missingIcon = await page.evaluate(
    (testIds: string[]) =>
      testIds.filter((id) => {
        const btn = document.querySelector(`[data-testid="${id}"]`);
        return btn !== null && btn.querySelector('svg.ic') === null;
      }),
    ids,
  );
  expect(missingIcon).toEqual([]);
  await page.setViewportSize({ width: 420, height: 800 });
  await page.waitForTimeout(150);
  const labelDisplay = await page
    .locator('[data-testid="header-print"] .header-btn-label')
    .evaluate((el) => getComputedStyle(el).display);
  expect(labelDisplay).toBe('none');
  // Icon-only buttons stay usable: the account menu still opens.
  await page.locator('[data-testid="account-menu-button"]').click();
  await expect(page.locator('[data-testid="account-menu"]')).toBeVisible();
});
