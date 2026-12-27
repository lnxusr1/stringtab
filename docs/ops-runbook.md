# StringTab ops runbook

Scope: FR-9.2 admin/ops tooling (06 §P4.2) — the account-lookup /
account-deletion / backup / restore surface, plus the rate-limit and
log-mail maintenance procedures. Song content lives in the server
database under user accounts (02 NFR-1): **the backup is the product's
insurance policy — treat §2 and §3 as load-bearing.**

Who this is for: whoever operates the LAMP host (02 §Backend). No
application code knowledge required — every step below is a command
with its expected output.

Layout of the tooling:

- CLI: `tools/ops/ops.php` (this document §1)
- Housekeeping CLIs that predate it: `tools/server/purge-tokens.php`,
  `tools/server/migrate.php` (§4)
- Server internals: `src/server/` (see `src/server/README.md`)

## 1. The ops CLI

```bash
php tools/ops/ops.php --help          # command overview
php tools/ops/ops.php <command> --help  # per-command flags
```

Exit codes (pinned by 06 P4.2): `0` ok · `1` operational failure
(DB, file, subprocess) · `2` usage error — unknown flags print the
usage text and exit 2, never a silent no-op.

Configuration comes from the repo `.env` (`DB_HOST`, `DB_PORT`,
`DB_NAME`, `DB_USER`, `DB_PASS`; process environment overrides the
file — see `src/server/Config.php`). The DB password is passed to
mysqldump/mysql through `MYSQL_PWD`, never through argv (argv is
world-readable via `/proc`).

### user-lookup

```bash
php tools/ops/ops.php user-lookup --username <name>
php tools/ops/ops.php user-lookup --email <addr>
```

Prints the account's public identity plus usage counts (songs,
shares both directions, sessions, pending tokens). **The email is
masked** (`j***@c***.com`) — FR-9.2 ops hygiene; the password hash is
never printed (the lookup query SELECTs the row in full — the hash is
read into memory, but no code path here echoes it). Username and
display name stay visible: they are the account's public identity
(03: share URLs are `/@username/slug`). Exit 1 when no account
matches.

### account-delete

```bash
php tools/ops/ops.php account-delete --username <name> --yes
php tools/ops/ops.php account-delete --email <addr> --yes
```

**PERMANENT** deletion (05 FR-1.1.3, 03 SR-5): the users row plus
every cascaded row — songs (including tombstones), slug history,
sessions, tokens, and shares in BOTH grant directions (the 0001
foreign keys do the cascading, inside one transaction). The username
is freed for reuse afterwards. `--yes` is REQUIRED — without it the
command exits 2 without touching the database. The blast radius
(counts) is printed before the delete; the deletion is verified after
(it).

Asymmetry, reported for honesty: the user-facing API route
(`DELETE /api/account`) additionally requires the account's current
password. This CLI is the admin-mediated fallback (02 §Backend) —
its gate is `--yes`, so run it only on a verified support request.

### db-backup / db-restore

```bash
php tools/ops/ops.php db-backup [--out <file.sql.gz>] [--db <name>]
php tools/ops/ops.php db-restore --file <dump.sql[.gz]> --yes [--db <name>]
```

See §2 (backup) and §3 (restore drill) for the procedures that put
these commands to work.

## 2. Backup (NFR-1)

**What:** logical backups of the MySQL/MariaDB database (schema:
`users`, `songs`, `sessions`, `tokens`, `shares`, `slug_history`,
`rate_limits`, `migrations`). The dumps contain user data — emails,
song content, password hashes — so: encrypt at rest on the storage
target, restrict access, and never commit a dump to the repo.

**The stack is MySQL/MariaDB** (02 §Backend; `src/server/Db.php`). The
P4.2 mini-spec's "pg_dump/psql" wording is a spec slip — recorded in
§7 — the wrappers shell out to `mysqldump`/`mysql`.

### Scheduled (recommended cron, daily off-peak)

