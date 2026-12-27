#!/usr/bin/env bash
# P2.5 accounts integration suite — boots the REAL PHP backend against
# the real database and exercises the /api/account* contract from
# docs/mock-server.md at HTTP level (zero deps: bash + curl + php CLI).
#
# Usage:  bash tools/server/account-tests.sh
#
# Coverage (mapped to the P2.5 backend delta):
#   1.  session gating: PUT /api/account/settings and
#       DELETE /api/account 401 without a session (unauthenticated)
#   2.  settings happy path: displayName update → 200 publicAccount
#       (new name, username untouched); allowTefDownload → 200; both
#       fields in one call → 200; theme (FR-7.3, P3.6) → 200 +
#       persistence across reads (me); settings persist across reads
#   3.  settings validation (mock pins): empty/non-string displayName
#       → 400 validation_error; non-boolean allowTefDownload → 400;
#       unknown/non-string theme → 400 (FR-7.3 value domain);
#       no fields → 400; over-long displayName → 400 (VARCHAR(64)
#       width bound — the P2.2 review item 2 family, never a 500)
#   4.  delete validation: missing/non-string password → 400
#       validation_error; wrong password → 401 invalid_credentials
#       (pinned mapping — NOT validation_error); TRIM PARITY (P2.5
#       review item 2): a password entered WITH trailing whitespace
#       verifies (register/login trim via requireString, so no stored
#       hash ends in whitespace — the raw-read DELETE used to 401
#       exactly those users)
#   5.  delete happy path: 200 {ok:true} + cleared cookie (Max-Age=0);
#       the session is revoked (me → 401 after delete); songs cascade
#       (DB proof); the username is FREED (re-register → 201, 03 SR-5)
#   6.  cross-account isolation: deleting A leaves B + B's songs
#       untouched (the cascade is per-user)
#
# Requires: php CLI, curl, configured repo .env (DB_* credentials),
# music_creator database reachable. Exits nonzero on any FAIL.
# Test users are namespaced accttest-<runid>-* and deleted on exit
# (FK cascades clean songs/slug_history/sessions).

set -u

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

WORKDIR="$(mktemp -d)"
BODY="$WORKDIR/last-body.json"
HEADERS="$WORKDIR/last-headers.txt"
JAR_A="$WORKDIR/jar-a.txt"
JAR_B="$WORKDIR/jar-b.txt"
JAR_T="$WORKDIR/jar-t.txt"
PASS=0
FAIL=0
SERVER_PID=""
PORT=""
RUN_ID="$(date +%s)-$$"
USER_A="accttest-${RUN_ID}-a"
USER_B="accttest-${RUN_ID}-b"
USER_T="accttest-${RUN_ID}-t"
PASSWORD="correct-horse-battery-staple"
TRAILING_PASSWORD="correct-horse-battery-staple "

