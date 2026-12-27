/**
 * P2.4 CONFLICT PROOF (06 Phase 2 exit criteria, verbatim shape):
 *
 *   "two browsers edit the same song offline in divergent ways;
 *    both resolutions ("keep server" / "overwrite") behave per SY-2
 *    with no silent loss" (two scripted e2e runs).
 *
 * Run 1 (keep server): the local outbox is discarded and the server
 * version refetched — the other device's edit survives everywhere.
 * Run 2 (overwrite): the local document is re-stamped with the
 * server's current version and re-PUT — this device's edit wins and
 * propagates back to the other browser after its next sync.
 * Run 3 (discoverability — owner report): the conflict note had NO
 * way forward: in the editor only the DOT opened the panel, and the
 * LIBRARY route (no status bar) showed a conflict badge with no
 * reachable panel. Run 3 pins: the status TEXT is a button that
 * opens the panel (grammar included — "1 song needs resolution",
 * plus the WCAG 2.5.3 label-in-name accessible name), the dot keeps
 * its click, and the library appbar trigger hosts the same panel —
 * resolving from there clears the row badge + trigger. The review
 * round adds two narrow-viewport/empty-line pins to run 3: the
 * generic "in sync" empty line never renders outside the synced
 * state, and the popover stays FULLY inside the viewport when the
 * appbar wraps at phone widths.
 *
 * "No silent loss" = the conflict is SURFACED before any choice
 * (status + panel), the choice is explicit, and the resolution's
 * outcome is visible on every device involved.
 */

import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import {
  BASE_URL,
  apiSong,
  expectSyncStatus,
  login,
  readCacheRecord,
  readCurrentSongPointer,
  registerAndVerify,
  setCurrentSongPointer,
  triggerDrain,
  uniqueUsername,
  waitFor,
  waitForOutboxCount,
  waitForSongInCache,
  createFirstSongViaLibrary,
} from './helpers';

interface ConflictScenario {
  contextA: BrowserContext;
  pageA: Page;
  contextB: BrowserContext;
  pageB: Page;
  songId: string;
}

/** Builds the divergent-offline-edit scenario: A creates the song
 *  (server v1), B logs into the same account on a fresh profile and
 *  opens it, both go offline, A edits to 130, B edits to 140, A
 *  reconnects first (its PUT lands: v2), B reconnects into the 409.
 */
async function buildConflictScenario(
  browser: Browser,
  username: string,
): Promise<ConflictScenario> {
  // --- Browser A: register + login + create the song + sync.
  const contextA = await browser.newContext();
  const pageA = await contextA.newPage();
  await registerAndVerify(contextA.request, username);
  await login(contextA.request, username);
  await pageA.goto(`${BASE_URL}/`);
  // Fresh account → library landing → the CTA creates the scenario
  // song (no editor swap guard on this path — the seed never fronts
  // a signed-in session).
  await createFirstSongViaLibrary(pageA);
  pageA.on('dialog', (dialog) => void dialog.accept());
  await waitForOutboxCount(pageA, 1);
  await triggerDrain(pageA);
  await expectSyncStatus(pageA, /Synced/);
  const songId = await readCurrentSongPointer(pageA);
  expect(songId).not.toBeNull();
  await waitFor(
    async () => {
      const res = await contextA.request.get(`${BASE_URL}/api/songs/${songId}`);
      return res.ok() ? res : null;
    },
    () => true,
    15_000,
    'the song reaches the server',
  );

  // --- Browser B: fresh profile, SAME account. First login = full
  // fetch (no marker yet) — the song lands in B's cache.
  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  await login(contextB.request, username);
  await pageB.goto(`${BASE_URL}/`);
  // B lands on the library (fresh cache); the pointer seam below
  // waits on the cache record directly.
  // Polled, not one-shot (P3.8 triage — the same race the
  // cross-browser proof hit): "Synced" can render while the boot
  // full-fetch is still in flight; the pointer seam below needs the
  // cache record to already exist.
  await waitForSongInCache(pageB, songId as string);
  // Open it in B's editor (the working-song pointer seam — the P2.9
  // library UI will own song opening; see helpers.ts).
  await setCurrentSongPointer(pageB, songId as string);
  // Fresh load with an EMPTY hash: the landing URL is #library, and a
  // reload re-resolves the guard against that explicit route — the
  // editor default only resolves from the root.
  await pageB.goto(`${BASE_URL}/`);
  await expect(pageB.locator('[data-testid="editor-shell"]')).toBeVisible();
  await expect(pageB.locator('[data-testid="tempo-value"]')).toHaveText(
    '120 BPM',
  );

  // --- Both go OFFLINE and diverge: A → 130, B → 140.
  await contextA.setOffline(true);
  await contextB.setOffline(true);
  await pageA.locator('[aria-label="Increase tempo"]').click(); // 130
  await waitForOutboxCount(pageA, 1);
  await pageB.locator('[aria-label="Increase tempo"]').click(); // 130
  await pageB.locator('[aria-label="Increase tempo"]').click(); // 140
  await waitForOutboxCount(pageB, 1);

  // --- A reconnects FIRST: its PUT (version 1) lands — v2.
  await contextA.setOffline(false);
  await triggerDrain(pageA);
  await expectSyncStatus(pageA, /Synced/);
  const serverAfterA = await apiSong(contextA.request, songId as string);
  expect(serverAfterA.version).toBe(2);
  expect(serverAfterA.document.tempo?.[0]?.bpm).toBe(130);

  // --- B reconnects: its PUT (version 1) is STALE → 409 → SY-2
  // conflict state (surfaced, not resolved silently).
  await contextB.setOffline(false);
  await triggerDrain(pageB);
  await expectSyncStatus(pageB, /Conflict/);

  return { contextA, pageA, contextB, pageB, songId: songId as string };
}

