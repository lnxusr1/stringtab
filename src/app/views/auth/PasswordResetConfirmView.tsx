/**
 * Password-reset confirm view (P2.5; route #/reset?token=<token>;
 * 05 FR-1.1.6 + FR-1.1.7).
 *
 * Completes the reset flow: POST /api/auth/password-reset/confirm
 * {token, newPassword}. The mailed reset link IS this route
 * (<APP_URL>/#/reset?token= — AuthMailer); the token rides the query
 * string and the view consumes it through the endpoint above. The
 * token is only proven invalid by the confirm call itself (it is
 * consumed together with the new password), so an invalid/truncated
 * token surfaces on submit — the invalid phase then pins the
 * recovery affordance.
 *
 * reset_token_invalid (expired/used/unknown) → the contract's
 * recovery: "request a new link" (FR-1.1.6 pins the affordance).
 * password_too_weak → the FR-1.1.7 live policy feedback already
 * gates the submit; the server answer is authoritative either way.
 */

import { useState } from 'preact/hooks';
import { getAuthApi } from '../../storage/authApi';
import { describeAuthError } from '../../auth/messages';
import {
  MIN_PASSWORD_LENGTH,
  passwordError,
  passwordExceedsTruncationHorizon,
} from '../../auth/validation';
import {
  AuthLayout,
  AuthLink,
  FormError,
  FormNotice,
  PasswordField,
  SubmitButton,
} from './fields';

type Phase = 'form' | 'done' | 'invalid' | 'no-token';

export function PasswordResetConfirmView({ token }: { token: string | null }) {
  const [phase, setPhase] = useState<Phase>(
    token === null ? 'no-token' : 'form',
  );
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const livePasswordError = passwordError(password);
  const showPasswordError =
    (touched && livePasswordError !== null) || errorCode === 'password_too_weak'
      ? (livePasswordError ??
        error ??
        `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`)
      : null;

  const passwordHint =
    password.length > 0 && password.length < MIN_PASSWORD_LENGTH
      ? `At least ${MIN_PASSWORD_LENGTH} characters (FR-1.1.7) — ${password.length}/${MIN_PASSWORD_LENGTH}.`
      : password.length >= MIN_PASSWORD_LENGTH &&
          passwordExceedsTruncationHorizon(password)
        ? 'Long enough. Heads-up: hashing truncates past 72 bytes — extra length adds no strength.'
        : `At least ${MIN_PASSWORD_LENGTH} characters, no composition rules (FR-1.1.7).`;

  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    setTouched(true);
    if (livePasswordError !== null || token === null) {
      return;
    }
    const authApi = getAuthApi();
    if (authApi === null) {
      setError('The app is still starting — try again in a moment.');
      return;
    }
    setPending(true);
    setError(null);
    setErrorCode(null);
    try {
      await authApi.confirmPasswordReset(token, password);
      setPhase('done');
    } catch (confirmError) {
      const view = describeAuthError(confirmError);
      setError(view.message);
      setErrorCode(view.code);
      if (view.code === 'reset_token_invalid') {
        setPhase('invalid');
      }
    } finally {
      setPending(false);
    }
  };

  if (phase === 'done') {
    return (
      <AuthLayout title="Password updated" testId="reset-confirm-page">
        <FormNotice
          message="Your password has been changed. Sign in with the new one — every other session of your account was revoked (02 Q6)."
          testId="reset-confirm-success"
        />
        <p class="auth-links">
          <AuthLink href="#/login" testId="goto-login">
            Sign in
          </AuthLink>
        </p>
      </AuthLayout>
    );
  }

  if (phase === 'invalid' || phase === 'no-token') {
    return (
      <AuthLayout title="Reset link problem" testId="reset-confirm-page">
        <FormError
          message={
            phase === 'no-token'
              ? 'This link carries no reset token.'
              : (error ??
                'That reset link is invalid, expired or already used.')
          }
        />
        <p class="auth-resend-copy">
          Request a new link to try again (FR-1.1.6).
        </p>
        <p class="auth-links">
          <AuthLink href="#/reset" testId="goto-reset-request">
            Request a new link
          </AuthLink>
          {' · '}
          <AuthLink href="#/login" testId="goto-login">
            Back to sign in
          </AuthLink>
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Choose a new password" testId="reset-confirm-page">
      <form
        class="auth-form"
        onSubmit={submit}
        data-testid="reset-confirm-form"
      >
        <PasswordField
          label="New password"
          name="new-password"
          value={password}
          onInput={setPassword}
          autoComplete="new-password"
          error={showPasswordError}
          hint={passwordHint}
          testId="auth-input-new-password"
        />
        {error !== null && errorCode !== 'password_too_weak' && (
          <FormError message={error} />
        )}
        <SubmitButton pending={pending} testId="reset-confirm-submit">
          Set new password
        </SubmitButton>
      </form>
    </AuthLayout>
  );
}