cleanup() {
  [[ -n "$SERVER_PID" ]] && kill "$SERVER_PID" 2>/dev/null
  # Delete the run's accounts (cascades songs/slug_history/sessions)
  # and purge the rate-limiter buckets (songs-tests.sh precedent).
  php -r '
    require "src/server/bootstrap.php";
    $runId = $argv[1];
    $config = StringTab\Server\Config::fromEnvFile();
    $db = StringTab\Server\Db::connect($config);
    $statement = $db->prepare("DELETE FROM users WHERE username LIKE ?");
    $statement->execute(["accttest-" . $runId . "-%"]);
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

expect_curl() { # expect_curl <desc> <expected-status> <url> [curl args...]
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

seed_user() { # seed_user <username> <email> — verified, known password
  db_php '
    $statement = $db->prepare(
      "INSERT INTO users (id, username, email, password_hash, email_verified_at, display_name, settings, created_at)"
      . " VALUES (:id, :username, :email, :password_hash, :verified, :display, :settings, :created)"
    );
    $statement->execute([
      "id" => StringTab\Server\Uuid::v4(),
      "username" => $argv[1],
      "email" => $argv[2],
      "password_hash" => password_hash($argv[3], PASSWORD_DEFAULT),
      "verified" => StringTab\Server\Time::utcNow(),
      "display" => "Accounts Test",
      "settings" => json_encode(["allowTefDownload" => true]),
      "created" => StringTab\Server\Time::utcNow(),
    ]);
  ' "$1" "$2" "$PASSWORD"
}

login() { # login <jar> <username>
  api POST /api/auth/login -c "$1" -d "{\"username\":\"$2\",\"password\":\"$PASSWORD\"}"
}

# ============================================================================
printf '== boot ==\n'
# ============================================================================
PORT=$(find_free_port) || { echo 'free-port lookup failed'; exit 1; }
BASE="http://127.0.0.1:$PORT"
MAIL_TRANSPORT=log \
APP_URL="http://127.0.0.1:$PORT" \
php -S "127.0.0.1:$PORT" src/server/public/router.php >"$WORKDIR/server.log" 2>&1 &
SERVER_PID=$!
wait_for_health "$PORT" || { fail "server did not boot (see $WORKDIR/server.log)"; exit 1; }
ok "server booted on $BASE (pid $SERVER_PID)"

db_php '$db->exec("DELETE FROM rate_limits");' >/dev/null

seed_user "$USER_A" "${USER_A}@example.com"
seed_user "$USER_B" "${USER_B}@example.com"
code=$(login "$JAR_A" "$USER_A")
check 'seed user A logs in' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
code=$(login "$JAR_B" "$USER_B")
check 'seed user B logs in' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 1. session gating ==\n'
# ============================================================================
expect_curl 'settings without session → 401' 401 "$BASE/api/account/settings" \
  -X PUT -d '{"displayName":"Nope"}'
json_has 'gating code is unauthenticated' '"code":"unauthenticated"'
expect_curl 'delete without session → 401' 401 "$BASE/api/account" \
  -X DELETE -d "{\"password\":\"$PASSWORD\"}"

# ============================================================================
printf '\n== 2. settings happy path ==\n'
# ============================================================================
expect_curl 'PUT displayName → 200' 200 "$BASE/api/account/settings" \
  -X PUT -b "$JAR_A" -d '{"displayName":"Jane Q."}'
json_has 'response carries the new display name' '"displayName":"Jane Q."'
json_has 'username is untouched' "\"username\":\"$USER_A\""
json_has 'email is untouched' "\"email\":\"${USER_A}@example.com\""

expect_curl 'PUT allowTefDownload → 200' 200 "$BASE/api/account/settings" \
  -X PUT -b "$JAR_A" -d '{"allowTefDownload":false}'
json_has 'allowTefDownload flipped' '"allowTefDownload":false'
json_has 'displayName kept from the previous call' '"displayName":"Jane Q."'

expect_curl 'PUT both fields in one call → 200' 200 "$BASE/api/account/settings" \
  -X PUT -b "$JAR_A" -d '{"displayName":"J. Doe","allowTefDownload":true}'
json_has 'both fields landed' '"displayName":"J. Doe"'
json_has 'and the setting too' '"allowTefDownload":true'

# FR-7.3 (P3.6): theme joins the settings field set (02 §Backend).
expect_curl 'PUT theme light → 200' 200 "$BASE/api/account/settings" \
  -X PUT -b "$JAR_A" -d '{"theme":"light"}'
json_has 'theme flipped to light' '"theme":"light"'
json_has 'displayName kept across the theme call' '"displayName":"J. Doe"'

expect_curl 'me reflects the persisted theme' 200 "$BASE/api/auth/me" -b "$JAR_A"
json_has 'me carries the light theme' '"theme":"light"'

expect_curl 'PUT theme dark → 200 (round-trip)' 200 "$BASE/api/account/settings" \
  -X PUT -b "$JAR_A" -d '{"theme":"dark"}'
json_has 'theme flipped back to dark' '"theme":"dark"'

expect_curl 'me reflects the persisted settings' 200 "$BASE/api/auth/me" -b "$JAR_A"
json_has 'me carries the updated display name' '"displayName":"J. Doe"'

# ============================================================================
printf '\n== 3. settings validation (mock pins) ==\n'
# ============================================================================
code=$(api PUT /api/account/settings -b "$JAR_A" -d '{"displayName":"   "}')
check 'blank displayName → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'blank code is validation_error' '"code":"validation_error"'

code=$(api PUT /api/account/settings -b "$JAR_A" -d '{"displayName":42}')
check 'non-string displayName → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"

code=$(api PUT /api/account/settings -b "$JAR_A" -d '{"allowTefDownload":"yes"}')
check 'non-boolean allowTefDownload → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"

code=$(api PUT /api/account/settings -b "$JAR_A" -d '{}')
check 'no fields → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'no-fields message names the field set' 'displayName, allowTefDownload and/or theme'

# FR-7.3 (P3.6): the theme value domain is the FR's dark/light pair.
code=$(api PUT /api/account/settings -b "$JAR_A" -d '{"theme":"sepia"}')
check 'unknown theme → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'theme message is validation_error' '"code":"validation_error"'

code=$(api PUT /api/account/settings -b "$JAR_A" -d '{"theme":42}')
check 'non-string theme → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"

LONG_NAME=$(php -r 'echo str_repeat("x", 65);')
code=$(api PUT /api/account/settings -b "$JAR_A" -d "{\"displayName\":\"$LONG_NAME\"}")
check 'over-long displayName → 400 (width bound, never 500)' \
  "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'width message is validation_error' '"code":"validation_error"'

# The row is untouched by the failed calls:
expect_curl 'settings survive the validation attempts' 200 "$BASE/api/auth/me" -b "$JAR_A"
json_has 'display name still J. Doe' '"displayName":"J. Doe"'

# ============================================================================
printf '\n== 4. delete validation ==\n'
# ============================================================================
code=$(api DELETE /api/account -b "$JAR_A" -d '{}')
check 'delete without password → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'missing-password message cites FR-1.1.3' '05 FR-1.1.3'

code=$(api DELETE /api/account -b "$JAR_A" -d '{"password":"wrong-password-here"}')
check 'wrong password → 401 (pinned mapping)' "$([[ "$code" == 401 ]] && echo 0 || echo 1)"
json_has 'wrong-password code is invalid_credentials' '"code":"invalid_credentials"'
json_has 'wrong-password message' 'current password is incorrect'

# ============================================================================
printf '\n== 4b. delete trim parity (P2.5 review item 2) ==\n'
# ============================================================================
# register/login/password-change ALL trim via requireString, so NO
# stored hash can correspond to a password with leading/trailing
# whitespace — a user who registered WITH a trailing space has the
# TRIMMED password's hash stored (seed_user hashes its argument raw,
# so seeding with the trimmed value reproduces that row state).
# DELETE used to read body.password RAW: such a user could log in
# but never delete. The trimmed read makes delete accept exactly
# what login accepts. (The mock still verifies raw — reported
# divergence; reachable only for this same trailing-space registrant,
# since the mock trims at register too.)
seed_user "$USER_T" "${USER_T}@example.com" "correct-horse-battery-staple"

code=$(api POST /api/auth/login -c "$JAR_T" \
  -d "{\"username\":\"$USER_T\",\"password\":\"${TRAILING_PASSWORD}\"}")
check 'trailing-space login → 200 (login trims via requireString)' \
  "$([[ "$code" == 200 ]] && echo 0 || echo 1)"

code=$(api DELETE /api/account -b "$JAR_T" -d "{\"password\":\"wrong-password-here \"}")
check 'wrong password + trailing space still → 401 (trim is not amnesty)' \
  "$([[ "$code" == 401 ]] && echo 0 || echo 1)"

code=$(api DELETE /api/account -b "$JAR_T" -d "{\"password\":\"${TRAILING_PASSWORD}\"}")
check 'trailing-space delete → 200 (the trimmed read — raw used 401)' \
  "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'trim-parity delete ok payload' '"ok":true'

# ============================================================================
printf '\n== 5. delete happy path (cascade + username release) ==\n'
# ============================================================================
# A song for the cascade proof (created through the real API):
SONG_ID=$(php -r 'require "src/server/bootstrap.php"; echo StringTab\Server\Uuid::v4();')
expect_curl 'A creates a song' 201 "$BASE/api/songs" \
  -X POST -b "$JAR_A" -d "{\"id\":\"$SONG_ID\",\"title\":\"Doomed Tab\",\"document\":{}}"

USER_A_ID=$(db_php '
  $statement = $db->prepare("SELECT id FROM users WHERE username = ?");
  $statement->execute([$argv[1]]);
  echo $statement->fetch()["id"];
' "$USER_A")

expect_curl 'DELETE /api/account → 200' 200 "$BASE/api/account" \
  -X DELETE -b "$JAR_A" -d "{\"password\":\"$PASSWORD\"}"
json_has 'delete ok payload' '"ok":true'
if grep -qi 'Max-Age=0' "$HEADERS"; then
  ok 'delete clears the session cookie (mock parity)'
else
  fail "expected Max-Age=0 in: $(grep -i 'set-cookie' "$HEADERS")"
fi

expect_curl 'me with the deleted session → 401 (revoked)' 401 \
  "$BASE/api/auth/me" -b "$JAR_A"

SONG_ROWS=$(db_php '
  $statement = $db->prepare("SELECT COUNT(*) AS n FROM songs WHERE user_id = ?");
  $statement->execute([$argv[1]]);
  echo $statement->fetch()["n"];
' "$USER_A_ID")
check 'songs cascaded with the account' "$([[ "$SONG_ROWS" == 0 ]] && echo 0 || echo 1)"

USER_ROWS=$(db_php '
  $statement = $db->prepare("SELECT COUNT(*) AS n FROM users WHERE id = ?");
  $statement->execute([$argv[1]]);
  echo $statement->fetch()["n"];
' "$USER_A_ID")
check 'the users row is gone' "$([[ "$USER_ROWS" == 0 ]] && echo 0 || echo 1)"

# 03 SR-5: deletion frees the username — re-registering it succeeds.
code=$(api POST /api/auth/register \
  -d "{\"username\":\"$USER_A\",\"email\":\"${USER_A}-reborn@example.com\",\"password\":\"$PASSWORD\"}")
check 'username freed: re-register → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 6. cross-account isolation ==\n'
# ============================================================================
expect_curl 'B still has a live session' 200 "$BASE/api/auth/me" -b "$JAR_B"
json_has 'B identity intact' "\"username\":\"$USER_B\""
B_SONG_ID=$(php -r 'require "src/server/bootstrap.php"; echo StringTab\Server\Uuid::v4();')
expect_curl 'B creates a song' 201 "$BASE/api/songs" \
  -X POST -b "$JAR_B" -d "{\"id\":\"$B_SONG_ID\",\"title\":\"Survivor\",\"document\":{}}"
expect_curl 'B song readable after A was deleted' 200 \
  "$BASE/api/songs/$B_SONG_ID" -b "$JAR_B"
expect_curl 'B settings still writable' 200 "$BASE/api/account/settings" \
  -X PUT -b "$JAR_B" -d '{"displayName":"B Survived"}'

# ============================================================================
printf '\n----------------------------------------\n'
printf '%d passed, %d failed\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]] || exit 1