# src/server — PHP/LAMP API (Phase 2–3)

Plain PHP 8.2 + PDO + tiny router (02 Q5 — no framework, no Composer
dependencies). The in-memory dev stand-in lives at `tools/mock-server/`
(docs/mock-server.md); this directory is the real backend that replaces
it via `VITE_API_BASE` alone.

## Layout

```
src/server/
  bootstrap.php        # REPO_ROOT + autoloader for StringTab\Server\*
  Config.php           # typed .env config; fails loudly on missing vars
  Db.php               # PDO factory (utf8mb4, exceptions, real prepares)
  Router.php           # tiny METHOD+pattern router ({param} segments)
  Request.php          # per-request value object (method/path/query/body/
                       #   cookies/headers/IP) — handlers never see globals
  Response.php         # status + JSON payload + headers
  ApiException.php     # 02 error contract: stable code → status table
  AppContext.php       # per-request config + lazy PDO (health check)
  Time.php             # DATETIME(3) UTC helpers (+ ISO-8601 wire form)
  Uuid.php             # RFC 4122 v4 (no ramsey/uuid — 02: zero deps)
  SessionStore.php     # sessions table CRUD (P2.2 groundwork)
  SessionGuard.php     # requireSession gate shared by auth + songs (P2.3)
  TokenStore.php       # verification/reset tokens (P2.2 groundwork)
  SessionCookie.php    # httpOnly/SameSite=Lax cookie plumbing (02 Q6)
  RateLimiter.php      # DB-backed fixed-window per-IP limiter (02 Q7)
  UserService.php      # account CRUD + publicAccount serialization
  AuthRoutes.php       # /api/auth/* handlers (P2.2 — docs/mock-server.md
                       #   is the wire contract)
  SongService.php      # song CRUD + slug lifecycle + sync-model queries
                       #   (P2.3 — delta lists, tombstones, slug_history)
  SongsRoutes.php      # /api/songs* handlers (P2.3 — same contract story)
  ShareService.php     # share grants + public access resolution (P3.5 —
                       #   05 F10; slug_history redirects; effective
                       #   download permission)
  ShareRoutes.php      # /api/songs/{id}/share* handlers (P3.5 — 02 §Backend;
                       #   the share-lookup rate-limit bucket, 02 Q7)
  PublicRoutes.php     # /api/public/@username/slug(+tef) handlers (P3.5 —
                       #   05 FR-10.2.x; optional session, never 401)
  TefExportBridge.php  # server-side .tef serialization via the node bridge
                       #   (the canonical 04 serializer is TypeScript — one
                       #   implementation, no PHP fork; npm run
                       #   build:tef-export builds the bundle)
  AccountRoutes.php    # /api/account* handlers (P2.5 — settings update +
                       #   permanent deletion; 03 SR-5 cascade)
  Validation.php       # FR-1.1.1/1.1.1a/1.1.7 input rules + FR-1.2.5 slug
  ReservedUsernames.php# 03 canonical reserved list + config extras
  Mailer.php           # mail transport contract
  MailerFactory.php    # MAIL_TRANSPORT selection (log | smtp)
  LogMailer.php        # dev/test: mail → app log (test-parseable)
  SmtpMailer.php       # production: Gmail relay via raw sockets, zero deps
  AuthMailer.php       # verification/reset message templates
  MigrationRunner.php  # versioned SQL migrations + `migrations` table
  routes.php           # route table (health + /api/auth/* + /api/songs*
                       #   + /api/songs/{id}/share* + /api/public/* +
                       #   /api/account*)
  public/router.php    # php -S entry: /api + static dist/ from one origin
  migrations/          # NNNN_name.sql, applied in version order
```

CLI tools live in `tools/server/` (migrate, purge-tokens, test harness,
smoke, auth integration suite, songs integration suite, sharing
integration suite) — see docs/development-setup.md §Addendum for the
run commands.

## Sharing & public surface (P3.5)

The share endpoints + public learn/viewer-download surface implement
02 §Backend exactly (wire shapes pinned in docs/mock-server.md, proven
by `bash tools/server/share-tests.sh`):

- `POST/PUT/DELETE /api/songs/{id}/share/{shareId}` +
  `GET /api/songs/{id}/shares` — owner-authenticated grant management
  (05 FR-10.1.x). Idempotent grants (201 new / 200 existing — the
  app-layer dedup 0001 assigns); the username-resolution step inside
  POST is rate-limited (`SHARE_LOOKUP_RATE_LIMIT_PER_MIN`, 02 Q7).
