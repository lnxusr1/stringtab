# Sync layer (P2.4)

The client sync layer: server-authoritative library, offline-tolerant
editing. 02 §Sync model + §Backend, 03 §Storage (SR-1..5) + §Sync rules
(SY-1..7), 05 FR-1.2.3 + FR-12.2.2. This doc covers the architecture,
the state machine, the outbox design, the e2e proof commands, and the
edge cases that bit during the build (the "gotchas" section is the
useful part — read it before touching the drain).

## Layout

```
src/app/storage/          # SR-1: ALL fetch + IndexedDB lives here
  api.ts                  # fetch wrapper + 02 error-contract mapping + /auth/me probe
  remoteRepository.ts     # RemoteRepository: /api/songs* (list/delta/get/create/update/delete)
  songCache.ts            # LocalCache role: cached songs + meta (pointer, sync marker)
  outbox.ts               # outbox store + localStorage durability mirror (SR-2/NFR-6)
  sessionStore.ts         # the offline session shadow (UI state only — auth is the cookie)
  syncWrites.ts           # the SR-2 composed transactions (cache + outbox, ONE transaction)
  idb.ts                  # DB open + schema (v2: meta/songs/outbox/session)
src/app/sync/             # composition + state (no fetch/IDB here — SR-1)
  syncingRepository.ts    # SyncingRepository: drain, delta pull, conflict, quarantine
  syncStatus.ts           # the state machine (pure derivation — the SY-x → UI table)
  syncStatusStore.ts      # vanilla zustand + hooks (status text, eviction note)
  drainTriggers.ts        # SR-3 trigger wiring (online / focus / visibility / tick)
src/app/components/
  SyncIndicator.tsx       # status-bar dot + panel (conflict + quarantine UX) + toast
```

`main.tsx` composes it all: hydrate (cache-first) → render →
`repo.boot()` (mirror restore → session probe → triggers → first
sync). The shell never waits on the network.

## Sync state machine (SY-x → UI state)

| UI state   | Dot            | Shown when                                                                             | Spec anchors                           |
| ---------- | -------------- | -------------------------------------------------------------------------------------- | -------------------------------------- |
| `local`    | gray           | no session — P1 local-only mode (edits stay on-device)                                 | 05 F1.1.4, 02 §Sync (no guest editing) |
| `synced`   | green          | session active, outbox empty, last sync clean                                          | FR-1.2.3                               |
| `syncing`  | blue (pulsing) | drain/pull in flight (and online)                                                      | FR-1.2.3 "syncing"                     |
| `offline`  | gray           | `navigator.onLine === false` — pending count rides in the text ("N changes will sync") | SY-5, 02 §PWA                          |
| `pending`  | amber          | online, outbox non-empty (drain not run yet, or 5xx/network retry pending)             | FR-1.2.3 "N changes pending", SY-7     |
| `conflict` | red            | ≥1 song hit 409 — user must resolve (keep server / overwrite)                          | SY-2, FR-1.2.3 "conflict"              |
| `error`    | red            | session expired mid-offline: drain PAUSED, outbox preserved, re-login prompted         | SY-7 (401 path)                        |

Precedence: `error` > `conflict` > `syncing` > `offline` > `pending` >
`synced`. An expired session outranks `local` too (the combination is
unreachable from the repository — expired implies an active session;
signOut clears both — but the pure function keeps the table honest).
Quarantined ops (SY-7) don't change the state — the queue flows around
them by design — but they surface as a badge + panel entry + text
suffix ("N changes quarantined"), never silently.

`local` is the one state outside SY-1..7 (those assume a session);
the account-gated requirement keeps P1 local-only behaviour visible
and honest when logged out.

The dot carries an accessible label + a polite live region; the panel
is the interactive surface (conflict buttons, quarantine
discard/re-queue with SY-7 confirmations naming song + held-op count).

## Outbox design (03 Q6 + SR-2 + SY-1)

- **Entry**: `{songId, op: create|update|delete, payload, createdAt}`
  in an autoIncrement-keyed IDB store — **the key is the drain order**.
  Payload = whole-document snapshot — `{title, document, artist?,
album?, tags?, comments?, copyright?, slug?}` (every field except
  title/document is omitted when the record carries no value — the
  drain passes the fields through; absent = "the server keeps its
  own"); `delete` ops carry no payload (the server tombstones by
  songId).
- **Enqueue**: the SR-3 autosave debounce FEEDS the outbox — every
  commit lands as one SR-2 transaction (cached song + outbox entry,
  `syncWrites.commitLocalEdit`). Logged out (or for non-UUID song ids
  — the seed): cache-only, P1 local-only mode.
- **Pending-create coalescing**: a song with an undrained `create`
  needs no further entries — whole-document snapshots + drain-time
  cache reads mean the create carries the song's CURRENT state. (A
  quarantined create counts too: re-queue re-snapshots from cache.)
