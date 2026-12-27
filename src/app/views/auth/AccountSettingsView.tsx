/**
 * Account settings view (P2.5; route #/account; 05 FR-1.1.3).
 *
 * Four sections, three server endpoints (settings reuse the identity
 * endpoint):
 *   1. Display name — PUT /api/account/settings (the identity shadow
 *      updates live; the header identity follows). Username is
 *      displayed read-only: usernames are PERMANENT for active
 *      accounts (FR-1.1.1a — no rename in v1; they appear in share
 *      URLs; freed only on deletion, 03 SR-5).
 *   2. Viewer downloads (P3.5; FR-10.1.3 account-wide) — the same
 *      PUT /api/account/settings (allowTefDownload). The default
 *      every song grant falls back to; per-song overrides live in the
 *      Share dialog. The owner's own downloads are never gated.
 *   3. Password change — POST /api/auth/password-change (current +
 *      new; FR-1.1.7 live policy feedback; the server regenerates
 *      the session — transparent here). Wrong current password →
 *      401 invalid_credentials (pinned mapping) → "current password
 *      is incorrect" on the current-password field.
 *   4. Delete account — DELETE /api/account. The TYPED CONFIRMATION
 *      is the UI layer (FR-1.1.3): the user must type their username
 *      exactly (the permanent identity — judgment call: the spec
 *      pins "typed confirmation" but not the string; the username is
 *      the only identifier the contract guarantees the user knows,
 *      reported) AND provide the current password (the server's
 *      requirement). The copy states the consequences: permanent,
 *      songs + shares gone, username freed (03 SR-5). On success the
 *      local cache purge follows (SR-5) and the routing guard lands
 *      on the login view.
 */

import { useState } from 'preact/hooks';
import { getAuthApi, type PublicAccount } from '../../storage/authApi';
import { describeAuthError } from '../../auth/messages';
import { purgeLocalAfterAccountDeletion } from '../../auth/sessionActions';
import { updateAccount } from '../../auth/sessionStore';
import {
  MIN_PASSWORD_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  displayNameError,
  passwordError,
  passwordExceedsTruncationHorizon,
} from '../../auth/validation';
import {
  AuthLayout,
  FormError,
  FormNotice,
  PasswordField,
  TextField,
} from './fields';

