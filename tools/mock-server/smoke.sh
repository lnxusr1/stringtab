#!/usr/bin/env bash
# P0.6 smoke test — exercises the mock server's API contract end to end.
#
# Usage:  bash tools/mock-server/smoke.sh
#
# Starts the server on a free port (fresh temp state), curls the whole
# contract surface — registration rules, verification flow, sessions,
# password reset/change, songs CRUD with the 409 stale-version path,
# tombstone/delta behavior, sharing + the public learn/TEF surface
# (P3.5), account settings/deletion, CSRF origin check, rate limiting
# — then exits nonzero if any check fails.

set -u

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SERVER="$REPO_ROOT/tools/mock-server/server.mjs"
WORKDIR="$(mktemp -d)"
LOG="$WORKDIR/server.log"
BODY="$WORKDIR/last-body.json"
JDOE_JAR="$WORKDIR/jdoe-cookies.txt"
USER_JAR="$WORKDIR/user-cookies.txt"

PASS=0
FAIL=0
SERVER_PIDS=()

cleanup() {
  for pid in "${SERVER_PIDS[@]:-}"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null
    fi
  done
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

fail() {
  FAIL=$((FAIL + 1))
  printf 'FAIL  %s\n' "$1"
}

ok() {
  PASS=$((PASS + 1))
  printf 'ok    %s\n' "$1"
}

expect_status() { # desc expected [curl args...] url  (url comes last)
  local desc=$1 expected=$2
  shift 2
  local url=${!#}
  local args=("$@")
  unset 'args[-1]'
  local code
  code=$(curl -s -o "$BODY" -w '%{http_code}' --max-time 5 "${args[@]}" "$url") || {
    fail "$desc — curl error"
    return
  }
  if [[ "$code" == "$expected" ]]; then
    ok "$desc (HTTP $code)"
  else
    fail "$desc — expected HTTP $expected, got $code"
    printf '      body: %s\n' "$(head -c 300 "$BODY")"
  fi
}

expect_body_has() { # desc needle (checks $BODY from the previous request)
  if grep -q -- "$2" "$BODY"; then
    ok "$1"
  else
    fail "$1 — '$2' not in body: $(head -c 300 "$BODY")"
  fi
}

expect_equal() { # desc actual expected
  if [[ "$2" == "$3" ]]; then
    ok "$1"
  else
    fail "$1 — expected '$3', got '$2'"
  fi
}

json_field() { # node expression over $d (stdin JSON)
  node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8"));
    process.stdout.write(String(eval(process.argv[1])));
  ' "$1"
}

pick_port() {
  echo $(( (RANDOM % 20000) + 20000 ))
}

start_server() { # port persist_path [KEY=VALUE...]
  local port=$1 persist_path=$2
  shift 2
  env PORT="$port" MOCK_PERSIST="$persist_path" \
    AUTH_RATE_LIMIT_PER_MIN=10000 APP_URL="http://localhost:$port" \
    "$@" node "$SERVER" > "$LOG" 2>&1 &
  SERVER_PIDS+=($!)
}

latest_pid() {
  echo "${SERVER_PIDS[${#SERVER_PIDS[@]} - 1]}"
}

wait_ready() { # port
  local port=$1
  for _ in $(seq 1 50); do
    if ! kill -0 "$(latest_pid)" 2>/dev/null; then
      echo "server died during startup:"
      cat "$LOG"
      exit 1
    fi
    local code
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 1 \
      "http://localhost:$port/api/auth/me" || true)
    if [[ "$code" == "401" ]]; then
      return 0
    fi
    sleep 0.1
  done
  echo "server did not become ready on port $port:"
  cat "$LOG"
  exit 1
}

# ---------------------------------------------------------------------------
# Boot on a free port
# ---------------------------------------------------------------------------

PORT=$(pick_port)
BASE="http://localhost:$PORT"
STATE="$WORKDIR/state.json"
start_server "$PORT" "$STATE"
wait_ready "$PORT"

echo "== mock server smoke test ($BASE) =="

# ---------------------------------------------------------------------------
# Registration rules (05 FR-1.1.1a / FR-1.1.7, 02 error contract)
# ---------------------------------------------------------------------------

expect_status "me without a session" 401 "$BASE/api/auth/me"
expect_status "register with missing fields" 400 \
  -X POST -H 'Content-Type: application/json' -d '{}' "$BASE/api/auth/register"
expect_status "register reserved username (admin)" 400 \
  -X POST -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"long-enough-password","email":"admin@example.com"}' \
  "$BASE/api/auth/register"
expect_body_has "reserved username error code" "username_reserved"
expect_status "register uppercase username" 400 \
  -X POST -H 'Content-Type: application/json' \
  -d '{"username":"Jdoe2","password":"long-enough-password","email":"u@example.com"}' \
  "$BASE/api/auth/register"
expect_status "register 2-char username" 400 \
  -X POST -H 'Content-Type: application/json' \
  -d '{"username":"ab","password":"long-enough-password","email":"u@example.com"}' \
  "$BASE/api/auth/register"
