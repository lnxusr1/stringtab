#!/usr/bin/env bash
# P2.2 auth integration suite — boots the REAL PHP backend against the
# real database and exercises the full auth contract from docs/mock-
# server.md at HTTP level (zero deps: bash + curl + php CLI).
#
# Usage:  bash tools/server/auth-tests.sh
#
# Coverage (mapped to the P2.2 task brief):
#   1.  register: happy path + every rejection code (validation,
#       reserved, weak password, email/username taken)
#   2.  verification: gating (403 email_unverified), single-use token
#       consume from the MAIL_TRANSPORT=log capture, reuse rejection,
#       mailed-link shape (the #/verify?token= SPA landing route)
#   3.  login → me → logout happy path; cookie flags (httpOnly,
#       SameSite=Lax, Max-Age); 401 on revoked/missing session
#   4.  anti-enumeration: resend-verification and password-reset
#       return BYTE-IDENTICAL responses for unregistered / verified /
#       pending accounts (02)
#   5.  password reset: request → token parsed from log capture →
#       mailed-link shape (#/reset?token= SPA landing route) →
#       weak-password rejection (token survives) → confirm → old
#       password dead, new password alive, token single-use, ALL
#       sessions revoked (hygiene decision — reported)
#   6.  password-change: wrong current → 401 invalid_credentials;
#       correct → 200 + session-id regeneration
#   7.  session-fixation hygiene (02 Q6): id regeneration on login,
#       on verification consumed (session created directly in the DB —
#       a pre-verification browser session is the only real way one
#       exists at verify time)
#   8.  remember-me: Max-Age ≈ 30d, DB expiry matches, sliding read
#   9.  session survives a server restart (MySQL-backed sessions)
#   10. rate limiter: 429 rate_limited + Retry-After after N failed
#       logins (dedicated low-limit server instance); GET /api/auth/me
#       provably exempt
#   11. CSRF: foreign Origin on non-GET → 403 forbidden; same-origin
#       Origin passes
#   --- P2.2 review regression sections (items numbered per the review) ---
#   12. login timing oracle (item 1): ghost vs real-user login medians
#       must sit within a loose ratio bound; real path proves bcrypt ran
#   13. column-width bounds (item 2): email 256 / displayName 65 →
#       400 validation_error (never SQLSTATE 22001 → 500); boundary-
#       exact 255+64 registers fine
#   14. route anchor (item 4): paths ending in a decoded newline
#       (/api/auth/register%0a, /api/health%0a) must 404 — the router
#       compiles with /D so '$' cannot match before it
#   15. re-login destroys the presented session (item 6): the old
#       cookie is dead after a fresh login, the new one works
#   16. body-size guards (item 7): honest oversized body → 400; the
#       same via a CHUNKED body (no Content-Length) proves the strlen
#       backstop — gate-vs-backstop precedence is unit-pinned because
#       php -S pre-buffers per Content-Length before the router runs
#
# Requires: php CLI, curl, configured repo .env (DB_* credentials),
# music_creator database reachable. Exits nonzero on any FAIL.
# Test users are namespaced authtest-<runid>-* and deleted on exit
# (FK cascades clean sessions/tokens).

set -u

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

WORKDIR="$(mktemp -d)"
SERVER_LOG="$WORKDIR/server.log"
SERVER_B_LOG="$WORKDIR/server-b.log"
BODY="$WORKDIR/last-body.json"
HEADERS="$WORKDIR/last-headers.txt"
JAR="$WORKDIR/cookie-jar.txt"
PASS=0
FAIL=0
SERVER_PID=""
SERVER_B_PID=""
PORT=""
PORT_B=""
RUN_ID="$(date +%s)-$$"
USER_A="authtest-${RUN_ID}-a"
USER_B="authtest-${RUN_ID}-b"
USER_C="authtest-${RUN_ID}-c"
EMAIL_A="${USER_A}@example.com"
EMAIL_B="${USER_B}@example.com"
EMAIL_C="${USER_C}@example.com"
GOOD_PASSWORD="correct-horse-battery-staple"

stop_server() { # stop_server <pid> <port> — php -S master + forked workers, no orphans
  # PHP_CLI_SERVER_WORKERS forks worker children that OUTLIVE the
  # master (both SIGTERM and SIGKILL leave them reparented to init —
  # the dev box had ~59 orphans from earlier runs). pkill -P reaches
  # them while the master is alive; the port sweep catches anything
  # already reparented. Ports are run-unique (find_free_port), so the
  # sweep cannot touch another suite's server. (This suite boots
  # single-worker today — the helper future-proofs any
  # PHP_CLI_SERVER_WORKERS addition.)
  [[ -n "$1" ]] || return 0
  pkill -P "$1" 2>/dev/null || true
  kill "$1" 2>/dev/null || true
  if [[ -n "${2:-}" ]]; then
    local pid
    # ANCHORED (^php): the real server's command line starts with
    # "php -S"; an unanchored pattern would also match unrelated
    # command lines that merely MENTION the port string.
    for pid in $(pgrep -f "^php -S 127.0.0.1:$2 " || true); do
      [[ "$pid" == "$1" ]] && continue
      kill "$pid" 2>/dev/null || true
    done
  fi
}

