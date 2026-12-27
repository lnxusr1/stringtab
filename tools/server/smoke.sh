#!/usr/bin/env bash
# P2.1 smoke test — boots the real PHP backend against the real database
# and exercises the skeleton end to end.
#
# Usage:  bash tools/server/smoke.sh
#
# Mirrors tools/mock-server/smoke.sh in style. Checks, in order:
#   1. unit tests (tools/server/tests/run.php)
#   2. timestamp format regression (P2.1 review: the old float math could
#      emit a malformed '.1000' millisecond field — ~900ms skew on the
#      updated_at boundaries the sync model hangs off)
#   3. router string-handler passthrough (P3.5 TEF download shape)
#   4. migration runner — applied twice, must be idempotent (06 P2.1 gate)
#   5. schema check — tables/columns/indexes per 03 (information_schema)
#   6. slug re-take proof (0002): tombstoned slug re-takeable, active
#      uniqueness still enforced, tombstone survives (SY-4)
#   7. server boot (php -S, same-origin static + /api serving story)
#   8. GET /api/health → 200 JSON
#   9. unknown /api route → 404 not_found envelope; wrong method → 405;
#      NUL-byte paths → 404 JSON envelope, never a realpath() ValueError
#  10. session create/read/extend/destroy round-trip (test harness CLI —
#      NOT a production endpoint, per the P2.1 task brief)
#  11. token purge behaviour (expired + consumed rows gone, live spared)
#  12. static layer: dist/ served from the same origin as /api (when a
#      build exists); missing build → 503 frontend_build_missing
#
# Requires: php CLI, curl, a configured repo .env (DB_* credentials),
# and the music_creator database reachable. Exits nonzero on any FAIL.

set -u

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

WORKDIR="$(mktemp -d)"
SERVER_LOG="$WORKDIR/server.log"
NO_DIST_LOG="$WORKDIR/no-dist.log"
BODY="$WORKDIR/last-body.json"
SERVER_PID=""
NO_DIST_PID=""
PORT=""
NO_DIST_PORT=""

PASS=0
FAIL=0

kill_pid() {
  if [[ -n "$1" ]] && kill -0 "$1" 2>/dev/null; then
    kill "$1" 2>/dev/null
    wait "$1" 2>/dev/null
  fi
}

