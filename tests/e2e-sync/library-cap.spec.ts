/**
 * P2.9 FR-1.2.6 CAP-ERROR PROOF (06 exit: "FR-1.2.6's cap-error
 * path, demoable with a lowered test limit").
 *
 * The cap is server-side config (MAX_SONGS_PER_ACCOUNT, 02 Q7) — the
 * default 500 makes a cap collision un-demoable, so this spec runs a
 * DEDICATED backend instance on its own port with the limit lowered
 * to 2 (the serve script's AUTH_RATE_LIMIT override pattern, applied
 * to the cap instead). The app talks to it same-origin (the dist is
 * built with VITE_API_BASE=/api — the e2e-sync build), so the cap
 * proofs exercise the REAL create path: library new-song → sync
 * feed → drain → POST /api/songs → 400 song_limit_reached → quarantine
 * (SY-7) → the library's "library full" banner (FR-1.2.6: "the create
 * UI surfaces a clear 'library full' message, never a silent
 * failure").
 *
 * Teardown: the server is killed here; the run's accounts ride the
 * global teardown (e2esync- prefix, same database).
 */

import { expect, test } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, type WriteStream } from 'node:fs';
import {
  apiCreateSong,
  apiSongs,
  login,
  registerAndVerify,
  triggerDrain,
  uniqueUsername,
} from './helpers';

const CAP_PORT = 8790;
const CAP_BASE = `http://127.0.0.1:${CAP_PORT}`;
/** The lowered limit (06 exit: "demoable with a lowered test limit"). */
const CAP = 2;
/** ANCHORED (^php): the cap server's command line starts with
 *  "php -S" — the serve script's orphan-reaping lesson applies here
 *  too (P2.5 review item 7): php -S workers can OUTLIVE the master,
 *  and a stale worker left holding the port makes the NEXT run's
 *  master fail to bind while the health check keeps passing against
 *  the stale listener (its mail then vanishes into the dead master's
 *  pipe — the P2.9 first-run failure mode). The spec sweeps the port
 *  before spawning and reaps after killing. */
const SERVER_PROCESS_PATTERN = `^php -S 127.0.0.1:${CAP_PORT} `;

let serverProcess: ChildProcess | null = null;
let logStream: WriteStream | null = null;

function sweepStaleServers(): void {
  try {
    // pkill -f with the anchored pattern; exit code 1 (no match) is
    // the healthy case — nothing to sweep.
    execFileSync('pkill', ['-f', SERVER_PROCESS_PATTERN], { stdio: 'ignore' });
  } catch {
    // no processes matched (or pkill unavailable) — best-effort.
  }
}

