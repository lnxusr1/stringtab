---
status: active
description: System architecture — tech stack, editor core, instrument abstraction, LAMP backend, sync model, PWA strategy, and non-functional requirements.
---

# 02 — Architecture

Doc revision: v0.29

## High-level shape

```
┌──────────────────────────────────────────────┐
│ Browser                                      │
│  ┌────────────┐  ┌────────────────────────┐  │
│  │ UI layer   │  │ Editor core (TS)       │  │
│  │ (framework)│◄►│ - tab document model   │  │
│  └─────┬──────┘  │ - rendering engine     │  │
│        │         │ - TEF import/export    │  │
│  ┌─────▼──────┐  └───────────┬────────────┘  │
│  │ Account/   │  ┌───────────▼────────────┐  │
│  │ Library UI │  │ Storage layer          │  │
│  └────────────┘  │ IndexedDB (account-    │  │
│                  │ scoped) + file I/O     │  │
│                  └────────────────────────┘  │
│  Service Worker: precache shell, offline    │
└──────────────┬───────────────────────────────┘
               │ HTTPS (auth + library API)
        ┌──────▼───────┐
        │ LAMP backend │  Apache + PHP API + MySQL
        │ (system of   │  accounts + song library
        │  record)     │  (Phase 2+; offline cache
        └──────────────┘   covers outages)
```

## Tech stack (proposal)

| Concern        | Choice                                                                                                                                                                                                                                            | Rationale                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Language       | TypeScript                                                                                                                                                                                                                                        | Typing the tab document model + TEF schema is high-value                                                            |
| UI framework   | Preact (committed default; **validated by the P0.1 spike:** 6,826 B gz vs Svelte 17,913 B gz, +162% — tie-breaker never in play)                                                                                                                  | Small bundle, PWA-friendly; ecosystem breadth (context menus, date pickers); spike evidence in `spikes/RESULT.md`   |
| Rendering      | SVG for score layout (default — Q2 resolved v0.10), DOM for chrome; Canvas only if the P1.9 stress test fails                                                                                                                                     | SVG is inspectable and easy to hit-test for mouse-first note editing                                                |
| State          | Zustand over the document model (resolved in P0.5: Zustand, no alternative)                                                                                                                                                                       | Explicit undo/redo via command pattern                                                                              |
| Storage        | IndexedDB via a thin **custom** wrapper (resolved in P0.5: wrapper over library) — **offline cache + sync queue**, not the system of record                                                                                                       | Server is authoritative (see Backend); cache keeps editing offline; no runtime dep for a small surface              |
| Backend        | PHP + MySQL on the available LAMP stack                                                                                                                                                                                                           | Accounts + song library API (Phase 2); plain PHP + PDO + tiny router (Q5 resolved v0.7)                             |
| Auth           | Username/password (`password_hash`); email required for verification/reset via Gmail SMTP relay; httpOnly session cookie (Q6 resolved v0.6)                                                                                                       | Same-origin deployment favors session cookies; server-side sessions are revocable                                   |
| Build          | Vite                                                                                                                                                                                                                                              | Fast dev loop, first-class PWA plugin                                                                               |
| PWA            | `vite-plugin-pwa` (Workbox under the hood)                                                                                                                                                                                                        | Precache app shell, runtime-cache fonts                                                                             |
| Testing        | Vitest (unit), Playwright (e2e)                                                                                                                                                                                                                   | Editor interactions need e2e coverage                                                                               |
| Perf benchmark | Lighthouse 13.9.1 (pinned in lockfile) — device descriptor “Moto G Power” (custom screenEmulation 412×732 @ dpr 2.625) + “Slow 4G” throttling (rtt 150 ms, 1638.4/768 kbit/s, simulate) in `tools/lighthouse/preset.cjs`; metric pinned: FCP (01) | 01 success criterion, measured in the P3.8 hardening pass; identifiers recorded with the pinned version per 06 P0.5 |

**Spike validation in Phase 0:** the P0.1 spike validates the framework
default (Preact, Q1) — it may overturn the default only via the approved
tie-breaker. Everything else in the table is committed (renderer SVG per
Q2 resolution; backend/auth per Q5/Q6 resolutions).

**Dependency pinning:** the Phase 0 scaffold commits lockfiles
(`package-lock.json`; `composer.lock` if PHP dependencies ever arise) and
records chosen versions in this table.