```bash
# /etc/cron.d/stringtab-backup — adjust user/path/retention AND the
# database name to the host: every recipe here says `stringtab`, but
# this repo's dev host runs `music_creator` (.env DB_NAME — see the
# §3 proof table).
#
# Point cron at the ops CLI, NOT at bare mysqldump: the wrapper
# checks the child's exit code, removes the partial dump on failure,
# and reads DB_HOST/DB_PORT/DB_USER/DB_PASS from the repo .env. A
# bare `mysqldump | gzip` line fails two ways on cron — no
# credentials (cron has no tty for a password prompt), and no
# pipefail: gzip exits 0 even when mysqldump died, minting a corrupt
# backup nightly, silently.
0 3 * * * cd /var/www/stringtab && php tools/ops/ops.php db-backup --out /var/backups/stringtab/stringtab-$(date +\%F-\%H\%M).sql.gz >> /var/log/stringtab-backup.log 2>&1
# Retention: keep 14 daily dumps; prune older:
10 3 * * * find /var/backups/stringtab -name 'stringtab-*.sql.gz' -mtime +14 -delete
```

- `--single-transaction` (pinned inside the wrapper) gives a
  consistent InnoDB snapshot WITHOUT locking tables — the app keeps
  serving during the dump.
- Copy dumps OFF the DB host (rsync/rclone to object storage or a
  second machine) — a backup on the same disk as the database is not
  a backup.

