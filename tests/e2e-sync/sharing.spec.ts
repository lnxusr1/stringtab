/**
 * P3.5 sharing proofs (06 Phase 3 — Sharing exit criteria, VERBATIM):
 *
 *   - "anonymous visitor opens a public link and sees the read-only
 *     learn view (no edit affordances)"
 *   - "share-to-user grant is listed in the owner's grants UI
 *     (FR-10.1.4) and revokes for the named username"
 *   - "non-grantee (incl. anonymous) opening a user-granted URL gets
 *     404 song_not_found"
 *   - "grantee with a session sees it read-only (FR-10.2.5)"
 *   - "slug redirect works after a slug change"
 *   - "download toggles honored per song and account-wide (viewer
 *     fetch GET /api/public/@{username}/{songSlug}/tef when disabled
 *     → 403 download_disabled — public and grantee cases; owner
 *     downloads unaffected — 02/05 FR-10.1.3)"
 *
 * Plus the chunk's interaction bar: shared songs remain editable by
 * the owner (share ≠ lock), and the read-only stripping must NOT
 * leak into owner views (the owner's editor keeps its full chrome
 * while a stranger's learn view of the SAME song is stripped).
 *
 * Real backend, same-origin (tools/e2e/serve-real-backend.sh). The
 * helper patterns are the conflict-proof/library precedent — with
 * one correction that spec's seam forces: every browser ACTOR gets
 * its OWN context (registerAndVerify/login ride that context's
 * request jar, so the actor's pages see the session; the test-level
 * `request` fixture is a SEPARATE jar and must not mix actors).
 */

import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import {
  BASE_URL,
  apiCreateSong,
  login,
  registerAndVerify,
  setCurrentSongPointer,
  uniqueUsername,
  waitForSongInCache,
} from './helpers';

/** A serializer-valid document (tempo + time-signature + one track
 *  with notes — the viewer .tef endpoint runs the real 04
 *  serializer on it). */
