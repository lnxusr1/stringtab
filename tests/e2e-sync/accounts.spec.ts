/**
 * P2.5 ACCOUNTS UI PROOFS (06 Phase 2 exit criteria, auth-proof items
 * that are UI-shaped + the FR-1.1.x view inventory).
 *
 * Runs against the REAL backend, same-origin (the harness module doc
 * in ./helpers.ts + playwright.sync.config.ts — the P2.4 style this
 * chunk extends). BOTH mailed links (verify + reset) ARE the SPA
 * landing routes (#/verify?token= / #/reset?token= — AuthMailer); the
 * proofs parse the FULL link from the MAIL_TRANSPORT=log capture and
 * open it exactly as a user would (the API endpoints stay unchanged
 * for programmatic callers — the auth-tests.sh precedent).
 *
 * Rate-limit note: every state-changing /api/auth/* call counts
 * (02 Q7 — rejected requests included). The suite's ~25 auth calls
 * spread across sequential specs stay under the serve script's
 * 60/min default; the limiter ITSELF is proven backend-side
 * (auth-tests.sh, dedicated low-limit instance) per the chunk brief.
 */

import { expect, test } from '@playwright/test';
import {
  BASE_URL,
  TEST_PASSWORD,
  registerAndVerify,
  registerUnverified,
  triggerDrain,
  uniqueUsername,
  waitForOutboxCount,
  waitForResetLink,
  waitForVerifyLink,
  waitForVerifyToken,
  createFirstSongViaLibrary,
} from './helpers';

/** FR-1.1.7: ≥ 12 chars, no composition rules. */
const NEW_PASSWORD = 'correct-horse-battery-staple-2';

async function openAccountMenu(
  page: import('@playwright/test').Page,
): Promise<void> {
  await page.locator('[data-testid="account-menu-button"]').click();
  await expect(page.locator('[data-testid="account-menu"]')).toBeVisible();
}

