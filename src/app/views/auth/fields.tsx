/**
 * Shared auth-view form primitives (P2.5).
 *
 * The auth pages are plain forms — no router library, no state
 * machine beyond what the views hold locally. These primitives keep
 * the label/input/error wiring identical across the six views (and
 * the data-testid vocabulary stable for the e2e suite).
 */

import type { ComponentChildren } from 'preact';
import { BrandMark } from '../../components/BrandMark';

export function AuthLayout({
  title,
  children,
  testId = 'auth-page',
  headerBack,
}: {
  title: string;
  children: ComponentChildren;
  testId?: string;
  /* Owner review: navigation exits live in the HEADER, not floating
     in the page body — the settings screen passes its back link in
     here (the auth views pass nothing). */
  headerBack?: { href: string; label: string; testId: string };
}) {
  return (
    <div class="auth-page" data-testid={testId}>
      {/* The shared header recipe (owner review: every screen's
          header matches the editor's). */}
      <header class="app-header">
        <BrandMark />
        {headerBack !== undefined && (
          <a
            class="header-back"
            href={headerBack.href}
            data-testid={headerBack.testId}
          >
            <svg class="ic" viewBox="0 0 16 14" aria-hidden="true">
              <path
                d="M9.5 2.5 L4.5 7 l5 4.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              />
            </svg>
            <span class="header-btn-label">{headerBack.label}</span>
          </a>
        )}
      </header>
      <main class="auth-main">
        <div class="auth-card">
          <h1 class="auth-title">{title}</h1>
          {children}
        </div>
      </main>
    </div>
  );
}

/** role=alert error line (FR-1.1.5 clear error states). */
export function FormError({ message }: { message: string }) {
  return (
    <p class="auth-form-error" role="alert" data-testid="auth-form-error">
      {message}
    </p>
  );
}

/** role=status success/notice line (anti-enumeration copies,
 *  verification-pending notices). */
export function FormNotice({
  message,
  testId,
}: {
  message: string;
  testId?: string;
}) {
  return (
    <p
      class="auth-form-notice"
      role="status"
      data-testid={testId ?? 'auth-form-notice'}
    >
      {message}
    </p>
  );
}

export interface TextFieldProps {
  label: string;
  name: string;
  value: string;
  onInput: (value: string) => void;
  type?: string;
  /** Live-validation error (client mirror; the server stays
   *  authoritative). */
  error?: string | null;
  hint?: string;
  autoComplete?: string;
  testId?: string;
  disabled?: boolean;
}

export function TextField({
  label,
  name,
  value,
  onInput,
  type = 'text',
  error,
  hint,
  autoComplete,
  testId,
  disabled,
}: TextFieldProps) {
  return (
    <label class="auth-field">
      <span class="auth-field-label">{label}</span>
      <input
        type={type}
        name={name}
        value={value}
        disabled={disabled}
        autoComplete={autoComplete}
        aria-invalid={error !== null && error !== undefined}
        aria-describedby={
          error !== null && error !== undefined
            ? `${name}-error`
            : hint !== undefined
              ? `${name}-hint`
              : undefined
        }
        onInput={(event) => onInput((event.target as HTMLInputElement).value)}
        data-testid={testId ?? `auth-input-${name}`}
      />
      {error !== null && error !== undefined && (
        <span
          class="auth-field-error"
          id={`${name}-error`}
          data-testid={`${testId ?? `auth-input-${name}`}-error`}
        >
          {error}
        </span>
      )}
      {error == null && hint !== undefined && (
        <span class="auth-field-hint" id={`${name}-hint`}>
          {hint}
        </span>
      )}
    </label>
  );
}

/** Password field: same wiring, type=password + the FR-1.1.7 policy
 *  feedback slot (hint carries the minimum; the view may add the
 *  truncation-horizon warning). */
export function PasswordField({
  label,
  name,
  value,
  onInput,
  error,
  hint,
  autoComplete = 'current-password',
  testId,
}: Omit<TextFieldProps, 'type'>) {
  return (
    <TextField
      label={label}
      name={name}
      value={value}
      onInput={onInput}
      type="password"
      error={error}
      hint={hint}
      autoComplete={autoComplete}
      testId={testId ?? `auth-input-${name}`}
    />
  );
}

export function SubmitButton({
  children,
  pending,
  disabled,
  testId,
}: {
  children: ComponentChildren;
  pending?: boolean;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="submit"
      class="auth-submit"
      disabled={disabled || pending}
      data-testid={testId}
    >
      {pending ? '…' : children}
    </button>
  );
}

export function AuthLink({
  href,
  children,
  testId,
}: {
  href: string;
  children: ComponentChildren;
  testId?: string;
}) {
  return (
    <a class="auth-link" href={href} data-testid={testId}>
      {children}
    </a>
  );
}