function learnDocument(): unknown {
  return {
    tempo: [{ measureIndex: 0, bpm: 120 }],
    timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
    keySignatures: [],
    tracks: [
      {
        id: 't1',
        name: 'Guitar',
        connected: true,
        instrument: {
          kind: 'fretted',
          instrumentId: 'guitar',
          tuning: {
            strings: [40, 45, 50, 55, 59, 64],
            names: ['E', 'A', 'D', 'G', 'B', 'E'],
          },
        },
        measures: [
          {
            clef: 'tab',
            voices: [
              {
                notes: [
                  {
                    string: 0,
                    fret: 0,
                    duration: { base: 'quarter', dots: 0, triplet: false },
                  },
                  {
                    string: 1,
                    fret: 1,
                    duration: { base: 'quarter', dots: 0, triplet: false },
                  },
                  {
                    string: 2,
                    fret: 2,
                    duration: { base: 'quarter', dots: 0, triplet: false },
                  },
                  {
                    string: 3,
                    fret: 3,
                    duration: { base: 'quarter', dots: 0, triplet: false },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

/** The M1 shape (P3.5 review): a bare number where the model expects
 *  a duration object — STORABLE through the API's opaque-JSON contract
 *  (02). The learn view must degrade honestly on it, not white-screen
 *  (the layout guard throws a named RangeError; the server viewer .tef
 *  refuses cleanly — tools/server/share-tests.sh section 14). */
function poisonedDocument(): unknown {
  const document = learnDocument() as {
    tracks: Array<{
      measures: Array<{
        voices: Array<{ notes: Array<Record<string, unknown>> }>;
      }>;
    }>;
  };
  document.tracks[0].measures[0].voices[0].notes[0].duration = 1;
  return document;
}

/** The edit-affordance inventory the learn view must NOT carry
 *  (FR-12.1.1 stripping; the exit criterion says "no edit
 *  affordances" — assert their ABSENCE, not just presence). */
const EDIT_AFFORDANCE_TESTIDS = [
  'song-switcher-button',
  'header-share',
  'account-menu-button',
  // Owner flyout lane: the combined download trigger (the two old
  // button testids moved onto the flyout rows — which never exist
  // outside the editor header anyway).
  'header-download',
  'sidebar-toggle',
  'undo',
  'redo',
  'cut',
  'copy',
  'paste',
  'delete-note',
  'default-duration',
  'tempo-stepper',
] as const;

async function expectNoEditAffordances(page: Page): Promise<void> {
  for (const testId of EDIT_AFFORDANCE_TESTIDS) {
    await expect(
      page.locator(`[data-testid="${testId}"]`),
      `edit affordance "${testId}" must not exist in the learn view`,
    ).toHaveCount(0);
  }
  // The chrome ZONES themselves: toolbar + sidebar are gone.
  await expect(page.locator('[data-zone="toolbar"]')).toHaveCount(0);
  await expect(page.locator('.sidebar')).toHaveCount(0);
}

/** Grants the song publicly through the real API (setup — the UI
 *  grant flow gets its own proof in test 2). */
async function grantPublic(
  request: APIRequestContext,
  songId: string,
): Promise<void> {
  const res = await request.post(`${BASE_URL}/api/songs/${songId}/share`, {
    data: { grant: { kind: 'public' } },
  });
  expect(
    res.ok(),
    `public grant should succeed (got ${res.status()})`,
  ).toBeTruthy();
}

// ============================================================================
// 1. Anonymous visitor opens a public link — read-only learn view,
//    ZERO edit affordances (06 exit wording, first bullet).
// ============================================================================
test('anonymous public link: read-only learn view with no edit affordances', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const owner = uniqueUsername();

  // --- Owner: own context (the jar the setup logins ride), register
  // + verify + login + a real song + a public grant — all API-side;
  // the owner's browser never enters this proof.
  const ownerContext = await browser.newContext();
  await registerAndVerify(ownerContext.request, owner);
  await login(ownerContext.request, owner);
  const song = await apiCreateSong(ownerContext.request, {
    id: crypto.randomUUID(),
    title: 'Anonymous Public Proof',
    document: learnDocument(),
  });
  await grantPublic(ownerContext.request, song.id);

  // --- The anonymous visitor (fresh context — NO session at all).
  const anonContext = await browser.newContext();
  const page = await anonContext.newPage();
  try {
    await page.goto(`${BASE_URL}/@${owner}/${song.slug}`);

    // The learn view renders the song...
    await expect(page.locator('[data-testid="learn-view"]')).toBeVisible();
    await expect(page.locator('[data-testid="learn-title"]')).toHaveText(
      'Anonymous Public Proof',
    );
    await expect(page.locator('[data-testid="learn-owner"]')).toContainText(
      owner,
    );
    // ...read-only: the score paints (canvas zone kept — FR-12.1.1).
    await expect(
      page.locator('[data-zone="canvas"] svg[role="img"]'),
    ).toBeVisible();

    // Navigation works (FR-10.2.2): zoom steppers ride the status
    // bar and actually zoom.
    await expect(page.locator('[data-testid="learn-zoom-value"]')).toHaveText(
      '100%',
    );
    await page.locator('[data-testid="learn-zoom-in"]').click();
    await expect(page.locator('[data-testid="learn-zoom-value"]')).toHaveText(
      '150%',
    );

    // ZERO edit affordances (the exit criterion's wording): the
    // inventory is absent — toolbar/sidebar zones, every edit
    // testid, the owner-only header actions.
    await expectNoEditAffordances(page);

    // No context menu on right-click (the editor's canvas entry
    // point), and a left-click places nothing (no handler at all).
    const canvas = page.locator('[data-zone="canvas"]');
    await canvas.click({ button: 'right' });
    await expect(page.locator('[data-testid="context-menu"]')).toHaveCount(0);
    await canvas.click({ position: { x: 40, y: 40 } });
    await expect(page.locator('[data-testid="context-menu"]')).toHaveCount(0);
    await expect(
      page.locator('[data-zone="canvas"] svg[role="img"]'),
    ).toBeVisible();

    // The download affordance is present while allowed (account
    // default true — FR-12.1.2 "Download .tef (both modes)").
    await expect(
      page.locator('[data-testid="learn-download-tef"]'),
    ).toBeVisible();
  } finally {
    await anonContext.close();
    await ownerContext.close();
  }
});

// ============================================================================
// 1b. M1 (P3.5 review): a POISONED stored document (bare-number
// duration — storable via the API's opaque-JSON contract) must NOT
// white-screen the anonymous learn view: the layout guard throws a
// named RangeError and the view degrades to the honest error line
// (the download affordance hides with the score).
// ============================================================================
test('malformed stored duration: learn view degrades honestly (no white screen)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const owner = uniqueUsername();

  const ownerContext = await browser.newContext();
  await registerAndVerify(ownerContext.request, owner);
  await login(ownerContext.request, owner);
  const song = await apiCreateSong(ownerContext.request, {
    id: crypto.randomUUID(),
    title: 'Poisoned Duration Proof',
    document: poisonedDocument(),
  });
  await grantPublic(ownerContext.request, song.id);

  const anonContext = await browser.newContext();
  const page = await anonContext.newPage();
  try {
    await page.goto(`${BASE_URL}/@${owner}/${song.slug}`);

    // The app RENDERS (the white-screen regression is gone)... ...the
    // title loads (the payload itself is fine — only the score is
    // malformed)...
    await expect(page.locator('[data-testid="learn-view"]')).toBeVisible();
    await expect(page.locator('[data-testid="learn-title"]')).toHaveText(
      'Poisoned Duration Proof',
    );
    // ...the score degrades to the honest error line (the M1
    // degradation decision — LearnView module doc).
    await expect(page.locator('[data-testid="learn-error"]')).toBeVisible();
    await expect(page.locator('[data-testid="learn-error"]')).toContainText(
      'could not be displayed',
    );
    // No canvas painted from the malformed document, and the download
    // affordance hides with the score (a song that cannot render
    // cannot promise a download either).
    await expect(
      page.locator('[data-zone="canvas"] svg[role="img"]'),
    ).toHaveCount(0);
    await expect(
      page.locator('[data-testid="learn-download-tef"]'),
    ).toHaveCount(0);
  } finally {
    await anonContext.close();
    await ownerContext.close();
  }
});

// ============================================================================
// 2. Share-to-user by username THROUGH THE UI: listed in the owner's
//    grants UI (FR-10.1.4), revokes for the named username; grantee
//    with a session sees it read-only (FR-10.2.5); non-grantee
//    (incl. anonymous) gets 404 song_not_found; the owner's editor
//    keeps its chrome (stripping does not leak into owner views).
// ============================================================================
test('share-to-user: UI grant listed + revoked; grantee read-only; non-grantees 404', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const owner = uniqueUsername();
  const grantee = uniqueUsername();
  const outsider = uniqueUsername();

  // --- Every actor gets its OWN context (the jar-separation rule
  // from the module doc).
  const ownerContext = await browser.newContext();
  const granteeContext = await browser.newContext();
  const outsiderContext = await browser.newContext();
  const anonContext = await browser.newContext();

  await registerAndVerify(ownerContext.request, owner);
  await login(ownerContext.request, owner);
  await registerAndVerify(granteeContext.request, grantee);
  await login(granteeContext.request, grantee);
  await registerAndVerify(outsiderContext.request, outsider);
  await login(outsiderContext.request, outsider);

  const song = await apiCreateSong(ownerContext.request, {
    id: crypto.randomUUID(),
    title: 'Grant Flow Proof',
    document: learnDocument(),
  });

  // --- Owner opens the song in the editor (the pointer seam — the
  // library UI owns song opening; helpers document the pattern).
  const ownerPage = await ownerContext.newPage();
  await ownerPage.goto(`${BASE_URL}/`);
  // Fresh cache → library landing; the cache wait below is the sync proof.
  await expect(ownerPage.locator('[data-testid="library-view"]')).toBeVisible();
  // Polled, not one-shot (P3.8 triage — the seed-song fallback race):
  // the pointer seam hydrates from the device cache, and "Synced" can
  // render before the boot full-fetch has written the record — the
  // one-shot sequence showed the seed song instead of the API-created
  // one in the full-suite context.
  await waitForSongInCache(ownerPage, song.id);
  await setCurrentSongPointer(ownerPage, song.id);
  // Fresh load with an EMPTY hash: the landing URL is #library, and a
  // reload re-resolves the guard against that explicit route — the
  // editor default only resolves from the root.
  await ownerPage.goto(`${BASE_URL}/`);
  await expect(ownerPage.locator('[data-testid="editor-shell"]')).toBeVisible();
  await expect(ownerPage.locator('[data-testid="song-title"]')).toHaveText(
    'Grant Flow Proof',
  );

  // The OWNER's view keeps its full chrome — the read-only stripping
  // is the learn view's, never the owner's (share ≠ lock; the task's
  // interaction bar).
  await expect(ownerPage.locator('[data-zone="toolbar"]')).toBeVisible();
  await expect(
    ownerPage.locator('[data-testid="song-switcher-button"]'),
  ).toBeVisible();

  // --- The Share dialog (FR-12.1.2 header action, owner-only).
  await ownerPage.locator('[data-testid="header-share"]').click();
  await expect(ownerPage.locator('[data-testid="share-dialog"]')).toBeVisible();
  await expect(
    ownerPage.locator('[data-testid="share-url-section"]'),
  ).toBeVisible();
  // No grants yet → no link yet (the hint states it).
  await expect(
    ownerPage.locator('[data-testid="share-url-hint"]'),
  ).toBeVisible();

  // Share with the grantee by username.
  await ownerPage.locator('[data-testid="share-username-input"]').fill(grantee);
  await ownerPage.locator('[data-testid="share-user-add"]').click();

  // FR-10.1.4: the grant is LISTED in the owner's grants UI —
  // the named username rides the row.
  await expect(
    ownerPage.locator('[data-testid="share-grants-list"]'),
  ).toContainText(grantee);
  // The share URL appears once a grant exists (FR-10.1.5 pattern).
  await expect(ownerPage.locator('[data-testid="share-url"]')).toContainText(
    `/@${owner}/${song.slug}`,
  );

  // Unknown username → the honest server code, surfaced.
  await ownerPage
    .locator('[data-testid="share-username-input"]')
    .fill('no-such-user-xyz');
  await ownerPage.locator('[data-testid="share-user-add"]').click();
  await expect(
    ownerPage.locator('[data-testid="share-action-error"]'),
  ).toHaveText('No account with that username.');

  // --- The grantee (WITH a session) opens the URL: read-only learn
  // view (FR-10.2.5 + FR-10.2.1).
  const granteePage = await granteeContext.newPage();
  await granteePage.goto(`${BASE_URL}/@${owner}/${song.slug}`);
  await expect(granteePage.locator('[data-testid="learn-view"]')).toBeVisible();
  await expect(
    granteePage.locator('[data-zone="canvas"] svg[role="img"]'),
  ).toBeVisible();
  await expectNoEditAffordances(granteePage);

  // --- Non-grantees: anonymous AND a logged-in outsider BOTH get
  // 404 song_not_found (the API contract + the UI surface). The
  // owner is a non-grantee too (self-grant is rejected) — the same
  // 404 applies to the very account the song belongs to.
  const anonRes = await anonContext.request.get(
    `${BASE_URL}/api/public/@${owner}/${song.slug}`,
  );
  expect(anonRes.status(), 'anonymous on a user-granted URL').toBe(404);
  const anonBody = (await anonRes.json()) as { error: { code: string } };
  expect(anonBody.error.code).toBe('song_not_found');

  const outsiderRes = await outsiderContext.request.get(
    `${BASE_URL}/api/public/@${owner}/${song.slug}`,
  );
  expect(outsiderRes.status(), 'logged-in non-grantee').toBe(404);

  const outsiderPage = await outsiderContext.newPage();
  await outsiderPage.goto(`${BASE_URL}/@${owner}/${song.slug}`);
  await expect(
    outsiderPage.locator('[data-testid="learn-error"]'),
  ).toBeVisible();
  await expect(
    outsiderPage.locator('[data-testid="learn-error"]'),
  ).toContainText('not available');

  // --- Revoke for the named username (FR-10.1.2): the owner's
  // dialog drops the row...
  const granteeRow = ownerPage
    .locator('[data-testid="share-grants-list"] li')
    .filter({ hasText: grantee });
  await expect(granteeRow).toHaveCount(1);
  await granteeRow.locator('button').click();
  // The grants list element itself VANISHES at zero grants (the
  // "no grants" hint replaces it) — the negative assertion rides
  // the stable section wrapper.
  await expect(
    ownerPage.locator('[data-testid="share-grants-section"]'),
  ).not.toContainText(grantee);
  await expect(
    ownerPage.locator('[data-testid="share-no-grants"]'),
  ).toBeVisible();

  // ...and the grantee LOSES access (UI surface + API).
  await granteePage.reload();
  await expect(
    granteePage.locator('[data-testid="learn-error"]'),
  ).toBeVisible();
  const granteeApiRes = await granteeContext.request.get(
    `${BASE_URL}/api/public/@${owner}/${song.slug}`,
  );
  expect(granteeApiRes.status(), 'revoked grantee').toBe(404);

  await ownerContext.close();
  await granteeContext.close();
  await outsiderContext.close();
  await anonContext.close();
});

// ============================================================================
// 3. Slug redirect works after a slug change (05 Q10 / 06 exit).
// ============================================================================
test('slug change: the old share URL still resolves (redirect)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const owner = uniqueUsername();

  const ownerContext = await browser.newContext();
  await registerAndVerify(ownerContext.request, owner);
  await login(ownerContext.request, owner);
  const song = await apiCreateSong(ownerContext.request, {
    id: crypto.randomUUID(),
    title: 'Redirect Proof Song',
    document: learnDocument(),
  });
  await grantPublic(ownerContext.request, song.id);

  // Rename the song away from the derived slug (real API, version 1).
  const rename = await ownerContext.request.put(
    `${BASE_URL}/api/songs/${song.id}`,
    { data: { version: 1, slug: 'renamed-proof-slug' } },
  );
  expect(
    rename.ok(),
    `slug rename should succeed (got ${rename.status()})`,
  ).toBeTruthy();

  // The anonymous visitor with the OLD link: the learn view loads
  // (the server resolves through slug_history), and the URL
  // normalizes to the CURRENT slug (replaceState — no history spam).
  const anonContext = await browser.newContext();
  const page = await anonContext.newPage();
  try {
    await page.goto(`${BASE_URL}/@${owner}/redirect-proof-song`);
    await expect(page.locator('[data-testid="learn-view"]')).toBeVisible();
    await expect(page.locator('[data-testid="learn-title"]')).toHaveText(
      'Redirect Proof Song',
    );
    await expect(page).toHaveURL(
      new RegExp(`/@${owner}/renamed-proof-slug/?$`),
    );

    // The new slug resolves too.
    await page.goto(`${BASE_URL}/@${owner}/renamed-proof-slug`);
    await expect(page.locator('[data-testid="learn-title"]')).toHaveText(
      'Redirect Proof Song',
    );
  } finally {
    await anonContext.close();
    await ownerContext.close();
  }
});

// ============================================================================
// 4. Download toggles: per song + account-wide; viewer fetch 403
//    download_disabled for PUBLIC and GRANTEE cases; owner downloads
//    unaffected (02/05 FR-10.1.3).
// ============================================================================
test('download toggles: account-wide + per-song override; owner unaffected', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const owner = uniqueUsername();
  const grantee = uniqueUsername();

  const ownerContext = await browser.newContext();
  const granteeContext = await browser.newContext();
  const anonContext = await browser.newContext();

  await registerAndVerify(ownerContext.request, owner);
  await login(ownerContext.request, owner);
  await registerAndVerify(granteeContext.request, grantee);
  await login(granteeContext.request, grantee);

  const song = await apiCreateSong(ownerContext.request, {
    id: crypto.randomUUID(),
    title: 'Download Toggle Proof',
    document: learnDocument(),
  });
  await grantPublic(ownerContext.request, song.id);
  const userGrant = await ownerContext.request.post(
    `${BASE_URL}/api/songs/${song.id}/share`,
    { data: { grant: { kind: 'user', username: grantee } } },
  );
  expect(userGrant.ok(), 'user grant setup').toBeTruthy();

  const learnUrl = `${BASE_URL}/@${owner}/${song.slug}`;
  // The viewer download is the API path — NOT the page URL with a
  // "/tef" suffix (that is the SPA route; the static layer answers
  // it with index.html = 200 HTML, which would prove nothing).
  const tefUrl = `${BASE_URL}/api/public/@${owner}/${song.slug}/tef`;

  // --- Baseline: account default TRUE → the viewer download works
  // (public AND grantee), and the learn view shows the affordance.
  const baselineAnon = await anonContext.request.get(tefUrl);
  expect(baselineAnon.status(), 'baseline public download').toBe(200);
  const baselineGrantee = await granteeContext.request.get(tefUrl);
  expect(baselineGrantee.status(), 'baseline grantee download').toBe(200);

  const anonPage = await anonContext.newPage();
  await anonPage.goto(learnUrl);
  await expect(
    anonPage.locator('[data-testid="learn-download-tef"]'),
  ).toBeVisible();

  // --- Owner turns the account-wide default OFF (the settings UI —
  // FR-10.1.3 "account-wide (account settings)").
  const ownerPage = await ownerContext.newPage();
  await ownerPage.goto(`${BASE_URL}/#/account`);
  await expect(
    ownerPage.locator('[data-testid="settings-viewer-downloads"]'),
  ).toBeVisible();
  await ownerPage
    .locator('[data-testid="settings-allow-tef-download"]')
    .click();
  await expect(
    ownerPage.locator('[data-testid="viewer-download-notice"]'),
  ).toBeVisible();
  // The checkbox is CONTROLLED by the account shadow — the PUT is
  // async, so the state assertion RETRIES (check()/uncheck() are
  // single-shot and race the round-trip).
  await expect(
    ownerPage.locator('[data-testid="settings-allow-tef-download"]'),
  ).not.toBeChecked();

  // Public case: 403 download_disabled.
  const disabledAnon = await anonContext.request.get(tefUrl);
  expect(disabledAnon.status(), 'account-wide off: public download').toBe(403);
  const disabledBody = (await disabledAnon.json()) as {
    error: { code: string };
  };
  expect(disabledBody.error.code).toBe('download_disabled');

  // Grantee case: 403 download_disabled (the grant does not exempt).
  const disabledGrantee = await granteeContext.request.get(tefUrl);
  expect(disabledGrantee.status(), 'account-wide off: grantee download').toBe(
    403,
  );

  // The learn view hides the affordance (the payload carries the
  // effective flag — FR-10.2.3).
  await anonPage.reload();
  await expect(
    anonPage.locator('[data-testid="learn-download-tef"]'),
  ).toHaveCount(0);

  // --- Owner downloads are UNAFFECTED (FR-2.2.1 — the owner's
  // download is the app's client-side export, never gated). The
  // owner opens the working song and downloads it with the toggles
  // OFF: the download event fires.
  await ownerPage.goto(`${BASE_URL}/`);
  // Fresh cache → library landing; the cache wait below is the sync proof.
  await expect(ownerPage.locator('[data-testid="library-view"]')).toBeVisible();
  // Polled, not one-shot (P3.8 triage — the seed-song fallback race,
  // same family as the grant-flow test above).
  await waitForSongInCache(ownerPage, song.id);
  await setCurrentSongPointer(ownerPage, song.id);
  // Fresh load with an EMPTY hash: the landing URL is #library, and a
  // reload re-resolves the guard against that explicit route — the
  // editor default only resolves from the root.
  await ownerPage.goto(`${BASE_URL}/`);
  await expect(ownerPage.locator('[data-testid="song-title"]')).toHaveText(
    'Download Toggle Proof',
  );
  const downloadPromise = ownerPage.waitForEvent('download');
  // Owner flyout lane: the .tef testid moved onto the FLYOUT ROW —
  // open the trigger first.
  await ownerPage.locator('[data-testid="header-download"]').click();
  await ownerPage.locator('[data-testid="header-download-tef"]').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('Download Toggle Proof.tef');

  // --- Per-song override: the owner turns the account default back
  // ON, then the Share dialog's per-song toggle disables downloads
  // for THIS song (sets the override on all current grants —
  // FR-10.1.3 sub-decision).
  await ownerPage.goto(`${BASE_URL}/#/account`);
  await ownerPage
    .locator('[data-testid="settings-allow-tef-download"]')
    .click();
  await expect(
    ownerPage.locator('[data-testid="settings-allow-tef-download"]'),
  ).toBeChecked();
  await expect(
    ownerPage.locator('[data-testid="viewer-download-notice"]'),
  ).toBeVisible();

  await ownerPage.goto(`${BASE_URL}/`);
  await expect(ownerPage.locator('[data-testid="editor-shell"]')).toBeVisible();
  await ownerPage.locator('[data-testid="header-share"]').click();
  await expect(ownerPage.locator('[data-testid="share-dialog"]')).toBeVisible();
  await expect(
    ownerPage.locator('[data-testid="share-grants-list"]'),
  ).toBeVisible();
  await ownerPage.locator('[data-testid="share-disable-download"]').click();
  await expect(ownerPage.locator('[data-testid="share-notice"]')).toContainText(
    'Downloads disabled',
  );
  await expect(
    ownerPage.locator('[data-testid="share-disable-download"]'),
  ).toBeChecked();

  // Public + grantee both 403 now (the override beats the default).
  const overriddenAnon = await anonContext.request.get(tefUrl);
  expect(overriddenAnon.status(), 'per-song override: public download').toBe(
    403,
  );
  const overriddenGrantee = await granteeContext.request.get(tefUrl);
  expect(
    overriddenGrantee.status(),
    'per-song override: grantee download',
  ).toBe(403);

  // Clearing the override falls back to the (re-enabled) default.
  await ownerPage.locator('[data-testid="share-disable-download"]').click();
  await expect(ownerPage.locator('[data-testid="share-notice"]')).toContainText(
    'override cleared',
  );
  await expect(
    ownerPage.locator('[data-testid="share-disable-download"]'),
  ).not.toBeChecked();
  const clearedAnon = await anonContext.request.get(tefUrl);
  expect(clearedAnon.status(), 'override cleared: default rules').toBe(200);

  await ownerContext.close();
  await granteeContext.close();
  await anonContext.close();
});