// ============================================================================
// 1. Full account lifecycle — register → verify → login → me → settings →
//    password change → sign out → re-login → delete (typed confirm).
// ============================================================================
test('account lifecycle: register, verify landing, login (remember-me), me, settings, password change, sign-out, typed-confirm deletion', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = uniqueUsername('e2eacct');
  const email = `${username}@example.com`;

  try {
    // --- Anonymous landing: the routing guard puts the login view
    // up (boot screen → probe 401 → anonymous → #/login).
    await page.goto(`${BASE_URL}/`);
    await expect(page.locator('[data-testid="login-form"]')).toBeVisible();

    // --- Register (UI). First the FR-1.1.1a LIVE reserved-name
    // hint: no submit needed — the mirror flags 'admin' as typed.
    await page.locator('[data-testid="goto-register"]').click();
    await expect(page.locator('[data-testid="register-form"]')).toBeVisible();
    await page.locator('[data-testid="auth-input-username"]').fill('admin');
    await expect(
      page.locator('[data-testid="auth-input-username-error"]'),
    ).toContainText('reserved');

    // --- Fill the real registration.
    await page.locator('[data-testid="auth-input-username"]').fill(username);
    await page.locator('[data-testid="auth-input-email"]').fill(email);
    await page
      .locator('[data-testid="auth-input-password"]')
      .fill(TEST_PASSWORD);
    await page
      .locator('[data-testid="auth-input-display-name"]')
      .fill('E2E Accountant');
    await page.locator('[data-testid="register-submit"]').click();

    // --- FR-1.1.1: the account persists unverified → the
    // verification-pending screen with the re-send affordance.
    await expect(
      page.locator('[data-testid="register-verify-pending"]'),
    ).toBeVisible();
    await expect(
      page.locator('[data-testid="register-verify-pending"]'),
    ).toContainText(email);
    await expect(
      page.locator('[data-testid="resend-verification-submit"]'),
    ).toBeVisible();

    // --- Verification: open the MAILED link (the capture carries the
    // SPA landing route — a browser click lands here; the landing
    // consumes the token via GET /api/auth/verify).
    const verifyLink = await waitForVerifyLink(email);
    await page.goto(verifyLink);
    await expect(page.locator('[data-testid="verify-success"]')).toBeVisible();
    await expect(page.locator('[data-testid="verify-success"]')).toContainText(
      'Email verified',
    );

    // --- Login (username identifier + remember-me checkbox).
    await page.locator('[data-testid="goto-login"]').click();
    await expect(page.locator('[data-testid="login-form"]')).toBeVisible();
    await page.locator('[data-testid="auth-input-identifier"]').fill(username);
    await page
      .locator('[data-testid="auth-input-password"]')
      .fill(TEST_PASSWORD);
    await page.locator('[data-testid="remember-me"]').check();
    await page.locator('[data-testid="login-submit"]').click();

    // --- The session store flip switches the guard: a fresh account
    // (no working song yet) lands on the LIBRARY — the empty-state
    // New Song CTA is the creation path; the editor (and the account
    // menu identity, displayName from the login payload) follows it.
    await createFirstSongViaLibrary(page);
    await expect(
      page.locator('[data-testid="account-menu-button"]'),
    ).toContainText('E2E Accountant');

    // --- FR-1.1.1 remember-me: the session cookie's lifetime is
    // the ~30-day sliding window, not the 2h default.
    const cookies = await context.cookies();
    const sessionCookie = cookies.find((c) => c.name === 'stringtab_session');
    expect(sessionCookie, 'the session cookie should be set').toBeTruthy();
    const lifetimeDays =
      ((sessionCookie as { expires: number }).expires - Date.now() / 1000) /
      86400;
    expect(lifetimeDays, 'remember-me lifetime ≈ 30 days').toBeGreaterThan(20);

    // --- Boot probe restores the session (GET /api/auth/me): a
    // reload lands back in the editor with the identity intact.
    await page.reload();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await expect(
      page.locator('[data-testid="account-menu-button"]'),
    ).toContainText('E2E Accountant');

    // --- FR-12.1.2 account menu: identity, theme (FR-7.3 — live in
    // P3.6), settings entry, sign out.
    await openAccountMenu(page);
    await expect(
      page.locator('[data-testid="account-identity-email"]'),
    ).toHaveText(email);
    // The theme slot ACTIVATED in P3.6 (FR-7.3) and went EXPLICIT in
    // the P4 mockup pass: two stable choices (theme-set-dark /
    // theme-set-light — P4 review item 4 retired the "toggle rides
    // the inactive choice" testid trick; the active choice carries
    // aria-checked). Flipping to the inactive choice round-trips
    // (and writes the account theme; the server-side coverage lives
    // in tools/server/account-tests.sh).
    const themeBefore =
      (await page.locator('html').getAttribute('data-theme')) ?? 'dark';
    const otherTheme = themeBefore === 'dark' ? 'light' : 'dark';
    await expect(
      page.locator(`[data-testid="theme-set-${otherTheme}"]`),
    ).toBeEnabled();
    await page.locator(`[data-testid="theme-set-${otherTheme}"]`).click();
    await expect(page.locator('html')).toHaveAttribute(
      'data-theme',
      otherTheme,
    );
    // Flip back (round-trip) — the choice closes the menu on click,
    // so reopen before reaching for the settings entry.
    await openAccountMenu(page);
    await page.locator(`[data-testid="theme-set-${themeBefore}"]`).click();
    await openAccountMenu(page);
    await page.locator('[data-testid="account-settings-entry"]').click();
    await expect(
      page.locator('[data-testid="account-settings-page"]'),
    ).toBeVisible();

    // --- Settings: identity facts (username permanent — FR-1.1.1a).
    await expect(page.locator('[data-testid="settings-username"]')).toHaveText(
      username,
    );
    await expect(page.locator('[data-testid="settings-email"]')).toContainText(
      email,
    );

    // --- Display name change (PUT /api/account/settings) — the
    // header identity follows (back to the editor to see it).
    await page
      .locator('[data-testid="auth-input-settings-display-name"]')
      .fill('E2E Renamed');
    await page.locator('[data-testid="display-name-save"]').click();
    await expect(
      page.locator('[data-testid="display-name-notice"]'),
    ).toBeVisible();

    // --- Display-name feedback pins (P2.5 review item 1): a blocked
    // submit is never silent — the over-long mirror verdict RENDERS
    // (the old dead ternary left Save silently disabled for exactly
    // this case), and the empty field gets its own message.
    await page
      .locator('[data-testid="auth-input-settings-display-name"]')
      .fill('x'.repeat(65));
    await expect(
      page.locator('[data-testid="auth-input-settings-display-name-error"]'),
    ).toContainText('at most 64');
    await expect(
      page.locator('[data-testid="display-name-save"]'),
    ).toBeDisabled();
    await page
      .locator('[data-testid="auth-input-settings-display-name"]')
      .fill('');
    await expect(
      page.locator('[data-testid="auth-input-settings-display-name-error"]'),
    ).toContainText('cannot be empty');
    await expect(
      page.locator('[data-testid="display-name-save"]'),
    ).toBeDisabled();

    // Recovery: a legal value clears the error and re-enables Save.
    await page
      .locator('[data-testid="auth-input-settings-display-name"]')
      .fill('E2E Renamed');
    await expect(
      page.locator('[data-testid="auth-input-settings-display-name-error"]'),
    ).toHaveCount(0);
    await expect(
      page.locator('[data-testid="display-name-save"]'),
    ).toBeEnabled();

    await page.locator('[data-testid="settings-back-to-editor"]').click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await openAccountMenu(page);
    await expect(
      page.locator('[data-testid="account-menu-button"]'),
    ).toContainText('E2E Renamed');
    await page.keyboard.press('Escape'); // dismiss the menu

    // --- Password change (POST /api/auth/password-change — current
    // required; the session regenerates server-side, transparently).
    await openAccountMenu(page);
    await page.locator('[data-testid="account-settings-entry"]').click();
    await expect(
      page.locator('[data-testid="account-settings-page"]'),
    ).toBeVisible();
    await page
      .locator('[data-testid="auth-input-current-password"]')
      .fill(TEST_PASSWORD);
    await page
      .locator('[data-testid="auth-input-settings-new-password"]')
      .fill(NEW_PASSWORD);
    await page.locator('[data-testid="password-change-submit"]').click();
    await expect(
      page.locator('[data-testid="password-change-notice"]'),
    ).toBeVisible();

    // --- Sign out via the menu (no pending changes → no SR-5
    // dialog; the guard lands on the login view).
    await page.locator('[data-testid="settings-back-to-editor"]').click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
    await openAccountMenu(page);
    await page.locator('[data-testid="sign-out"]').click();
    await expect(page.locator('[data-testid="login-form"]')).toBeVisible();

    // --- Re-login with the NEW password (the change took).
    await page.locator('[data-testid="auth-input-identifier"]').fill(username);
    await page
      .locator('[data-testid="auth-input-password"]')
      .fill(NEW_PASSWORD);
    await page.locator('[data-testid="login-submit"]').click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

    // --- Delete account with the TYPED confirmation (FR-1.1.3):
    // wrong typing flags the field; the exact username + current
    // password arm the delete.
    await openAccountMenu(page);
    await page.locator('[data-testid="account-settings-entry"]').click();
    await expect(page.locator('[data-testid="settings-delete"]')).toBeVisible();
    await page
      .locator('[data-testid="auth-input-delete-confirm-username"]')
      .fill('not-the-username');
    await expect(page.locator('[data-testid="delete-warning"]')).toContainText(
      'Permanent deletion',
    );
    await expect(
      page.locator('[data-testid="auth-input-delete-confirm-username-error"]'),
    ).toContainText('does not match');
    await expect(
      page.locator('[data-testid="delete-account-submit"]'),
    ).toBeDisabled();
    await page
      .locator('[data-testid="auth-input-delete-confirm-username"]')
      .fill(username);
    await page
      .locator('[data-testid="auth-input-delete-password"]')
      .fill(NEW_PASSWORD);
    await expect(
      page.locator('[data-testid="delete-account-submit"]'),
    ).toBeEnabled();
    await page.locator('[data-testid="delete-account-submit"]').click();

    // --- SR-5: the local purge ran; the guard lands on login.
    await expect(page.locator('[data-testid="login-form"]')).toBeVisible();

    // --- 03 SR-5: deletion FREES the username — re-registering
    // the same name succeeds (the API-level proof).
    const reborn = await context.request.post(`${BASE_URL}/api/auth/register`, {
      data: {
        username,
        email: `${username}-reborn@example.com`,
        password: NEW_PASSWORD,
      },
    });
    expect(reborn.status(), 'the freed username re-registers').toBe(201);
  } finally {
    await context.close();
  }
});