expect_status "register weak password (< 12 chars)" 400 \
  -X POST -H 'Content-Type: application/json' \
  -d '{"username":"smokeuser","password":"short","email":"smokeuser@example.com"}' \
  "$BASE/api/auth/register"
expect_body_has "password error code" "password_too_weak"
expect_status "register valid user" 201 \
  -X POST -H 'Content-Type: application/json' \
  -d '{"username":"smokeuser","password":"smoke-user-password-1","email":"smokeuser@example.com"}' \
  "$BASE/api/auth/register"
expect_status "register duplicate username" 409 \
  -X POST -H 'Content-Type: application/json' \
  -d '{"username":"smokeuser","password":"smoke-user-password-1","email":"other@example.com"}' \
  "$BASE/api/auth/register"
expect_body_has "username_taken code" "username_taken"
expect_status "register duplicate email" 409 \
  -X POST -H 'Content-Type: application/json' \
  -d '{"username":"smokeuser2","password":"smoke-user-password-1","email":"smokeuser@example.com"}' \
  "$BASE/api/auth/register"
expect_body_has "email_taken code" "email_taken"

# CSRF posture (02): non-GET with a foreign Origin is rejected.
expect_status "cross-origin POST rejected (CSRF)" 403 \
  -X POST -H 'Origin: http://evil.example' -H 'Content-Type: application/json' \
  -d '{"username":"csrfuser","password":"csrf-user-password-1","email":"csrf@example.com"}' \
  "$BASE/api/auth/register"
expect_body_has "forbidden code" "forbidden"

# ---------------------------------------------------------------------------
# Email verification flow (05 FR-1.1.1; mock log transport)
# ---------------------------------------------------------------------------

expect_status "login before verification" 403 \
  -X POST -H 'Content-Type: application/json' \
  -d '{"username":"smokeuser","password":"smoke-user-password-1"}' \
  "$BASE/api/auth/login"
expect_body_has "email_unverified code" "email_unverified"

TOKEN=$(grep 'verify-link' "$LOG" | tail -1 | grep -o 'token=[0-9a-f]*' | cut -d= -f2)
if [[ -z "$TOKEN" ]]; then
  fail "no verification token found in server log"
else
  ok "verification token captured from server log"
  expect_status "verify consumes the token" 200 "$BASE/api/auth/verify?token=$TOKEN"
  expect_status "replayed verify token" 400 "$BASE/api/auth/verify?token=$TOKEN"
  expect_body_has "verification_token_invalid code" "verification_token_invalid"
fi
# The mailed link IS the SPA landing route (same shape as the real
# backend's AuthMailer — the mock mirrors the MAIL_TRANSPORT=log
# capture). The line carries a live token: failure messages name the
# shape, never dump it.
if grep -q "verify-link: $BASE/#/verify?token=[0-9a-f]" "$LOG"; then
  ok "verify mail link points at the SPA landing route (#/verify?token=)"
else
  fail "verify mail link is not the #/verify?token= landing route"
fi

expect_status "resend-verification, unknown email" 200 \
  -X POST -H 'Content-Type: application/json' -d '{"email":"nobody@example.com"}' \
  "$BASE/api/auth/resend-verification"
RESEND_UNKNOWN_BODY=$(cat "$BODY")
expect_status "resend-verification, already-verified account" 200 \
  -X POST -H 'Content-Type: application/json' -d '{"email":"smokeuser@example.com"}' \
  "$BASE/api/auth/resend-verification"
expect_equal "resend-verification is anti-enumeration (identical bodies)" \
  "$(cat "$BODY")" "$RESEND_UNKNOWN_BODY"

# ---------------------------------------------------------------------------
# Login / logout / session lifecycle
# ---------------------------------------------------------------------------

expect_status "login verified user (remember me)" 200 \
  -c "$USER_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"username":"smokeuser","password":"smoke-user-password-1","rememberMe":true}' \
  "$BASE/api/auth/login"
expect_status "me returns the session user" 200 -b "$USER_JAR" "$BASE/api/auth/me"
expect_body_has "me payload carries username" '"username":"smokeuser"'
expect_status "logout" 200 -b "$USER_JAR" -c "$USER_JAR" -X POST "$BASE/api/auth/logout"
expect_status "me after logout" 401 -b "$USER_JAR" "$BASE/api/auth/me"

# ---------------------------------------------------------------------------
# Password reset + change (05 FR-1.1.6 / FR-1.1.3)
# ---------------------------------------------------------------------------

expect_status "reset request, known email" 200 \
  -X POST -H 'Content-Type: application/json' -d '{"email":"smokeuser@example.com"}' \
  "$BASE/api/auth/password-reset"
RESET_BODY=$(cat "$BODY")
expect_status "reset request, unknown email" 200 \
  -X POST -H 'Content-Type: application/json' -d '{"email":"ghost@example.com"}' \
  "$BASE/api/auth/password-reset"
