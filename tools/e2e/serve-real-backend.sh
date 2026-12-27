#!/usr/bin/env bash
# P2.4 e2e sync proofs — same-origin real-backend server (02 Q4).
#
# Serves the BUILT frontend (dist/) and /api from ONE origin so the
# httpOnly/SameSite=Lax session cookie behaves exactly as in
# production (no Vite proxy, no CORS — docs/development-setup.md
# §Addendum). The dist must be built with VITE_API_BASE=/api (the
# `npm run build:e2e-sync` script does exactly that — running
# playwright against a stale dist built with an absolute API base
# will cross-origin-fetch and fail loudly).
#
# Mail capture: MAIL_TRANSPORT=log (the .env default) writes
# verification/reset links to the app log — this script tees the php
# -S output to tools/e2e/.server.log so the e2e helpers can parse
# verify tokens (the auth-tests.sh precedent). A pre-existing server
# started WITHOUT this capture breaks token parsing — the helpers
# fail with a clear message.
#
# Requirements: configured repo .env (DB_* credentials), reachable
# database, `npm run build:e2e-sync` done (dist/ present).
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

PORT="${SERVER_PORT:-8788}"
LOG="tools/e2e/.server.log"

if [[ ! -f dist/index.html ]]; then
  echo "e2e-sync: dist/index.html missing — run 'npm run build:e2e-sync' first" >&2
  exit 1
fi

# Migrations are idempotent (SR-4 / P2.1 migrate.php) — safe every run.
php tools/server/migrate.php >/dev/null

# The viewer-.tef export bundle (P3.5 sharing proofs): the real
# backend's TefExportBridge spawns tools/tef-export/dist/cli.mjs —
# build it (idempotent, ~1s) so the suite stays hermetic.
npm run build:tef-export --silent >/dev/null

# Truncate the mail-capture log: verify tokens are parsed per run.
: >"$LOG"

# php -S is single-threaded by default; the sync proofs drive several
# browser contexts at once — give it workers. Output goes to the log
# file (no pipe — the shell stays alive to forward the shutdown).
#
# Worker reaping (P2.5 review item 7): PHP_CLI_SERVER_WORKERS forks
# worker children that OUTLIVE the master — SIGTERM (the old
# `exec php -S` + playwright-shutdown path) AND SIGKILL both leave
# them reparented to init; the dev box had ~59 orphans from earlier
# runs. The server therefore runs in the BACKGROUND and the traps
# reap it: pkill -P reaches the workers while the master is alive,
# the port sweep catches anything already reparented by an EARLIER
# run's death. The port is owned exclusively while this script runs
# (playwright's webServer contract — a healthy pre-existing server
# makes playwright skip the command entirely), so the sweep cannot
# hit a healthy server.
#
# Auth rate limit: the sync suite's register/verify/login calls are
# INCIDENTAL to auth (the limiter itself is proven in P2.2's
# auth-tests.sh with a dedicated low-limit instance) — the suite's
# calls would otherwise trip the 10/min default mid-run (the suite
# has grown — see the P2.9 note below).
# The real process environment overrides .env (development-setup.md),
# so the default lifts the limit for THIS server only; an explicitly
# exported AUTH_RATE_LIMIT_PER_MIN still wins.

PHP_PID=""
reap_server() {
  # Guard: only reap once the server was actually launched (an early
  # exit — missing dist, migration failure — must not touch the port).
  [[ -n "$PHP_PID" ]] || return 0
  pkill -P "$PHP_PID" 2>/dev/null || true
  kill "$PHP_PID" 2>/dev/null || true
  local pid
  # ANCHORED (^php): the real server's command line starts with
  # "php -S"; an unanchored pattern would also match unrelated
  # command lines that merely MENTION the port string.
  for pid in $(pgrep -f "^php -S 127.0.0.1:${PORT} " || true); do
    [[ "$pid" == "$PHP_PID" ]] && continue
    kill "$pid" 2>/dev/null || true
  done
}
trap reap_server EXIT
# playwright's webServer shutdown signals the COMMAND (this shell):
# exit through the trap so the EXIT reap runs (a bare TERM would kill
# the shell without it — the exact orphaning path being fixed).
trap 'exit 143' TERM INT

# P2.9: the library proofs add ~5 auth calls per test (a fresh
# register/verify/login/me per account) on top of the accounts +
# sync suites — the suite-wide fixed-60s-window budget now exceeds
# 60/min, so the default lifts to 300/min.
AUTH_RATE_LIMIT_PER_MIN="${AUTH_RATE_LIMIT_PER_MIN:-300}" \
PHP_CLI_SERVER_WORKERS="${PHP_CLI_SERVER_WORKERS:-4}" \
  php -S "127.0.0.1:${PORT}" src/server/public/router.php >>"$LOG" 2>&1 &
PHP_PID=$!
wait "$PHP_PID"