// ============================================================================
// 2. Login error states (FR-1.1.5) + unverified gating (FR-1.1.1).
// ============================================================================
test('login error states: invalid credentials, email_unverified gating + re-send, network down', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = uniqueUsername('e2eacct');

  try {
    // Unverified account (register only — no verify consume).
    const email = await registerUnverified(context.request, username);

    await page.goto(`${BASE_URL}/`);
    await expect(page.locator('[data-testid="login-form"]')).toBeVisible();

    // --- FR-1.1.5: bad credentials → one code, no enumeration.
    await page.locator('[data-testid="auth-input-identifier"]').fill(username);
    await page
      .locator('[data-testid="auth-input-password"]')
      .fill('wrong-password-here');
    await page.locator('[data-testid="login-submit"]').click();
    await expect(page.locator('[data-testid="auth-form-error"]')).toContainText(
      'Wrong username or password',
    );

    // --- FR-1.1.1 gating: correct credentials, unverified email →
    // the gating message + the re-send affordance (spec-pinned).
    await page
      .locator('[data-testid="auth-input-password"]')
      .fill(TEST_PASSWORD);
    await page.locator('[data-testid="login-submit"]').click();
    await expect(page.locator('[data-testid="auth-form-error"]')).toContainText(
      'Verify your email address',
    );
    await expect(
      page.locator('[data-testid="resend-verification-box"]'),
    ).toBeVisible();

    // --- Re-send: anti-enumeration — the generic copy arrives for
    // the pending account (identical to the unregistered answer).
    await page.locator('[data-testid="auth-input-resend-email"]').fill(email);
    await page.locator('[data-testid="resend-verification-submit"]').click();
    await expect(
      page.locator('[data-testid="resend-verification-notice"]'),
    ).toContainText('If that email belongs to an unverified account');

    // --- Consume the re-sent link (API path here; the UI landing
    // is proven in the lifecycle test), then log in.
    const token = await waitForVerifyToken(email);
    const verify = await context.request.get(
      `${BASE_URL}/api/auth/verify?token=${token}`,
    );
    expect(verify.ok()).toBeTruthy();
    await page.locator('[data-testid="login-submit"]').click();
    // Fresh account → library landing → the CTA is the creation path.
    await createFirstSongViaLibrary(page);
    // Drain the create before the sign-out below: SR-5 blocks sign-out
    // while changes are pending (its confirm dialog would stall the
    // test); the offline-login flow that follows needs no pending state.
    await triggerDrain(page);

    // --- FR-1.1.5: network down is its own error state. Sign out,
    // emulate a real disconnect, attempt login.
    await openAccountMenu(page);
    await page.locator('[data-testid="sign-out"]').click();
    await expect(page.locator('[data-testid="login-form"]')).toBeVisible();
    await context.setOffline(true);
    await page.locator('[data-testid="auth-input-identifier"]').fill(username);
    await page
      .locator('[data-testid="auth-input-password"]')
      .fill(TEST_PASSWORD);
    await page.locator('[data-testid="login-submit"]').click();
    await expect(page.locator('[data-testid="auth-form-error"]')).toContainText(
      'Network unavailable',
    );
    await context.setOffline(false);
    await page.locator('[data-testid="login-submit"]').click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  } finally {
    await context.close();
  }
});

