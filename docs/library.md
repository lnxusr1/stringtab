# Library (P2.9 + P2.8 import/export)

The song library: 05 FR-1.2.x (list/search/sort, create/rename/
duplicate/delete, sync status, backup export/restore, slug edit, song
cap) + FR-12.1.3 (header song switcher) + the P2.8 `.tef` import/export
UI (FR-2.1.x/FR-2.2.x). Client architecture for the server songs API
(02 §Backend + §Sync model, 03 `Song`/`slug_history`/§Backup-restore).
This doc covers the module map, the FR inventory, the judgment calls,
and the e2e proof commands.

## Module map

```
src/app/library/
  libraryStore.ts      # the orchestration: cache-first list projection +
                       # every FR-1.2.x mutation riding the sync write
                       # feed (vanilla zustand — the headless pattern)
  songList.ts          # FR-1.2.1 search/sort/date — PURE functions
                       # mirroring the server semantics exactly
  backup.ts            # the 03 envelope: build/parse/validate + the
                       # merge/replace restore plan — PURE
  backupFile.ts        # FR-2.2.2 posture: save dialog where available,
                       # baseline Blob/anchor download otherwise
  workingSong.ts       # THE flush-before-swap navigator (the P2.4
                       # finding) + recents recording (FR-12.1.3)
  validation.ts        # the FR-1.2.2/FR-1.2.5 client mirrors (title
                       # bound, slug shape, slug_taken) — server
                       # stays authoritative
  SongSettingsDialog.tsx # the song-settings dialog (rename + artist +
                       # comments/copyright + slug-edit + tags; the
                       # slug_taken error state lives here)
  # --- P2.8 TEF import/export ---
  tefImport.ts         # filename → stem title (FR-2.1.2), the .tef
                       # gate, the IR-3 error mapping — PURE
  tefImportMeta.ts     # the fidelity store: extras bag + header text
                       # per song in the IDB meta store (IR-1/ER-3)
  tefExport.ts         # UI-side batch shape: deterministic order,
                       # ER-4 filenames, metadata merge — PURE
  tefFileDelivery.ts   # the bytes-side twin of backupFile.ts (save
                       # dialog for singles; anchor path for batches)
  tefIoStore.ts        # the orchestration: review panel, confirmImport
                       # (sync write feed), exports, orphan sweeps
  TefImportDialog.tsx  # the review panel (editable titles, IR-3
                       # error rows with the Details expandable)
src/app/views/
  LibraryView.tsx      # the #/library route view (list, toolbar,
                       # confirmations, cap banner, restore chooser)
src/app/components/
  AppHeader.tsx        # the FR-12.1.3 switcher (recents + browse)
```

Composition (main.tsx): the library store shares the sync layer's
remote repository + syncing repository + cache; the autosave
controller joins the holder pattern (`set/getAutosaveController`);
the editor-store pointer subscription also records recents.

## FR inventory vs implementation

