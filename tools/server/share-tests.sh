#!/usr/bin/env bash
# P3.5 sharing integration suite — boots the REAL PHP backend against
# the real database and exercises the full share/public contract from
# 02 §Backend + 05 F10 at HTTP level (zero deps: bash + curl + php CLI
# + node for the TEF export bundle).
#
# Usage:  bash tools/server/share-tests.sh
#
# Coverage (mapped to the P3.5 task brief / 06 Sharing exit criteria):
#   1.  session gating: every owner share endpoint 401s without one
#   2.  public grant: POST → 201 + share shape; re-POST idempotent
#       (200, no stacked row); GET shares lists it (FR-10.1.4)
#   3.  user grant by username: 201 with username+displayName; unknown
#       username → 404 user_not_found; self-grant → 400 validation;
#       per-grantee dedup (200 on re-grant)
#   4.  share-body validation: bad grant shape, bad allowDownload
#       type, PUT missing the allowDownload key
#   5.  PUT override transitions (false/true/null-clear) + 404s
#       (unknown shareId, shareId of ANOTHER song, foreign song)
#   6.  DELETE revoke: {ok, id} shape; re-delete 404; revoked grantee
#       loses learn access (404 song_not_found)
#   7.  GET shares: owner view shape; foreign song → 404
#   8.  public learn endpoint: public song open to ANYONE (no cookie);
#       payload shape (song/owner/access + effective allowDownload);
#       user-granted: grantee session → 200 kind=user; anonymous →
#       404; other user → 404; unshared song → 404; tombstoned → 404;
#       unknown username/slug → 404; shape-impossible slug → 404
#   9.  slug redirects (05 Q10 / 0002 plan step 4): rename → old slug
#       resolves to the CURRENT song (song.slug = new slug); a song
#       taking a slugged-in-history slug wins (the old slug then
#       resolves to the TAKING song — "the new song wins", 03);
#       tombstoned redirect target → 404
#  10.  viewer .tef endpoint: enabled → 200 + octet-stream +
#       Content-Disposition + tbed magic at offset 56; disabled →
#       403 download_disabled for PUBLIC and GRANTEE cases; override
#       true beats account default false; grant resolution runs
#       BEFORE the gate (non-grantee on user-granted + disabled → 404
#       song_not_found, NOT 403 — 02-pinned order)
#  11.  rate limiting (02 Q7, dedicated low-limit instance):
#       PUBLIC_RATE_LIMIT_PER_MIN bucket — the 4th /api/public/* call
#       429s WITH Retry-After, authenticated or not (same bucket for
#       learn + /tef); SHARE_LOOKUP_RATE_LIMIT_PER_MIN bucket — the
#       3rd user-grant POST 429s; the share endpoints themselves ride
#       NO bucket (GET shares stays 200 while lookups are hot)
#  12.  share ≠ lock: the owner keeps editing after sharing (PUT
#       works, version bumps); the grantee NEVER gets write access
#       (no write surface exists on the public namespace — proven by
#       the router: POST /api/public/... → 405)
#  13.  per-account isolation on the share surface: user B's share
#       calls on A's song → 404 song_not_found (existence not leaked)
#
# Concurrency: single-worker php -S (no races staged here — the
# songs suite owns that territory).
#
# Requires: php CLI, curl, node (the TEF export bundle — built by this
# script via `npm run build:tef-export`), configured repo .env
# (DB_* credentials), music_creator database reachable. Exits nonzero
# on any FAIL. Test users are namespaced sharetest-<runid>-* and
# deleted on exit (FK cascades clean songs/shares/slug_history/
# sessions); rate-limiter buckets purged on entry AND exit (the
# songs-tests.sh precedent — a leftover hot window compounds).

set -u

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

WORKDIR="$(mktemp -d)"
SERVER_LOG="$WORKDIR/server.log"
SERVER_B_LOG="$WORKDIR/server-b.log"
BODY="$WORKDIR/last-body.json"
HEADERS="$WORKDIR/last-headers.txt"
JAR_A="$WORKDIR/jar-a.txt"
JAR_B="$WORKDIR/jar-b.txt"
JAR_C="$WORKDIR/jar-c.txt"
PASS=0
FAIL=0
SERVER_PID=""
SERVER_B_PID=""
PORT=""
PORT_B=""
RUN_ID="$(date +%s)-$$"
USER_A="sharetest-${RUN_ID}-a"
USER_B="sharetest-${RUN_ID}-b"
USER_C="sharetest-${RUN_ID}-c"
PASSWORD="correct-horse-battery-staple"

stop_server() { # stop_server <pid> <port> — see songs-tests.sh (worker orphans)
  [[ -n "$1" ]] || return 0
  pkill -P "$1" 2>/dev/null || true
  kill "$1" 2>/dev/null || true
  if [[ -n "${2:-}" ]]; then
    local pid
    for pid in $(pgrep -f "^php -S 127.0.0.1:$2 " || true); do
      [[ "$pid" == "$1" ]] && continue
      kill "$pid" 2>/dev/null || true
    done
  fi
}

cleanup() {
  stop_server "$SERVER_PID" "$PORT"
  stop_server "$SERVER_B_PID" "$PORT_B"
  php -r '
    require "src/server/bootstrap.php";
    $runId = $argv[1];
    $config = StringTab\Server\Config::fromEnvFile();
    $db = StringTab\Server\Db::connect($config);
    $statement = $db->prepare("DELETE FROM users WHERE username LIKE ?");
    $statement->execute(["sharetest-" . $runId . "-%"]);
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
  code=$(curl -s -o "$BODY" -D "$HEADERS" -w '%{http_code}' --max-time 15 "$@" "$url") || {
    fail "$desc — curl error"
    return
  }
  if [[ "$code" == "$expected" ]]; then
    ok "$desc (HTTP $code)"
  else
    # NUL-stripped head: a binary body (a .tef that should have been
    # JSON) must not poison the shell with null-byte warnings.
    fail "$desc — expected HTTP $expected, got $code: $(head -c 300 "$BODY" | tr -d '\0')"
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
  curl -s -o "$BODY" -D "$HEADERS" -w '%{http_code}' --max-time 15 \
    -X "$method" -H 'Content-Type: application/json' "$@" "$BASE$path"
}

