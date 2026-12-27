/**
 * Password-reset request view (P2.5; route #/reset; 05 FR-1.1.6).
 *
 * Anti-enumeration (02 §Backend): the response is IDENTICAL whether
 * or not the email matches an account — the UI shows the server's
 * generic copy verbatim and never implies account existence. A
 * failed send is logged server-side and handled via the
 * admin-mediated fallback (FR-1.1.6) — the UI never sees it.
 */

import { useState } from 'preact/hooks';
import { getAuthApi } from '../../storage/authApi';
import { describeAuthError } from '../../auth/messages';
import { emailError } from '../../auth/validation';
import {
  AuthLayout,
  AuthLink,
  FormError,
  FormNotice,
  SubmitButton,
  TextField,
} from './fields';

export function PasswordResetRequestView() {
  const [email, setEmail] = useState('');
  const [pending, setPending] = useState(false);
  const [touched, setTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const liveEmailError = emailError(email);
  const showEmailError =
    touched && liveEmailError !== null ? liveEmailError : null;

  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    setTouched(true);
    if (liveEmailError !== null) {
      return;
    }
    const authApi = getAuthApi();
    if (authApi === null) {
      setError('The app is still starting — try again in a moment.');
      return;
    }
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const response = await authApi.requestPasswordReset(email.trim());
      setSubmitted(true);
      setNotice(response.message);
    } catch (submitError) {
      setError(describeAuthError(submitError).message);
    } finally {
      setPending(false);
    }
  };

  if (submitted && notice !== null) {
    return (
      <AuthLayout title="Check your email" testId="reset-request-page">
        <FormNotice message={notice} testId="reset-request-notice" />
        <p class="auth-resend-copy">
          The link expires soon — request another if it does not arrive.
        </p>
        <p class="auth-links">
          <AuthLink href="#/login" testId="goto-login">
            Back to sign in
          </AuthLink>
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Reset password" testId="reset-request-page">
      <form
        class="auth-form"
        onSubmit={submit}
        data-testid="reset-request-form"
      >
        <p class="auth-form-copy">
          Enter your account email and we'll send a password reset link.
        </p>
        <TextField
          label="Email"
          name="reset-email"
          type="email"
          value={email}
          onInput={setEmail}
          autoComplete="email"
          error={showEmailError}
          testId="auth-input-reset-email"
        />
        {error !== null && <FormError message={error} />}
        <SubmitButton pending={pending} testId="reset-request-submit">
          Send reset link
        </SubmitButton>
        <p class="auth-links">
          <AuthLink href="#/login" testId="goto-login">
            Back to sign in
          </AuthLink>
        </p>
      </form>
    </AuthLayout>
  );
}