| FR                                      | Surface                                                                                                                                               | Notes                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-1.2.1 list/search/sort               | `LibraryView` rows (title, artist, updated) + `songList.ts`                                                                                           | Search/sort run CLIENT-side over the cache (offline-correct); the server `?q=`/`?sort=` semantics are mirrored exactly                                                                                                                                                                                                              |
| FR-1.2.2 create/rename/duplicate/delete | `libraryStore` actions + `LibraryView` confirmations                                                                                                  | Create reuses the P1.11 builder + the sync create feed; duplicate = fresh UUID + "<title> (copy)" + server-derived slug; delete = confirm dialog (the spec pins "confirm dialog", not exact copy)                                                                                                                                   |
| FR-1.2.3 sync status                    | P2.4 (`SyncIndicator`, status store)                                                                                                                  | The library reads the same status store (offline note); no new status surface                                                                                                                                                                                                                                                       |
| FR-1.2.4 backup export/restore          | `backup.ts` + `backupFile.ts` + the view's export/restore controls                                                                                    | Merge-or-replace is the user's choice (03); replace confirms with both counts                                                                                                                                                                                                                                                       |
| FR-1.2.5 slug edit                      | `SongSettingsDialog` + `validation.ts` + the outbox `slug` payload                                                                                    | The slug_taken error state is the client mirror (demoable at P2 per 06); the server stays authoritative (a race → drain-time slug_taken → quarantine, SY-7)                                                                                                                                                                         |
| FR-1.2.6 cap error                      | `libraryStore.refreshCapErrors` → the view's banner                                                                                                   | Quarantined creates with code `song_limit_reached` surface as "library full" — never silent                                                                                                                                                                                                                                         |
| FR-1.2 amendment (library tags)         | `TagChipField` (settings dialog + sidebar Song section) + `libraryStore.setSongTags` + the toolbar dropdown chip + row badges                         | One store action (`editorStore.setSongTags`; the dialog routes the working song through `libraryStore.setSongTags`) — the two surfaces cannot disagree; search matches title/artist/tags; the dropdown lists every library tag sorted; grouping-by-tag DEFERRED (06 ledger)                                                         |
| Comments/copyright lane (owner request) | `SongSettingsDialog` (comments textarea + copyright input) + `editorStore.setSongComments/setSongCopyright` + `libraryStore` routing + migration 0005 | The TEF header's comments/copyright fields graduated from the device-local import sidecar to the song RECORD (synced, backed up, editable); trimmed, empty = absent (null); caps 2000/200 with honest 400s; export precedence = record wins, sidecar fallback for legacy songs (04 §header mapping; 05 FR-1.2 amendment; 06 ledger) |
| FR-12.1.3 song switcher                 | `AppHeader` popover (recents + browse library)                                                                                                        | Read-only mode ("plain title text") is P3.5 — not a P2 surface                                                                                                                                                                                                                                                                      |

## TEF import/export (P2.8; FR-2.1.x/FR-2.2.x)

**Import** (FR-2.1.1–2.1.3): the library route carries the picker
(`Import .tef`, multi) + drag-drop onto the page. Every file lands in
the review panel BEFORE a song exists: ready rows carry the FR-2.1.2
stem title (editable — "editable at import"), error rows carry the IR-3
surface (FR-2.1.3: message + a Details expandable with the byte offset

- best-effort region; the region is diagnostics only — a failed file
  is never offered or imported as a partial song). Confirm creates one
  song per ready row through the SAME sync write feed as every other
  mutation: create entry when authenticated, cache-only when logged out,
  queued in the preserved outbox when the session expired (SY-7). A
  single success opens the new song (the P2.9 new-song pattern); a batch
  stays on the library. Multi-file drops report per file — one bad file
  never blocks the rest, and it never creates a partial song.

