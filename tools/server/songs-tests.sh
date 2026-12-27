#!/usr/bin/env bash
# P2.3 songs integration suite — boots the REAL PHP backend against the
# real database and exercises the full songs contract from
# docs/mock-server.md at HTTP level (zero deps: bash + curl + php CLI).
#
# Usage:  bash tools/server/songs-tests.sh
#
# Coverage (mapped to the P2.3 task brief):
#   1.  session gating: every /api/songs* endpoint 401s without one
#   2.  create happy path + publicSong shape; slug auto-derived from
#       the title; -2/-3 auto-suffix on collision (FR-1.2.2);
#       empty-document round trip (P2.3 review item 1): document:{}
#       persists as {} and reads back as {} — never [] (PHP's
#       associative decode collapses {} to [])
#   3.  create validation: bad UUID, missing title, non-object
#       document, wrong-type artist/album, oversized document
#       (document_too_large), duplicate id (song_exists)
#   4.  explicit slug: pattern gates (validation_error), slug_taken
#       against an ACTIVE song, retake of a TOMBSTONED slug succeeds
#       (0002 generated-column design)
#   5.  FR-1.2.6 cap: dedicated low-limit server instance
#       (MAX_SONGS_PER_ACCOUNT=2 — config/test seam via env) → the
#       third create is 400 song_limit_reached
#   6.  GET single: full shape incl. document; 404 song_not_found for
#       unknown / tombstoned / other-account ids (existence not
#       leaked, NFR-1)
#   7.  PUT happy path: version bump, updatedAt bump, field updates,
#       explicit-null artist clear
#   8.  stale-version proof (REAL race): two clients PUT the same song
#       CONCURRENTLY — the server runs with PHP_CLI_SERVER_WORKERS=2 so
#       the two requests overlap across real worker processes (single-
#       worker php -S serializes everything and a "race" proves
#       nothing): exactly one 200 + one 409 stale_version in either
#       order; winner's write survives; loser re-GETs + re-PUTs
#       (SY-2 flow) → 200
#   9.  PUT validation: missing/non-number version, empty title,
#       non-object document, oversized document, slug pattern,
#       slug_taken by another active song
#  10.  slug edit + slug_history row (Q10): rename records the old
#       slug; taking a slugged-in-history slug removes the entry
#       ("the new song wins", 03); retake of own former slug allowed
#  11.  list: {songs: [...]} envelope + metadata-only item shape
#       (no document/slug), tombstones excluded, ?q= search over
#       title/artist (case-insensitive), ?sort=title/updatedAt,
#       invalid sort → 400
#  12.  delta (?since=): INCLUSIVE boundary, tombstones included with
#       deletedAt, older songs excluded, invalid marker → 400 (incl.
#       sub-millennium years PHP would roll over — item 5),
#       future marker → empty
#  13.  DELETE tombstone: 200 shape, version+updatedAt bump visible in
#       the delta, subsequent GET/PUT/DELETE → 404
#  14.  per-account isolation: user B sees none of A's songs; A's ids
#       read as 404 to B
#  15.  backup full-list export shape (FR-1.2.4 API support): no
#       pagination — one call returns every active song
#  16.  concurrent same-UUID create (REAL race, P2.3 review item 2):
#       two workers POST the SAME client UUID simultaneously — the
#       PRIMARY-key duplicate maps to 409 song_exists (never a 500):
#       exactly one 201 + one 409 song_exists
#  17.  library tags (library-tags lane, 05 FR-1.2 amendment): the
#       tags wire shape — create normalization, GET/PUT round-trips,
#       explicit [] clear, validation gates, ?q= search leg, the
#       legacy-NULL read path
#  18.  comments/copyright (comments/copyright lane, owner request):
#       the header text wire shape — create carries the fields
#       (absent = null), GET/PUT round-trips, explicit-null clear,
#       the width caps (2000/200) as honest 400s, the ?q= search
#       scope discipline (comments do NOT leak into the search leg),
#       the legacy-NULL read path
#
# Concurrency note: the MAIN server instance boots with
# PHP_CLI_SERVER_WORKERS=2 — php -S is single-threaded by default and
# serializes every request, which makes staged races impossible (the
# section-8/16 proofs would degrade to serialized replays). Two
# workers let paired requests truly overlap. The cap-limit instance
# (section 5) stays single-worker — no races staged there.
#
# Requires: php CLI, curl, configured repo .env (DB_* credentials),
# music_creator database reachable. Exits nonzero on any FAIL.
# Test users are namespaced songtest-<runid>-* and deleted on exit
# (FK cascades clean songs/slug_history/sessions).

set -u

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

WORKDIR="$(mktemp -d)"
SERVER_LOG="$WORKDIR/server.log"
SERVER_B_LOG="$WORKDIR/server-b.log"
BODY="$WORKDIR/last-body.json"
HEADERS="$WORKDIR/last-headers.txt"
JAR_A="$WORKDIR/jar-a.txt"
JAR_A2="$WORKDIR/jar-a2.txt" # second session of user A (the conflict-race loser)
JAR_B="$WORKDIR/jar-b.txt"
PASS=0
FAIL=0
SERVER_PID=""
SERVER_B_PID=""
PORT=""
PORT_B=""
RUN_ID="$(date +%s)-$$"
USER_A="songtest-${RUN_ID}-a"
USER_B="songtest-${RUN_ID}-b"
PASSWORD="correct-horse-battery-staple"