cleanup() {
  stop_server "$SERVER_PID" "$PORT"
  stop_server "$SERVER_B_PID" "$PORT_B"
  # Delete the run's accounts (cascades sessions/tokens/songs) and
  # drop this IP's rate-limit buckets so the next run starts clean.
  php -r '
    require "src/server/bootstrap.php";
    $runId = $argv[1];
    $config = StringTab\Server\Config::fromEnvFile();
    $db = StringTab\Server\Db::connect($config);
    $statement = $db->prepare("DELETE FROM users WHERE username LIKE ?");
    $statement->execute(["authtest-" . $runId . "-%"]);
    $db->exec("DELETE FROM rate_limits");
  ' "$RUN_ID" >/dev/null 2>&1 || true
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

ok() { PASS=$((PASS + 1)); printf 'ok    %s\n' "$1"; }
fail() { FAIL=$((FAIL + 1)); printf 'FAIL  %s\n' "$1"; }

check() { # check <description> <condition-exit-code>
  if [[ "$2" -eq 0 ]]; then ok "$1"; else fail "$1"; fi
}

# expect_curl <desc> <expected-status> <url> [curl args...]
expect_curl() {
  local desc=$1 expected=$2 url=$3
  shift 3
  local code
  code=$(curl -s -o "$BODY" -D "$HEADERS" -w '%{http_code}' --max-time 5 "$@" "$url") || {
    fail "$desc — curl error"
    return
  }
  if [[ "$code" == "$expected" ]]; then
    ok "$desc (HTTP $code)"
  else
    fail "$desc — expected HTTP $expected, got $code: $(cat "$BODY")"
  fi
}

json_has() { # json_has <desc> <grep-pattern>
  if grep -q "$2" "$BODY"; then ok "$1"; else fail "$1 — '$2' not in $(cat "$BODY")"; fi
}

json_lacks() {
  if grep -q "$2" "$BODY"; then fail "$1 — unexpected '$2' in $(cat "$BODY")"; else ok "$1"; fi
}

api() { # api <method> <path> [curl args...] — JSON body shorthand
  local method=$1 path=$2
  shift 2
  curl -s -o "$BODY" -D "$HEADERS" -w '%{http_code}' --max-time 5 \
    -X "$method" -H 'Content-Type: application/json' "$@" "$BASE$path"
}

find_free_port() {
  php -r '
    $sock = stream_socket_server("tcp://127.0.0.1:0", $errno, $errstr);
    if (!$sock) { fwrite(STDERR, $errstr); exit(1); }
    $addr = stream_socket_get_name($sock, false);
    echo substr($addr, strrpos($addr, ":") + 1);
  '
}

db_php() { # db_php <code> [args...] — run PHP against the real DB (test seam)
  php -r "
    require 'src/server/bootstrap.php';
    \$config = StringTab\Server\Config::fromEnvFile();
    \$db = StringTab\Server\Db::connect(\$config);
    $1
  " "${@:2}"
}

wait_for_health() { # wait_for_health <port>
  for _ in $(seq 1 25); do
    curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$1/api/health" && return 0
    sleep 0.2
  done
  return 1
}

boot_server() { # boot_server <log-file> <auth-rate-limit>
  local log=$1 limit=$2
  AUTH_RATE_LIMIT_PER_MIN="$limit" \
  MAIL_TRANSPORT=log \
  APP_URL="http://127.0.0.1:$PORT" \
  php -S "127.0.0.1:$PORT" src/server/public/router.php >"$log" 2>&1 &
  SERVER_PID=$!
  wait_for_health "$PORT" || { fail "server did not boot (see $log)"; exit 1; }
}

# ============================================================================
printf '== boot (high limit — the suite must not trip its own rate limiter) ==\n'
# ============================================================================
PORT=$(find_free_port) || { echo 'free-port lookup failed'; exit 1; }
BASE="http://127.0.0.1:$PORT"
boot_server "$SERVER_LOG" 1000
ok "server A booted on $BASE (pid $SERVER_PID, limit 1000/min)"

# ============================================================================
printf '\n== 1. register: happy path + rejection codes ==\n'
# ============================================================================
code=$(api POST /api/auth/register -d "{\"username\":\"$USER_A\",\"email\":\"$EMAIL_A\",\"password\":\"$GOOD_PASSWORD\"}")
check 'register happy path → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
json_has 'register returns publicAccount username' '"username":"'"$USER_A"'"'
json_has 'register returns email' '"email":"'"$EMAIL_A"'"'
json_has 'register leaves emailVerifiedAt null (login gated)' '"emailVerifiedAt":null'
json_has 'register createdAt is ISO-8601' '"createdAt":"[0-9]\{4\}-'
json_has 'register defaults displayName to username' '"displayName":"'"$USER_A"'"'

code=$(api POST /api/auth/register -d "{\"username\":\"${USER_A}-2\",\"email\":\"$EMAIL_A\",\"password\":\"$GOOD_PASSWORD\"}")
check 'duplicate email → 409' "$([[ "$code" == 409 ]] && echo 0 || echo 1)"
json_has 'duplicate email code is email_taken' '"code":"email_taken"'

code=$(api POST /api/auth/register -d "{\"username\":\"$USER_A\",\"email\":\"${USER_A}-2@example.com\",\"password\":\"$GOOD_PASSWORD\"}")
check 'duplicate username → 409' "$([[ "$code" == 409 ]] && echo 0 || echo 1)"
json_has 'duplicate username code is username_taken' '"code":"username_taken"'

code=$(api POST /api/auth/register -d '{"username":"admin","email":"admin@example.com","password":"'"$GOOD_PASSWORD"'"}')
check 'reserved username → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'reserved username code is username_reserved' '"code":"username_reserved"'

code=$(api POST /api/auth/register -d "{\"username\":\"${USER_A}-w\",\"email\":\"${USER_A}-w@example.com\",\"password\":\"short-on\"}")
check 'weak password (11 chars) → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'weak password code is password_too_weak' '"code":"password_too_weak"'

code=$(api POST /api/auth/register -d "{\"username\":\"Ab\",\"email\":\"${USER_A}-x@example.com\",\"password\":\"$GOOD_PASSWORD\"}")
check 'uppercase username → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'username shape error is validation_error' '"code":"validation_error"'

code=$(api POST /api/auth/register -d "{\"username\":\"${USER_A}-e\",\"email\":\"not-an-email\",\"password\":\"$GOOD_PASSWORD\"}")
check 'malformed email → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'email shape error is validation_error' '"code":"validation_error"'

code=$(api POST /api/auth/register -d "{\"username\":\"${USER_A}-m\"}")
check 'missing fields → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'missing field error is validation_error' '"code":"validation_error"'

code=$(api POST /api/auth/register -d '{not-json')
check 'malformed JSON body → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'malformed JSON error is validation_error' '"code":"validation_error"'

# ============================================================================
printf '\n== 2. verification: gating + single-use consume ==\n'
# ============================================================================
code=$(api POST /api/auth/login -d "{\"username\":\"$USER_A\",\"password\":\"$GOOD_PASSWORD\"}")
check 'login while unverified → 403 (FR-1.1.1 gating)' "$([[ "$code" == 403 ]] && echo 0 || echo 1)"
json_has 'unverified login code is email_unverified' '"code":"email_unverified"'

VERIFY_MAIL_LINE=$(grep 'verify-link' "$SERVER_LOG" | tail -1)
VERIFY_TOKEN=$(grep -o 'token=[0-9a-f]*' <<<"$VERIFY_MAIL_LINE" | cut -d= -f2)
if [[ -n "$VERIFY_TOKEN" ]]; then
  ok "verify token parsed from the MAIL_TRANSPORT=log capture"
else
  fail 'no verify-link found in the server log'
fi
# The mailed link IS the SPA landing route (a browser click lands on
# VerifyLandingView, which consumes the token via the API endpoint
# below). The line carries a live token — failure messages name the
# shape, never dump it.
if [[ "$VERIFY_MAIL_LINE" == *"verify-link: $BASE/#/verify?token="* ]]; then
  ok 'verify mail link points at the SPA landing route (#/verify?token=)'
else
  fail 'verify mail link is not the #/verify?token= landing route'
fi

expect_curl 'GET verify with the logged token → 200' 200 \
  "$BASE/api/auth/verify?token=$VERIFY_TOKEN"
json_has 'verify success message (mock shape)' '"ok":true'

code=$(api GET "/api/auth/verify?token=$VERIFY_TOKEN")
check 'verify token reuse → 400 (single use)' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'reuse code is verification_token_invalid' '"code":"verification_token_invalid"'

code=$(api GET '/api/auth/verify?token=deadbeef')
check 'verify unknown token → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'unknown token code is verification_token_invalid' '"code":"verification_token_invalid"'

# ============================================================================
printf '\n== 3. login → me → logout happy path ==\n'
# ============================================================================
rm -f "$JAR"
code=$(api POST /api/auth/login -c "$JAR" -d "{\"username\":\"$USER_A\",\"password\":\"$GOOD_PASSWORD\"}")
check 'login verified user → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'login returns the account' '"username":"'"$USER_A"'"'
if grep -qi 'HttpOnly' "$HEADERS" && grep -qi 'SameSite=Lax' "$HEADERS"; then
  ok 'session cookie is HttpOnly + SameSite=Lax (02 Q6)'
else
  fail "cookie flags missing: $(grep -i 'set-cookie' "$HEADERS")"
fi
if grep -qi 'Max-Age=7200' "$HEADERS"; then
  ok 'default session Max-Age = SESSION_LIFETIME_MINUTES*60'
else
  fail "expected Max-Age=7200 in: $(grep -i 'set-cookie' "$HEADERS")"
fi
if grep -qi 'Secure' "$HEADERS"; then
  fail 'Secure flag must NOT appear on plain-http dev'
else
  ok 'no Secure flag on plain http (SESSION_COOKIE_SECURE=0)'
fi

expect_curl 'GET me with session → 200' 200 "$BASE/api/auth/me" -b "$JAR"
json_has 'me returns verified timestamp' '"emailVerifiedAt":"[0-9]\{4\}-'
json_has 'me returns settings' '"allowTefDownload":true'

expect_curl 'POST logout → 200' 200 "$BASE/api/auth/logout" -b "$JAR" -X POST
json_has 'logout ok payload' '"ok":true'
if grep -qi 'Max-Age=0' "$HEADERS"; then
  ok 'logout clears the cookie (Max-Age=0)'
else
  fail "no Max-Age=0 in: $(grep -i 'set-cookie' "$HEADERS")"
fi

expect_curl 'GET me after logout → 401 (revoked)' 401 "$BASE/api/auth/me" -b "$JAR"
json_has 'revoked-session code is unauthenticated' '"code":"unauthenticated"'
expect_curl 'GET me without cookie → 401' 401 "$BASE/api/auth/me"

# ============================================================================
printf '\n== 4. anti-enumeration: identical responses (02) ==\n'
# ============================================================================
# Unregistered email:
api POST /api/auth/resend-verification -d '{"email":"nobody-here@example.com"}' >/dev/null
RESP_UNREGISTERED=$(cat "$BODY")
# Already-verified account:
api POST /api/auth/resend-verification -d "{\"email\":\"$EMAIL_A\"}" >/dev/null
RESP_VERIFIED=$(cat "$BODY")

if [[ "$RESP_UNREGISTERED" == "$RESP_VERIFIED" ]]; then
  ok 'resend: unregistered vs verified → byte-identical response'
else
  fail "resend responses differ: [$RESP_UNREGISTERED] vs [$RESP_VERIFIED]"
fi
json_has 'resend generic message (mock shape)' 'verification link has been sent'

# Pending-verification account: identical response AND a send happens.
code=$(api POST /api/auth/register -d "{\"username\":\"$USER_B\",\"email\":\"$EMAIL_B\",\"password\":\"$GOOD_PASSWORD\"}")
check 'register user B → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
MAIL_LINES_BEFORE=$(grep -c 'verify-link' "$SERVER_LOG")
api POST /api/auth/resend-verification -d "{\"email\":\"$EMAIL_B\"}" >/dev/null
RESP_PENDING=$(cat "$BODY")
MAIL_LINES_AFTER=$(grep -c 'verify-link' "$SERVER_LOG")

if [[ "$RESP_PENDING" == "$RESP_UNREGISTERED" ]]; then
  ok 'resend: pending account → identical response'
else
  fail "pending response differs: [$RESP_PENDING]"
fi
if [[ "$MAIL_LINES_AFTER" -gt "$MAIL_LINES_BEFORE" ]]; then
  ok 'resend: pending account DID trigger a send (log grew)'
else
  fail 'resend: pending account produced no new verify-link log line'
fi

# User B must be VERIFIED before the reset/login sections below (login
# is gated on verification, FR-1.1.1) — consume the re-sent token, the
# most recent verify-link in the capture.
B_VERIFY_TOKEN=$(grep 'verify-link' "$SERVER_LOG" | tail -1 | grep -o 'token=[0-9a-f]*' | cut -d= -f2)
code=$(api GET "/api/auth/verify?token=$B_VERIFY_TOKEN")
check 'verify user B (via the re-sent token) → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 5. password reset: request → confirm → new password ==\n'
# ============================================================================
api POST /api/auth/password-reset -d '{"email":"ghost-reset@example.com"}' >/dev/null
RESP_RESET_GHOST=$(cat "$BODY")
api POST /api/auth/password-reset -d "{\"email\":\"$EMAIL_B\"}" >/dev/null
RESP_RESET_REAL=$(cat "$BODY")

if [[ "$RESP_RESET_GHOST" == "$RESP_RESET_REAL" ]]; then
  ok 'reset request: unknown vs known email → byte-identical response'
else
  fail "reset responses differ: [$RESP_RESET_GHOST] vs [$RESP_RESET_REAL]"
fi
json_has 'reset generic message (mock shape)' 'password reset link has been sent'

RESET_MAIL_LINE=$(grep 'reset-link' "$SERVER_LOG" | tail -1)
RESET_TOKEN=$(grep -o 'token=[0-9a-f]*' <<<"$RESET_MAIL_LINE" | cut -d= -f2)
if [[ -n "$RESET_TOKEN" ]]; then
  ok "reset token parsed from the log capture"
else
  fail 'no reset-link found in the server log'
fi
if [[ "$RESET_MAIL_LINE" == *"reset-link: $BASE/#/reset?token="* ]]; then
  ok 'reset mail link points at the SPA landing route (#/reset?token=)'
else
  fail 'reset mail link is not the #/reset?token= landing route'
fi

code=$(api POST /api/auth/password-reset/confirm -d "{\"token\":\"$RESET_TOKEN\",\"newPassword\":\"tiny\"}")
check 'confirm with weak password → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'weak reset password code is password_too_weak' '"code":"password_too_weak"'

code=$(api POST /api/auth/password-reset/confirm -d "{\"token\":\"$RESET_TOKEN\",\"newPassword\":\"new-correct-horse-battery\"}")
check 'confirm with strong password → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"

code=$(api POST /api/auth/password-reset/confirm -d "{\"token\":\"$RESET_TOKEN\",\"newPassword\":\"another-valid-password\"}")
check 'reset token reuse → 400 (single use)' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'reuse code is reset_token_invalid' '"code":"reset_token_invalid"'

code=$(api POST /api/auth/login -d "{\"username\":\"$USER_B\",\"password\":\"$GOOD_PASSWORD\"}")
check 'login with OLD password → 401' "$([[ "$code" == 401 ]] && echo 0 || echo 1)"
json_has 'old-password code is invalid_credentials' '"code":"invalid_credentials"'

code=$(api POST /api/auth/login -d "{\"username\":\"$USER_B\",\"password\":\"new-correct-horse-battery\"}")
check 'login with NEW password → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"

# Session revocation on reset (hygiene decision beyond the mock):
B_JAR="$WORKDIR/jar-b.txt"
rm -f "$B_JAR"
api POST /api/auth/login -c "$B_JAR" \
  -d "{\"username\":\"$USER_B\",\"password\":\"new-correct-horse-battery\"}" >/dev/null
api POST /api/auth/password-reset -d "{\"email\":\"$EMAIL_B\"}" >/dev/null
RESET_TOKEN2=$(grep 'reset-link' "$SERVER_LOG" | tail -1 | grep -o 'token=[0-9a-f]*' | cut -d= -f2)
api POST /api/auth/password-reset/confirm \
  -d "{\"token\":\"$RESET_TOKEN2\",\"newPassword\":\"third-correct-horse-battery\"}" >/dev/null
expect_curl 'me with pre-reset session after confirm → 401 (revoked)' 401 \
  "$BASE/api/auth/me" -b "$B_JAR"

# ============================================================================
printf '\n== 6. password-change ==\n'
# ============================================================================
A_JAR="$WORKDIR/jar-a.txt"
rm -f "$A_JAR"
api POST /api/auth/login -c "$A_JAR" -d "{\"username\":\"$USER_A\",\"password\":\"$GOOD_PASSWORD\"}" >/dev/null
OLD_COOKIE_A=$(grep -i 'set-cookie' "$HEADERS" | head -1)

code=$(api POST /api/auth/password-change -b "$A_JAR" \
  -d "{\"currentPassword\":\"wrong-password-here\",\"newPassword\":\"brand-new-password-value\"}")
check 'password-change wrong current → 401' "$([[ "$code" == 401 ]] && echo 0 || echo 1)"
json_has 'wrong-current code is invalid_credentials (pinned 401)' '"code":"invalid_credentials"'

code=$(api POST /api/auth/password-change -c "$A_JAR" -b "$A_JAR" \
  -d "{\"currentPassword\":\"$GOOD_PASSWORD\",\"newPassword\":\"brand-new-password-value\"}")
check 'password-change correct → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
NEW_COOKIE_A=$(grep -i 'set-cookie' "$HEADERS" | head -1)
if [[ -n "$NEW_COOKIE_A" && "$NEW_COOKIE_A" != "$OLD_COOKIE_A" ]]; then
  ok 'password-change regenerates the session id (02 Q6)'
else
  fail "session not regenerated: old=[$OLD_COOKIE_A] new=[$NEW_COOKIE_A]"
fi

code=$(api POST /api/auth/login -d "{\"username\":\"$USER_A\",\"password\":\"brand-new-password-value\"}")
check 'login with changed password → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 7. session-fixation hygiene (02 Q6) ==\n'
# ============================================================================
J1="$WORKDIR/j1.txt"; J2="$WORKDIR/j2.txt"
rm -f "$J1" "$J2"
api POST /api/auth/login -c "$J1" -d "{\"username\":\"$USER_A\",\"password\":\"brand-new-password-value\"}" >/dev/null
COOKIE_1=$(grep -i 'set-cookie' "$HEADERS" | head -1)
api POST /api/auth/login -c "$J2" -d "{\"username\":\"$USER_A\",\"password\":\"brand-new-password-value\"}" >/dev/null
COOKIE_2=$(grep -i 'set-cookie' "$HEADERS" | head -1)
if [[ -n "$COOKIE_1" && -n "$COOKIE_2" && "$COOKIE_1" != "$COOKIE_2" ]]; then
  ok 'login always issues a fresh session id'
else
  fail "login cookies identical: [$COOKIE_1]"
fi

# Verify-time regeneration: user C is unverified; give the browser a
# session directly in the DB (the only real way one exists at verify
# time), then consume the verify token WITH that cookie.
code=$(api POST /api/auth/register -d "{\"username\":\"$USER_C\",\"email\":\"$EMAIL_C\",\"password\":\"$GOOD_PASSWORD\"}")
check 'register user C → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
C_RAW_SESSION=$(db_php '
  $users = new StringTab\Server\UserService($db);
  $user = $users->findByEmail($argv[1]);
  $store = new StringTab\Server\SessionStore($db, $config);
  echo $store->create($user["id"], false);
' "$EMAIL_C")
if [[ -n "$C_RAW_SESSION" ]]; then
  ok 'pre-verification session created directly in the DB'
else
  fail 'could not create a DB session for user C'
fi

C_VERIFY_TOKEN=$(grep 'verify-link' "$SERVER_LOG" | tail -1 | grep -o 'token=[0-9a-f]*' | cut -d= -f2)
code=$(api GET "/api/auth/verify?token=$C_VERIFY_TOKEN" \
  -H "Cookie: stringtab_session=$C_RAW_SESSION")
check 'verify with a session cookie → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
NEW_C_COOKIE=$(grep -i 'set-cookie' "$HEADERS" | head -1)
if [[ "$NEW_C_COOKIE" == *"stringtab_session="* && "$NEW_C_COOKIE" != *"stringtab_session=$C_RAW_SESSION"* ]]; then
  ok 'verify regenerates the session id on privilege change (02 Q6)'
else
  fail "verify did not rotate the session: [$NEW_C_COOKIE]"
fi
STALE_COUNT=$(db_php '
  $statement = $db->prepare("SELECT COUNT(*) FROM sessions WHERE id = :hash");
  $statement->execute(["hash" => hash("sha256", $argv[1])]);
  echo $statement->fetchColumn();
' "$C_RAW_SESSION")
if [[ "$STALE_COUNT" == "0" ]]; then
  ok 'old session row is gone after regeneration'
else
  fail "stale session row survived ($STALE_COUNT)"
fi

# ============================================================================
printf '\n== 8. remember-me lifetime ==\n'
# ============================================================================
rm -f "$JAR"
code=$(api POST /api/auth/login -c "$JAR" -d "{\"username\":\"$USER_A\",\"password\":\"brand-new-password-value\",\"rememberMe\":true}")
check 'remember-me login → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
if grep -qi 'Max-Age=2592000' "$HEADERS"; then
  ok 'remember-me Max-Age = 30 days (2592000s)'
else
  fail "expected Max-Age=2592000 in: $(grep -i 'set-cookie' "$HEADERS")"
fi

REMEMBER_JAR="$WORKDIR/jar-remember.txt"
cp "$JAR" "$REMEMBER_JAR"
EXPIRES_BEFORE=$(db_php '
  $users = new StringTab\Server\UserService($db);
  $user = $users->findByEmail($argv[1]);
  $statement = $db->prepare(
    "SELECT s.expires_at FROM sessions s WHERE s.user_id = :uid ORDER BY s.created_at DESC LIMIT 1"
  );
  $statement->execute(["uid" => $user["id"]]);
  echo $statement->fetchColumn();
' "$EMAIL_A")
# Sliding read: a remember-me session extends on every read (02).
api GET /api/auth/me -b "$REMEMBER_JAR" >/dev/null
EXPIRES_AFTER=$(db_php '
  $users = new StringTab\Server\UserService($db);
  $user = $users->findByEmail($argv[1]);
  $statement = $db->prepare(
    "SELECT s.expires_at FROM sessions s WHERE s.user_id = :uid ORDER BY s.created_at DESC LIMIT 1"
  );
  $statement->execute(["uid" => $user["id"]]);
  echo $statement->fetchColumn();
' "$EMAIL_A")
if [[ "$EXPIRES_AFTER" > "$EXPIRES_BEFORE" ]]; then
  ok "remember-me slides forward on read ($EXPIRES_BEFORE → $EXPIRES_AFTER)"
else
  fail "remember-me did not slide: [$EXPIRES_BEFORE] → [$EXPIRES_AFTER]"
fi
# Lifetime sanity: expiry ≈ now + 30d (±60s slack).
EXPIRY_EPOCH=$(db_php '
  echo strtotime($argv[1] . " UTC");
' "$EXPIRES_AFTER")
NOW_EPOCH=$(date +%s)
DELTA=$((EXPIRY_EPOCH - NOW_EPOCH))
if [[ "$DELTA" -ge $((30 * 86400 - 120)) && "$DELTA" -le $((30 * 86400 + 120)) ]]; then
  ok "remember-me expiry ≈ +30d (${DELTA}s)"
else
  fail "remember-me expiry off: ${DELTA}s from now"
fi

# ============================================================================
printf '\n== 9. session survives a server restart ==\n'
# ============================================================================
rm -f "$JAR"
api POST /api/auth/login -c "$JAR" -d "{\"username\":\"$USER_A\",\"password\":\"brand-new-password-value\"}" >/dev/null
expect_curl 'me before restart → 200' 200 "$BASE/api/auth/me" -b "$JAR"

stop_server "$SERVER_PID" "$PORT"
wait "$SERVER_PID" 2>/dev/null
sleep 0.3
# boot_server() re-applies the env (limit/transport/APP_URL) — a bare
# php -S here would silently drop back to the 10/min default and the
# shared per-IP bucket could 429 the restart proof.
boot_server "$SERVER_LOG" 1000
if [[ -n "$SERVER_PID" ]]; then
  ok "server restarted on the same port (pid $SERVER_PID)"
  expect_curl 'me before restart cookie reused → 200 (MySQL-backed session)' 200 "$BASE/api/auth/me" -b "$JAR"
  json_has 'identity intact after restart' '"username":"'"$USER_A"'"'
else
  fail 'server did not restart'
fi

# ============================================================================
printf '\n== 10. rate limiter engages (dedicated low-limit instance) ==\n'
# ============================================================================
# Same DB → same bucket key (scope|IP) for both instances. Clear the
# bucket so this section counts from zero, then boot server B with a
# limit of 3/min.
db_php '$db->exec("DELETE FROM rate_limits");' >/dev/null
PORT_B=$(find_free_port) || PORT_B=""
if [[ -z "$PORT_B" ]]; then
  fail 'free-port lookup for the rate-limit instance'
else
  BASE_B="http://127.0.0.1:$PORT_B"
  AUTH_RATE_LIMIT_PER_MIN=3 \
  MAIL_TRANSPORT=log \
  php -S "127.0.0.1:$PORT_B" src/server/public/router.php >"$SERVER_B_LOG" 2>&1 &
  SERVER_B_PID=$!
  # NOTE: boot_server() exports APP_URL from $PORT — server B reuses
  # the same env but a different port; links are irrelevant here.
  for _ in $(seq 1 25); do
    curl -s -o /dev/null --max-time 1 "$BASE_B/api/health" && break
    sleep 0.2
  done

  printf '  rate-limit evidence: AUTH_RATE_LIMIT_PER_MIN=3, repeated failed logins:\n'
  STATUS_SEQUENCE=()
  for i in 1 2 3 4 5; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
      -X POST -H 'Content-Type: application/json' \
      -d '{"username":"nobody","password":"definitely-wrong"}' \
      "$BASE_B/api/auth/login")
    STATUS_SEQUENCE+=("$code")
  done
  printf '  status sequence: %s\n' "${STATUS_SEQUENCE[*]}"
  if [[ "${STATUS_SEQUENCE[0]}" == 401 && "${STATUS_SEQUENCE[2]}" == 401 \
        && "${STATUS_SEQUENCE[3]}" == 429 && "${STATUS_SEQUENCE[4]}" == 429 ]]; then
    ok 'failed logins: 401×3 then 429×2 (limit 3/min per IP)'
  else
    fail "rate-limit sequence wrong: ${STATUS_SEQUENCE[*]}"
  fi

  code=$(curl -s -o "$BODY" -D "$HEADERS" -w '%{http_code}' --max-time 5 \
    -X POST -H 'Content-Type: application/json' \
    -d '{"username":"nobody","password":"definitely-wrong"}' \
    "$BASE_B/api/auth/login")
  if grep -qi 'Retry-After' "$HEADERS"; then
    ok "429 carries Retry-After: $(grep -i 'retry-after' "$HEADERS" | tr -d '\r')"
  else
    fail '429 response missing Retry-After (02 error contract)'
  fi
  json_has '429 code is rate_limited' '"code":"rate_limited"'

  # GET /api/auth/me is outside the limiter's scope (02 Q7) — even with
  # the bucket blown, it answers on its own terms (401, not 429):
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$BASE_B/api/auth/me")
  if [[ "$code" == 401 ]]; then
    ok 'GET /api/auth/me is NOT rate-limited (401, not 429, on a blown bucket)'
  else
    fail "me on blown bucket answered $code (expected 401)"
  fi

  stop_server "$SERVER_B_PID" "$PORT_B"
  wait "$SERVER_B_PID" 2>/dev/null
  SERVER_B_PID=""
fi

# ============================================================================
printf '\n== 11. CSRF Origin check (02 §Backend) ==\n'
# ============================================================================
code=$(curl -s -o "$BODY" -w '%{http_code}' --max-time 5 \
  -X POST -H 'Content-Type: application/json' -H 'Origin: http://evil.example' \
  -d '{"username":"x","password":"y"}' "$BASE/api/auth/login")
check 'foreign Origin on non-GET → 403' "$([[ "$code" == 403 ]] && echo 0 || echo 1)"
json_has 'CSRF failure code is forbidden' '"code":"forbidden"'

code=$(curl -s -o "$BODY" -w '%{http_code}' --max-time 5 \
  -X POST -H 'Content-Type: application/json' -H "Origin: $BASE" \
  -d "{\"username\":\"$USER_A\",\"password\":\"brand-new-password-value\"}" \
  "$BASE/api/auth/login")
check 'same-origin Origin passes (200, not 403)' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"

code=$(curl -s -o "$BODY" -w '%{http_code}' --max-time 5 \
  -X POST -H 'Content-Type: application/json' \
  -d "{\"username\":\"$USER_A\",\"password\":\"brand-new-password-value\"}" \
  "$BASE/api/auth/login")
check 'missing Origin passes (non-browser clients)' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"

# GET /api/auth/verify is exempt from the Origin check (email-link
# navigation carries no Origin — 02). The token here is long dead; the
# point is that we get 400 verification_token_invalid, NOT 403.
code=$(curl -s -o "$BODY" -w '%{http_code}' --max-time 5 \
  -H 'Origin: http://evil.example' "$BASE/api/auth/verify?token=whatever")
if [[ "$code" == 400 ]]; then
  ok 'GET verify is Origin-check exempt (reaches token validation)'
else
  fail "verify with foreign Origin answered $code (expected 400)"
fi

# ============================================================================
printf '\n== 12. login timing oracle (P2.2 review item 1) ==\n'
# ============================================================================
# Pre-fix: a null-user login skipped password_verify entirely — a ~20x
# timing gap leaking username AND email existence. The fix verifies
# against a fixed dummy hash, so both paths cost the same bcrypt time.
#
# Timing tests are flaky by nature, hence the methodology (reported):
# enough samples (15/path), MEDIANS (robust to scheduler noise), a
# generous ratio bound (3x — pre-fix was ~20x, post-fix hovers near
# 1), and a floor check proving bcrypt actually ran on the real path.
TIMING_SAMPLES=15
db_php '$db->exec("DELETE FROM rate_limits");' >/dev/null
GHOST_USER="authtest-${RUN_ID}-ghost"   # never registered

sample_logins() { # sample_logins <outfile> <identifier>
  : > "$1"
  for _ in $(seq 1 "$TIMING_SAMPLES"); do
    curl -s -o /dev/null -w '%{time_total}\n' --max-time 10 \
      -X POST -H 'Content-Type: application/json' \
      -d "{\"username\":\"$2\",\"password\":\"wrong-password-xyz\"}" \
      "$BASE/api/auth/login" >> "$1"
  done
}
median_seconds() {
  sort -n "$1" | awk '{a[NR]=$1} END {print (NR%2) ? a[(NR+1)/2] : (a[NR/2]+a[NR/2+1])/2}'
}
sample_logins "$WORKDIR/timing-ghost.txt" "$GHOST_USER"
sample_logins "$WORKDIR/timing-real.txt" "$USER_A"
GHOST_MED=$(median_seconds "$WORKDIR/timing-ghost.txt")
REAL_MED=$(median_seconds "$WORKDIR/timing-real.txt")
RATIO=$(php -r 'echo round(max($argv[1], $argv[2]) / max(min($argv[1], $argv[2]), 0.0001), 2);' "$GHOST_MED" "$REAL_MED")
printf '  medians: ghost=%ss real=%ss ratio=%sx (n=%d each)\n' \
  "$GHOST_MED" "$REAL_MED" "$RATIO" "$TIMING_SAMPLES"
check 'timing: ghost vs real-user median ratio < 3x (no existence oracle)' \
  "$(php -r "exit($RATIO < 3.0 ? 0 : 1);")"
check 'timing: real-user path spends real bcrypt time (> 15ms median)' \
  "$(php -r "exit($REAL_MED > 0.015 ? 0 : 1);")"

# ============================================================================
printf '\n== 13. column-width bounds: no VARCHAR overflow → 500 (P2.2 review item 2) ==\n'
# ============================================================================
# Pre-fix: email >255 / displayName >64 reached the INSERT as SQLSTATE
# 22001 → 500 internal_error. Validation now bounds them → 400.
# Fixture usernames are DEDICATED short names (authtest-<runid>-w/-n/-bd,
# ≤32 chars even with a 7-digit PID in RUN_ID; -bd NOT -b, that one is
# USER_B mid-run) and every assertion names the message text — a
# username-shape slip must not pass vacuously on the shared
# validation_error code.
EMAIL_256=$(php -r 'echo str_repeat("a", 244) . "@example.com";')
code=$(api POST /api/auth/register -d "{\"username\":\"authtest-${RUN_ID}-w\",\"email\":\"$EMAIL_256\",\"password\":\"$GOOD_PASSWORD\"}")
check 'email 256 chars → 400 (not 500)' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'email width error is validation_error' '"code":"validation_error"'
json_has 'email width message names the bound' 'email must be at most 255 characters'

NAME_65=$(php -r 'echo str_repeat("d", 65);')
code=$(api POST /api/auth/register -d "{\"username\":\"authtest-${RUN_ID}-n\",\"email\":\"authtest-${RUN_ID}-n@example.com\",\"password\":\"$GOOD_PASSWORD\",\"displayName\":\"$NAME_65\"}")
check 'displayName 65 chars → 400 (not 500)' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'displayName width error is validation_error' '"code":"validation_error"'
json_has 'displayName width message names the bound' 'display name must be at most 64 characters'

# Boundary-exact: both fields AT the column width register fine (the
# bound is inclusive). The runid keeps the 255-char email unique across
# suite re-runs against the persistent DB.
EMAIL_255=$(php -r 'echo str_pad($argv[1] . "-email", 243, "x") . "@example.com";' "$RUN_ID")
NAME_64=$(php -r 'echo str_repeat("d", 64);')
code=$(api POST /api/auth/register -d "{\"username\":\"authtest-${RUN_ID}-bd\",\"email\":\"$EMAIL_255\",\"password\":\"$GOOD_PASSWORD\",\"displayName\":\"$NAME_64\"}")
check 'boundary-exact email(255)+displayName(64) → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
json_has 'boundary registration keeps the exact 64-char displayName' "\"displayName\":\"$NAME_64\""

# ============================================================================
printf '\n== 14. route anchor: trailing newline must not match (P2.2 review item 4) ==\n'
# ============================================================================
# Pre-fix: PHP's '$' matched BEFORE a trailing newline, so
# POST /api/auth/register%0a reached the register handler. The router
# now compiles with /D. (--path-as-is: curl must not normalize.)
code=$(curl -s -o "$BODY" -w '%{http_code}' --max-time 5 --path-as-is \
  -X POST -H 'Content-Type: application/json' -d '{"username":"x"}' \
  "$BASE/api/auth/register%0a")
check 'POST /api/auth/register%0a → 404 (newline does not match)' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"
json_has 'the %0a path answers the not_found envelope' '"code":"not_found"'

code=$(curl -s -o "$BODY" -w '%{http_code}' --max-time 5 --path-as-is \
  "$BASE/api/health%0a")
check 'GET /api/health%0a → 404 (pre-fix this answered 200)' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"
json_has 'health%0a stays JSON' '"code":"not_found"'

# ============================================================================
printf '\n== 15. re-login destroys the presented session (P2.2 review item 6) ==\n'
# ============================================================================
# Pre-fix: login issued a fresh session but never destroyed the
# presented one — a leaked pre-login cookie stayed valid. Wire shape is
# unchanged (200 publicAccount + Set-Cookie); the old cookie is now dead.
J3="$WORKDIR/j3.txt"; rm -f "$J3"
api POST /api/auth/login -c "$J3" -d "{\"username\":\"$USER_A\",\"password\":\"brand-new-password-value\"}" >/dev/null
OLD_COOKIE_VALUE=$(grep -i 'set-cookie' "$HEADERS" | head -1 | sed -E 's/^[^=]*=([^;]+);.*/\1/')
# Log in again WHILE presenting the old cookie:
api POST /api/auth/login -c "$J3" -b "$J3" -d "{\"username\":\"$USER_A\",\"password\":\"brand-new-password-value\"}" >/dev/null
NEW_COOKIE_VALUE=$(grep -i 'set-cookie' "$HEADERS" | head -1 | sed -E 's/^[^=]*=([^;]+);.*/\1/')
if [[ -n "$OLD_COOKIE_VALUE" && -n "$NEW_COOKIE_VALUE" && "$OLD_COOKIE_VALUE" != "$NEW_COOKIE_VALUE" ]]; then
  ok 're-login issues a fresh id different from the presented one'
else
  fail "cookie values: old=[$OLD_COOKIE_VALUE] new=[$NEW_COOKIE_VALUE]"
fi
code=$(curl -s -o "$BODY" -w '%{http_code}' --max-time 5 \
  -H "Cookie: stringtab_session=$OLD_COOKIE_VALUE" "$BASE/api/auth/me")
check 'me with pre-re-login cookie → 401 (destroyed, not shadowed)' "$([[ "$code" == 401 ]] && echo 0 || echo 1)"
json_has 'dead old session code is unauthenticated' '"code":"unauthenticated"'
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
  -H "Cookie: stringtab_session=$NEW_COOKIE_VALUE" "$BASE/api/auth/me")
check 'me with post-re-login cookie → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 16. body-size guards: gate + backstop (P2.2 review item 7) ==\n'
# ============================================================================
# php -S pre-buffers the request body per Content-Length BEFORE the
# router runs (early EOF = "Invalid request" at parse level), so the
# gate-vs-backstop precedence is pinned by the unit suite
# (declaredBodyTooLarge + the read-free fromGlobals bail). What is
# testable here — and worth testing — is the HTTP behaviour end to end:
#   a) honest oversized Content-Length (3MB > 2162688 ceiling) → 400
#      'request body too large', never a 500/hang;
#   b) oversized CHUNKED body (no Content-Length at all — the gate
#      cannot fire) → the strlen backstop catches it → same 400.
send_raw_request() { # send_raw_request <request-bytes-file> → response on stdout
  php -r '
    $port = (int) $argv[1];
    $request = file_get_contents($argv[2]);
    $sock = stream_socket_client("tcp://127.0.0.1:" . $port, $errno, $errstr, 5);
    if ($sock === false) { fwrite(STDERR, "connect failed: $errstr\n"); exit(1); }
    stream_set_timeout($sock, 3);
    fwrite($sock, $request);
    $response = "";
    while (!feof($sock)) {
      $chunk = fread($sock, 65536);
      if ($chunk === false || $chunk === "") { break; }
      $response .= $chunk;
    }
    echo $response;
  ' "$PORT" "$1"
}

# (a) honest oversized body
php -r '
  $body = "{\"username\":\"" . str_repeat("x", 3000000) . "\"}";
  file_put_contents($argv[1],
    "POST /api/auth/register HTTP/1.1\r\n"
    . "Host: x\r\nContent-Type: application/json\r\n"
    . "Content-Length: " . strlen($body) . "\r\n\r\n" . $body);
' "$WORKDIR/req-oversized.txt"
RESPONSE_A=$(send_raw_request "$WORKDIR/req-oversized.txt")
if grep -q 'HTTP/1.1 400' <<< "$RESPONSE_A" && grep -q 'request body too large' <<< "$RESPONSE_A"; then
  ok 'honest oversized body (3MB) → 400 request body too large'
else
  fail "oversized-body response unexpected: $(head -c 120 <<< "$RESPONSE_A" | tr -d '\r')"
fi

# (b) oversized chunked body — the gate is blind here (no
# CONTENT_LENGTH), so this proves the strlen backstop still holds.
php -r '
  $chunk = str_repeat("x", 65536);
  $body = "{\"username\":\"" . str_repeat("x", 3000000) . "\"}";
  $encoded = "";
  foreach (str_split($body, 65536) as $part) {
    $encoded .= sprintf("%x\r\n%s\r\n", strlen($part), $part);
  }
  $encoded .= "0\r\n\r\n";
  file_put_contents($argv[1],
    "POST /api/auth/register HTTP/1.1\r\n"
    . "Host: x\r\nContent-Type: application/json\r\n"
    . "Transfer-Encoding: chunked\r\n\r\n" . $encoded);
' "$WORKDIR/req-chunked.txt"
RESPONSE_B=$(send_raw_request "$WORKDIR/req-chunked.txt")
if grep -q 'HTTP/1.1 400' <<< "$RESPONSE_B" && grep -q 'request body too large' <<< "$RESPONSE_B"; then
  ok 'oversized CHUNKED body (no Content-Length) → 400 via the strlen backstop'
else
  fail "chunked-body response unexpected: $(head -c 120 <<< "$RESPONSE_B" | tr -d '\r')"
fi

# ============================================================================
printf '\n== mail capture hygiene ==\n'
# ============================================================================
if grep -qiE 'fatal error|uncaught' "$SERVER_LOG"; then
  fail 'server log contains a fatal/uncaught error'
  grep -iE 'fatal error|uncaught' "$SERVER_LOG" | tail -3 | sed 's/^/      /'
else
  ok 'server log free of fatals'
fi
# The capture must never leak the password hash or the raw password:
if grep -q "$GOOD_PASSWORD" "$SERVER_LOG" || grep -qi 'password_hash' "$SERVER_LOG"; then
  fail 'mail capture leaked a secret'
else
  ok 'mail capture free of secrets'
fi

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]] || exit 1