**Fidelity across sessions** (IR-1/ER-3): the parser's extras bag +
the file's header text ride the import sidecar per song in the IDB
meta store (`tefImportMeta.ts`, `tefImport:` keys, no schema change)
and the export re-merges them. **SCOPE (comments/copyright lane —
owner request: "and I think there should be comments and perhaps
copyright as well."):** the header's COMMENTS and COPYRIGHT fields
GRADUATED to the song RECORD — imports write them onto the record
(synced, backed up, editable in the settings dialog; migration 0005 +
the sync feed carry them like title/artist), and the sidecar's scope
narrowed to NOTES/URL/LYRICS/EXTRAS ONLY (its comments/copyright
fields remain for LEGACY records — the export fallback below). The
export PRECEDENCE RULING (04 §header mapping): the record value WINS;
the sidecar speaks only when the record carries no value —
sidecar-only imports (songs imported before the lane) keep their
header-text fidelity forever, and after any edit the record wins.
Legacy songs are NOT migrated on read. **Limitation (documented
residual):** the narrowed sidecar's records are still DEVICE-LOCAL —
a song imported on device A exports with full fidelity on device A;
on device B (pulled from the server) the document + Song fields
(including the graduated comments/copyright) round-trip, but
notes/url/lyrics/extras do not. Cross-device fidelity for THOSE needs
a server schema column — a later milestone. Orphan hygiene: library
loads sweep records whose song is gone; sign-out/account-deletion
sweep everything (SR-5 — the privacy policy's "cleared when you log
out" promise covers them).

**Export** (FR-2.2.1/FR-2.2.2): the header "Download .tef" action
(FR-12.1.2) exports the WORKING song from the editor state (the
freshest document) + the cache record's artist/header text + the
import meta (the comments/copyright precedence: the record value
wins, the sidecar is the legacy fallback — above); library rows
export per song; "Export all (.tef)" exports the library
(seed excluded — the library-list rule) in deterministic slug order
with ER-4-sanitized filenames. Delivery: the save dialog for singles
where available (FR-2.2.2 enhancement), the anchor Blob path for
batches (transient user activation is unreliable across sequential
awaits — reported judgment call). FR-2.2.1's browser
"allow multiple downloads" gating: the confirm dialog notes it every
use (reported judgment call — "first use" minimally read; declining
routes to the per-song Download buttons with guidance).

**Posture notes:** import is account-gated by construction — the
library route is unreachable when anonymous/local-only (FR-1.1.4 no
guest editing; FR-2.1.1 "current account"), and the expired-local
session queues creates in the preserved outbox (SY-7). The in-file
title yields to the filename stem by design (FR-2.1.2).

## The flush-before-swap discipline (the P2.4 finding)

docs/sync-layer.md §Gotchas: the SR-3 debounced commit snapshots the
CURRENT store state, so a mid-window song swap drops the previous
song's uncommitted edit. P2.9 resolves this for library navigation —
with the P2.9 review's SECOND flush (the flush→hydrate residual
window):

- `AutosaveController.flushNow()` resolves when the commit's save
  (cache + outbox) settles — the promise is the contract (a no-op
  resolve when the store is clean — the autosave dirty flag).
- `workingSong.ts`: `openSongById` / `createAndOpenSong` flush FIRST,
  then load, then FLUSH AGAIN immediately before hydrating. The
  second flush exists because the load between them can take a
  NETWORK round trip on a cache miss, and the editor is interactive
  throughout — keystrokes made in that window belong to the OUTGOING
  song and would die at hydrate. (The review's preferred shape: the
  fix, not a weakened doc claim.)
- The store's working-song mutations (duplicate-of, slug-edit-of,
  rename-of the working song) flush first too (rename goes through
  the editor store — the change IS the commit source).
- The delete path deliberately does NOT flush: the deleted song's
  edits die with it (the user confirmed the delete; flushing would
  re-commit the record into cache and fight the eviction).
- RESIDUAL (documented, not re-engineered): the P1 sidebar "New
  song" button keeps its confirm-on-swap guard (the P1 e2e suite
  pins that dialog) and does not flush — the P1 local-only path.
- Proof: `tests/e2e-sync/library.spec.ts` — the swap lands inside the
  debounce window (premise guard), the outbox entry appears (flush),
  and the edit survives the return trip + the drain.

## Judgment calls (reported)

1. **Search/sort client-side.** FR-1.2.1 doesn't pin server-side
   search; the cache is the full library (03 Q5) and the library is
   cache-first + refresh — client-side mirroring is offline-correct
   and instant. The server `?q=`/`?sort=` endpoints stay available;
   `songList.ts` mirrors their semantics for the OBSERVABLE contract
   (title+artist+tags concatenated substring — the library-tags lane
   amendment added the tags leg to BOTH sides; updatedAt DESC /
   title ASC + updatedAt DESC tie-break). Footnote (P2.9 review): "exactly"
   holds for the observable contract, not every byte-level edge —
   MySQL collation vs `localeCompare` diverge on mixed case / accents
   (the module doc footnotes it; the list is a cache-first
   projection, so the divergence is cosmetic).
2. **Backup songs entries carry title/artist/album/tags/comments/
   copyright/document** (the library-tags lane bumped the envelope to
   version 2, the comments/copyright lane to version 3 — a version-1
   file is refused, not silently untagged; a version-2 file is refused,
   not silently header-less — the version ruling in backup.ts records
   the strictness analysis). The 03 envelope says `songs:
TabDocument[]` — a TabDocument has no title, yet the pinned restore
   rules need one ("title collision handling (Song title (imported))",
   "slug auto-derived from title"). Each entry ships the TabDocument
   plus the metadata the restore rules consume. Slugs are NEVER
   carried — restore follows the FR-1.2.2 auto-derivation (server
   `-2`/`-3` suffixes).
