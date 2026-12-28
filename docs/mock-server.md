# Mock Server (P0.6)

An in-memory stand-in for the StringTab backend, so Phase 1/2 UI work
never blocks on the LAMP host. The real backend is PHP + MySQL on our
LAMP stack (specs/02 §Backend, specs/06); this mock implements the
**API contract surface relevant to the shipped phases** — `/api/auth/*`,
`/api/songs*`, `/api/account*` (P2) and the sharing + public learn/TEF
surface `/api/songs/{id}/share*` + `/api/public/*` (P3.5, 02 §Backend:
the mock "gains share/public endpoints in step with P3.5") — with
identical request shapes, error codes, session semantics and sync
behavior, so the UI is swappable to the real backend via
`VITE_API_BASE` alone (06 P0.6 exit criteria).

- **Zero dependencies** — plain Node (≥ 18, ESM); nothing to `npm install`.
- **In-memory state** with optional JSON-file persistence (`MOCK_PERSIST`).
- **No email is ever sent** — verification/reset links go to stdout,
  mirroring the `MAIL_TRANSPORT=log` pattern from `.env.example`.

Roadmap item: 06 P0.6. Contract source of truth: specs/02 §Backend,
§Sync model and the Q5/Q6/Q7 resolutions; account rules: 05 F1.1;
data shapes: 03.

## Running it

```bash
node tools/mock-server/server.mjs            # listens on http://localhost:8787
PORT=9000 node tools/mock-server/server.mjs  # any other port
```

Smoke test (starts the server on a free port, exercises the whole
contract, exits nonzero on failure):

```bash
bash tools/mock-server/smoke.sh
```

### Environment variables

Defaults mirror `.env.example` (the mock reads `process.env` directly —
it does not parse the root `.env` file; export what you need, e.g.
`env $(grep -v '^#' .env | xargs) node tools/mock-server/server.mjs`
if you want to reuse it):

| Variable                          | Default                   | Purpose                                                                                                                 |
| --------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `PORT`                            | `8787`                    | listen port                                                                                                             |
| `MOCK_PERSIST`                    | _(off)_                   | JSON file path; when set, state (users, songs, sessions, tokens) survives restarts                                      |
| `SESSION_NAME`                    | `stringtab_session`       | session cookie name                                                                                                     |
| `SESSION_LIFETIME_MINUTES`        | `120`                     | fixed session lifetime                                                                                                  |
| `REMEMBER_ME_DAYS`                | `30`                      | sliding lifetime for "remember me" logins                                                                               |
| `VERIFY_TOKEN_TTL_HOURS`          | `48`                      | registration verification token TTL                                                                                     |
| `RESET_TOKEN_TTL_MINUTES`         | `60`                      | password-reset token TTL                                                                                                |
| `MAX_SONGS_PER_ACCOUNT`           | `500`                     | 02 Q7 cap → 400 `song_limit_reached`                                                                                    |
| `MAX_DOCUMENT_BYTES`              | `2097152`                 | 2 MiB doc cap → 400 `document_too_large`                                                                                |
| `AUTH_RATE_LIMIT_PER_MIN`         | `10`                      | per-IP limit on state-changing `/api/auth/*` (simplified — see Limitations)                                             |
| `PUBLIC_RATE_LIMIT_PER_MIN`       | `60`                      | 02 Q7: per-IP limit on ALL `/api/public/*` requests, authenticated or not (simplified)                                  |
| `SHARE_LOOKUP_RATE_LIMIT_PER_MIN` | `30`                      | 02 Q7: per-IP limit on the username-resolution step inside `POST /api/songs/{id}/share`                                 |
| `TEF_EXPORT_NODE_BIN`             | `node`                    | the node binary the viewer-.tef endpoint runs — the SAME export bundle as the real backend (`npm run build:tef-export`) |
| `APP_URL`                         | `http://localhost:<PORT>` | base URL used in logged "mail" links                                                                                    |
| `RESERVED_USERNAMES_EXTRA`        | _(empty)_                 | comma-separated additions to the reserved-username list (03 `Account.username`)                                         |
| `MOCK_ALLOWED_ORIGINS`            | _(empty)_                 | comma-separated extra `Origin` values accepted by the CSRF check (e.g. a Vite dev server)                               |
| `MOCK_COOKIE_SECURE`              | _(off)_                   | set `1` to add the `Secure` cookie flag (off because the mock serves plain http)                                        |

