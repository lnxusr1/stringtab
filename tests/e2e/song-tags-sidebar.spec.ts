/**
 * Library-tags lane — the SIDEBAR editing surface (05 FR-1.2
 * amendment; owner ruling: "wouldn't hurt to allow them on the
 * sidebar too since the song settings are present there as well").
 *
 * The sidebar Song section wears the SAME chip field the settings
 * dialog wears (the shared TagChipField) and dispatches the editor
 * store's ONE setSongTags action — the unit pins hold the action's
 * contract (trim/dedupe/append/remove, undo rides one command); this
 * spec holds the SURFACE: the chip field renders in the Song section,
 * type + Enter creates, × removes, and the duplicate/blank guards
 * keep the chip list honest before the store round trip.
 *
 * Local-only suite: the editor shell needs no session; the tag list
 * is song-record state the autosave feed carries (the cache-side
 * round trip is the sync suite's territory).
 *
 * RELOCATION NOTE (sidebar song-metadata lane): the 480 geometry pin
 * below USED to click a `back-to-library-button` testid that has
 * NEVER existed in src — born red, recorded twice in 06 as
 * pre-existing (the library is account-gated and never renders in
 * this local-only suite, so the LIBRARY-ROW badge half of the 085e5a4
 * claim could never pass HERE). The claim now lives where its premise
 * holds: the sidebar-side wrap is pinned below (the chip field is
 * the sidebar's OWN surface), and the library-row-badge geometry
 * witness moved to tests/e2e-sync/library-tags.spec.ts (the suite
 * where the library renders — the small-screen lane's precedent).
 */

import { expect, test } from '@playwright/test';

test('the sidebar Song section chip field adds and removes tags (one store action)', async ({
  page,
}) => {
  // GIVEN a fresh local-only boot (the seed song is the working
  // song; the Song section renders its chip field):
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  const chipField = page.locator('[data-testid="sidebar-song-tags"]');
  await expect(chipField).toBeVisible();
  const tagInput = page.locator('[data-testid="sidebar-song-tag-input"]');
  await expect(tagInput).toBeVisible();
  // A fresh song starts untagged:
  await expect(
    page.locator('[data-testid="sidebar-song-tag-chips"]'),
  ).toContainText('No tags');

  // WHEN a tag is typed and Enter pressed (the chip field creates
  // it on the song — create-on-use):
  await tagInput.fill('bluegrass');
  await tagInput.press('Enter');

  // THEN the chip appears (and the draft clears — the next tag is a
  // fresh keystroke away):
  await expect(
    page.locator('[data-testid="sidebar-song-tag-chip-bluegrass"]'),
  ).toBeVisible();
  await expect(tagInput).toHaveValue('');
  await expect(
    page.locator('[data-testid="sidebar-song-tag-chips"]'),
  ).not.toContainText('No tags');

  // GIVEN a second tag added through the same field:
  await tagInput.fill('jam');
  await tagInput.press('Enter');
  await expect(
    page.locator('[data-testid="sidebar-song-tag-chip-jam"]'),
  ).toBeVisible();

  // WHEN the SAME tag is typed again (exact duplicate):
  await tagInput.fill('jam');
  await tagInput.press('Enter');

  // THEN no second chip is minted (the field's dedupe guard — the
  // store's normalize would dedupe it anyway; the chip list stays
  // honest before the round trip):
  await expect(
    page.locator('[data-testid="sidebar-song-tag-chip-jam"]'),
  ).toHaveCount(1);

  // WHEN a BLANK draft is committed (Enter on whitespace):
  await tagInput.fill('   ');
  await tagInput.press('Enter');

  // THEN nothing is created (the empty chip is refused at the field):
  await expect(
    page.locator(
      '[data-testid="sidebar-song-tag-chips"] [data-testid^="sidebar-song-tag-chip-"]',
    ),
  ).toHaveCount(2);

  // WHEN a chip's ✕ is clicked:
  await page
    .locator(
      '[data-testid="sidebar-song-tag-chip-bluegrass"] [data-testid="sidebar-song-tag-remove"]',
    )
    .click();

  // THEN that chip is gone and the song SURVIVES (removing a tag
  // never removes the song — the owner semantics, pinned here at the
  // surface): the editor shell stands, the other chip stays.
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  await expect(
    page.locator('[data-testid="sidebar-song-tag-chip-bluegrass"]'),
  ).toHaveCount(0);
  await expect(
    page.locator('[data-testid="sidebar-song-tag-chip-jam"]'),
  ).toBeVisible();

  // WHEN the last chip is removed:
  await page
    .locator(
      '[data-testid="sidebar-song-tag-chip-jam"] [data-testid="sidebar-song-tag-remove"]',
    )
    .click();

  // THEN the field returns to its empty state:
  await expect(
    page.locator('[data-testid="sidebar-song-tag-chips"]'),
  ).toContainText('No tags');
});

test('an extreme tag wraps inside its chip and never leaks the sidebar row at 480 (review round 085e5a4; sidebar-side witness)', async ({
  page,
}) => {
  // GIVEN the sidebar at PHONE width (the drawer posture) with an
  // extreme tag typed onto the song:
  await page.setViewportSize({ width: 480, height: 800 });
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  // Entering phone width collapses the drawer (the breakpoint
  // posture) — summon it:
  await page.locator('[data-testid="sidebar-toggle"]').click();
  const sidebar = page.locator('.sidebar');
  await expect(sidebar).toBeVisible();
  const tagInput = page.locator('[data-testid="sidebar-song-tag-input"]');
  const extreme = 'x'.repeat(64);
  await tagInput.fill(extreme);
  await tagInput.press('Enter');
  const chip = page.locator(`[data-testid="sidebar-song-tag-chip-${extreme}"]`);
  await expect(chip).toBeVisible();

  // THEN the document AND the sidebar never overflow horizontally
  // (the chip WRAPS inside its own box — the row never leaks):
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const sidebarOverflow = await sidebar.evaluate(
    (element) => element.scrollWidth - element.clientWidth,
  );
  expect(sidebarOverflow).toBeLessThanOrEqual(0);

  // AND the chip's box stays inside the sidebar's box (the leak
  // claim, scoped to the surface that actually renders here — the
  // library-row-badge witness lives in the sync suite):
  const sidebarBox = await sidebar.boundingBox();
  const chipBox = await chip.boundingBox();
  expect(sidebarBox).not.toBeNull();
  expect(chipBox).not.toBeNull();
  expect(chipBox!.x + chipBox!.width).toBeLessThanOrEqual(
    sidebarBox!.x + sidebarBox!.width,
  );
});
