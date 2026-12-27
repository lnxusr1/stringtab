/**
 * Verification landing view (P2.5; route #/verify?token=<token>).
 *
 * Consumes the registration verification link (GET
 * /api/auth/verify?token= — single use; 02 §Backend). The mailed
 * verification link IS this route (<APP_URL>/#/verify?token= —
 * AuthMailer), so a browser click lands here; the view consumes the
 * token through the API endpoint above. The e2e suite parses the link
 * from the MAIL_TRANSPORT=log capture and opens it (the
 * auth-tests.sh precedent).
 *
 * Outcomes: success → "you can log in now" + the sign-in entry;
 * verification_token_invalid (expired/used/unknown/truncated) → the
 * message + the re-send affordance (a fresh link is the only
 * recovery) + a prefill-free email field; a link with no token (or an
 * empty one — a truncation right at the '=' sign) → the no-token copy.
 */

import { useEffect, useState } from 'preact/hooks';
import { getAuthApi } from '../../storage/authApi';
import { describeAuthError } from '../../auth/messages';
import {
  AuthLayout,
  AuthLink,
  FormError,
  FormNotice,
  TextField,
} from './fields';

type Phase = 'consuming' | 'success' | 'invalid' | 'no-token';

export function VerifyLandingView({ token }: { token: string | null }) {
  const [phase, setPhase] = useState<Phase>(
    token === null ? 'no-token' : 'consuming',
  );
  const [message, setMessage] = useState<string | null>(null);
  const [resendEmail, setResendEmail] = useState('');
  const [resendPending, setResendPending] = useState(false);
  const [resendNotice, setResendNotice] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);

  useEffect(() => {
    if (token === null) {
      return;
    }
    let cancelled = false;
    const consume = async (): Promise<void> => {
      const authApi = getAuthApi();
      if (authApi === null) {
        if (!cancelled) {
          setPhase('invalid');
          setMessage('The app is still starting — reload and try again.');
        }
        return;
      }
      try {
        const response = await authApi.verifyEmail(token);
        if (cancelled) {
          return;
        }
        if (response.ok) {
          setPhase('success');
          setMessage(response.message);
        } else {
          setPhase('invalid');
          setMessage(
            response.message !== ''
              ? response.message
              : 'That verification link could not be consumed.',
          );
        }
      } catch (error) {
        if (cancelled) {
          return;
        }
        const view = describeAuthError(error);
        setPhase('invalid');
        setMessage(view.message);
      }
    };
    void consume();
    return () => {
      cancelled = true;
    };
  }, [token]);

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
      const response = await authApi.resendVerification(resendEmail.trim());
      setResendNotice(response.message);
    } catch (error) {
      setResendError(describeAuthError(error).message);
    } finally {
      setResendPending(false);
    }
  };

  if (phase === 'consuming') {
    return (
      <AuthLayout title="Verify your email" testId="verify-page">
        <p data-testid="verify-consuming">Consuming the verification link…</p>
      </AuthLayout>
    );
  }

  if (phase === 'success') {
    return (
      <AuthLayout title="Email verified" testId="verify-page">
        <div class="auth-stack">
          <FormNotice
            message={message ?? 'Email verified.'}
            testId="verify-success"
          />
          <p class="auth-links">
            <AuthLink href="#/login" testId="goto-login">
              Sign in now
            </AuthLink>
          </p>
        </div>
      </AuthLayout>
    );
  }

  // no-token | invalid — both offer the recovery paths.
  return (
    <AuthLayout title="Verification problem" testId="verify-page">
      <div class="auth-stack">
        {phase === 'no-token' ? (
          <FormError message="This link carries no verification token." />
        ) : (
          <FormError
            message={
              message ??
              'That verification link is invalid, expired or already used.'
            }
          />
        )}
        <div class="auth-resend-box" data-testid="resend-verification-box">
          {/* Single status slot: the re-send response replaces the
              prompt copy — never a second stacked message. */}
          <p
            class="auth-resend-copy"
            data-testid={
              resendNotice !== null
                ? 'resend-verification-notice'
                : undefined
            }
          >
            {resendNotice ?? 'Need a fresh link? Enter your account email.'}
          </p>
          <TextField
            label="Email"
            name="resend-email"
            type="email"
            value={resendEmail}
            onInput={setResendEmail}
            testId="auth-input-resend-email"
          />
          {resendError !== null && <FormError message={resendError} />}
          <button
            type="button"
            class="auth-submit"
            disabled={resendPending || resendEmail.trim() === ''}
            data-testid="resend-verification-submit"
            onClick={resend}
          >
            Send verification link
          </button>
        </div>
        <p class="auth-links">
          <AuthLink href="#/login" testId="goto-login">
            Back to sign in
          </AuthLink>
        </p>
      </div>
    </AuthLayout>
  );
}
