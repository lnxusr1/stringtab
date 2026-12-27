import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'dist-stress/**',
      'dev-dist/**',
      'node_modules/**',
      'spikes/**',
      'tools/**',
      'playwright-report/**',
      'test-results/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          // P3.2: the technique command drops Note.effect via rest
          // destructuring (`const { effect: _previous, ...rest }`);
          // ignoreRestSiblings is the standard companion for that
          // key-removal pattern.
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    // public/theme-init.js — the pre-paint browser script extracted
    // from index.html so the CSP can be strict `script-src 'self'`
    // (2026-12-27 security review, SEC-002). Plain browser script,
    // no module system; these are exactly the globals it touches.
    files: ['public/**/*.js'],
    languageOptions: {
      globals: {
        localStorage: 'readonly',
        document: 'readonly',
      },
    },
  },
  {
    // P3.6 review item 1: the INTERACTION SURFACE (state/render/
    // components) carries NO console logging — a DEBUG-PLACE
    // console.error(+stack trace) on every placement shipped in a prod
    // build. The infrastructure modules (auth/sync/storage/library/
    // pwa/views) keep their established error surfaces (several pinned
    // by tests) and stay OUT of scope by design — recorded judgment.
    files: [
      'src/app/state/**/*.{ts,tsx}',
      'src/app/render/**/*.{ts,tsx}',
      'src/app/components/**/*.{ts,tsx}',
    ],
    rules: {
      'no-console': 'error',
    },
  },
  {
    // The allowlisted deliberate sites (P3.6 review) — member-scoped,
    // so any OTHER method (log/info/debug/trace) still fails here.
    // 1. useSafeLayout: the layout funnel's REAL error goes to the
    //    console for debugging; the UI gets one honest line (module
    //    doc — the honest-degradation pattern).
    files: ['src/app/render/useSafeLayout.ts'],
    rules: { 'no-console': ['error', { allow: ['error'] }] },
  },
  {
    // 2. AppHeader: the theme server-sync failure warns — a theme
    //    never blocks the UI (FR-7.3).
    files: ['src/app/components/AppHeader.tsx'],
    rules: { 'no-console': ['error', { allow: ['warn'] }] },
  },
  {
    // 3. editorStore's hydrateSong guard warn (chunk-4, pre-dates
    //    P3.6): it lives in the very file DEBUG-PLACE occupied. The
    //    review allowlist named two sites and missed this one;
    //    allowlisted so the rule can cover the whole state layer.
    files: ['src/app/state/editorStore.ts'],
    rules: { 'no-console': ['error', { allow: ['warn'] }] },
  },
  {
    // P1 review item 9: enforce the "zero DOM deps" guarantee for the
    // core (02 §Editor core) instead of leaving it to convention. Local
    // bindings that shadow these names (e.g. the `document` parameter in
    // model/validate.ts) and type-only references are NOT flagged — the
    // rule only reports references that resolve to the actual global.
    files: ['src/core/**'],
    rules: {
      'no-restricted-globals': [
        'error',
        {
          name: 'window',
          message:
            'src/core is DOM-free (02 §Editor core) — inject dependencies instead',
        },
        {
          name: 'document',
          message:
            'src/core is DOM-free (02 §Editor core) — inject dependencies instead',
        },
        {
          name: 'localStorage',
          message:
            'src/core is DOM-free (02 §Editor core) — persistence lives outside the core',
        },
        {
          name: 'sessionStorage',
          message:
            'src/core is DOM-free (02 §Editor core) — persistence lives outside the core',
        },
        {
          name: 'indexedDB',
          message:
            'src/core is DOM-free (02 §Editor core) — persistence lives outside the core',
        },
        {
          name: 'fetch',
          message:
            'src/core is DOM-free (02 §Editor core) — networking lives outside the core',
        },
        {
          name: 'XMLHttpRequest',
          message:
            'src/core is DOM-free (02 §Editor core) — networking lives outside the core',
        },
        {
          name: 'WebSocket',
          message:
            'src/core is DOM-free (02 §Editor core) — networking lives outside the core',
        },
        {
          name: 'Worker',
          message:
            'src/core is DOM-free (02 §Editor core) — threading lives outside the core',
        },
        {
          name: 'navigator',
          message:
            'src/core is DOM-free (02 §Editor core) — platform info must be injected',
        },
        {
          name: 'location',
          message:
            'src/core is DOM-free (02 §Editor core) — routing lives outside the core',
        },
        {
          name: 'history',
          message:
            'src/core is DOM-free (02 §Editor core) — browser history is not core state',
        },
        {
          name: 'alert',
          message:
            'src/core is DOM-free (02 §Editor core) — UI feedback lives outside the core',
        },
        {
          name: 'confirm',
          message:
            'src/core is DOM-free (02 §Editor core) — UI feedback lives outside the core',
        },
        {
          name: 'prompt',
          message:
            'src/core is DOM-free (02 §Editor core) — UI feedback lives outside the core',
        },
        {
          name: 'self',
          message:
            'src/core is DOM-free (02 §Editor core) — no ambient window references',
        },
      ],
    },
  },
);
