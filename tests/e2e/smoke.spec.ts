import { expect, test } from '@playwright/test';

test('app shell loads and renders', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('StringTab');
  await expect(page.locator('.appbar-logo')).toHaveText('StringTab');
});

test('auth links carry no underline (owner review)', async ({ page }) => {
  // The auth page is #/login (the default build is local-only, so
  // '/' lands on the editor); the accent color says "link", the UA
  // underline was noise (owner review 2026-12-26).
  await page.goto('/#/login');
  await expect(page.locator('[data-testid="goto-register"]')).toBeVisible();
  for (const id of ['goto-register', 'goto-reset']) {
    await expect(page.locator(`[data-testid="${id}"]`)).toHaveCSS(
      'text-decoration-line',
      'none',
    );
  }
});
