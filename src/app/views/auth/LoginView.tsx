/**
 * Login view (P2.5; 05 FR-1.1.1 / FR-1.1.5).
 *
 * Identifier = username OR email (the server's findByIdentifier
 * accepts both — one error code either way, no enumeration surface).
 * Error states (FR-1.1.5: bad credentials, network down,
 * rate-limited) all route through describeAuthError; the two codes
 * that carry an affordance get one:
 *   - email_unverified (FR-1.1.1 gating): the message plus the
 *     re-send affordance — the spec pins "the email_unverified screen
 *     offers the re-send affordance";
 *   - rate_limited: the message carries the Retry-After seconds.
 * Remember-me checkbox (FR-1.1.1: ~30-day sliding session).
 */

import { useState } from 'preact/hooks';
import { getAuthApi } from '../../storage/authApi';
import { describeAuthError } from '../../auth/messages';
import { loginErrors } from '../../auth/validation';
import { signInWithPassword } from '../../auth/sessionActions';
import {
  AuthLayout,
  AuthLink,
  FormError,
  PasswordField,
  SubmitButton,
  TextField,
} from './fields';

interface ResendState {
  email: string;
  pending: boolean;
  /** The anti-enumeration generic copy from the server. */
  notice: string | null;
  error: string | null;
}

export function LoginView() {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [resend, setResend] = useState<ResendState | null>(null);
  const [touched, setTouched] = useState(false);

  const clientErrors = loginErrors({ identifier, password });
  const showIdentifierError =
    touched && clientErrors.identifier !== null
      ? clientErrors.identifier
      : null;
  const showPasswordError =
    touched && clientErrors.password !== null ? clientErrors.password : null;

  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    setTouched(true);
    if (clientErrors.identifier !== null || clientErrors.password !== null) {
      return;
    }
    setPending(true);
    setError(null);
    setErrorCode(null);
    setResend(null);
    const outcome = await signInWithPassword({
      username: identifier.trim(),
      password,
      rememberMe,
    });
    setPending(false);
    if (!outcome.ok) {
      const view = describeAuthError(outcome.error);
      setError(view.message);
      setErrorCode(view.code);
      if (view.code === 'email_unverified') {
        // FR-1.1.1: the gating screen offers the re-send affordance.
        // Prefill with the identifier when it is already an email.
        setResend({
          email: identifier.includes('@') ? identifier.trim() : '',
          pending: false,
          notice: null,
          error: null,
        });
      }
    }
    // ok → the session store flip switches the routing guard; no
    // manual navigation (the hash redirect lands in App.tsx).
  };

  const sendVerification = async (event: Event): Promise<void> => {
    event.preventDefault();
    const authApi = getAuthApi();
    if (authApi === null || resend === null) {
      return;
    }
    setResend({ ...resend, pending: true, error: null });
    try {
      const response = await authApi.resendVerification(resend.email.trim());
      // Anti-enumeration: the server's generic copy IS the message
      // (identical for unregistered/already-verified emails).
      setResend((current) =>
        current === null
          ? current
          : { ...current, pending: false, notice: response.message },
      );
    } catch (submitError) {
      const view = describeAuthError(submitError);
      setResend((current) =>
        current === null
          ? current
          : { ...current, pending: false, error: view.message },
      );
    }
  };

  return (
    <AuthLayout title="Sign in">
      <form class="auth-form" onSubmit={submit} data-testid="login-form">
        <TextField
          label="Username or email"
          name="identifier"
          value={identifier}
          onInput={setIdentifier}
          autoComplete="username"
          error={showIdentifierError}
          testId="auth-input-identifier"
        />
        <PasswordField
          label="Password"
          name="password"
          value={password}
          onInput={setPassword}
          error={showPasswordError}
          testId="auth-input-password"
        />
        <label class="auth-remember">
          <input
            type="checkbox"
            checked={rememberMe}
            data-testid="remember-me"
            onChange={(event) =>
              setRememberMe((event.target as HTMLInputElement).checked)
            }
          />
          Remember me (stay signed in on this device)
        </label>

        {error !== null && <FormError message={error} />}
        {errorCode === 'email_unverified' && resend !== null && (
          <div class="auth-resend-box" data-testid="resend-verification-box">
            {/* Single status slot: the re-send response replaces the
                prompt copy — never a second stacked message. */}
            <p
              class="auth-resend-copy"
              data-testid={
                resend.notice !== null
                  ? 'resend-verification-notice'
                  : undefined
              }
            >
              {resend.notice ??
                'Your email address is not verified yet. Send a new verification link?'}
            </p>
            <TextField
              label="Email"
              name="resend-email"
              type="email"
              value={resend.email}
              onInput={(value) =>
                setResend((current) =>
                  current === null ? current : { ...current, email: value },
                )
              }
              testId="auth-input-resend-email"
            />
            {resend.error !== null && <FormError message={resend.error} />}
            <button
              type="button"
              class="auth-submit"
              disabled={resend.pending || resend.email.trim() === ''}
              data-testid="resend-verification-submit"
              onClick={sendVerification}
            >
              Send verification link
            </button>
          </div>
        )}

        <SubmitButton pending={pending} testId="login-submit">
          Sign in
        </SubmitButton>

        <p class="auth-links">
          <AuthLink href="#/register" testId="goto-register">
            Create an account
          </AuthLink>
          <AuthLink href="#/reset" testId="goto-reset">
            Forgot password?
          </AuthLink>
        </p>
      </form>
    </AuthLayout>
  );
}