**Raw-shell alternative** (only where the ops CLI cannot run): supply
the credentials yourself (MYSQL_PWD in the cron environment, or a
`--defaults-extra-file` — never argv, it is world-readable via
`/proc`), make the pipeline's exit status mysqldump's (`set -o
pipefail` — gzip's exit 0 otherwise masks a dead mysqldump), and
verify the member afterwards with `gzip -t`:

```bash
0 3 * * * bash -c 'set -o pipefail; f=/var/backups/stringtab/STRINGTAB-$(date +\%F-\%H\%M).sql.gz; mysqldump --single-transaction --routines --triggers --defaults-extra-file=/root/.my-backup.cnf STRINGTAB_DB | gzip > "$f" && gzip -t "$f"'
```

### Manual (the ops CLI)

```bash
php tools/ops/ops.php db-backup --out /var/backups/stringtab/stringtab-$(date -u +%F-%H%M).sql.gz
```

Default output (no `--out`): `stringtab-<UTC timestamp>.sql.gz` in
the current directory. The wrapper runs
`mysqldump --single-transaction --routines --triggers
--default-character-set=utf8mb4` (utf8mb4 per 03's unicode
requirement) and streams the dump straight into gzip — chunked, so
memory stays flat regardless of dump size.

### Proving a dump is good (do this after every backup)

```bash
gzip -t stringtab-<date>.sql.gz                    # integrity (exit 0 = clean)
gunzip -c stringtab-<date>.sql.gz | grep -c "CREATE TABLE"   # expect 8
gunzip -c stringtab-<date>.sql.gz | grep -c "$DB_PASS"       # expect 0 — no credential leakage
```

A dump that fails any of these is not a backup — re-run it.

## 3. Restore drill (NFR-1 — quarterly)

An untested backup is a rumor. The drill restores into a SCRATCH
database first; production is only ever restored in a maintenance
window, and only after the scratch drill passes.

### Steps

```bash
# 1. take (or reuse) a dump and prove it:
php tools/ops/ops.php db-backup --out /var/backups/stringtab/scratch-drill.sql.gz
gzip -t /var/backups/stringtab/scratch-drill.sql.gz

# 2. create the scratch database AND grant the app user rights on it
#    (both need privileges the app user deliberately does NOT have —
#    run as the host's DB admin, §7). The GRANT is what makes steps
#    3–5 runnable: db-restore's pre-check authenticates as the .env
#    DB_USER, which holds privileges on the APP database only —
#    without the grant it fails 1044/1045 before touching the dump
#    (this step used to contradict §7; it does not any more). Match
#    the user@host part to the app account's actual host:
mysql -e "CREATE DATABASE stringtab_restore_test;"
mysql -e "GRANT ALL PRIVILEGES ON stringtab_restore_test.* TO '<app-db-user>'@'localhost';"

# 3. restore into the scratch database via the CLI (the app user is
#    fine now — the step-2 grant covers the scratch database):
php tools/ops/ops.php db-restore \
  --file /var/backups/stringtab/scratch-drill.sql.gz \
  --db stringtab_restore_test --yes

# 4. verify schema freshness against the scratch DB (Config lets the
#    process env override .env — see src/server/Config.php):
DB_NAME=stringtab_restore_test php tools/server/migrate.php --status
#    expect: "pending: (none)"

# 5. verify row counts match the source database (spot-check the
#    tables that matter — users, songs, shares). Both connections run
#    as the app user (the grant covers the scratch db); adjust the
#    source db name to the host — `stringtab` here, `music_creator`
#    on the dev host:
mysql stringtab -e "SELECT COUNT(*) FROM users; SELECT COUNT(*) FROM songs;"
mysql stringtab_restore_test -e "SELECT COUNT(*) FROM users; SELECT COUNT(*) FROM songs;"

# 6. tear the scratch database down (DB admin) — revoke the step-2
#    grant first, so the app user's privilege map returns to its
#    pre-drill shape:
mysql -e "REVOKE ALL PRIVILEGES ON stringtab_restore_test.* FROM '<app-db-user>'@'localhost';"
mysql -e "DROP DATABASE stringtab_restore_test;"
```

Only then, in a maintenance window (app stopped or read-only):

```bash
php tools/ops/ops.php db-restore --file <dump.sql.gz> --yes   # WARNING: production target
DB_NAME=<prod-db> php tools/server/migrate.php                # idempotent — safe post-restore
```

### What the restore wrapper guarantees

- `--yes` is REQUIRED (restore overwrites; a typo must not clobber).
- The target database is probed BEFORE any file work — "Unknown
  database" fails fast with a clear message instead of after a long
  stream.
- Format is detected by MAGIC BYTES, not extension (`.sql.gz` gzip or
  plain `.sql`); BOTH formats are normalized chunked into a temp file
  (gzip decoded, plain copied), so the filename never reaches the
  `source` SQL string — a newline in a user-supplied filename would
  otherwise split the statement stream (P4 review #4).
- A truncated or corrupt dump fails LOUDLY: the gzip trailer
  (CRC32 + ISIZE) is verified against the decoded payload, and
  `mysql --abort-source-on-error` makes any SQL error exit nonzero —
  without that flag the client would exit 0 on a half-restored
  database (verified on MariaDB 10.11).
- Targeting the configured production database prints a loud WARNING
  line first.

### Proof status on the P4.2 development host (2026-12-23)

| Step                                                   | Status                    | Evidence                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------ | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `db-backup` produces a valid dump                      | **PROVEN**                | `gzip -t` clean; all 8 `CREATE TABLE` statements present; row counts match the live DB (users 18, songs 14); zero occurrences of the DB password in the dump                                                                                                                                                                                                     |
| `db-restore` guards                                    | **PROVEN**                | missing file / directory / unreadable → exit 1; missing `--yes` or `--file` → exit 2 (usage); unreachable target DB → exit 1 before any streaming                                                                                                                                                                                                                |
| `db-restore` transport                                 | **PROVEN**                | comment-only no-op restores (gzip and plain) exit 0 against the live DB with zero data change; corrupt-byte and truncated gzip dumps rejected (CRC/ISIZE mismatch); invalid SQL aborts with the client's stderr surfaced                                                                                                                                         |
| `db-restore` into a scratch database (steps 2–6 above) | **UNPROVEN on this host** | the app DB user holds `ALL PRIVILEGES ON music_creator.*` only — `CREATE DATABASE stringtab_restore_test` is denied (errno 1044), and no scratch database exists to restore into. The exact steps are recorded above for a host whose DB admin can run them. This is the one drill step the development environment cannot prove; run it on the first real host. |

## 4. Rate-limit bucket maintenance

The limiter (`src/server/RateLimiter.php`) is DB-backed: one row in
`rate_limits` per (scope, client IP), fixed 60-second windows. The raw
IP is hashed into `bucket_key` (sha256) — PII never sits in a table
the purge sweep treats as disposable, so there is deliberately no way
to inspect "who is in which bucket" from the data.

Scopes and defaults (`.env.example`, 02 Q7):

| Scope          | Env var                           | Default | Applied to                                                          |
| -------------- | --------------------------------- | ------- | ------------------------------------------------------------------- |
| `auth`         | `AUTH_RATE_LIMIT_PER_MIN`         | 10      | all `/api/auth/*` state-changing endpoints + `GET /api/auth/verify` |
| `public`       | `PUBLIC_RATE_LIMIT_PER_MIN`       | 60      | all `/api/public/*` (learn + viewer-tef)                            |
| `share-lookup` | `SHARE_LOOKUP_RATE_LIMIT_PER_MIN` | 30      | username resolution inside `POST /api/songs/{id}/share`             |

### Maintenance

Closed windows are dead weight (a closed window can never be
incremented again). The existing housekeeping CLI sweeps them along
with tokens and sessions:

```bash
php tools/server/purge-tokens.php
# purged N token row(s), M expired session row(s), K rate-limit bucket(s)
```

Recommended cron (the purge CLI covers all three tables in one call):

```bash
# /etc/cron.d/stringtab-housekeeping — hourly is plenty; windows are 60 s
5 * * * * cd /var/www/stringtab && php tools/server/purge-tokens.php >> /var/log/stringtab-purge.log 2>&1
```

### Troubleshooting 429s

- The error contract answers `429 rate_limited` with a `Retry-After`
  header (seconds until the window closes) — clients back off on it.
- A legitimate user locked out of auth: the bucket is per-IP, so the
  usual cause is a shared NAT/office IP burning the 10/min budget
  (registration + resend + login storms). Wait out the window or
  raise `AUTH_RATE_LIMIT_PER_MIN` — do NOT hand-delete rows: the
  purge sweep already reclaims them within the hour.
- Bucket rows older than 60 seconds are garbage by definition — if
  they accumulate, the cron above is missing.

## 5. Log-mail transport inspection

`MAIL_TRANSPORT=log` (the dev/test default, `.env.example`) writes
every outbound message to the application log instead of a relay
(`src/server/LogMailer.php`) — the automated suites stay hermetic and
parse the links back out.

The capture line (single line, deliberately — wrapped messages would
split links):

```
[stringtab-mail] mail(to=<addr>, subject=<subj>): <body>
```

Bodies carry the SPA landing routes (05 FR-1.1.1 / FR-1.1.6):

```
[stringtab-mail] mail(to=user@example.com, subject=Verify your StringTab account): verify-link: http://localhost:8788/#/verify?token=<64hex> (single use, TTL 48h)
[stringtab-mail] mail(to=user@example.com, subject=Reset your StringTab password): reset-link: http://localhost:8788/#/reset?token=<64hex> (single use, TTL 60min)
```

### Where to look

| Deployment          | Sink                                                                                | Example                                            |
| ------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------- |
| `php -S` dev server | the server's stdout/stderr (the e2e harness captures it at `tools/e2e/.server.log`) | `grep 'stringtab-mail' tools/e2e/.server.log`      |
| Apache (production) | the error log (`error_log()` sink)                                                  | `grep 'stringtab-mail' /var/log/apache2/error.log` |

### Inspecting a capture

```bash
# the most recent verification link (single use, TTL VERIFY_TOKEN_TTL_HOURS):
grep 'stringtab-mail' <log> | grep 'verify-link' | tail -1
# password-reset links (TTL RESET_TOKEN_TTL_MINUTES):
grep 'stringtab-mail' <log> | grep 'reset-link' | tail -1
```

Gotchas:

- **The link IS a credential.** It is single-use (consumed tokens are
  dead — `tokens.consumed_at`), but until consumed it grants account
  access. Never paste a capture line into a ticket, chat, or commit.
- `MAIL_TRANSPORT=log` on a production host means verification links
  are sitting in a world-readable-ish log instead of reaching the
  user — production runs `MAIL_TRANSPORT=smtp` (the SMTP_* block,
  02 §Backend; mandatory checklist item — §8). The health endpoint
  (`GET /api/health`) reports the active transport.
- The e2e sync suite depends on this capture format (docs/mock-server.md
  "Where did the verification email go?") — changing the line shape
  breaks the suites.

## 6. Account deletion support (FR-9.2 / 03 SR-5)

Two doors to the same deletion semantics:

1. **User-facing:** `DELETE /api/account` with the current password
   (05 FR-1.1.3) — typed confirmation in the UI, session cleared.
2. **Admin-mediated:** `php tools/ops/ops.php account-delete
--username <name> --yes` (§1) — for support requests where the
   user cannot or should not sign in. No password gate (there is no
   session to verify against); the gate is the explicit `--yes`.

Both paths land in `UserService::delete()` — one transaction; the
0001 foreign keys cascade songs, slug_history, sessions, tokens and
shares in both directions; the username is freed for reuse (the
"permanent" rule of FR-1.1.1a covers ACTIVE accounts only).

After a support-request deletion, the usual follow-ups: confirm with
the requester, note the deleted username in the ticket (the name is
now reusable — someone else can take it), and remember session rows
cascaded away, so any device holding that user's cookie is logged
out on next request.

## 7. Known deviations & gotchas

- **pg_dump/psql vs mysqldump/mysql:** the 06 P4.2 mini-spec says
  "wrappers (pg_dump/psql)" — the stack is MySQL/MariaDB (02
  §Backend; `src/server/Db.php` DSN; `docs/development-setup.md`
  cron). The wrappers use `mysqldump`/`mysql`. Spec slip, recorded
  here and in the P4.2 report; the mini-spec text should be corrected
  at next revision.
- **proc_open stdin pipes:** this PHP 8.2 build breaks proc_open's
  stdin plumbing (EBADF on BOTH pipe ends, parent and child —
  reproduced with `cat`). `db-restore` therefore never feeds the
  mysql client through a stdin pipe: it normalizes the dump to a
  temp file and uses `--execute=source <file>` instead. If a future
  tool needs child stdin, verify the plumbing first — do not assume.
- **`--abort-source-on-error` is mandatory** for the restore path:
  the mysql client exits 0 on SQL errors inside `source`d files
  without it (verified on MariaDB 10.11) — half-restored databases
  reported as success.
- **Gzip trailer verification assumes a single member.** Concatenated
  `.gz` files (a `cat a.sql.gz b.sql.gz` backup style) would trip the
  CRC/ISIZE check — decompress such files separately before restoring.
- **Scratch-database drills need DB-admin rights.** The app DB user
  is deliberately scoped to `ALL PRIVILEGES ON <app-db>.*` (no
  global CREATE) — the §3 drill's `CREATE DATABASE` and `GRANT`
  steps run as the host's DB admin, not as the app user. The grant is
  what lets the REST of the drill (restore, migrate --status,
  row-count checks) run as the app user; §3 step 6 revokes it again
  before the teardown.

## 8. Production deployment hardening checklist

Added after the 2026-12-27 security review
(`~/security-reviews/stringtab/SECURITY-REVIEW-2026-12-27.md`,
findings SEC-002/003/005/009). **Every item is mandatory before the
first production request is served.** The dev shell
(`src/server/public/router.php`, `php -S`) already emits the headers
below so dev/e2e exercise the same posture; production Apache must
match.

### 8.1 Configuration (repo `.env` on the host)

| Variable                       | Required value                    | Why                                                                                                                                                                              |
| ------------------------------ | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SESSION_COOKIE_SECURE`        | `1`                               | Session cookie must never ride plain http (SEC-003). Defense-in-depth: requests arriving over HTTPS get `Secure` automatically (`Request::$https`), but set the flag explicitly. |
| `MAIL_TRANSPORT`               | `smtp` (+ the `SMTP_*` block)     | The default `log` transport writes single-use verify/reset tokens to the app log (SEC-009, §5).                                                                                  |
| `APP_URL`                      | the real public `https://` origin | Links and CSRF Origin allow-list.                                                                                                                                                |
| `AUTH_RATE_LIMIT_PER_MIN` etc. | keep defaults (10/60/30)          | The 300/min dev override exists only to keep local test runs from tripping 429s.                                                                                                 |

### 8.2 TLS + response headers (Apache vhost)

Terminate TLS, then set the same headers the dev shell sets
(`router.php` → `sendSecurityHeaders()`):

```apache
# SEC-002 — security headers (vhost or directory context)
Header always set Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
Header always set X-Content-Type-Options "nosniff"
Header always set X-Frame-Options "DENY"
Header always set Referrer-Policy "no-referrer"

# HSTS once TLS is live (one-year preload-eligible policy; tune to taste)
Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains"

# SEC-005 — stop disclosing the PHP version
Header always unset X-Powered-By
```

And in the PHP config (php.ini / pool config):

```ini
expose_php = Off
```

Requires `mod_headers` (`a2enmod headers`). Note: a CSP `script-src
'sself'` policy depends on the pre-paint theme script living in
`public/theme-init.js` — do not re-inline it into `index.html`.

### 8.3 Post-deploy verification

```bash
# headers present (SEC-002/005):
curl -sI https://<prod>/ | grep -iE 'content-security|x-frame|x-content-type|referrer|strict-transport|x-powered-by'
#   expect: CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy,
#   HSTS present; X-Powered-By ABSENT.

# session cookie carries Secure after login (SEC-003):
curl -si https://<prod>/api/auth/login -H 'Content-Type: application/json' \
  -d '{"login":"<test>","password":"<test>"}' | grep -i 'set-cookie'
#   expect: HttpOnly; SameSite=Lax; Secure

# mail transport is smtp, not log (SEC-009):
curl -s https://<prod>/api/health
#   expect: transport "smtp"; and no '[stringtab-mail]' lines in the error log.
```

A production deploy that fails any of these checks is not ready —
fix the config, re-verify.