json_field() { # json_field <file> <dot.path> — extract a scalar via php
  php -r '
    $data = json_decode(file_get_contents($argv[1]), true);
    $value = $data;
    foreach (explode(".", $argv[2]) as $key) {
      $value = $value[$key] ?? null;
    }
    echo is_scalar($value) ? $value : json_encode($value);
  ' "$1" "$2"
}

new_uuid() {
  php -r 'require "src/server/bootstrap.php"; echo StringTab\Server\Uuid::v4();'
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

seed_user() { # seed_user <username> <email> [allowTefDownload] — verified, known password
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
      "display" => "Share Test " . $argv[1],
      "settings" => json_encode(["allowTefDownload" => $argv[4] === "false" ? false : true]),
      "created" => StringTab\Server\Time::utcNow(),
    ]);
  ' "$1" "$2" "$PASSWORD" "${3:-true}"
}

login() { # login <jar> <username>
  api POST /api/auth/login -c "$1" -d "{\"username\":\"$2\",\"password\":\"$PASSWORD\"}"
}

# A valid minimal document (the serializer's minimum: one tempo event
# at measure 0, one time-signature event, one track with notes).
# Built via php — shell-quoting a JSON blob inline is how ad-hoc
# probes lose bytes.
write_song_body() { # write_song_body <file> <id> <title> [slug]
  php -r '
    require "src/server/bootstrap.php";
    $document = [
      "tempo" => [["measureIndex" => 0, "bpm" => 120]],
      "timeSignatures" => [["measureIndex" => 0, "numerator" => 4, "denominator" => 4]],
      "keySignatures" => [],
      "tracks" => [[
        "id" => "t1",
        "name" => "Guitar",
        "connected" => true,
        "instrument" => [
          "kind" => "fretted",
          "instrumentId" => "guitar",
          "tuning" => [
            "strings" => [40, 45, 50, 55, 59, 64],
            "names" => ["E", "A", "D", "G", "B", "E"],
          ],
        ],
        "measures" => [[
          "clef" => "tab",
          "voices" => [[
            "notes" => [
              ["string" => 0, "fret" => 0, "duration" => ["base" => "quarter", "dots" => 0, "triplet" => false]],
              ["string" => 1, "fret" => 1, "duration" => ["base" => "quarter", "dots" => 0, "triplet" => false]],
              ["string" => 2, "fret" => 2, "duration" => ["base" => "quarter", "dots" => 0, "triplet" => false]],
              ["string" => 3, "fret" => 3, "duration" => ["base" => "quarter", "dots" => 0, "triplet" => false]],
            ],
          ]],
        ]],
      ]],
    ];
    $body = [
      "id" => $argv[2],
      "title" => $argv[3],
      "document" => $document,
    ];
    if ($argv[4] !== "") {
      $body["slug"] = $argv[4];
    }
    file_put_contents($argv[1], json_encode($body));
  ' "$1" "$2" "$3" "${4:-}"
}

# ============================================================================
printf '== boot ==\n'
# ============================================================================
# The TEF export bundle is a build artifact (gitignored) — build it
# here so the suite is self-contained (idempotent; ~1s).
if ! npm run build:tef-export --silent >/dev/null 2>&1; then
  echo 'FAIL  tef-export bundle build failed (npm run build:tef-export)'
  exit 1
fi

