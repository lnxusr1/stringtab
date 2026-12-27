# src/app/storage — IndexedDB cache + outbox + API layer (P1.8 + P2.4)

Offline cache, sync queue and the API surface per 02 §Storage /
03 §Storage. Thin CUSTOM wrapper over IndexedDB — chosen over a
library in P0.5 (02 §Tech stack). Per SR-1, no IndexedDB or fetch
calls live outside this directory.

## Layout

| File                  | Role                                                                                                                                                                                                                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `idb.ts`              | DB open + 03 schema (meta/songs/outbox/session, v2) + promise wrappers — plumbing only                                                                                                                                                                                                                                                      |
| `songCache.ts`        | `SongCache` (SR-1 `LocalCache` role): cached songs + meta (pointer, sync marker, recents — P2.9)                                                                                                                                                                                                                                            |
| `outbox.ts`           | P2.4: outbox store (drain-order keys, SY-7 quarantine flags) + localStorage durability mirror (SR-2/NFR-6). P2.9: payloads carry an optional `slug` (FR-1.2.5 edits ride the queue; absent = keep the server's slug)                                                                                                                        |
| `syncWrites.ts`       | P2.4: the SR-2 composed transactions — cached song + outbox entry in ONE transaction                                                                                                                                                                                                                                                        |
| `sessionStore.ts`     | P2.4: the offline session shadow (UI state only — auth is the httpOnly cookie)                                                                                                                                                                                                                                                              |
| `api.ts`              | P2.4: fetch wrapper (same-origin `/api` default) + 02 error-contract mapping + /auth/me session probe                                                                                                                                                                                                                                       |
| `remoteRepository.ts` | P2.4: `RemoteRepository` (SR-1) over /api/songs* — list/delta/get/create/update/delete                                                                                                                                                                                                                                                      |
| `autosave.ts`         | SR-3 policy: ≥2 s trailing debounce + visibility/unload flush hooks; commits sink into an `AutosaveTarget` (cache in P1 local-only mode; the sync repository's writer with a session). P2.9: `flushNow()` resolves when the commit's save settles (the flush-before-swap contract) + the app-singleton holder (`set/getAutosaveController`) |
| `fakeIndexedDb.ts`    | Hand-rolled in-memory IDB fake for unit tests (test support, not shipped)                                                                                                                                                                                                                                                                   |

## Database shape (03 §Storage)

DB `stringtab` (product name, 01 Q3), schema v2 (P2.4):

- `meta` — key/value: `schemaVersion` (SR-4 migration gate),
  `currentSongId` (P1.11 working-song pointer), `lastSyncMarker`
  (per-device delta-pull marker, 03 SY-3), `recentSongIds` (P2.9:
  the FR-12.1.3 switcher recents — ordered ids, newest first,
  capped at `RECENT_SONG_LIMIT`; corrupt records degrade to an empty
  list, SR-4 posture).
- `songs` — keyPath `id`, indexes `accountId`/`title`/`updatedAt`
  (03 index set). Records carry the 03 `Song` fields from P2.4 on
  (accountId, version, slug, artist/album, serverUpdatedAt, SY-2
  conflicted flag) — all optional; P1 records are untouched.
- `outbox` — autoIncrement keyPath = the drain order (03 SY-1):
  `{songId, op, payload, createdAt}` + SY-7 quarantine flags. Payloads
  are whole-document snapshots (03 Q6); delete ops carry none.
- `session` — key/value: the last-known signed-in account (UI state
  only; the real session is the server-side httpOnly-cookie record).

## P1/P2 scope judgment calls

- **One working song (P1) → library shape (P2):** the cache is keyed
  by song id — the P2 library shape was already in place; P2.4
  extended the record without reshaping the store.
- **SR-2 transactional writes:** the atomic cache+outbox write lives
  in `syncWrites.ts` (it spans both stores); single-store operations
  stay in `songCache.ts`/`outbox.ts`. Transaction discipline: single
  request or synchronously-created requests only — never a request
  created from a promise continuation after an await
  (TransactionInactiveError trap).
- **Outbox mirror:** one localStorage key holding a JSON array —
  multi-tab clobber limitation documented (IDB stays authoritative);
  `QuotaExceededError` degrades to IDB-only durability with a one-time
  status warning (SR-2).
- **Autosave is a trailing debounce** (≥2 s after the LAST edit,
  SR-3 wording). Consequence: continuous typing defers the commit — a
  hard kill inside the window can lose the last uncommitted edit (no
  hook can run on a hard kill). Accepted residual per 06 Phase 1 exit
  criteria; the graceful-close path is hook-covered. P2.4 note: a song
  swapped out mid-window loses its uncommitted edit (the commit
  snapshots the CURRENT state) — P2.9 RESOLVED this for library
  navigation: `flushNow()` resolves when the commit settles and the
  library flushes before every working-song swap
  (`src/app/library/workingSong.ts`; docs/sync-layer.md §Gotchas).
- **writeSong merge precedence (P2.9):** the sync repository's write
  feed takes explicit `artist`/`album`/`slug` from the incoming record
  when DEFINED (library writes — rename, slug edit) and falls through
  to the cached server values otherwise (the autosave feed carries
  none of those fields). `version`/`accountId`/`serverUpdatedAt`/the
  conflicted flag always come from the cached record.
- **Hydration happens before first render** (main.tsx): one IDB read,
  no seed flash. Cache failures fall back to the seed — the cache is
  disposable (SR-4).

## FR-12.2.2 stance

NO manual save button anywhere. Save state is carried by the sync dot
(P2.4 — `src/app/sync/` + `SyncIndicator.tsx`) + the pending queue
(FR-1.2.3).

## Testing the persistence protocol

The 06 P1 persistence exit criterion asks for a documented manual
test + Playwright variant:

- **Playwright:** `tests/e2e/persistence.spec.ts` (`npm run test:e2e`).
- **Manual (two kill variants, ~2 minutes):**
  `docs/persistence-manual-test.md`.
- **Sync proofs (P2.4):** `tests/e2e-sync/` (`npm run test:e2e:sync`)
  — offline/conflict/cross-browser against the real backend;
  docs/sync-layer.md.