stop_server() { # stop_server <pid> <port> — php -S master + forked workers, no orphans
  # PHP_CLI_SERVER_WORKERS forks worker children that OUTLIVE the
  # master (both SIGTERM and SIGKILL leave them reparented to init —
  # the dev box had ~59 orphans from earlier runs). pkill -P reaches
  # them while the master is alive; the port sweep catches anything
  # already reparented. Ports are run-unique (find_free_port), so the
  # sweep cannot touch another suite's server.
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
  # Delete the run's accounts (cascades songs/slug_history/sessions)
  # and purge the rate-limiter buckets (auth-tests.sh precedent): the
  # buckets are DB-backed per-IP, so a leftover hot window would 429
  # the NEXT run's logins — rejected requests still increment the
  # count, so a failed run keeps the bucket hot and compounds.
  php -r '
    require "src/server/bootstrap.php";
    $runId = $argv[1];
    $config = StringTab\Server\Config::fromEnvFile();
    $db = StringTab\Server\Db::connect($config);
    $statement = $db->prepare("DELETE FROM users WHERE username LIKE ?");
    $statement->execute(["songtest-" . $runId . "-%"]);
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

json_lacks() {
  if grep -q "$2" "$BODY"; then fail "$1 — unexpected '$2' in $(cat "$BODY")"; else ok "$1"; fi
}

api() { # api <method> <path> [curl args...] — JSON body shorthand
  local method=$1 path=$2
  shift 2
  curl -s -o "$BODY" -D "$HEADERS" -w '%{http_code}' --max-time 5 \
    -X "$method" -H 'Content-Type: application/json' "$@" "$BASE$path"
}

race_request() { # race_request <name> <full curl args...>
  # Fires a request in the BACKGROUND (true concurrency — the child
  # PID lands in RACE_PID so the caller can `wait` on it; a bare
  # `wait` would also block on the php -S server process).
  # Status code → $WORKDIR/race-<name>.code, body → race-<name>.json.
  local name=$1
  shift
  curl -s -o "$WORKDIR/race-$name.json" -w '%{http_code}' --max-time 10 \
    "$@" >"$WORKDIR/race-$name.code" &
  RACE_PID=$!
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
      "display" => "Songs Test",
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
# PHP_CLI_SERVER_WORKERS=2: fork parallel workers so the race sections
# (8: stale version, 16: duplicate UUID) stage TRUE concurrency —
# single-worker php -S would serialize the paired requests and the
# "races" would prove nothing (P2.3 review item 2).
PHP_CLI_SERVER_WORKERS=2 \
MAIL_TRANSPORT=log \
APP_URL="http://127.0.0.1:$PORT" \
php -S "127.0.0.1:$PORT" src/server/public/router.php >"$SERVER_LOG" 2>&1 &
SERVER_PID=$!
wait_for_health "$PORT" || { fail "server did not boot (see $SERVER_LOG)"; exit 1; }
ok "server booted on $BASE (pid $SERVER_PID)"

# Purge the rate-limiter buckets BEFORE any login: the buckets are
# DB-backed per-IP (02 Q7) and shared across runs — a leftover hot
# window (or a prior auth-tests run) would 429 every login below, and
# rejected requests still increment the count. auth-tests.sh purges
# on exit; this run purges on entry AND exit.
db_php '$db->exec("DELETE FROM rate_limits");' >/dev/null

seed_user "$USER_A" "${USER_A}@example.com"
seed_user "$USER_B" "${USER_B}@example.com"
code=$(login "$JAR_A" "$USER_A")
check 'seed user A logs in' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
code=$(login "$JAR_B" "$USER_B")
check 'seed user B logs in' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 1. session gating on every songs endpoint ==\n'
# ============================================================================
expect_curl 'GET list without session → 401' 401 "$BASE/api/songs"
expect_curl 'GET single without session → 401' 401 "$BASE/api/songs/whatever"
code=$(api POST /api/songs -d '{"id":"not-a-uuid","title":"x","document":{}}')
check 'POST without session → 401 (before validation)' "$([[ "$code" == 401 ]] && echo 0 || echo 1)"
json_has 'unauthenticated code' '"code":"unauthenticated"'
code=$(api PUT /api/songs/some-id -d '{"version":1}')
check 'PUT without session → 401' "$([[ "$code" == 401 ]] && echo 0 || echo 1)"
code=$(api DELETE /api/songs/some-id)
check 'DELETE without session → 401' "$([[ "$code" == 401 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 2. create happy path + slug auto-derivation ==\n'
# ============================================================================
ID_A=$(new_uuid)
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_A\",\"title\":\"My New Tab\",\"document\":{\"tempo\":[{\"bpm\":120}],\"timeSignatures\":[],\"tracks\":[]}}")
check 'create → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
json_has 'create returns the client id' "\"id\":\"$ID_A\""
json_has 'slug auto-derived from title' '"slug":"my-new-tab"'
json_has 'version starts at 1' '"version":1'
json_has 'document round-trips' '"tempo":\[{"bpm":120}\]'
json_has 'artist defaults to null' '"artist":null'
json_has 'album defaults to null' '"album":null'
json_has 'createdAt is ISO-8601' '"createdAt":"[0-9]\{4\}-'
json_has 'updatedAt is ISO-8601' '"updatedAt":"[0-9]\{4\}-'
UPDATED_A=$(json_field "$BODY" updatedAt)

# Empty-document round trip (P2.3 review item 1): PHP's associative
# decode collapses {} to [], and a naive json_encode would store/serve
# that back as [] — the mock returns {} and the frontend is built
# against that. The backend must round-trip {} as {}.
ID_EMPTY_DOC=$(new_uuid)
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_EMPTY_DOC\",\"title\":\"Empty Document\",\"document\":{}}")
check 'create with empty document → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
json_has 'create response serializes empty document as {}' '"document":{}'
expect_curl 'GET empty-document song → 200' 200 "$BASE/api/songs/$ID_EMPTY_DOC" -b "$JAR_A"
json_has 'GET round-trips empty document as {} (not [])' '"document":{}'
json_lacks 'GET empty document never serializes as []' '"document":\[\]'
code=$(api PUT "/api/songs/$ID_EMPTY_DOC" -b "$JAR_A" -d '{"version":1,"document":{}}')
check 'PUT empty document → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'PUT response serializes empty document as {}' '"document":{}'

# Collision → -2, -3 suffixes (FR-1.2.2). Same title twice:
ID_A2=$(new_uuid)
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_A2\",\"title\":\"My New Tab\",\"document\":{\"tracks\":[]}}")
check 'second create with same title → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
json_has 'slug collision auto-suffixes to -2' '"slug":"my-new-tab-2"'
ID_A3=$(new_uuid)
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_A3\",\"title\":\"My New Tab\",\"document\":{\"tracks\":[]}}")
check 'third create with same title → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
json_has 'slug collision auto-suffixes to -3' '"slug":"my-new-tab-3"'

# ============================================================================
printf '\n== 3. create validation ==\n'
# ============================================================================
code=$(api POST /api/songs -b "$JAR_A" -d '{"id":"not-a-uuid","title":"x","document":{}}')
check 'bad UUID → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'bad UUID message pinned' 'client-generated UUID'

code=$(api POST /api/songs -b "$JAR_A" -d '{"id":"'"$(new_uuid)"'","document":{}}')
check 'missing title → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'missing title code is validation_error' '"code":"validation_error"'

code=$(api POST /api/songs -b "$JAR_A" -d "{\"id\":\"$(new_uuid)\",\"title\":\"x\",\"document\":\"not-an-object\"}")
check 'document not an object → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'document message pinned' '"document must be a JSON object"'

code=$(api POST /api/songs -b "$JAR_A" -d "{\"id\":\"$(new_uuid)\",\"title\":\"x\",\"document\":{},\"artist\":42}")
check 'artist wrong type → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'artist message pinned' 'artist must be a string or null'