test('conflict run 1 — keep server: discard local outbox + refetch (SY-2)', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const scenario = await buildConflictScenario(
    browser,
    uniqueUsername('e2esyncc1'),
  );
  try {
    // The conflict is surfaced with BOTH resolutions available —
    // no silent resolution (SY-2).
    await scenario.pageB.locator('[data-testid="sync-dot"]').click();
    await expect(
      scenario.pageB.locator(
        `[data-testid="conflict-keep-server-${scenario.songId}"]`,
      ),
    ).toBeVisible();
    await expect(
      scenario.pageB.locator(
        `[data-testid="conflict-overwrite-${scenario.songId}"]`,
      ),
    ).toBeVisible();

    // Review round #4 (honest copy): the stakes line admits the
    // same-device path — two tabs on one song are a conflict source
    // (the user-guide documents it), never just "another device".
    await expect(
      scenario.pageB.locator('[data-testid="sync-conflict-stakes"]'),
    ).toContainText('another device or tab');

    // --- Choose "keep server version".
    await scenario.pageB
      .locator(`[data-testid="conflict-keep-server-${scenario.songId}"]`)
      .click();
    await expectSyncStatus(scenario.pageB, /Synced/);

    // B's cache is now the SERVER record (A's edit: 130, v2)...
    const cached = await readCacheRecord(scenario.pageB, scenario.songId);
    expect(cached?.version).toBe(2);
    expect(cached?.bpm).toBe(130);
    // ...the server is untouched by the resolution...
    const server = await apiSong(scenario.contextB.request, scenario.songId);
    expect(server.version).toBe(2);
    expect(server.document.tempo?.[0]?.bpm).toBe(130);
    // ...and B's editor shows the server state after a reload (the
    // discarded 140 was an explicit choice, never a silent loss).
    await scenario.pageB.reload();
    await expect(
      scenario.pageB.locator('[data-testid="tempo-value"]'),
    ).toHaveText('130 BPM');
  } finally {
    await scenario.contextA.close();
    await scenario.contextB.close();
  }
});

test('conflict run 2 — overwrite: re-stamp + re-PUT; the edit propagates back', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const scenario = await buildConflictScenario(
    browser,
    uniqueUsername('e2esyncc2'),
  );
  try {
    await scenario.pageB.locator('[data-testid="sync-dot"]').click();

    // --- Choose "overwrite server": B's local document (140) is
    // re-stamped with the server's CURRENT version and re-PUT.
    await scenario.pageB
      .locator(`[data-testid="conflict-overwrite-${scenario.songId}"]`)
      .click();
    await expectSyncStatus(scenario.pageB, /Synced/);

    // The server now holds B's edit at version 3...
    const server = await apiSong(scenario.contextB.request, scenario.songId);
    expect(server.version).toBe(3);
    expect(server.document.tempo?.[0]?.bpm).toBe(140);

    // ...and A syncs back: its delta pull applies B's change, the
    // editor shows it after a reload (no silent loss on either side
    // — both resolutions are explicit and visible).
    await triggerDrain(scenario.pageA);
    await waitFor(
      async () => {
        const record = await readCacheRecord(scenario.pageA, scenario.songId);
        return record?.version === 3 ? record : null;
      },
      (record) => record.bpm === 140,
      15_000,
      "A's cache reflects B's edit",
    );
    await scenario.pageA.reload();
    await expect(
      scenario.pageA.locator('[data-testid="tempo-value"]'),
    ).toHaveText('140 BPM');
  } finally {
    await scenario.contextA.close();
    await scenario.contextB.close();
  }
});