expect_equal "reset request is anti-enumeration (identical bodies)" \
  "$(cat "$BODY")" "$RESET_BODY"

RESET_TOKEN=$(grep 'reset-link' "$LOG" | tail -1 | grep -o 'token=[0-9a-f]*' | cut -d= -f2)
if [[ -z "$RESET_TOKEN" ]]; then
  fail "no reset token found in server log"
else
  ok "reset token captured from server log"
  if grep -q "reset-link: $BASE/#/reset?token=[0-9a-f]" "$LOG"; then
    ok "reset mail link points at the SPA landing route (#/reset?token=)"
  else
    fail "reset mail link is not the #/reset?token= landing route"
  fi
  expect_status "reset confirm with weak password" 400 \
    -X POST -H 'Content-Type: application/json' \
    -d "{\"token\":\"$RESET_TOKEN\",\"newPassword\":\"short\"}" \
    "$BASE/api/auth/password-reset/confirm"
  expect_status "reset confirm" 200 \
    -X POST -H 'Content-Type: application/json' \
    -d "{\"token\":\"$RESET_TOKEN\",\"newPassword\":\"smoke-user-password-2\"}" \
    "$BASE/api/auth/password-reset/confirm"
  expect_status "reset token is single-use" 400 \
    -X POST -H 'Content-Type: application/json' \
    -d "{\"token\":\"$RESET_TOKEN\",\"newPassword\":\"smoke-user-password-3\"}" \
    "$BASE/api/auth/password-reset/confirm"
  expect_body_has "reset_token_invalid code" "reset_token_invalid"
fi

expect_status "login with reset password" 200 \
  -c "$USER_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"username":"smokeuser","password":"smoke-user-password-2"}' \
  "$BASE/api/auth/login"

expect_status "password change, wrong current password" 401 \
  -b "$USER_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"currentPassword":"definitely-not-it","newPassword":"smoke-user-password-3"}' \
  "$BASE/api/auth/password-change"
expect_status "password change" 200 \
  -b "$USER_JAR" -c "$USER_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"currentPassword":"smoke-user-password-2","newPassword":"smoke-user-password-3"}' \
  "$BASE/api/auth/password-change"
expect_status "login with changed password" 200 \
  -c "$USER_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"username":"smokeuser","password":"smoke-user-password-3"}' \
  "$BASE/api/auth/login"

# ---------------------------------------------------------------------------
# Seeded fixtures + songs CRUD (02 §Backend, §Sync model)
# ---------------------------------------------------------------------------

expect_status "login with wrong password" 401 \
  -X POST -H 'Content-Type: application/json' \
  -d '{"username":"jdoe","password":"wrong-password-here"}' \
  "$BASE/api/auth/login"
expect_body_has "invalid_credentials code" "invalid_credentials"
expect_status "login as seeded jdoe" 200 \
  -c "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"username":"jdoe","password":"jdoe-fixture-password"}' \
  "$BASE/api/auth/login"
expect_status "me is jdoe" 200 -b "$JDOE_JAR" "$BASE/api/auth/me"
expect_body_has "seeded username in me payload" '"username":"jdoe"'
# Captured for the SR-5 cascade assertions below (P3.5 review item 4).
JDOE_ID=$(json_field 'd.id' < "$BODY")

expect_status "song list" 200 -b "$JDOE_JAR" "$BASE/api/songs"
LIST_COUNT=$(json_field 'd.songs.length' < "$BODY")
expect_equal "list has the 3 seeded songs" "$LIST_COUNT" "3"
MARKER=$(json_field 'd.songs[2].updatedAt' < "$BODY") # oldest, default sort=updatedAt desc
SEED_SONG_ID=$(json_field 'd.songs[0].id' < "$BODY")

expect_status "search q=arkansas" 200 -b "$JDOE_JAR" "$BASE/api/songs?q=arkansas"
expect_equal "search finds exactly 1 song" "$(json_field 'd.songs.length' < "$BODY")" "1"
expect_status "search q=zzzz-no-match" 200 -b "$JDOE_JAR" "$BASE/api/songs?q=zzzz-no-match"
expect_equal "no-match search returns 0 songs" "$(json_field 'd.songs.length' < "$BODY")" "0"
expect_status "sort=title" 200 -b "$JDOE_JAR" "$BASE/api/songs?sort=title"
expect_equal "sort=title is alphabetical" \
  "$(json_field 'd.songs[0].title' < "$BODY")" "Arkansas Traveler"
expect_status "invalid sort value" 400 -b "$JDOE_JAR" "$BASE/api/songs?sort=bogus"

