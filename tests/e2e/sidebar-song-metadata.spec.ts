/**
 * Sidebar song-metadata lane — the SIDEBAR editing surface (05
 * FR-12.3 amendment; owner ruling verbatim: "should the artist and
 * perhaps other fields also be on the sidebar in the editor?" —
 * approved "ok, make it so.").
 *
 * The sidebar Song section grows Artist + Copyright inputs beside
 * the tag chip field. They dispatch the SAME editor store actions
 * the settings dialog routes the working song through
 * (editorStore.setSongArtist / setSongCopyright — the unit pins in
 * editorStore.test.ts hold the actions' contract: normalize, no-op
 * on identical, undo rides ONE command); this spec holds the
 * SURFACE: the inputs render in the section, commit on blur/Enter,
 * ride ONE undo entry each, and never overflow the narrow column.
 *
 * The CROSS-SURFACE pins (sidebar edit → library row cell → dialog
 * prefill — the one-source-of-truth proof) live in the SYNC suite
 * (tests/e2e-sync/sidebar-song-metadata.spec.ts): the library view
 * is account-gated (05 FR-1.1.4) and never renders in this
 * local-only suite (the library-gating.spec.ts premise guard owns
 * that claim).
 *
 * Empty posture (the ruling): empty = unattributed/absent (null,
 * never '') — the store's normalizers own the rule; the inputs show
 * '' for absent. A fresh seed song is unattributed, so both inputs
 * start empty.
 */

import { expect, test } from '@playwright/test';

/** Boots the local-only editor and returns the Song section's two
 *  metadata inputs (the seed song is the working song; the section
 *  renders open by default — FR-12.3.1). */
async function openSongSection(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  const artistInput = page.locator('[data-testid="sidebar-song-artist-input"]');
  const copyrightInput = page.locator(
    '[data-testid="sidebar-song-copyright-input"]',
  );
  await expect(artistInput).toBeVisible();
  await expect(copyrightInput).toBeVisible();
  return { artistInput, copyrightInput };
}

test('the sidebar artist input edits the working song and rides ONE undo command', async ({
  page,
}) => {
  // GIVEN a fresh local-only boot (the seed song is unattributed —
  // the input shows '' for the absent value, never 'null'):
  const { artistInput } = await openSongSection(page);
  await expect(artistInput).toHaveValue('');

  // WHEN an artist is typed and Enter pressed (the commit posture
  // mirrors the title field — blur/Enter commits through the SAME
  // store action the settings dialog routes the working song to):
  await artistInput.fill('Eagles');
  await artistInput.press('Enter');

  // THEN the input shows the STORE's value (the draft resets to the
  // normalized record value — the store is the single source of
  // truth, not the draft):
  await expect(artistInput).toHaveValue('Eagles');

  // AND the edit rides ONE undo entry (the existing one-command
  // target — the surface witness for the store pin): the toolbar's
  // undo arms, one click restores the unattributed state…
  const undo = page.locator('[data-testid="undo"]');
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(artistInput).toHaveValue('');

  // …and redo re-applies the attribution (one command each way).
  await page.locator('[data-testid="redo"]').click();
  await expect(artistInput).toHaveValue('Eagles');
});

test('the sidebar copyright input edits the working song and rides ONE undo command', async ({
  page,
}) => {
  // GIVEN a fresh local-only boot (the seed song carries no
  // copyright — absent renders as ''):
  const { copyrightInput } = await openSongSection(page);
  await expect(copyrightInput).toHaveValue('');

  // WHEN a rights line is typed and committed:
  await copyrightInput.fill('CC0');
  await copyrightInput.press('Enter');

  // THEN the input shows the store's value and the edit rides ONE
  // undo entry (the copyright command — the same one-command rule):
  await expect(copyrightInput).toHaveValue('CC0');
  const undo = page.locator('[data-testid="undo"]');
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(copyrightInput).toHaveValue('');
});

