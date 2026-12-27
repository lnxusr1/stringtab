import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  use: { baseURL: 'http://localhost:4173' },
  webServer: {
    // Review round (stale-dist class): a reused preview server serves
    // WHATEVER dist/ holds — a green e2e against a stale bundle is
    // worse than a red one. Always build, always serve our own.
    command: 'npm run build && npm run preview',
    url: 'http://localhost:4173',
    reuseExistingServer: false,
  },
});