NEW_ID="12345678-1234-4123-8123-123456789abc"
NEW_BODY="{\"id\":\"$NEW_ID\",\"title\":\"Smoke Test Song\",\"document\":{\"tempo\":[{\"bpm\":90}],\"timeSignatures\":[],\"tracks\":[]}}"
expect_status "create song" 201 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' -d "$NEW_BODY" "$BASE/api/songs"
expect_equal "slug auto-derived from title" "$(json_field 'd.slug' < "$BODY")" "smoke-test-song"
expect_status "create with existing id" 409 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' -d "$NEW_BODY" "$BASE/api/songs"
expect_body_has "song_exists code" "song_exists"
expect_status "get song by id" 200 -b "$JDOE_JAR" "$BASE/api/songs/$NEW_ID"
expect_equal "new song starts at version 1" "$(json_field 'd.version' < "$BODY")" "1"


expect_status "update with current version" 200 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"version":1,"title":"Smoke Test Song (renamed)"}' "$BASE/api/songs/$NEW_ID"
expect_equal "version incremented to 2" "$(json_field 'd.version' < "$BODY")" "2"
expect_status "update with stale version" 409 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"version":1,"title":"stale write"}' "$BASE/api/songs/$NEW_ID"
expect_body_has "stale_version code" "stale_version"
expect_status "update without version" 400 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"title":"no version supplied"}' "$BASE/api/songs/$NEW_ID"
expect_status "update onto a taken slug" 409 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"version":2,"slug":"desperado"}' "$BASE/api/songs/$NEW_ID"
expect_body_has "slug_taken code" "slug_taken"

# MAX_DOCUMENT_BYTES (02 Q7): 2.1 MB blob over the 2 MiB ceiling.
node -e '
  process.stdout.write(JSON.stringify({
    version: 2,
    document: { tempo: [], timeSignatures: [], tracks: [], blob: "x".repeat(2_100_000) },
  }));
' > "$WORKDIR/big.json"
expect_status "oversized document" 400 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d @"$WORKDIR/big.json" "$BASE/api/songs/$NEW_ID"
expect_body_has "document_too_large code" "document_too_large"

expect_status "delete song (tombstone)" 200 -b "$JDOE_JAR" -X DELETE "$BASE/api/songs/$NEW_ID"
expect_status "get tombstoned song" 404 -b "$JDOE_JAR" "$BASE/api/songs/$NEW_ID"
expect_body_has "song_not_found code" "song_not_found"
expect_status "delete tombstoned song again" 404 -b "$JDOE_JAR" -X DELETE "$BASE/api/songs/$NEW_ID"

# Delta fetch: inclusive boundary, tombstones included (02 §Backend).
expect_status "delta fetch since oldest seed updatedAt" 200 -b "$JDOE_JAR" \
  "$BASE/api/songs?since=$MARKER"
expect_equal "delta includes 3 seeds + tombstone" "$(json_field 'd.songs.length' < "$BODY")" "4"
expect_equal "exactly one tombstoned entry" \
  "$(json_field 'd.songs.filter(s => s.deletedAt).length' < "$BODY")" "1"

# Per-account isolation (NFR-1): another account gets 404, not 403.
expect_status "other account cannot read jdoe's song" 404 \
  -b "$USER_JAR" "$BASE/api/songs/$SEED_SONG_ID"

# Library-tags lane (05 FR-1.2 amendment): the mock mirrors the real
# backend's tag contract — create normalizes, PUT replaces/clears,
# absent keeps (the wire shapes docs/mock-server.md pins).
TAGS_ID="62345678-1234-4123-8123-123456789abc"
expect_status "create with tags" 201 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d "{\"id\":\"$TAGS_ID\",\"title\":\"Tagged Smoke\",\"document\":{},\"tags\":[\"  rock  \",\"rock\",\"\"]}" "$BASE/api/songs"
expect_body_has "tags normalized on write" '"tags":\["rock"\]'
expect_status "PUT replaces tags" 200 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"version":1,"tags":["jazz"]}' "$BASE/api/songs/$TAGS_ID"
expect_body_has "PUT replaced the tag list" '"tags":\["jazz"\]'
expect_status "PUT clears tags with []" 200 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"version":2,"tags":[]}' "$BASE/api/songs/$TAGS_ID"
expect_body_has "explicit [] clears" '"tags":\[\]'
expect_status "tags as a string → 400" 400 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d "{\"id\":\"72345678-1234-4123-8123-123456789abc\",\"title\":\"Bad Tags\",\"document\":{},\"tags\":\"rock\"}" "$BASE/api/songs"