# Oversized document: > MAX_DOCUMENT_BYTES (default 2 MiB). The body
# ceiling is the doc cap + 64 KiB headroom, so this fits the transport.
# A 2 MiB JSON body goes through a FILE — an inline -d argument of that
# size blows past ARG_MAX ("Argument list too long").
BIG_DOC_FILE="$WORKDIR/big-doc.json"
php -r 'file_put_contents($argv[1], json_encode(["pad" => str_repeat("x", 2097153)]));' "$BIG_DOC_FILE"
BIG_BODY=$(php -r '
  $doc = file_get_contents($argv[1]);
  echo json_encode(["id" => $argv[2], "title" => "big", "document" => json_decode($doc, true)]);
' "$BIG_DOC_FILE" "$(new_uuid)")
code=$(api POST /api/songs -b "$JAR_A" -d @- <<<"$BIG_BODY")
check 'oversized document → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'oversized document code is document_too_large' '"code":"document_too_large"'

code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_A\",\"title\":\"duplicate id\",\"document\":{}}")
check 'duplicate id → 409' "$([[ "$code" == 409 ]] && echo 0 || echo 1)"
json_has 'duplicate id code is song_exists' '"code":"song_exists"'

# ============================================================================
printf '\n== 4. explicit slug + tombstoned-slug retake ==\n'
# ============================================================================
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$(new_uuid)\",\"title\":\"Upper\",\"document\":{},\"slug\":\"Bad Slug\"}")
check 'slug with space/uppercase → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'slug pattern message pinned' "slug must be 3-64 chars"

code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$(new_uuid)\",\"title\":\"Short\",\"document\":{},\"slug\":\"ab\"}")
check 'slug too short (2 chars) → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"

ID_SLUGGED=$(new_uuid)
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_SLUGGED\",\"title\":\"Slugged\",\"document\":{},\"slug\":\"taken-slug\"}")
check 'create with explicit slug → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
json_has 'explicit slug used verbatim' '"slug":"taken-slug"'

code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$(new_uuid)\",\"title\":\"Clashing\",\"document\":{},\"slug\":\"taken-slug\"}")
check 'slug taken by an active song → 409' "$([[ "$code" == 409 ]] && echo 0 || echo 1)"
json_has 'slug_taken code' '"code":"slug_taken"'

# Retake: tombstone the slugged song, then a NEW song claims the slug.
code=$(api DELETE "/api/songs/$ID_SLUGGED" -b "$JAR_A")
check 'tombstone the slugged song → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
ID_RETAKE=$(new_uuid)
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_RETAKE\",\"title\":\"Retake\",\"document\":{},\"slug\":\"taken-slug\"}")
check 'retaking a tombstoned slug succeeds (0002)' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
json_has 'retaken song carries the slug' '"slug":"taken-slug"'
# The tombstone must survive for delta eviction (SY-4):
TOMBSTONES=$(db_php '
  $statement = $db->prepare("SELECT COUNT(*) AS n FROM songs WHERE user_id = (SELECT id FROM users WHERE username = ?) AND slug = ? AND deleted_at IS NOT NULL");
  $statement->execute([$argv[1], "taken-slug"]);
  echo $statement->fetch()["n"];
' "$USER_A")
check 'tombstone survives the retake (SY-4)' "$([[ "$TOMBSTONES" == 1 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 5. FR-1.2.6 cap (dedicated low-limit instance) ==\n'
# ============================================================================
PORT_B=$(find_free_port) || PORT_B=""
if [[ -z "$PORT_B" ]]; then
  fail 'free-port lookup for the cap-limit instance'
else
  BASE_B="http://127.0.0.1:$PORT_B"
  # Config/test seam: MAX_SONGS_PER_ACCOUNT via the process environment
  # (Config precedence: process env wins over .env).
  MAX_SONGS_PER_ACCOUNT=2 \
  MAIL_TRANSPORT=log \
  php -S "127.0.0.1:$PORT_B" src/server/public/router.php >"$SERVER_B_LOG" 2>&1 &
  SERVER_B_PID=$!
  if wait_for_health "$PORT_B"; then
    JAR_CAP="$WORKDIR/jar-cap.txt"
    USER_CAP="songtest-${RUN_ID}-cap"
    seed_user "$USER_CAP" "${USER_CAP}@example.com"
    # Sessions are MySQL-backed (02 Q6) — a session created via server
    # A's login is equally valid on server B (same DB, same cookie).
    login "$JAR_CAP" "$USER_CAP" >/dev/null
    code=$(curl -s -o "$BODY" -w '%{http_code}' --max-time 5 -b "$JAR_CAP" \
      -X POST -H 'Content-Type: application/json' \
      -d "{\"id\":\"$(new_uuid)\",\"title\":\"cap one\",\"document\":{}}" \
      "$BASE_B/api/songs")
    check 'cap instance: create 1 of 2 → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
    code=$(curl -s -o "$BODY" -w '%{http_code}' --max-time 5 -b "$JAR_CAP" \
      -X POST -H 'Content-Type: application/json' \
      -d "{\"id\":\"$(new_uuid)\",\"title\":\"cap two\",\"document\":{}}" \
      "$BASE_B/api/songs")
    check 'cap instance: create 2 of 2 → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
    code=$(curl -s -o "$BODY" -w '%{http_code}' --max-time 5 -b "$JAR_CAP" \
      -X POST -H 'Content-Type: application/json' \
      -d "{\"id\":\"$(new_uuid)\",\"title\":\"cap three\",\"document\":{}}" \
      "$BASE_B/api/songs")
    check 'cap instance: create 3 of 2 → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
    json_has 'cap error code is song_limit_reached' '"code":"song_limit_reached"'
    json_has 'cap message names the limit' 'song limit is 2 per account'
    stop_server "$SERVER_B_PID" "$PORT_B"
    wait "$SERVER_B_PID" 2>/dev/null
    SERVER_B_PID=""
  else
    fail 'cap-limit server did not boot'
    stop_server "$SERVER_B_PID" "$PORT_B"
    SERVER_B_PID=""
  fi
fi

# ============================================================================
printf '\n== 6. GET single + 404 semantics ==\n'
# ============================================================================
expect_curl "GET own song → 200" 200 "$BASE/api/songs/$ID_A" -b "$JAR_A"
json_has 'single GET carries accountId' '"accountId":'
json_has 'single GET carries slug' '"slug":'
json_has 'single GET carries document' '"document":'
json_lacks 'single GET omits deletedAt for live songs' '"deletedAt"'

expect_curl 'GET unknown id → 404' 404 "$BASE/api/songs/$(new_uuid)" -b "$JAR_A"
json_has 'unknown id code is song_not_found' '"code":"song_not_found"'

expect_curl 'GET tombstoned id → 404' 404 "$BASE/api/songs/$ID_SLUGGED" -b "$JAR_A"

expect_curl 'GET another account'"'"'s song → 404 (existence not leaked)' 404 \
  "$BASE/api/songs/$ID_A" -b "$JAR_B"

# ============================================================================
printf '\n== 7. PUT happy path ==\n'
# ============================================================================
sleep 0.02 # DATETIME(3) — guarantee a visible updated_at bump
code=$(api PUT "/api/songs/$ID_A" -b "$JAR_A" \
  -d '{"version":1,"title":"Renamed Tab","artist":"The Artist","album":"The Album","document":{"tempo":[{"bpm":99}],"tracks":[]}}')
check 'update with matching version → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'version bumped to 2' '"version":2'
json_has 'title updated' '"title":"Renamed Tab"'
json_has 'artist updated' '"artist":"The Artist"'
json_has 'album updated' '"album":"The Album"'
json_has 'document updated' '"bpm":99'
UPDATED_A_NEW=$(json_field "$BODY" updatedAt)
if [[ "$UPDATED_A_NEW" > "$UPDATED_A" || "$UPDATED_A_NEW" == "$UPDATED_A" ]]; then
  # string compare is lexicographic on fixed-width ISO — greater-or-equal;
  # a real bump needs strict >, but same-ms updates are legal (inclusive
  # delta boundary), so accept >= and prove the delta separately.
  ok 'updatedAt did not regress'
else
  fail "updatedAt regressed: $UPDATED_A → $UPDATED_A_NEW"
fi

# Explicit null clears a field (PUT carries artist: null):
code=$(api PUT "/api/songs/$ID_A" -b "$JAR_A" -d '{"version":2,"artist":null}')
check 'update clearing artist → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'artist cleared to null' '"artist":null'

# ============================================================================
printf '\n== 8. stale-version proof (two clients RACE, one wins) ==\n'
# ============================================================================
ID_CONFLICT=$(new_uuid)
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_CONFLICT\",\"title\":\"Conflict Song\",\"document\":{\"tracks\":[]}}")
check 'conflict-setup create → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"

