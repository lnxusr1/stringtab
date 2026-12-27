# StringTab user guide

> **Status: v1 stub** (P3.8 docs pass). Friendly overview + the key
> flows; deep internals live in the other docs (linked at the end).
> The product decision record is [specs/01](../specs/01-vision-and-scope.md).

StringTab is a **browser-based tablature editor** — write, edit, and
share guitar, bass, mandolin, and banjo tab from any modern browser,
with no install required (though you can install it as an app — see
below). It speaks **.tef**, the TablEdit file format, so your files
move between StringTab and TablEdit.

**Why use it?** Tab lives in your browser with your library on the
server: open it on any machine, edit offline on the train, and it all
syncs when you reconnect. Share a song as a read-only link for
bandmates or students — no account needed on their side.

## Quick start

1. Open the app URL in Chrome, Firefox, or Safari (desktop or mobile).
2. Create an account (username + email), or use the editor without one
   — unsigned edits stay **local only** until you sign in (the status
   bar tells you which world you're in; see
   [Offline & sync](#offline--sync-what-the-status-bar-means)).
3. **New song** → pick an instrument + tuning → start placing notes.

**Install as an app:** after one visit the app shell is cached for
offline use — your browser's "Install / Add to Home Screen" action
works like any PWA (desktop Chrome/Edge and iOS Safari both support
it; iOS caveats are acknowledged in specs/02 NFR-6).

## The editor in one paragraph

Click an empty slot to place a note (the toolbar sets the default
duration); click a note to select it; **right-click** for the context
menu — note-scope actions (techniques, bends, delete…) and
measure-scope actions (insert/delete measures, time signatures, key
changes). Chords live above the staff (the chord library is in the
sidebar), capo is per-track, and undo/redo covers every edit. On a
phone-width viewport an on-screen fret pad replaces precise clicking.
Themes (dark/light) and a print stylesheet (print → sane PDF) ship
too.

## Key flows

### Edit

- **Place / move / delete notes:** left click places (empty slot) or
  selects (note); the context menu carries the rest (NFR-4 is
  mouse/touch-first — keyboard shortcuts are the auxiliary path).
- **Tracks:** a song holds multiple tracks (add/remove/rename/solo/
  mute in the sidebar). Each track carries its own instrument +
  tuning; changing instrument migrates the notes (with a prompt when
  notes would be orphaned).
- **Structure:** time-signature and key changes land mid-song where
  you put them; the layout engine draws the markers.
- **Instruments:** guitar (5 tunings), bass, mandolin (GDAE + octave
  courses), banjo (Open G 5-string + GDAE 4-string) — plus custom
  tunings at the data level; the custom-tuning **editor UI** is the
  one known gap (FR-8.1.3, scheduled).

### Import / export

- **Export:** the header download saves the working song as `.tef`
  (TablEdit Family A — opens in TablEdit without repair prompts; the
  ER-1 evidence is in `specs/fixtures/tef-samples/serializer/er1/`).
  The library also exports a whole-library **backup** (plain JSON) and
  restores from one (merge-or-replace is your choice).
- **Import:** the library's import panel takes `.tef` files (corpus +
  your own), shows a review panel before anything lands, and refuses
  partial songs honestly.
- **Gotcha (known, recorded):** polyphonic source files — TablEdit
  files whose measures carry simultaneous chord stacks that overflow
  the notation grid — import fine at the data level but **fail the
  layout guard LOUD** (an honest error line in the canvas, never a
  white screen, never silent data loss). Multi-voice representation
  is an open model decision, not a v1 feature
  (`specs/tef-format-notes.md` §18e).

### Share

Open **Share** in the header of the song you want to share:

- **Public** toggle — anyone with the link views the song read-only,
  no account needed (`/@your-username/song-slug`).
- **Share with a user** — type a username; they see it read-only
  after signing in. Grants are listed with a revoke button each.
- **Downloads** — a per-song toggle can disable `.tef` downloads for
  viewers (the account-wide default lives in account settings);
  server-enforced, not just UI-hidden.
- Viewers get the **learn view**: read-only chrome (no editing
  affordances), chords visible, everything you'd want to read a song.

### Offline & sync — what the status bar means

The status-bar dot + text is the save state (there is no manual
save). The vocabulary, verbatim from the app:

| Status bar says                                       | What it means                                                                                                                                                                                                                                                          |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Synced**                                            | Everything is on the server. Safe to close the tab / switch devices.                                                                                                                                                                                                   |
| **N changes pending**                                 | Edits are queued on this device and will push automatically when the network allows.                                                                                                                                                                                   |
| **Offline — changes will sync**                       | No network. Edits are saved device-local (cache + mirror) and sync automatically on reconnect.                                                                                                                                                                         |
| **Syncing…**                                          | A drain pass is running — queued edits are landing on the server.                                                                                                                                                                                                      |
| **Conflict — N songs need / 1 song needs resolution** | Another device or tab changed the song while you were offline. Open the panel — click the status dot, the status text (editor), or the **Sync panel** trigger (library appbar): choose **keep server** or **overwrite** per song — no edit is ever discarded silently. |
| **Local only — sign in to sync**                      | You're not signed in; edits stay on this device. Sign in to sync across devices.                                                                                                                                                                                       |
| **Session expired — sign in again…**                  | Your session lapsed mid-offline-session; changes are kept safely — sign in again to sync them.                                                                                                                                                                         |

Offline survives reloads: the session and the pending outbox are
device-local and drain on reconnect (focus, tab visibility, and a
30-second tick all trigger it). Two tabs draining the same song at
once is a known race family — safe by construction (no silent loss;
worst case a spurious conflict prompt) — documented in
[sync-layer.md](sync-layer.md).

## Where to go next

- [development-setup.md](development-setup.md) — run the whole stack
  locally (frontend + PHP backend + MySQL).
- [library.md](library.md) — the library/sync/import-export internals.
- [sync-layer.md](sync-layer.md) — the SR/SY sync contract, gotchas.
- [mock-server.md](mock-server.md) — the zero-dependency dev backend.
- [performance-p3-8.md](performance-p3-8.md) — the v1.0 hardening
  numbers (NFR-2 latency, NFR-3 bundle, FCP).
- [privacy-policy.md](privacy-policy.md) — the launch-gated draft
  (placeholders pending owner values).
- [specs/](../specs/README.md) — the specification set (01 vision →
  06 roadmap).