**Additional dependencies (proposed; pinned at P0.5):** frontend — UI
framework (Preact default per Q1), state store (Zustand or equivalent),
`vite`, `vite-plugin-pwa`, Vitest, Playwright, fast-check (property-based
tests for 04 RT-2), a Vitest coverage provider (`@vitest/coverage-v8` —
for the ≥80% coverage gates, 06), ESLint/prettier, Lighthouse (dev tool —
P3.8 first-paint evidence per the 01 success criterion; version recorded
with the lockfiles at P0.5 — together with the device descriptor +
throttling preset identifiers, verified built-in or custom-defined
there, and the pinned benchmark metric — First Contentful Paint (FCP)
— 06 P0.5). Backend —
**none**: plain PHP + PDO with a tiny router per Q5; no PHP framework or
Composer packages unless the host proves them necessary, and any addition
then requires a 'Dependency changes' amendment to this doc first. Chosen
versions are recorded in the table above once lockfiles are committed.

## Editor core (framework-agnostic)

The tab document model and all TEF conversion MUST live in a pure
TypeScript module with no DOM or framework dependencies:

- `src/core/model/` — document types (Song, Track, Measure, Note, Effect…)
- `src/core/edit/` — command pattern (add/remove/move notes, change tempo…)
  producing an undo stack
- `src/core/tef/` — TEF parser (import) and serializer (export)
- `src/core/layout/` — measure/line layout math (shared by SVG renderer and
  any future playback/preview)

This keeps import/export testable headlessly and reusable if we ever wrap the
app in a shell or expose an API.

## Instrument abstraction

Instruments come in two fundamentally different kinds; the core model
abstracts over both, but **only the fretted kind is in scope** (piano was
removed in v0.11 — 01; keyboard stays a reserved extension point):

- **Fretted instruments** (guitar, bass, mandolin, banjo, + later fiddle,
  ukulele…): defined by _string count + per-string tuning_ (mandolin/banjo
  model **courses** — paired unison/octave strings — and banjo's optional
  drone string). Rendering: tablature lines per string/course.
- **Keyboard instruments** (reserved — no instruments of this kind in
  scope): would be pitch-based notes, no strings/frets, keyboard/staff-
  style rendering.

The renderer, note-entry UI, and TEF codec each dispatch on instrument kind
via an `InstrumentDefinition` registry in `src/core/instruments/`. Adding an
instrument = adding a definition entry (tuning presets, renderer mapping,
TEF encoding rules) — no core changes.

## Backend: LAMP (system of record for accounts & library)

A LAMP stack (Linux + Apache + PHP + MySQL) is available on our
infrastructure and hosts the **accounts and song library**: users log in
through any browser and their library is served from the server. The backend
is core to v1 and lands in **Phase 2** (roadmap 06); Phase 1 develops
against the P0.6 mock server (seeded fixture accounts) with the local
cache as the storage layer, so development isn't blocked on the real
host.

Responsibilities:

1. **Accounts** — register (username + password; **email required**, verified
   via link), login/logout, session management. Open signup at launch
   (01 Q7) → email verification + auth rate limiting are mandatory
   controls.
2. **Song library** — CRUD + list/search per account; the server copy is
   authoritative.
3. **Sharing** (Phase 3) — public songs and share-to-user grants; read-only
   access — public songs to anonymous viewers, user grants to the named
   grantees (05 FR-10.2.5) — so they can learn the piece (05 F10);
   owner-controlled `.tef` download per share.

API shape:

- PHP REST API over HTTPS + JSON. Contract endpoints — the real backend
  implements this full surface; the P0.6 mock implements the P2-relevant
  subset (auth + songs + account endpoints) with identical shapes,
  gaining share/public endpoints in step with P3.5
  (`docs/mock-server.md` — a P0.6 deliverable — mirrors it):
  - `POST /api/auth/register` (creates the account and sends the
    verification email; if the relay fails the account persists
    unverified — no rollback — and the API returns 502
    `email_send_failed`; the user re-sends via
    `POST /api/auth/resend-verification`, FR-1.1.1),
    `POST /api/auth/login` (the wire field stays `username` — mock
    parity — but the lookup accepts a username OR an email identifier
    superset, one OR-query; P2.2), `POST /api/auth/logout`,
    `GET /api/auth/me`, `POST /api/auth/password-reset` (Q6 in 01),
    `POST /api/auth/password-change` (authenticated, requires current
    password; FR-1.1.3),
    `GET /api/auth/verify?token=<token>` — consume the registration
    verification link (FR-1.1.1; expired/used/unknown token →
    `verification_token_invalid`; the token rides in the query string,
    so access logs may capture it — accepted for single-use TTLs),
    `POST /api/auth/resend-verification` — re-send the registration
    verification email (FR-1.1.1; anti-enumeration: an unregistered
    email or an already-verified account gets the identical response
    with no send — same rule as password-reset requests; only
    pending-verification accounts trigger a send; rate-limited with
    the other `/api/auth/*` state-changing endpoints; delivery failure
    → `email_send_failed`),
    `POST /api/auth/password-reset/confirm` — body `{token, newPassword}`;
    completes the reset flow (FR-1.1.6); expired/used/unknown token →
    400 `reset_token_invalid` (the UI offers "request a new link"),
    `DELETE /api/account` — permanent deletion per 03 SR-5 (user + songs,
    cascade shares both directions, frees the username); requires the
    current password — the typed confirmation is the UI layer (FR-1.1.3).
    The presented password is TRIMMED before verification, matching
    register/login/password-change (all trim via requireString — no
    stored hash can end in whitespace); the mock verifies raw —
    reported divergence (P2.5 review). Accepted asymmetry (P2.5,
    reported): the endpoint is a password oracle with NO throttle —
    02 Q7 scopes the buckets to `/api/auth/*`, `/api/public/*` and the
    share-lookup step; `/api/account*` sits outside all three. Defense
    in depth: the caller already holds a live session (deleting with a
    KNOWN password needs no oracle), every guess costs a full bcrypt
    verify, and the blast radius is the session-holder's own account.
    Throttling would need a Q7 bucket-scope change (contract-level).
  - `PUT /api/account/settings` — update account fields: `displayName`
    (top-level Account field, 03 — VARCHAR(64) width bound, trimmed
    non-empty; over-width → 400 `validation_error`, the P2.2 review
    family) and `allowTefDownload` (settings;
    FR-1.1.3 / FR-10.1.3). Initial field set —
    `theme` (03 `Account.settings`) landed with themes at P3.6: the
    value domain is `'dark' | 'light'` (any other value → 400
    `validation_error`; the no-fields message names the set); the
    device choice (localStorage 'stringtab.theme' + the pre-paint
    script) is the anonymous/local posture AND the pre-server
    fallback; boot adoption: the ACCOUNT theme wins at sign-in (the
    id-keyed guard never clobbers a fresher local choice); a failed
    settings sync keeps the device choice and warns (03
    Account.settings carries the same record).
    `defaultInstrument` is post-v1 backlog (06) — no v1 phase schedules it.
  - `GET /api/songs` (list: id, title, artist, updatedAt, version; search
    server-side via `?q=` over title/artist and `?sort=updatedAt|title`,
    FR-1.2.1; delta fetch via `?since=<marker>` returns songs with
    `updated_at >= <marker>` — the boundary is INCLUSIVE (pinned):
    strictly-newer was rejected because equal timestamps can then
    silently skip updates, whereas an inclusive boundary only re-delivers
    the boundary song(s), which clients apply idempotently (whole-document
    snapshots; 03 SY-3's dirty-skip still protects unsynced local edits;
    tombstone eviction is idempotent). `updated_at` is `DATETIME(3)`
    (server UTC clock); the marker is the max `updatedAt` returned by the
    previous fetch — used by 03 SY-3; a first login with no stored marker
    does a full fetch and then stores the current max `updatedAt`.
    Tombstone writes bump `updated_at` so evictions land inside the
    window. Delta mode includes tombstoned songs (with `deleted_at` set) so
    clients can evict them and drop matching outbox entries; the normal
    list mode excludes tombstones),
    `GET /api/songs/{id}`, `POST /api/songs`, `PUT /api/songs/{id}`
    (optimistic concurrency, see Sync model), `DELETE /api/songs/{id}` —
    GET/PUT/DELETE on a tombstoned (or unknown) id → 404; a client that
    gets 404 for a queued outbox op drops that op (03 SY-4). Wire
    encodings pinned (P2.3 review): the `document` JSON round-trips
    `{}` stably — PHP's associative decode collapses an empty object
    to [], the encoder re-wraps it as `{}` (the mock returns {} and the
    frontend is built against that), and JSON_THROW_ON_ERROR fails
    loudly instead of measuring strlen(false) against the size gate;
    a concurrent same-UUID create returns 409 `song_exists` (the error
    contract below; proven with real parallel workers — single-worker
    php -S serializes).
  - `POST /api/songs/{id}/share` (grant read-only: body
    `{grant: {kind: "public"} | {kind: "user", username},
allowDownload?}` — to a user **by username**, or public),
    `PUT /api/songs/{id}/share/{shareId}` (update a grant's
    `allowDownload` override: body `{allowDownload: boolean | null}` —
    `null` clears the override, falling back to the account
    `allowTefDownload` default — 03 Share; the per-song UI toggle of
    FR-10.1.3 sets/clears it on all of the song's current grants),
    `DELETE /api/songs/{id}/share/{shareId}`,
    `GET /api/songs/{id}/shares` (owner view of grants) — all
    owner-authenticated; the share-target lookup — the username-
    resolution step inside `POST /api/songs/{id}/share` (grant by
    username) — is rate-limited per IP
    (`SHARE_LOOKUP_RATE_LIMIT_PER_MIN`, default 30 — 02 Q7; its own
    bucket: authenticated share requests fall outside both
    `AUTH_RATE_LIMIT_PER_MIN`'s `/api/auth/*` scope and
    `PUBLIC_RATE_LIMIT_PER_MIN`'s `/api/public/*` scope; an
    authenticated owner probing usernames via `user_not_found` remains
    possible but rate-limited — accepted residual, same framing as the
    registration probe below). Wire shapes pinned at P3.5 (the shipped
    contract): grants are IDEMPOTENT — 201 for a new grant, 200 for an
    existing one (the app-layer dedup over the shares table, 03 Share);
    a self-grant is rejected; re-granting an existing grant returns it
    UNMODIFIED — a differing body `allowDownload` is a silent no-op
    (override changes belong to the PUT above; share-tests section 2
    proves the no-mutation — the recorded judgment call).
  - `GET /api/public/@{username}/{songSlug}` — read-only song data for
    the learn view (05 F10, FR-10.2.5), matching the share-URL pattern
    `/@<username>/<song-slug>`; rate-limited with
    `PUBLIC_RATE_LIMIT_PER_MIN` — the bucket applies to all
    `/api/public/*` requests, authenticated or not (02 Q7) — no edit
    capability. Auth follows the resolved grant: `kind: "public"` →
    open to anyone; `kind: "user"` → requires a session belonging to a
    granted account, else 404 `song_not_found` (the song's existence is
    not leaked to non-grantees). User-granted songs never appear in the
    recipient's `GET /api/songs` — v1 access is URL-only. The response
    carries the effective `allowDownload` flag (share override else
    account default — 03 Share) so the learn view can hide the download
    affordance when disabled (05 FR-10.1.3/FR-10.2.3)
  - `GET /api/public/@{username}/{songSlug}/tef` — viewer `.tef`
    download (05 FR-10.2.3): server-serialized from the stored document
    (04 serializer) — never client-side, so the download toggle is
    enforceable server-side. Grant resolution identical to the learn
    endpoint above (public → anyone; user-granted → grantee session,
    else 404 `song_not_found`); the effective permission (share
    `allowDownload` override else account `allowTefDownload`) gates the
    response: disabled → 403 `download_disabled` (403 not 404 — a
    public song's existence is already disclosed by the learn
    endpoint; non-grantees on user-granted songs still hit 404 at grant
    resolution). Rate-limited with `PUBLIC_RATE_LIMIT_PER_MIN` (same
    bucket). The owner's own downloads are never gated (05 FR-2.2.1).
- Token policy (verification + reset): tokens are single-use and expire
  (registration verification: 48 h (`.env.example` `VERIFY_TOKEN_TTL_HOURS`);
  password reset: 60 min (`RESET_TOKEN_TTL_MINUTES`) — tunable in
  Phase 2 like the other limits, Q7); consumed tokens are invalidated
  server-side; verification emails can be re-sent on request
  (`POST /api/auth/resend-verification`; anti-enumeration — identical
  response for unregistered/already-verified emails, endpoint bullet
  above).
  Password-reset requests return the same response whether or not the
  email matches an account (anti-enumeration); a failed send is logged
  server-side and handled via the admin-mediated fallback (FR-1.1.6).
  `AUTH_RATE_LIMIT_PER_MIN` applies to all `/api/auth/*` state-changing
  endpoints (login, register, reset requests, verification re-sends, and
  the token-consuming `GET /api/auth/verify` — state-changing despite
  the GET method).
- Error contract (all endpoints): JSON `{ "error": { "code", "message" } }`
  with standard status codes — 400 validation, 401 unauthenticated, 403
  forbidden, 404 not found, 409 conflict (see Sync model; also
  `slug_taken`/`username_taken`/`email_taken`), 429 rate-limited (with
  `Retry-After`), 502 upstream mail-relay failure, 5xx server error.
  Code→status: `username_taken`/`slug_taken`/`email_taken`/`stale_version`
  → 409; `password_too_weak`, `username_reserved`,
  `verification_token_invalid`, `reset_token_invalid`,
  `document_too_large`, `song_limit_reached` → 400; `invalid_credentials`
  → 401; `email_unverified`, `download_disabled` → 403;
  `user_not_found`/`song_not_found` → 404; `rate_limited` → 429;
  `email_send_failed` → 502. ADOPTED SHIPPED SET (Phase 2 sync — the
  real backend adopts the mock-conventional codes as-is so the UI
  stays swappable via `VITE_API_BASE` alone): `song_exists` → 409 (a
  repeated client-generated UUID on create — the collision path SY-1
  once called unrealistic, P2.3 maps it); `validation_error` → 400,
  `unauthenticated` → 401, `not_found` → 404 (unknown route / SPA
  fallback), `forbidden` → 403 (the Origin-check failure),
  `method_not_allowed` → 405 (known path, wrong method); internal
  failures surface as `internal_error` (500) / `database_unavailable`
  (503). Oversized documents
  (> `MAX_DOCUMENT_BYTES`, 02 Q7) are rejected with 400 `document_too_large`
  — enforced server-side as well as client-side. Exceeding
  `MAX_SONGS_PER_ACCOUNT` (02 Q7, default 500) is rejected with 400
  `song_limit_reached` (server-side; the create UI surfaces the error,
  FR-1.2.6). Codes are stable strings — initial set: `username_taken`,
  `email_taken` (registration with an email already attached to another
  account), `username_reserved` (username on the reserved list — 03
  `Account.username`), `password_too_weak` (new password below the
  FR-1.1.7 minimum), `email_unverified`,
  `verification_token_invalid` (expired/already-used),
  `reset_token_invalid` (expired/used/unknown token on password-reset
  confirm — the UI offers "request a new link"),
  `invalid_credentials` (login with wrong username/password, FR-1.1.5),
  `email_send_failed` (verification email could not be delivered via the
  SMTP relay — registration send or FR-1.1.1 re-send; the UI offers a
  retry-later / contact-support path, the admin-mediated fallback of
  FR-1.1.6; reset-send failures are logged server-side per the token
  policy and never returned),
  `slug_taken`, `user_not_found` (share target does not exist),
  `song_not_found` (learn endpoint: unknown slug, tombstoned song, or
  non-grantee on a user-granted song — one code so existence is not
  leaked), `stale_version`, `document_too_large`, `rate_limited`,
  `song_limit_reached` (over `MAX_SONGS_PER_ACCOUNT`), `download_disabled`
  (viewer `.tef` download disabled per the effective share/account
  setting — 05 FR-10.1.3; set via the share endpoints above).
  Registration-collision disclosure is pinned: `username_taken` (409), `email_taken`
  (409), and `username_reserved` (400) are returned to the registering
  user — registration is a commitment flow where the user needs
  actionable feedback, the reserved list is public (03) so
  `username_reserved` leaks no account existence, and the endpoint is
  rate-limited like the rest of `/api/auth/*`. Anti-enumeration
  (identical responses) stays scoped to the discovery flows an
  unauthenticated party can query — password-reset requests and
  verification re-sends (token policy above). An email-existence probe
  via registration remains possible but rate-limited — accepted
  residual, documented here. Codes are not renamed or
  removed once shipped; the P0.6 mock server implements the same shapes
  (06).
- MySQL schema: `users`, `songs` (uuid PK, user FK, title/artist denormalized
  for list queries, `document` JSON/longtext, `version`, `updated_at`
  (DATETIME(3), UTC), `deleted_at` soft-delete tombstone), `sessions` (server-side session
  records, revocable — see Session design), `shares` (public/user grants,
  03 Share entity; created in P2, used from P3.5), `tokens`
  (verification/reset tokens — 03 Token entity), `slug_history` (old song
  slugs → redirects, 05 Q10), `rate_limit_buckets` (infra, not domain —
  migration 0003; see the outbound-mail/rate-limiter note above).
  Summary-level column set — 03's domain model
  is authoritative for columns (incl. `songs.slug` for the public lookup,
  `album`, `created_at`, and the `users` email/verification fields).
- Same-origin deployment under the PWA host (e.g. `/api`) preferred —
  sidesteps CORS and simplifies session cookies (Q4). Local dev keeps the
  same-origin property so httpOnly/SameSite=Lax cookies behave as in
  production: serve the app and `/api` through one origin (dev vhost alias
  or Vite `server.proxy`); `.env.example`'s default `VITE_API_BASE="/api"`
  assumes this. The e2e-sync proofs build dist/ with the same default
  (`npm run build:e2e-sync` = VITE_API_BASE=/api) — an absolute-API-base
  dist would cross-origin-fetch and drop the session cookie (P2.4 docs
  alignment; the default is also the mock-swap knob).
- Outbound mail: password-reset and verification emails go through the
  host's **Gmail SMTP relay** (01 Q6 resolved — the host cannot send mail
  directly); use an app password with a configurable sender address; Gmail
  sending limits are ample for reset/verification volume. The transport is
  configurable (`MAIL_TRANSPORT`, default `log`): `smtp` (production —
  Gmail relay) vs `log` (dev/test — mail captured to the app log), so the
  automated suite stays hermetic: the 06 P2 email criteria assert against
  the capture; the real relay is exercised in the manual pre-launch
  check. The real rate limiter is DB-backed (fixed-window, one bucket
  per (scope, client IP), the raw IP hashed into the bucket key — PII
  never sits in a disposable table; migration 0003
  `rate_limit_buckets`): the production target is Apache, where every
  request may land in a different worker and an in-process counter
  would enforce nothing (the mock's in-memory stub is explicitly "not
  a security control").
- Configuration via environment file: `.env` (gitignored) with a committed
  `.env.example` — DB credentials, SMTP relay settings (`SMTP_HOST`,
  `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` = app password, `MAIL_FROM` =
  sender, optional `MAIL_TRANSPORT`), base URLs, limits. No secrets in
  the repo; ops adds the real values on the host.
- Session design (02 Q6 resolved): server-side sessions behind an
  **httpOnly, Secure, SameSite=Lax cookie**; session records in MySQL so
  they are revocable; default lifetime 120 min (`.env.example`
  `SESSION_LIFETIME_MINUTES`); "remember me" extends lifetime (~30 days
  sliding). Session-fixation hygiene: the session ID is regenerated on
  login and on privilege change (e.g. email verification consumed,
  password changed).
  Same-origin deployment makes cookies the safe default (no token in JS
  reach); JWT revisited only if the API ever moves to a separate origin.
  Session lifecycle hygiene (P2.2, reported — wire shapes unchanged):
  login DESTROYS any session the request presented (a leaked pre-login
  cookie must not stay valid after re-login), and a completed password
  reset revokes EVERY session of the account (Q6 privilege-change
  framing). CSRF: SameSite attribute + Origin header check on the
  non-GET state-changing endpoints — the accepted Origin set is the
  request's own origin plus `ALLOWED_ORIGINS` (comma-separated extra
  values, `.env.example` — e.g. a separately-served dev frontend).
  `GET /api/auth/verify` is exempt from the
  Origin check — it is a top-level email-link navigation, which carries
  no Origin header; its CSRF exposure is bounded by the token policy:
  single-use tokens + session regeneration on consumption (the
  Session-fixation hygiene above).