# Drift-guard parity (P3.5 review item 3): the PHP-side recomputation
# must agree with the build-time hash on a FRESH bundle — node wrote
# the manifest, PHP re-hashes the same inputs; the whole guard rests
# on the two hashes matching (a mismatch here means the build script
# and TefExportBridge::sourceDrift drifted apart).
DRIFT_REASON=$(REPO_ROOT="$REPO_ROOT" php -r '
  require getenv("REPO_ROOT") . "/src/server/bootstrap.php";
  $reason = StringTab\Server\TefExportBridge::sourceDrift(
    getenv("REPO_ROOT") . "/tools/tef-export/dist/cli.mjs"
  );
  echo $reason ?? "fresh";
' 2>&1)
if [[ "$DRIFT_REASON" == "fresh" ]]; then
  ok 'fresh bundle passes the drift guard (node/PHP hash parity)'
else
  fail "fresh bundle passes the drift guard — $DRIFT_REASON"
fi

PORT=$(find_free_port) || { echo 'free-port lookup failed'; exit 1; }
BASE="http://127.0.0.1:$PORT"
MAIL_TRANSPORT=log \
APP_URL="http://127.0.0.1:$PORT" \
php -S "127.0.0.1:$PORT" src/server/public/router.php >"$SERVER_LOG" 2>&1 &
SERVER_PID=$!
wait_for_health "$PORT" || { fail "server did not boot (see $SERVER_LOG)"; exit 1; }
ok "server booted on $BASE (pid $SERVER_PID)"

# Purge the rate-limiter buckets BEFORE any request: the buckets are
# DB-backed per-IP (02 Q7) and shared across runs/suites — a leftover
# hot window would 429 this run's public/share-lookup calls.
db_php '$db->exec("DELETE FROM rate_limits");' >/dev/null

seed_user "$USER_A" "${USER_A}@example.com"
seed_user "$USER_B" "${USER_B}@example.com"
seed_user "$USER_C" "${USER_C}@example.com" false
code=$(login "$JAR_A" "$USER_A")
check 'seed user A logs in' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
code=$(login "$JAR_B" "$USER_B")
check 'seed user B logs in' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
code=$(login "$JAR_C" "$USER_C")
check 'seed user C logs in' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 1. session gating on every share endpoint ==\n'
# ============================================================================
ID_PUBLIC=$(new_uuid)
write_song_body "$WORKDIR/song-public.json" "$ID_PUBLIC" "Public Song" "public-song"
code=$(api POST /api/songs -b "$JAR_A" -d @"$WORKDIR/song-public.json")
check 'setup: A creates the public song → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
SHARE_URL_BASE="$BASE/api/public/@$USER_A"

expect_curl 'POST share without session → 401' 401 "$BASE/api/songs/$ID_PUBLIC/share" \
  -X POST -H 'Content-Type: application/json' -d '{"grant":{"kind":"public"}}'
expect_curl 'PUT share without session → 401' 401 "$BASE/api/songs/$ID_PUBLIC/share/whatever" \
  -X PUT -H 'Content-Type: application/json' -d '{"allowDownload":true}'
expect_curl 'DELETE share without session → 401' 401 "$BASE/api/songs/$ID_PUBLIC/share/whatever" \
  -X DELETE
expect_curl 'GET shares without session → 401' 401 "$BASE/api/songs/$ID_PUBLIC/shares"
code=$(api GET "/api/songs/$ID_PUBLIC/shares")
check 'unauthenticated GET shares carries the code' "$([[ "$(json_field "$BODY" error.code)" == "unauthenticated" ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 2. public grant + idempotency + list ==\n'
# ============================================================================
code=$(api POST "/api/songs/$ID_PUBLIC/share" -b "$JAR_A" \
  -d '{"grant":{"kind":"public"}}')
check 'grant public → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
json_has 'share shape: id' '"id":"[0-9a-f-]\{36\}"'
json_has 'share shape: public grant' '"grant":{"kind":"public"}'
json_has 'share shape: allowDownload null by default' '"allowDownload":null'
json_has 'share shape: createdAt ISO-8601' '"createdAt":"[0-9]\{4\}-'
PUBLIC_SHARE_ID=$(json_field "$BODY" id)

code=$(api POST "/api/songs/$ID_PUBLIC/share" -b "$JAR_A" \
  -d '{"grant":{"kind":"public"}}')
check 're-grant public is idempotent → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
check 're-grant returns the SAME share id' \
  "$([[ "$(json_field "$BODY" id)" == "$PUBLIC_SHARE_ID" ]] && echo 0 || echo 1)"
SHARE_ROWS=$(db_php '
  $statement = $db->prepare("SELECT COUNT(*) AS n FROM shares WHERE song_id = ? AND grant_kind = ?");
  $statement->execute([$argv[1], "public"]);
  echo $statement->fetch()["n"];
' "$ID_PUBLIC")
check 'no stacked public grant row (dedup)' "$([[ "$SHARE_ROWS" == 1 ]] && echo 0 || echo 1)"

expect_curl 'GET shares lists the public grant → 200' 200 "$BASE/api/songs/$ID_PUBLIC/shares" -b "$JAR_A"
json_has 'shares envelope is {shares: [...]}' '"shares":\['
json_has 'shares list carries the public badge' '"grant":{"kind":"public"}'

# ============================================================================
printf '\n== 3. user grant by username ==\n'
# ============================================================================
code=$(api POST "/api/songs/$ID_PUBLIC/share" -b "$JAR_A" \
  -d "{\"grant\":{\"kind\":\"user\",\"username\":\"$USER_B\"}}")
check 'grant user B → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
json_has 'user grant carries the username' "\"username\":\"$USER_B\""
json_has 'user grant carries the display name' '"displayName":"Share Test'
USER_B_SHARE_ID=$(json_field "$BODY" id)

code=$(api POST "/api/songs/$ID_PUBLIC/share" -b "$JAR_A" \
  -d "{\"grant\":{\"kind\":\"user\",\"username\":\"$USER_B\"}}")
check 're-grant the same user is idempotent → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
check 're-grant returns the SAME share id' \
  "$([[ "$(json_field "$BODY" id)" == "$USER_B_SHARE_ID" ]] && echo 0 || echo 1)"

code=$(api POST "/api/songs/$ID_PUBLIC/share" -b "$JAR_A" \
  -d '{"grant":{"kind":"user","username":"no-such-user-here"}}')
check 'unknown username → 404' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"
json_has 'unknown username code is user_not_found' '"code":"user_not_found"'

code=$(api POST "/api/songs/$ID_PUBLIC/share" -b "$JAR_A" \
  -d "{\"grant\":{\"kind\":\"user\",\"username\":\"$USER_A\"}}")
check 'self-grant → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'self-grant message pinned' 'cannot share a song with its owner'

code=$(api POST "/api/songs/$ID_PUBLIC/share" -b "$JAR_A" \
  -d '{"grant":{"kind":"user"}}')
check 'user grant without username → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'username-required message pinned' 'grant.username is required'

# ============================================================================
printf '\n== 4. share-body validation ==\n'
# ============================================================================
code=$(api POST "/api/songs/$ID_PUBLIC/share" -b "$JAR_A" -d '{"grant":{"kind":"team"}}')
check 'unknown grant kind → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'grant kind message pinned' 'grant.kind must be'

code=$(api POST "/api/songs/$ID_PUBLIC/share" -b "$JAR_A" -d '{}')
check 'missing grant → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'grant shape message pinned' 'grant must be'

code=$(api POST "/api/songs/$ID_PUBLIC/share" -b "$JAR_A" \
  -d '{"grant":{"kind":"public"},"allowDownload":"yes"}')
check 'allowDownload wrong type → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'allowDownload type message pinned' 'allowDownload must be a boolean'

code=$(api POST "/api/songs/$ID_PUBLIC/share" -b "$JAR_A" \
  -d '{"grant":{"kind":"public"},"allowDownload":false}')
check 'public re-grant WITH override → 200 (idempotent, no update)' \
  "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
# Judgment: the idempotent path returns the EXISTING grant unmodified —
# the override lives in PUT (documented in ShareRoutes).
check 'idempotent re-grant did NOT mutate the override' \
  "$([[ "$(db_php '
    $statement = $db->prepare("SELECT allow_download FROM shares WHERE id = ?");
    $statement->execute([$argv[1]]);
    echo var_export($statement->fetch()["allow_download"] === null, true);
  ' "$PUBLIC_SHARE_ID")" == "true" ]] && echo 0 || echo 1)"

code=$(api PUT "/api/songs/$ID_PUBLIC/share/$PUBLIC_SHARE_ID" -b "$JAR_A" -d '{}')
check 'PUT without allowDownload key → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'PUT allowDownload-required message pinned' 'allowDownload is required'

code=$(api PUT "/api/songs/$ID_PUBLIC/share/$PUBLIC_SHARE_ID" -b "$JAR_A" \
  -d '{"allowDownload":"yes"}')
check 'PUT allowDownload wrong type → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 5. PUT override transitions + 404 scoping ==\n'
# ============================================================================
code=$(api PUT "/api/songs/$ID_PUBLIC/share/$PUBLIC_SHARE_ID" -b "$JAR_A" \
  -d '{"allowDownload":false}')
check 'PUT override false → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'override false on the wire' '"allowDownload":false'

code=$(api PUT "/api/songs/$ID_PUBLIC/share/$PUBLIC_SHARE_ID" -b "$JAR_A" \
  -d '{"allowDownload":true}')
check 'PUT override true → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'override true on the wire' '"allowDownload":true'

code=$(api PUT "/api/songs/$ID_PUBLIC/share/$PUBLIC_SHARE_ID" -b "$JAR_A" \
  -d '{"allowDownload":null}')
check 'PUT override null (clear) → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'override cleared on the wire' '"allowDownload":null'

code=$(api PUT "/api/songs/$ID_PUBLIC/share/no-such-share" -b "$JAR_A" \
  -d '{"allowDownload":true}')
check 'PUT unknown shareId → 404' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"
json_has 'unknown share code is not_found' '"code":"not_found"'

# A shareId belonging to ANOTHER song of the same owner → 404 (the
# share is scoped to the song in the path):
ID_OTHER=$(new_uuid)
write_song_body "$WORKDIR/song-other.json" "$ID_OTHER" "Other Song" "other-song"
api POST /api/songs -b "$JAR_A" -d @"$WORKDIR/song-other.json" >/dev/null
OTHER_SHARE_ID=$(api POST "/api/songs/$ID_OTHER/share" -b "$JAR_A" \
  -d '{"grant":{"kind":"public"}}' >/dev/null; json_field "$BODY" id)
code=$(api PUT "/api/songs/$ID_PUBLIC/share/$OTHER_SHARE_ID" -b "$JAR_A" \
  -d '{"allowDownload":true}')
check 'PUT cross-song shareId → 404' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"

# Foreign song: every share route reads 404 song_not_found (the
# ownership gate runs FIRST — existence not leaked, NFR-1):
code=$(api POST "/api/songs/$ID_PUBLIC/share" -b "$JAR_B" \
  -d '{"grant":{"kind":"public"}}')
check 'user B sharing on A song → 404' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"
json_has 'foreign share code is song_not_found' '"code":"song_not_found"'
expect_curl 'user B GET shares on A song → 404' 404 "$BASE/api/songs/$ID_PUBLIC/shares" -b "$JAR_B"
code=$(api PUT "/api/songs/$ID_PUBLIC/share/$PUBLIC_SHARE_ID" -b "$JAR_B" \
  -d '{"allowDownload":true}')
check 'user B PUT on A share → 404' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"
code=$(api DELETE "/api/songs/$ID_PUBLIC/share/$PUBLIC_SHARE_ID" -b "$JAR_B")
check 'user B DELETE on A share → 404' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 6. DELETE revoke + access loss ==\n'
# ============================================================================
# Grant B on a dedicated song, prove learn access, revoke, prove loss.
ID_REVOKE=$(new_uuid)
write_song_body "$WORKDIR/song-revoke.json" "$ID_REVOKE" "Revoke Me" "revoke-me"
api POST /api/songs -b "$JAR_A" -d @"$WORKDIR/song-revoke.json" >/dev/null
REVOKE_SHARE_ID=$(api POST "/api/songs/$ID_REVOKE/share" -b "$JAR_A" \
  -d "{\"grant\":{\"kind\":\"user\",\"username\":\"$USER_B\"}}" >/dev/null; json_field "$BODY" id)

expect_curl 'grantee B learns the song → 200' 200 "$SHARE_URL_BASE/revoke-me" -b "$JAR_B"

code=$(api DELETE "/api/songs/$ID_REVOKE/share/$REVOKE_SHARE_ID" -b "$JAR_A")
check 'revoke → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'revoke response {ok, id} shape' '"ok":true'
json_has 'revoke response carries the share id' "\"id\":\"$REVOKE_SHARE_ID\""

code=$(api DELETE "/api/songs/$ID_REVOKE/share/$REVOKE_SHARE_ID" -b "$JAR_A")
check 're-delete → 404' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"

expect_curl 'revoked grantee B loses access → 404' 404 "$SHARE_URL_BASE/revoke-me" -b "$JAR_B"
json_has 'revoked-grantee code is song_not_found' '"code":"song_not_found"'
expect_curl 'anonymous also 404s (user-granted, now grantless)' 404 "$SHARE_URL_BASE/revoke-me"

# ============================================================================
printf '\n== 7. GET shares owner view ==\n'
# ============================================================================
expect_curl 'GET shares → 200' 200 "$BASE/api/songs/$ID_PUBLIC/shares" -b "$JAR_A"
json_has 'shares list carries the user grant too' "\"username\":\"$USER_B\""
SHARE_COUNT=$(php -r '
  $data = json_decode(file_get_contents($argv[1]), true);
  echo count($data["shares"] ?? []);
' "$BODY")
check 'shares list has exactly 2 entries (public + user)' \
  "$([[ "$SHARE_COUNT" == 2 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 8. public learn endpoint + access rules ==\n'
# ============================================================================
# Public song, ANONYMOUS (no cookie at all):
expect_curl 'anonymous learns the public song → 200' 200 "$SHARE_URL_BASE/public-song"
json_has 'learn payload: song title' '"title":"Public Song"'
json_has 'learn payload: song slug' '"slug":"public-song"'
json_has 'learn payload: document rides along' '"document":{'
json_has 'learn payload: owner username' "\"username\":\"$USER_A\""
json_has 'learn payload: owner displayName' '"displayName":"Share Test'
json_has 'learn payload: access kind public' '"kind":"public"'
json_has 'learn payload: effective allowDownload (account default true)' '"allowDownload":true'
json_has 'learn payload: version is an int' '"version":[0-9]'
json_has 'learn payload: updatedAt ISO-8601' '"updatedAt":"[0-9]\{4\}-'
json_lacks 'learn payload omits accountId (not the owner surface)' '"accountId"'
json_lacks 'learn payload omits createdAt' '"createdAt"'

# User-granted song: grantee session vs everyone else.
ID_USERGRANT=$(new_uuid)
write_song_body "$WORKDIR/song-usergrant.json" "$ID_USERGRANT" "Granted Song" "granted-song"
api POST /api/songs -b "$JAR_A" -d @"$WORKDIR/song-usergrant.json" >/dev/null
api POST "/api/songs/$ID_USERGRANT/share" -b "$JAR_A" \
  -d "{\"grant\":{\"kind\":\"user\",\"username\":\"$USER_B\"}}" >/dev/null

expect_curl 'grantee B learns the user-granted song → 200' 200 \
  "$SHARE_URL_BASE/granted-song" -b "$JAR_B"
json_has 'grantee access kind is user' '"kind":"user"'

expect_curl 'anonymous on user-granted URL → 404' 404 "$SHARE_URL_BASE/granted-song"
json_has 'anonymous code is song_not_found' '"code":"song_not_found"'
expect_curl 'user C (non-grantee) → 404' 404 "$SHARE_URL_BASE/granted-song" -b "$JAR_C"
json_lacks 'non-grantee response leaks no song data' '"document"'

# Unknown username / unknown slug / unshared song / tombstoned:
expect_curl 'unknown username → 404' 404 "$BASE/api/public/@no-such-user/x-y-z"
expect_curl 'unknown slug → 404' 404 "$SHARE_URL_BASE/no-such-slug"
expect_curl 'shape-impossible slug → 404 (fast-path gate)' 404 "$SHARE_URL_BASE/AB"
ID_UNSHARED=$(new_uuid)
write_song_body "$WORKDIR/song-unshared.json" "$ID_UNSHARED" "Unshared Song" "unshared-song"
api POST /api/songs -b "$JAR_A" -d @"$WORKDIR/song-unshared.json" >/dev/null
expect_curl 'unshared song (no grants) → 404 (viewer surface is grants-only)' 404 \
  "$SHARE_URL_BASE/unshared-song"
ID_TOMBED=$(new_uuid)
write_song_body "$WORKDIR/song-tomb.json" "$ID_TOMBED" "Tombstoned Song" "tombstoned-song"
api POST /api/songs -b "$JAR_A" -d @"$WORKDIR/song-tomb.json" >/dev/null
api POST "/api/songs/$ID_TOMBED/share" -b "$JAR_A" -d '{"grant":{"kind":"public"}}' >/dev/null
api DELETE "/api/songs/$ID_TOMBED" -b "$JAR_A" >/dev/null
expect_curl 'tombstoned shared song → 404' 404 "$SHARE_URL_BASE/tombstoned-song"

# ============================================================================
printf '\n== 9. slug redirects (05 Q10 / 0002 plan step 4) ==\n'
# ============================================================================
ID_SLUG=$(new_uuid)
write_song_body "$WORKDIR/song-slug.json" "$ID_SLUG" "Slug Song" "origin-slug"
api POST /api/songs -b "$JAR_A" -d @"$WORKDIR/song-slug.json" >/dev/null
api POST "/api/songs/$ID_SLUG/share" -b "$JAR_A" -d '{"grant":{"kind":"public"}}' >/dev/null

# Rename away from origin-slug:
code=$(api PUT "/api/songs/$ID_SLUG" -b "$JAR_A" -d '{"version":1,"slug":"renamed-slug"}')
check 'rename the song → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"

# The OLD slug still resolves — to the CURRENT song (song.slug = new):
expect_curl 'old slug resolves → 200' 200 "$SHARE_URL_BASE/origin-slug"
json_has 'redirect response carries the CURRENT slug' '"slug":"renamed-slug"'
json_has 'redirect response is the same song' "\"id\":\"$ID_SLUG\""
expect_curl 'new slug resolves too → 200' 200 "$SHARE_URL_BASE/renamed-slug"

# A NEW song taking the history slug wins — the redirect entry is
# removed ("the new song wins", 03): the old slug now resolves to the
# TAKING song via its ACTIVE slug (the redirect no longer points at
# the old holder). The taker needs a grant of its own — an unshared
# song 404s at the grant layer regardless of redirects.
ID_TAKER=$(new_uuid)
write_song_body "$WORKDIR/song-taker.json" "$ID_TAKER" "Taker" "origin-slug"
code=$(api POST /api/songs -b "$JAR_A" -d @"$WORKDIR/song-taker.json")
check 'new song takes the history slug → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
api POST "/api/songs/$ID_TAKER/share" -b "$JAR_A" -d '{"grant":{"kind":"public"}}' >/dev/null
expect_curl 'old slug now resolves to the TAKING song → 200' 200 "$SHARE_URL_BASE/origin-slug"
json_has 'the taker owns the redirect now' "\"id\":\"$ID_TAKER\""
json_has 'the taker carries the slug verbatim' '"slug":"origin-slug"'

# Tombstoned redirect target → 404 (the redirect must not resurrect):
ID_HIST=$(new_uuid)
write_song_body "$WORKDIR/song-hist.json" "$ID_HIST" "History Song" "history-slug"
api POST /api/songs -b "$JAR_A" -d @"$WORKDIR/song-hist.json" >/dev/null
api POST "/api/songs/$ID_HIST/share" -b "$JAR_A" -d '{"grant":{"kind":"public"}}' >/dev/null
api PUT "/api/songs/$ID_HIST" -b "$JAR_A" -d '{"version":1,"slug":"history-new"}' >/dev/null
api DELETE "/api/songs/$ID_HIST" -b "$JAR_A" >/dev/null
expect_curl 'tombstoned redirect target → 404' 404 "$SHARE_URL_BASE/history-slug"

# ============================================================================
printf '\n== 10. viewer .tef endpoint + download toggles ==\n'
# ============================================================================
# Enabled (account default true, no override) → 200 + real TEF bytes.
# The binary rides its OWN file — $BODY/json_has are the JSON pair,
# and dumping .tef bytes (NULs included) through them is how the
# shell loses bytes and grep goes "binary".
TEF_FILE="$WORKDIR/tef-download.tef"
code=$(curl -s -o "$TEF_FILE" -D "$HEADERS" -w '%{http_code}' --max-time 15 \
  "$SHARE_URL_BASE/public-song/tef")
check 'tef download (enabled) → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
if grep -aqi '^Content-Type: application/octet-stream' "$HEADERS"; then
  ok 'tef response is octet-stream'
else
  fail 'tef response is octet-stream'
fi
if grep -aqi 'Content-Disposition: attachment; filename="public-song.tef"' "$HEADERS"; then
  ok 'tef Content-Disposition carries the slug stem'
else
  fail 'tef Content-Disposition carries the slug stem'
fi
TEF_MAGIC=$(php -r '
  $bytes = file_get_contents($argv[1]);
  echo substr($bytes, 56, 4);
' "$TEF_FILE")
check 'tef bytes carry the tbed magic at offset 56 (family.ts)' \
  "$([[ "$TEF_MAGIC" == "tbed" ]] && echo 0 || echo 1)"

# Account-wide default FALSE (user C's account is seeded so) → the
# public case 403s, the grantee case 403s, the owner surface is
# unaffected (the owner's own download is the app's client-side path —
# FR-2.2.1 — it never routes through this endpoint).
ID_DISABLED=$(new_uuid)
write_song_body "$WORKDIR/song-disabled.json" "$ID_DISABLED" "Disabled Song" "disabled-song"
api POST /api/songs -b "$JAR_C" -d @"$WORKDIR/song-disabled.json" >/dev/null
api POST "/api/songs/$ID_DISABLED/share" -b "$JAR_C" -d '{"grant":{"kind":"public"}}' >/dev/null
api POST "/api/songs/$ID_DISABLED/share" -b "$JAR_C" \
  -d "{\"grant\":{\"kind\":\"user\",\"username\":\"$USER_B\"}}" >/dev/null
C_URL_BASE="$BASE/api/public/@$USER_C"
expect_curl 'account-default-false: anonymous tef → 403' 403 "$C_URL_BASE/disabled-song/tef"
json_has '403 code is download_disabled' '"code":"download_disabled"'
expect_curl 'account-default-false: grantee tef → 403' 403 "$C_URL_BASE/disabled-song/tef" -b "$JAR_B"
json_has 'grantee 403 also download_disabled' '"code":"download_disabled"'
expect_curl 'account-default-false: learn still 200 (view is not gated)' 200 \
  "$C_URL_BASE/disabled-song"
json_has 'learn carries the effective flag false' '"allowDownload":false'

# Override TRUE beats the account default FALSE:
ID_DISABLED_SHARE=$(api POST "/api/songs/$ID_DISABLED/share" -b "$JAR_C" \
  -d '{"grant":{"kind":"public"}}' >/dev/null; json_field "$BODY" id)
code=$(api PUT "/api/songs/$ID_DISABLED/share/$ID_DISABLED_SHARE" -b "$JAR_C" \
  -d '{"allowDownload":true}')
check 'override true on a default-false song → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
expect_curl 'override true beats default false → tef 200' 200 "$C_URL_BASE/disabled-song/tef"

# Override FALSE under an account default TRUE → 403:
ID_ENABLED=$(new_uuid)
write_song_body "$WORKDIR/song-enabled.json" "$ID_ENABLED" "Enabled Song" "enabled-song"
api POST /api/songs -b "$JAR_A" -d @"$WORKDIR/song-enabled.json" >/dev/null
api POST "/api/songs/$ID_ENABLED/share" -b "$JAR_A" -d '{"grant":{"kind":"public"}}' >/dev/null
ENABLED_SHARE_ID=$(api POST "/api/songs/$ID_ENABLED/share" -b "$JAR_A" \
  -d '{"grant":{"kind":"public"}}' >/dev/null; json_field "$BODY" id)
code=$(api PUT "/api/songs/$ID_ENABLED/share/$ENABLED_SHARE_ID" -b "$JAR_A" \
  -d '{"allowDownload":false}')
check 'override false on a default-true song → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
expect_curl 'override false beats default true → tef 403' 403 "$SHARE_URL_BASE/enabled-song/tef"

# Grant resolution runs BEFORE the permission gate (02-pinned order):
# a non-grantee on a user-granted + disabled song gets 404, NOT 403.
# (A dedicated song with ONLY a user grant — disabled-song carries a
# public grant too, which would resolve for anonymous.)
ID_ORDER=$(new_uuid)
write_song_body "$WORKDIR/song-order.json" "$ID_ORDER" "Order Song" "order-song"
api POST /api/songs -b "$JAR_A" -d @"$WORKDIR/song-order.json" >/dev/null
ORDER_USER_SHARE=$(api POST "/api/songs/$ID_ORDER/share" -b "$JAR_A" \
  -d "{\"grant\":{\"kind\":\"user\",\"username\":\"$USER_B\"}}" >/dev/null; json_field "$BODY" id)
code=$(api PUT "/api/songs/$ID_ORDER/share/$ORDER_USER_SHARE" -b "$JAR_A" \
  -d '{"allowDownload":false}')
check 'order-setup: user grant override false → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
expect_curl 'non-grantee on disabled user-granted song → 404 NOT 403' 404 \
  "$SHARE_URL_BASE/order-song/tef"
json_has 'the order proof is song_not_found, not download_disabled' '"code":"song_not_found"'
expect_curl 'grantee on the same disabled song → 403 (the honest gate)' 403 \
  "$SHARE_URL_BASE/order-song/tef" -b "$JAR_B"
json_has 'grantee 403 is download_disabled' '"code":"download_disabled"'

# ============================================================================
printf '\n== 11. rate limiting (02 Q7 — dedicated low-limit instance) ==\n'
# ============================================================================
PORT_B=$(find_free_port) || PORT_B=""
if [[ -z "$PORT_B" ]]; then
  fail 'free-port lookup for the low-limit instance'
else
  BASE_B="http://127.0.0.1:$PORT_B"
  # Config/test seam: process env wins over .env (Config precedence).
  PUBLIC_RATE_LIMIT_PER_MIN=3 \
  SHARE_LOOKUP_RATE_LIMIT_PER_MIN=2 \
  MAIL_TRANSPORT=log \
  php -S "127.0.0.1:$PORT_B" src/server/public/router.php >"$SERVER_B_LOG" 2>&1 &
  SERVER_B_PID=$!
  if wait_for_health "$PORT_B"; then
    # Sessions are MySQL-backed — the main instance's cookies are
    # equally valid here (same DB). Buckets are shared DB rows too,
    # so purge before each sub-proof (the main instance's calls have
    # already warmed the 'public' bucket at the default limit).
    db_php '$db->exec("DELETE FROM rate_limits");' >/dev/null
    # --- PUBLIC bucket: learn + /tef share ONE bucket; the 4th call
    # 429s; authenticated requests count too (02 Q7). ---
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$BASE_B/api/public/@$USER_A/public-song")
    check 'public bucket: call 1 → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$BASE_B/api/public/@$USER_A/public-song/tef")
    check 'public bucket: call 2 (tef, SAME bucket) → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$BASE_B/api/public/@$USER_A/public-song")
    check 'public bucket: call 3 → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
    code=$(curl -s -o "$BODY" -D "$HEADERS" -w '%{http_code}' --max-time 5 \
      -b "$JAR_A" "$BASE_B/api/public/@$USER_A/public-song")
    check 'public bucket: call 4 (AUTHENTICATED) → 429 (auth is no exemption)' \
      "$([[ "$code" == 429 ]] && echo 0 || echo 1)"
    json_has '429 code is rate_limited' '"code":"rate_limited"'
    if grep -qi '^Retry-After:' "$HEADERS"; then
      ok '429 carries Retry-After'
    else
      fail '429 missing Retry-After'
    fi

    # --- SHARE_LOOKUP bucket: the username-resolution step inside
    # POST share; the 3rd user-grant call 429s. Public grants and
    # the other share routes ride NO bucket (proven below). ---
    db_php '$db->exec("DELETE FROM rate_limits");' >/dev/null
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -b "$JAR_A" \
      -X POST -H 'Content-Type: application/json' \
      -d "{\"grant\":{\"kind\":\"user\",\"username\":\"$USER_B\"}}" \
      "$BASE_B/api/songs/$ID_PUBLIC/share")
    check 'share-lookup: call 1 → 200/201' "$([[ "$code" == 200 || "$code" == 201 ]] && echo 0 || echo 1)"
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -b "$JAR_A" \
      -X POST -H 'Content-Type: application/json' \
      -d '{"grant":{"kind":"user","username":"no-such-user-here"}}' \
      "$BASE_B/api/songs/$ID_PUBLIC/share")
    check 'share-lookup: call 2 (unknown user) → 404 (not yet limited)' \
      "$([[ "$code" == 404 ]] && echo 0 || echo 1)"
    code=$(curl -s -o "$BODY" -w '%{http_code}' --max-time 5 -b "$JAR_A" \
      -X POST -H 'Content-Type: application/json' \
      -d "{\"grant\":{\"kind\":\"user\",\"username\":\"$USER_C\"}}" \
      "$BASE_B/api/songs/$ID_PUBLIC/share")
    check 'share-lookup: call 3 → 429' "$([[ "$code" == 429 ]] && echo 0 || echo 1)"
    json_has 'share-lookup 429 code is rate_limited' '"code":"rate_limited"'
    # The share surface itself stays OPEN while the lookup bucket is
    # hot (its own bucket, not the lookup's — 02 Q7 scoping):
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -b "$JAR_A" \
      "$BASE_B/api/songs/$ID_PUBLIC/shares")
    check 'GET shares is NOT limited by the lookup bucket' \
      "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -b "$JAR_A" \
      -X POST -H 'Content-Type: application/json' -d '{"grant":{"kind":"public"}}' \
      "$BASE_B/api/songs/$ID_PUBLIC/share")
    check 'public grant is NOT limited by the lookup bucket' \
      "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
    stop_server "$SERVER_B_PID" "$PORT_B"
    wait "$SERVER_B_PID" 2>/dev/null
    SERVER_B_PID=""
  else
    fail 'low-limit server did not boot'
    stop_server "$SERVER_B_PID" "$PORT_B"
    SERVER_B_PID=""
  fi
fi

# ============================================================================
printf '\n== 12. share ≠ lock + no write surface on the public namespace ==\n'
# ============================================================================
# The owner keeps editing after sharing:
code=$(api PUT "/api/songs/$ID_PUBLIC" -b "$JAR_A" \
  -d '{"version":1,"title":"Public Song Edited"}')
check 'owner PUT after sharing → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'version bumped to 2' '"version":2'
json_has 'title updated' '"title":"Public Song Edited"'
# The grantee never gets write access — the public namespace has no
# write routes at all (router: known path, wrong method → 405):
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -X POST \
  -H 'Content-Type: application/json' -d '{}' \
  "$SHARE_URL_BASE/public-song")
check 'POST on the public learn path → 405 (no write surface)' \
  "$([[ "$code" == 405 ]] && echo 0 || echo 1)"
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -X DELETE \
  "$SHARE_URL_BASE/public-song/tef")
