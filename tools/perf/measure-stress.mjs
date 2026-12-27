#!/usr/bin/env node
/**
 * P1.9 keystroke-to-render measurement runner (NFR-2 gate).
 *
 * P3.8 (06 P3.8: "performance re-check on a large multi-track song"):
 * `--multi-track` measures the multi-track stress document (3 tracks ×
 * 200 measures — the P3.4 mixed-instrument shapes scaled up) beside
 * the default single-track P1.9 gate document. Default behavior is
 * unchanged.
 *
 * Pipeline:
 *  1. `vite build --mode stress --outDir dist-stress` — the
 *     production-grade build WITH the stress route enabled (App.tsx
 *     gate: __STRESS_ROUTE__), into its OWN outDir: the dist/ that
 *     `vite preview` / the e2e suite serves must never see the
 *     stress bundle (chunk-4 review #3 — running perf then e2e used
 *     to serve the stress build to the e2e preview);
 *  2. `vite preview --outDir dist-stress` on port 4180, spawned via
 *     node + the local vite bin DIRECTLY — an npx wrapper would
 *     survive our SIGTERM and orphan the vite child on 4180
 *     (chunk-4 review #13);
 *  3. headless Chromium opens `#stress-test`, clicks "Run
 *     measurement", and reads window.__stressResults (see
 *     StressTestView.tsx for the measurement methodology);
 *  4. prints the summary + per-sample table and EXITS NON-ZERO
 *     unless the verdict is PASS (chunk-4 review #6 — the runner is
 *     a gate, not decoration; printing a FAIL verdict and exiting 0
 *     is useless in CI).
 *
 * Usage: npm run measure:perf [-- --multi-track]
 * (no servers need to be running; this script owns the whole cycle)
 */

import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const PORT = 4180;
/** Named to avoid shadowing the global URL constructor (chunk-4
 *  review: the first pass of this rewrite tripped on exactly that). */
const PREVIEW_URL = `http://localhost:${PORT}/`;
/** The stress build lives OUT of dist/ (chunk-4 review #3). */
const STRESS_OUT_DIR = 'dist-stress';
/** Spawn vite via node + the local bin — no wrapper to orphan
 *  (chunk-4 review #13). */
const VITE_BIN = fileURLToPath(
  new URL('../../node_modules/vite/bin/vite.js', import.meta.url),
);

/** fail() reports through console.error and throws; the top-level
 *  catch must not print the same message twice. */
let failureReported = false;

function fail(message) {
  console.error(`measure:perf: ${message}`);
  failureReported = true;
  process.exitCode = 1;
  throw new Error(message);
}

async function waitForServer(preview, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // A dead preview child means OUR server never started — most
    // likely --strictPort found the port taken (e.g. an orphaned
    // preview from an earlier run; chunk-4 review #13). Fail loudly
    // instead of measuring whatever squats on the port: with
    // --strictPort, a live child + an answering port means it IS
    // our server.
    if (preview.exitCode !== null) {
      fail(
        `preview server died before it came up (exit ${preview.exitCode}) — ` +
          `port ${PORT} is likely taken by a stale process`,
      );
    }
    try {
      const response = await fetch(PREVIEW_URL);
      if (response.ok) {
        return;
      }
    } catch {
      // Server not up yet — keep polling.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  fail(`preview server did not come up on port ${PORT}`);
}

function buildStressBundle() {
  console.log(
    `Building stress bundle (vite build --mode stress --outDir ${STRESS_OUT_DIR})…`,
  );
  const result = spawnSync(
    process.execPath,
    [VITE_BIN, 'build', '--mode', 'stress', '--outDir', STRESS_OUT_DIR],
    { stdio: 'inherit' },
  );
  if (result.status !== 0) {
    fail('stress build failed');
  }
}

async function main() {
  const multiTrack = process.argv.includes('--multi-track');
  const runTestId = multiTrack ? 'stress-run-multitrack' : 'stress-run';
  const modeLabel = multiTrack
    ? 'multi-track (3 tracks × 200 measures — P3.8 re-check)'
    : 'single-track (200 measures — P1.9 gate doc)';

  buildStressBundle();

  const preview = spawn(
    process.execPath,
    [
      VITE_BIN,
      'preview',
      '--outDir',
      STRESS_OUT_DIR,
      '--port',
      String(PORT),
      '--strictPort',
    ],
    { stdio: 'ignore' },
  );
  let browser;
  try {
    await waitForServer(preview);
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(`${PREVIEW_URL}#stress-test`);
    await page
      .locator(`[data-testid="${runTestId}"]`)
      .waitFor({ state: 'visible', timeout: 15000 });
    await page.locator(`[data-testid="${runTestId}"]`).click();
    await page.waitForFunction(() => window.__stressResults != null, null, {
      timeout: 120000,
    });
    const results = await page.evaluate(() => window.__stressResults);

    console.log(`\n=== P1.9/P3.8 keystroke-to-render — ${modeLabel} ===`);
    console.log(JSON.stringify(results.summary, null, 2));
    const mean = (pick) =>
      results.samples.reduce((sum, sample) => sum + pick(sample), 0) /
      results.samples.length;
    console.log('\nphase means (ms):');
    console.log(`  layout:    ${mean((sample) => sample.layoutMs).toFixed(2)}`);
    console.log(`  render:    ${mean((sample) => sample.renderMs).toFixed(2)}`);
    console.log(
      `  paintWait: ${mean((sample) => sample.paintWaitMs).toFixed(2)}`,
    );
    console.log('\nper-iteration totals (ms):');
    console.log(
      results.samples
        .map(
          (sample, index) =>
            `${String(index).padStart(2)}: ${sample.totalMs.toFixed(2)}`,
        )
        .join('  '),
    );

    // Gate semantics (chunk-4 review #6): a FAIL verdict must exit
    // non-zero — otherwise the "gate" passes no matter what.
    if (results.summary.verdict !== 'PASS') {
      fail(
        `NFR-2 gate: verdict ${results.summary.verdict} — max ${results.summary.maxMs.toFixed(1)} ms ` +
          `against the ${results.summary.limitMs} ms bound`,
      );
    }
  } finally {
    if (browser) {
      await browser.close();
    }
    // Direct vite spawn: this SIGTERM reaches vite itself (chunk-4
    // review #13 — no npx wrapper left behind on 4180).
    preview.kill('SIGTERM');
  }
}

main().catch((error) => {
  if (!failureReported) {
    console.error(error);
  }
  process.exitCode = 1;
});