## Seeded fixtures

On first boot (no `MOCK_PERSIST` file yet) the server seeds:

**User** — pre-verified, so you can log in immediately:

| field       | value                                                       |
| ----------- | ----------------------------------------------------------- |
| username    | `jdoe`                                                      |
| password    | `jdoe-fixture-password` (satisfies 05 FR-1.1.7: ≥ 12 chars) |
| email       | `jdoe@example.com`                                          |
| displayName | `Jane Doe`                                                  |

**Songs** (all owned by `jdoe`, one per instrument family — stable ids
and slugs so docs/scripts can reference them):

| title                           | slug                | instrument                     | id                                     |
| ------------------------------- | ------------------- | ------------------------------ | -------------------------------------- |
| Desperado (Eagles)              | `desperado`         | guitar                         | `a1f4c2e8-9b3d-4e5f-8a6b-7c0d1e2f3a4b` |
| Arkansas Traveler (Traditional) | `arkansas-traveler` | banjo (5-string, Open G gDGBD) | `b2e5d3f9-0c4a-4f6e-9b7c-8d1e2f3a4b5c` |
| Bill Cheatham (Bill Monroe)     | `bill-cheatham`     | mandolin (GDAE)                | `c3f6e4a0-1d5b-4a7f-8c9d-0e2f3a4b5c6d` |

The seed documents are deliberately minimal TabDocument-shaped JSON.
They are **illustrative until P1.1 pins the document model** (03) and the
duration unit base (`specs/tef-format-notes.md`); the banjo drone-string
index is provisional until the P0.2 pin lands.

## Where did the verification email go?

There is no SMTP here. Every "email" is written to the server's stdout
in the `MAIL_TRANSPORT=log` style (`.env.example`), e.g.:

```
[stringtab-mock] mail(to=demo@example.com): verify-link: http://localhost:8787/#/verify?token=d8784c2c... (single use, TTL 48h)
```

The link is an SPA landing route: opening it in a browser lands on the
app's friendly verification page (`#/verify?token=` — VerifyLandingView),
which consumes the token via `GET /api/auth/verify`. Password-reset
links work the same way (`#/reset?token=` → PasswordResetConfirmView).
The API endpoints themselves are unchanged — grab the token and curl it
directly if you prefer:

```bash
TOKEN=$(grep 'verify-link' server.log | tail -1 | grep -o 'token=[0-9a-f]*' | cut -d= -f2)
curl "http://localhost:8787/api/auth/verify?token=$TOKEN"
```

Registration leaves `emailVerifiedAt: null`, and **login is blocked
until verification** (403 `email_unverified`, 05 FR-1.1.1) — exactly the
real backend's state machine, minus the relay. The seeded `jdoe` account
is pre-verified for convenience.

## Endpoints

All responses are JSON. Errors always use the 02 contract shape:

```json
{
  "error": {
    "code": "stale_version",
    "message": "server version is 3, your write targeted 1"
  }
}
```

Status codes per 02: 400 validation, 401 unauthenticated /
`invalid_credentials`, 403 forbidden / `email_unverified`, 404
not found, 409 conflict, 429 rate-limited (with `Retry-After`), 5xx
server error.

### Auth (`/api/auth/*`)

Session semantics per 02 Q6: server-side, revocable sessions behind an
`httpOnly` `SameSite=Lax` cookie (name `stringtab_session`); the session
id is regenerated on login and on privilege changes (verification
consumed, password changed). "Remember me" extends the lifetime to
`REMEMBER_ME_DAYS` (sliding); otherwise sessions last
`SESSION_LIFETIME_MINUTES`. CSRF posture: `SameSite=Lax` + an Origin
header check on non-GET endpoints (`GET /api/auth/verify` is exempt —
it is an email-link navigation; see `MOCK_ALLOWED_ORIGINS`).