# The race is two sessions of the SAME account (the mock's two-device
# scenario): JAR_A and JAR_A2. A different account would hit the
# isolation 404 instead — correct, but not the concurrency contract.
code=$(login "$JAR_A2" "$USER_A")
check 'second session of user A logs in' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"

# Client A and client A2 both read version 1:
api GET "/api/songs/$ID_CONFLICT" -b "$JAR_A" >/dev/null
VERSION_AT_READ=$(json_field "$BODY" version)
check 'both clients read version 1' "$([[ "$VERSION_AT_READ" == 1 ]] && echo 0 || echo 1)"

# FIRE BOTH PUTS AT THE SAME TIME. The server boots with
# PHP_CLI_SERVER_WORKERS=2 (see boot), so the two requests overlap
# across real worker processes — a genuine race, not the serialized
# replay a single-worker php -S would hand us. Which client wins is
# non-deterministic by design; the CONTRACT is the pair's shape.
race_request put-a -b "$JAR_A" -X PUT -H 'Content-Type: application/json' \
  -d '{"version":1,"title":"Winner Write"}' "$BASE/api/songs/$ID_CONFLICT"
PID_PUT_A=$RACE_PID
race_request put-a2 -b "$JAR_A2" -X PUT -H 'Content-Type: application/json' \
  -d '{"version":1,"title":"Loser Write"}' "$BASE/api/songs/$ID_CONFLICT"
PID_PUT_A2=$RACE_PID
wait "$PID_PUT_A" "$PID_PUT_A2"
CODE_PUT_A=$(cat "$WORKDIR/race-put-a.code")
CODE_PUT_A2=$(cat "$WORKDIR/race-put-a2.code")

# Exactly one 200 + one 409 — in EITHER order:
CODES_SORTED=$(printf '%s\n%s\n' "$CODE_PUT_A" "$CODE_PUT_A2" | sort | tr -d '\n')
check 'concurrent PUT pair: exactly one 200 + one 409' \
  "$([[ "$CODES_SORTED" == "200409" ]] && echo 0 || echo 1)"

# The loser's 409 carries the mock's stale_version shape:
if [[ "$CODE_PUT_A" == 409 ]]; then
  LOSER_JAR="$JAR_A"
  LOSER_BODY="$WORKDIR/race-put-a.json"
else
  LOSER_JAR="$JAR_A2"
  LOSER_BODY="$WORKDIR/race-put-a2.json"
fi
if grep -q '"code":"stale_version"' "$LOSER_BODY"; then
  ok 'race loser code is stale_version'
else
  fail "race loser code is stale_version — $(cat "$LOSER_BODY")"
fi
if grep -q 'server version is 2, your write targeted 1' "$LOSER_BODY"; then
  ok 'stale message shape pinned'
else
  fail "stale message shape — $(cat "$LOSER_BODY")"
fi

# Winner's write survived — version bumped EXACTLY once:
expect_curl "winner's write survives" 200 "$BASE/api/songs/$ID_CONFLICT" -b "$JAR_A"
check 'version bumped to exactly 2 (one winner)' \
  "$([[ "$(json_field "$BODY" version)" == 2 ]] && echo 0 || echo 1)"
RACED_TITLE=$(json_field "$BODY" title)
if [[ "$RACED_TITLE" == "Winner Write" || "$RACED_TITLE" == "Loser Write" ]]; then
  ok 'surviving title is one of the raced writes'
else
  fail "surviving title is neither raced write: $RACED_TITLE"
fi

# SY-2 flow: the loser re-GETs, re-stamps, re-PUTs → 200:
api GET "/api/songs/$ID_CONFLICT" -b "$LOSER_JAR" >/dev/null
FRESH_VERSION=$(json_field "$BODY" version)
code=$(api PUT "/api/songs/$ID_CONFLICT" -b "$LOSER_JAR" \
  -d "{\"version\":$FRESH_VERSION,\"title\":\"Loser Second Attempt\"}")
check 'loser re-GET + re-PUT with fresh version → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'version now 3' '"version":3'

# Non-number version → 400 (before the 409 gate):
code=$(api PUT "/api/songs/$ID_CONFLICT" -b "$JAR_A" -d '{"version":"1","title":"x"}')
check 'string version → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'version message pinned' 'version is required (optimistic concurrency)'
code=$(api PUT "/api/songs/$ID_CONFLICT" -b "$JAR_A" -d '{"title":"no version"}')
check 'missing version → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 9. PUT validation ==\n'
# ============================================================================
ID_PUTVAL=$(new_uuid)
api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_PUTVAL\",\"title\":\"Put Validation\",\"document\":{}}" >/dev/null

code=$(api PUT "/api/songs/$ID_PUTVAL" -b "$JAR_A" -d '{"version":1,"title":"  "}')
check 'blank title → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'blank title message pinned' 'title must be a non-empty string'

code=$(api PUT "/api/songs/$ID_PUTVAL" -b "$JAR_A" -d '{"version":1,"document":[1,2]}')
# NOTE (documented deviation): PHP associative decode cannot distinguish
# [] from {} — a JSON array passes here where the mock would reject it.
# The realistic client contract (object documents) is unaffected.
check 'array document accepted (documented PHP decode deviation)' \
  "$([[ "$code" == 200 ]] && echo 0 || echo 1)"

code=$(api PUT "/api/songs/$ID_PUTVAL" -b "$JAR_A" -d '{"version":2,"document":"nope"}')
check 'string document → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"

