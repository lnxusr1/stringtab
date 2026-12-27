/**
 * P2.10 PWA proofs (06 Phase 2 exit criteria: "boots fully offline
 * after first visit; update toast observed on a version bump").
 *
 * Runs against `npm run preview` (the default config — a production
 * build of dist/, local-only mode: no backend, the session probe
 * classifies the origin as no-api). The service worker is the REAL
 * vite-plugin-pwa product (registerType 'prompt', src/pwa/).
 *
 * The update-toast proof simulates a version bump honestly: the
 * browser's own SW update machinery does the detection. The bump is
 * a DISK mutation of the served dist/sw.js (a functionally inert
 * comment — the precache manifest is untouched) because Playwright's
 * route interception does NOT cover the browser-initiated SW script
 * fetch (verified: zero route hits on registration.update()). The
 * mutation is restored in a finally block; parallel specs installing
 * SWs inside the window get functionally identical bytes.
 */

import { expect, test, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** The served service-worker script (vite preview serves dist/ from
 *  disk — see the module doc for why the bump is a DISK mutation). */
const SW_PATH = join(process.cwd(), 'dist/sw.js');

/** Waits for the app shell + an ACTIVE service worker (registration
 *  happens after load; the precache install is localhost-fast). */
async function gotoWithActiveSW(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
}

test('offline boot: the app boots fully offline after the first visit (FR-7.1)', async ({
  page,
  context,
}) => {
  // GIVEN a first visit: the SW registers, installs (precache) and
  // activates — with no prior controller there is nothing to wait
  // for, so the fresh worker activates immediately (registerType
  // 'prompt' only defers UPDATES, not first installs).
  await gotoWithActiveSW(page);

  // WHEN the page reloads once (control is established on the
  // navigation after activation — no clientsClaim in the SW),
  await page.reload();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  const controlled = await page.evaluate(
    () => navigator.serviceWorker.controller !== null,
  );
  expect(controlled, 'the reloaded page must be SW-controlled').toBe(true);

  // THEN the network dies and the app reloads — it must boot from
  // the SW cache (the exit criterion's literal proof).
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  await expect(page.locator('.appbar-logo')).toHaveText('StringTab');

  await context.setOffline(false);
});

test('update toast: a version bump surfaces the FR-7.1 toast (reload loop)', async ({
  page,
}) => {
  await gotoWithActiveSW(page);
  // A controlled page (the realistic posture: the app is open when
  // the new version deploys).
  await page.reload();
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

  // GIVEN a simulated deploy: modified sw.js bytes on disk (the
  // browser's next update check fetches them — its own byte-diff
  // drives everything). Each bump is distinct: identical bytes would
  // not re-trigger the cycle.
  const original = await readFile(SW_PATH, 'utf8');
  try {
    await writeFile(SW_PATH, `${original}\n// e2e version-bump 1\n`);

    // WHEN the browser checks for updates,
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration === undefined) {
        throw new Error('no SW registration');
      }
      await registration.update();
    });

    // THEN the waiting worker surfaces the toast (prompt type: no
    // silent reload — the FR-7.1 consent moment).
    const toast = page.locator('[data-testid="update-toast"]');
    await expect(toast).toBeVisible({ timeout: 15_000 });
    await expect(toast).toContainText('new version');

    // 'Later' dismisses it.
    await page.locator('[data-testid="update-toast-dismiss"]').click();
    await expect(toast).toHaveCount(0);

    // AND the full loop: a second distinct bump re-surfaces the
    // toast, and 'Reload now' activates the waiting worker + reloads
    // onto the new version.
    await writeFile(SW_PATH, `${original}\n// e2e version-bump 2\n`);
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration === undefined) {
        throw new Error('no SW registration');
      }
      await registration.update();
    });
    await expect(toast).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-testid="update-toast-reload"]').click();
    // The page reloads onto the new version (the toast is gone with
    // the old document; the shell comes back).
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible({
      timeout: 20_000,
    });
    await expect(toast).toHaveCount(0);
  } finally {
    await writeFile(SW_PATH, original);
  }
});

test('install action: no capturable prompt → the manual hint opens (FR-7.1/FR-12.1.2)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

  // Headless Chromium never fires beforeinstallprompt (no install
  // eligibility/engagement) — the honest fallback is the manual
  // hint, and the button is never dead.
  await page.locator('[data-testid="header-install-app"]').click();
  const hint = page.locator('[data-testid="install-hint-dialog"]');
  await expect(hint).toBeVisible();
  await expect(page.locator('[data-testid="install-hint-copy"]')).toContainText(
    'Add to Home Screen',
  );
  await page.locator('[data-testid="install-hint-close"]').click();
  await expect(hint).toHaveCount(0);
});

test('shortcut help overlay: "?" opens, Escape + the close button dismiss (FR-7.4)', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

  const overlay = page.locator('[data-testid="shortcut-help-overlay"]');

  // '?' (Shift+/) outside a form field opens the overlay.
  await page.keyboard.press('?');
  await expect(overlay).toBeVisible();
  // The list enumerates the shortcuts that exist.
  await expect(overlay).toContainText('Undo');
  await expect(overlay).toContainText('Delete selected note');
  await expect(overlay).toContainText('context menu');

  // Escape closes.
  await page.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);

  // The close button works too.
  await page.keyboard.press('?');
  await expect(overlay).toBeVisible();
  await page.locator('[data-testid="shortcut-help-close"]').click();
  await expect(overlay).toHaveCount(0);

  // The trigger stays form-target exempt: typing '?' in a field must
  // NOT open it (FR-12.8.1 — fields stay typable).
  await page.goto('/#/login');
  await expect(page.locator('[data-testid="login-form"]')).toBeVisible();
  const usernameField = page.locator('[data-testid="auth-input-identifier"]');
  await usernameField.click();
  await page.keyboard.type('?');
  await expect(overlay).toHaveCount(0);
});
