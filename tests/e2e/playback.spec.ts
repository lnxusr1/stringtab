/**
 * Playback e2e pins (P4.1 exit criteria: "play/stop/metro/loop toggle
 * states").
 *
 * Runs against the PROD build (`npm run preview`, per
 * playwright.config.ts) — the transport is product chrome, not dev
 * scaffolding. Headless Chromium runs the REAL engine (WebAudio is
 * available there); the pins are UI-truth pins (aria-pressed states,
 * glyph swaps, the Space shortcut) plus one end-to-end proof that a
 * play pass runs to the seed song's end and stops itself.
 *
 * No FR identifiers appear in assertions or comments that mirror
 * user-visible strings — the transport titles are checked as the
 * user sees them.
 */

import { expect, test } from '@playwright/test';

const TRANSPORT_PLAY = '[data-testid="transport-play"]';
const TRANSPORT_STOP = '[data-testid="transport-stop"]';
const TRANSPORT_METRONOME = '[data-testid="transport-metronome"]';
const TRANSPORT_LOOP = '[data-testid="transport-loop"]';

async function openEditor(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
}

/** Blur whatever holds focus so a bare Space reaches the window
 *  handler (a focused BUTTON keeps its native Space activation —
 *  the transport skips those on purpose). */
async function blurActiveElement(page: import('@playwright/test').Page) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
}