# Comments/copyright lane (owner request: "and I think there should be
# comments and perhaps copyright as well."): the mock mirrors the real
# backend's header-text contract — create carries the fields (absent =
# null), PUT replaces/clears (explicit null), the width caps are honest
# 400s (the same ceilings docs/mock-server.md pins for both backends).
HEADER_ID="82345678-1234-4123-8123-123456789abc"
expect_status "create with comments/copyright" 201 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d "{\"id\":\"$HEADER_ID\",\"title\":\"Header Smoke\",\"document\":{},\"artist\":\"Test Artist\",\"comments\":\"Basic Banjo,Key of D, Drop C Tuning- Capo 2\",\"copyright\":\"CC0\"}" "$BASE/api/songs"
expect_body_has "comments ride the create response" '"comments":"Basic Banjo,Key of D, Drop C Tuning- Capo 2"'
expect_body_has "copyright rides the create response" '"copyright":"CC0"'
expect_body_has "absent-field default — none here (both carried)" '"artist":"Test Artist"'
NO_HEADER_ID="92345678-1234-4123-8123-123456789abc"
expect_status "create without header text" 201 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d "{\"id\":\"$NO_HEADER_ID\",\"title\":\"No Header Smoke\",\"document\":{}}" "$BASE/api/songs"
expect_body_has "absent comments default to null" '"comments":null'
expect_body_has "absent copyright defaults to null" '"copyright":null'
expect_status "PUT replaces comments" 200 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"version":1,"comments":"Drop C Tuning- Capo 3"}' "$BASE/api/songs/$HEADER_ID"
expect_body_has "PUT replaced the comments" '"comments":"Drop C Tuning- Capo 3"'
expect_body_has "absent copyright keeps the row" '"copyright":"CC0"'
expect_status "PUT null copyright → 200" 200 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"version":2,"copyright":null}' "$BASE/api/songs/$HEADER_ID"
expect_body_has "explicit null clears the copyright" '"copyright":null'
expect_status "comments as a number → 400" 400 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d "{\"id\":\"a2345678-1234-4123-8123-123456789abc\",\"title\":\"Bad Header\",\"document\":{},\"comments\":42}" "$BASE/api/songs"
expect_body_has "comments type message pinned" 'comments must be a string or null'
OVER_COMMENTS=$(node -e 'process.stdout.write("x".repeat(2001))')
expect_status "over-long comments → 400" 400 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d "{\"id\":\"b2345678-1234-4123-8123-123456789abc\",\"title\":\"Bad Header\",\"document\":{},\"comments\":\"$OVER_COMMENTS\"}" "$BASE/api/songs"
expect_body_has "over-long comments message pinned" 'comments must be at most 2000 characters'
OVER_COPYRIGHT=$(node -e 'process.stdout.write("x".repeat(201))')
expect_status "over-long copyright → 400" 400 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d "{\"version\":3,\"copyright\":\"$OVER_COPYRIGHT\"}" "$BASE/api/songs/$HEADER_ID"
expect_body_has "over-long copyright message pinned" 'copyright must be at most 200 characters'

# ---------------------------------------------------------------------------
# Sharing + public surface (P3.5; 02 §Backend; 05 F10)
# ---------------------------------------------------------------------------
# Wire parity with the real backend (tools/server/share-tests.sh owns
# the deep proofs; this section smokes the mock's mirror).

# The viewer .tef endpoint spawns the shared export bundle (the one
# serializer, no mock fork) — build it (idempotent).
if ! (cd "$REPO_ROOT" && npm run build:tef-export --silent) >/dev/null 2>&1; then
  fail "tef-export bundle build (npm run build:tef-export)"
fi

SHARE_SONG_ID="22345678-1234-4123-8123-123456789abc"
# A serializer-valid document (tempo + time-signature + one note):
# the viewer .tef endpoint runs the real 04 serializer on it.
node -e '
  process.stdout.write(JSON.stringify({
    id: "22345678-1234-4123-8123-123456789abc",
    title: "Share Smoke Song",
    document: {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      keySignatures: [],
      tracks: [{
        id: "t1", name: "Guitar", connected: true,
        instrument: { kind: "fretted", instrumentId: "guitar",
          tuning: { strings: [40, 45, 50, 55, 59, 64], names: ["E", "A", "D", "G", "B", "E"] } },
        measures: [{ clef: "tab", voices: [{ notes: [
          { string: 0, fret: 0, duration: { base: "quarter", dots: 0, triplet: false } },
        ] }] }],
      }],
    },
  }));
' > "$WORKDIR/share-song.json"
expect_status "share setup: create song" 201 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d @"$WORKDIR/share-song.json" "$BASE/api/songs"

expect_status "share grant without session" 401 \
  -X POST -H 'Content-Type: application/json' -d '{"grant":{"kind":"public"}}' \
  "$BASE/api/songs/$SHARE_SONG_ID/share"
expect_status "grant public" 201 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"grant":{"kind":"public"}}' "$BASE/api/songs/$SHARE_SONG_ID/share"
expect_body_has "public grant shape" '"kind":"public"'
expect_status "re-grant public is idempotent" 200 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"grant":{"kind":"public"}}' "$BASE/api/songs/$SHARE_SONG_ID/share"
expect_status "grant user by username" 201 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"grant":{"kind":"user","username":"smokeuser"}}' "$BASE/api/songs/$SHARE_SONG_ID/share"
expect_body_has "user grant carries the username" '"username":"smokeuser"'
expect_status "grant unknown username" 404 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"grant":{"kind":"user","username":"no-such-user-here"}}' "$BASE/api/songs/$SHARE_SONG_ID/share"
expect_body_has "user_not_found code" "user_not_found"
expect_status "self-grant rejected" 400 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"grant":{"kind":"user","username":"jdoe"}}' "$BASE/api/songs/$SHARE_SONG_ID/share"
expect_status "shares list" 200 -b "$JDOE_JAR" "$BASE/api/songs/$SHARE_SONG_ID/shares"
expect_equal "shares list has 2 grants" "$(json_field 'd.shares.length' < "$BODY")" "2"