- **Drain**: entries process in key order (per-song serialization is
  inherent to the sequential loop). Each PUT carries the client's
  CURRENT known version, re-stamped from the cache record at drain
  time — that's what keeps a multi-entry drain from 409-ing against
  itself. A successful create/update stamps the cache with the
  server's version/metadata and keeps the LOCAL document (server
  echoes are older snapshots; replacing the document would regress
  the working copy).
- **Drain-stamp race guard**: a commit can land BETWEEN the network
  call and the stamp (the editor commits on its own schedule; the PUT
  window is unbounded). The stamp therefore RE-LOADS the record: if
  the pushed state no longer matches, a commit landed mid-window —
  the FRESH document + the server's metadata are kept and the entry
  is HELD for the next pass, which re-pushes the fresh state at the
  server's version. (Without the guard, the stale pre-PUT stamp
  clobbers the fresh edit in cache AND the entry removal loses it
  outright on the create path — an edit riding a pending create has
  no entry of its own.) A held create entry whose record now carries
  a server version re-processes as an update (the song exists by
  then), so the edit reaches the server on the next drain pass — or
  stays queued if that pass fails transiently. Never silently lost,
  in either arm.
- **Failure matrix (SY-7)**: 401 → drain paused, outbox untouched,
  re-login prompted (`error` state). Permanent 4xx
  (`song_limit_reached`, `document_too_large`, ...) → the op is
  quarantined (flag on the entry) so the queue keeps flowing; a
  quarantined create HOLDS the song's later ops; discard (confirmed,
  names song + held count) or resolve + re-queue (create re-snapshots
  from cache — edits survive). 404 → op dropped + song evicted (SY-4,
  with the "N unsynced edits discarded" note when edits rode along).
  429/5xx/network → retry on the next trigger.
- **Mirror (SR-2/NFR-6)**: every entry is mirrored to one localStorage
  key (JSON array). IDB stays authoritative; the mirror is boot-time
  recovery only (`restoreOutboxMirror` before any drain) and purged as
  entries drain. Quota (`QuotaExceededError` + the legacy
  `NS_ERROR_DOM_QUOTA_REACHED` alias — one shared `isQuotaError`
  predicate in outbox.ts) → the IDB write proceeds, the app degrades
  to IDB-only durability with a one-time status warning (repeated
  quota hits while degraded stay silent — no per-edit log spam).

## Delta pull (SY-3/SY-4)

On login and on every drain trigger: `GET /api/songs?since=<marker>`
(inclusive `>=` boundary — boundary songs re-deliver; the apply is
idempotent). Remote changes apply to songs NOT dirty in the outbox
(the dirty-skip protects queued edits); tombstones evict EVEN WHEN
dirty (resurrection is forbidden) and drop the song's outbox entries.
The marker = max `updatedAt` returned; an empty delta keeps the old
marker; a first login with an empty library keeps it null (the next
login fetches full again). A failed pull never advances the marker.

## Drain triggers (SR-3)