3. **"Wipe account" in the restore cycle = empty the library.**
   Deleting the account would kill the session the restore needs;
   the songs ARE the account's library data. The e2e cycle tombstones
   every song through the API, then restores.
4. **Replace deletes ALL current songs, then imports** (03:
   "replaces (user chooses)"). Even titles present in the backup get
   fresh ids (fresh UUIDs throughout, 03 SY-1). The confirm dialog
   names both counts (SR-5 discipline). The working-song decision
   happens AFTER the imports (P2.9 review MUST-FIX): when replace
   deletes the working song, the editor takes the FIRST IMPORTED
   song as its replacement — deciding before the imports minted an
   extra "Untitled song" onto the sync feed, because the library was
   empty at that moment. An empty backup falls back to the
   delete-the-last-song posture (a fresh song).
5. **The P1 seed demo record is excluded** from the list, recents
   and backup — it is demo content, not a user song. Local-only UUID
   songs (created while logged out, SY-6 adoption) ARE listed.
6. **Cap errors surface via the quarantine.** Creates ride the outbox
   (offline-first), so the cap failure is discovered at drain time →
   quarantine (SY-7) → the library banner derives from
   `getQuarantinedOps()` (code `song_limit_reached`, op `create`).
   The sync panel carries the op too (P2.4).
7. **The library route is account-gated** (FR-1.1.4): signed-in +
   expired-local see it (cache-first; mutations ride the preserved
   outbox), anonymous redirects to #login, local-only collapses to
   the editor.
