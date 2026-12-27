import { defineConfig } from '@playwright/test';

// P2.4 sync proofs + P2.5 accounts UI proofs (06 Phase 2 exit
// criteria): the REAL backend, same-origin (02 Q4) — php -S serves
// dist/ + /api on 8788 (tools/e2e/serve-real-backend.sh). The dist
// MUST be built with VITE_API_BASE=/api — `npm run test:e2e:sync`
// runs that build (build:e2e-sync) first; a stale dist with an
// absolute API base would cross-origin-fetch and fail loudly.
//
// The default config (playwright.config.ts) keeps the existing P1
// suites on `npm run preview` — they prove local-only behaviour and
// need no backend; the sync proofs need the real system of record.
export default defineConfig({
  testDir: 'tests/e2e-sync',
  // Sequential runs: the auth rate limiter is per-IP per-minute
  // (02 Q7) and the verify-token log capture is shared — parallel
  // workers would collide with both.
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  use: { baseURL: 'http://127.0.0.1:8788' },
  webServer: {
    command: 'bash tools/e2e/serve-real-backend.sh',
    url: 'http://127.0.0.1:8788/api/health',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  globalTeardown: './tests/e2e-sync/teardown.ts',
});