test('the sidebar Song section inputs never overflow the narrow column (480 drawer + 720 column)', async ({
  page,
}) => {
  // GIVEN the sidebar at PHONE width (the drawer posture — the
  // section stacks in the sidebar; the inputs must not blow the row
  // height or wrap ugly):
  await page.setViewportSize({ width: 480, height: 800 });
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  // Entering phone width collapses the drawer (the breakpoint
  // posture) — summon it:
  await page.locator('[data-testid="sidebar-toggle"]').click();
  const sidebar = page.locator('.sidebar');
  await expect(sidebar).toBeVisible();
  const artistInput = page.locator('[data-testid="sidebar-song-artist-input"]');
  await expect(artistInput).toBeVisible();

  // THEN the document and the sidebar NEVER overflow horizontally:
  const documentOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(documentOverflow).toBeLessThanOrEqual(0);
  const sidebarOverflow = await sidebar.evaluate(
    (element) => element.scrollWidth - element.clientWidth,
  );
  expect(sidebarOverflow).toBeLessThanOrEqual(0);

  // AND the Artist input stays inside the sidebar's box (no leak):
  const sidebarBox = await sidebar.boundingBox();
  const artistBox = await artistInput.boundingBox();
  expect(sidebarBox).not.toBeNull();
  expect(artistBox).not.toBeNull();
  expect(artistBox!.x + artistBox!.width).toBeLessThanOrEqual(
    sidebarBox!.x + sidebarBox!.width,
  );

  // AND the new inputs do not blow the row height: the Artist row
  // matches the TITLE row's height (the section's house field row —
  // same family, same chrome).
  const titleRowHeight = await page
    .locator('[data-testid="song-title-input"]')
    .evaluate(
      (input) =>
        input.closest('.prop-row')?.getBoundingClientRect().height ?? 0,
    );
  const artistRowHeight = await page
    .locator('[data-testid="sidebar-song-artist-input"]')
    .evaluate(
      (input) =>
        input.closest('.prop-row')?.getBoundingClientRect().height ?? 0,
    );
  expect(artistRowHeight).toBeCloseTo(titleRowHeight, 0);

  // GIVEN the WIDE layout at a narrow window (720 — just above the
  // 700px drawer breakpoint; the sidebar is the fixed 252px column):
  await page.setViewportSize({ width: 720, height: 800 });
  await expect(sidebar).toBeVisible();

  // THEN the same no-overflow discipline holds in the column:
  const columnOverflow = await sidebar.evaluate(
    (element) => element.scrollWidth - element.clientWidth,
  );
  expect(columnOverflow).toBeLessThanOrEqual(0);
  const columnArtistBox = await artistInput.boundingBox();
  const columnSidebarBox = await sidebar.boundingBox();
  expect(columnArtistBox).not.toBeNull();
  expect(columnSidebarBox).not.toBeNull();
  expect(columnArtistBox!.x + columnArtistBox!.width).toBeLessThanOrEqual(
    columnSidebarBox!.x + columnSidebarBox!.width,
  );
});

test('the sidebar metadata inputs commit on blur and an identical re-commit is a no-op', async ({
  page,
}) => {
  // GIVEN the sidebar artist input with a committed value:
  const { artistInput } = await openSongSection(page);
  await artistInput.fill('Eagles');
  await artistInput.press('Enter');
  await expect(artistInput).toHaveValue('Eagles');

  // WHEN the SAME value is re-committed through blur (the store's
  // no-op gate owns the claim — no SECOND undo entry is minted, so
  // ONE undo click empties the stack):
  await artistInput.fill('Eagles');
  await artistInput.press('Tab'); // blur → commit → no-op
  const undo = page.locator('[data-testid="undo"]');
  await expect(undo).toBeEnabled();
  await undo.click();

  // THEN the attribution is back to unattributed (the re-commit
  // minted nothing — had it minted, one undo would leave the stack
  // armed, not empty):
  await expect(artistInput).toHaveValue('');
  await expect(undo).toBeDisabled();
});