`online` event, `focus`, `visibilitychange`→visible, and a 30 s tick
(the spec names no interval — judgment call, `drainTriggers.ts`).
`requestSync` is single-flight: triggers landing mid-sync coalesce
into one more pass. Order per run: **drain first, then pull** (a
dirty song's push must not race its own pull-apply). A 429 carrying
`Retry-After` suppresses the DRAIN phase until the server's window
elapses (the tick re-checks; the pull keeps running — reads are a
different budget); entries stay `pending` meanwhile. A 429 without
the header retries on the next trigger as usual.

## Running the sync e2e proofs

```bash
# Prerequisites (docs/development-setup.md §1): .env with DB_* credentials,
# reachable database. Migrations run automatically (idempotent).

npm run test:e2e:sync
# = VITE_API_BASE=/api vite build   (build:e2e-sync)
# + playwright test --config playwright.sync.config.ts
```

The suite boots the REAL backend same-origin (`php -S 127.0.0.1:8788`
serving `dist/` + `/api` — `tools/e2e/serve-real-backend.sh`), which
captures the mail log (`MAIL_TRANSPORT=log`) so the helpers can parse
verification tokens (register → verify → login, the auth-tests.sh
precedent). The auth rate limit is lifted for this server only
(`AUTH_RATE_LIMIT_PER_MIN=60` default in the script — the limiter is
proven in P2.2's dedicated instance; the sync suite's ~15 calls/min
would otherwise trip it mid-run). Teardown deletes the run's
`e2esync-*` accounts + rate-limit buckets.

The existing P1 suites stay on `npm run preview`
(`npm run test:e2e`) — they prove local-only behaviour and need no
backend.

Manual dev against the real backend: `php -S localhost:8788
src/server/public/router.php` after `npm run build` (or the Vite dev
proxy — docs/development-setup.md §Addendum).

## Gotchas (read before touching the drain)

- **Trailing debounce + song swap — RESOLVED for library navigation
  (P2.9, with the P2.9 review's SECOND flush)**: the SR-3 commit
  snapshots the CURRENT store state; a mid-window swap drops the
  previous song's uncommitted edit. The P2.9 library navigation
  (`src/app/library/workingSong.ts`) flushes the pending commit
  (cache + outbox, awaited via the `AutosaveController.flushNow()`
  promise) BEFORE hydrating the next song — open, new song,
  duplicate-of-working-song and slug-edit-of-working-song all flush
  first. The flush→hydrate residual window (the load between them
  can take a NETWORK round trip on a cache miss; the editor is
  interactive throughout) is closed by flushing a SECOND time
  immediately before hydrate — the second flush resolves as a no-op
  when the store is clean. The proof is
  `tests/e2e-sync/library.spec.ts` ("flush-before-swap", with the
  premise guard). The delete path deliberately does NOT flush (the
  deleted song's edits die with it — the user confirmed). RESIDUAL
  1 (delete-vs-debounce zombie window): a debounce armed by the
  deleted song's last edit can fire after the cache eviction but
  before the swap's hydrate re-arms it, re-saving the deleted record
  — the row flickers back until the drain's tombstone eviction
  heals it (logged out: no drain, the record stays until the next
  delete/reload). Documented rather than fixed — the clean fix is a
  cancel-pending API on the autosave controller, which does not
  exist yet. RESIDUAL 2: the P1 sidebar "New song" button keeps its
  confirm-on-swap guard (the P1 e2e suite pins that dialog) and does
  not flush — the P1 local-only path, documented rather than
  re-engineered here.
- **Non-UUID song ids never sync**: the server requires client
  UUIDs (03 SY-1); the P1 seed id is deliberately not one, so its
  edits stay device-local by contract (`isSyncableSongId`).
- **Logged-out local songs get adopted**: a song created while
  logged out (cache record, version 0) syncs as a `create` on its
  first edit AFTER sign-in — the create happens while signed in
  (SY-6 posture), id is a client UUID like any other.
- **Playwright's setOffline does not flip `navigator.onLine`** nor
  fire online/offline events. The offline proof pairs it with
  `setNavigatorOnline` (helpers.ts) — the same observable state a
  real disconnect produces. Re-apply it after reloads while offline
  (the shadow dies with the document).
- **The mirror is ONE localStorage key**: multi-tab concurrent edits
  can clobber each other's mirror records (last-writer-wins). IDB
  stays authoritative — a clobbered mirror only weakens crash
  recovery, never correctness.
- **Logout clears the sync marker** (SR-5 judgment): the marker is
  per-device, but a stale marker over a purged cache would silently
  skip older songs on the next login — so logout purges cache +
  marker + mirror + session together (blocked while the outbox is
  non-empty unless the user confirms discarding).
- **Version re-stamping is load-bearing**: drain PUTs carry the
  cache's CURRENT version, not the enqueue-time one. Without it, a
  create-then-edit drain would 409 against itself.
- **Conflict resolution needs the network**: both resolutions GET the
  server's current state first. Offline, the conflict stays flagged
  (`unreachable`) — no silent resolution in either direction.
- **The drain's hold sets update mid-pass**: a create quarantining
  mid-pass immediately holds the song's later ops in the SAME pass
  (the pass-start snapshot would let them slip through to a 404).
- **Multi-tab drain race (documented, not fixed):** the cache +
  outbox are SHARED IndexedDB stores — two tabs draining
  simultaneously can double-PUT the same version, and the loser eats
  a `409 stale_version` it did not earn (a false conflict prompt;
  no silent loss — the 409 path is safe by construction, the user
  just resolves an edit they never made). The clean fix is a
  `navigator.locks` coordinator around the drain (or a
  BroadcastChannel leader election); neither is trivial against the
  current trigger/fake surface — P2.9 candidate, deliberately not
  folded into the P2.4 review pass. The mirror's last-writer-wins
  gotcha above is the same multi-tab family (durability, never
  correctness).
- **The sync marker advances past dirty-skipped songs:** the delta's
  `newestMarker` includes songs the apply dirty-skipped (their
  `updatedAt` still counts toward the max). A song whose queued edit
  later fails to push (quarantine → discard, or a keep-server
  resolution) will NOT be re-delivered by a later delta — by design:
  the push path (or the conflict resolution) owns that song's state,
  and the marker only gates re-delivery of CLEAN songs. Don't "fix"
  it by excluding dirty songs from the marker — that would re-fetch
  (and dirty-skip) them on every pull forever.