- `GET /api/public/@{username}/{slug}` — the learn payload; optional
  session (never 401); ONE `song_not_found` code for every
  non-accessible case (public grant → anyone; user grant → the
  grantee's session; old slugs resolve through slug_history — 05 Q10).
- `GET /api/public/@{username}/{slug}/tef` — the viewer download:
  grant resolution BEFORE the permission gate (404-before-403, 02);
  effective permission = grant override else the owner's account
  `allowTefDownload` (FR-10.1.3); disabled → 403 `download_disabled`.
  The owner's own download (FR-2.2.1) is the app's client-side export
  — never routed through here, never gated.
- Both public endpoints share the `PUBLIC_RATE_LIMIT_PER_MIN` bucket
  (02 Q7 — authenticated or not).

The viewer .tef bytes are server-serialized through `TefExportBridge`
→ `tools/tef-export/dist/cli.mjs` (a bundle of the canonical 04
serializer — `npm run build:tef-export`). Deployment note: the host
needs the node binary (`TEF_EXPORT_NODE_BIN`) + the built bundle; a
missing bundle/runtime answers 500 `internal_error` with the fix
named in the log (reported delta — the LAMP stack alone cannot serve
the viewer download).

## Auth (P2.2)

The `/api/auth/*` surface implements docs/mock-server.md exactly — the
frontend swaps to this backend via `VITE_API_BASE` alone. Integration
gate: `bash tools/server/auth-tests.sh` (boots the real server against
the real DB; register/verify/login/logout, anti-enumeration, password
reset, session-fixation hygiene, remember-me, restart survival, rate
limiter, CSRF).

Mail: `MAIL_TRANSPORT=log` (default) writes messages to the app log in
a test-parseable form (`verify-link: <APP_URL>/#/verify?token=<hex>` /
`reset-link: <APP_URL>/#/reset?token=<hex>` — the SPA landing routes a
browser click opens; same shapes the mock captures, parsers grep the
token; the landings consume the unchanged `/api/auth/*` endpoints);
`MAIL_TRANSPORT=smtp` sends via the configured relay (port 587
STARTTLS or 465 implicit TLS, AUTH LOGIN — `SmtpMailer`).

### Token housekeeping schedule

Expired/consumed `tokens` rows, expired `sessions`, and dead
`rate_limits` buckets are purged by one CLI — schedule it with cron
(replaces any "maintenance endpoint" need; 06 P2.2 "scheduled purge"):

```
*/15 * * * * cd /var/www/stringtab && php tools/server/purge-tokens.php >> var/log/purge.log 2>&1
```

(Adjust the path/user to the host; the script prints row counts only —
safe to log.)

## Songs (P2.3)

The `/api/songs*` surface implements docs/mock-server.md exactly — list
(`{songs: [...]}`, metadata-only items, `?q=`/`?sort=`/`?since=` delta),
get/create/update/delete with optimistic `version` concurrency (409
`stale_version`), tombstone deletes, and the slug lifecycle (auto-derived
slugs with `-2`/`-3` suffixes, `slug_taken` against active songs,
`slug_history` redirects per 05 Q10, tombstoned-slug retake per the 0002
generated-column design). Sync-model pins: delta `?since=` boundary is
INCLUSIVE (`updated_at >=`) and includes tombstones with `deletedAt`
(03 SY-3/SY-4); every mutation bumps `updated_at` (+ `version` for
update/delete) so evictions land inside delta windows.

`slug_history` rows are kept queryable for the P3.5 redirect endpoint
(`/@username/slug`: active song wins, else the history target, 404 when
that target is tombstoned — 0002 plan step 4); no lookup endpoint exists
yet (02/mock do not define one for P2).

Integration gate: `bash tools/server/songs-tests.sh` (boots the real
server against the real DB; CRUD, two-client 409 race proof, delta
semantics, slug retake/history, FR-1.2.6 cap via a low-limit instance,
isolation, 404s).

## Accounts (P2.5)

The `/api/account*` surface implements docs/mock-server.md exactly —
`PUT /api/account/settings` (`displayName`/`allowTefDownload`, at least
one field; `theme` joins at P3.6, `defaultInstrument` is post-v1) and
`DELETE /api/account` (current password required; 401
`invalid_credentials` on mismatch — pinned mapping; the users-row delete
cascades songs/slug_history/sessions/tokens/shares in both directions
and frees the username, 03 SR-5). These endpoints were contract-pinned
in 02 and mock-implemented from P0.6, but missing from the real backend
until the P2.5 accounts UI needed them (reported delta). No rate
limiting: 02 Q7 scopes buckets to `/api/auth/*` + public/share
endpoints.

Integration gate: `bash tools/server/account-tests.sh` (gating,
settings validation incl. the VARCHAR(64) width bound, deletion cascade +
session revocation, username release proof, cross-account isolation).

## Conventions

- `declare(strict_types=1)` everywhere; no framework; style kept uniform
  by hand (phpcs is not installed — 02: don't add tooling unasked).
- Prepared statements only; no string-interpolated SQL anywhere.
- All timestamps DATETIME(3) UTC (02 §Backend).
- Error responses are always `{"error": {"code", "message"}}` with the
  02 code→status mapping (ApiException::CODE_TO_STATUS).
- Secrets never reach logs, exception messages, or `Config::redactedArray()`.
