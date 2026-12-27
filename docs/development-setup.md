# Development Setup

How to configure credentials and run the stack locally for development,
testing, and validation.

## Prerequisites (verified present on the dev machine, Dec 2026)

- Node.js 22 + npm (frontend build/tooling)
- PHP 8.2 CLI (backend)
- MariaDB 10.11 / MySQL (database)

## 1. Configuration / credentials

All environment-specific configuration lives in a single root `.env` file:

```bash
cp .env.example .env
# then edit .env and fill in the values
```

- `.env` is **gitignored** — credentials never enter the repo.
- `.env.example` is tracked and documents every variable.
- Who fills what:
  - **You (operator):** database password, Gmail app password
    (`SMTP_PASS`) + sender address (`MAIL_FROM`) — needed from Phase 2 —
    and any host-specific URLs.
  - **Dev (me):** everything else keeps its template default.
- Frontend variables use the `VITE_` prefix (Vite convention); backend
  variables are read by the PHP app at runtime.

### Creating the local dev database

```sql
CREATE DATABASE stringtab_dev CHARACTER SET utf8mb4;
CREATE USER 'stringtab_dev'@'localhost' IDENTIFIED BY '<pick-a-password>';
GRANT ALL PRIVILEGES ON stringtab_dev.* TO 'stringtab_dev'@'localhost';
FLUSH PRIVILEGES;
```

Then set `DB_USER` / `DB_PASSWORD` in `.env` to match.

### Gmail SMTP (Phase 2 only)

Create a Google **App Password** (requires 2FA on the account) at
<https://myaccount.google.com/apppasswords>, then fill in the SMTP block
of `.env`: `SMTP_HOST` / `SMTP_PORT` (defaults `smtp.gmail.com:587`),
`SMTP_USER`, `SMTP_PASS` (the app password), and `MAIL_FROM`
(`Sender Name <address>` form). Optional `MAIL_TRANSPORT` selects the
transport: `log` (default — mail captured to the app log, keeps dev/test
hermetic) vs `smtp` (production relay). Nothing here is needed until the
backend email features (verification, password reset) are built.

## 2. Running the stack

(Commands will be finalized with the Phase 0 scaffold; planned shape:)

- Frontend: `npm install && npm run dev` (Vite dev server, PWA plugin)
- Backend: `php -S localhost:8080 -t src/server/public` (dev server) with the
  `.env` loaded — superseded for Phase 2 by the same-origin dev server in
  the Addendum at the bottom of this doc (`php -S localhost:8788
src/server/public/router.php`)
- Database: local MariaDB service

## 3. Testing / validation accounts

Phase 2 will add seeded dev accounts + fixture songs for manual validation;
until then, register through the UI (or mock server) against the local DB.

## Addendum — Phase 2 backend dev server (P2.1)

The real backend skeleton (plain PHP + PDO + tiny router, 02 Q5) now
lives under `src/server/` with its CLI tools in `tools/server/`.
Serving story (02 Q4 — same-origin preferred): one `php -S` process
serves **both** the built frontend (`dist/`) and `/api` from a single
origin, so httpOnly/SameSite=Lax session cookies behave exactly as in
production — no Vite proxy, no CORS, nowhere.

**Port map:** the P0.6 mock owns `8787` (docs/mock-server.md); the real
backend dev server uses **`8788`** (`SERVER_PORT` in `.env` overrides).
They must not collide.

**Mailed links + `APP_URL`:** verification/reset emails link to the SPA
landing routes (`<APP_URL>/#/verify?token=` / `<APP_URL>/#/reset?token=`
— friendly pages that consume the token via the unchanged
`/api/auth/*` endpoints). `APP_URL` defaults to
`http://localhost:<SERVER_PORT>` — it follows the port the server
actually runs on (a server on 8791 mails links pointing at 8791);
set `APP_URL` explicitly on production hosts (the real public origin).
A blank `APP_URL` (`APP_URL=` or `APP_URL=/`) is treated as unset and
falls back to the same derived default — a hostless link would be
unresolvable by mail clients. **Binding gotcha:** the dev/e2e servers
bind `127.0.0.1` while the derived default says `localhost` — on hosts
where `localhost` resolves only to `::1`, a `127.0.0.1`-bound
`php -S` won't answer the default mailed link (browsers fall back to
the next resolved address; curl-following users may not). Set
`SERVER_PORT`/`APP_URL` consistently, or bind the server to the
address the link names.