// ============================================================================
// 3. Registration rejections: live hints (client mirror) + the
//    server's authoritative codes (02 vocabulary) through the UI.
// ============================================================================
test('register rejects: reserved (live hint), duplicate username, duplicate email, weak password (server-authoritative)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const usernameA = uniqueUsername('e2eacct');
  const emailA = `${usernameA}@example.com`;

  try {
    await registerAndVerify(context.request, usernameA);

    await page.goto(`${BASE_URL}/#/register`);
    await expect(page.locator('[data-testid="register-form"]')).toBeVisible();

    // --- FR-1.1.1a live reserved-name hint (no submit).
    await page.locator('[data-testid="auth-input-username"]').fill('admin');
    await expect(
      page.locator('[data-testid="auth-input-username-error"]'),
    ).toContainText('reserved');
    await page.locator('[data-testid="auth-input-username"]').fill(usernameA);

    // --- Duplicate username → the server's 409 username_taken,
    // mapped onto the username field.
    await page
      .locator('[data-testid="auth-input-email"]')
      .fill(`${usernameA}-2@example.com`);
    await page
      .locator('[data-testid="auth-input-password"]')
      .fill(TEST_PASSWORD);
    await page.locator('[data-testid="register-submit"]').click();
    await expect(
      page.locator('[data-testid="auth-input-username-error"]'),
    ).toContainText('already taken');

    // --- Duplicate email → 409 email_taken on the email field.
    await page
      .locator('[data-testid="auth-input-username"]')
      .fill(`${usernameA}-dup`);
    await page.locator('[data-testid="auth-input-email"]').fill(emailA);
    await page.locator('[data-testid="register-submit"]').click();
    await expect(
      page.locator('[data-testid="auth-input-email-error"]'),
    ).toContainText('already registered');

    // --- FR-1.1.7 weak password: the client mirror blocks the
    // submit visibly (the form stays put) — the server code is
    // proven API-side below (authoritative).
    await page
      .locator('[data-testid="auth-input-username"]')
      .fill(`${usernameA}-weak`);
    await page
      .locator('[data-testid="auth-input-email"]')
      .fill(`${usernameA}-weak@example.com`);
    await page
      .locator('[data-testid="auth-input-password"]')
      .fill('short-pass');
    await page.locator('[data-testid="register-submit"]').click();
    await expect(
      page.locator('[data-testid="auth-input-password-error"]'),
    ).toContainText('at least 12');
    await expect(page.locator('[data-testid="register-form"]')).toBeVisible();

    // --- Server-authoritative proofs (the mirror never replaces
    // the server): invalid shape → validation_error; weak →
    // password_too_weak; reserved → username_reserved.
    const invalidShape = await context.request.post(
      `${BASE_URL}/api/auth/register`,
      {
        data: {
          username: 'UPPER CASE!',
          email: 'x@example.com',
          password: TEST_PASSWORD,
        },
      },
    );
    expect(invalidShape.status()).toBe(400);
    expect(await invalidShape.json()).toMatchObject({
      error: { code: 'validation_error' },
    });

    const weak = await context.request.post(`${BASE_URL}/api/auth/register`, {
      data: {
        username: `${usernameA}-srvweak`,
        email: `${usernameA}-srvweak@example.com`,
        password: 'short',
      },
    });
    expect(weak.status()).toBe(400);
    expect(await weak.json()).toMatchObject({
      error: { code: 'password_too_weak' },
    });

    const reserved = await context.request.post(
      `${BASE_URL}/api/auth/register`,
      {
        data: {
          username: 'admin',
          email: `${usernameA}-admin@example.com`,
          password: TEST_PASSWORD,
        },
      },
    );
    expect(reserved.status()).toBe(400);
    expect(await reserved.json()).toMatchObject({
      error: { code: 'username_reserved' },
    });
  } finally {
    await context.close();
  }
});