export function AccountSettingsView({ account }: { account: PublicAccount }) {
  const authApi = getAuthApi();

  // --- 1. Display name -------------------------------------------------
  const [displayName, setDisplayName] = useState(
    account.displayName ?? account.username,
  );
  const [namePending, setNamePending] = useState(false);
  const [nameNotice, setNameNotice] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const liveNameError = displayNameError(displayName);
  // Two independent rejection reasons, BOTH rendered: the mirror's
  // bound verdict (over-long) and the empty field (the server rejects
  // blank displayNames — trim-everywhere contract — so a silently
  // disabled Save would be a blocked submit with no explanation, the
  // exact failure RegisterView's "never silent" rule exists to
  // prevent). The bound error wins when both apply (65 spaces).
  const nameFieldError =
    liveNameError !== null
      ? liveNameError
      : displayName.trim() === ''
        ? 'Display name cannot be empty.'
        : null;

  const saveDisplayName = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (authApi === null || nameFieldError !== null) {
      return;
    }
    setNamePending(true);
    setNameNotice(null);
    setNameError(null);
    try {
      const updated = await authApi.updateAccountSettings({
        displayName: displayName.trim(),
      });
      updateAccount(updated);
      setNameNotice('Display name updated.');
    } catch (error) {
      setNameError(describeAuthError(error).message);
    } finally {
      setNamePending(false);
    }
  };

  // --- 2. Viewer downloads (P3.5; FR-10.1.3 account-wide) -------------
  // The account-wide default behind the share surface: a song's
  // grants may override it per song (the Share dialog), but THIS is
  // the default every new grant falls back to (03 Share).
  const [downloadPending, setDownloadPending] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const saveDownloadSetting = async (allow: boolean): Promise<void> => {
    if (authApi === null || downloadPending) {
      return;
    }
    setDownloadPending(true);
    setDownloadNotice(null);
    setDownloadError(null);
    try {
      const updated = await authApi.updateAccountSettings({
        allowTefDownload: allow,
      });
      updateAccount(updated);
      setDownloadNotice(
        allow
          ? 'Viewers may download .tef files (account default).'
          : 'Viewers may NOT download .tef files (account default).',
      );
    } catch (error) {
      setDownloadError(describeAuthError(error).message);
    } finally {
      setDownloadPending(false);
    }
  };

  // --- 3. Password change ----------------------------------------------
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordPending, setPasswordPending] = useState(false);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const [passwordFormError, setPasswordFormError] = useState<string | null>(
    null,
  );
  const [currentPasswordError, setCurrentPasswordError] = useState<
    string | null
  >(null);
  const [passwordTouched, setPasswordTouched] = useState(false);

  const liveNewPasswordError = passwordError(newPassword);
  const showNewPasswordError =
    passwordTouched && liveNewPasswordError !== null
      ? liveNewPasswordError
      : null;
  const newPasswordHint =
    newPassword.length > 0 && newPassword.length < MIN_PASSWORD_LENGTH
      ? `At least ${MIN_PASSWORD_LENGTH} characters (FR-1.1.7) — ${newPassword.length}/${MIN_PASSWORD_LENGTH}.`
      : newPassword.length >= MIN_PASSWORD_LENGTH &&
          passwordExceedsTruncationHorizon(newPassword)
        ? 'Long enough. Heads-up: hashing truncates past 72 bytes — extra length adds no strength.'
        : `At least ${MIN_PASSWORD_LENGTH} characters, no composition rules (FR-1.1.7).`;

  const changePassword = async (event: Event): Promise<void> => {
    event.preventDefault();
    setPasswordTouched(true);
    setPasswordNotice(null);
    setPasswordFormError(null);
    setCurrentPasswordError(null);
    if (authApi === null || liveNewPasswordError !== null) {
      return;
    }
    if (currentPassword === '') {
      setCurrentPasswordError('Enter your current password.');
      return;
    }
    setPasswordPending(true);
    try {
      await authApi.changePassword(currentPassword, newPassword);
      setPasswordNotice('Password changed — your sessions were refreshed.');
      setCurrentPassword('');
      setNewPassword('');
      setPasswordTouched(false);
    } catch (error) {
      const view = describeAuthError(error);
      if (view.code === 'invalid_credentials') {
        // Pinned mapping: wrong CURRENT password (02 code→status).
        setCurrentPasswordError('Current password is incorrect.');
      } else {
        setPasswordFormError(view.message);
      }
    } finally {
      setPasswordPending(false);
    }
  };

  // --- 4. Delete account (typed confirmation) ---------------------------
  const [typedUsername, setTypedUsername] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteCurrentPasswordError, setDeleteCurrentPasswordError] = useState<
    string | null
  >(null);

  const typedMatches = typedUsername === account.username;
  const canDelete = typedMatches && deletePassword !== '' && !deletePending;

  const deleteAccount = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (authApi === null || !canDelete) {
      return;
    }
    setDeletePending(true);
    setDeleteError(null);
    setDeleteCurrentPasswordError(null);
    try {
      await authApi.deleteAccount(deletePassword);
      // SR-5: server-side deletion done → local purge (unconditional
      // discard — the typed confirmation covered it). The routing
      // guard lands on the login view once the identity shadow clears.
      await purgeLocalAfterAccountDeletion();
    } catch (error) {
      const view = describeAuthError(error);
      if (view.code === 'invalid_credentials') {
        setDeleteCurrentPasswordError('Current password is incorrect.');
      } else {
        setDeleteError(view.message);
      }
      setDeletePending(false);
    }
  };

  return (
    <AuthLayout
      title="Account settings"
      testId="account-settings-page"
      headerBack={{
        href: '#/',
        label: 'Back to editor',
        testId: 'settings-back-to-editor',
      }}
    >
      <section class="settings-section" data-testid="settings-identity">
        <h2>Identity</h2>
        <dl class="settings-identity-list">
          <div>
            <dt>Username</dt>
            <dd data-testid="settings-username">{account.username}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd data-testid="settings-email">
              {account.email}
              {account.emailVerifiedAt !== null
                ? ' (verified)'
                : ' (NOT verified — check your inbox)'}
            </dd>
          </div>
        </dl>
        <p class="auth-form-copy">
          Usernames are permanent for active accounts (FR-1.1.1a) — they appear
          in share URLs and can only be freed by deleting the account.
        </p>
      </section>

      <section class="settings-section" data-testid="settings-display-name">
        <h2>Display name</h2>
        <form class="auth-form" onSubmit={saveDisplayName}>
          <TextField
            label="Display name"
            name="settings-display-name"
            value={displayName}
            onInput={setDisplayName}
            error={nameFieldError}
            hint={`Shown in the header. At most ${MAX_DISPLAY_NAME_LENGTH} characters.`}
            testId="auth-input-settings-display-name"
          />
          {nameNotice !== null && (
            <FormNotice message={nameNotice} testId="display-name-notice" />
          )}
          {nameError !== null && <FormError message={nameError} />}
          <button
            type="submit"
            class="auth-submit"
            disabled={namePending || nameFieldError !== null}
            data-testid="display-name-save"
          >
            Save display name
          </button>
        </form>
      </section>

      <section class="settings-section" data-testid="settings-viewer-downloads">
        <h2>Viewer downloads</h2>
        <p class="auth-form-copy">
          Account-wide default for shared songs: whether viewers may download
          the .tef file. Individual songs can override it from the Share dialog
          (FR-10.1.3); your own downloads are never affected.
        </p>
        <label class="share-check-row">
          <input
            type="checkbox"
            data-testid="settings-allow-tef-download"
            checked={account.settings.allowTefDownload}
            disabled={downloadPending}
            onChange={(event) =>
              void saveDownloadSetting(
                (event.target as HTMLInputElement).checked,
              )
            }
          />
          Allow viewers to download .tef files
        </label>
        {downloadNotice !== null && (
          <FormNotice
            message={downloadNotice}
            testId="viewer-download-notice"
          />
        )}
        {downloadError !== null && <FormError message={downloadError} />}
      </section>

      <section class="settings-section" data-testid="settings-password">
        <h2>Change password</h2>
        <form class="auth-form" onSubmit={changePassword}>
          <PasswordField
            label="Current password"
            name="current-password"
            value={currentPassword}
            onInput={setCurrentPassword}
            error={currentPasswordError}
            testId="auth-input-current-password"
          />
          <PasswordField
            label="New password"
            name="settings-new-password"
            value={newPassword}
            onInput={setNewPassword}
            autoComplete="new-password"
            error={showNewPasswordError}
            hint={newPasswordHint}
            testId="auth-input-settings-new-password"
          />
          {passwordNotice !== null && (
            <FormNotice
              message={passwordNotice}
              testId="password-change-notice"
            />
          )}
          {passwordFormError !== null && (
            <FormError message={passwordFormError} />
          )}
          <button
            type="submit"
            class="auth-submit"
            disabled={passwordPending}
            data-testid="password-change-submit"
          >
            Change password
          </button>
        </form>
      </section>

      <section
        class="settings-section settings-danger"
        data-testid="settings-delete"
      >
        <h2>Delete account</h2>
        <p class="auth-form-copy" data-testid="delete-warning">
          Permanent deletion (03 SR-5): your songs, shares and sessions are
          removed, and your username is freed for reuse. This cannot be undone.
          Unsynced changes on this device die with the account.
        </p>
        <form class="auth-form" onSubmit={deleteAccount}>
          <TextField
            label={`Type your username (${account.username}) to confirm`}
            name="delete-confirm-username"
            value={typedUsername}
            onInput={setTypedUsername}
            error={
              typedUsername !== '' && !typedMatches
                ? 'Username does not match.'
                : null
            }
            testId="auth-input-delete-confirm-username"
          />
          <PasswordField
            label="Current password"
            name="delete-password"
            value={deletePassword}
            onInput={setDeletePassword}
            error={deleteCurrentPasswordError}
            testId="auth-input-delete-password"
          />
          {deleteError !== null && <FormError message={deleteError} />}
          <button
            type="submit"
            class="auth-submit auth-submit-danger"
            disabled={!canDelete}
            title={
              typedMatches
                ? 'Delete the account permanently'
                : `Type "${account.username}" to enable`
            }
            data-testid="delete-account-submit"
          >
            Delete account permanently
          </button>
        </form>
      </section>
    </AuthLayout>
  );
}