# Override update + revoke.
SHARE_ID=$(json_field 'd.shares.find(s => s.grant.kind === "public").id' < "$BODY")
USER_SHARE_ID=$(json_field 'd.shares.find(s => s.grant.kind === "user").id' < "$BODY")
expect_status "set download override" 200 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"allowDownload":false}' "$BASE/api/songs/$SHARE_SONG_ID/share/$SHARE_ID"
expect_body_has "override false on the wire" '"allowDownload":false'
expect_status "clear download override" 200 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"allowDownload":null}' "$BASE/api/songs/$SHARE_SONG_ID/share/$SHARE_ID"
expect_status "revoke the user grant" 200 \
  -b "$JDOE_JAR" -X DELETE "$BASE/api/songs/$SHARE_SONG_ID/share/$USER_SHARE_ID"
expect_status "revoke again is 404" 404 \
  -b "$JDOE_JAR" -X DELETE "$BASE/api/songs/$SHARE_SONG_ID/share/no-such-share"
expect_body_has "unknown share code" "not_found"

# --- the public surface (05 FR-10.2.x) ------------------------------------
# Re-grant the user grant (the revoke above removed it) for the
# grantee-access checks below.
expect_status "re-grant smokeuser" 201 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"grant":{"kind":"user","username":"smokeuser"}}' "$BASE/api/songs/$SHARE_SONG_ID/share"

expect_status "anonymous learns the public song" 200 \
  "$BASE/api/public/@jdoe/share-smoke-song"
expect_body_has "learn payload carries the owner" '"username":"jdoe"'
expect_body_has "learn access kind public" '"kind":"public"'
expect_body_has "learn effective allowDownload" '"allowDownload":true'
expect_status "anonymous tef download (enabled)" 200 \
  "$BASE/api/public/@jdoe/share-smoke-song/tef"
# The tef body is binary — the magic check reads it via node.
TEF_MAGIC=$(node -e '
  const buf = require("fs").readFileSync(process.argv[1]);
  process.stdout.write(buf.subarray(56, 60).toString("ascii"));
' "$BODY")
expect_equal "tef bytes carry the tbed magic at offset 56" "$TEF_MAGIC" "tbed"

# M1 (P3.5 review): a poisoned stored document (bare-number duration —
# storable via the opaque-JSON contract) must yield a CLEAN refusal
# through the shared export bundle, not "Maximum call stack size
# exceeded". The real-backend proof is tools/server/share-tests.sh
# section 14; this smokes the mock's mirror of the same path.
expect_status "poison setup: create" 201 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"id":"52345678-1234-4123-8123-123456789abc","title":"Poison Song","document":{"tempo":[{"measureIndex":0,"bpm":120}],"timeSignatures":[{"measureIndex":0,"numerator":4,"denominator":4}],"keySignatures":[],"tracks":[{"id":"t1","name":"Guitar","connected":true,"instrument":{"kind":"fretted","instrumentId":"guitar","tuning":{"strings":[40,45,50,55,59,64],"names":["E","A","D","G","B","E"]}},"measures":[{"clef":"tab","voices":[{"notes":[{"string":0,"fret":0,"duration":1}]}]}]}]}}' \
  "$BASE/api/songs"
expect_status "poison setup: grant public" 201 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"grant":{"kind":"public"}}' \
  "$BASE/api/songs/52345678-1234-4123-8123-123456789abc/share"
expect_status "poisoned duration: tef → 500 (clean refusal)" 500 \
  "$BASE/api/public/@jdoe/poison-song/tef"
if grep -q 'duration is not representable' "$LOG"; then
  ok "poisoned duration: the server log names the refusal"
else
  fail "poisoned duration: the server log names the refusal"
fi
if grep -qi 'Maximum call stack' "$LOG"; then
  fail "poisoned duration: no stack overflow in the server log"
else
  ok "poisoned duration: no stack overflow in the server log"
fi

# Grant rules: the share song is ALSO public (anonymous gets in via
# the public grant). A user-GRANTED-only song is the 404 proof.
GRANT_ONLY_ID="32345678-1234-4123-8123-123456789abc"
node -e '
  process.stdout.write(JSON.stringify({
    id: "32345678-1234-4123-8123-123456789abc",
    title: "Granted Only Song",
    document: JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).document,
  }));
' "$WORKDIR/share-song.json" > "$WORKDIR/grant-only.json"
expect_status "grant-only setup: create" 201 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d @"$WORKDIR/grant-only.json" "$BASE/api/songs"
expect_status "grant-only setup: grant smokeuser" 201 \
  -b "$JDOE_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"grant":{"kind":"user","username":"smokeuser"}}' "$BASE/api/songs/$GRANT_ONLY_ID/share"