// ============================================================================
// 4. Password reset end-to-end (FR-1.1.6): request (anti-enumeration)
//    → token from the LOG capture → confirm → login with the new
//    password; invalid token offers "request a new link".
// ============================================================================
test('password reset completes end-to-end; invalid token offers a new link', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = uniqueUsername('e2eacct');
  const email = `${username}@example.com`;

  try {
    await registerAndVerify(context.request, username);

    // --- Request: the generic anti-enumeration copy (02 §Backend).
    await page.goto(`${BASE_URL}/#/reset`);
    await expect(
      page.locator('[data-testid="reset-request-form"]'),
    ).toBeVisible();
    await page.locator('[data-testid="auth-input-reset-email"]').fill(email);
    await page.locator('[data-testid="reset-request-submit"]').click();
    await expect(
      page.locator('[data-testid="reset-request-notice"]'),
    ).toContainText('If an account exists for that email');

    // --- Anti-enumeration: an UNREGISTERED email gets the
    // identical copy (the server's byte-identical response —
    // auth-tests.sh proves the bytes; the UI proves the copy).
    await page.locator('[data-testid="goto-login"]').click();
    await page.locator('[data-testid="goto-reset"]').click();
    await page
      .locator('[data-testid="auth-input-reset-email"]')
      .fill('nobody-here@example.com');
    await page.locator('[data-testid="reset-request-submit"]').click();
    await expect(
      page.locator('[data-testid="reset-request-notice"]'),
    ).toContainText('If an account exists for that email');

    // --- Confirm via the MAILED link (the capture carries the
    // #/reset?token= landing route — AuthMailer's pinned shape).
    const resetLink = await waitForResetLink(email);
    await page.goto(resetLink);
    await expect(
      page.locator('[data-testid="reset-confirm-form"]'),
    ).toBeVisible();
    await page
      .locator('[data-testid="auth-input-new-password"]')
      .fill(NEW_PASSWORD);
    await page.locator('[data-testid="reset-confirm-submit"]').click();
    await expect(
      page.locator('[data-testid="reset-confirm-success"]'),
    ).toBeVisible();

    // --- The new password logs in.
    await page.locator('[data-testid="goto-login"]').click();
    await page.locator('[data-testid="auth-input-identifier"]').fill(username);
    await page
      .locator('[data-testid="auth-input-password"]')
      .fill(NEW_PASSWORD);
    await page.locator('[data-testid="login-submit"]').click();
    // Login succeeded — a fresh account lands on the library (the
    // editor is not needed here; the reset-token checks below
    // navigate explicitly).
    await expect(page.locator('[data-testid="library-view"]')).toBeVisible();

    // --- FR-1.1.6: expired/used/unknown token → reset_token_invalid
    // + the pinned "request a new link" affordance.
    await page.goto(`${BASE_URL}/#/reset?token=deadbeefdeadbeef`);
    await expect(
      page.locator('[data-testid="reset-confirm-form"]'),
    ).toBeVisible();
    await page
      .locator('[data-testid="auth-input-new-password"]')
      .fill(NEW_PASSWORD);
    await page.locator('[data-testid="reset-confirm-submit"]').click();
    await expect(page.locator('[data-testid="auth-form-error"]')).toContainText(
      'reset link is invalid',
    );
    await expect(
      page.locator('[data-testid="goto-reset-request"]'),
    ).toContainText('Request a new link');
  } finally {
    await context.close();
  }
});