test('conflict run 3 — the note is reachable: editor status text + library appbar trigger', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const scenario = await buildConflictScenario(
    browser,
    uniqueUsername('e2esyncc3'),
  );
  try {
    const pageB = scenario.pageB;

    // --- EDITOR: the conflict status TEXT is the affordance (the
    // owner had no idea how to fix the note). The grammar ships
    // fixed ("1 song NEEDS resolution" — the verb agrees) and the
    // button names the way forward.
    const statusText = pageB.locator('[data-testid="sync-status"]');
    await expect(statusText).toHaveText('Conflict — 1 song needs resolution');
    await expect(statusText).toHaveAttribute(
      'title',
      'Open the sync panel to resolve the conflict',
    );
    // WCAG 2.5.3 label-in-name (review round #3): the accessible
    // name CONTAINS the visible text and appends the action — a
    // screen-reader user hears what they would click, never a
    // replacement for what the eye reads.
    await expect(statusText).toHaveAttribute(
      'aria-label',
      'Conflict — 1 song needs resolution — open the sync panel',
    );
    await expect(
      pageB.locator('button[data-testid="sync-status"]'),
    ).toHaveCount(1);

    // Clicking the TEXT opens the panel with BOTH resolutions.
    await statusText.click();
    await expect(pageB.locator('[data-testid="sync-panel"]')).toBeVisible();
    await expect(
      pageB.locator(`[data-testid="conflict-keep-server-${scenario.songId}"]`),
    ).toBeVisible();
    await expect(
      pageB.locator(`[data-testid="conflict-overwrite-${scenario.songId}"]`),
    ).toBeVisible();

    // Review round #1: the generic "in sync" empty line never
    // renders outside the synced state — the panel carries the
    // conflict rows, not a "Nothing needs attention" contradiction
    // (the unit pin for the full state table lives in
    // syncStatus.test.ts).
    await expect(pageB.locator('[data-testid="sync-panel-empty"]')).toHaveCount(
      0,
    );

    // The dot keeps its click: close, then reopen through the dot.
    await pageB.locator('[data-testid="sync-dot"]').click();
    await expect(pageB.locator('[data-testid="sync-panel"]')).toBeHidden();
    await pageB.locator('[data-testid="sync-dot"]').click();
    await expect(pageB.locator('[data-testid="sync-panel"]')).toBeVisible();
    await pageB.locator('[data-testid="sync-dot"]').click();

    // --- LIBRARY route: NO status bar lives here — the appbar
    // trigger is the reachability fix. The row carries the conflict
    // badge and the trigger carries the honest count.
    await pageB.evaluate(() => {
      window.location.hash = '#/library';
    });
    await expect(pageB.locator('[data-testid="library-view"]')).toBeVisible();
    await expect(
      pageB.locator(
        `[data-testid="library-row-${scenario.songId}"] [data-testid="library-row-badge-conflict"]`,
      ),
    ).toBeVisible();

    const trigger = pageB.locator('[data-testid="library-sync-panel-trigger"]');
    await expect(trigger).toBeVisible();
    await expect(trigger).toContainText('Sync panel — 1 change to resolve');

    // The trigger opens the SAME panel as a popover under it.
    await trigger.click();
    await expect(pageB.locator('[data-testid="sync-panel"]')).toBeVisible();
    await expect(
      pageB.locator(`[data-testid="conflict-overwrite-${scenario.songId}"]`),
    ).toBeVisible();

    // --- NARROW VIEWPORT (review round #2): the appbar WRAPS at
    // phone widths — with the non-idle pill (B's held 409 op keeps
    // pendingCount at 1) the trigger lands on a wrapped row at the
    // LEFT edge, where the old inherited right:0 anchor hung the
    // 340px panel off-screen into the void. The popover is fixed +
    // viewport-guarded (the ContextMenu pattern): close, shrink to
    // 360px, reopen, and measure the popover FULLY inside the
    // viewport. Placement is computed at mount, so the resize must
    // precede the reopen.
    await trigger.click(); // close the popover before the resize
    await pageB.setViewportSize({ width: 360, height: 720 });
    await expect(trigger).toBeVisible();
    await trigger.click();
    const popover = pageB.locator('[data-testid="sync-panel"]');
    await expect(popover).toBeVisible();
    const popoverBox = await popover.boundingBox();
    expect(popoverBox).not.toBeNull();
    expect(popoverBox!.x).toBeGreaterThanOrEqual(0);
    expect(popoverBox!.x + popoverBox!.width).toBeLessThanOrEqual(360);
    expect(popoverBox!.y).toBeGreaterThanOrEqual(0);
    expect(popoverBox!.y + popoverBox!.height).toBeLessThanOrEqual(720);

    // --- Resolve from the library popover (overwrite): the repo
    // republishes, the library re-reads — the trigger clears
    // (nothing left to resolve) and the row badge clears with it.
    await pageB
      .locator(`[data-testid="conflict-overwrite-${scenario.songId}"]`)
      .click();
    await expect(trigger).toHaveCount(0);
    await expect(
      pageB.locator('[data-testid="library-row-badge-conflict"]'),
    ).toHaveCount(0);
    // The song itself survives — only the conflict cleared.
    await expect(
      pageB.locator(`[data-testid="library-row-${scenario.songId}"]`),
    ).toBeVisible();
  } finally {
    await scenario.contextA.close();
    await scenario.contextB.close();
  }
});