## Sync model (server-authoritative, offline-tolerant)

- The client's `RemoteRepository` (API) is primary; IndexedDB is a cache of
  recently/always-opened songs plus an **outbox** of local changes.
- Every edit is applied locally first (cache + outbox), then pushed; the
  editor never blocks on the network. On reconnect (or `online` event /
  app focus / periodic tick — full trigger list per 03 SR-3), the outbox
  drains in order.
- **Concurrency**: `PUT` carries the client's known `version`; server
  rejects stale writes with 409. Resolution UX: prompt "keep server version
  / overwrite with mine" (explicit conflict resolution — the user
  chooses; no silent data loss). "Overwrite with mine" needs no special
  API flag: the
  client GETs the current song, re-stamps its local document with the
  server's `version`, and re-`PUT`s — a fresh 409 on the re-push simply
  re-prompts. Per-field merging is out of scope (01).
- **Drain failure handling** (03 SY-7): 401 (session expired
  mid-offline) → pause the drain + prompt re-login, outbox preserved;
  permanent 4xx (the op can never succeed — e.g. `song_limit_reached`,
  `document_too_large`) → quarantine the op so the in-order queue keeps
  flowing + surface it via the SY-5 status UI (a quarantined `create`
  holds the song's later ops — SY-7); 5xx/network → retry on the next
  trigger.
- **Outbox durability**: outbox entries are mirrored to localStorage (see
  NFR-6): the IDB write remains authoritative (SR-2), each entry is also
  written to a small localStorage record, and on boot any localStorage
  outbox record without a matching IDB entry is restored before draining.
  Mirror writes are best-effort: on `QuotaExceededError` (localStorage
  caps at ~5 MB per origin, and its UTF-16 encoding roughly doubles a
  2 MiB snapshot's footprint) the IDB write proceeds unimpeded — the
  mirror never blocks or fails an edit — and the app degrades to IDB-only
  durability with a one-time warning in the SY-5 status UI (03 SR-2).
  `navigator.storage.persist()` is requested after login to reduce
  eviction likelihood.
- **Deletes** are tombstones (`deleted_at`) so other devices sync the
  removal rather than resurrecting the song.
- **Login sync**: on login, fetch the song list delta via
  `GET /api/songs?since=<last sync marker stored per device>` (03 SY-3;
  inclusive `>=` boundary per §Backend — boundary song(s) may re-deliver
  and are applied idempotently); a first login with no stored marker does
  a full fetch and stores the current max `updatedAt`. Refresh the cache.
- **Dual session probe at boot (P2.5, judgment call — reported):** the
  client runs two cheap, unthrottled `GET /api/auth/me` probes — one
  for the routing guard (`sessionBootstrap`: authenticated / anonymous /
  no-api / unreachable) and one for the sync layer's session shadow
  (`syncingRepository` boot). The alternative (a memoized shared probe)
  couples the sync composition to the UI's routing needs for one
  request. `/api/auth/me` is exempt from the auth limiter (Q7 scope).
- **No guest editing**: songs are only created while logged in (client
  UUID, queued in the outbox, uploaded on reconnect). Anonymous visitors
  get read-only access to public songs through the unauthenticated
  public endpoint (user-granted songs: grantees' session — 05 FR-10.2.5)
  — they never touch the sync machinery.

## PWA & offline strategy

- **Precache**: full app shell (HTML/JS/CSS/fonts) at install time; app MUST
  boot with no network.
- **Offline library**: cached songs (IndexedDB) open and edit offline;
  edits queue in the outbox and sync on reconnect (Sync model above). Boot
  offline with last-synced library + a clear "offline — changes will sync"
  indicator.
- **Auth offline**: an existing session stays usable offline for cached
  content; login itself requires network.
- **Update flow**: `vite-plugin-pwa` `registerType: 'prompt'` (NOT
  'autoUpdate' — the P0.5 scaffold default): a waiting worker fires the
  FR-7.1 update toast and activation waits for the user's reload — an
  in-flight edit is never interrupted by a silent swap
  (`src/pwa/updateStore.ts`). User data is untouched (IndexedDB cache
  migrations, see 03).
- **File I/O**: `.tef` import/export baseline is the `<input type="file">`
  / Blob-download path (works everywhere, including iOS — NFR-6); File
  System Access API (`showOpenFilePicker` / `showSaveFilePicker`) is a
  progressive enhancement where available. Imported songs sync to the
  server like any other song.

## Account model (server-backed)

- Accounts live on the server: **username + password** (email required,
  verified — 05 FR-1.1.1), one library per account. Logging in from any
  browser/device shows the same library (with per-device cache).
- On-device session persistence (remember-me) so returning users land
  straight in their library.
- **Logout clears the session and the account cache** (03 SR-5): normally
  once the outbox is confirmed empty — the cache is rebuildable from the
  server. If the outbox is NOT empty (e.g. offline), logout is blocked
  until it drains unless the user explicitly confirms discarding the
  unsynced changes (confirmation copy names the pending count). Best
  practice for shared devices.
- Session cookie is httpOnly/Secure/SameSite=Lax (§Backend, Session
  design); no passwords, tokens, or song content in localStorage —
  **except** the transient outbox-durability mirror (§Sync model, NFR-6):
  it holds pending song snapshots only while unsynced, is purged
  entry-by-entry as the outbox drains, and is cleared on logout (SR-5).
- Library backup/restore: `.tef` export per song and account JSON export
  (03) remain available as user-owned escape hatches — the server is the
  convenience, `.tef` is the portability.

## Directory layout

```
src/
  core/           # framework-agnostic document model, editing, TEF, layout
    model/
    edit/
    instruments/  # instrument registry: fretted defs (+ reserved keyboard
                  # kind), presets
    tef/
    layout/
  app/            # UI framework code
    components/
    views/        # library, editor, account screens
    state/
    storage/      # IndexedDB + SongRepository implementations
  server/         # (Phase 2) PHP/LAMP API source: auth + songs + account endpoints
  workers/        # (if any) background workers e.g. TEF parse off-main-thread
  pwa/            # service worker glue, manifest assets
  styles/
tests/
  core/           # unit tests mirroring src/core
  e2e/            # Playwright
tools/            # analysis/dev tooling outside the app (e.g. tef-probe,
                  # 06 P0.2a; mock-server, 06 P0.6)
spikes/           # P0.1 framework spike (throwaway; not shipped layout)
```

## Non-functional requirements

- NFR-1: Song content is stored on our servers under user accounts:
  transport MUST be HTTPS-only; per-account isolation enforced server-side
  on every query; no third-party telemetry of song content; server DB
  backups are the ops responsibility (documented in the runbook).
- NFR-2: Editor interaction latency: keystroke-to-render < 50ms for
  documents of up to 200 measures (inclusive — the P1.9 stress document
  is exactly 200 measures).
- NFR-3: Bundle: initial JS gzipped < 250 KB.
- NFR-4: Mouse/touch-first editing with right-click context menus (05
  FR-3.2.1); keyboard shortcuts are an auxiliary for power users.
- NFR-5: Accessibility — **deferred (owner decision, v0.11 review round)**:
  no a11y requirement gates v1; best-effort only (ARIA summaries where
  they come naturally with the renderer). Revisit post-1.0 (06 backlog).
- NFR-6: Browser support (resolved v0.7): desktop Chrome + Firefox
  (current and prior major versions), mobile Safari on iOS. iOS PWA
  caveats acknowledged in design: no File System Access API (the
  `<input type="file">` / Blob-download path is the primary flow, not the
  fallback), and WebKit may evict storage under pressure — the IndexedDB
  cache MUST tolerate being wiped and rebuilt from the server. Outbox
  survival is NOT guaranteed by IndexedDB alone under eviction, so the
  design adds the §Sync model's outbox-durability mirror (localStorage +
  `persist()` request + the SY-5 "N changes pending" indicator kept
  persistently visible). If both stores are lost, unsynced local changes
  are lost — an accepted, documented residual risk on iOS under storage
  pressure.
- NFR-7: A privacy policy page (draft: `docs/privacy-policy.md`) MUST be
  published on the host before open signup is enabled. There is NO
  signup-open flag in the codebase or `.env` — registration is open by
  design (01 Q7; email verification + auth rate limiting are the
  mandatory controls), so NFR-7 is an OPERATIONAL launch procedure
  (runbook: `docs/development-setup.md` §P2.11), not a config switch.
  A code-level gate (e.g. a `SIGNUP_OPEN` flag on the register
  endpoint) would be a spec change first — this section owns the
  contract.

## Dev plan

This doc carries no separate stage plan: implementation is decomposed in
06 — scaffold and research in Phase 0 (P0.1, P0.5–P0.7), backend/sync/TEF
work in P2.1–P2.11. PRs satisfy the requirement IDs cited here per the 06
phase-gate process.

## Open Questions

- [x] Q1: ~~Preact vs Svelte~~ — **resolved in v0.12: Preact is the
      committed default**, validated by the P0.1 spike rather than decided by
      it. Approved tie-breaker: if bundle sizes are within 10% and both
      frameworks pass the SVG hit-test toy and a context-menu/ecosystem check
      (right-click menus per FR-3.2.1/NFR-4, date pickers), stay on Preact;
      Svelte may overturn the default only with a demonstrated compile-time
      win on the 200-measure layout. Spike outcome + rationale recorded in
      06 P0.1 and the tech-stack table.
- [x] Q2: ~~SVG vs Canvas~~ — **resolved in v0.10: SVG default** (hit-
      testing/inspectability for mouse-first editing); the P1.9 200-measure
      stress test is a validation gate — fall back to Canvas only if NFR-2
      cannot be met.
- [x] Q3: ~~Web Workers for large TEF files~~ — **resolved in v0.10: no
      worker by default**; benchmark in P1.9 and revisit only if parsing >1 MB
      files blocks the main thread.
- [x] Q4: ~~Deployment topology~~ — **resolved in v0.6: PWA + `/api` on
      the same Apache vhost** (accepted "for now"; revisit if the API needs to
      scale out or split).
- [x] Q5: ~~PHP API style~~ — **resolved in v0.7: plain PHP + PDO with a
      tiny router**; no framework dependency on the host.
- [x] Q6: ~~Session cookie vs JWT~~ — **resolved in v0.6: httpOnly session
      cookie** (see §Backend, Session design).
- [x] Q7: ~~Server-side limits~~ — **resolved in v0.10: proposed defaults
      approved**: max 500 songs/account (`.env.example` `MAX_SONGS_PER_ACCOUNT`;
      overflow → 400 `song_limit_reached`, FR-1.2.6), max 2 MiB (2,097,152
      bytes) document (400 `document_too_large`, enforced server-side and
      client-side — `MAX_DOCUMENT_BYTES`), auth rate limit ~10 attempts/min/IP
      (`.env.example` `AUTH_RATE_LIMIT_PER_MIN`), public-endpoint limit 60
      requests/min/IP — all `/api/public/*` requests, authenticated or not
      (`.env.example` `PUBLIC_RATE_LIMIT_PER_MIN`; §Backend learn endpoint),
      share-target lookup limit 30 requests/min/IP — the username-resolution
      step inside `POST /api/songs/{id}/share` (`.env.example`
      `SHARE_LOOKUP_RATE_LIMIT_PER_MIN` — own bucket; §Backend share
      endpoints). Tune during Phase 2 if needed.