// ============================================================================
// 5. Session-expired affordance (SY-7 → P2.5 wiring): the session
//    dies server-side mid-session; the next drain 401s; the sync
//    panel's "sign in again" hands over to the login view (the
//    expired-local guard phase).
// ============================================================================
test('session expired mid-session: drain 401 pauses, sync panel offers sign-in again', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = uniqueUsername('e2eacct');

  try {
    await registerAndVerify(context.request, username);
    const loginRes = await context.request.post(`${BASE_URL}/api/auth/login`, {
      data: { username, password: TEST_PASSWORD },
    });
    expect(loginRes.ok()).toBeTruthy();

    await page.goto(`${BASE_URL}/`);
    // Fresh account → library landing → the CTA creates the song the
    // rest of the test edits — a SYNCABLE client-UUID song, so the
    // drain has real work. (The header New Song action used to ride
    // the seed's swap-guard dialog; the library path has none.)
    await createFirstSongViaLibrary(page);
    await waitForOutboxCount(page, 1);

    // --- Kill the session server-side (the shared cookie jar: the
    // page's cookie dies with it).
    const logout = await context.request.post(`${BASE_URL}/api/auth/logout`);
    expect(logout.ok()).toBeTruthy();

    // --- The next drain 401s: SY-7 pauses the drain, preserves the
    // outbox, and the status flips to the error state.
    await triggerDrain(page);
    await expect(page.locator('[data-testid="sync-status"]')).toContainText(
      'Session expired',
    );

    // --- The panel carries the sign-in affordance; clicking it
    // lands on the login view (expired-local guard phase).
    await page.locator('[data-testid="sync-dot"]').click();
    await expect(
      page.locator('[data-testid="sync-session-expired"]'),
    ).toBeVisible();
    await page.locator('[data-testid="sign-in-again"]').click();
    await expect(page.locator('[data-testid="login-form"]')).toBeVisible();

    // --- Re-login restores the session (the retained outbox
    // re-drains under the new session — not asserted here; the
    // guard flip is the proof).
    await page.locator('[data-testid="auth-input-identifier"]').fill(username);
    await page
      .locator('[data-testid="auth-input-password"]')
      .fill(TEST_PASSWORD);
    await page.locator('[data-testid="login-submit"]').click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();
  } finally {
    await context.close();
  }
});