expect_status "grantee learns the user-granted song" 200 \
  -b "$USER_JAR" "$BASE/api/public/@jdoe/granted-only-song"
expect_body_has "grantee access kind user" '"kind":"user"'
expect_status "anonymous on user-granted URL is 404" 404 \
  "$BASE/api/public/@jdoe/granted-only-song"
expect_body_has "non-grantee code is song_not_found" "song_not_found"
expect_status "unknown username is 404" 404 \
  "$BASE/api/public/@no-such-user/x-y-z"

# Slug redirect (05 Q10): rename away, the old slug still resolves.
expect_status "rename the share song's slug" 200 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"version":1,"slug":"renamed-share-slug"}' "$BASE/api/songs/$SHARE_SONG_ID"
expect_status "old slug resolves after rename" 200 \
  "$BASE/api/public/@jdoe/share-smoke-song"
expect_body_has "redirect response carries the CURRENT slug" '"slug":"renamed-share-slug"'

# Download toggles: account-wide default false → 403 (public AND
# grantee cases); owner settings restored afterwards.
expect_status "settings: allowTefDownload false" 200 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"allowTefDownload":false}' "$BASE/api/account/settings"
expect_status "tef disabled: anonymous 403" 403 \
  "$BASE/api/public/@jdoe/renamed-share-slug/tef"
expect_body_has "download_disabled code" "download_disabled"
expect_status "tef disabled: grantee 403" 403 \
  -b "$USER_JAR" "$BASE/api/public/@jdoe/granted-only-song/tef"
expect_status "settings: restore allowTefDownload true" 200 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"allowTefDownload":true}' "$BASE/api/account/settings"
expect_status "tef re-enabled: anonymous 200" 200 \
  "$BASE/api/public/@jdoe/renamed-share-slug/tef"

# Share ≠ lock: the owner keeps editing after sharing.
expect_status "owner edits the shared song" 200 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"version":2,"title":"Share Smoke Song (edited)"}' "$BASE/api/songs/$SHARE_SONG_ID"
expect_equal "version bumped to 3" "$(json_field 'd.version' < "$BODY")" "3"

# SR-5 cascade setup (P3.5 review item 4): a grant TO jdoe on
# smokeuser's OWN song — the grantee-direction proof for the account
# deletion below (the song-direction + slug_history proofs read the
# persisted state).
PROBE_SONG_ID="42345678-1234-4123-8123-123456789abc"
expect_status "cascade setup: smokeuser creates a probe song" 201 \
  -b "$USER_JAR" -X POST -H 'Content-Type: application/json' \
  -d "{\"id\":\"$PROBE_SONG_ID\",\"title\":\"Cascade Probe Song\",\"document\":{\"tempo\":[],\"timeSignatures\":[],\"tracks\":[]}}" \
  "$BASE/api/songs"
expect_status "cascade setup: grant jdoe on the probe song" 201 \
  -b "$USER_JAR" -X POST -H 'Content-Type: application/json' \
  -d '{"grant":{"kind":"user","username":"jdoe"}}' \
  "$BASE/api/songs/$PROBE_SONG_ID/share"

# ---------------------------------------------------------------------------
# Account endpoints (exactly the 02 surface: settings + deletion)
# ---------------------------------------------------------------------------

expect_status "settings: displayName update" 200 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"displayName":"J. Doe"}' "$BASE/api/account/settings"
expect_body_has "displayName applied" "J. Doe"
expect_status "settings: allowTefDownload update" 200 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"allowTefDownload":false}' "$BASE/api/account/settings"
expect_status "settings: wrong type" 400 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' \
  -d '{"allowTefDownload":"yes"}' "$BASE/api/account/settings"
expect_status "settings: empty update" 400 \
  -b "$JDOE_JAR" -X PUT -H 'Content-Type: application/json' -d '{}' \
  "$BASE/api/account/settings"

expect_status "unknown route" 404 -b "$JDOE_JAR" "$BASE/api/nope"

