/**
 * Premise guard for the P4 library-sort pins (tests/e2e-sync/
 * library-sort.spec.ts): the library route is ACCOUNT-GATED (05
 * FR-1.1.4 — "no guest editing"; the routing guard's phase table
 * collapses #/library to the editor outside signed-in /
 * expired-local sessions). This local-only suite has no API
 * surface, so the library view never renders HERE — the sort pins
 * live in the SIGNED-IN sync suite instead (the same precedent the
 * song-switch spec documents for the session-gated browse row).
 *
 * This pin keeps that reason TRUE: if a future change ever makes
 * the library reachable locally WITHOUT a session, the guard fails
 * here — loudly, on purpose — and the sort pins can move back to
 * the default suite with the gating decision stated. A vacuous
 * pass (the guard silently rotting while the sort spec stays in the
 * wrong suite) is exactly what this test exists to prevent.
 */

import { expect, test } from '@playwright/test';

test('the library route stays account-gated in local-only mode (premise guard for the sort pins)', async ({
  page,
}) => {
  // GIVEN a fresh local-only boot (no API surface — the session
  // settles at local-only):
  await page.goto('/#/library');

  // WHEN the deep link lands on #/library,
  // THEN the guard resolves the EDITOR (the default view) and the
  // library view never mounts — the account gate holds:
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  await expect(page.locator('[data-testid="library-view"]')).toHaveCount(0);
});