// ============================================================================
// 6. Mailed landing links (post-v0.3.0 owner fix): BOTH links are SPA
//    landing routes; a truncated or garbage token must render the
//    friendly error page with recovery affordances — never raw API
//    JSON (the owner misread the old bare-JSON endpoint as a
//    redirect-to-login failure) and never a crash.
// ============================================================================
test('mailed landing links: truncated or garbage tokens render the friendly error with recovery affordances', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = uniqueUsername('e2eacct');
  const email = `${username}@example.com`;

  try {
    // GIVEN a freshly registered, unverified account (the verify link
    // is live in the capture):
    await registerUnverified(context.request, username);

    // --- WHEN the verify link is truncated mid-token (a mail-client
    // wrap/copy artifact — the shape a user actually clicks),
    const verifyLink = await waitForVerifyLink(email);
    const truncatedVerify = verifyLink.slice(
      0,
      verifyLink.indexOf('token=') + 6 + 10,
    );
    await page.goto(truncatedVerify);

    // THEN the landing renders the friendly error (invalid/expired/
    // used) with the re-send affordance — NOT raw JSON, NOT a
    // redirect-to-login:
    await expect(page.locator('[data-testid="auth-form-error"]')).toContainText(
      'invalid, expired or already used',
    );
    await expect(
      page.locator('[data-testid="resend-verification-box"]'),
    ).toBeVisible();
    await expect(page.locator('[data-testid="goto-login"]')).toBeVisible();

    // --- A garbage token behaves identically:
    await page.goto(`${BASE_URL}/#/verify?token=deadbeef`);
    await expect(page.locator('[data-testid="auth-form-error"]')).toContainText(
      'invalid, expired or already used',
    );

    // --- A link truncated right at the '=' sign carries NO token —
    // the no-token landing copy (no wasted API round-trip):
    await page.goto(`${BASE_URL}/#/verify?token=`);
    await expect(page.locator('[data-testid="auth-form-error"]')).toContainText(
      'no verification token',
    );

    // --- The reset landing: a truncated reset token surfaces the
    // invalid-token error on submit (the token is only proven invalid
    // by the confirm call itself — it rides with the new password) with
    // the FR-1.1.6 "request a new link" recovery:
    await page.goto(`${BASE_URL}/#/reset`);
    await page.locator('[data-testid="auth-input-reset-email"]').fill(email);
    await page.locator('[data-testid="reset-request-submit"]').click();
    await expect(
      page.locator('[data-testid="reset-request-notice"]'),
    ).toContainText('If an account exists for that email');

    const resetLink = await waitForResetLink(email);
    const truncatedReset = resetLink.slice(
      0,
      resetLink.indexOf('token=') + 6 + 10,
    );
    await page.goto(truncatedReset);
    await expect(
      page.locator('[data-testid="reset-confirm-form"]'),
    ).toBeVisible();
    await page
      .locator('[data-testid="auth-input-new-password"]')
      .fill(NEW_PASSWORD);
    await page.locator('[data-testid="reset-confirm-submit"]').click();
    await expect(page.locator('[data-testid="auth-form-error"]')).toContainText(
      'reset link is invalid',
    );
    await expect(
      page.locator('[data-testid="goto-reset-request"]'),
    ).toContainText('Request a new link');
  } finally {
    await context.close();
  }
});

// Demo-song seed (owner decision 2026-12-28): the DEFAULT registration
// seeds the owner-authored demo (will_the_circle_demo.tef, via the
// generated DemoSong.php constant) as the account's first library song.
// The shared register helpers opt OUT (seed_demo: false) so the
// suite's row-count lanes stay honest; this pin is the default-on path.
test('a default registration seeds the owner-authored demo song', async ({
  page,
}) => {
  const username = `e2e-demo-seed-${Date.now()}`;
  const email = `${username}@example.com`;
  const register = await page.request.post(`${BASE_URL}/api/auth/register`, {
    data: { username, password: TEST_PASSWORD, email },
  });
  expect(register.ok()).toBeTruthy();

  const verifyLink = await waitForVerifyLink(email);
  await page.goto(verifyLink);
  await expect(page.locator('[data-testid="verify-success"]')).toBeVisible();

  await page.locator('[data-testid="goto-login"]').click();
  await page.locator('[data-testid="auth-input-identifier"]').fill(username);
  await page
    .locator('[data-testid="auth-input-password"]')
    .fill(TEST_PASSWORD);
  await page.locator('[data-testid="login-submit"]').click();

  // Fresh account → library landing → the demo song is the first row.
  await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
  await expect(
    page
      .locator('[data-testid="library-list"]')
      .getByText('Will The Circle Be Unbroken'),
  ).toBeVisible();
});