8. **Confirm dialogs live in the VIEW** (`window.confirm` — the
   codebase's pattern), not the store: the store stays DOM-free and
   headless-testable (the vitest env for src/app is node).
9. **P4 header sort: ONE `{key, direction}` state, exposed
   accessibly.** The table head's columns are sort buttons and they
   are the ONE sort surface at EVERY width (the toolbar select was
   removed at owner direction — see #11). The direction is exposed
   through the ACTIVE column's ACCESSIBLE NAME ("Sort by Title,
   sorted ascending") + a keep-mounted polite live region ("Sorted
   by Title, ascending") — NO `aria-sort` attribute: it is valid
   ARIA only on `columnheader`/`rowheader` (axe-core's ARIA data)
   and the screen readers ignore it on a button (review round; the
   e2e pins the exposed name + region text, not the DOM attribute).
10. **The 'artist' sort key is CLIENT-ONLY and TOTAL.** The server
    `?sort=` whitelist carries `updatedAt|title` — artist never
    reaches the server. Nulls sort LAST in both directions; the
    tie-break chain is title ASC → updatedAt DESC → **id ASC**
    (direction-independent). The id tie-break is what makes the
    order total: an identical artist+title+stamp pair is real
    (same-delta songs share a cache epoch; Duplicate exists) and a
    stable sort alone would defer it to cache iteration order.
    `title`/`updatedAt` deliberately keep the legacy comparator
    behavior (stable sort, no id tie-break) so the DEFAULT stays
    byte-identical to P2.9.
11. **The toolbar sort select is REMOVED — the headers own sorting
    at every width (P4 owner direction).** Owner: "not sure we still
    need the sort button if the headers do the same thing" — they
    do. The phones gap was the crux: at ≤700px the table head used
    to be `display:none`, so deleting the select would have left
    phone users NO sort control. Resolution: at ≤700px the head
    stops being hidden and becomes a compact CONTROL STRIP — a flex
    row of a leading "Sort:" prefix (display:none on desktop,
    aria-hidden: the buttons' accessible names already say "Sort
    by …") + the three sort buttons + the indicator glyphs. The
    actions-track mirror spacer hides there (it exists only to
    measure the desktop grid's `auto` track — no columns to align
    on phone); the stacked rows below are unchanged. The head row
    at phone width is a CONTROL STRIP, not column headers (the CSS
    comment carries that reading). The select's ASC-direction
    deviation (it had no direction affordance — choosing a column
    set the key with ASC) disappears WITH the control. The mockup
    deviation ("search + sort left") is retired with it.
    `DEFAULT_LIBRARY_SORT` is `Object.freeze`d — the `readonly`
    type is a sticky note; the freeze is the door (the store seeds
    two states with the shared object).
    Breadcrumb: the static mockup (mockup/index.html) still shows the sort select — it predates the removal and must not be "restored" by a future diff.

## Gotchas

- **The list shape is metadata-only** (02 §Backend: id/title/artist/
  updatedAt/version — no slug, no document). Slug/document
  assertions need the full shape (`GET /api/songs/{id}`).
- **The sync status bar is editor-only** (FR-12.2.2) — e2e assertions
  on `#library` must use server-side `waitFor`, not the status text.
- **Pull timing:** `waitFor(apiSongs)` resolves server-side; the
  CLIENT cache lags until the pull applies (the view re-reads on sync
  status transitions). UI-level assertions (row counts) are the
  cache-level sync points.
- **The cap spec runs a DEDICATED server** (port 8790, lowered
  `MAX_SONGS_PER_ACCOUNT`) — php -S workers can outlive the master
  (the serve script's P2.5 lesson): the spec sweeps the port before
  spawning, runs a single worker, and reaps with the anchored
  pattern.
- **Recents are capped** (`RECENT_SONG_LIMIT = 5`, judgment call) and
  resolve titles from the cache at load — deleted ids drop out.
- **Duplicate does NOT open the copy** (the library stays put —
  TablEdit-style; open it from the list when wanted).
- **Duplicate and backup restore silently drop import fidelity**
  (P2.14 review item 6 — the device-local limitation's OTHER half):
  the `tefImport:` records are keyed by song id, and both paths mint
  NEW ids without copying the record — a duplicated or restored song
  exports document + Song fields only (no extras bag / header text).
  The fidelity paragraph above documents the cross-device half; this
  is the same-store, same-device half.
- **Delete-vs-debounce zombie window (P2.9 review footnote —
  documented, not fixed):** deleting the WORKING song does not flush
  (the edits die with it, by design) — but a debounce armed by the
  deleted song's last edit can fire AFTER the cache eviction and
  BEFORE the swap's hydrate re-arms the timer. The commit then
  re-saves the deleted record: the row flickers back into the list
  until the drain's tombstone eviction heals it (the self-healing
  flicker). Logged out there is no drain to heal it — the record
  stays until the next delete/reload. The clean fix is a
  cancel-pending API on the autosave controller; that surface does
  not exist yet, so the window is documented here rather than
  implied away (libraryStore.ts module doc carries the same note).
- **Restore parse hardening:** file size (~50 MB — the view checks
  `file.size` BEFORE reading; `parseBackupEnvelope` carries the same
  bound), song count (`MAX_BACKUP_SONGS`), and the title column bound
  (VARCHAR(200) mirror) are enforced at parse with honest errors;
  titles are trimmed like the rename path (FR-1.2.2 parity).

## Running the proofs

```bash
npm run test:e2e:sync
# library.spec.ts          — the FR-1.2.x proofs (list/search/sort,
#                            flush-before-swap, rename + slug_taken,
#                            duplicate + auto-suffix, delete + tombstone,
#                            offline queue, backup→wipe→restore→compare,
#                            replace mode)
# library-cap.spec.ts      — FR-1.2.6 at the lowered cap (dedicated
#                            server instance, port 8790)
# tef-import-export.spec.ts — the P2.8 proofs (import happy path +
#                            editable stem title, IR-3 error path on the
#                            committed malformed fixtures, drag-drop
#                            batch, golden-shape + round-trip export,
#                            export-all batch note, FR-7.4 footer button)
```

The PWA proofs (offline boot, update toast, install hint, shortcut
overlay) live in `tests/e2e/pwa.spec.ts` — the DEFAULT suite
(`npm run test:e2e`, `npm run preview`, local-only; see
src/pwa/README.md for the update-toast simulation note).

Unit coverage: `src/app/library/**/*.ts` (the logic layer) is in the
coverage gate scope; the .tsx views are e2e-covered (the
views/components convention).