| Method & path                           | Auth    | Notes                                                                                                                                                                               |
| --------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/auth/register`               | —       | 05 FR-1.1.1/FR-1.1.1a rules; creates the account unverified, logs the verify link; seeds the per-account demo song unless the body carries `seed_demo: false` (owner decision 2026-12-28). 400 `username_reserved` / `password_too_weak` / validation, 409 `username_taken` / `email_taken` |
| `POST /api/auth/login`                  | —       | body `{username, password, rememberMe?}`. 401 `invalid_credentials`, 403 `email_unverified`. Sets the session cookie                                                                |
| `POST /api/auth/logout`                 | session | revokes the session, clears the cookie                                                                                                                                              |
| `GET /api/auth/me`                      | session | returns the current account                                                                                                                                                         |
| `GET /api/auth/verify?token=`           | —       | consumes the single-use verification token; expired/used/unknown → 400 `verification_token_invalid`                                                                                 |
| `POST /api/auth/resend-verification`    | —       | body `{email}`; anti-enumeration — identical response, no send, unless the account is pending verification                                                                          |
| `POST /api/auth/password-reset`         | —       | body `{email}`; anti-enumeration; logs the reset link for matches (05 FR-1.1.6)                                                                                                     |
| `POST /api/auth/password-reset/confirm` | —       | body `{token, newPassword}`; 400 `reset_token_invalid` / `password_too_weak`                                                                                                        |
| `POST /api/auth/password-change`        | session | body `{currentPassword, newPassword}`; regenerates the session; wrong current password → 401 `invalid_credentials` (pinned mapping)                                                 |

All state-changing `/api/auth/*` endpoints **plus** the token-consuming
`GET /api/auth/verify` are rate-limited per IP
(`AUTH_RATE_LIMIT_PER_MIN`, 429 `rate_limited` + `Retry-After`);
`GET /api/auth/me` is not.

Examples:

```bash
BASE=http://localhost:8787

# Register (username rules per 05 FR-1.1.1a: 3–32 chars, lowercase
# a-z/digits/-/_, starts with a letter, reserved names blocked)
curl -s -X POST $BASE/api/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"username":"jane-q","password":"correct-horse-battery","email":"jane@example.com"}'

# Login (cookie jar keeps the httpOnly session; rememberMe optional)
curl -s -c /tmp/st.jar -X POST $BASE/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"jdoe","password":"jdoe-fixture-password","rememberMe":true}'

# Who am I?
curl -s -b /tmp/st.jar $BASE/api/auth/me

# Verify (token comes from the server log — see above)
curl -s "$BASE/api/auth/verify?token=$TOKEN"

# Logout
curl -s -b /tmp/st.jar -X POST $BASE/api/auth/logout
```

### Songs (`/api/songs*`)

Per-account isolation is enforced on every query (NFR-1); a song that
exists but belongs to someone else (or is tombstoned) reads as 404
`song_not_found` — existence is not leaked.

| Method & path            | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/songs`         | list: `{id, title, artist, updatedAt, version}` per item. `?q=` searches title/artist/tags; `?sort=updatedAt\|title` (default `updatedAt`, newest first); `?since=<marker>` switches to delta mode — **inclusive** `updatedAt >= marker` boundary, tombstones included with `deletedAt` set (02 §Backend, 03 SY-3). Normal mode excludes tombstones                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `POST /api/songs`        | body `{id, title, document, artist?, album?, tags?, comments?, copyright?, slug?}` — `id` is the **client-generated UUID** (03 SY-1), `document` any JSON object ≤ `MAX_DOCUMENT_BYTES`. `tags` (library-tags lane, 05 FR-1.2 amendment) is a string array — trimmed, non-empty, deduped on write (≤ 64 chars/tag, ≤ 100 tags); absent = untagged. `comments`/`copyright` (comments/copyright lane, owner request: "and I think there should be comments and perhaps copyright as well.") are string-or-null — the TEF header text on the record (≤ 2000 / ≤ 200 chars, honest 400s mirroring the tags caps); absent = the record carries no value (NULL). Slug auto-derived from the title (`-2`, `-3`, … on collision) unless supplied. 400 `song_limit_reached` / `document_too_large` / `validation_error` (tags/comments/copyright), 409 `slug_taken` / `song_exists` |
| `GET /api/songs/{id}`    | full song incl. `document` + `tags` (always a string array — legacy rows read `[]`) + `comments`/`copyright` (always present — legacy NULL rows read `null`, the record's absent rule)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `PUT /api/songs/{id}`    | body `{version, title?, artist?, album?, tags?, comments?, copyright?, document?, slug?}` — **optimistic concurrency**: `version` must match the server's, else 409 `stale_version` (02 §Sync model — the client re-GETs and re-PUTs, or prompts the user). `tags` explicit `[]` clears; `comments`/`copyright` explicit `null` clears; absent keeps the row's values. Success bumps `version` and `updatedAt`                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `DELETE /api/songs/{id}` | tombstone: sets `deletedAt`, bumps `version` + `updatedAt` so the eviction lands inside delta windows. Subsequent GET/PUT/DELETE → 404                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Examples:

```bash
# List + search + sort
curl -s -b /tmp/st.jar "$BASE/api/songs"
curl -s -b /tmp/st.jar "$BASE/api/songs?q=traveler&sort=title"

# Create (client-generated UUID; slug auto-derived)
NEW_ID=$(node -e 'console.log(crypto.randomUUID())')
curl -s -b /tmp/st.jar -X POST $BASE/api/songs \
  -H 'Content-Type: application/json' \
  -d "{\"id\":\"$NEW_ID\",\"title\":\"My New Tab\",\"document\":{\"tempo\":[{\"bpm\":120}],\"timeSignatures\":[],\"tracks\":[]}}"

# Update with the known version (stale version → 409 stale_version)
curl -s -b /tmp/st.jar -X PUT $BASE/api/songs/$NEW_ID \
  -H 'Content-Type: application/json' \
  -d '{"version":1,"title":"My Renamed Tab"}'

# Delta fetch (login sync per 03 SY-3): marker = max updatedAt from the
# previous fetch; boundary is INCLUSIVE and tombstones ride along
curl -s -b /tmp/st.jar "$BASE/api/songs?since=2026-12-20T00:00:00.000Z"

# Delete (tombstone)
curl -s -b /tmp/st.jar -X DELETE $BASE/api/songs/$NEW_ID
```

### Sharing & public surface (P3.5)

Share management (owner-authenticated; 05 FR-10.1.x) + the public
learn/viewer-download endpoints (05 F10; 02 §Backend). Wire shapes are
pinned by the same contract the real backend implements
(`src/server/ShareRoutes.php` + `PublicRoutes.php`, proven by
`tools/server/share-tests.sh`); the mock mirrors them exactly.

| Method & path                            | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/songs/{id}/share`             | body `{grant: {kind: "public"} \| {kind: "user", username}, allowDownload?}` — 201 on a new grant, **200 on an existing identical grant** (idempotent; the app-layer dedup 0001 assigns — re-granting never stacks rows). User grants resolve the username (unknown → 404 `user_not_found`; the lookup step is rate-limited, `SHARE_LOOKUP_RATE_LIMIT_PER_MIN`). Self-grant → 400 `validation_error` (judgment call — the owner's access never depends on a grant). `allowDownload`: boolean or absent (null = no override — the account default rules)                                             |
| `PUT /api/songs/{id}/share/{shareId}`    | body `{allowDownload: boolean \| null}` — the key MUST be present; `null` clears the override (falls back to the account `allowTefDownload` default — 03 Share). The per-song UI toggle of FR-10.1.3 sets/clears it on ALL of the song's current grants through this endpoint (02 sub-decision — no bulk endpoint by contract). Unknown/cross-song shareId → 404 `not_found`                                                                                                                                                                                                                        |
| `DELETE /api/songs/{id}/share/{shareId}` | revoke → 200 `{ok: true, id}` (the songs-delete shape). Re-revoke → 404 `not_found`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `GET /api/songs/{id}/shares`             | the owner grants view (FR-10.1.4): `{shares: [...]}` oldest first — `{id, grant: {kind: "public"} \| {kind: "user", username, displayName}, allowDownload, createdAt}`                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `GET /api/public/@{username}/{slug}`     | read-only learn payload (FR-10.2.x) — OPTIONAL session (never 401): `{song: {id, title, slug, artist, album, version, document, updatedAt}, owner: {username, displayName}, access: {kind: "public"\|"user", allowDownload}}`. Access rules (FR-10.2.5): public grant → anyone; user grant → the grantee's session, else **404 `song_not_found`** (ONE code for every non-accessible case — existence is not leaked). Old slugs resolve through slug history (05 Q10; tombstoned targets 404). Rate-limited, `PUBLIC_RATE_LIMIT_PER_MIN` (authenticated or not)                                     |
| `GET /api/public/@{username}/{slug}/tef` | viewer `.tef` download (FR-10.2.3) — grant resolution runs FIRST (404-before-403: a non-grantee on a user-granted song hits 404 even when downloads are disabled). The effective permission (grant override else the owner's account `allowTefDownload`) gates the response: disabled → 403 `download_disabled`. 200 → `application/octet-stream` + `Content-Disposition: attachment; filename="<slug>.tef"` (the slug stem is header-safe; the title rides inside the file). The owner's own download (FR-2.2.1) is the app's client-side export — it never routes through here and is never gated |

The Share wire shape (pinned):

```json
{
  "id": "<uuid>",
  "grant": { "kind": "public" },
  "allowDownload": null,
  "createdAt": "2026-12-21T00:00:00.000Z"
}
```

Judgment notes (P3.5 review item 6 — documented, not changed):

- **POST re-grant with a different `allowDownload` is a silent no-op.**
  The idempotent path returns the EXISTING grant unmodified — the
  override rides PUT only (the app-layer dedup 0001 assigns here; the
  mock mirrors it exactly, and
  `tools/server/share-tests.sh` section 2 proves the no-mutation).
  A client that wants a different override must PUT it, not re-POST.
- **The mock's `(deleted account)` username is a stale-snapshot
  fallback only.** `serializeShare` renders `{kind: "user",
username: "(deleted account)", displayName: null}` when a user grant
  references a missing account — UNREACHABLE through the API: account
  deletion cascades the grantee-side grants away (03 SR-5; the real
  backend's 0001 FKs do the same), so a surfaced grant always has a
  live grantee. The placeholder exists for `MOCK_PERSIST` snapshots
  written before the cascade shipped (an honest placeholder beats a
  crash); the real backend has no equivalent code path.

```bash
# Owner side
curl -s -b /tmp/st.jar -X POST $BASE/api/songs/$ID/share \
  -H 'Content-Type: application/json' -d '{"grant":{"kind":"public"}}'
curl -s -b /tmp/st.jar $BASE/api/songs/$ID/shares

# Public learn + viewer download (no session needed for public songs)
curl -s $BASE/api/public/@jdoe/desperado
curl -s -OJ $BASE/api/public/@jdoe/desperado/tef
```

### Account (`/api/account*`)

Exactly the 02 contract surface — settings and deletion; nothing more.
(`theme` joins `settings` when themes land at P3.6; `defaultInstrument`
is post-v1 backlog.)

| Method & path               | Notes                                                                                                                                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUT /api/account/settings` | body `{displayName?, allowTefDownload?}` (at least one). `allowTefDownload` is the account-wide viewer-download default (05 FR-10.1.3)                                                                                                      |
| `DELETE /api/account`       | permanent deletion per 03 SR-5 — user + songs + sessions + tokens, **frees the username**; requires `{password}` (current password; the typed confirmation is UI-layer). Wrong password → 401 `invalid_credentials`; the session is revoked |

```bash
curl -s -b /tmp/st.jar -X PUT $BASE/api/account/settings \
  -H 'Content-Type: application/json' \
  -d '{"displayName":"Jane Q.","allowTefDownload":true}'

curl -s -b /tmp/st.jar -X DELETE $BASE/api/account \
  -H 'Content-Type: application/json' \
  -d '{"password":"jdoe-fixture-password"}'
```

### Not implemented (by design)

- **`song_limit_reached` / `MAX_DOCUMENT_BYTES` edge UI** — both limits
  are enforced server-side; there is no admin tooling.
- **Viewer .tef bytes need the export bundle** — the viewer .tef
  endpoint spawns the SAME serializer bundle the real backend uses
  (`tools/tef-export/` — one serializer, no mock fork); run
  `npm run build:tef-export` once. Missing bundle/runtime → 500
  `internal_error` with the fix named (the response stays generic).
- Admin tooling (FR-9.2) and breach-list screening are out of scope.

## Error codes

Stable codes from the 02 contract (code→status mapping pinned there):
`username_taken`, `email_taken`, `song_exists`, `stale_version`,
`slug_taken` (409); `username_reserved`, `password_too_weak`,
`verification_token_invalid`, `reset_token_invalid`,
`document_too_large`, `song_limit_reached`, `validation_error` (400);
`invalid_credentials` (401); `email_unverified`, `download_disabled`
(403); `user_not_found`, `song_not_found`, `not_found` (404);
`rate_limited` (429); `email_send_failed` (502 — the mock's log
transport cannot fail, so this branch is documented, not implemented).

The mock additionally uses codes that the 02 initial set does not
name. They are conventional gaps, **not** contract promises — Phase 2
adopted the first four so the UI never depends on mock-only behavior
(02 §Backend "ADOPTED SHIPPED SET"):

| Code               | Status | Used for                                                                                    |
| ------------------ | ------ | ------------------------------------------------------------------------------------------- |
| `validation_error` | 400    | malformed/missing fields, bad JSON, bad query params                                        |
| `unauthenticated`  | 401    | no/invalid/expired session on a protected route                                             |
| `not_found`        | 404    | unknown route; unknown share id under an owned song (the share is not a top-level resource) |
| `forbidden`        | 403    | Origin/CSRF check failure on a non-GET request                                              |

## Pointing the Phase 1/2 UI at the mock

Keep `VITE_API_BASE="/api"` (`.env.example` default) and route `/api`
to the mock through the Vite dev-server proxy, preserving the
same-origin property 02 requires for httpOnly/SameSite cookies
(Q4 — no CORS on the mock by design):

```ts
// vite.config.ts
export default defineConfig({
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:8787', // the mock (or the PHP backend in P2)
        // changeOrigin defaults to false — keep it that way, or add the
        // dev-server origin explicitly:
        // MOCK_ALLOWED_ORIGINS=http://localhost:5173 when starting the mock
      },
    },
  },
});
```

Because the API stays same-origin, the UI uses plain `fetch("/api/...")`
with default cookie behavior — no `credentials: "include"` needed.
Swapping to the real backend later changes the proxy target (or nothing
at all), never the UI code (06 P0.6 exit criterion).

## Limitations

- **In-memory** (optionally persisted): state lives in one process.
  `MOCK_PERSIST=<path>` writes a JSON snapshot after each mutation
  (atomic tmp-file rename) and reloads it on boot — good enough for dev
  continuity, not a database. No concurrent-instance safety.
- **No email sending**: verification/reset links are logged to stdout
  (see above). The real relay-failure path (502 `email_send_failed`,
  05 FR-1.1.1) cannot be exercised here.
- **Rate limiting is a stub**: simplified fixed-window counters per
  scope|IP — three buckets (02 Q7: `AUTH_RATE_LIMIT_PER_MIN`,
  `PUBLIC_RATE_LIMIT_PER_MIN`, `SHARE_LOOKUP_RATE_LIMIT_PER_MIN`).
  Enough to develop against `rate_limited`/`Retry-After`, not a
  security control (the real backend's DB-backed limiter is
  `src/server/RateLimiter.php`).
- **No HTTPS / `Secure` cookies** by default (plain http on localhost);
  `MOCK_COOKIE_SECURE=1` flips the flag if you front it with TLS.
- **No CORS**: same-origin only (via the Vite proxy above), per 02 Q4.
- **Passwords are scrypt-hashed** (Node built-in), not PHP
  `password_hash` output — irrelevant for a mock, but the real backend's
  hashes are not portable into `MOCK_PERSIST` files.
- **Share/public surface**: implemented (P3.5 — see above), but the
  viewer .tef endpoint depends on the built export bundle
  (`npm run build:tef-export`); slug history is in-memory (a
  `MOCK_PERSIST` snapshot written before P3.5 loses it — the share
  state simply starts fresh). Admin tooling (FR-9.2) and breach-list
  screening are out of scope.

## File layout

```
tools/mock-server/
  server.mjs   # the mock (zero deps, node:http + node:crypto only)
  smoke.sh     # contract smoke test — start, exercise, verdict
```