```bash
# 1. configure (once): DB_* credentials in .env (see §1 above)
cp .env.example .env   # then fill in DB_HOST/DB_NAME/DB_USER/DB_PASS

# 2. apply migrations (idempotent — safe to re-run any time)
php tools/server/migrate.php
php tools/server/migrate.php --status   # report applied/pending

# 3. build the frontend once (the dev server serves dist/)
npm run build

# 4. run the same-origin dev server (repo root)
php -S localhost:8788 src/server/public/router.php
```

Then open `http://localhost:8788` — the app shell and `/api/*` share
that origin. `VITE_API_BASE` stays overridable as before; when running
the Vite dev server separately, proxy `/api` to the backend (or the
mock) the same way docs/mock-server.md describes — only the proxy
target changes.

### Backend tooling

```bash
php tools/server/purge-tokens.php          # purge expired/consumed tokens
                                           # + expired sessions + dead
                                           # rate-limit buckets; schedule
                                           # with cron — see
                                           # src/server/README.md §Auth
php tools/server/harness.php schema-check  # schema vs 03 (tables/columns/
                                           # indexes/FKs) — test-only
php tools/server/harness.php session-roundtrip
php tools/server/harness.php token-purge-check
php tools/server/tests/run.php             # zero-dep unit tests
bash tools/server/smoke.sh                 # full gate: unit tests +
                                           # migration idempotency +
                                           # schema + live server boot +
                                           # contract + stores + static
bash tools/server/auth-tests.sh            # P2.2 auth integration gate:
                                           # boots the real server + DB and
                                           # exercises the whole /api/auth
                                           # contract (register → verify →
                                           # login → logout, reset, rate
                                           # limit, session hygiene)
bash tools/server/songs-tests.sh           # P2.3 songs integration gate
bash tools/server/share-tests.sh           # P3.5 sharing integration gate:
                                           # share grant/revoke/override,
                                           # the public learn + viewer-tef
                                           # surfaces, slug redirects, rate
                                           # limit buckets (needs node for
                                           # the export bundle — the script
                                           # builds it)
```

The viewer .tef endpoint (`GET /api/public/@username/slug/tef`) is
server-serialized through the canonical 04 serializer — a TypeScript
module the PHP backend cannot run directly — via a node bridge
(`src/server/TefExportBridge.php` + `tools/tef-export/`). One
serializer, no PHP fork. The bridge needs the built bundle:

```bash
npm run build:tef-export   # esbuild bundle → tools/tef-export/dist/
```

The integration suites + the mock smoke build it themselves; a manual
`php -S` dev server needs it built once (a missing bundle answers 500
`internal_error` with the fix named — never a silent failure).
Deployment note (reported delta): production hosts need the node
binary (`TEF_EXPORT_NODE_BIN`, default `node`) + the bundle — the
LAMP stack alone is not enough for the viewer download endpoint.
Two deployment gotchas are pinned by the P3.5 review:

- **Missing binary is NOT a start failure.** `proc_open` with an argv
  array does not fail when the binary is absent — the child exits 127
  with EMPTY stderr (no shell to print "command not found"), so the
  bridge's start-failure branch never fires for it. The failure log
  special-cases 127 (and any empty-stderr non-zero) and names the fix
  (`TEF_EXPORT_NODE_BIN` / `npm run build:tef-export`).
- **The bundle can go stale.** `tools/tef-export/dist/cli.mjs` is a
  gitignored build artifact; a deploy that skips
  `npm run build:tef-export` after serializer sources changed serves
  STALE serialization silently. The build (`tools/tef-export/build.mjs`)
  therefore records a sha256 over the bundle's exact input closure +
  a sidecar manifest (`dist/source-manifest.json`); every viewer-.tef
  request re-hashes the listed sources and LOGS (never blocks — the
  02 error set has no "deployment is old" code) a named staleness
  warning on mismatch. Deploy = run `npm run build:tef-export` after
  every serializer change; the log tells you when a host skipped it.

The harness CLI is **test-only** — nothing under `tools/` is routed or
exposed by any `/api` endpoint.

### P2.4 sync e2e proofs (real backend, same-origin)

```bash
npm run test:e2e:sync
```

Builds `dist/` with `VITE_API_BASE=/api` (`build:e2e-sync`) and runs
`tests/e2e-sync/` against the REAL backend served same-origin by
`tools/e2e/serve-real-backend.sh` (php -S on 8788: dist/ + /api; mail
log captured for verification tokens; migrations run automatically;
the viewer-.tef export bundle is built — the sharing proofs need it).
The suite proves the 06 Phase 2 sync exit criteria: offline edit/create
→ reload → reconnect drain (no loss), both SY-2 conflict resolutions,
and the cross-browser library loop — plus the P3.5 sharing proofs
(`sharing.spec.ts`: the 06 Sharing exit criteria, verbatim).
Requirements: configured `.env` (DB_* credentials) + reachable
database. Details: docs/sync-layer.md §Running the sync e2e proofs.