# Captured BEFORE the deletion: jdoe's song ids (the state file still
# carries them at this point — the cascade removes them with the
# account; the SR-5 song-direction assertion needs the id set).
JDOE_SONG_IDS=$(node -e '
  const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  process.stdout.write(JSON.stringify(
    d.songs.filter((s) => s.accountId === process.argv[2]).map((s) => s.id),
  ));
' "$STATE" "$JDOE_ID")

expect_status "account delete without password" 400 \
  -b "$JDOE_JAR" -X DELETE -H 'Content-Type: application/json' -d '{}' "$BASE/api/account"
expect_status "account delete with wrong password" 401 \
  -b "$JDOE_JAR" -X DELETE -H 'Content-Type: application/json' \
  -d '{"password":"not-the-password"}' "$BASE/api/account"
expect_status "account delete with current password" 200 \
  -b "$JDOE_JAR" -X DELETE -H 'Content-Type: application/json' \
  -d '{"password":"jdoe-fixture-password"}' "$BASE/api/account"
expect_status "session revoked by account deletion" 401 -b "$JDOE_JAR" "$BASE/api/auth/me"
expect_status "freed username cannot log in" 401 \
  -X POST -H 'Content-Type: application/json' \
  -d '{"username":"jdoe","password":"jdoe-fixture-password"}' "$BASE/api/auth/login"

# --- 03 SR-5 cascade proofs (P3.5 review item 4): shares BOTH
# directions + slug_history go with the account (0001 FKs).
# 1. grantee direction (API): the grant TO jdoe on smokeuser's probe
#    song cascaded away — the probe song's grants list is empty.
expect_status "SR-5: grantee-side shares list" 200 \
  -b "$USER_JAR" "$BASE/api/songs/$PROBE_SONG_ID/shares"
expect_equal "SR-5: grants TO the deleted account cascade away (grantee direction)" \
  "$(json_field 'd.shares.length' < "$BODY")" "0"
# 2. song direction (state): the grants ON jdoe's songs (the share
#    song carried a public + a user grant) cascaded away with the
#    account — no share row may reference a jdoe song any more.
expect_equal "SR-5: grants ON the deleted account's songs cascade away (song direction)" \
  "$(node -e '
    const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const jdoeSongs = new Set(JSON.parse(process.argv[2]));
    process.stdout.write(String(
      d.shares.filter((s) => jdoeSongs.has(s.songId)).length,
    ));
  ' "$STATE" "$JDOE_SONG_IDS")" "0"
# 3. slug_history (state): jdoe's redirect history (the share song's
#    rename) cascaded away with the account AND its songs.
expect_equal "SR-5: slug_history cascades away with the account + its songs" \
  "$(node -e '
    const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const jdoeSongs = new Set(JSON.parse(process.argv[2]));
    process.stdout.write(String(
      d.slugHistory.filter(
        (e) => e.userId === process.argv[3] || jdoeSongs.has(e.songId),
      ).length,
    ));
  ' "$STATE" "$JDOE_SONG_IDS" "$JDOE_ID")" "0"

# ---------------------------------------------------------------------------
# Persistence across restarts (MOCK_PERSIST)
# ---------------------------------------------------------------------------

MAIN_PID=$(latest_pid)
kill "$MAIN_PID" 2>/dev/null
wait "$MAIN_PID" 2>/dev/null
PORT2=$(pick_port)
BASE2="http://localhost:$PORT2"
start_server "$PORT2" "$STATE"
wait_ready "$PORT2"
expect_status "state survives restart (smokeuser can still log in)" 200 \
  -c "$WORKDIR/jar2.txt" -X POST -H 'Content-Type: application/json' \
  -d '{"username":"smokeuser","password":"smoke-user-password-3"}' \
  "$BASE2/api/auth/login"

# ---------------------------------------------------------------------------
# Rate limiting (AUTH_RATE_LIMIT_PER_MIN on state-changing /api/auth/*)
# ---------------------------------------------------------------------------

PORT3=$(pick_port)
BASE3="http://localhost:$PORT3"
start_server "$PORT3" "$WORKDIR/state-rate.json" AUTH_RATE_LIMIT_PER_MIN=2
wait_ready "$PORT3"

expect_status "rate limit: attempt 1 within budget" 401 \
  -X POST -H 'Content-Type: application/json' \
  -d '{"username":"jdoe","password":"wrong-password-here"}' "$BASE3/api/auth/login"
expect_status "rate limit: attempt 2 within budget" 401 \
  -X POST -H 'Content-Type: application/json' \
  -d '{"username":"jdoe","password":"wrong-password-here"}' "$BASE3/api/auth/login"
expect_status "rate limit: attempt 3 over budget" 429 \
  -X POST -H 'Content-Type: application/json' \
  -d '{"username":"jdoe","password":"wrong-password-here"}' "$BASE3/api/auth/login"
expect_body_has "rate_limited code" "rate_limited"
RETRY_AFTER=$(curl -s -D - -o /dev/null -X POST -H 'Content-Type: application/json' \
  -d '{"username":"jdoe","password":"wrong-password-here"}' "$BASE3/api/auth/login" \
  | grep -ci '^retry-after:')
expect_equal "429 carries Retry-After" "$RETRY_AFTER" "1"
# GET /api/auth/me is not state-changing — outside the limiter's scope.
ME_CODES=$(for _ in 1 2 3 4 5; do
  curl -s -o /dev/null -w '%{http_code}' "$BASE3/api/auth/me"
  printf ' '
done)
expect_equal "me is not rate limited" "$ME_CODES" "401 401 401 401 401 "

# ---------------------------------------------------------------------------
# Verdict
# ---------------------------------------------------------------------------

echo
echo "smoke: $PASS passed, $FAIL failed"
if (( FAIL > 0 )); then
  echo "SMOKE FAILED"
  exit 1
fi
echo "SMOKE OK"
exit 0