cleanup() {
  kill_pid "$SERVER_PID"
  kill_pid "$NO_DIST_PID"
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

ok() {
  PASS=$((PASS + 1))
  printf 'ok    %s\n' "$1"
}

fail() {
  FAIL=$((FAIL + 1))
  printf 'FAIL  %s\n' "$1"
}

check_exit() { # desc command...
  local desc=$1
  shift
  if "$@" >"$WORKDIR/cmd-out.txt" 2>&1; then
    ok "$desc"
  else
    fail "$desc — exit nonzero"
    sed 's/^/      /' "$WORKDIR/cmd-out.txt" | head -5
  fi
}

expect_curl() { # desc expected_status url [curl args...]
  local desc=$1 expected=$2 url=$3
  shift 3
  local code
  code=$(curl -s -o "$BODY" -w '%{http_code}' --max-time 5 "$@" "$url") || {
    fail "$desc — curl error"
    return
  }
  if [[ "$code" == "$expected" ]]; then
    ok "$desc (HTTP $code)"
  else
    fail "$desc — expected HTTP $expected, got $code"
  fi
}

json_has() { # desc json-file grep-pattern
  local desc=$1 file=$2 pattern=$3
  if grep -q "$pattern" "$file"; then
    ok "$desc"
  else
    fail "$desc — pattern '$pattern' not in $(cat "$file")"
  fi
}

find_free_port() {
  php -r '
    $sock = stream_socket_server("tcp://127.0.0.1:0", $errno, $errstr);
    if (!$sock) { fwrite(STDERR, $errstr); exit(1); }
    // Local name of a listening socket: second arg false = our own
    // "127.0.0.1:PORT" (true would be the peer — false for listeners).
    $addr = stream_socket_get_name($sock, false);
    echo substr($addr, strrpos($addr, ":") + 1);
  '
}

# --- 1. unit tests ------------------------------------------------------
printf '\n== unit tests ==\n'
check_exit 'php unit tests (config / error contract / router / time / validation / request / log)' \
  php tools/server/tests/run.php

# --- 2. timestamp format regression (P2.1 review item 3) ------------------
printf '\n== timestamp format ==\n'
check_exit 'Time::utcNow() emits strict DATETIME(3) — no ".1000" ms leak' php -r '
  require "src/server/bootstrap.php";
  for ($i = 0; $i < 500; $i++) {
      if (!preg_match("/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/", StringTab\Server\Time::utcNow())) {
          exit(1);
      }
  }
  exit(0);
'

# --- 3. router string-handler passthrough (P2.1 review item 2) ------------
printf '\n== router contract ==\n'
check_exit 'string handler result passes through as a raw 200 body' php -r '
  require "src/server/bootstrap.php";
  $router = new StringTab\Server\Router();
  $router->add("GET", "/api/raw", static fn (): string => "raw-tef-bytes");
  $response = $router->dispatch("GET", "/api/raw");
  exit($response->status === 200 && $response->payload === "raw-tef-bytes" ? 0 : 1);
'

# --- 4. migration idempotency (06 P2.1 gate) ------------------------------
printf '\n== migrations ==\n'
check_exit 'migrate.php run #1' php tools/server/migrate.php
check_exit 'migrate.php run #2 (idempotent — must not error)' \
  php tools/server/migrate.php
if php tools/server/migrate.php --status >/dev/null 2>&1; then
  ok 'migrate.php --status reports up to date'
else
  fail 'migrate.php --status reports pending work after two runs'
fi

# --- 5. schema shape per 03 ------------------------------------------------
printf '\n== schema (03) ==\n'
check_exit 'harness schema-check (tables/columns/indexes/FKs)' \
  php tools/server/harness.php schema-check
check_exit 'harness slug-retake-check (tombstoned slug re-take, 0002)' \
  php tools/server/harness.php slug-retake-check

# --- 6. boot the same-origin server ----------------------------------------
printf '\n== server boot ==\n'
PORT=$(find_free_port) || {
  fail 'free-port lookup'
  printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
  exit 1
}
if [[ -z "$PORT" ]]; then
  fail 'free-port lookup returned an empty port'
  printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
  exit 1
fi
BASE="http://127.0.0.1:$PORT"

php -S "127.0.0.1:$PORT" src/server/public/router.php >"$SERVER_LOG" 2>&1 &
SERVER_PID=$!

# Wait for the server to accept connections (up to ~5s).
for _ in $(seq 1 25); do
  if curl -s -o /dev/null --max-time 1 "$BASE/api/health"; then
    break
  fi
  sleep 0.2
done
if kill -0 "$SERVER_PID" 2>/dev/null; then
  ok "server booted on $BASE (pid $SERVER_PID)"
else
  fail 'server died on boot'
  sed 's/^/      /' "$SERVER_LOG" | tail -5
  printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
  exit 1
fi

# --- 7. health endpoint ----------------------------------------------------
printf '\n== api contract ==\n'
expect_curl 'GET /api/health' 200 "$BASE/api/health"
json_has 'health payload reports ok + database up' "$BODY" '"status":"ok"'
json_has 'health payload reports database up' "$BODY" '"database":"up"'

# --- 8. error contract: 404 + 405 + NUL-byte guard --------------------------
expect_curl 'GET /api/nope → 404' 404 "$BASE/api/nope"
json_has '404 uses the not_found envelope' "$BODY" '"code":"not_found"'
expect_curl 'POST /api/health → 405' 405 "$BASE/api/health" -X POST
json_has '405 uses method_not_allowed' "$BODY" '"code":"method_not_allowed"'

# /api must never fall through to the SPA shell:
expect_curl 'GET /api/ → 404 (never index.html)' 404 "$BASE/api/"
json_has '/api 404 stays JSON' "$BODY" '"code":"not_found"'

# NUL bytes in the path used to reach realpath() unguarded → ValueError →
# php -S HTML error page + stack trace in the log (P2.1 review item 1).
# --path-as-is: curl must not normalize the ../ lookalike away.
expect_curl 'GET /%00../../etc/passwd → 404 JSON (no realpath crash)' 404 \
  "$BASE/%00../../etc/passwd" --path-as-is
json_has 'NUL-byte static path answers the not_found envelope' "$BODY" '"code":"not_found"'
expect_curl 'GET /api/%00 → 404 JSON' 404 "$BASE/api/%00"
json_has 'NUL-byte API path stays JSON' "$BODY" '"code":"not_found"'

# --- 9. session round-trip (test harness, not a production endpoint) --------
printf '\n== session store ==\n'
check_exit 'harness session-roundtrip (create/read/extend/destroy)' \
  php tools/server/harness.php session-roundtrip

# --- 10. token purge ----------------------------------------------------------
printf '\n== token housekeeping ==\n'
check_exit 'harness token-purge-check (expired+consumed purged, live spared)' \
  php tools/server/harness.php token-purge-check
check_exit 'purge-tokens.php CLI runs clean' php tools/server/purge-tokens.php

# --- 11. same-origin static layer (when a build exists) -----------------------
printf '\n== static serving ==\n'
if [[ -f dist/index.html ]]; then
  expect_curl 'GET / serves dist/index.html' 200 "$BASE/"
  json_has 'index.html is HTML, not an API error' "$BODY" '<!doctype html'
  expect_curl 'GET /some/spa/route → SPA fallback (200)' 200 "$BASE/some/spa/route"
  expect_curl 'GET /assets/… serves a real asset' 200 \
    "$BASE/assets/$(ls dist/assets | grep -m1 '\.js$')"
else
  printf 'skip  no dist/ build — static layer untested (run npm run build)\n'
fi

# --- 12. missing-dist 503 (P2.1 review item 7: clearer code than internal_error)
printf '\n== missing-dist guard ==\n'
NO_DIST_PORT=$(find_free_port) || NO_DIST_PORT=""
if [[ -z "$NO_DIST_PORT" ]]; then
  fail 'free-port lookup (no-dist server)'
else
  STATIC_DIR=/nonexistent-dist-dir php -S "127.0.0.1:$NO_DIST_PORT" src/server/public/router.php \
    >"$NO_DIST_LOG" 2>&1 &
  NO_DIST_PID=$!
  for _ in $(seq 1 25); do
    curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$NO_DIST_PORT/" && break
    sleep 0.2
  done
  expect_curl 'GET / with missing STATIC_DIR → 503' 503 "http://127.0.0.1:$NO_DIST_PORT/"
  json_has 'missing build answers frontend_build_missing' "$BODY" '"code":"frontend_build_missing"'
  kill_pid "$NO_DIST_PID"
  NO_DIST_PID=""
fi

# Server log must not have swallowed anything fatal (incl. the uncaught
# ValueError class of failure the NUL guard exists for):
if grep -qiE 'fatal error|uncaught' "$SERVER_LOG"; then
  fail 'server log contains a fatal/uncaught error'
  sed 's/^/      /' "$SERVER_LOG" | tail -5
else
  ok 'server log free of fatals'
fi

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]] || exit 1