check 'DELETE on the public tef path → 405' "$([[ "$code" == 405 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 13. per-account isolation recap on the share surface ==\n'
# ============================================================================
# (Proven in section 5: B's POST/PUT/DELETE/GET on A's song all 404
# song_not_found. Here: B sees NO trace of A's shares in B's own
# grant surfaces — B's shares list on B's OWN song is empty.)
ID_B_OWN=$(new_uuid)
write_song_body "$WORKDIR/song-b-own.json" "$ID_B_OWN" "B Own Song" "b-own-song"
api POST /api/songs -b "$JAR_B" -d @"$WORKDIR/song-b-own.json" >/dev/null
expect_curl 'B lists shares on B own song → 200' 200 "$BASE/api/songs/$ID_B_OWN/shares" -b "$JAR_B"
json_has 'B own song starts grantless' '"shares":\[\]'
json_lacks 'B list leaks no grant of A'"'"'s' "$PUBLIC_SHARE_ID"

# ============================================================================
printf '\n== 14. M1 — poisoned stored document: clean refusal, not a stack overflow ==\n'
# ============================================================================
# The API stores documents as opaque JSON — a malformed duration is
# storable, and the viewer .tef endpoint serializes STORED documents.
# The pre-fix serializer path recursed in gcd() until the stack died
# ("Maximum call stack size exceeded" in the log → an opaque 500 on a
# shared public song); the model guard + placement catch turn every
# malformed shape into a NAMED refusal (500 + a clean log line).
ID_POISON=$(new_uuid)
node -e '
  const body = {
    id: process.argv[1],
    title: "Poison Song",
    slug: "poison-song",
    document: {
      tempo: [{ measureIndex: 0, bpm: 120 }],
      timeSignatures: [{ measureIndex: 0, numerator: 4, denominator: 4 }],
      keySignatures: [],
      tracks: [{
        id: "t1", name: "Guitar", connected: true,
        instrument: { kind: "fretted", instrumentId: "guitar",
          tuning: { strings: [40, 45, 50, 55, 59, 64], names: ["E", "A", "D", "G", "B", "E"] } },
        measures: [{ clef: "tab", voices: [{ notes: [
          { string: 0, fret: 0, duration: 1 },
        ] }] }],
      }],
    },
  };
  process.stdout.write(JSON.stringify(body));