The P1 suites stay on `npm run preview` (`npm run test:e2e`) — local-only
behaviour, no backend needed.

**Verification runs:** with `CI` unset, Playwright silently REUSES any
server already answering on 4173 (`reuseExistingServer:
!process.env.CI`) — a `vite preview` predating your commit gets
re-tested without a word. Kill the stale preview first, or rebuild and
run `CI=1 npm run test:e2e`, before verifying anything.

### Config notes

- The PHP app reads the repo `.env` (gitignored); the real process
  environment overrides it (handy for CI). Missing required vars
  (`DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASS`) fail loudly at startup —
  see `src/server/Config.php` and `.env.example` for every key and
  default.
- `MAIL_TRANSPORT=log` (default) captures mail to the app log — the
  P2 email e2e stays hermetic against it (02 §Backend); `smtp` uses the
  Gmail relay block and requires the `SMTP_*`/`MAIL_FROM` keys.
- Secrets never appear in logs, error messages, or `--status` output.

## P2.11 — Ops gate: privacy policy (NFR-7) + DB backup routine

### Signup-open gate (NFR-7) — RUNBOOK

**State of the world:** there is NO signup-open flag in the codebase or
`.env.example` — the registration endpoint (`POST /api/auth/register`)
is open by design ("Open signup at launch", 02 §Backend / 01 Q7; email
verification + auth rate limiting are the mandatory controls that make
that safe). The NFR-7 gate is therefore an **operational launch
procedure**, not a config switch:

1. **Fill the policy placeholders.** `docs/privacy-policy.md` carries
   bracketed `[...]` items that need real operator values before
   publication: app URL, operator name + contact email, hosting
   location, the children's-age decision, publication date. (The
   Gmail-relay facts — FR-1.1.1's relay, app-password auth, recipient
   address transmitted for delivery — are filled in; §4.)
2. **Publish on the host** (a DEPLOY action, outside this repo): put
   the policy at a reachable URL on the LAMP host (e.g. `/privacy`).
   This is the operator step — the repo cannot publish anything.
3. **ONLY THEN open/announce signup.** Runbook line (put it in the
   launch checklist):
   > NFR-7 gate: before enabling or announcing open signup, verify the
   > privacy policy is reachable at `https://<host>/privacy` (curl
   > returns the policy, not a 404). Signup stays closed/quiet until
   > that check passes.
4. **Re-check on material policy changes** (§8 of the policy): a
   material change re-triggers the notification promise (email to
   account holders) — publication precedes notification.

If a code-level gate is ever wanted (e.g. a `SIGNUP_OPEN` flag on the
register endpoint), that is a spec change first (02 §Backend owns the
contract) — do not add config unilaterally.

### DB backup routine (NFR-1 / FR-9.2 precursor)

**What:** logical backups of the MySQL/MariaDB database (`stringtab`
schema: users, songs, sessions, tokens, slug_history, shares,
rate_limit_buckets). Song content lives here (NFR-1) — backups are the
ops responsibility.

**Schedule (recommended cron, daily off-peak):**

```bash
# /etc/cron.d/stringtab-backup — adjust user/path/retention to the host
0 3 * * * mysqldump --single-transaction --routines --triggers \
  stringtab | gzip > /var/backups/stringtab/stringtab-$(date +\%F-\%H\%M).sql.gz
# Retention: keep 14 daily dumps; prune older:
10 3 * * * find /var/backups/stringtab -name 'stringtab-*.sql.gz' -mtime +14 -delete
```

- `--single-transaction` gives a consistent InnoDB snapshot WITHOUT
  locking tables (the app keeps serving during the dump).
- Copy dumps OFF the DB host (rsync/rclone to object storage or a
  second machine) — a backup on the same disk as the database is not
  a backup.
- The dumps contain user data (emails, song content, password hashes)
  — encrypt at rest on the storage target and restrict access.

**Restore drill (test quarterly — an untested backup is a rumor):**

```bash
# 1. restore the dump into a scratch database first:
gunzip -c stringtab-<date>.sql.gz | mysql stringtab_restore_test
# 2. verify schema + app boot against it:
php tools/server/harness.php schema-check   # schema vs 03
# 3. only then restore over production (maintenance window):
gunzip -c stringtab-<date>.sql.gz | mysql stringtab
php tools/server/migrate.php                # idempotent — safe post-restore
```

**Scope note:** FR-9.2 (P4) formalizes admin/ops tooling (user lookup,
account-deletion support, backup/restore runbook integration). This
section is the P2.11 documentation of the routine; the tooling lands
with P4.
