/**
 * Register view (P2.5; 05 FR-1.1.1 / FR-1.1.1a / FR-1.1.7).
 *
 * Live validation mirrors the server rules client-side (UX only —
 * the server is authoritative; availability itself has NO pre-check
 * endpoint, FR-1.1.1a pins the check inside register, so the form
 * can only hint at shape + reserved names live). FR-1.1.7 password
 * feedback: minimum length live, plus the bcrypt truncation-horizon
 * warning (server Validation::MAX_PASSWORD_BYTES review note — warn,
 * never block).
 *
 * Server error codes map onto fields (username_taken/reserved →
 * username, email_taken → email, password_too_weak → password); codes
 * with NO field mapping land on a form-level line instead — the user
 * sees WHERE and WHY either way.
 *
 * Success states: the account persists unverified (FR-1.1.1), so the
 * view lands on "check your email" with the re-send affordance. The
 * 502 email_send_failed branch (relay down — account persists, no
 * rollback) lands on the same screen with the retry-later /
 * contact-support copy the contract pins.
 */

import { useState } from 'preact/hooks';
import { getAuthApi } from '../../storage/authApi';
import { describeAuthError } from '../../auth/messages';
import {
  MIN_PASSWORD_LENGTH,
  passwordExceedsTruncationHorizon,
  registrationErrors,
} from '../../auth/validation';
import {
  AuthLayout,
  AuthLink,
  FormError,
  FormNotice,
  PasswordField,
  SubmitButton,
  TextField,
} from './fields';

type Phase = 'form' | 'verify-pending' | 'send-failed';

/** Server code → the field it belongs on; codes with no mapping
 *  (null) render on the form-level line instead — the code vocabulary
 *  is the mock/real backend's. */
function fieldForCode(
  code: string | null,
): 'username' | 'email' | 'password' | null {
  switch (code) {
    case 'username_taken':
    case 'username_reserved':
      return 'username';
    case 'email_taken':
      return 'email';
    case 'password_too_weak':
      return 'password';
    default:
      return null;
  }
}