async function waitUntilUp(deadlineMs = 30_000): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  for (;;) {
    try {
      const res = await fetch(`${CAP_BASE}/api/health`);
      if (res.ok) {
        return;
      }
    } catch {
      // not up yet
    }
    if (Date.now() > deadline) {
      throw new Error(`the cap server never came up on port ${CAP_PORT}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

test.beforeAll(async () => {
  // Migrations are idempotent (SR-4 / P2.1 migrate.php) — safe every
  // run (serve-real-backend.sh precedent).
  execFileSync('php', ['tools/server/migrate.php'], { stdio: 'pipe' });

  // A stale listener from an earlier run would answer the health
  // check while the new master fails to bind — sweep first.
  sweepStaleServers();

  // The mail capture shares the main server's log (the helpers
  // parse verify tokens from it; the main webServer truncated it at
  // startup — this server APPENDS). Unique usernames keep the parses
  // collision-free.
  logStream = createWriteStream('tools/e2e/.server.log', { flags: 'a' });
  serverProcess = spawn(
    'php',
    ['-S', `127.0.0.1:${CAP_PORT}`, 'src/server/public/router.php'],
    {
      env: {
        ...process.env,
        MAX_SONGS_PER_ACCOUNT: String(CAP),
        // The suite's incidental auth calls stay under the limit
        // (the serve script's pattern for the main instance).
        AUTH_RATE_LIMIT_PER_MIN: '300',
        // SINGLE worker on purpose: the cap flow is sequential, and
        // a single-process php -S dies cleanly on SIGTERM — the
        // worker-orphaning class the serve script documents cannot
        // occur here.
        PHP_CLI_SERVER_WORKERS: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  serverProcess.stdout?.pipe(logStream);
  serverProcess.stderr?.pipe(logStream);
  await waitUntilUp();
});

test.afterAll(async () => {
  serverProcess?.kill('SIGTERM');
  // Give the master a moment, then sweep anything reparented (the
  // serve script's anchored-pattern reap).
  await new Promise((resolve) => setTimeout(resolve, 300));
  sweepStaleServers();
  logStream?.end();
  serverProcess = null;
  logStream = null;
});

test('create at the cap surfaces the "library full" error state (FR-1.2.6)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = uniqueUsername();

  try {
    // --- Register/verify/login against the CAP instance.
    await registerAndVerify(context.request, username, CAP_BASE);
    await login(context.request, username, CAP_BASE);
    await page.goto(`${CAP_BASE}/`);
    // Fresh account → library landing (the cap loop creates via API;
    // the final create-at-cap rides the library toolbar).
    await expect(page.locator('[data-testid="library-view"]')).toBeVisible();

    // --- Fill the account to the cap (server-side, via the API).
    for (let i = 0; i < CAP; i += 1) {
      await apiCreateSong(
        context.request,
        {
          id: crypto.randomUUID(),
          title: `Capped Song ${i + 1}`,
          document: {
            tempo: [{ measureIndex: 0, bpm: 120 }],
            timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
            tracks: [
              {
                id: `t${i}`,
                name: 'Guitar',
                instrument: {
                  kind: 'fretted',
                  instrumentId: 'guitar',
                  tuning: { strings: [40, 45, 50, 55, 59, 64] },
                },
                connected: true,
                measures: [{ clef: 'tab', voices: [{ notes: [] }] }],
              },
            ],
          },
        },
        CAP_BASE,
      );
    }
    expect(await apiSongs(context.request, CAP_BASE)).toHaveLength(CAP);

    // --- THE CREATE AT THE CAP: the library's new-song action (the
    // real product path — P1.11 builder + the sync create feed). The
    // entry queues; the drain's POST hits the cap.
    await page.evaluate(() => {
      window.location.hash = '#/library';
    });
    await expect(page.locator('[data-testid="library-view"]')).toBeVisible();
    await page.locator('[data-testid="library-new-song"]').click();
    await expect(page.locator('[data-testid="editor-shell"]')).toBeVisible();

    // --- Drain: the POST 400s song_limit_reached → the op
    // quarantines (SY-7 permanent 4xx) and the status carries the
    // quarantine count (never silent).
    await triggerDrain(page);
    await expect(page.locator('[data-testid="sync-status"]')).toContainText(
      /quarantined/,
    );

    // --- THE ERROR STATE (FR-1.2.6): the library's create UI
    // surfaces "library full" — the banner derives from the
    // quarantine (the view re-derives on sync-status transitions).
    await page.evaluate(() => {
      window.location.hash = '#/library';
    });
    const banner = page.locator('[data-testid="library-cap-error"]');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('Library full');
    await expect(
      page.locator('[data-testid="library-cap-error-song"]'),
    ).toContainText('Untitled song');

    // --- Review round #6 (honest trigger copy): the count here is
    // QUARANTINE-ONLY (no conflicts) — quarantined ops get re-queued
    // or released, never "resolved", so the trigger says "to
    // release", not the umbrella "to resolve". The conflict-driven
    // "to resolve" wording is pinned by conflict-proof run 3.
    const trigger = page.locator('[data-testid="library-sync-panel-trigger"]');
    await expect(trigger).toBeVisible();
    await expect(trigger).toContainText('Sync panel — 1 change to release');

    // --- The cap held: the server still has exactly CAP songs.
    expect(await apiSongs(context.request, CAP_BASE)).toHaveLength(CAP);
  } finally {
    await context.close();
  }
});