test.describe('status-bar transport (P4.1)', () => {
  test('the transport is live chrome, not the disabled placeholder', async ({
    page,
  }) => {
    // GIVEN the editor is open:
    await openEditor(page);

    // WHEN the status bar renders,
    const play = page.locator(TRANSPORT_PLAY);

    // THEN all four controls exist, are enabled, and carry honest
    // accessible names + titles (no FR identifiers in the strings):
    await expect(page.locator('[data-testid="transport"]')).toBeVisible();
    await expect(play).toBeEnabled();
    await expect(page.locator(TRANSPORT_STOP)).toBeEnabled();
    await expect(page.locator(TRANSPORT_METRONOME)).toBeEnabled();
    await expect(page.locator(TRANSPORT_LOOP)).toBeEnabled();
    await expect(play).toHaveAttribute('aria-label', 'Play');
    await expect(play).toHaveAttribute('title', 'Play (Space)');
    await expect(page.locator(TRANSPORT_STOP)).toHaveAttribute(
      'aria-label',
      'Stop',
    );
    await expect(page.locator(TRANSPORT_METRONOME)).toHaveAttribute(
      'aria-label',
      'Metronome',
    );
    await expect(page.locator(TRANSPORT_LOOP)).toHaveAttribute(
      'aria-label',
      'Loop',
    );

    // AND the toggles start OFF (the mockup's plain buttons):
    await expect(play).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator(TRANSPORT_METRONOME)).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect(page.locator(TRANSPORT_LOOP)).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    // The play glyph is the stopped-state ▶:
    await expect(play).toHaveText('▶');
  });

  test('play toggles aria-pressed and swaps the glyph (the mockup swap)', async ({
    page,
  }) => {
    // GIVEN the editor is open:
    await openEditor(page);
    const play = page.locator(TRANSPORT_PLAY);

    // WHEN play is pressed,
    await play.click();

    // THEN the transport reports playing (aria-pressed + the ⏸
    // glyph + the pause title):
    await expect(play).toHaveAttribute('aria-pressed', 'true');
    await expect(play).toHaveText('⏸');
    await expect(play).toHaveAttribute('title', 'Pause (Space)');

    // WHEN play is pressed again (the toggle),
    await play.click();

    // THEN it is stopped again:
    await expect(play).toHaveAttribute('aria-pressed', 'false');
    await expect(play).toHaveText('▶');
  });

  test('stop resets a playing transport', async ({ page }) => {
    // GIVEN a playing transport:
    await openEditor(page);
    await page.locator(TRANSPORT_PLAY).click();
    await expect(page.locator(TRANSPORT_PLAY)).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // WHEN stop is pressed,
    await page.locator(TRANSPORT_STOP).click();

    // THEN the transport is stopped (and stop itself is momentary —
    // no aria-pressed lie on an action button):
    await expect(page.locator(TRANSPORT_PLAY)).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect(page.locator(TRANSPORT_STOP)).not.toHaveAttribute(
      'aria-pressed',
      /.*/,
    );
  });

  test('metronome and loop toggle their aria-pressed states', async ({
    page,
  }) => {
    // GIVEN the editor is open:
    await openEditor(page);
    const metronome = page.locator(TRANSPORT_METRONOME);
    const loop = page.locator(TRANSPORT_LOOP);

    // WHEN each toggle is pressed,
    await metronome.click();
    await expect(metronome).toHaveAttribute('aria-pressed', 'true');
    await loop.click();
    await expect(loop).toHaveAttribute('aria-pressed', 'true');

    // WHEN each is pressed again,
    await metronome.click();
    await expect(metronome).toHaveAttribute('aria-pressed', 'false');
    await loop.click();
    await expect(loop).toHaveAttribute('aria-pressed', 'false');
  });

  test('the toggles carry the mockup SVG icons', async ({ page }) => {
    // GIVEN the editor is open:
    await openEditor(page);

    // WHEN the status bar renders,
    // THEN metronome + loop carry inline SVG icons (the mockup's
    // transport block) and play/stop carry their glyphs:
    await expect(page.locator(`${TRANSPORT_METRONOME} svg`)).toHaveCount(1);
    await expect(page.locator(`${TRANSPORT_LOOP} svg`)).toHaveCount(1);
  });

  test("Space toggles play/stop (the mockup's Play (Space) affordance)", async ({
    page,
  }) => {
    // GIVEN the editor is open with nothing focused:
    await openEditor(page);
    await blurActiveElement(page);
    const play = page.locator(TRANSPORT_PLAY);

    // WHEN Space is pressed,
    await page.keyboard.press('Space');

    // THEN playback starts:
    await expect(play).toHaveAttribute('aria-pressed', 'true');

    // WHEN Space is pressed again,
    await page.keyboard.press('Space');

    // THEN playback stops:
    await expect(play).toHaveAttribute('aria-pressed', 'false');
  });

  test('Space inside a text field types a space instead of toggling', async ({
    page,
  }) => {
    // GIVEN the editor is open with a probe text field focused
    // (FR-12.8.1 keeps form fields typable):
    await openEditor(page);
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.setAttribute('data-testid', 'e2e-space-probe');
      document.body.appendChild(input);
      input.focus();
    });

    // WHEN Space is pressed,
    await page.keyboard.press('Space');

    // THEN the transport did NOT move (the field ate the key):
    await expect(page.locator('[data-testid="e2e-space-probe"]')).toHaveValue(
      ' ',
    );
    await expect(page.locator(TRANSPORT_PLAY)).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    // Clean up the probe.
    await page.evaluate(() => {
      document.querySelector('[data-testid="e2e-space-probe"]')?.remove();
    });
  });

  test('Space on a focused link does not toggle the transport', async ({
    page,
  }) => {
    // GIVEN the editor is open with a probe link focused (a focused
    // link keeps its focus context — P4 review sweep):
    await openEditor(page);
    await page.evaluate(() => {
      const link = document.createElement('a');
      link.href = '#e2e-space-link-probe';
      link.setAttribute('data-testid', 'e2e-space-probe-link');
      link.textContent = 'probe';
      document.body.appendChild(link);
      link.focus();
    });

    // WHEN Space is pressed,
    await page.keyboard.press('Space');

    // THEN the transport did NOT move (the link exemption holds):
    await expect(page.locator(TRANSPORT_PLAY)).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    // Clean up the probe.
    await page.evaluate(() => {
      document.querySelector('[data-testid="e2e-space-probe-link"]')?.remove();
    });
  });

  test('a keydown handler that consumed Space wins over the shortcut', async ({
    page,
  }) => {
    // GIVEN the editor is open with a capture-phase probe that
    // preventDefaults Space (another handler owns the key — P4
    // review sweep: defaultPrevented is honored):
    await openEditor(page);
    await blurActiveElement(page);
    await page.evaluate(() => {
      window.addEventListener(
        'keydown',
        (event) => {
          if (event.key === ' ') {
            event.preventDefault();
          }
        },
        true,
      );
    });

    // WHEN Space is pressed,
    await page.keyboard.press('Space');

    // THEN the transport stayed stopped (the consuming handler won):
    await expect(page.locator(TRANSPORT_PLAY)).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  test('a play pass runs to the seed song end and stops itself', async ({
    page,
  }) => {
    // GIVEN the editor is open (the seed song: 5 measures × 2 s at
    // 120 BPM = 10 s of music):
    await openEditor(page);
    const play = page.locator(TRANSPORT_PLAY);

    // WHEN play is pressed,
    await play.click();
    await expect(play).toHaveAttribute('aria-pressed', 'true');

    // THEN the pass runs to the end WITHOUT loop and the transport
    // reports stopped on its own (the scheduler's timeline-end
    // callback through the real engine — generous timeout for the
    // 10 s song + startup slack):
    await expect(play).toHaveAttribute('aria-pressed', 'false', {
      timeout: 20_000,
    });
  });

  test('transport interactions raise no page errors', async ({ page }) => {
    // GIVEN a page-error collector:
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await openEditor(page);

    // WHEN the whole transport surface is exercised (play, stop,
    // metronome, loop, Space, and a metronome-on play pass),
    await blurActiveElement(page);
    const play = page.locator(TRANSPORT_PLAY);
    await play.click();
    await page.locator(TRANSPORT_METRONOME).click();
    await page.locator(TRANSPORT_LOOP).click();
    await page.locator(TRANSPORT_STOP).click();
    await play.click();
    await page.keyboard.press('Space');

    // THEN nothing exploded (the engine degrades honestly; the UI
    // never throws at the user):
    expect(pageErrors).toEqual([]);
  });
});