export function RegisterView() {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [pending, setPending] = useState(false);
  const [touched, setTouched] = useState(false);
  const [phase, setPhase] = useState<Phase>('form');
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [resendPending, setResendPending] = useState(false);
  const [resendNotice, setResendNotice] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);

  const live = registrationErrors({ username, email, password, displayName });
  const serverField = fieldForCode(errorCode);

  const fieldError = (
    field: 'username' | 'email' | 'password' | 'displayName',
  ): string | null => {
    // Server verdicts outrank the live mirror (the server is
    // authoritative — a client hint must never contradict it).
    if (serverField === field && error !== null) {
      return error;
    }
    // FR-1.1.1a live hints: shape + reserved-name errors appear as
    // soon as the field carries input (no submit needed) — the
    // availability check itself stays server-side (no pre-check
    // endpoint, FR-1.1.1a).
    const value = {
      username,
      email,
      password,
      displayName,
    }[field];
    const liveValue = live[field];
    if (liveValue !== null && (touched || value !== '')) {
      // Password is the exception: FR-1.1.7 feedback is the HINT
      // (live counter + minimum) while typing — the live reject
      // lands on the first submit attempt so a blocked submit is
      // never silent. The server's password_too_weak stays the
      // authoritative verdict either way.
      if (field === 'password' && !touched) {
        return null;
      }
      return liveValue;
    }
    return null;
  };

  const passwordHint =
    password.length > 0 && password.length < MIN_PASSWORD_LENGTH
      ? `At least ${MIN_PASSWORD_LENGTH} characters — ${password.length}/${MIN_PASSWORD_LENGTH}.`
      : password.length >= MIN_PASSWORD_LENGTH &&
          passwordExceedsTruncationHorizon(password)
        ? 'Long enough. Heads-up: hashing truncates past 72 bytes — extra length adds no strength.'
        : `At least ${MIN_PASSWORD_LENGTH} characters, no composition rules.`;

  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    setTouched(true);
    if (
      live.username !== null ||
      live.email !== null ||
      live.password !== null ||
      live.displayName !== null
    ) {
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
      await authApi.register({
        username,
        email,
        password,
        ...(displayName.trim() !== ''
          ? { displayName: displayName.trim() }
          : {}),
      });
      setPhase('verify-pending');
    } catch (registerError) {
      const view = describeAuthError(registerError);
      setError(view.message);
      setErrorCode(view.code);
      if (view.code === 'email_send_failed') {
        // FR-1.1.1: the account persists unverified — the re-send
        // path is the recovery, so land on the same screen.
        setPhase('send-failed');
      }
    } finally {
      setPending(false);
    }
  };

  const resend = async (event: Event): Promise<void> => {
    event.preventDefault();
    const authApi = getAuthApi();
    if (authApi === null) {
      return;
    }
    setResendPending(true);
    setResendNotice(null);
    setResendError(null);
    try {
      const response = await authApi.resendVerification(email);
      setResendNotice(response.message);
    } catch (resendError) {
      setResendError(describeAuthError(resendError).message);
    } finally {
      setResendPending(false);
    }
  };

  if (phase !== 'form') {
    return (
      <AuthLayout title="Check your email" testId="register-verify-page">
        <div
          class="auth-stack"
          data-testid={
            phase === 'send-failed'
              ? 'register-send-failed'
              : 'register-verify-pending'
          }
        >
          {/* Single status slot: the re-send response REPLACES the
              initial notice — never a second stacked message. */}
          <FormNotice
            message={
              resendNotice ??
              (phase === 'send-failed'
                ? 'Your account was created, but the verification email could not be delivered. Use the re-send below — the account is waiting, not lost.'
                : `We sent a verification link to ${email}. Click it to activate your account, then sign in.`)
            }
            testId={
              resendNotice !== null ? 'resend-verification-notice' : undefined
            }
          />
          <p class="auth-resend-copy">
            Didn't get it? (Re-sending is safe either way — the response never
            reveals whether the address is registered.)
          </p>
          {resendError !== null && <FormError message={resendError} />}
          <button
            type="button"
            class="auth-submit"
            disabled={resendPending}
            data-testid="resend-verification-submit"
            onClick={resend}
          >
            Re-send verification email
          </button>
          <p class="auth-links">
            <AuthLink href="#/login" testId="goto-login">
              Back to sign in
            </AuthLink>
          </p>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Create account">
      <form class="auth-form" onSubmit={submit} data-testid="register-form">
        <TextField
          label="Username"
          name="username"
          value={username}
          onInput={setUsername}
          autoComplete="username"
          error={fieldError('username')}
          hint="3–32 characters: lowercase letters, digits, hyphens or underscores, starting with a letter. Usernames are permanent."
          testId="auth-input-username"
        />
        <TextField
          label="Email"
          name="email"
          type="email"
          value={email}
          onInput={setEmail}
          autoComplete="email"
          error={fieldError('email')}
          hint="Required — the account activates through the verification link."
          testId="auth-input-email"
        />
        <PasswordField
          label="Password"
          name="new-password"
          value={password}
          onInput={setPassword}
          autoComplete="new-password"
          error={fieldError('password')}
          hint={passwordHint}
          testId="auth-input-password"
        />
        <TextField
          label="Display name (optional)"
          name="display-name"
          value={displayName}
          onInput={setDisplayName}
          autoComplete="nickname"
          error={fieldError('displayName')}
          hint="Defaults to your username. Shown in the header."
          testId="auth-input-display-name"
        />

        {error !== null && serverField === null && (
          <FormError message={error} />
        )}

        <SubmitButton pending={pending} testId="register-submit">
          Create account
        </SubmitButton>

        <p class="auth-links">
          <AuthLink href="#/login" testId="goto-login">
            Already have an account? Sign in
          </AuthLink>
        </p>
      </form>
    </AuthLayout>
  );
}