' "$ID_POISON" > "$WORKDIR/song-poison.json"
code=$(api POST /api/songs -b "$JAR_A" -d @"$WORKDIR/song-poison.json")
check 'setup: A creates the poisoned song → 201 (opaque JSON stores it)' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
api POST "/api/songs/$ID_POISON/share" -b "$JAR_A" -d '{"grant":{"kind":"public"}}' >/dev/null
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$SHARE_URL_BASE/poison-song/tef")
check 'poisoned duration: viewer tef → 500 (the refusal, not a crash)' "$([[ "$code" == 500 ]] && echo 0 || echo 1)"
if grep -q 'duration is not representable' "$SERVER_LOG"; then
  ok 'poisoned duration: the server log names the refusal'
else
  fail 'poisoned duration: the server log names the refusal'
fi
if grep -qi 'Maximum call stack' "$SERVER_LOG"; then
  fail 'poisoned duration: no stack overflow in the server log'
else
  ok 'poisoned duration: no stack overflow in the server log'
fi
# The learn payload still LOADS (the document is public data — only
# the serialization refuses; the view-side degradation is proven in
# tests/e2e-sync/sharing.spec.ts).
expect_curl 'poisoned duration: learn payload still 200' 200 "$SHARE_URL_BASE/poison-song"
json_has 'learn payload carries the malformed document verbatim' '"duration":1'

# ============================================================================
printf '\n----------------------------------------\n'
printf '%d passed, %d failed\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]] || exit 1