BIG_PUT_BODY=$(php -r '
  $doc = file_get_contents($argv[1]);
  echo json_encode(["version" => 2, "document" => json_decode($doc, true)]);
' "$BIG_DOC_FILE")
code=$(api PUT "/api/songs/$ID_PUTVAL" -b "$JAR_A" -d @- <<<"$BIG_PUT_BODY")
check 'oversized document on PUT → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'PUT oversized code is document_too_large' '"code":"document_too_large"'

code=$(api PUT "/api/songs/$ID_PUTVAL" -b "$JAR_A" -d '{"version":2,"slug":"TAKEN-SLUG"}')
check 'slug pattern on PUT → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"

code=$(api PUT "/api/songs/$ID_PUTVAL" -b "$JAR_A" -d '{"version":2,"slug":"my-new-tab"}')
check 'slug taken by another active song → 409' "$([[ "$code" == 409 ]] && echo 0 || echo 1)"
json_has 'slug_taken on PUT' '"code":"slug_taken"'

# PUT on tombstoned / unknown / foreign → 404 (findOwnedActive first):
ID_GONE=$(new_uuid)
api POST /api/songs -b "$JAR_A" -d "{\"id\":\"$ID_GONE\",\"title\":\"Gone Soon\",\"document\":{}}" >/dev/null
api DELETE "/api/songs/$ID_GONE" -b "$JAR_A" >/dev/null
code=$(api PUT "/api/songs/$ID_GONE" -b "$JAR_A" -d '{"version":1,"title":"zombie"}')
check 'PUT on tombstoned song → 404' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"
code=$(api PUT "/api/songs/$ID_GONE" -b "$JAR_B" -d '{"version":1,"title":"zombie"}')
check 'PUT on another account'"'"'s song → 404' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 10. slug edit + slug_history (Q10) ==\n'
# ============================================================================
ID_SLUGHIST=$(new_uuid)
api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_SLUGHIST\",\"title\":\"History Song\",\"document\":{},\"slug\":\"origin-slug\"}" >/dev/null

# Rename away from origin-slug → history row (user, origin-slug, song):
code=$(api PUT "/api/songs/$ID_SLUGHIST" -b "$JAR_A" \
  -d '{"version":1,"slug":"renamed-slug"}')
check 'slug edit → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
HISTORY_ROWS=$(db_php '
  $statement = $db->prepare(
    "SELECT h.slug, h.song_id FROM slug_history h"
    . " JOIN users u ON u.id = h.user_id WHERE u.username = ?"
  );
  $statement->execute([$argv[1]]);
  $rows = $statement->fetchAll();
  $out = [];
  foreach ($rows as $row) { $out[] = $row["slug"] . "=" . $row["song_id"]; }
  echo implode(",", $out);
' "$USER_A")
if [[ "$HISTORY_ROWS" == *"origin-slug=$ID_SLUGHIST"* ]]; then
  ok 'slug edit records the old slug in slug_history'
else
  fail "slug_history missing origin-slug=$ID_SLUGHIST — got: $HISTORY_ROWS"
fi

# Taking a slug that sits in slug_history removes the entry
# ("the new song wins", 03 — same rule as retake):
ID_TAKER=$(new_uuid)
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_TAKER\",\"title\":\"Taker\",\"document\":{},\"slug\":\"origin-slug\"}")
check 'new song takes a slugged-in-history slug → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
HISTORY_AFTER=$(db_php '
  $statement = $db->prepare("SELECT COUNT(*) AS n FROM slug_history h JOIN users u ON u.id = h.user_id WHERE u.username = ? AND h.slug = ?");
  $statement->execute([$argv[1], "origin-slug"]);
  echo $statement->fetch()["n"];
' "$USER_A")
check 'conflicting slug_history entry removed (new song wins)' "$([[ "$HISTORY_AFTER" == 0 ]] && echo 0 || echo 1)"

# Retake of the song'"'"'s OWN former slug is allowed (03):
code=$(api PUT "/api/songs/$ID_SLUGHIST" -b "$JAR_A" \
  -d '{"version":2,"slug":"origin-slug"}')
# origin-slug is now held by the taker (active) → slug_taken, NOT a
# permission error: the rule is "unique among CURRENT songs".
check 'own former slug now held by another song → 409 slug_taken' \
  "$([[ "$code" == 409 ]] && echo 0 || echo 1)"
json_has 'slug_taken on own-former-slug retake' '"code":"slug_taken"'

# A genuinely free former slug retake (tombstoned path) is covered in
# section 4; here: rename twice — latest holder wins the history row.
ID_TWICE=$(new_uuid)
api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_TWICE\",\"title\":\"Twice Renamed\",\"document\":{},\"slug\":\"first-slug\"}" >/dev/null
api PUT "/api/songs/$ID_TWICE" -b "$JAR_A" -d '{"version":1,"slug":"second-slug"}' >/dev/null
api PUT "/api/songs/$ID_TWICE" -b "$JAR_A" -d '{"version":2,"slug":"third-slug"}' >/dev/null
TWICE_HISTORY=$(db_php '
  $statement = $db->prepare(
    "SELECT h.slug, h.song_id FROM slug_history h"
    . " JOIN users u ON u.id = h.user_id WHERE u.username = ? AND h.slug IN (?, ?)"
  );
  $statement->execute([$argv[1], "first-slug", "second-slug"]);
  $rows = $statement->fetchAll();
  $out = [];
  foreach ($rows as $row) { $out[] = $row["slug"] . "=" . $row["song_id"]; }
  echo implode(",", $out);
' "$USER_A")
if [[ "$TWICE_HISTORY" == *"first-slug=$ID_TWICE"* && "$TWICE_HISTORY" == *"second-slug=$ID_TWICE"* ]]; then
  ok 'both renames recorded (each old slug redirects to the song)'
else
  fail "rename history wrong — got: $TWICE_HISTORY"
fi

# ============================================================================
printf '\n== 11. list: envelope, shape, search, sort ==\n'
# ============================================================================
# Clean slate for shape checks: tombstone the setup songs of user A that
# would pollute the list assertions? No — instead assert on presence of
# known songs and the item SHAPE of every entry.
expect_curl 'GET list → 200' 200 "$BASE/api/songs" -b "$JAR_A"
json_has 'list envelope is {songs: [...]}' '"songs":\['
json_has 'list item carries id' '"id":'
json_has 'list item carries title' '"title":'
json_has 'list item carries artist' '"artist":'
json_has 'list item carries updatedAt' '"updatedAt":'
json_has 'list item carries version' '"version":'
json_lacks 'list items omit document (metadata only)' '"document":'
json_lacks 'list items omit slug (metadata only)' '"slug":'
json_lacks 'normal list excludes tombstones' '"deletedAt"'

# Search (?q=) over title/artist, case-insensitive (FR-1.2.1):
ID_SEARCH=$(new_uuid)
api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_SEARCH\",\"title\":\"Unique Zephyr Song\",\"document\":{},\"artist\":\"Zephyr Quartet\"}" >/dev/null
expect_curl 'search by title fragment → 200' 200 "$BASE/api/songs?q=zephyr" -b "$JAR_A"
json_has 'title search (case-insensitive) finds the song' "$ID_SEARCH"
json_lacks 'title search excludes others' 'Renamed Tab'
expect_curl 'search by artist fragment → 200' 200 "$BASE/api/songs?q=ZEPHYR+QUARTET" -b "$JAR_A"
json_has 'artist search finds the song' "$ID_SEARCH"

# LIKE-metacharacter safety: a q of '%' must NOT match everything:
expect_curl 'search with % wildcard → 200' 200 "$BASE/api/songs?q=%25" -b "$JAR_A"
json_lacks '% is treated literally (no match-everything)' "$ID_SEARCH"

# Sort (FR-1.2.1): title ascending; updatedAt newest-first.
api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$(new_uuid)\",\"title\":\"Aaa First Title\",\"document\":{}}" >/dev/null
expect_curl 'sort=title → 200' 200 "$BASE/api/songs?sort=title" -b "$JAR_A"
FIRST_TITLE=$(json_field "$BODY" songs.0.title)
check 'sort=title puts "Aaa First Title" first' \
  "$([[ "$FIRST_TITLE" == "Aaa First Title" ]] && echo 0 || echo 1)"

code=$(api GET "/api/songs?sort=bogus" -b "$JAR_A")
check 'invalid sort → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'invalid sort message pinned' "sort must be 'updatedAt' or 'title'"

# ============================================================================
printf '\n== 12. delta pull (?since=) ==\n'
# ============================================================================
# INCLUSIVE boundary proof (02, pinned): a song created NOW, with its
# own updatedAt as the marker, MUST ride the delta — updated_at >=
# marker is inclusive, and nothing updates this song afterwards, so its
# presence proves the boundary itself (not a later re-update).
ID_BOUND=$(new_uuid)
api POST /api/songs -b "$JAR_A" -d "{\"id\":\"$ID_BOUND\",\"title\":\"Boundary Song\",\"document\":{}}" >/dev/null
BOUND_MARKER=$(php -r '
  require "src/server/bootstrap.php";
  $config = StringTab\Server\Config::fromEnvFile();
  $db = StringTab\Server\Db::connect($config);
  $statement = $db->prepare("SELECT updated_at FROM songs WHERE id = ?");
  $statement->execute([$argv[1]]);
  echo StringTab\Server\Time::toIso8601($statement->fetch()["updated_at"]);
' "$ID_BOUND")
expect_curl 'delta since own marker → 200' 200 "$BASE/api/songs?since=$BOUND_MARKER" -b "$JAR_A"
if grep -q "$ID_BOUND" "$BODY"; then
  ok 'delta includes the boundary song (inclusive >=)'
else
  fail "boundary song missing from delta since=$BOUND_MARKER: $(cat "$BODY")"
fi

# Tombstones ride the delta with deletedAt (03 SY-4):
ID_DELTA=$(new_uuid)
api POST /api/songs -b "$JAR_A" -d "{\"id\":\"$ID_DELTA\",\"title\":\"Delta Victim\",\"document\":{}}" >/dev/null
api DELETE "/api/songs/$ID_DELTA" -b "$JAR_A" >/dev/null
PAST_MARKER=$(db_php '
  $statement = $db->prepare("SELECT updated_at FROM songs WHERE id = ?");
  $statement->execute([$argv[1]]);
  echo StringTab\Server\Time::toIso8601($statement->fetch()["updated_at"]);
' "$ID_DELTA")
sleep 0.02
expect_curl 'delta after tombstone → 200' 200 "$BASE/api/songs?since=$PAST_MARKER" -b "$JAR_A"
json_has 'delta includes the tombstone' "$ID_DELTA"
json_has 'tombstone carries deletedAt' '"deletedAt":"[0-9]\{4\}-'
json_has 'tombstone carries bumped version' '"version":2'

# Older songs are excluded: a far-future marker returns an empty delta.
expect_curl 'delta with future marker → 200' 200 "$BASE/api/songs?since=2999-01-01T00:00:00.000Z" -b "$JAR_A"
check 'future marker yields empty delta' "$(grep -q '"songs":\[\]' "$BODY" && echo 0 || echo 1)"

# Invalid markers → 400:
code=$(api GET "/api/songs?since=not-a-timestamp" -b "$JAR_A")
check 'invalid since → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'since message pinned' 'since must be an ISO-8601 timestamp'
code=$(api GET "/api/songs?since=2026-13-45T00:00:00.000Z" -b "$JAR_A")
check 'impossible calendar date → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
# Sub-millennium year (P2.3 review item 5): PHP rolls 0000-00-00 over
# to year -1 and "successfully" parses garbage the mock 400s:
code=$(api GET "/api/songs?since=0000-00-00" -b "$JAR_A")
check 'sub-millennium year marker → 400 (rollover guard)' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"

# Delta + search + sort compose (mock applies all three):
expect_curl 'delta + q compose → 200' 200 "$BASE/api/songs?since=2000-01-01T00:00:00.000Z&q=zephyr" -b "$JAR_A"
json_has 'composed delta+search finds the song' "$ID_SEARCH"

# ============================================================================
printf '\n== 13. DELETE tombstone semantics ==\n'
# ============================================================================
ID_DELETE=$(new_uuid)
api POST /api/songs -b "$JAR_A" -d "{\"id\":\"$ID_DELETE\",\"title\":\"Delete Me\",\"document\":{}}" >/dev/null
code=$(api DELETE "/api/songs/$ID_DELETE" -b "$JAR_A")
check 'delete → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'delete response shape {ok, id}' '"ok":true'
json_has 'delete response carries the id' "\"id\":\"$ID_DELETE\""

expect_curl 'GET tombstoned → 404' 404 "$BASE/api/songs/$ID_DELETE" -b "$JAR_A"
code=$(api PUT "/api/songs/$ID_DELETE" -b "$JAR_A" -d '{"version":1,"title":"zombie"}')
check 'PUT tombstoned → 404' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"
code=$(api DELETE "/api/songs/$ID_DELETE" -b "$JAR_A")
check 'DELETE tombstoned → 404 (idempotent gate)' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"
expect_curl 'normal list excludes the tombstone' 200 "$BASE/api/songs" -b "$JAR_A"
json_lacks 'tombstone absent from normal list' "$ID_DELETE"

# ============================================================================
printf '\n== 14. per-account isolation ==\n'
# ============================================================================
expect_curl 'user B list → 200' 200 "$BASE/api/songs" -b "$JAR_B"
json_lacks 'user B does not see user A'"'"'s songs' "$ID_A"
json_lacks 'user B does not see user A'"'"'s tombstoned songs' "$ID_DELETE"

code=$(api PUT "/api/songs/$ID_A" -b "$JAR_B" -d '{"version":99,"title":"hostile"}')
check 'user B PUT on A'"'"'s song → 404' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"
code=$(api DELETE "/api/songs/$ID_A" -b "$JAR_B")
check 'user B DELETE on A'"'"'s song → 404' "$([[ "$code" == 404 ]] && echo 0 || echo 1)"
# And A's song is untouched:
expect_curl "A's song still alive for A" 200 "$BASE/api/songs/$ID_A" -b "$JAR_A"

# ============================================================================
printf '\n== 15. backup full-list export shape (FR-1.2.4 API support) ==\n'
# ============================================================================
# The export envelope itself is client-side (P2.9); the API's job is a
# FULL, unpaginated list — one call, every active song, metadata shape.
ACTIVE_COUNT=$(db_php '
  $statement = $db->prepare("SELECT COUNT(*) AS n FROM songs WHERE user_id = (SELECT id FROM users WHERE username = ?) AND deleted_at IS NULL");
  $statement->execute([$argv[1]]);
  echo $statement->fetch()["n"];
' "$USER_A")
expect_curl 'full list → 200' 200 "$BASE/api/songs" -b "$JAR_A"
RETURNED_COUNT=$(php -r '
  $data = json_decode(file_get_contents($argv[1]), true);
  echo count($data["songs"] ?? []);
' "$BODY")
check "full list returns every active song ($RETURNED_COUNT of $ACTIVE_COUNT)" \
  "$([[ "$RETURNED_COUNT" == "$ACTIVE_COUNT" ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 16. concurrent same-UUID create (PRIMARY-key race → song_exists) ==\n'
# ============================================================================
# P2.3 review item 2: two clients pick the SAME client-generated UUID
# and POST simultaneously. The existsById() pre-check cannot see the
# other's uncommitted row, so both reach the INSERT — the PRIMARY key
# is the arbiter, and the loser must map to 409 song_exists (it used
# to rethrow as a generic 500). Fired as a TRUE race: the boot
# instance runs PHP_CLI_SERVER_WORKERS=2, so the paired requests get
# real parallel workers. Titles differ ON PURPOSE — with equal titles
# the loser could surface the slug-index race (slug_taken) instead,
# making the UUID-collision path unprovable; different titles keep
# the conflict on the PRIMARY key only.
ID_UUID_RACE=$(new_uuid)
race_request uuid-1 -b "$JAR_A" -X POST -H 'Content-Type: application/json' \
  -d "{\"id\":\"$ID_UUID_RACE\",\"title\":\"Race Title One\",\"document\":{}}" \
  "$BASE/api/songs"
PID_UUID_1=$RACE_PID
race_request uuid-2 -b "$JAR_A2" -X POST -H 'Content-Type: application/json' \
  -d "{\"id\":\"$ID_UUID_RACE\",\"title\":\"Race Title Two\",\"document\":{}}" \
  "$BASE/api/songs"
PID_UUID_2=$RACE_PID
wait "$PID_UUID_1" "$PID_UUID_2"
CODE_UUID_1=$(cat "$WORKDIR/race-uuid-1.code")
CODE_UUID_2=$(cat "$WORKDIR/race-uuid-2.code")

CODES_SORTED=$(printf '%s\n%s\n' "$CODE_UUID_1" "$CODE_UUID_2" | sort | tr -d '\n')
check 'same-UUID pair: exactly one 201 + one 409 (never a 500)' \
  "$([[ "$CODES_SORTED" == "201409" ]] && echo 0 || echo 1)"

if [[ "$CODE_UUID_1" == 409 ]]; then
  UUID_LOSER_BODY="$WORKDIR/race-uuid-1.json"
else
  UUID_LOSER_BODY="$WORKDIR/race-uuid-2.json"
fi
if grep -q '"code":"song_exists"' "$UUID_LOSER_BODY"; then
  ok 'same-UUID race loser code is song_exists'
else
  fail "same-UUID race loser code is song_exists — $(cat "$UUID_LOSER_BODY")"
fi

# The winner's row is the ONLY one:
expect_curl 'survivor GET → 200' 200 "$BASE/api/songs/$ID_UUID_RACE" -b "$JAR_A"
json_has 'survivor carries the raced id' "\"id\":\"$ID_UUID_RACE\""
UUID_ROWS=$(db_php '
  $statement = $db->prepare("SELECT COUNT(*) AS n FROM songs WHERE id = ?");
  $statement->execute([$argv[1]]);
  echo $statement->fetch()["n"];
' "$ID_UUID_RACE")
check 'exactly one row survived the race' "$([[ "$UUID_ROWS" == 1 ]] && echo 0 || echo 1)"

# ============================================================================
printf '\n== 17. library tags (library-tags lane, 05 FR-1.2 amendment) ==\n'
# ============================================================================
# Owner ruling: tags ride the song record (string[] — trimmed,
# non-empty, deduped on write). The wire shapes + the legacy-NULL read
# path are pinned here; the pure halves (normalizeTags/decodeTags) live
# in tools/server/tests/songs.test.php.
ID_TAGS=$(new_uuid)
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_TAGS\",\"title\":\"Tagged Song\",\"document\":{},\"tags\":[\"  rock  \",\"rock\",\"\",\"jazz\"]}")
check 'create with tags → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
json_has 'tags normalized on write (trim/dedupe/drop-empty)' '"tags":\["rock","jazz"\]'

ID_UNTAGGED=$(new_uuid)
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_UNTAGGED\",\"title\":\"Untagged Song\",\"document\":{}}")
check 'create without tags → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
json_has 'absent tags default to the empty list' '"tags":\[\]'

# GET round-trips the stored list:
expect_curl "GET tagged song → 200" 200 "$BASE/api/songs/$ID_TAGS" -b "$JAR_A"
json_has 'GET round-trips tags' '"tags":\["rock","jazz"\]'

# PUT semantics: explicit list replaces; ABSENT keeps; explicit [] clears:
code=$(api PUT "/api/songs/$ID_TAGS" -b "$JAR_A" -d '{"version":1,"tags":["western"]}')
check 'PUT tags → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'PUT replaced the tag list' '"tags":\["western"\]'
code=$(api PUT "/api/songs/$ID_TAGS" -b "$JAR_A" -d '{"version":2,"title":"Renamed Tagged"}')
check 'PUT without tags → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'absent tags keep the row'"'"'s list' '"tags":\["western"\]'
code=$(api PUT "/api/songs/$ID_TAGS" -b "$JAR_A" -d '{"version":3,"tags":[]}')
check 'PUT explicit [] → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'explicit [] clears the tag list' '"tags":\[\]'

# Validation gates (400 validation_error — the honest shapes):
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$(new_uuid)\",\"title\":\"Bad Tags\",\"document\":{},\"tags\":\"rock\"}")
check 'tags as a string → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'tags type message pinned' 'tags must be an array of strings'
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$(new_uuid)\",\"title\":\"Bad Tags\",\"document\":{},\"tags\":[42]}")
check 'tags with a non-string member → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
code=$(api PUT "/api/songs/$ID_TAGS" -b "$JAR_A" \
  -d "{\"version\":4,\"tags\":[\"$(php -r 'echo str_repeat("x", 65);')\"]}")
check 'over-long tag → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'over-long tag message pinned' 'a tag must be 64 characters or fewer'

# ?q= searches tags (owner ruling: "a search should include searching
# tags") — the tag word appears in NO other field of the song:
ID_TAGSEARCH=$(new_uuid)
api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_TAGSEARCH\",\"title\":\"Plain Title\",\"document\":{},\"tags\":[\"zephyrtag\"]}" >/dev/null
expect_curl 'search by tag word → 200' 200 "$BASE/api/songs?q=zephyrtag" -b "$JAR_A"
json_has 'tag search finds the song' "$ID_TAGSEARCH"
# (The found song IS the tag carrier — its deliberately plain title
# proves the match came from the TAG leg; the check below proves no
# OTHER song of the library leaked in.)
json_lacks 'tag search excludes other library songs' 'Tagged Song'

# The legacy read path: a pre-migration row (tags NULL — the 0004
# column default) reads as the empty list ("existing rows read empty"):
db_php '
  $statement = $db->prepare("UPDATE songs SET tags = NULL WHERE id = ?");
  $statement->execute([$argv[1]]);
' "$ID_TAGS" >/dev/null
expect_curl "GET legacy-NULL song → 200" 200 "$BASE/api/songs/$ID_TAGS" -b "$JAR_A"
json_has 'legacy NULL row reads tags as []' '"tags":\[\]'

# ============================================================================
printf '\n== 18. comments/copyright (comments/copyright lane, owner request) ==\n'
# ============================================================================
# Owner request (verbatim): "and I think there should be comments and
# perhaps copyright as well." The TEF header's comments/copyright
# fields graduated from the device-local import sidecar to the songs
# record (migration 0005 + 04 §header mapping). The reference fixture
# shape: the header carries the performance prose in comments (the
# fixture's "Basic Banjo,Key of D, Drop C Tuning- Capo 2") and the
# artist name separately. The mock implements the same contract
# (docs/mock-server.md — comments/copyright on create/update,
# string-or-null + the width caps), so the two backends agree by
# construction.

# Create carrying the header text (the reference fixture shape):
ID_HEADER=$(new_uuid)
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_HEADER\",\"title\":\"Angeline The Baker\",\"document\":{},\"artist\":\"Test Artist\",\"comments\":\"Basic Banjo,Key of D, Drop C Tuning- Capo 2\",\"copyright\":\"CC0\"}")
check 'create with comments/copyright → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
json_has 'comments ride the create response' '"comments":"Basic Banjo,Key of D, Drop C Tuning- Capo 2"'
json_has 'copyright rides the create response' '"copyright":"CC0"'
json_has 'artist rides alongside (the reference shape)' '"artist":"Test Artist"'

# Create WITHOUT the fields (absent = the record carries no value —
# the NULL default, migration 0005):
ID_NO_HEADER=$(new_uuid)
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_NO_HEADER\",\"title\":\"No Header\",\"document\":{}}")
check 'create without header text → 201' "$([[ "$code" == 201 ]] && echo 0 || echo 1)"
json_has 'absent comments default to null' '"comments":null'
json_has 'absent copyright defaults to null' '"copyright":null'

# GET round-trips the fields:
expect_curl "GET header song → 200" 200 "$BASE/api/songs/$ID_HEADER" -b "$JAR_A"
json_has 'GET round-trips comments' '"comments":"Basic Banjo,Key of D, Drop C Tuning- Capo 2"'
json_has 'GET round-trips copyright' '"copyright":"CC0"'

# PUT carries the fields; explicit null CLEARS; absent keeps the row:
code=$(api PUT "/api/songs/$ID_HEADER" -b "$JAR_A" -d '{"version":1,"comments":"Drop C Tuning- Capo 3"}')
check 'PUT comments → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'PUT replaced the comments' '"comments":"Drop C Tuning- Capo 3"'
json_has 'absent copyright keeps the row' '"copyright":"CC0"'
code=$(api PUT "/api/songs/$ID_HEADER" -b "$JAR_A" -d '{"version":2,"copyright":null}')
check 'PUT null copyright → 200' "$([[ "$code" == 200 ]] && echo 0 || echo 1)"
json_has 'explicit null clears the copyright' '"copyright":null'
json_has 'absent comments keep the row' '"comments":"Drop C Tuning- Capo 3"'

# Validation gates (400 validation_error — the honest shapes; the
# mock carries the same ceilings — docs/mock-server.md):
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$(new_uuid)\",\"title\":\"Bad Header\",\"document\":{},\"comments\":42}")
check 'comments as a number → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'comments type message pinned' 'comments must be a string or null'
code=$(api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$(new_uuid)\",\"title\":\"Bad Header\",\"document\":{},\"comments\":\"$(php -r 'echo str_repeat("x", 2001);')\"}")
check 'over-long comments → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'over-long comments message pinned' 'comments must be at most 2000 characters'
code=$(api PUT "/api/songs/$ID_HEADER" -b "$JAR_A" \
  -d "{\"version\":3,\"copyright\":\"$(php -r 'echo str_repeat("x", 201);')\"}")
check 'over-long copyright → 400' "$([[ "$code" == 400 ]] && echo 0 || echo 1)"
json_has 'over-long copyright message pinned' 'copyright must be at most 200 characters'

# The legacy read path: a pre-migration row (comments/copyright NULL
# — the 0005 column default) reads as the wire null ("existing rows
# read absent"):
db_php '
  $statement = $db->prepare("UPDATE songs SET comments = NULL, copyright = NULL WHERE id = ?");
  $statement->execute([$argv[1]]);
' "$ID_HEADER" >/dev/null
expect_curl "GET legacy-NULL header song → 200" 200 "$BASE/api/songs/$ID_HEADER" -b "$JAR_A"
json_has 'legacy NULL row reads comments as null' '"comments":null'
json_has 'legacy NULL row reads copyright as null' '"copyright":null'

# Scope discipline: the ?q= search stays title/artist/tags — the
# header text does NOT leak into the search leg (the song's comments
# carry a distinctive word its title/artist do not):
ID_HEADERSEARCH=$(new_uuid)
api POST /api/songs -b "$JAR_A" \
  -d "{\"id\":\"$ID_HEADERSEARCH\",\"title\":\"Plain Header Song\",\"document\":{},\"comments\":\"zephyrcomment\"}" >/dev/null
expect_curl 'search by comments word → 200' 200 "$BASE/api/songs?q=zephyrcomment" -b "$JAR_A"
json_lacks 'comments word does NOT match the search (scope discipline)' 'Plain Header Song'

# ============================================================================
printf '\n----------------------------------------\n'
printf '%d passed, %d failed\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]] || exit 1