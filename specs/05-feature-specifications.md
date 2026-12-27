---
status: proposed
description: Feature requirements by area — accounts, library, file I/O, editor, techniques, multi-track, playback, server extras, sharing, chords, instruments.
---

# 05 — Feature Specifications

Doc revision: v0.29

Features are tagged with the roadmap phase they land in (see 06):
**P1** = MVP editor (fretted instruments, against mock server),
**P2** = accounts (server-backed), library + sync, `.tef` files,
**P3** = notation depth, sharing, polish,
**P4** = playback + server extras.

## F1. Accounts & song library (server-backed)

### F1.1 Accounts (P2)

- FR-1.1.1: Register with **username + password; email required and
  verified via link** (Gmail SMTP relay); registration with an
  already-registered email → 409 `email_taken` (02 error contract —
  disclosure pinned there); if the relay fails during registration the
  account persists unverified — no rollback — and the API returns
  502 `email_send_failed`, with the re-send path below as the recovery
  route; **login blocked until the email
  is verified** (`email_unverified`, 02 error contract); verification
  emails can be re-sent from the app on request (02 contract endpoint
  `POST /api/auth/resend-verification`; re-send is anti-enumeration —
  an unregistered email or an already-verified account gets the identical
  response with no send, consistent with the reset flow, 02 §Backend;
  the `email_unverified` screen offers the re-send affordance; delivery
  failure → `email_send_failed`);
  log in, log out; persistent session ("remember me", ~30 days sliding)
  so returning users land in their library. (Resolves Q8.)
- FR-1.1.1a: Username rules (resolves Q9, Linux-style): lowercase
  a–z, digits, `-`, `_`; must start with a letter; 3–32 chars; reserved
  names blocked (400 `username_reserved`, 02 error contract — initial
  canonical list in 03 `Account.username`, extendable via server config;
  disclosure is safe: the list is public, so blocking leaks no account
  existence); availability check at registration (performed inside
  `POST /api/auth/register` — the v1 contract has no pre-check
  endpoint);
  **usernames are permanent** for active accounts (no rename in v1 —
  they appear in share URLs; freed only on account deletion, 03 SR-5).
- FR-1.1.2: Logging in from **any browser/device** shows the same library
  (server-authoritative; per-device cache, see 03).
- FR-1.1.3: Account management: change display name, change password,
  delete account (typed confirmation in the UI; the server requires the
  current password — 02 `DELETE /api/account`; server-side deletion,
  03 SR-5).
- FR-1.1.4: **No guest editing**: creating/editing a song requires login;
  anonymous visitors get read-only access to public songs (F10;
  user-granted tabs require the grantee's session — FR-10.2.5).
  (Resolves 01 Q5.)
- FR-1.1.5: Login/logout works with clear error states (bad credentials,
  network down, rate-limited).
- FR-1.1.6: Password reset via email through the Gmail SMTP relay (01 Q6
  resolved). **P2 scope** — moved from F9 in v0.10 so the launch window
  has self-service recovery (the relay + verification flow exist in P2
  anyway); admin-mediated fallback if the relay is unavailable. An
  expired/used/unknown token at confirm → 400 `reset_token_invalid`
  (02 error contract); the reset UI offers "request a new link". (The
  relay-outage fallback above is separate from token validity.)
- FR-1.1.7: Password policy — passwords at registration, password change
  (FR-1.1.3), and reset confirm (FR-1.1.6) MUST be at least 12 characters;
  no composition rules (length over complexity, NIST SP 800-63B style).
  Violation → 400 `password_too_weak` (02 error contract). Breach-list
  screening is a possible later addition, not v1-committed.

### F1.2 Library management (P2)

- FR-1.2.1: Song list from server (cached locally): title, artist, updated
  date; search by title/artist; sort by updated/title. Server-side via
  the 02 contract (`?q=` over title/artist, `?sort=updatedAt|title`);
  the library sort keys the SERVER's updated timestamp (P2.9 sort-epoch
  fix — never the cache-write epoch, which re-ordered the library on
  every pull).
- FR-1.2.2: Create, rename, duplicate, delete song (delete = confirm
  dialog; duplicate = new client-generated UUID, title `<title> (copy)`,
  slug auto-derived from the title with `-2`, `-3`, … auto-suffix on
  `slug_taken` per FR-1.2.5; synced like any other song); changes sync
  per 03 §Sync rules.
- FR-1.2.3: Sync status indicator: "N changes pending" / "syncing" /
  "conflict" (SY-5; quarantined-op surfacing per SY-7); conflict
  resolution UI per SY-2. Dual-reference reconciliation (P2 close):
  this FR owns the indicator STATES + quarantine surfacing; FR-12.2.2
  owns the widget's HOME (the status-bar dot) + the autosave posture.
- FR-1.2.4: Export account backup (JSON envelope, see 03) and restore;
  restore uploads imported songs to the account.
- FR-1.2.5: Edit song slug (song settings): URL-safe (lowercase a–z,
  digits, `-`, `_`), 3–64 chars, unique per username among current songs
  (409 `slug_taken`, 02 error contract); old slugs redirect via
  `slug_history` (05 Q10; 03 `Song.slug`).
- FR-1.2.6: Per-account song cap: `MAX_SONGS_PER_ACCOUNT` (02 Q7,
  `.env.example`, default 500) enforced server-side — `POST /api/songs`
  over the cap → 400 `song_limit_reached`; the create UI surfaces a clear
  "library full" message, never a silent failure (drain-time overflow of
  an offline-created song follows 03 SY-7).
- **AMENDMENT (owner report, library small-screen design lane).** Owner
  report (verbatim): "On the Library, can we adjust the buttons to
  include icons to free up some horizontal space on smaller screens? We
  also need to clean up the design for smaller screens on the library as
  there is a lot of white space with text that's all the same size and
  just looks amateurish." SHIPPED (shell chrome only — every FR-1.2.x
  behavior, testid and flow stands):
  - ICON SET (hand-rolled, NO dependency — 16×14 box, 1.3 stroke,
    currentColor, round joins: the brand's geometric language in the
    appbar `.ic` vocabulary): new = plus, edit/open = pencil,
    settings = sliders, duplicate = copy, download .tef = file +
    down-arrow, delete = trash, clear search = cross; the toolbar's
    existing glyphs (plus / import / export-all / backup / restore /
    sync) keep their places. Icons are aria-hidden decoration — the
    owning button's aria-label carries the accessible name.
  - ICON-ONLY RULE: at ≤900px (the shared `.header-btn-label`
    collapse line) every library button's label hides and the button
    shrinks to an icon square; aria-label + title keep the accessible
    name, and the e2e locators ride data-testid — no pin broke.
  - TYPE HIERARCHY (≤900px): the row title leads at 15px/600 over a
    muted 12px meta line (artist · updated); the page heading tightens
    to 18px at ≤700px. Desktop type unchanged.
  - RHYTHM (≤700px): the stacked row becomes a TWO-LINE CARD via grid
    areas on the EXISTING DOM (title + icon-only actions on line one,
    muted meta line on line two) at ~75px against the old 124px of four
    same-size stacked cells; the main/card/footnote gaps tighten with
    it. Desktop rhythm unchanged (judged from the before-evidence it
    read tight — "keep desktop rhythm unless it also reads loose").
  - EVIDENCE: specs/screenshots/library-small-before|after/
    {480x800,768x1024}.png (before: 124px stacked rows, five text
    buttons per row, uniform type; after: hierarchy + tight rhythm +
    icon-only actions, no horizontal overflow at either width).
  - PINS: tests/e2e-sync/library-small-screen.spec.ts (icon-only
    collapse + accessible names intact at 480/768 with the desktop
    icon+label check; hierarchy + rhythm + no-overflow at 480; the
    title track winning its width back at 768).
- **AMENDMENT (owner approval, library batch-scale lane).** Owner
  verdict after the agent assessment of 200-song behavior
  (verbatim): "I like all three options." — the three options as
  agent-framed: (1) a ZIP option for export-all (hand-rolled
  store-method zip, 200 .tef files in ONE download, no multi-download
  gate) — shipped under FR-2.2.1's amendment below; (2) per-file
  progress ("Exporting 120 / 200…") instead of a silent minute —
  shipped under FR-2.2.1's amendment (BOTH delivery paths); (3)
  restore honesty — enumerate landed/failed songs in the completion
  notice after a partial restore, and show outbox drain depth during
  sync. SHIPPED (this amendment owns (3)):
  - RESTORE OUTCOMES (libraryStore.restoreBackup): per-song outcomes
    tracked for deletes AND imports — a per-op guard (a failed op
    does NOT abort the batch; the per-song posture confirmImport
    already uses). The completion notice reads "Restored k of N
    songs" or "Restored 198 of 200 — failed: Title A, Title B" with
    the listed titles BOUNDED at 5 (MAX_LISTED_RESTORE_FAILURES) +
    "and N more"; a replace that could not delete names what stayed
    ("N existing songs could not be deleted (still in your library)");
    an unexpected throw PAST the per-op guards enumerates what LANDED
    ("Backup restore failed after landing 1 imported song and 1
    deleted song: …" — describeLandedRestoreWork). PARTIAL FAILURE
    KEEPS THE OUTBOX SEMANTICS: whatever enqueued STAYS enqueued —
    nothing rolls back (the drain owns delivery; server routes and
    outbox semantics unchanged). The working-song swap now takes the
    first LANDED import (a failed first import never claims the
    swap) and rides only LANDED deletes.
  - DRAIN DEPTH (the "Syncing k of N…" surface): deriveSyncStatus
    takes drainProgress ({done, total}) — the syncing text reads
    "Syncing k of N…" while a drain has a discovered total (plain
    "Syncing…" otherwise: the opening moment or a pull-only run).
    The repository stamps the total at drain start (the pending
    count), grows it when a later pass finds freshly-enqueued work
    (the batch-scale restore racing its own drain — the max() stamp
    keeps done ≤ total), and increments per processed entry. SURFACES
    (placement recorded): the library appbar's PILL — this route's
    queue-state surface (no status bar on #/library) — carries the
    depth during a drain (it already existed as the pending-count
    surface; no new chrome was added); the editor status text + the
    sync panel status line read the same derived view.
  - PINS: unit — syncStatus.test.ts (the k/N wording + retirement
    outside draining + the counts riding the view),
    syncingRepository.test.ts (the published depth sequence during a
    multi-entry drain; the mid-drain enqueue keeps done ≤ total),
    libraryStore.test.ts (all-landed notice; partial failure with an
    INJECTED failing repo; the bound + "and N more"; the delete-
    failure clause; the mid-loop-throw enumeration;
    describeLandedRestoreWork). e2e — library.spec.ts (the restore
    notice wording on the backup cycle; the throttled drain shows
    "Syncing k of N…" on the pill, then retires).

## F2. File I/O

### F2.1 `.tef` import (P2)

- FR-2.1.1: Open `.tef` from file picker (or drag-and-drop onto library);
  creates a new song in the current account.
- FR-2.1.2: Title defaults to filename stem, editable at import.
- FR-2.1.3: Import errors surface per IR-3 with a "details" expandable.

### F2.2 `.tef` export (P2)

- FR-2.2.1: "Download .tef" per song and "Export all" (sequential
  downloads). Browsers gate repeated programmatic downloads behind a
  user-confirmed batch permission (the "allow multiple downloads"
  prompt, per browser): Export all is a user-initiated batch — the UI
  notes the prompt on first use and, if the user denies it, falls back
  to per-song downloads with guidance. The batch is anchor-based
  sequential downloads in deterministic order (slug, title fallback —
  the cache record's slug is optional); the batch fails LOUDLY when any
  song fails (the offending song is surfaced), never silently skipping.
  File delivery follows FR-2.2.2 (save dialog where available, anchor
  Blob download everywhere else — the backup export follows the same
  rule).
- FR-2.2.2: Baseline Blob download; File System Access save dialog as
  progressive enhancement where available (02 §PWA, NFR-6).
- **AMENDMENT (owner approval, library batch-scale lane).** Owner
  verdict after the agent assessment of 200-song behavior
  (verbatim): "I like all three options." — the three options as
  agent-framed: (1) a ZIP option for export-all (hand-rolled
  store-method zip, 200 .tef files in ONE download, no multi-download
  gate); (2) per-file progress ("Exporting 120 / 200…") instead of a
  silent minute; (3) restore honesty + drain depth (shipped under
  FR-1.2.4's amendment above). SHIPPED (this amendment owns (1)+(2)):
  - MODE-CHOICE DIALOG (the RestoreChoice precedent — the view owns
    it, the store owns the flow): "Export all" presents "One .zip
    file (recommended)" vs "Separate files (sequential downloads)"
    - Cancel; window.confirm RETIRES for this flow. The FR-2.2.1
      batch-permission note RIDES the dialog (the sequential option's
      copy keeps the prompt wording + the per-song fallback guidance);
      Cancel keeps the decline-guidance notice.
  - ZIP PATH (new src/app/library/zipWriter.ts — hand-rolled like
    the P5.7 PDF writer: STORE method, NO compression; local file
    headers + central directory + EOCD; CRC-32 (cross-checked
    against node:zlib); FIXED 1980-01-01 DOS timestamps for byte-
    determinism — the module reads no clock; UTF-8 entry names with
    the EFS flag (bit 11) when a .tef stem carries non-ASCII — the
    Python zipfile convention; NO ZIP64 — the format bounds guard
    loudly). ONE anchor/blob download named
    `<user>-library-<N>-songs-<date>.zip` (the backup-filename
    precedent; the 'local' owner token when logged out). The
    assembly is CHUNKED with per-entry yields so the progress notice
    paints ("Packaging k / N…"). Delivery rides the existing single-
    file writer (FR-2.2.2: save dialog where available, anchor
    fallback) — ONE download, not N.
  - SEQUENTIAL PATH KEPT (the FR-2.2.1 posture stays ALIVE as the
    choice's second option, not retired): the same deterministic
    order (slug, title fallback) + spaced anchor delivery
    (DEFAULT_BATCH_DELAY_MS) + the browser gate the dialog notes;
    the batch-permission note's home moves from window.confirm to
    the dialog.
  - REVIEW ROUND b29c478 (owner-facing honesty): (1) ZIP entry names
    DE-DUPED — ER-4 stems collide (Song / Song! → Song.tef) and every
    extractor overwrites the first entry: dedupeBatchFilenames
    suffixes -2/-3 inside the ER-4 charset (unit + store pins);
    (2) a CANCELLED save dialog claims nothing — write() resolves
    TRUE/FALSE (written vs cancelled) and the zip path publishes
    "Export cancelled — nothing was downloaded."; the save-dialog
    filter is parameterized (.zip declares .zip, not .tef —
    ZIP_PICKER_TYPES); (3) the progress line carries NO live role —
    decoration contradicted its own comment (the FINAL notice
    remains the announcement surface per the house mounted-empty
    pattern); (4) the pull window PUBLISHES the drain reset —
    without it the last drain stamp rode the whole pull window
    (draining stays true across drain-then-pull) and read as a
    stuck drain. Pins: first-LANDED-import swap, pull-window depth
    observation, cancelled-dialog notice, colliding-stem entries.
  - PROGRESS (state.progress — "Packaging k / N…" zip / "Exporting k /
    N…" sequential; the view renders a muted notice-styled line,
    data-testid tef-io-progress): both paths emit the per-file count
    instead of a silent minute at library scale; the sequential
    writer's progress hook fires per entry BEFORE its delay window
    (the sleep is the paint window).
  - PINS: unit — zipWriter.test.ts (structure via the INDEPENDENT
    minimal reader zipTestReader.ts — EOCD → central → local, the
    writer's opposite traversal; node:zlib crc32 cross-check of every
    CRC field + canonical vectors; round-trip; determinism — same
    inputs → same bytes; chunked == sync byte-identity; progress
    1..N; the 16-bit entry-count guard) + tefIoStore.test.ts (both
    paths' k/N notices + final counts; the archive naming rule incl.
    the logged-out fallback; the zip archive round-trips through the
    REAL serializer's output + the independent reader; delivery
    failure honesty) + tefFileDelivery.test.ts (the writer's progress
    hook fires per entry before its delay window). e2e —
    tef-import-export.spec.ts (the dialog + both paths; the zip
    download's name regex + entries round-trip + CRC cross-check;
    the progress surface during a 4-song batch + retirement after).
    Dev-step cross-check (RECORDED): python3 zipfile (testzip() — all
    CRCs valid; namelist; extraction) + the Info-ZIP `unzip` CLI both
    read the writer's bytes, and two builds were sha256-identical.
- **AMENDMENT (owner request, download flyout lane — quotes
  verbatim).** Owner request: "On the editor, can we combine the
  'download .tef' and 'download pdf' header buttons into one button
  with either menu or dialog options? Then on the library, I'm
  thinking to change the 'Download .tef' to follow same logic, but
  let me know if you disagree." DISAGREE-CHECK RECORD: the agent
  AGREED both surfaces (the header trigger + the library row
  trigger), and briefed the owner on the one thing the library half
  could not simply inherit: the library route carries NO print DOM
  (PrintScore + the print stylesheet live with the editor shell), so
  a per-row PDF needs a HIDDEN-RENDER path (load the song document
  from cache → the same print layout pipeline → PrintScore mounted
  into an offscreen LAID-OUT container → collect the system nodes →
  the SAME exportSongPdf writer → unmount). The owner was briefed;
  no objection — shipped as briefed. SHIPPED (chrome + the library
  export surface only — neither existing export's behavior changed;
  the header trigger's amendment lives at FR-12.1.2):
  - LIBRARY ROW FLYOUT: the row's single "Download .tef" button
    became ONE "Download" trigger (same hand-rolled icon
    vocabulary, 1:1 replacement — the row space is tight and the
    trigger takes the old button's place, no extra width) with the
    SAME two rows ("Download .tef" / "Download PDF" — the shared
    row vocabulary is ONE source, downloadFlyoutRows +
    DOWNLOAD_ROW_LABELS in AppHeader.tsx; the unit pin holds the
    constant + the label→action mapping, the e2e exact-text pins
    hold the rendered rows on BOTH surfaces — mutation-proof by
    construction: no second copy of a label exists to drift).
    Icon-only ≤900px per the small-screen lane (the caret hides
    with the label there — the icon square stays bounded for the
    lane's ≤40px pin; the small-screen spec's operability check was
    extended to the flyout trigger at phone width).
  - THE .tef ROW rides the UNCHANGED tefIo.exportSong handler (the
    flyout changed the chrome, not the export).
  - THE PDF ROW — the hidden-render path (LibraryView's
    exportLibrarySongPdf): the record loads through the repository's
    canonical cache-first read (Q5/SY-3 — cache, server fill on an
    eviction race; the .tef row keeps its own cache-only miss
    message — tefIoStore is outside this lane); the print unit
    solves over the editor shell's SAME inputs
    (solvePrintLayoutUnit over the time signatures + measure count)
    and layoutTrack runs through computeSafeLayout (the guarded
    funnel) in the same argument order; PrintScore mounts into an
    offscreen LAID-OUT container (app.css .pdf-render-host:
    position fixed, left -100000px, width 720px — NEVER
    display:none: a hidden subtree gets no style/layout work at
    all, the StressTestView measurement-container precedent; the
    .print-score screen rule is outranked by a two-class selector);
    the system nodes are collected HOST-SCOPED (the export
    module's global collector would let a mid-export route change
    bleed the editor's print DOM into the count — the writer's
    systemNodes/layout.systems guard stays the parity witness
    either way); exportSongPdf (the SAME writer, same print
    geometry) + the anchor/blob delivery named under the EDITOR's
    rule (pdfFilename's title slug + .pdf); the host unmounts +
    leaves the DOM in `finally` (the export never leaks a
    container). Failures land on the library's one honest error
    surface (reportError — the real error already has a console home
    inside the module that caught it, the house posture).
  - RECORDED JUDGMENT CALLS: (1) TRACK — the editor's print lane
    prints the SELECTED track; a library row has no selection
    context, so the row PDF prints the song's FIRST track (the
    document's primary; single-track songs are the norm). (2)
    VISUAL SCREENSHOT PIN — SKIPPED (the lane brief marked it
    OPTIONAL): the bytes-parity pins + the print-letter artifact
    lane cover the render's fidelity; a screenshot of the transient
    offscreen host would race the unmount for no new signal.
    (3) UNIT vs E2E SPLIT — the flyout component is NOT unit-
    rendered (the vitest env is node; the house rule keeps .tsx
    components e2e-covered): the unit pins hold the PURE vocabulary
    contract, the a11y mechanics (aria-expanded / Escape /
    outside-click / focus-to-first-row / measured placement
    inside the viewport) are pinned e2e on BOTH surfaces.
  - PINS: unit — AppHeader.test.ts (the vocabulary constant + the
    two-row order + the label→action mapping with recorders +
    the surface-wiring passthrough). e2e — pdf-export.spec.ts (the
    header flyout: vocabulary + a11y contract + both rows firing
    their exports); library-download-flyout.spec.ts (the row
    flyout: mechanics + the .tef row + the PDF row's real-PDF /
    editor-naming / node-count-parity pins — the plan computed in
    Node from the SAME pure modules over the SAME seeded document,
    the pdf-export parity precedent). Sync re-pins: every
    header-download-tef click site opens the trigger first (the
    testid moved onto the row).

## F3. Tab editor — core (P1)

### F3.1 Document setup

- FR-3.1.1: New song: title, instrument chosen from the instrument registry
  (F8), with instrument-appropriate presets (tuning, string/course count).
- FR-3.1.2: Tempo (BPM), time signature, and **key signature** settable
  per song; changes mid-song in P3 (06 P3.4). Key signatures are stored
  per 03 `TabDocument.keySignatures` (song-wide document-level change
  events — 03 Notes on fidelity); the tab-only v1 display treatment
  (label on the system vs stored-only) is pinned at P1.5; round-trip per
  04 (corpus files carry "Key of ..." data — ANALYSIS.md — preserved on
  import).
  AMENDMENT (owner confirmation, post-P3.6): the Key field is a
  NOTATIONAL CONVENTION label (sharps/flats count), not a tonal
  enforcement — tab is absolute pitch and nothing derives frets from
  it; the song's actual tone lives in the notes and may differ (owner
  cross-check: an Em song carries "Key of C" in TablEdit, the relative
  major). The dropdown therefore offers exactly the TEF-encodable
  circle-of-fifths signatures; minor LABELS are out of scope (no
  codec byte; the header-text carrier was proposed and declined).
  AMENDMENT (owner bug report, post-P3.6): a time-signature change is
  FIT-GATED — applying one whose new grid cannot hold the existing
  onsets from the change measure onward (member-share normalized) is
  REFUSED with an inline dialog message instead of being applied and
  throwing inside layoutTrack, which used to degrade the whole render
  to the "document is malformed" line.

### F3.2 Note entry (P1)

- FR-3.2.1: **Mouse-first entry, TablEdit-style** (resolved v0.7): click a
  position on the tab to place/select a note; **right-click opens a
  context menu** for note operations (cut/copy/paste/delete, duration,
  technique, properties). Keyboard remains a fast auxiliary for power
  users (fret-digit typing on the selected string, navigation per
  FR-3.2.4); it is never required.
  AMENDMENT (owner review, post-P3.6 — the GRID model, Option A
  confirmed): the canvas is a logical grid of slot spaces (16 boxes in
  4/4); every box highlights on hover (one string row, centered on the
  onset) and clicking ANY of them follows four rules, resolved by
  string:
  1. an EXISTING onset on the clicked string SELECTS that note;
  2. an existing onset on a FREE string stacks a chord member on the
     same stem (FR-3.2.5);
  3. a cell INSIDE a run's span inserts the new note at the clicked
     cell; the preceding note's duration clamps to the new boundary
     (onsets never move);
  4. empty space inserts the new note at the cell (leading rests
     bridge from the measure start).
     ONSET MODEL + IN-PLACE TIMING (owner-confirmed, post-P3.6
     revision): notes carry ABSOLUTE onset slots; each note's own
     STORED duration carries its width in place — timing changes never
     MOVE notes (owner review: changing a quarter to an eighth must not
     drag the rest of the measure). Shrinking leaves a HOLE (bare
     staff, never an auto-rest); growing is gated by the available
     span (next onset − onset, or the measure end) and refused when it
     overflows. Placement fills the spacing: the placed note spans from
     its cell to the next onset (or the measure end). AMENDMENT
     (P5.11 folded micro-fix, N1 review — the rest-lane decomposition
     posture): the placed note takes the LARGEST representable width
     <= the span and the residue stays a BARE hole (holes render bare,
     never auto-rests — the owner rule). The pre-fix `?? quarter`
     fallback was grid-blind (a hard-coded quarter in a compound meter
     is not the span's largest-under value) and dishonest about the
     residue; the exact-fit case is unchanged (largest-under == the
     exact duration on every representable span). Delete absorbs
     the freed cells by TIMING — the preceding note's duration
     re-fills the new span; right-hand onsets never move. Same
     posture (P5.11 folded micro-fix): the stretch takes the LARGEST
     representable width <= the freed span and the residue stays bare
     — the pre-fix code silently SKIPPED the stretch on
     unrepresentable spans, leaving the freed cells bare AND the
     neighbour unstretched. Chord
     members share their run's onset. The click surface for SELECTION
     is the fret number's glyph box, not the note's time span.
     Right-click on a cell opens the measure menu; on a glyph, the
     note menu. The "Insert fret…" row is a FLYOUT rendered as a GRID
     of boxes — fret numbers 0–24 (0 = open string) five per row
     (the v3 note type byte caps fret at 24 — owner report: offering
     25-28 trapped users into a TEF-export range error; the ceiling
     is the FORMAT's, recorded at FRET_MENU_RANGE)
     (owner review: clickable numbers beat keyboard typing, and
     five-wide rows cut the mouse trip to six rows) — clicking a
     number sets the selected note's fret. The toolbar duration
     picker sets the DEFAULT duration for placements (clamped to the
     span the cell leaves); it does not re-time the selection.
     AMENDMENT (owner report, interaction-core lane — FR-12.8.3: CLICKING
     IS TARGETING, NOT CREATING): the owner reviewed the shipped editor:
     "clicking a string should NOT auto-insert a fret-0 note — the
     likelihood of a zero fret number being the correct value is very
     low so we'd be changing it as often as it'd be right." Click = make
     the target ACTIVE, like arrowing onto it: a left click on a cell
     lands the EDIT CURSOR on it (the arrow-landing semantics — FR-3.2.4's
     cursor-sync rule) and creates NOTHING; the four rules above become
     the semantics of the explicit INSERT paths, not of the click. Glyph
     clicks keep selecting as today (rule 1's select-on-glyph is a
     selection act, untouched). Insertion is explicit, via the measure
     menu's flyout family: "Insert fret…" places at the RIGHT-CLICKED
     cell (unchanged) and a new "Insert note at cursor…" row inserts a
     note of the chosen fret AT THE CURSOR CELL (the targeted cell — the
     right-click only opened the menu); both rows carry the same
     capacity/occupancy gates with honest refusal (the row states its
     condition per FR-12.8.2; the store refuses at the action).
     CLARIFICATION (review round — the SHARED part is the CAPACITY
     backstop, not a shared occupancy posture): the "Insert fret…"
     row's occupancy posture is SELECT — grid rule 1 (an existing
     onset on the clicked string selects that note; the row is never
     disabled over occupancy) — while "Insert note at cursor…"
     DISABLES and REFUSES over an occupied cursor cell (the gate
     states the condition). Both rows also refuse a REST-LED run at
     the target onset (the rest-leader exclusion — a rest is not a
     chord leader: stacking on its run shares one column between the
     rest glyph and the fret number, notation corruption): "Insert
     note at cursor…" disables the row on it ('rest-at-onset', on ANY
     cursor string — a rest's string value is ignored, it spans the
     measure's strings), and "Insert fret…" refuses at the action.
     placeNoteAt stays as the placement planner for the menu rows;
     the left-click path no longer rides it. Chord stacking (FR-3.2.5)
     moved to the same explicit paths.
     FOLLOW-UP (owner report, the digit fast-entry lane — FR-3.2.1's
     auxiliary typing): the owner: "Now when I type a number via the
     keyboard it doesn't insert it into the field. That should still
     work, we just didn't want to add a '0' automatically when you
     mouse click into a spot." WORDING: a digit SETS the selected
     note's fret (the original auxiliary behavior, unchanged); with
     NO note selected but the edit cursor on a cell, the digit
     INSERTS a note of that fret AT THE CURSOR CELL — riding the
     insert family's gates (insertNoteAtCursor): occupied /
     rest-at-onset / capacity / no-cursor refuse honestly and the key
     simply does NOTHING on refusal (the measure menu's insert rows
     remain the gated/communicated surface). The click-targeting
     amendment stands untouched — clicking still creates nothing; the
     DIGIT inserts. A digit on a SELECTED REST does NOTHING (the
     digit-entry ticket's closure, specs/06 follow-up): a rest is not
     a sounding note — setSelectedNoteFret refuses an isRest target
     honestly (no command fires, canUndo stays false, the fret stays
     -1 — the old path silently converted the rest into a sounding
     note); the note menu's fret row STATES the condition ('Rests
     cannot take fret numbers' — the FR-12.8.2 gate/action agreement
     the insert family's review recorded; the keys are silent by
     nature, the menu row remains the communicated surface). The
     touch fret pad (FR-7.2) shares the same
     routing: a pad tap with no selection inserts at the cursor cell
     (one routing answer, two surfaces — the owner's report named the
     keyboard; the pad rides the same action family and the same "tap
     a spot, then tap a fret" muscle memory).
     AMENDMENT (owner report, context-menu rework lane — the
     insert-note-at-cursor retirement + the flyout's scope naming):
     the owner: "Do we need a 'Insert note at cursor...' in the
     context menu if the cursor is going to move to where we click?
     that seems unnecessary and uninituitive." DECISIONS (recorded):
     - The "Insert note at cursor…" row and its action vocabulary
       (insert-note-at-cursor / insert-note-at-cursor-<n>) are
       RETIRED — the click moves the cursor to where it lands, and
       the measure-scope fret flyout ALREADY places at the clicked
       cell, so a cursor-targeted sibling row was redundant and
       unintuitive. The row's gate planner
       (insertNoteAtCursorBlockFor) retired with it; the
       insertNoteAtCursor ACTION stays — the digit fast-entry lane
       above rides it (a digit with no selection inserts at the
       cursor cell; the router's contract is unchanged, and the
       FOLLOW-UP's "the measure menu's insert rows remain the
       gated/communicated surface" stands: the surface is now "Insert
       note ▸" + "Insert rest", cell scope).
     - The fret flyout is named BY SCOPE (the action ids insert-fret
       / set-fret-<n> are stable across the rename — the dispatch
       rides them): the cell menu's row is "Insert note ▸" (places at
       the CLICKED cell), the note menu's is "Set fret ▸" (sets the
       selected note's fret). The tooltips keep the condition wording
       (the rest condition, the no-selection condition).
     - The FR-3.2.5 stack-entry amendment's "Insert note at cursor…
       stacks the same way at the cursor cell" sentence is
       SUPERSEDED: the cell-scope flyout stacks a chord member at
       the CLICKED cell (the cursor-cell stack path retired with the
       row).
       PINS: menuItems.test (the retired-vocabulary pin walks both
       menus' trees; the scope-naming pins; the digit lane's pins ride
       useEditorKeyboardShortcuts.test + editorStore.test unchanged);
       e2e (editor.spec: the cell flyout places at the CLICKED cell —
       the old cursor-cell pin re-derived; the note-scope "Set fret ▸"
       walk).
       AMENDMENT (owner report, selection-gesture + group-menu lane —
       SHIFT+DRAG MARQUEE ON GLYPHS): the owner: "When I want to select
       multiple notes right now I have to click the first note and then
       hold SHIFT and click the last note in my group. If I click and
       drag it just moves the note I clicked. I still need to be able to
       move notes by dragging them around but the select could be done
       via drawing a rectangle that selects all the items within its
       boundaries and then right-clicking any of the selected notes
       should give a context menu for the note group (thinking
       specifically things like copy/cut)." RULING (verbatim, on the
       agent's proposed rule): "That sounds reasonable. go for it." —
       press on a note + drag WITHOUT Shift moves it; press on a note +
       drag WITH Shift draws the selection rectangle; press on empty +
       drag draws it (unchanged). DECISIONS (recorded):
     - THE ARMING MATRIX (source: usePointerDrag's armedModeFor —
       unit-pinned at the source, mutation-proof: reverting any
       branch reddens it): empty cell → marquee (unchanged,
       modifier-blind); glyph + bare → move (unchanged); glyph +
       Shift → marquee (NEW); glyph + ctrl/cmd (no Shift) → nothing
       (the click-handler family); glyph + Alt (± Shift) → nothing
       (Alt is browser-owned); Shift beats ctrl/cmd for the DRAG
       arming (the shift's drag meaning is explicit; ctrl/cmd carry
       none).
     - THE THRESHOLD DECIDES THE GESTURE: arming is the potential;
       the shared travel threshold activates. A sub-threshold
       shift+CLICK release never activates the drag — the
       click-selection gesture (range extend) is untouched; only
       past the threshold does the rect draw. The live rect rides
       EVERY marquee arming (the paint keys off the live rect state,
       never off the arming mode — verified: the overlay's gate is
       the rect state alone).
     - MARQUEE COMMIT REPLACES: the selection BECOMES the enclosed
       notes (selection.ts's marqueeSelection — verified at the
       source; the store's selectNotesInRect + the multi-selection
       unit pins hold it, including the over-a-multi-set case). The
       add-vs-replace-at-release variant was DROPPED by agent
       proposal and the owner accepted replace — the add rule is a
       recorded DECISION, not an omission.
     - The marquee's hit model is unchanged: the glyph hit boxes (one
       hit model with the click path), intersection semantics, the
       zero-area guard.
       PINS: usePointerDrag.test (the arming matrix at the source —
       every cell's own pin); editorStore.test (the marquee-replace
       pins); e2e (selection-gesture-group-menu.spec — the shift+drag
       group select + replace witness; the plain-drag move
       regression; the click-gesture sub-threshold pins; the group
       menu pins. The click-extension/ctrl-toggle pins stand
       unchanged in multi-note-selection.spec).
       AMENDMENT (owner report, marquee-from-anywhere lane — FOLLOW-UP
       to the shift+drag amendment above): the owner: "works okay, but
       you have to have a note to start the rectangle with which makes
       it a little awkward. Can we make it so that you can draw the box
       from anywhere on the canvas and it'll highlight the notes within
       the box rather than having to have an existing note as a
       starting point?" — the rectangle arms from ANY point on the
       canvas. DECISIONS (recorded):
     - THE ARMING MATRIX EXTENDED (source: usePointerDrag's
       armedModeFor — the null landing is retired; the matrix is
       unit-pinned at the source, mutation-proof: reverting any
       non-glyph branch reddens it): EVERY non-glyph landing arms the
       MARQUEE, modifier-blind — the empty staff cell (the P5.1 rule,
       unchanged), the COVERED cell (a note's span, off the glyph —
       the landing used to stay a plain click, the OWNER ITEM 1
       targeting surface) and the OUTSIDE (above/below a staff band,
       the canvas margins, the header gutter, between systems). The
       GLYPH row is UNTOUCHED by this lane (bare → move; Shift →
       marquee; ctrl/cmd → nothing; Alt → nothing — the amendment
       above stands verbatim).
     - CLICK SEMANTICS PRESERVED PER LANDING (the threshold family is
       shared and undisturbed): arming is the drag's POTENTIAL — a
       sub-threshold release never activates, so the CLICK keeps
       today's semantics at every landing: the outside click still
       DESELECTS (the documented ruler-strip deselect), the covered-
       cell click still TARGETS (the cursor lands — OWNER ITEM 1),
       the empty-cell click still targets, the glyph clicks keep
       select/toggle/extend. Pinned e2e (marquee-from-anywhere.spec:
       the outside-band deselect + the covered-cell target walks).
     - CONFLICT AUDIT (recorded — the extension must not steal a live
       gesture): the TEXT-LINE consumer wins first — a pointerdown
       whose target is inside a `data-text-line` element never arms
       (first-wins). The rationale is mechanical: pointer capture
       RETARGETS the trailing click to the capturing wrapper (probed
       in Chromium — with capture, click.target = the capture element;
       without it, the original target), so arming on a text line
       would blind handleClick's data-text-line fast path and kill
       P5.12 click-to-edit. Every OTHER wrapper consumer was audited
       and stands: the context menu / dialogs / text editor are
       outside the score svg (the arming guard already excludes them);
       the sticky ruler, the selection overlay and the playhead line
       are pointer-events:none; the ruler has no gesture consumer;
       LearnView's read-only canvas uses no drag machine.
     - MARQUEE FEEDBACK + COMMIT UNCHANGED: the rect paints from the
       arming point anywhere on the canvas (the overlay svg spans the
       WHOLE layout — no staff-band clip; the paint keys off the live
       rect state, never off what armed the gesture); the commit is
       selectNotesInRect — the notes intersecting the rect, REPLACE
       semantics (the amendment above stands). The hit model is
       unchanged (the glyph hit boxes, one hit model with the click
       path).
       PINS: usePointerDrag.test (the re-derived matrix — every
       landing × bare/shift/ctrl/meta/alt, each cell its own pin;
       the shape pin holds the glyph row as the ONLY landing with
       modifier meanings); e2e (marquee-from-anywhere.spec — the
       top-margin drag + the side-margin drag + the covered-cell drag
       across the 3-note group, the rect witnessed mid-gesture, the
       replace witness, and the two sub-threshold click-preservation
       walks; the mutation proof: reverting the non-glyph branch
       reddens the three drag pins, removing the text-line exclusion
       reddens text-sections.spec's click-edit walk). The existing
       gesture pins (multi-note-selection.spec, selection-gesture-
       group-menu.spec, drag-move-navigation.spec, text-sections.spec)
       re-walked unchanged.
       AMENDMENT (owner selection report, both items verbatim):
       (1) "When clicking on the canvas in the editor if your click (right
       or left click) targets a cell then it should activate that cell.
       Right now only the left click activates the cell." — a right click
       now ACTIVATES the cell it targets: the edit cursor lands on the
       clicked cell (the glyph fast path shares the left path's landing,
       rest-row nuance included) and the chrome shows; SELECTION is
       untouched on a cell right-click (the group-menu ruling owns it — a
       right click is a menu gesture), and on a note right-click the group
       rule stands (a selected member keeps the group while the cursor
       follows the clicked cell).
       (2) "If your left or right click targets an area that isn't a cell
       (say the vertical space between the measures as an example or
       somewhere in the margin) then the activated cell should have its
       square highlight hidden (same as 'esc' would do). It's not
       intuitive how it works right now in that if you click anywhere on
       the canvas that isn't a targetable cell that it activates the last
       selected cell." — an OUTSIDE landing (margins, between systems,
       anywhere resolveCanvasTarget reads 'outside' or names no cell)
       HIDES the active chrome (FR-12.8.3's hide role) on BOTH buttons;
       the left click's outside deselect stays as before. The armed-chord
       cancel and the text-line/armed fast paths remain acting landings
       (they reveal).
       Pins: tests/e2e/canvas-cell-activation.spec.ts (four walks; three
       are witnesses — reverting the EditorCanvas changes reddens them)
       plus the editor.spec flyout test re-derived (its right click now
       moves the cursor to the clicked cell, superseding the old
       "never moved the cursor" contract).
- FR-3.2.2: Note durations: whole … 16th, plus dot (×1.5) and tie.
- FR-3.2.3: Rests per voice; measure auto-fills remainder (P3) / manual
  placement (P1). The P3.6 auto-fill semantics (recorded — the FR
  wording left them open): auto-fill rides the note-ENTRY (placement)
  flow — when a note is entered, the measure's remainder fills with
  rests up to the time-signature capacity (greedy largest-first
  decomposition over the entry-duration vocabulary); placement + fill
  = ONE command (one undo entry — they are one act). Mutations outside
  note entry (duration/delete/paste/cut) stay manual; imported/seeded
  partial measures survive until the placement flow reaches them;
  full measures still refuse (no note-shifting support). Consequence
  recorded: pickup/anacrusis measures cannot be PRODUCED through the
  placement flow (the data model still allows them; imports render
  as-is until placed into). The rest count is an approximation, NOT
  beat-aware engraving (the SystemView v1 convention): "≤4 rests per
  fill" holds to 7/4 only (8/4 + a sixteenth leaves five; 16/4 seven
  — the one-each binary representation repeats); sub-16th residuals
  are reachable (the toolbar triplet toggle is an entry path — a
  triplet quarter in 4/4 leaves a 1/3-slot residual) and are left
  as-is, not epsilon-bounded.
  **REVISION (owner directive, post-P3.6 — supersedes the auto-fill
  posture above):** the owner reviewed the shipped editor and
  rejected the auto-fill UX ("when you add a note to a measure it
  automatically fills in the rest of the measure making you have to
  delete the other notes to make changes"). Placement now lands at
  the CLICKED slot: a rest under the slot SPLITS (the note takes the
  clicked position, the leftovers decompose back into rests); past
  the sequence tail the note appends at that position (measures may
  stay partial — imported partial measures render as-is); a note
  under the slot is selection's business and is never placed over;
  a duration wider than the room left clamps down to the largest
  base that fits. Nothing shifts, nothing auto-fills. Consequence:
  pickup/anacrusis measures ARE producible through placement (the
  leading rests are the click offset); the full-measure guard
  survives only as the epsilon room check on the append path.
- FR-3.2.4: Cursor navigation (P5.6 rework): left/right move the
  cursor by the ruler's logical tick (the visible cell grid — bar
  lines crossed in absolute slot space), up/down walk the tab's
  DISPLAY lines — one VISUAL line per press (landing on the note of
  that string if one exists, else a bare cursor — the cursor may sit
  on an empty cell) — clamping at the visual top/bottom line. The
  walk rides the RENDERED line order (courses high→low, the banjo
  drone last/bottom — the deriveStringLines display order), NOT the
  internal string index order, so it matches the eye on every preset
  (owner report that pinned this: "On a banjo track, when navigating,
  to get to the 5th string I have to go to the 1st string and press
  'up'. Going to the 4th string and pressing 'down' does nothing.
  That feels broken and is not intuitive since the 5th string is
  below the 4th string." — strings named by display line),
  ctrl/cmd+left/right jump to the previous/next note onset (across
  measures); shift held extends the selection range while walking.
  The old note-to-note arrow walk is replaced. PageUp/Down per line,
  Home/End to the track's ends (both cursor-routed, meanings
  unchanged).
  AMENDMENT (owner report, interaction-core lane — the selection
  FOLLOWS THE CURSOR): the owner: "when arrowing around I notice that
  if you cross an existing note that it transfers the active note
  selection to that note and leaves it there as you continue on your
  arrowing journey. I'm not sure that makes sense." The single-note
  selection now SYNCs to the cursor cell: landing on a note selects it
  (unchanged — the note under the cursor IS the selection while the
  cursor sits on it); stepping OFF onto an empty cell CLEARS it
  (nothing stranded on a passed note — arrow-walks never leave a
  selection hanging). The cursor still sits on empty cells (P5.6).
  BOUNDARY (recorded): shift+arrow extension keeps its range
  semantics (the range stands on bare landings — extension only
  happens on note landings), and a MULTI-selection (a set of >1 keys)
  is NOT cursor-synced (stepping onto empty staff leaves it standing;
  only the single-note follow rule changed). ctrl/cmd+click toggle,
  marquee, drag-move and paste are untouched. The canvas's plain cell
  click rides the same landing rule (FR-3.2.1's amendment: clicking
  is targeting).
  AMENDMENT (owner request, rests-selectable lane — "Also, make sure
  you can select a rest like any other note with the keyboard."):
  RESTS ARE SELECTABLE LIKE NOTES on every walk that can land on a
  rest's cell. The landing addresses a rest's ONSET column (where its
  glyph sits — the same onset-column honesty a note rides; the middle
  of a rest's span is a cell, not the rest) and is STRING-INDEPENDENT
  (a rest is not on a string — 03 — so the cell's string never
  decides; the string walk keeps a rest selected across its rows).
  A plain walk collapses ANY set to the landed rest (the selectOne
  posture rides rests like notes); shift+arrow extends the range
  THROUGH rests (the candidate list carries them); Home/End and
  PageUp/Down select a leading rest like any note. The ctrl/cmd+
  arrow JUMP keeps its note-onset semantics: a rest is NOT a note
  onset, so the jump skips rest cells (the recorded distinction:
  walks select rests, the jump never targets them). Mouse parity is
  unchanged (ctrl+click toggle, shift+click extend and the marquee
  already carried rests — the hit model hit-tests them). The
  post-edit postures on a selected rest ride the existing contracts:
  a fret digit does NOTHING (FR-3.2.1's amendment above), a duration
  edit follows the in-place gate like any note's (a rest's duration
  IS its notation — fits the available span: works, one undo entry;
  overflows: refused), delete removes the rest and absorbs the freed
  cells by timing (ONE undo entry).
- FR-3.2.5: **Chord stacks (owner directive, post-P3.6 — core
  requirement).** The mockup stacks simultaneous strings on one stem;
  the canvas must allow it: clicking a DIFFERENT string line inside an
  occupied slot adds a simultaneous string (chord member) at the run's
  onset; clicking a string the run already carries selects that member
  (never stacks a third). A run shares one start slot, one duration
  (changing any member's duration changes the run), and one stem/beam
  (FR-12.5.1 amendment). TEF round-trips stacks natively (03 Note
  amendment; the import groups same-position same-duration components
  with the clamp/overfull guards recorded there).
  AMENDMENT (owner report, interaction-core lane — FR-3.2.1's
  targeting amendment): the CLICK no longer stacks (clicking is
  targeting — the cursor lands on the cell). The stack entry rides
  the explicit menu paths: the measure menu's "Insert fret…" flyout
  over the occupied cell's free-string position stacks a member
  carrying the clicked fret (the member's fret is no longer dropped
  to the default); "Insert note at cursor…" stacks the same way at
  the cursor cell. Glyph clicks still SELECT the member they land on.
  - Entry audit note: audio playback is P4 (the transport is a slot);
    "played at the same time" in the owner review meant the ENTRY +
    notation capability, which this FR pins. In a MULTI-selection containing a rest the digit acts on the selection HEAD (a rest head refuses even when sounding notes ride the set — the gate and the action agree on the head; review round).

### F3.3 Editing operations (P1)

- FR-3.3.1: Insert/delete measure; copy/paste measure or selection; cut.
  Measure insert/delete are SONG-WIDE (P3.4 decision, notes §19c — the
  FR was silent on scope): every track gains/loses the measure, because
  the grid is the song's (TablEdit parity; the corpus measure-list
  invariant; the serializer's song-level measures-block contract —
  per-track ops could produce a document that fails export).
  AMENDMENT (owner review, post-P3.6 — onset model): deleting a NOTE
  removes its onset and NOTHING else — no rest appears and the
  right-hand notes keep their onsets (they never shift left); the
  neighbour's span re-derives from the spacing (it sustains across the
  freed cells), so the gap is absorbed by timing, not by a rest. Cut
  inherits the rule (copy + delete). Deleting a rest removes that
  onset the same way (the preceding note sustains across it — no
  left-pull). A chord member deletes cleanly (the stack loses that
  string); deleting a run's leader removes the leader and the members
  keep their shared onset.
  Measure-anchored document events (tempo/ts/key/chords) remap with
  the grid; delete drops events anchored at the deleted measure across
  ALL tracks (the pre-decision per-track delete could drop chord
  events on OTHER tracks' chord lines — confirmed data loss, fixed);
  emptied optional key/chord fields are REMOVED, not left as empty
  arrays (03 optional-shape precedent). Divergent hand-authored
  documents degrade gracefully (insert min-clamp appends at a short
  track's end; delete skips tracks that never held the measure).
- FR-3.3.2: Undo/redo (UR-1..3), keyboard shortcuts.
- FR-3.3.3: ~~Transpose selection by semitones (fret-aware, string-
  aware).~~ — **withdrawn in v0.27: no transpose in the product.** Tab is
  positional, not pitch-based: transposing a selection demands frets that
  may be unreachable or awkward, and offering a control that can produce
  unplayable output is worse than not offering it. Key signature remains
  song metadata (FR-3.1.2), display-only — see F12.

### F3.4 Rendering (P1)

- FR-3.4.1: Tab staff rendering: string lines, fret numbers, bar lines,
  measure numbers, system breaks at readable width. Separator/gutter
  conventions pinned in F12.7.
- FR-3.4.2: Noteheads distinguished for duration; dotted notes; ties.
  Stem/beam/tie notation rules pinned in F12.5. RESTS: the glyph
  family is ENGRAVED STANDARD SHAPES (crisp whole/half bars; the
  slanted lightning zigzag for the quarter; a SHORTER slanted body
  with diagonal hooks for eighth and finer — the v3 per-duration
  bodies), centered on the staff and owner-reviewed — the
  engraving-quality posture is LIFTED (see the F12.6.7 REST
  amendment and specs/screenshots/rest-glyph-redesign.png).
  **AMENDMENT (owner feedback lane — rest-glyph v2 round): three
  posture changes on the same family. (1) SCALE: the glyph metrics
  ride the staff/line-spacing unit — the renderer passes the layout's
  line spacing (SystemView's lineSpacing primitive, one unit == one
  staff space), closing the recorded unit wart (06 ledger (a)); the
  family is optically down-scaled against the real render geometry
  (quarter-family height 2.5 line spaces, bars and hooks
  proportionally, hooks sized to read at 1×). (2) ONSET ALIGNMENT: a
  rest rides its ONSET tick column — the column note stems ride
  (layoutTrack's note.x, the ruler's slot-start column) — not the
  covered span's centerX; a decomposition run places each element at
  its OWN consecutive onset so runs read left-to-right like notes;
  the glyph hit box follows the glyph (resolveCanvasTarget + the
  marquee mirror). (3) DURATION LEGIBILITY AT CANVAS SCALE: whole
  vs half vs quarter vs eighth+ must read UNMISTAKABLY at 1× — hook
  pitch exceeds the band thickness so stacked hooks stay separate
  strokes, and the hook arms/bars are sized for 1× presence; the
  owner's eye on the v2 artifact sheet (specs/screenshots/
  rest-glyph-redesign.png: before/after at 2.5× and 1× per duration
  - a 1× run-decomposition row) is the gate.**

  **AMENDMENT (owner clarification lane — rest-glyph v3 round): PER-
  DURATION BODIES. Owner verbatim: "on point 3... a whole note rest
  and a 1/8 note rest should have different symbols/glyphs to follow
  more standard notation." The v2 family gave eighth-and-finer the
  FULL quarter zigzag body with hooks stacked on top — at canvas
  scale quarter/eighth/sixteenth blurred into "the squiggle with
  ticks", and the family did not follow the engraved convention
  where each duration has its own body. The reshaped family:
  quarter keeps the FULL zigzag; eighth-and-finer ride a SHORTER
  slanted body — a single stroke at 0.5× the quarter's height
  (1.25u at the line-spacing unit), sharing the zigzag segment's
  stroke angle and band thickness (half-width 0.54u), clean square
  cut at the bottom terminal — with one hook chained at its top and
  2/3/4 hooks stacked for sixteenth/32nd/64th (v2 hook geometry,
  0.45u pitch / 0.12u cascade kept); whole/half bars unchanged. The
  glyph reads as "slant + hook", not "zigzag + hook". RECORDED
  REACHES (analytic top ink above centerY): v2 −1.82/−2.27/−2.72/
  −3.17u → v3 −1.20/−1.65/−2.10/−2.55u (8th/16th/32nd/64th); the
  default 6-line staff band (±2.5u) holds every stack except the
  64th (import-only vocabulary), which crosses the top line by
  ≈0.9px — recorded corner, not hidden. Unchanged: onset alignment
  (the note.x call site), unit = lineSpacing, the dot ride, triplet
  posture, the restsForWidth decomposition and the print path. The
  hit model is duration-agnostic (±GLYPH_HIT_HALF_PX on the onset
  column — interaction.ts + the marquee mirror); the new bodies do
  not shift it (the box hugs the column, not the ink). The v3
  comparison sheet (BEFORE = v2 glyphs, AFTER = reshaped; 2.5× per
  duration + dotted + triplet, a 1× strip and a 1× onset-aligned
  run-decomposition row) regenerates specs/screenshots/
  rest-glyph-redesign.png.**

  **AMENDMENT (owner feedback lane — rest-glyph v5 round): QUARTER
  RE-MATCH + FAMILY SCALE 0.7×. Owner verbatim: "ok, getting there.
  the rests all look correct except the 1/4 note rest. The others are
  acceptable (but still could be scaled down by about 30% of their
  current sizes). The quarter note rest doesn't look like the image I
  shared." Reference: specs/screenshots/symbol_quarter_note_rest.jpg,
  PIXEL-PROBED (row runs of the ink): top diagonal chord 0.18W (≈
  0.043H perpendicular); S-bend mass chord 0.56–0.64W at 0.21–0.45H;
  middle diagonal chord 0.20W; knob right edge 0.97W at 0.64H;
  crescent belly chord ≈0.5W at 0.72H; tail taper 0.30→0.03W over
  0.90–1.00H; curl span ≈0.34 of the height. DIFFERENCES worked from
  against v4: (1) v4's uniform 0.34u zigzag band carried ≈2.4× the
  reference's stroke proportion and NO thick-thin contrast; (2) v4
  lacked the reference's thick S-bend mass (0.33W chord vs 0.56–0.64W);
  (3) v4's vertex rendered a wave-crest (loose shared-tangent handles)
  instead of the reference's rounded corner; (4) v4's middle diagonal
  left the belly on a vertical tangent and ended in a square cap vs
  the reference's diagonal tangent + knob protrusion; (5) v4's crescent
  tail was a blunt 0.46u stub ending at 0.925H vs the reference's
  tapered flick (0.05–0.07H) reaching 0.995H. FIXES (REST_GLYPH_METRICS
  - the chain constants, single family-scale source): per-NODE band
    thickness profile on the band engine — the emitted chains' per-node
    `th` literals ARE the single record (thin 0.14u top diagonal →
    0.32u vertex → 0.56u mass → 0.16u middle diagonal + 0.16u joint;
    crescent 0.44u head/knob → 0.54u belly → 0.28u mid → 0.14u tail
    flick; reference multiples × familyScaleU); TIGHT vertex
    handles (0.35 of quarterHandleU) for the rounded corner; crescent
    spans chain nodes 0.46→1.44u reference (≈35% of the glyph
    height — 0.98u/2.79u, review round 2), belly left /
    opening right / tail flick bottom-right; handle tightening where the
    offset cubic's control pair collapsed at unit 16 (degeneracy scan
    UNCHANGED and honest: min control distance 0.72px ≥ 0.5). FAMILY
    SCALE: familyScaleU = 0.7 as ONE constant (every u-multiple =
    reference-space × 0.7): bars 0.84×0.252u, hook diagonal 1.785u, ball
    0.168u, pitch 0.434u, dot gap 0.126u. RE-RECORDED REACHES (sampled,
    unit 20): left ink −0.42u bars → −0.371u quarter →
    −0.362/−0.471/−0.579/−0.688u eighth/16th/32nd/64th; top ink −0.912u
    quarter / −1.111u hook family (≥1.3u margin inside the ±2.5u band —
    the v4 ≥0.9u margin GROWS at the smaller scale); quarter renders
    1.962u (≈39px) = 0.7 × 2.80u reference span, aspect 0.36 vs the
    reference's 0.34; hook taper edges 2.055/1.541u. 1× LEGIBILITY:
    hook rim gap shrinks 0.14u (2.8px) → 0.098u (1.96px): measured on
    the true 1× raster the white notch survives (centre-line white run
    4.8px halo-inclusive, west notch 9.6–11.9px) — hooks STILL READ
    SEPARATE at app scale, tighter than v4 but not merged; recorded as a
    corner (the owner asked for the scale; his eye decides). Hit model
    unchanged (duration-agnostic ±8px box: quarter ink half-width 7.4px
    now sits INSIDE it, hook left reach 13.8px still exceeds by design).
    e2e middle-line pins unaffected (bar ink 5.04px vs BAR_INK_PX 10;
    MIDDLE_TOLERANCE_PX 0.6 vs the bar edge sitting ON the line by
    construction); rest-count / owner-flow pins unaffected. The v5 sheet
    (per duration OWNER REFERENCE | BEFORE v4 | AFTER v5 at 2.5× AND 1×,
    the quarter iteration path r1–r4, a 1× hook-legibility strip, the 1×
    run-decomposition row and a bar-alignment row against a drawn middle
    line) lives at specs/screenshots/rest-glyph-redesign.png and
    supersedes the v4 recorded reaches above. RECORDED POSTURE (review
    round d3370d4): the sheet's OWNER-REFERENCE / BEFORE-v4 /
    iteration-path columns are a ONE-OFF historical capture (recipe in
    the review-round amendment below — not regenerable from this tree);
    the CURRENT-family columns are regenerable in-tree by
    tools/specs/render-rest-sheet.mjs.**

  **AMENDMENT (review round — d3370d4 fix round): RECORD TRUTH + SHEET
  REGENERABILITY + PIN HONESTY. Four closures, one commit:
  (1) THICKNESS RECORD SYNCED: the emitted chains' per-node `th`
  literals (QUARTER_ZIGZAG 0.14/0.32/0.56/0.16/0.16; QUARTER_CURL
  0.44/0.54/0.28/0.14 — reference multiples × familyScaleU) ARE the
  single thickness record; the REST_GLYPH_METRICS and chain docblocks
  and the v5 amendment above quote them instead of carrying their own
  literals (the docblocks' "vertex mass 0.24u / belly 0.40u / middle
  diagonal 0.15u / head 0.34u / belly 0.47u / flick 0.15u" and this
  amendment's former "0.26u vertex" were earlier-iteration folklore).
  (2) FLICK PIN BITES: the quarter silhouette pin in paths.test.ts now
  pins the tail flick WHERE IT LIVES — the bottom decile of the glyph
  height must carry the glyph's rightward reach (max x − minX > 0.9 ×
  width); the previous "some ink east of the anchor below the joint"
  was satisfied by the crescent head alone. Mutation-checked: deleting
  the flick (tip swung to (−0.2u, 1.44u), height preserved) reddens
  the flick pin on its own merits (ratio ≈0.5 vs the 0.9 bar); restored
  → green.
  (3) BAR PINS EXACT: whole/half bar x-edges pin the emitted roundPx
  grid values (roundPx(cx ± 0.42u) = 41.6 / 58.4 at unit 20) with
  toBe, replacing the toBeCloseTo(…, 6) over a float-subtraction
  difference.
  (4) SHEET REGENERABILITY RECORDED: the committed v5 sheet's
  OWNER-REFERENCE / BEFORE-v4 / iteration-path columns are a ONE-OFF
  historical capture — recipe: captured in-lane (HTML + chromium) from
  the v4 tree (82e5573) and the v5 tree (d3370d4) with the owner's
  reference JPGs; the capture tool was never committed, so those
  columns are NOT regenerable from this tree and stay as the owner's
  comparison gate. The CURRENT-family columns ARE regenerable in-tree:
  tools/specs/render-rest-sheet.mjs (npm run sheet:rest) bundles the
  shipped glyph sources through esbuild and captures with chromium —
  per-duration columns at 2.5×/1×, the 1× run-decomposition row (real
  restsForWidth onsets over the real 4/4 slot grid), the bar-alignment
  row (middleStringLineIndex, SystemView's single source) and the 1×
  hook-legibility strip (true 1× raster, nearest ×4) — into
  specs/screenshots/rest-glyph-current-family.png BESIDE the
  historical sheet (recorded decision: beside, not replacing — the
  historical sheet remains the owner's gate artifact). Earlier
  amendments' "the sheet regenerates …" wording is superseded by this
  record.**

- FR-3.4.3: Zoom (font/scale) without reflow bugs; print stylesheet (P3).

## F4. Notation techniques (P3)

- FR-4.1: Bends (up/down) with fraction magnitude in whole-tone units
  (TablEdit: “1/4 bend” = quarter-tone push); the release is a separate
  event glyph (down arrow + fraction) — a bend glyph never carries a
  return path (TablEdit parity, owner check P0.2; notes §11). Glyph
  vocabulary pinned in F12.6.
- FR-4.2: Slides (shift, leg-off), hammer-ons/pull-offs, tremolo bar.
  Glyphs pinned in F12.6 (arc + letter; slide line + head + letter).
- FR-4.3: Vibrato, harmonics (natural/artificial), palm-mute marker.
  Glyphs pinned in F12.6.
- FR-4.4: All of the above round-trip through TEF effects (see 04).
- FR-4.5 (P5.9 — 06 §P5.9, TablEdit parity pass): the technique set
  grows GHOST note, DEAD note, RINGING (let-ring) note, SLAP, TAPPING,
  TREMOLO (picking tremolo — distinct from the FR-4.2 tremolo bar),
  STACCATO and TIED notes, each with a renderer glyph (FR-12.6.7), a
  context-menu insert row (the Technique ▸ vocabulary for the effects;
  the tie rows sit beside it — a tie is a model construct, not an
  effect), and lossless TEF carry (every one found a native slot in
  the V3 effect vocabulary — ghost effect2=4/effect3=9, dead
  effect1=15/effect3=10, let-ring effect2=1/effect3=8, slap
  effect2=2, tap effect1=9, tremolo effect2=5 TremUpOrDown, staccato
  effect2=7 — so none needs the extras channel; values TablEdit's
  vocabulary lacks would ride the extras hex-exact per the §15/§18c
  pattern. **[§23 AMENDMENT (tef-format-notes, 2026-12-26 owner
  report): the native-slot mapping is V3-ONLY for the data[5] side —
  v2 Family B data[5] bytes are unattributed writer metadata, not
  effect slots (the old "v2/v3" claim was a v3 projection, retracted;
  the owner's TablEdit shows no ghost notes/let rings/slap). AMENDED
  by §23f (owner cross-check answer, same day): the v2 data[4] GESTURE
  byte attributes — {0x01 hammer-on, 0x02 pull-off, 0x03 slide,
  0x05 brush} ride Note.effect and re-encode v3-native on export (the
  v3 vocabulary has all four); a v2-imported document DOES carry
  techniques to render (the h/p/slide glyphs), and the unattributed
  remainder (data[5], non-gesture data[4], bit5) rides the extras
  carry hex-exact.]** TIED = a tie curve between two SAME-PITCH SAME-STRING notes
  (two notes, never a duration merge; the glyph is distinct from the
  slide's line+arrow); the second note of the pair carries the tie-stop
  flag; playback decision (recorded): the tied second note is NOT
  re-struck — silent attack, the first note's ring continues (the
  timeline suppresses the tie continuation's voice). RESTS become an
  EXPLICIT element: insert-rest at a cell (the measure menu), a notated
  element WITH a duration (capacity like a note; playback SILENT — no
  synth voice; TEF: the v3 vocabulary's native rest component 0x33,
  lossless; the v2 vocabulary has no rest construct — noted, nothing
  to carry). The click fills its span with a RUN of rests (greedy
  largest-first decomposition over whole…16th — every integer width,
  no unnotated residue; P5.9 review round). Glyph choices are
  owner-question-backed judgment calls (FR-12.6.7; OQ-2 lineage) — the
  owner's TablEdit cross-check is the
  pin path, the rest glyph flagged first. (The rest glyph's
  engraving-quality posture was LIFTED afterwards by the owner
  aesthetic lane — see the F12.6.7 REST amendment and
  specs/screenshots/rest-glyph-redesign.png.)
  **AMENDMENT (owner report — the insert-rest dense-song census lane):
  a cell INSIDE a note's span is NO LONGER a refusal — it is a
  TRUNCATION target.** The owner reported the row "appears to do
  nothing (it's always disabled)". The verified root cause (probe
  evidence): on a dense song EVERY clickable cell sits inside some
  note's span — the cell census of Ban-AngelineBaker-Bas.tef track 0
  (the owner's actual playing surface) through resolveCanvasTarget
  yields glyph 0 / cellFree 0 / cellCovered 2945 / other 95 (2945+95 =
  3040 = 38 measures × 16 slots × 5 strings; ZERO free cells) — so the
  old coverage gate (disabled = coveringIndex !== null, title "The cell
  sits inside a note — rests cannot split one") made the row dead
  EVERYWHERE except empty measures. The gate was not misfiring; the
  semantics were too narrow for real songs. AMENDED semantics: insert-
  rest at a COVERED cell TRUNCATES the covering note RUN (all chord
  members sharing its onset) at the clicked onset — an explicit
  duration edit under the in-place duration contract — then inserts
  the rest at the clicked onset occupying the freed span [k, next
  onset or measure end) via the restsForWidth decomposition (the run
  decomposer). If the truncation width (k - onset) is not representable
  as a single duration, the note truncates to the largest representable
  <= it and the residue [trunc, k) stays a BARE hole (owner rule: holes
  render bare, never auto-rests); the rest still starts AT the clicked
  cell. Insert-rest at a FREE cell is unchanged. The old "rests cannot
  split one" title is SUPERSEDED — a rest now DOES split a note, by
  truncation, explicitly and undoably. Truncate + rest insert are ONE
  undoable command (the composeCommands posture); undo restores the
  covering note's duration byte-exact. The row ENABLES whenever the
  operation is possible (free OR truncatable) and states its refusals
  (a rest already sits at the cell — no rest-on-rest; a note starts at
  the cell — the truncation width would be zero; no room after it)
  per FR-12.8.2; the gate and the store action read ONE planner
  (planRestInsertion), so neither enables what the other refuses.

  **AMENDMENT (owner semantics report — rest insertion rides the
  covering-run truncation logic like notes):** covering-run truncation
  applies to EVERY element kind — a rest no longer refuses a
  rest-covered cell. The owner, verbatim: "one more fix, the way rests
  are applied seems like they follow a much earlier version of our cell
  processing. If I add a whole rest at the first beat of a 4/4 measure
  then I cannot add another rest within that measure. If we follow the
  notes logic then I should be able to add a rest anywhere else and it
  would recalculate the rest length (and need to adjust the image)
  based on the music as written." The pre-fix posture refused
  ('rest-at-cell') ANY cell inside a rest's span — the cover the notes
  lane had already learned to TRUNCATE (the dense-song census
  amendment above). AMENDED semantics: a covering REST at a cell k
  (k past its onset) truncates exactly like a covering note — the same
  truncation math (largestRepresentableUnder(k - onset); the residue
  [onset + truncWidth, k) stays a BARE hole when the width is
  unrepresentable) — then the new rest run fills [k, nextOnset /
  measure end) via restsForWidth, in ONE undoable command (the
  composeCommands posture; undo restores the truncated rest's duration
  byte-exact). A rest's run member set is ITSELF (rests never stack),
  so the truncated rest is ONE element — a rest inside a rest RUN
  truncates the run's covering member like any other. k == the
  covering rest's onset keeps the 'occupied-onset' refusal (zero-width
  truncation — the FR-12.8.2 title stands). The 'rest-at-cell' refusal
  is DEAD (superseded by truncation); the gate (restInsertBlockFor)
  and the row enablement read the SAME planner, so they agree with the
  new action by construction — the gate/action drift class stays
  closed. The no-room / unrepresentable-span refusals stand. The IMAGE
  adjusts automatically: the truncated rest re-renders at its
  recomputed duration (whole → half glyph etc.) — the glyph is
  duration-driven, no render-lane change. The SYMMETRY (recorded):
  covering-run truncation applies to every element kind — a rest
  inserted inside a covering NOTE's span truncates the note (unchanged,
  586d93f); a rest inserted inside a covering REST's span truncates
  the rest (this amendment).

## F5. Multi-track (P3)

- FR-5.1: Add/remove/rename tracks; solo/mute (mute = visual only in P3).
- FR-5.2: Per-track instrument & tuning; copy track.

## F6. Playback & audio (P4 — stretch)

- FR-6.1: MIDI-based playback via WebAudio/MIDI synth; tempo map respected;
  playback uses each track's tuning (fretted instruments).
- FR-6.2: Click/metronome; loop selection.
- FR-6.3: Note-name tooltips optional.

## F7. PWA & UX polish (P2–P3)

- FR-7.1: Installable; offline boot; "updated" toast on new version (P2).
- FR-7.2: Responsive layout: usable on phone (touch editing via on-screen
  fret pad) and desktop (P3). The P3.6 decisions (recorded — the FR
  pinned no breakpoint or pad spec): the phone-width reflow gates at
  700px (judgment call — between phone and tablet-portrait widths);
  the header wraps (identity row + document-actions row), the
  toolbar/statusbar wrap with touch targets getting their height back,
  the sidebar becomes a summoned drawer over the canvas (the store's
  visibility IS the drawer state; backdrop-tap dismiss). The touch
  fret pad (the 05 Q1 prototype): bottom-docked (thumb zone), two
  static rows of 13 buttons (frets 0–12 — prototype cap; the model is
  unbounded), 44×44 CSS px targets (the Apple HIG floor; seven 48px
  buttons do not fit 390px — recorded), NO scroll (scroll + mis-taps
  is how notes land on the wrong fret); the STRING comes from the
  canvas tap (the existing place/select flow), the pad edits the
  selection's FRET — one gesture per concern; disabled without a
  selection, the header names the target. Sub-364px the rows WRAP
  instead of overflowing (the 320px escape hatch — targets stay at
  the 44px floor; pinned by e2e). The 05 Q1 pass bar ("5 users place
  10 notes error-free") is WAIVED by the owner at the P3 gate on the
  committed prototype evidence (06 Responsive exit box — gate-process
  step 4 exception, 2026-12-21). Print stylesheet (FR-3.4.3 + the
  FR-12.1.2 Print slot): the header Print action is live
  (window.print()); the print render path re-lays the track at A4
  content width and renders EACH SYSTEM as its own page-break-avoid
  SVG block (per-system page breaks, not the browser's cut-wherever
  pagination); the palette is forced light (paper is white —
  @media print forces :root color-scheme light; the dark root's
  margin-ring artifact is pinned by a computed-style probe); @page
  margin 12.7mm.
  AMENDMENT (print-letter lane — owner spec, quotes verbatim): the
  paper is "US Letter stock" — "up to 4 scaled measures on a
  horizontal line on portrait mode of US Letter with 0.5\" margins...
  let's stick with portrait mode since that is by far the most common
  way to print music." The A4 wording above is superseded BY DESIGN
  (the P5.8 pagination record lives in 06): the PRINT_PAGE_*
  constants are Letter portrait (215.9 × 279.4mm), the 12.7mm margin
  stands (the owner's 0.5"), and the content width derives from them
  (190.5mm ≈ 720px at 96dpi — +22px over the A4 content, the
  solver's budget head). The print unit is solved ADAPTIVELY
  (solvePrintLayoutUnit, render/printPagination.ts): N = the largest
  of [4,3,2] measures per line whose solved slot width fits the
  document's WORST-CASE measure window AND keeps the text font
  viable; 4/4 on Letter portrait lands on 4 (slot ≈ 12.83px after
  the reservation fold — 12.94px pre-fold), a 6/4
  document lands on 3 (its worst window would solve under the
  legibility bound — recorded behaviour). FONT DECOUPLING with a
  floor (owner, verbatim: "at least 8pt I'd think (the distance
  between lines and notes will scale at a higher rate than the font
  sizes I suspect)"): the layout UNIT (slot width, line spacing,
  measure width) shrinks with the solve — the owner expects and
  accepts the asymmetry — while the TEXT font (fret digits,
  chord/text glyphs, measure numbers) clamps to a floor of 8pt
  paper = 8 ÷ (0.75 × PRINT_SCALE) = 13.33 layout px — a single
  derived constant (PRINT_TEXT_FONT_FLOOR_PX), never a magic
  number. AMENDMENT (print-floor literal — the owner's 8pt floor is
  a SPEC, not a preference): the floor holds LITERALLY on BOTH print
  paths (browser print's @media print text pt AND the PDF writer's
  placed pt). The song-end double-bar reservation
  (SONG_END_DOUBLE_BAR_EXTENT_PX — P1 review item 1's anti-clipping
  reservation, posture intact) is FOLDED INTO THE SOLVER'S BUDGET:
  the print path's maxSystemWidthPx arrives at layoutTrack reduced by
  the extent, so the document width (system width + reservation)
  renders at the content width exactly and the stylesheet's
  max-width cap never binds on the print path. Pre-fold, the
  reservation pushed the natural width to 725.6px on EVERY path
  (against the 720px cap) and the browser-print floor landed
  ≈7.94pt; the floor chain (13.33px × 0.8 × 0.75 = 8pt) now survives
  to paper on both paths. Pinned: the seed's cap-non-binding +
  floor-pt pins (render/printPagination.test.ts). Rest/notehead glyph SHAPES keep scaling with the staff
  unit (engraving convention: rests scale with staff size — the
  floor is TEXT only). Label collision posture (CHOSEN + recorded):
  labels stay centered on their ticks; a label whose estimated ink
  exceeds its slot condenses via textLength ("engravers condense"),
  with one slot of relief per side when BOTH adjacent ticks are
  empty; any occupied neighbour bounds the ink to the slot itself
  (pairwise touching — zero overlap worst case). The screen path
  passes no font override, so screen geometry is pixel-identical
  (the decoupling is print-only). Header/footer bands, the system
  gutter and the planner's structure are unchanged; the shorter
  sheet simply packs more pages (the planner reads the constants —
  no paper assumption of its own). The legibility artifact (seed +
  dense song; gated PDF_EXPORT_ARTIFACTS=1) renders to
  specs/screenshots/print-letter-4up.png for the owner's eyeball.
  AMENDMENT (print readability floor — owner report, verbatim: "needs
  more vertical padding/separation of the notes to make them readable
  when printed out."): the 4-per-line solve shrank the staff spacing
  to ~11.45px (unit scale 20 × 12.83/22.4) — ~2.45px of clear ink
  between stacked fret-digit cap-heights, cramped on paper. The print
  line spacing is now max(unit-scaled spacing,
  PRINT_MIN_LINE_SPACING_PX), with PRINT_MIN_LINE_SPACING_PX =
  CAP_HEIGHT_RATIO (0.72) × PRINT_TEXT_FONT_FLOOR_PX (12.5) +
  PRINT_LINE_SPACING_MARGIN_PX (4) = 13.0 layout px. DERIVATION:
  digits render dominant-baseline:central on their string line, so
  the clear ink gap between two stacked digits is spacing − cap
  height; the cap at the floor font is ~9.0px and the 4px margin is
  the ONE judgment number (clearance pin: ≥ 3px of stacked-digit ink
  at print, actual 4.0). The floor DECOUPLES print staff height from
  the slot scale: the owner's 4-measures-per-line WIDTH target is
  untouched — the vertical budget is the lever. The screen path is
  untouched (the floor is print-only; screen spacing stays the base
  20px, pixel-identical). CONSEQUENCE (measured, recorded): system
  heights grow ~5% (a 6-string system: 123.42 → 129.60 rendered px)
  and the pagination planner's capacity math adapts by itself — on
  the seed, the dense sample, a 40-measure and a 120-measure song
  the systems-per-page and page counts are UNCHANGED (6 per page for
  6-string systems; a 7th system needs 144.7px against 56.8px of
  page headroom — it fits neither before nor after). The trade bites
  where the system height crosses the 6→5 quantization boundary
  (139.07 rendered px): a song whose every system carries a text
  line (140.8px) packs 5 per page instead of 6 — a 120-measure song
  goes 5 → 6 pages (+20%). Taller systems → more pages on long songs
  is the recorded price of paper readability. CAP_HEIGHT_RATIO moved
  to core/layout/metrics.ts (single source — the knockout-coverage
  pin and this floor's derivation share it; SystemView re-exports).
- FR-7.3: Dark/light theme (P3). Landed P3.6 — dark/light ONLY (the
  FR pins no system-preference tier; none ships): every chrome color
  routes through a CSS custom property (the dark values are the
  pre-theme chrome, pixel-sampled against the P1 captures; the
  [data-theme='light'] overrides use the mockup's light palette —
  its colors are recorded placeholders, the FR pins none) + the
  renderer palette (LIGHT_PALETTE; the score follows the theme).
  Persistence + the boot-adoption rule: 03 Account.settings / 02
  §Backend (signed-in sessions persist server-side; the device-local
  choice is the anonymous posture + the pre-server fallback + the
  pre-paint no-flash key).
- FR-7.4: Keyboard shortcut help overlay (P2).

## F8. Instruments & notation presets (P1 fretted / P3 mixed-instrument)

### F8.1 Instrument registry (P1: fretted set)

- FR-8.1.1: v1 minimum instruments: **guitar, bass guitar, mandolin,
  banjo**. (Piano/keyboard instruments removed from scope in v0.11 — see
  F8.3.) Registry-driven: each instrument provides tuning presets,
  string/course layout, and renderer mapping (02/03).
- FR-8.1.2: Tuning presets per instrument — **pinned strings** (semitone
  tables live in the registry, 03 `Tuning`; P1.2):
  - guitar: Standard E (E A D G B E), Drop D (D A D G B E), half-step
    down (Eb Ab Db Gb Bb Eb), DADGAD (D A D G A D), Open G (D G D G B D).
  - bass: 4-string Standard (E A D G), 5-string Standard (+low B:
    B E A D G), 6-string Standard (+high C: B E A D G C).
  - mandolin: Standard GDAE (G D A E, 4 courses — each course pairs two
    strings, unison or octave); "octave variants" = octave-paired
    courses.
  - banjo: 5-string **Open G (`gDGBD`)** — the corpus-standard tuning:
    ANALYSIS.md records `gDGBD` under the "Open G" label (Ban-
    AmazingGrace "Tuning: Open G gDGBD"; unclouded_day /
    leaning_on_the_everlasting_arms "Banjo Open G"; Arkansas Traveler
    "banjo (open G)"). The former "5-string GDAE w/ drone" wording is
    struck — no corpus sample supports it. **GDAE variant**: WhenTheRoll's
    banjo track is annotated "in GDAE" — a per-file annotation, not a
    corpus-wide label; the variant's exact pitches are pinned in
    `tef-format-notes.md` during P0.2 (WhenTheRoll decode), the same gate
    as the banjo drone-index mapping (03). The registry keys on
    pitch-strings, not labels. 4-string banjo: in scope (01) but no
    corpus sample — its entry ships once a pitch-string is confirmed
    (TablEdit documentation or owner knowledge — there is no corpus
    file to decode; recorded in `tef-format-notes.md` during P0.2,
    like the other pins), or via the custom-tuning editor (FR-8.1.3).
    The 4-string entry is **not required for the P1 demo bar / `v0.1.0`
    tag** (owner-confirmed, round 13): the GDAE-variant carve-out alone
    satisfies it (06 P1 exit); the entry ships when confirmed, never
    gating the phase.
    AMENDMENT (P5.14, 06): the registry grows beyond the v1 minimum set —
    **ukulele** (Standard GCEA reentrant gCEA + Low G linear), **fiddle**
    (violin; Standard GDAE — the one tuning P5.14 pins; no invented
    second preset), **12-string guitar** (course-ordered: six consecutive
    course pairs on the standard E A D G B E pitches — "Standard
    (Octave Pairs)" default + "Standard (Unison Top Courses)"
    Rickenbacker-convention variant; the mandolin/banjo course-order pin
    and the consecutive-pairing layout re-derivation apply unchanged).
    The bass 4/5-string and the mandolin octave-variant presets the 06
    P5.14 line names already shipped with the v1 set (pinned above).
    Reentrant tunings are the documented exception to the low→high
    string-order convention (03 `Tuning` amendment).
    AMENDMENT (roster lane, owner decision — 06 ledger): the built-in
    roster swaps — **dobro** IN, **12-string guitar** OUT. Owner
    quote (verbatim): "Should we add the dobro as a standard
    instrument and drop the 12-string guitar from that list?" — YES to
    both (agent analysis endorsed), with preservation. DOBRO: six
    single strings (no courses — slide/tone-bar or finger style),
    presets "Open G (DGDGBD)" (DEFAULT: D2 G2 D3 G3 B3 D4 — the
    guitar Open G's pitch family; the registry keys on pitch-strings,
    not labels) and "Open D (DADF#AD)" (D2 A2 D3 F#3 A3 D4 — the
    guitar DADGAD octave placements with G3 → F#3); the octave
    convention reads guitar.ts/banjo.ts (the D-centric tunings take
    guitar's register — 6th string D2, 1st string D4). The playback
    profile carries the resonator character (bright/metallic
    excitation, short-ish ring, cone body peak — 06 ledger). The
    12-string's removal carries a preservation pointer: its two
    real-world tunings ("Standard (Octave Pairs)" + "Standard
    (Unison Top Courses)", exact octave placements) live on as
    custom-reproduction recipes in the 06 ledger (Manage Instruments
    → add custom instrument) — nothing is lost. SAVED-SONG
    DEGRADATION (recorded): a track referencing the retired
    `twelve-string` id keeps rendering from its CAPTURED tuning (the
    registry is never consulted for rendering/playback), plays on the
    generic profile (instrumentProfiles' unknown-id fallback), its
    tuning dropdown shows "Custom (imported)", and the sidebar
    instrument select shows a disabled "<id> (unavailable)" fallback
    row instead of a blank bind.
- FR-8.1.3: Custom tuning editor (per-string semitone values) for any
  fretted instrument.
  AMENDMENT (owner review, post-P3.6): the editor SHIPPED — the
  sidebar tuning select carries a "Custom… (edit tuning)" entry
  opening a per-string MIDI-note editor (string-count control up to
  MAX_TUNING_STRINGS; validation via the custom-tuning contract);
  applying rides the same migration gate as preset changes. The
  dropdown order is presets → saved tunings → Custom… (edit tuning)
  LAST (owner review). SAVED TUNINGS: the editor carries an optional
  "save as preset" name; saved tunings live in an app-level
  device-local library (customTuningsStore, localStorage) so they
  reappear in the dropdown for future songs and additional tracks.
  Named banjo scordaturas (Drop-C, Double-C, Triple-C, …) enter
  through the editor until the owner confirms one-click preset
  values for banjo.ts.
- FR-8.1.4: Capo support (fretted) — phase split: the storage/display
  convention (absolute vs as-written fret numbers) is settled by the
  approved Q4 process (TablEdit parity check, P0.2f — 06); storage +
  entry ship in P1 and the FR is in the P1 demo bar (06 P1 exit:
  "Every P1-level FR in 05 F3.1–3.4 and F8.1–8.2 demoable in a recorded
  walkthrough" — FR-8.1.4 is in that set, so capo must demo as settable,
  stored, and rendered per the settled convention);
  UX finalization landed in P3.6 (recorded): the storage/display
  convention settled at P0.2f — fret numbers stay AS WRITTEN, the
  capo is an ANNOTATION field on the track, TablEdit annotates it at
  measure 1 ('c2' above the string tunings). The P3.6 UX: a per-track
  stepper (FR-12.3.2 — capo is a selected-track property) with the
  recorded judgment bounds (range 1..24 — 24 covers real fretboards,
  no FR pins a bound; unset shows '—'; Clear is the removal path;
  decrease disabled at 1); the UI bounds its stepper, the MODEL stays
  unbounded so imported capos survive. Storage: null clears — the key
  is REMOVED (the 03 optional-shape precedent, "import writes absent,
  not empty"); the non-negative-integer guard is a named refusal;
  undo restores the whole previous instrument ref (the capo lives
  inside it). Render: 'Capo N' as the measure-1 annotation in the
  header column above the top string line (0/null = no annotation —
  TEF's field convention); the read-only learn view renders the
  convention too. P1.6 note entry does not depend on the UX polish.

### F8.2 Courses & special strings (P1)

AMENDMENT (owner review, post-P3.6): a "Manage Instruments…" button
under Add track opens an inventory dialog (every registered
instrument + its tuning presets, string counts and default marker) —
the surface planned custom-instrument creation (name + strings +
tunings, device-local like the custom-tuning library) will live on;
custom tunings per track remain available today in the tuning
dropdown.
AMENDMENT (P5.15, 06): the planned custom-instrument creation SHIPPED
— the inventory dialog lists built-ins (read-only; the registry
deep-freezes them) AND custom instruments (device-local
localStorage, the customTuningsStore pattern): add (name + string
count + per-string tunings via the shared tuning-strings editor),
edit, delete (confirm step). Custom instruments ride the instrument
registry, so the Add-track list and the instrument dropdowns follow
automatically. RECORDED DECISIONS: tracks CAPTURE their tuning at
add time (buildInstrumentRef copies it) — the manager edits the
PRESET DEFINITION only, existing tracks never change; deleting a
custom instrument in use is allowed (the tracks keep their captured
tuning, the registry entry goes); duplicate names (case-insensitive,
vs built-ins and other customs) are refused.
AMENDMENT (owner report lane — the Manage Instruments trim): the
owner's popup is space-constrained and the Custom section was broken
at it (verbatim): "The manage instruments's 'Custom' section needs
work as it's got a top line over the edit/delete buttons, but those
buttons cover the majority of the width of the pop-up. Also, it'd be
easier if the built in were trimmed down in white space and
information since you can't edit/create tunings from this screen
(other than editing the default on a custom instrument). It's just a
lot of information that really isn't needed in this window that's
already constrained in space." DIALOG CONTENT BUDGET, recorded:
BUILT-INS ARE INFORMATIONAL HERE — ONE compact line per instrument
(name + the default tuning's string count); the preset family
(preset names, per-preset counts, the default marker) is dropped from
this window because nothing in it can act on a preset (Add-track
owns preset choice and pre-selects the default there). CUSTOM ROWS
ARE THE ACTIONABLE SURFACE: name + tuning string count (kept — that
is what the edit form edits) + a compact edit/delete cluster inline-
RIGHT of the name; the pre-fix markup reused the sidebar's STACKED
action row (width:100% + border-top) whose rule drew OVER the buttons
while space-between spread the pair across most of the card — the
section divider never crosses interactive content. Every capability
kept: add/edit/delete custom (confirm step), the default marker's
meaning (Add-track pre-select), Close. PINS: the inventory pin
asserts the trimmed contract (name + string count; no preset names;
no default marker); a geometry pin at 1280×620 proves the custom row
(cluster under half the card width, inline right, buttons side by
side ≤32px, the section rule above the row, the cluster carries no
border-top, no .track-row-actions reuse). EVIDENCE:
screenshots/instrument-dialog-before.png (the defect) and
instrument-dialog-trim.png (the fix), both 1280×620, viewed.

- FR-8.2.1: Mandolin/banjo: strings grouped into **courses** for display and
  entry; course-wide edit option (default on) edits both strings of a course
  (03 Q4).
- FR-8.2.2: Banjo drone string (5th string) is **rendered as a normal
  string line** — distinct rendering withdrawn in v0.27; the drone is the
  5th string, and its distinct nature is a data property (excluded from
  course grouping, TEF mapping), not a staff treatment.
  AMENDMENT (owner review, post-P3.6): string LISTINGS read in layout
  order — the drone rides beside the LOW D, left to right: g D G B D
  (core helper `layoutStringOrder`; the sidebar Strings row and the
  chord-library "Diagrammed for" label follow it). Chord diagrams keep
  the drone omitted (4 columns D G B D) per the earlier owner rule.

### F8.3 Piano — REMOVED from scope (v0.11)

Piano/keyboard instrument support is out of scope (01 out of scope;
uncommon for tab apps). The keyboard-instrument extension point remains
reserved in the architecture (02/03); if piano is ever revisited, the
grand-staff/two-Voice design (03 Q3) is the reference. Imported piano
tracks are preserved via the extras bag (04 IR-2), not rendered.

### F8.4 Mixed-instrument songs (P3, with F5)

- FR-8.4.1: A song MAY contain tracks of different instruments
  (e.g., guitar + mandolin + banjo), per TablEdit's multi-instrument model.
- FR-8.4.2: Per-track instrument change after song creation (with tuning
  migration prompts).

## F9. Server extras (P4)

(Accounts, sync, sharing, and password reset are specified in F1/F10 —
reset is FR-1.1.6, P2; this section covers the remaining server-side
features.)

- FR-9.1: Optional passkey/WebAuthn login as second factor or replacement
  for password.
- FR-9.2: Admin/ops tooling: user lookup, account deletion support, DB
  backup/restore runbook (NFR-1).

## F10. Sharing & read-only learning (P3)

Owners share songs **read-only**; viewers need no account for public
grants — user grants require the grantee's session (FR-10.2.5) — so
tabs can be used to learn to play. Two grant types: **public**
(anyone with the link) and **specific users**.

### F10.1 Sharing management (owner side)

- FR-10.1.1: Make a song public or private (per-song toggle).
- FR-10.1.2: Share a song with a specific user **by username**
  (recipient must be an existing account, else `user_not_found` — 02
  error contract; grants cascade-delete if the recipient deletes their
  account — 03 Share/SR-5); list existing grants; revoke any grant.
  (Resolves Q5.)
- FR-10.1.3: `.tef` download is **enabled by default for every song**; the
  owner can disable it per song or account-wide (account settings).
  **Server-enforced** (02 contract): the per-song toggle sets/clears the
  `allowDownload` override on all of the song's current grants (03
  Share; API via the share endpoints); the effective permission
  (override else account default) gates the viewer download endpoint —
  disabled → 403 `download_disabled` (02 error contract). The owner's
  own downloads (FR-2.2.1) are never gated. (Resolves Q7.)
- FR-10.1.4: Sharing UI shows current grants (public badge + user list).
- FR-10.1.5: Share URL pattern: `https://<host>/@<username>/<song-slug>`
  — username identifies the owner, slug the song. Public songs are
  **link-only** for now (Q6 resolved); a browsable listing is a possible
  future addition, not committed.

### F10.2 Read-only learn view (viewer side)

- FR-10.2.1: A viewer (anonymous or logged-in) opens a public song — or
  one shared with them — and sees the rendered tab: no editing chrome,
  no save affordances.
- FR-10.2.2: Navigation (scroll/zoom, measure paging) works read-only;
  playback joins when F6 lands (P4) so learners can hear the part.
- FR-10.2.3: `.tef` download available per FR-10.1.3 — served by
  `GET /api/public/@{username}/{songSlug}/tef` (server-serialized, 02);
  the learn view hides the affordance when disabled (the learn response
  carries the effective `allowDownload` flag); a direct fetch when
  disabled → 403 `download_disabled` (02 error contract).
- FR-10.2.4: The learn view reflects the latest server version on next
  load (no push requirement in v1).
- FR-10.2.5: Access control for the learn view (02 §Backend): public
  songs are open to anyone with the link; user-granted songs require the
  session of a granted account — anyone else (including anonymous
  visitors) gets 404 `song_not_found`, so a user-granted song's existence
  is not leaked. v1 access to user-granted songs is URL-only: they never
  appear in the recipient's song list (`GET /api/songs`); a "shared with
  me" listing is a possible future addition, not committed.

### F10.3 Discovery (future, not committed)

- FR-10.3.1: v1 scope is **link-only** public URLs (Q6 resolved). A
  browsable/searchable listing of public songs is a possible future
  addition (v2 backlog, 06).

## F11. Chords (lands in Phase 3; required for v1.0)

Chord support is in v1 (lyrics and drums are v2 — see 06 backlog).

- FR-11.1: Chord symbols (e.g. Am, F#m7, C/E) placed at beat positions
  above the tab lines/staff (v1 renders tab, not standard notation — 01);
  available on any instrument track. Centering over the beat pinned in
  F12.7.3.
- FR-11.2: Chord diagram rendering from a built-in library of common open
  and barre shapes; custom/user diagrams are a later addition.
  AMENDMENT (P5.16, 06): the later addition SHIPPED — the Chord
  Manager (entry: the chord dialog's "Manage chords…" row; the library
  appbar was NOT chosen — the chord dialog is where the library is
  consumed) lists/searches the library; built-in presets stay
  read-only (edits/deletes not offered). CUSTOM chords (device-local
  localStorage, the custom-stores pattern — local only, no sync)
  carry a name + fret diagram authored against the standard guitar
  box (the library's voicing reference); surfaces re-voice them per
  the selected track's tuning through the existing tuning-aware
  machinery. The chord dialog's palette AND the sidebar library
  consume the MERGED library (built-ins + custom). RECORDED DECISIONS:
  name collisions — CUSTOM WINS (the custom shape replaces the
  built-in in place; a suffix variant was rejected because
  "Am (custom)" is not an insertable symbol); custom names must be
  valid chord symbols (the palette inserts them AS symbols) and
  duplicates among customs are refused (case-sensitive — chord names
  are case-meaningful).
  AMENDMENT (chord form visual neck — owner request, the manager's
  add/edit form): owner quote (verbatim): "Chord editor ... should
  work visually via clicking on strings at frets offset from the nut
  rather than via the current dropdowns. That would be much more
  intuitive. Just make sure to sort out how to switch from muted to
  open strings along with fretted notes (maybe doubleclick or
  shift+click?)". AGENT RULING (approved gesture set; the owner's
  "maybe doubleclick or shift+click?" honoured in FULL — both
  gestures ship): the six per-string fret <select> dropdowns and
  their vocabulary are RETIRED; the form's fret input becomes a
  VISUAL NECK surface riding the SAME diagram family as the preview
  glyph (ChordDiagramGlyph / core/chords/diagram.ts metrics —
  vertical strings, horizontal fret lines, dots, X/O caps above the
  nut; the family's metrics render at a 3× editor scale, a recorded
  judgment call: 12px cells are sidebar-sized, ~36px cells are
  clickable, proportions ride the family; the preview glyph stays
  natural size — one visual language, two canvases). GESTURES:
  (1) CLICK a neck cell (string s × the fret space between fret
  lines k-1/k, the cell representing fret k) → frets[s] = k;
  (2) CLICK the cap marker for a string → toggle muted (X) ⇄ open
  (O); (3) DOUBLE-CLICK or SHIFT+CLICK a fretted dot → open
  (release). HIT MAPPING: region floor, not round, riding the drawn
  origin — the canvas cell-path house rule (05 F12.4 amendment):
  the row floor is (y - gridTopY)/fretHeight (a click in a cell's
  upper half stays on that cell's fret) and the column region is
  centred on the drawn string line ([line - spacing/2, line +
  spacing/2)); both floors CLAMP into the surface (the "clamped into
  the measure" rule). "On the dot" = within the dot radius + a
  recorded slop; the decorative strokes are pointer-inert so a click
  aimed at a cell centre never lands on a string line first. The
  second click of a double-click is suppressed (event.detail >= 2)
  so the cap/cell gestures do not double-fire under the dblclick
  gesture, and release rides DOT targets only (structurally).
  REACHABILITY (pinned): muted→fretted (neck cell), muted→open
  (cap), open→fretted (neck cell), open→muted (cap), fretted→open
  (dot release), fretted→fretted' (neck cell), fretted→muted in TWO
  STEPS (release the dot, then toggle the cap — a fretted string
  carries NO cap marker, the glyph family's own rule, so its cap
  zone is inert; the form's help note documents the two-step path).
  KEYBOARD LADDER (the dropdowns' semantics without the dropdowns):
  ONE slider stop per string below the neck (the SVG is aria-hidden;
  the six stops carry the assistive-tech semantics — one source of
  truth; Tab reaches them in string order); ArrowUp/ArrowDown walk
  [muted, open, 1..CUSTOM_CHORD_MAX_FRET] LIVE (set on arrow, no
  commit key); the walk CLAMPS at both ends (NO wrap — recorded);
  the stop's aria-label states string + current state ("String E —
  fret 2"). DISPLAY RANGE: frets 1..max(4, maxUsed + 1) clamped to
  CUSTOM_CHORD_MAX_FRET (the neck's OWN headroom invention — the
  glyph's window is max(BASE, maxUsed) with no headroom row and no
  store clamp; review round afdd9b8 honesty correction — one row
  above the highest used fret); the cap zone renders above the nut
  line. APG sliders also promise Home/End/PageUp/PageDown — omitted
  by ruling (arrows-only, live); recorded so the omission is a
  decision, not an oversight. PINS: unit (src/app/components/chordNeck.test.ts — the pure
  module chordNeck.ts carries geometry, hit mapping, ladder, gesture
  dispatch and the reachability matrix: cell-k→fret-k, upper-half
  clicks, column boundaries, cap zone, dot radius+slop, edge clamps,
  ladder clamp both ends, matrix↔functions cross-check, client→
  geometry conversion) + e2e (tests/e2e/chord-manager.spec.ts — neck
  click sets the fret with the preview glyph following, cap toggle
  both directions, dot double-click AND shift+click release, the
  keyboard ladder on two strings incl. the bound walk growing the
  window, submit carrying the frets through the store on the edit
  round-trip, and the re-pinned nudge: the old `selectOption('2')`
  pin became a neck cell click) + screenshots
  (specs/screenshots/chord-neck-before/after.png, viewed +
  committed).
  AMENDMENT (chord dialogs instrument-aware — owner report, 06 P5
  lane): owner report (verbatim): "the insert chords dialog isn't
  tied to a specific instrument and should be. I have a guitar and
  banjo track in one of my songs and when I go to the chord manager
  it always shows the guitar chords, but the chord library in the
  sidebar it is instrument aware." LANDED: the ChordDialog palette +
  library preview and the ChordManagerDialog list + form preview
  re-voice every shape — built-ins AND customs (the merged library
  rides the identical path; custom-wins name collisions unchanged) —
  through the SIDEBAR's derivation (the F12 tuning-aware amendment's
  machinery: core/chords/library.ts `diagramTuningForInstrument` +
  `deriveShapeForTuning`; the sidebar stays the untouched reference
  implementation). SOURCE OF TRUTH (FR-12.3.2): the editor's SELECTED
  track — the track the chord rides / gets placed on
  (insertChordAt places on the selected track) — its live-editable
  tuning; the dialogs read it from the editor store (the manager never
  opens standalone — its only render site is inside the chord dialog,
  so both read the same selector; no standalone fallback posture
  exists to pin). AUTHORING-BOX DECISION (recorded) — [SUPERSEDED by
  the per-instrument chord authoring amendment below; the owner
  report there overrides this decision. The sentence is MARKED, not
  rewritten: history stands]: shapes stay authored against the
  STANDARD GUITAR box — the neck editor edits authored frets; only
  rendering surfaces re-voice per
  the selected track's tuning, and the form's note states the pair
  explicitly (authored box vs. preview voicing — on a banjo/Drop-D
  track the two differ BY DESIGN, so the mismatch reads as design,
  not bug). SYMBOL-AGNOSTICISM (FR-11.1) pinned: submit carries the
  SYMBOL unchanged on any track — the derivation re-voices FRETS,
  never the name. Standard guitar tuning returns the authored shape
  untouched (the library doc's promise). PINS: unit
  (src/app/components/chordVoicing.test.ts — the track→tuning→derive
  pipeline: identity on standard tuning, the banjo re-voice differs
  (exact frets), banjo-drone omission / mandolin-course collapse /
  custom-tuning pass-through, customs ride the same path with the
  collision shadow unchanged, symbol invariance) + e2e
  (tests/e2e/chord-dialog-instrument.spec.ts — TWO-TRACK song
  fixture: the banjo track's insert-dialog palette/preview + manager
  list + form preview re-voice (a concrete shape's Am frets differ
  from the guitar-track render), the guitar-track identity witness,
  submit symbol unchanged, a custom chord rides the path). The
  vitest env is node (no DOM infrastructure — the house rule keeps
  .tsx e2e-covered), so the unit suite pins the pure pipeline the
  surfaces share and the e2e pins consumption; MUTATION-PROOFED: a
  dialog bypassing the derivation reddens the concrete e2e pins (tried
  — both redden — and reverted).
  AMENDMENT (per-instrument chord authoring — owner report, SUPERSEDES
  the AUTHORING-BOX DECISION above): owner report (verbatim): "the
  chords displaying are correct, but when I click 'Add custom chord...'
  it goes back to the 6 guitar strings even though I had the 5 string
  banjo selected." This SUPERSEDES the recorded "authoring box stays
  the guitar box" decision (713552c / the amendment above — the
  superseded sentence is marked, not rewritten). The form now authors
  against the SELECTED TRACK's instrument. CONVENTION ANCHOR (agent
  ruling, recorded): the authoring box shows the instrument's
  CHORD-BOOK string set — exactly what the sidebar/preview diagrams
  render for that instrument (banjo = drone-omitted 4 strings per the
  library's pinned convention; mandolin = course-collapsed set;
  guitar = 6). The owner accepts the 4-string banjo diagrams as
  correct ("the chords displaying are correct"), so consistency with
  the diagram family is the defensible anchor — NOT the physical
  5-string count. The form's note states this explicitly ("the box
  shows the instrument's chord-book string set — banjo omits the 5th
  drone string, as every banjo chord book does; standard guitar
  renders the 6-string box untouched"). SCHEMA (recorded choice):
  customChordsStore entries gain an authoring reference — instrumentId
  - the reference tuning's string signature (strings + optional
    names) — NOT a preset id: the signature is storable and comparable
    on its own terms (it survives preset renames/removals, covers
    custom tunings, and is what the derivation consumes natively).
    LEGACY ENTRIES (no field) read-time default to the guitar standard
    reference — MIGRATION BY READ, NOT WRITE-REWRITE (no dedicated
    migration pass touches storage; the read-time default is
    PERMANENT — storage never converges (update() preserves absence,
    add() never touches siblings, load() never adds the field;
    review round 76dcb75 corrected the false "normalization rides
    the next mutation's persist" sentence).
    reference (recorded judgment: the stored frets only make sense in
    their box — the reference is immutable on edit; the form preview
    still re-voices to the selected track, so a mismatched edit shows
    the derivation live). DERIVATION GENERALIZATION: core/chords/library.
    ts shapePitchClasses / deriveShapeForTuning take an optional
    reference tuning (default: the standard guitar box — the library's
    own unit tests stay exactly as written; the identity promise holds,
    the short-circuit now keyed on the reference: a target tuning equal
    to the reference returns the authored shape). Custom-chord re-voicing
    measures against the entry's reference (the merged library carries
    it); built-ins stay guitar-referenced. Re-voicing a banjo-authored
    shape TO the banjo tuning returns the authored shape (identity);
    to guitar derives. SURFACES: the manager list glyphs + the chord
    dialog palette/preview keep re-voicing to the selected track
    (unchanged path, generalized reference); a banjo-authored custom
    chord renders as authored on banjo AND derives on a guitar track.
    LIMITATION (recorded, lane ownership): the sidebar keeps the
    guitar-referenced derivation for custom shapes (untouched), so a
    non-guitar-authored custom renders guitar-referenced THERE (06
    follow-up recorded). PINS: unit (customChordsStore.test.ts —
    reference schema + reference-driven fret-count validation + legacy
    read-time default + tamper guards + mixed-reference custom-wins
    merge; chordVoicing.test.ts — the track→reference seam + the round
    trip: banjo identity / guitar derivation / legacy default /
    mixed-reference collision; library.test.ts — a NEW reference-
    parameter describe appended, the library's own tests untouched:
    reference measurement, identity short-circuit, guitar derivation +
    cross-check, default unchanged) + e2e (chord-dialog-instrument.spec.
    ts — the banjo add form shows the 4-string box with the banjo
    open-string labels + the shipped note wording; author → submit →
    manager list; the guitar-track add form = 6-string identity
    witness; the round trip: banjo-authored box identity on banjo,
    derived on a guitar track + the mismatched edit form). Side effect
    pinned: the neck's string labels ride the reference's names (the
    seed guitar track's own E A D G B e) — the hard-coded label list is
    retired. MUTATION-PROOFED: swapping the reference source
    (authoringReferenceForTrack → hardcoded guitar box) reddens all
    three instrument-spec tests (tried — reddens — and reverted).
    AMENDMENT (chord display order — owner report, chord-list ordering
    lane): owner quote (verbatim): "On the editor screen, in the Chord
    dropdown in the top toolbar as well as the 'key' drop down on the
    sidebar... are the chords in some sort of understood order? They
    seem a bit random and thereby not intuitive to find in the list."
    ASSESSMENT (verified before ruling): the CHORD lists rendered
    BUILT_IN_CHORD_LIBRARY's AUTHORING order (insertion order —
    genuinely arbitrary: open majors, minors, barre, 7ths, sus/add, 7th
    families — the owner's "a bit random" was accurate). The KEY
    dropdown renders KEY_SIGNATURE_VOCABULARY, whose order IS the
    circle of fifths (sharps side then flats side, 'C' once) — an
    understood order. RULING (chord lists): the four display lists
    (toolbar ChordMenu, sidebar chord-library grid, chord-manager
    list, chord-dialog palette) render ALPHABETICALLY — plain string
    order (UTF-16 code units; deterministic, NO locale traps —
    localeCompare's collation varies by locale/ICU): 'A' < 'A7' < 'Ab'
    < 'Ab7' < 'Am' < 'B' …; per root letter the suffix ranks are '#' <
    '7' < 'b' < 'm' < 's', uppercase before lowercase ('B7' < 'b7' —
    case is meaningful). Alphabetical = dictionary-findable — the
    owner's "not intuitive to find" ask. MECHANISM: ONE comparator
    (core/chords/library.ts compareChordSymbols) + ONE shared helper
    (sortChordShapesForDisplay) so the four surfaces can't disagree;
    each surface renders a SORTED COPY — the library array keeps its
    insertion order (storage truth; the unit pins assert it), the
    merge rule is UNCHANGED (custom entries join the sorted DISPLAY
    list — sorting is display-only, never the source arrays), and
    nothing outside the display path consumes the order (insertion,
    playback and the TEF layer see names, not list positions). KEY
    DROPDOWN: order KEPT as-is — the circle of fifths IS the understood
    order (comment recorded at the Sidebar key select + the
    KEY_SIGNATURE_VOCABULARY doc; no behavior change; deliberately NOT
    alphabetical). PINS: unit (library.test.ts — the library's
    insertion-order pin; comparator examples incl. accidental/suffix/
    case ranks; the helper's sorted-copy + source-untouched semantics;
    merged-shape payload) + e2e (chord-display-order.spec.ts — all
    four surfaces' RENDERED order equals the alphabetical list; the
    key dropdown pinned as the circle of fifths). MUTATION-PROOFED:
    reversing the comparator reddens the unit pins AND all four e2e
    order pins (tried — reddens — and reverted; the key pin stays
    green through the mutation — the key list never rides the
    comparator).
- FR-11.3: Chords render read-only in the shared learn view (F10.2).
- FR-11.4: TEF chord encoding confirmed against Phase 0 samples (04 Q4);
  unrecognized chord objects are preserved via the extras bag (IR-1).

## F12. Editor shell & canvas conventions (directional)

Directional section: conventions settled through the static mockup
(`mockup/index.html`, repo root). The mockup fixes look and vocabulary;
its pixel values are illustrative — implementations MUST derive geometry
from the document model (grid, measure content, viewport width) and MUST
not copy mockup coordinates. Shell zoning and canvas conventions land
with the P1 editor chrome; status-bar items with F1/F7 as tagged.
AMENDMENT (owner review, post-P3.6): diagrams are TUNING-AWARE —
the Chord library section follows the selected track's instrument +
tuning: each shape re-voices per tuning (lowest fret producing a
chord tone within the window, muted when none does; the standard
guitar tuning keeps the authored book shapes) and the section
states what it diagrams for ("Diagrammed for …"). Course
instruments collapse: a mandolin diagrams ONE column per course
(4), not all 8 strings — each pair is tuned to the same note
(owner review).

### F12.1 Editor shell zoning

- FR-12.1.1: Five chrome zones: header (identity, song switcher, document
  actions, account menu), toolbar (editing tools), canvas (score),
  status bar (machine state), sidebar (track/song properties). Read-only
  mode hides editing chrome but keeps canvas, status-bar transport and
  zoom (FR-10.2.1).
  AMENDMENT (owner bug-report lane — canvas zone scroll posture,
  footer overlap): the canvas zone is the score's scroll window on
  BOTH axes and the status bar is an IN-FLOW footer that never
  covers the score. Owner verbatim: "it works as expected so long as
  long as I'm not seleting a cell touching the middle string. If I
  try to insert a rest on the cells touching the middle string the
  'insert rest' option isn't available in the right-click menu."
  Attribution CORRECTION (review round 2): the overflow defect below
  is real but the quote's causal link to it is UNPROVEN — clipped
  rows are INVISIBLE at rest (clipped by the zone's scroll window,
  not hidden behind the footer), so they cannot be right-clicked,
  and every VISIBLE row's right-click reaches the canvas handler.
  The quote describes a menu-contents / dead-row symptom; the probe
  that chased it found a separate real defect (implicit scroll
  posture + at-rest clip edge on short viewports) and hardened it.
  Probe numbers (recorded once here; the CSS comment references
  them): seed svg 639px, bottom page y 750; at 720 viewport the
  footer occupies y 681-720 and lines 4-5 (page y 691/711) sit
  beyond the zone clip edge — elementFromPoint there returns
  FOOTER.statusbar; at 800+ nothing is covered (svg bottom 750 <
  footer top 761). Pre/post-fix geometry is PIXEL-IDENTICAL at the
  default viewport: commit 6a4c4c8 performs no observable behavior
  change there — it pins the scroll posture and hardens the computed
  minimum (see 06's ledger correction for the title overclaim).
  FIX DECISION — SCROLL, not fit (the design intends scroll:
  FR-12.4.2 "the score scrolls as measures accumulate", FR-12.4.4's
  horizontal floor): systems keep their designed px height; the zone
  scrolls vertically (and horizontally below the system-width floor —
  unchanged). The flex chain carries the posture explicitly —
  .editor-shell height:100% → .editor-body flex:1 min-height:0 →
  .canvas-zone overflow auto (both axes) + min-height:0 — the zone
  opts out of the flexbox content-based minimum so it shrinks and
  scrolls instead of inflating around the score (the min-height:auto
  trap class; the chain was probed healthy at the report's head — the
  trap had not fired there — but the computed minimum was "auto",
  one flex-direction refactor away from silently inflating the zone).
  Pinned at a short viewport (1280×720) in
  tests/e2e/canvas-zone-short-viewport.spec.ts: the zone is the
  score's scroll container (scrollHeight > clientHeight; the zone is
  the nearest scrollable ancestor of the score svg), the bottom staff
  row is reachable after the zone scrolls, and right-clicking it
  opens the measure menu with the insert-rest row.
- FR-12.1.2: Header document actions: Print (print stylesheet, FR-3.4.3),
  Share (owner only), Download .tef (both modes; the file format is
  stated in the tooltip, not the label), Install app. Account menu:
  identity, theme (FR-7.3), account settings, sign out.
  AMENDMENT (owner request, download flyout lane — quotes
  verbatim): "On the editor, can we combine the 'download .tef' and
  'download pdf' header buttons into one button with either menu or
  dialog options?" SHIPPED (chrome only — neither export's behavior
  changed): the two download buttons became ONE "Download" trigger
  opening a two-row flyout ("Download .tef" + "Download PDF") — the
  rows ride the EXISTING handlers (tefIo.exportWorkingSong + the
  shell's print-layout/pdf flow; the busy states ride the ROWS, the
  trigger stays openable). MECHANICS (recorded): the house popover
  pattern — useDismiss (Escape + outside pointerdown; the account
  menu's aria-haspopup/aria-expanded contract) — PLUS the lane's
  a11y addition: focus lands on the first FOCUSABLE row on open (the
  house menus leave focus on the trigger; the flyout's rows are the
  actionable surface, so the keyboard lands where the work is). The
  label collapses at the header's existing ≤900px line like its
  siblings; the caret stays at ≤900px (the account caret's
  precedent — the header carries no icon-square width pin). The
  layout-health gate hides the whole flyout (the old gate hid BOTH
  buttons 1:1 — a song that cannot render cannot promise a
  download, .tef OR PDF). TESTID MOVEMENT (recorded):
  header-download-tef / header-download-pdf moved ONTO THE ROWS
  (the trigger carries header-download) — every e2e reference was
  re-pinned (open trigger → click row); the row testids keep their
  identity so the pins stay honest about WHICH surface fired.
  The library rows carry the same vocabulary + the per-row PDF
  hidden-render path — see FR-2.2.1's amendment (the disagree-check
  record lives there).
- FR-12.1.3: Header song switcher in edit mode (recents + browse
  library); plain title text in read-only mode.

### F12.2 Status bar

- FR-12.2.1: The status bar carries machine state only: transport
  (play/stop/metronome/loop), tempo stepper (±10 BPM steps on the −/+
  buttons), sync-state dot, zoom stepper. AMENDMENT (owner decision,
  2026-12-26): the tempo/zoom READOUTS are display-only text — the
  hidden click-to-reset buttons and their hover highlight are removed
  (the owner experienced the highlight as a dead click: the reset
  no-ops at default values). Position/cursor readouts belong
  to the canvas, not the bar.
- FR-12.2.2: Autosave: no manual save button; the sync dot (tooltip
  explains autosave + offline readiness) and the pending queue (FR-1.2.3)
  carry save state. The dot's states are FR-1.2.3/SY-5 (dual-reference
  reconciliation, P2 close: this FR owns placement — the widget lives
  in the editor's status bar — + the no-manual-save-button posture).
  AMENDMENT (P4 mockup pass): the library appbar's manual "Sync now"
  button (03 SR-3 amendment) is a DRAIN trigger, not a save button —
  the no-manual-save-button posture holds (edits still commit via the
  SR-3 debounce/hook path). The library route carries no status bar;
  its appbar pill states the queue visually.

### F12.3 Sidebar

- FR-12.3.1: Collapsible sections: Tracks, Selected track, Song, Chord
  library (collapsed by default).
  AMENDMENT (owner review, post-P3.6): the sidebar speaks to the song
  being worked on — the New Song action moved to the HEADER as a "+"
  button beside the song name (carrying the confirm-on-swap guard);
  the Song section keeps only current-song properties.
- FR-12.3.2: Instrument/tuning/capo are properties of the **selected
  track**, not of the song; tuning options are driven by the instrument
  dropdown; Custom… opens the tuning editor (FR-8.1.3).
- FR-12.3.3: The add-track dialog picks instrument first, tuning driven
  by it; the new track becomes selected.
- FR-12.3.4: Track rows switch the visible score (single-track view);
  the song keeps all tracks (FR-8.4).
  AMENDMENT (owner review, post-P3.6): the Song section is EDITABLE
  for the opening signature, key and TITLE — signature/key dropdowns
  (signature fit-gated: a refusal rides inline) and an inline title
  field committing on blur/Enter (an empty draft is refused; the
  store action owns the rename). Tempo/Tracks rows dropped: tempo
  lives in the status bar and the track list speaks for itself.
  AMENDMENT (owner ruling, sidebar song-metadata lane): the Song
  section grows ARTIST + COPYRIGHT editable inputs beside the tag
  chip field (owner ruling verbatim: "should the artist and perhaps
  other fields also be on the sidebar in the editor?" — approved
  "ok, make it so."). They ride the SAME editor store actions the
  settings dialog routes the working song through (one source of
  truth — the FR-1.2 amendment series carries the full record);
  TITLE stays the section's heading field; COMMENTS stays
  DIALOG-ONLY (long-form text is bad ergonomics in a narrow
  sidebar — the ruling); ALBUM stays latent (no display surface
  anywhere — the 06 follow-up stands); SLUG stays dialog-only (the
  validation family lives with it).
  AMENDMENT (owner review, sidebar alignment lane): the sidebar's
  fields speak ONE rhythm — every field is a STACKED pair (the
  mockup's `.field` vocabulary: an 11px muted label above a
  full-width control), so every label edge and every control edge
  aligns down the column; single-line controls (inputs and selects,
  including the Selected-track auth-field selects) share ONE height,
  ONE inset ground (--bg) and ONE focus ring; the tag field keeps
  its roomier inner rhythm. The pre-lane sidebar mixed three
  metaphors in one panel — inline rows with space-between values
  pushed right, right-pushed selects, stacked auth fields — the
  owner's verdict: "the fields layout does not look professional."
  Scoped to `.sidebar`: the tuning editor's modal rows keep the
  inline rhythm.
  AMENDMENT (owner ruling, courses-display removal): the sidebar no
  longer restates the course COUNT — the track-row subtitle's
  "· N courses" fragment and the Selected-track Courses row are gone.
  Owner verbatim: "I'm not sure 'courses' is of any importance in the
  app. We can probably drop that from the sidebar." The course MODEL
  is untouched (FR-8.2.1 grouping, the TEF courseCount, the mandolin
  voicing collapse, layout line order all ride the preset's
  `courses`); only the sidebar's parroting drops. The drone fragment
  stays in the subtitle (the drone is a data property the score
  honors). Follow-up recorded in 06: the banjo's 2-course grouping
  is a display/entry convention with no unison-pair meaning (its
  strings are independent) — course-wide edit semantics for banjo
  remain an open question for a future lane.

### F12.4 Canvas grid & ruler

- FR-12.4.1: Fixed slot grid per time signature; notes and insertion
  positions snap to slots/subdivisions.
- FR-12.4.2: Ruler: continuous tick strip above the score (beat/eighth/
  subdivision ticks, ticks only), aligned to the grid; re-flows with
  system breaks (FR-3.4.1).
  AMENDMENT (owner review, post-P3.6): the ruler is PINNED as a
  contained bar — panel background, bottom border and a depth shadow,
  flush with the canvas viewport top (no gap above), spanning the
  canvas width — while the score scrolls as measures accumulate
  (mockup request); the in-svg tick strip is withdrawn (single ruler
  source); plus a grid-snapped MOUSE INDICATOR LINE (mockup
  .cursorline): a 1px accent line at the slot centre under the
  pointer, shown while the pointer is over the canvas, to help note
  placement.
- FR-12.4.3: Hover indicator (owner revisions): a grid-snapped BOX
  highlights the CELL a click would target — the bare vertical line
  this FR originally pinned was never implemented, and the box answers
  the owner's grid model ("hover could highlight a box indicating
  which space would be targeted"). The box hugs ONE string row (the
  cursor's line — not the whole column) and CENTERS on the onset (half
  a box back from the stem line) so the fret number sits in its
  middle; clicks map to the NEAREST onset (boxes tile the measure edge
  to edge).
  AMENDMENT (owner report, the rest-decomposition lane — cell hit
  mapping): the NEAREST-onset wording above governs the GLYPH/BOX hit
  path ONLY — the highlight box is centred on its onset tick (owner
  review: offset half a box back so the fret number sits in its
  middle), so the box straddles the tick between two columns and a
  click on the box belongs to the box's OWN onset; resolveCanvasTarget
  hit-tests that box separately (±8px around the tick, covering
  candidates), never by the cell mapping. The CELL path is THE COLUMN
  THE USER CLICKED: floor of the grid coordinate, clamped into the
  measure. The owner's report: "when I add a rest as the first beat in
  a 4/4 measure with nothing else in it auto-adds a rest at beat 3,
  4, 4.5 [corrected: 4.75]. Those extra rests seem wrong." Root cause
  (probe-verified): the column centre (v = s + 0.5) sits exactly on a
  rounding boundary — the old round mapping let float dust decide s
  vs s+1 (probe: v=0.5000000000000001 → slot 1), so inserting a rest
  at the first beat's centre filled [1, 16) = 15 slots with the greedy
  half/quarter/eighth/sixteenth run at onsets 1/9/13/15 = beats
  1.25/3.25/4.25/4.75 instead of ONE whole rest (slot 0 fills all 16).
  The owner's "4.5" is corrected to 4.75 (onset 15) and recorded here.
  Floor keeps the cell identity honest: every consumer of the cell
  target (edit cursor, insert family, the menu's slotOffset, the
  covering predicate) sees the column the pointer was actually in.
  AMENDMENT (owner half-cell report — the drawn slot-region origin):
  owner quote (verbatim): "on the note canvas when I click in a cell
  it's a little weird. if I click the right half of the cell it
  highlights the cell I'm targeting, but if I click the left side of
  the cell it highlights the cell to the left of the one I'm
  targeting." The CELL-path sentence above ("floor of the grid
  coordinate") is SUPERSEDED on its ORIGIN. The drawn cell-family
  boxes (edit cursor, hover cell, ghost) are measure-box slot
  REGIONS: slot s's box spans [measure.x + s·w, measure.x + (s + 1)
  ·w) (the paint is gridX + s·w − w/2, and gridX = measure.x + w/2 —
  layoutTrack's gridInset, "the box edge is the indicator, the grid
  is the rhythm"), while the cell path floored the TICK-GRID
  coordinate (x − gridX)/w — the ruler's origin, half a slot RIGHT
  of the box edge. The hit grid therefore sat half a slot right of
  the drawn grid: a click in the LEFT half of drawn region s
  computed v ∈ [s − 0.5, s) → floor s − 1 (the cell to the left of
  the target lit up); the right half agreed (v ∈ [s, s + 0.5) → s).
  FIX (one point — every cell consumer reads target.slotOffset from
  resolveCanvasTarget): the cell path floors the REGION coordinate
  (x − measure.x)/w — the origin the drawn boxes paint from —
  clamped into the measure. The GLYPH/BOX path is UNCHANGED (round
  of the tick-grid coordinate keeps a box hit on its own onset).
  gridInset stays: the DRAWN grid is right; the hit mapping rode the
  wrong origin. Because each drawn region is centred on its own
  onset tick, round(v) and floor(v + 0.5) coincide — the two
  mappings address the SAME column for one click (the THREE alignment
  truths: cell region = measure-box slot region, glyph box =
  tick-centred, tick grid starts half a slot inside the box); the
  4.75-beat decomposition contract above is unchanged under the new
  origin (floor at the region centre still resolves the first beat
  to slot 0 — the 4.75 run was the ROUND mapping's, not floor's).
  PINS: interaction.test (left/right-half clicks per region, exact-
  boundary clicks on the probe-exact slot list — roundPx's
  2-decimal values put most boundaries 1 ulp below s, recorded in
  the pin; right-edge clamp; all-region centres; the glyph-box
  independence pin; mutation-proof: reverting the origin to gridX
  reddens the left-half and boundary pins); e2e (the left-half
  insert-rest pin — the old mapping sends it one cell left — plus
  every centre pin re-derived from the (k + 1)/16 tick-grid idiom to
  the (k + 0.5)/16 region idiom: the old "column centre" idiom was
  the drawn regions' BOUNDARY under region-floor).
- FR-12.4.4: **Measure boxes, ruler comb and the bar-line offset
  (owner review, post-P3.6 — the mockup's geometry).** Measure boxes
  are contiguous and uniform per time signature (capacity width);
  systems pack them up to the max system width and never
  justify/stretch (the P1 stretch scaled measures off their own note
  grid — the misalignment the review caught). The max system width is
  DYNAMIC: the canvas zone's measured width (ResizeObserver in
  EditorCanvas) feeds it, clamped by MIN_SYSTEM_WIDTH_PX — below the
  floor the score scrolls horizontally rather than crushing measures;
  a browser resize re-wraps the systems (owner review: the canvas
  must use the available space, not a fixed width). The ruler is ONE
  uniform tick comb across the opening system at slot pitch (ticks
  mark slot STARTS; the closing edge belongs to the next bar line,
  not to the strip), and stems ride those ticks exactly. The measure
  START/END are OFFSET from the note pattern: each measure's note
  grid begins half a slot inside its box edge, so every bar line
  falls midway in the gap between the previous measure's last stem
  and the next one's first stem — no stem, glyph or beam ever
  overlays a measure indicator, the comb never gaps at a boundary,
  and notes stay exactly on ticks. Wrapped systems start their grid
  at the same x as the opening system (columns align with the
  ruler's tick columns).

### F12.5 Stems, beams, note values

- FR-12.5.1: Stems on all notes except whole notes; stems run below the
  bottom staff line into a beam zone. AMENDED (owner directive, the
  mockup's convention): a stem LEAVES THE NOTE on its string line and
  runs down into the beam zone (the P1.5 "rhythmic strip below the
  staff" reading detached stems from their notes). A chord run
  (FR-3.2.5) carries ONE stem, drawn from the topmost member's line.
- FR-12.5.2: Beams: eighth = one beam, sixteenth = a second beam above;
  beams span between the outer stem edges; in mixed groups the finer
  beam stops at its group boundary while the coarser one continues.
  AMENDMENT (owner review, post-P3.6, timing_problems2.png): EVERY
  maximal contiguous sixteenth-or-finer sub-run of a beamed group
  carries its own partial second beam — including a LONE sixteenth
  (a stub around its stem) and separate stubs for non-adjacent
  sixteenths (a sixteenth + eighth + sixteenth group never beams
  through the eighth). The top-most beam of a multi-beam group is
  drawn slightly thinner (owner notation experience).
- FR-12.5.3: Values: whole (no stem), half/quarter (stem), eighth
  (stem + beam), sixteenth (stem + double beam).
  AMENDMENT (owner review, post-P3.6): an ISOLATED (unbeamed) stem
  carries FLAGS in standard notation — eighth 1, sixteenth 2,
  thirty-second 3, sixty-fourth 4 — instead of stem-only; beamed
  runs keep beams (the beam IS their rhythm glyph).
- FR-12.5.4: Ties drawn as arcs joining the tied notes (FR-3.4.2).

### F12.6 Technique glyphs

- FR-12.6.1: Hammer-on/pull-off: arc + letter (h / p) over the joined
  notes (FR-4.2).
- FR-12.6.2: Slide: flat line + arrow head + letter (s) (FR-4.2).
  AMENDMENT (owner review, post-P3.6 — physical realism): slides,
  hammer-ons and pull-off are SAME-STRING techniques (FR-4.x). AMENDMENT
  (owner review, post-P4 — TEF parity): the effect rides the STARTING
  note and the join runs FORWARD — the glyph spans the effect-carrying
  note and the nearest FOLLOWING fretted note ON THE SAME STRING with a
  strictly later onset (the TEF/TablEdit convention: an effect extends
  forward from its note; the app previously mirrored this, joining
  backward from a predecessor, which flipped every glyph against the
  exported .tef). A note on another string can never be the target, and
  a chord member sharing the carrier's onset cannot steal the link;
  with no joinable same-string successor the glyph degrades to the
  letter-only marker (FR-12.6 corner case).
- FR-12.6.3: Bend: directional contour stroke + ratio label in whole-
  tone units (1/4, 1/2, 3/4, 1, …); the release is a separate event glyph
  (down arrow + fraction), never a return stroke on the bend glyph
  (TablEdit parity — notes §11); the target fret number is not printed
  (FR-4.1).
- FR-12.6.4: Vibrato ∼ suffix; harmonics as <n>; palm-mute marker above
  the staff (FR-4.3).
- FR-12.6.5: Toolbar/palette icons MUST mirror the canvas glyph where one
  exists, so one vocabulary serves both.
- FR-12.6.6: P3.2 glyph-vocabulary deltas — OWNER-QUESTION-BACKED
  (notes §17b/§17c: the gaps FR-12.6 left open are filled with
  recorded judgment calls pending the owner's TablEdit pins OQ-1..
  OQ-5; they are deltas, not final pins):
  - Tremolo bar (FR-4.2 names the technique; FR-12.6 pinned NO glyph):
    a double-headed vertical arrow in the technique band (the bar
    goes up AND down) — OQ-1 pending.
  - Effects outside FR-4.x (dead-note, let-ring, staccato, ghost-note,
    tap, roll, brush, choke, slap, rasgueado): NO mark — inventing
    notation is out of bounds; they round-trip through the model
    regardless and the entry menu does not offer them (entry is scoped
    to the FR-4.x vocabulary) — OQ-2 pending. **AMENDMENT (P5.9,
    FR-12.6.7): dead-note, let-ring, staccato, ghost-note, tap and
    slap joined the entry menu AND gained glyphs; roll, brush, choke
    and rasgueado stay import-only and unmarked (OQ-2 still open for
    them).** **AMENDMENT (owner oracle answer, brush lane — FR-12.6.8):
    brush LEFT the unmarked list — the owner's answer to OQ-2's brush
    family ("drawing across the strings makes sense") pins the
    strum/brush mark (FR-12.6.8); roll, choke and rasgueado stay
    import-only and unmarked (OQ-2 still open for them).**
  - Slide "flat line" (FR-12.6.2) reads as STRAIGHT: same-string
    slides are horizontal; cross-string slides get the straight
    connector with the arrow head at the target end.
  - h/p/s join direction: the TEF effect rides the TARGET note, so the
    join runs from the measure's PREVIOUS note to the effect-carrying
    note; no joinable predecessor (first note / after a rest) degrades
    to a letter-only marker — OQ-3/OQ-5 pending.
  - Bend stroke (FR-12.6.3): rises from the note's string line THROUGH
    the lines above into the band (TablEdit-style column mark); the
    release is the compact down-arrow event glyph — a bend glyph never
    carries a return path (FR-4.1).
  - The technique band reserves 20px between the ruler strip and the
    staff top on EVERY system; measure numbers keep their P1 ruler-
    relative position.

### F12.6.7 P5.9 glyph-vocabulary deltas — OWNER-QUESTION-BACKED

(06 §P5.9; the OQ-2 lineage — tef-format-notes.md §17c: these are
recorded judgment calls pending the owner's TablEdit pins, deltas not
final pins; the REST glyph is flagged for the owner's cross-check
FIRST)

- Ghost note: the fret number wrapped in PARENTHESES ("(n)") — the
  parenthesized notehead is standard-notation ghost vocabulary; the
  digit stays legible (a fret-label decoration, the ∼/<n> family).
- Dead note: an "X" NOTEHEAD REPLACING the fret digit — the universal
  tab dead/muted convention; the string carries the pitch and the fret
  is irrelevant for a percussive dead strike.
- Ringing (let-ring): a small "o" above the fret digit (knocked out) —
  the resonance mark; "∼" stays vibrato's (FR-12.6.4 pins it), so the
  ring mark is a per-note glyph, not a decoration.
- Staccato: a small DOT above the fret digit — standard staccato
  placement (adjacent to the note, not in the far band).
- Slap / Tap / Tremolo (picking): band marker letters/abbreviation at
  the note's column ("S" / "T" / "trem.") — the P.M. marker family
  (FR-12.6.4 "above the staff"); one effect per note keeps same-column
  markers collision-free. Tremolo SLASHES ON THE STEM were considered
  and REJECTED for tab: the stem starts ON the digit and crosses every
  line below, so there is no clean slash region — the band marker is
  the legible, established pattern. The picking tremolo ('trem.') is
  distinct from the whammy tremolo bar (FR-12.6.6's double arrow).
- Tied note: the tie ARC between the paired notes (FR-12.5.4) —
  distinct from the slide's straight line + arrow head; the pairing
  requires same-string same-fret (one string has one pitch per fret).
- REST: the duration-differentiated rest glyph family (whole = bar
  below the middle line, half = above, quarter = slanted zigzag,
  eighth-and-finer = a shorter slanted body + diagonal hooks — the
  v3 per-duration bodies, see amendment below) centered on the staff
  — standard tab practice draws rests as standard rest shapes
  (TablEdit does the same).
  **AMENDMENT (owner aesthetic lane — the rest-glyph redesign round):
  the engraving-quality posture is LIFTED: the glyph family is now
  ENGRAVED STANDARD SHAPES, owner-reviewed. The v1 offset-polyline
  band (sharp kinks, vertically-offset thickness that thinned the
  diagonals, rect "flags", spike-prone terminals) is SUPERSEDED by:
  true perpendicular band thickness; round-join arcs on the outer
  turns and cubic fillets on the inner turns (no sharp kinks); crisp
  square terminals; subtly rounded bars; diagonal hooks (eighth 1 …
  sixty-fourth 4, stacked) replacing the rect flags. Every optical
  decision (heights, widths, thicknesses, hook geometry) is recorded
  in REST_GLYPH_METRICS (src/core/layout/paths.ts) and pinned in
  paths.test.ts; the before/after comparison sheet (every duration
  base + dotted + the 5-slot run decomposition, magnified) lives at
  specs/screenshots/rest-glyph-redesign.png — the owner's eye is the
  final gate on the specifics. The decomposition (restsForWidth),
  the dot ride (renderer dotCircles) and the triplet treatment (no
  body marker) are UNCHANGED.
  **AMENDMENT (owner feedback lane — rest-glyph v2 round): the family
  is down-scaled against the real render geometry (the metrics ride
  the line-spacing unit — the v1 unit=16 wart is CLOSED, 06 ledger
  (a)), re-anchored onto the onset tick column (the stem column, not
  the span's centerX), and tuned so the durations read unmistakably
  at 1× (hook pitch > band thickness keeps stacked hooks separate
  strokes; hook arms and bars sized for canvas-scale presence).
  Recorded optical numbers live in REST_GLYPH_METRICS; the pins in
  paths.test.ts carry the proportion bounds (new recorded values),
  the onset-anchor ink reach, the monotonic hook counts and the dot
  offsets, and the render-level onset pin lives in the e2e suite
  (editor.spec.ts). The v2 comparison sheet (before/after at 2.5× and
  1× per duration + a 1× run-decomposition row) regenerates
  specs/screenshots/rest-glyph-redesign.png. RECORDED JUDGMENT: the
  32nd/64th hook stacks (import-only vocabulary) reach past the top
  staff line on dense staves — hook-count legibility at 1× wins over
  band containment.**

  **AMENDMENT (owner clarification lane — rest-glyph v3 round): PER-
  DURATION BODIES (owner verbatim: "on point 3... a whole note rest
  and a 1/8 note rest should have different symbols/glyphs to follow
  more standard notation"). SUPERSEDES the v2 zigzag+hook bodies for
  eighth-and-finer: quarter = the full zigzag; eighth-and-finer = a
  shorter slanted body (0.5× the quarter's height, same stroke
  angle/thickness family, square bottom cut) + 1/2/3/4 hooks; whole/
  half bars unchanged. The recorded optical numbers (body heights /
  widths, hook reaches −1.20/−1.65/−2.10/−2.55u) live in
  REST_GLYPH_METRICS; the pins in paths.test.ts carry the per-duration
  bounds, the 0.5 height ratio, the hook counts 0/1/2/3/4 and the
  re-recorded onset-anchor ink reach; the sheet regenerates
  specs/screenshots/rest-glyph-redesign.png.**

  **AMENDMENT (owner report lane — rest-glyph v4 round): OWNER
  REFERENCES + MIDDLE-LINE BAR ANCHORS. Owner verbatim: "a whole note
  rest should be below the middle string line and a 1/2 note rest
  should be above the middle string line. I think the alignment is off
  on those two. I also added in the screenshots the commonly used
  symbols for the other rests because I think the symbols being used
  for 1/4, 1/8, and 1/16 are still not following common notation."
  The owner committed three reference images (UNTRACKED at report
  time, added by this lane): specs/screenshots/
  symbol_quarter_note_rest.jpg, specs/screenshots/
  symbol_eigth_note_rest.jpg — THE OWNER'S FILENAME TYPO ("eigth" for
  "eighth") IS PART OF THE CITED PATH AND IS KEPT VERBATIM — and
  specs/screenshots/symbol_sixteenth_note_rest.jpg. (1) BAR ANCHOR:
  the v3 call site passed the rest's STORED y (the staff center) as
  the glyph's centerY, which at even line counts floats both bars in
  the middle space instead of meeting on a line — the posture the
  owner reported. SystemView now derives the middle string line from
  the staff's string lines (middleStringLineY: odd line counts the
  EXACT middle line; even counts the LOWER of the two middle lines —
  the RECORDED choice, y-down: the staff-center anchor was the v3
  posture under report) and passes it to the whole/half bars: whole
  bar top == middle line y, half bar bottom == middle line y. The
  ruler-label/time-signature knockout rides the same helper (single
  source). Recorded corner: the duration-agnostic hit row band
  (±spacing/2 around the rest's stored y) does not move with the
  bars, so at even line counts one bar's ink sits a half-space off
  the band's center row — same looseness class as the tall glyphs'
  ink extremes (the band hugs the ROW, not the ink); selection rides
  the row band, keyboard walks and the menu, unchanged.
  (2) FAMILY SILHOUETTES per the references: QUARTER — the v3
  straight-segment lightning is REPLACED by the reference's curved
  zigzag (three G1-continuous cubic segments, 0.26u handles at the
  two bends) closing in a thick bottom crescent curl (0.46u band,
  belly sweeping left, tail flicking out bottom-right — the
  reference's defining feature); height kept (2.5u centerline span,
  owner range 2.5–3), vertex half-width 0.30u. EIGHTH — ONE round
  ball-hook (r 0.24u) at the upper left flowing into a SINGLE long
  straight diagonal (direction (−0.2496, +0.9684) ≈ 14.5° off
  vertical, length 2.55u ≈ the quarter's height) with a sharp taper
  tip on the axis; the v3 "slant body + stacked hook" is REPLACED.
  SIXTEENTH/32ND/64TH — two/three/four ball-hooks on that SAME
  diagonal, stacked along its upper portion (first ball 0.42u down
  the axis, pitch 0.62u — the 1× legibility gap pitch − 2r = 0.14u
  kept from the v3 standard). (3) KEPT UNCHANGED: onset-column
  alignment (the note.x call site), unit = lineSpacing, the dot ride
  (reaches re-recorded: quarterRightInkU 0.50u, hookRightInkU 0.45u),
  triplet posture, the restsForWidth decomposition and the print path
  (PrintScore rides SystemView — the anchor fix lands there too).
  (4) PINS: per-family silhouette characteristics bite in
  paths.test.ts — quarter: cubic count ≥ 10, zero join arcs, two
  unioned contours, bottom-most ink lobe sweeping left of the anchor
  with the tail right of it; eighth: exactly one rim arc at
  hookBallRadiusU, no ink near the would-be second ball center,
  exactly two straight runs ≥ 2.0u with the longest ≥ 2.4u within 8°
  of the diagonal direction; sixteenth/32nd/64th: contour counts
  2/3/4 == hook counts with a rim arc and a west-belly ink reach per
  hook; bar-to-middle-line anchors pinned at render level
  (tests/e2e/rest-middle-line.spec.ts, read off the painted string
  lines); the degeneracy scan grew an arc pass (positive radius,
  rx == ry, distinct endpoints — ball rims + bar corners). Recorded
  reaches: family top ink −1.588u (taper tip) at EVERY hook count —
  the v3 64th corner (−2.545u, crossing the top line) is CLOSED: the
  default 6-line band (±2.5u) holds the whole family with ≥0.9u
  margin; left ink grows with the stack (−0.518u eighth → −0.983u
  64th). (5) The v4 sheet (OWNER REFERENCE | BEFORE v3 | AFTER v4,
  2.5× per duration + a 1× strip + a 1× onset-aligned
  run-decomposition row + a bar-alignment row against a drawn middle
  line) regenerates specs/screenshots/rest-glyph-redesign.png.**

### F12.6.8 Brush/strum mark (owner oracle answer — supersedes the FR-12.6.6 no-brush pin)

OWNER QUOTE (verbatim, the brush lane's answer to the open question;
the owner is the oracle for the rest — tef-format-notes §23g):
"drawing across the strings makes sense" — i.e. a brush/strum mark
glyph IS wanted, drawn ACROSS THE STRINGS of the stack at the brush
onset (the TablEdit-familiar reading of the owner's "a brush across
the strings", §23f). This SUPERSEDES the FR-12.6.6 no-brush pin
(roll, choke and rasgueado stay import-only and unmarked).

- FR-12.6.8.1 (glyph shape): a STRAIGHT arrow pointing STRAIGHT UP
  (owner's second ruling, verbatim: "the brush should be a straight
  arrow going straight up rather than the squiggly line"): palette
  ink, ~1.2px stroke; the shaft passes through the stack's string
  range at the brush note's column — axis 11px RIGHT of the digit
  column (clear of the ~13.5px-wide 1-digit knockouts and of the
  stack's stem); an open V head at the TOP (the tip is the topmost
  point; the wings hang below the tip so the path's y-extent stays
  the span); the shaft's endpoints land ON the outermost stack
  strings' lines (no overshoot into the technique band or the
  stem/beam zone). This SUPERSEDES the wave shape of the first
  ruling — "drawing across the strings" fixed the POSITION, not the
  shape (recorded).
- FR-12.6.8.2 (span rule): brush note INSIDE a chord stack (non-rest
  notes sharing its onset — the layout's stack identity in both the
  chordMember-run and onset models) → the mark spans the STACK's
  strings (topmost to bottommost member); brush on a SINGLE note →
  the mark spans ALL strings of the track (a brush stroke crosses the
  neck — drone included). The single-note span is the extension
  beyond the owner's stack instance (AB m37, the reference) — FLAGGED
  for the owner's cross-check.
- FR-12.6.8.3 (multiple brushes): one mark per onset — distinct
  onsets are never merged (each stroke states itself); two brush
  members sharing one onset collapse to one mark (the first carries
  it — identical overlapping arrows would be two inks on one stroke).
- FR-12.6.8.4 (layering vs digits): the mark paints BEHIND the note
  glyphs — the digits' knockouts win the z-order, so no fret number
  is ever obscured (the mark reads as passing behind the chord).
- FR-12.6.8.5 (entry + playback): entry stays import-only (the menu is
  scoped to the FR-4.x vocabulary; the glyph renders the decoded
  byte). PLAYBACK is UNCHANGED by this lane — the stack still strikes
  simultaneously; the audible companion (a strum-roll of small
  per-string attack offsets) is a recorded follow-up candidate, NOT
  built — the owner has not asked for it.

### F12.7 Measure separators & system gutters

- FR-12.7.1: Bar lines span staff height only (clipped to the top/bottom
  string lines); double bar at song end.
- FR-12.7.2: Wrapped systems close their left end with a bar line; the
  first system of a track carries open-string tuning letters + time
  signature; wrapped systems omit both.
  AMENDMENT (owner review, post-P3.6, final): the header gutter KEEPS
  its staff lines (owner: "consistent with other apps") — the time
  signature sits ON the staff head, knocked out of the lines; the
  letters sit left of the line start. The per-course vertical tie-line
  rendering (FR-8.2.x course display) is WITHDRAWN: with lines
  crossing the gutter the brackets closed into stray rectangle
  artifacts between the letters and the signature on banjo/mandolin
  songs; the brackets are gone, the gutter lines are not. The staff
  line END runs past the song-end double bar so BOTH closing bars sit
  on the lines.
- FR-12.7.3: Chord symbols center over their beat position (FR-11.1).
- FR-12.7.4 (P5.11, 06 §P5.11 — repeating sections): repeat barlines.
  A START marker draws a thin-thick double bar at the measure's left
  edge with the two-dot stack facing INTO the repeated passage; an END
  marker draws the same double bar at the measure's right edge with
  the dots facing back into it. The glyph OWNS the boundary: the plain
  bar line a glyph replaces is suppressed (the edge never carries two
  bars); at the song end the end glyph replaces the final double bar
  (the glyph's thick line IS the final thick line — the song still
  ends on a double bar, it just carries the repeat decoration). The
  pass count prints as a digit above the end bar line for counts
  other than the implicit default 2 (a digit beats doubling the
  barline pair, which would read as two separate regions — TablEdit
  convention; recorded judgment call): 1x = the barlines are notation
  only (the section plays once), 2x = the standard repeat (no digit),
  3x/4x = the digit states itself. Entry: the measure context menu
  (Insert repeat start / Insert repeat end / Remove repeat / Repeat
  count flyout 1x–4x — FR-12.8.2 condition wording; the count rides
  the END bar line). Capacity/timing are UNTOUCHED by repeats — they
  are annotation + playback structure, not extra slots. Playback
  EXPANDS the repeat structure (the timeline's visit walk replays the
  enclosed measures per pass count); the loop contract: region bounds
  stay measure-granular, the region's seconds map onto the expanded
  axis (start = first visit of the start measure, end = the LAST
  visit's end of the end measure — a loop over a whole repeat region
  wraps its full expansion per cycle; a PARTIAL overlap drags the
  intervening visits along — the scheduler's pass is a single
  interval; recorded v1 limitation). TEF carry (recorded): neither
  family has an attributed native repeat token (v2's repeats section
  is a run of 2-byte UNATTRIBUTED records — §16b clean-room rule;
  v3 has no counterpart), so model-created markers ride the
  serializer's carriedExtras channel hex-exact (the §18c pattern) +
  warn; the document model (IDB/sync JSON) is the native round-trip
  home — re-importing our own .tef export does NOT restore a marker.
  Print parity: PrintScore renders the same SystemView per system —
  the glyphs flow to print without extra work (e2e-pinned).
  AMENDMENT (owner report, context-menu rework lane): the entry is
  the Repeat ▸ FAMILY carried by BOTH menus — "Start here" /
  "End here" / "Remove repeat" + the count rows flattened into the
  family (the old count flyout retired; the 1-level cap —
  FR-12.8.2's amendment). The pinned vocabulary is unchanged
  (1x–4x — the design's "2x / 3x / 4x" flattening enumeration read
  as shorthand for the count rows); the condition wording stands —
  the count rows gate on the measure carrying an END marker (the
  count rides the closing bar line).
- FR-12.7.5 (P5.12, 06 §P5.12 — text sections): document-level text
  sections render ABOVE the staff, in a band between the ruler strip
  and the chord band — small italic text in the palette's muted color,
  left-anchored, no band clutter (the band is reserved ONLY where lines
  anchor; a textless system keeps its pre-P5.12 geometry). ROW MODEL
  (owner ruling 2026-12-26, tef-format-notes §22f — verbatim: "each
  text line is on its on row... in tabledit these all get the same
  vertical row unless a text line is entered has a linebreak within
  it."): EVERY section anchored on a system shares the band's row 0 at
  its own x — sections NEVER stack on each other; a section's '\n'
  segments are the ONLY extra rows (segment k stacks DOWNWARD from row
  0; empty segments render no row and reserve no space). Same-x
  sections overlap AS PLACED (recorded decision — the placement is the
  owner's, TablEdit's too; the layout deliberately does NOT nudge
  duplicates apart). Band height = the MAX rendered-row count across
  the system's sections × row height (the tallest section sets it —
  never the sum). Anchoring: measure-anchored sections ride
  the system containing their measure, at the measure's grid origin
  PLUS the within-measure slot offset when the stream carries one
  (§22: the v2 0x1d / v3 0x39 position components decode into the
  model anchor — a positioned line sits over ITS measure like
  TablEdit, not in a system-1 stack); UNPOSITIONED sections (records
  the file never references — §22d) render NOWHERE (owner decision
  2026-12-26, tef-format-notes §22e: created-but-unplaced text is
  model/carry-only — the first-system fallback stack is removed;
  re-import restores the bodies losslessly, and a text-line
  list/placement surface — TablEdit's edit-window analogue — is the
  recorded follow-up, NOT built). Chord names in text stay EXCLUDED from the
  chord model (§18f decision unchanged — they render as the text they
  are). Editing: clicking a rendered line opens an inline textarea AT
  ITS POSITION (font/size matched); Enter commits, Shift+Enter inserts
  a newline, Esc cancels, blur COMMITS (recorded judgment call —
  losing typed work to an accidental click-away is worse than
  committing); an empty (whitespace-only) commit DELETES the line
  (recorded judgment call — the menu's Remove row is the other door).
  The measure context menu carries Insert text line / Edit text line /
  Remove text line (FR-12.8.2 condition wording: edit/remove gate on a
  measure-ANCHORED line being here — the §18e first-wins precedent;
  unpositioned carry lines are not rendered at all — §22e — so there
  is no click target). TEF carry (recorded,
  tef-format-notes §21): the v2 texts section + the v3 text-event
  bodies populate the model (TabDocument.texts); the serializer emits
  the MODEL text as the v3 text-events section (single source of
  truth — the carry spans are consumed, never re-emitted alongside:
  NO double carry) and re-importing our own export restores the
  edited text. The v3 0x39 POSITION components decode into the model
  anchor (§22 amendment — the §21c "extras-only / future lane"
  residual is CLOSED): positions recovered from the file round-trip
  through the export's regenerated 0x39 components. Print parity:
  PrintScore renders the same SystemView per system — the lines flow
  to print (e2e-pinned against the print DOM). Per-note lyrics stay v2
  (03 Q2 — a follow-up affordance, NOT built here).
  AMENDMENT (owner report, context-menu rework lane): the menu rows
  live in the Text ▸ FAMILY — carried by BOTH menus (the symmetry
  builder; FR-12.8.2's amendment). The condition wording stands:
  edit/remove gate on a measure-ANCHORED line being here.

### F12.8 Selection & input affordances

- FR-12.8.1: Notes use a pointer cursor (click selects); text selection
  is disabled on chrome and canvas (drawing surfaces), form fields stay
  selectable. The selection hit surface is the glyph box (FR-3.2.1
  amendment): stems and beams are rhythm decoration and are pointer-
  transparent so they never swallow a click aimed at the slot grid.
- FR-12.8.2: Measure operations (insert before/after, delete) live in a
  toolbar menu and the context menu, with scope-labeled rows (note vs
  measure); the Delete-note row carries the shortcut, the measure row
  states its condition.
  AMENDMENT (owner report, context-menu rework lane — the menu
  architecture): the owner: "I'm also wondering if we can clean up
  some of the context menu options because there is insert, edit,
  and delete a couple of times and an insert before/after/delete
  pattern a couple of times as well. I'm also noticing that if you
  click on an actual note you can't add things like repeat/text/
  whatever but you can if you click on any cell that doesn't already
  have a note. That's also unintuitive." DECISIONS (recorded):
  - FAMILY SUBMENUS (1 level): the measure-level rows group into one
    row per family — Repeat ▸ / Text ▸ / Chord ▸ / Measure ▸ /
    Signature ▸ — instead of spreading insert/edit/delete at the
    root three times and insert-before/after/delete twice. The
    families' rows keep their labels + FR-12.8.2 condition wording
    (the Repeat family's rows rename to "Start here" / "End here" /
    "Remove repeat" + the count rows — the old count flyout flattens
    into them, the pinned 1x–4x vocabulary unchanged).
  - 1-LEVEL CAP — owner ruling (verbatim): "I'm okay with nesting 1
    level deep is fine. If we're going more than 1 level we need to
    confirm." The old Technique ▸ → Bend ▸ / Release ▸ → magnitudes
    nesting FLATTENS into Technique ▸ (family-prefixed "Bend 1/4"-
    style rows, separator-grouped: bend magnitudes, release
    magnitudes, simple technique rows; checked states preserved; the
    open-string + rest conditions ride the rows individually — the
    §11 magnitude notation is unchanged). MACHINE-ENFORCED: a unit
    pin walks every built menu tree — no item with a submenu may
    contain an item with a submenu.
  - SYMMETRY: the measure-level block (the families + Paste) is ONE
    builder used by BOTH menus — the note menu carries the same
    measure families as the cell menu (the owner's "clicking a note
    can't add repeat/text/whatever" report). The scope delta stays:
    the note scope adds the note ops (Set fret ▸, Cut/Copy, Delete
    note, Duration ▸, Technique ▸, tie rows); the cell scope adds
    Insert note ▸ + Insert rest. The note menu's chord target is the
    clicked note's OWN beat (the menu state derives it from the
    note's onset — a position-0 default would ignore where the owner
    clicked). A unit pin holds both menus' measure-block label
    sequences IDENTICAL (mutation-proved: dropping a row from one
    scope reddens it).
  - ONE "Paste" row in both menus — owner ruling (verbatim): "we
    don't need two paste button with different descriptions, one
    simple 'Paste' is good enough". "Paste into measure" retires;
    the scope decides the target (note: before the selected note;
    cell: append to the right-clicked measure — the canvas dispatch
    branches on the menu scope) and the disabledTitle states it.
    Cut/Copy remain note-scope.
  - SIGNATURE family (flat): time signature… / remove change / key…
    / remove change — the key-remove row rides the store's existing
    removeKeySignatureAt (the key dialog's "No key signature" option
    was the only wired surface before; a key event is removable at
    ANY measure — measure 0 included — so the gate is existence-only;
    the ts asymmetry — the immutable opening signature — stands).
    PINS: menuItems.test (the family/flatten/symmetry/1-level/paste-
    single/retirement pins); e2e (editor / chords / repeats /
    text-sections / multitrack / chord-manager re-walked through the
    family flyouts — the submenu traversals re-derived honestly).
    AMENDMENT (owner report, selection-gesture + group-menu lane — the
    GROUP menu): the owner: "...right-clicking any of the selected
    notes should give a context menu for the note group (thinking
    specifically things like copy/cut)." RULING on the label posture
    (verbatim): "(b) is fine either way" — the agent chose header count
  * per-row counts. DECISIONS (recorded):
  - GROUP LABELS: with N > 1 selected, the note menu's header reads
    "Note — N selected" and the clipboard/delete rows carry counts
    ("Cut N notes", "Copy N notes", "Delete N notes"); N = 1 keeps
    the plain labels ("Note", "Cut note", "Copy note", "Delete
    note"). The Paste row is UNCHANGED (the single-Paste ruling
    stands). The rows stay LIVE for the group — cut/copy/delete are
    group-aware at the store (copySelection takes EVERY selected
    note; cutSelection = copy + delete; deleteSelectedNote removes
    the whole set in ONE undoable command).
  - RIGHT-CLICK PRESERVES THE GROUP: right-clicking an ALREADY-
    selected note keeps the whole selection (the menu is the group's
    — the owner's ask); right-clicking an UNSELECTED note selects it
    alone (the TablEdit-style posture, unchanged). The menu's chord
    target reads the CLICKED note's onset BY POSITION (the primary
    selection is the group's head, which is not necessarily the
    clicked note).
  - DURATION ▸ IS GROUP-AWARE (verified at the store): the
    setSelectedNoteDuration action applies the change to EVERY
    selected note's run, and the gate (canSetSelectedNoteDuration
    For) proves EVERY member's available span first. The rows act on
    the whole selection; the checked state reads the head (the
    primary-selection rule — selection.ts).
  - TECHNIQUE ▸ GATES — the honest choice, recorded: the store's
    setSelectedNoteTechnique is PRIMARY-only, and per-member
    eligibility varies inside a group (rests refuse effects outright;
    open strings refuse bends), so the row disables over a group with
    the condition title "Techniques apply to one note at a time —
    select a single note" instead of pretending the effect lands on
    all N. Making the action group-aware was the alternative; the
    gate won (the per-member eligibility mix is an owner-unrulled
    design question this lane did not open). A store-level pin holds
    the primary-only verdict — it reddens if the action ever becomes
    group-aware, forcing the verdict to be re-recorded with it.
  - PINS: menuItems.test (the N=1 plain-label + N=3 count pins, the
    technique gate + its single-selection liveness, the paste +
    measure-block invariance); editorStore.test (the duration
    group-awareness pin, the technique primary-only verdict pin); e2e
    (selection-gesture-group-menu.spec — the group menu's header +
    counts + gated technique + selection-kept pins).
- FR-12.8.3: **The active-state chrome and Escape (owner report,
  interaction-core lane).** The owner: "we should be able to escape
  out of the highlight square as that's distracting if you're playing
  the song or reading through the tablature. I'm thinking an escape
  can simply hide the square box but if you were to arrow in any
  direction or press a number then it'd re-highlight and perform the
  action since the active state only really changed the visible
  obviousness of what was selected."
  DECISIONS (recorded):
  - The ACTIVE-STATE chrome = the selection highlight box AND the
    edit-cursor marker — both are "the active state's visible
    obviousness" and both hide together (the primary highlight is the
    renderer's; the app withholds the renderer's selected note id
    while hidden — the visibility flag is app-level, the render lane
    stays untouched).
  - Escape's role ladder: the armed chord-library symbol claims
    Escape FIRST (P3.3); a live pointer gesture (marquee OR move —
    the review round extended the stand-down from marquee-only: the
    canvas sets the flag at BOTH activations, the gesture owns the
    screen) stands the hide DOWN (no-op);
    otherwise the FALLBACK role hides the chrome. Dialogs/menus/text
    editors claim the keypress BEFORE the layer (capture-phase
    dismissal + the form-target exemption) — their existing roles are
    UNCHANGED and take precedence.
  - The underlying selection/cursor STATE is untouched — hiding is
    not deselecting. The old "Escape clears the selection" role is
    GONE (deselecting happens via an outside-measure click, as
    before).
  - Escape while hidden is a NO-OP (recorded: re-showing on Escape
    would fight the hide).
  - RE-SHOW triggers (recorded list): every action that moves or acts
    — arrow landings (all five walks), the fret-digit action,
    clicks, drag arms, and the insert family (placeNoteAt /
    insertNoteAtCursor / insertRestAt). Boundary: clipboard ops,
    delete, undo/redo and structural edits do not toggle the hide
    (they neither move the cursor nor target the chrome).
  - The hide state is transient session state (the editCursor
    family): not persisted, reset on song/track swaps.
  - The click/arrow semantics this lane settled together (cross-
    references): clicking is targeting, not creating (FR-3.2.1's
    amendment — "clicking is targeting, not creating"); the
    single-note selection follows the cursor (FR-3.2.4's amendment).
- FR-12.8.4: **Rest selection chrome — NONE (owner bug report,
  interaction lane; screenshot specs/screenshots/rest_error.png).**
  The owner, verbatim: "I don't think the highlight bar is needed for
  a rest." His flow: the measure carries TWO half rests; clicking the
  SECOND rest "highlights in orange the timing that rest covers
  (which is not needed)"; then, while that highlight is visible,
  clicking ANYWHERE inside it (e.g. beat 4 of the rest's highlight
  bar) "selects the box at the bottom of the rest (the square shown
  in the screenshot)" — a small outlined square BELOW the staff.
  DECISIONS (recorded):
  - RESTS DRAW NO SELECTION CHROME AT ALL. The renderer's span-wide
    note-highlight band over a rest's covered timing is GONE (every
    duration family — the bar band and the centered band alike);
    the multi-selection overlay mirror returns null for rests, so
    the overlay family never paints a rest either. The
    `data-selected` attribute stays on the rest group as the STATE
    marker (the pins and the menu gates read selection through the
    store, not through chrome).
  - THE COVERING-SELECTION PREDICATE EXCLUDES RESTS: a rest is not a
    stringed note, so a cell inside a rest's span is a plain CELL —
    the cursor lands on it, placement/insert rows behave as free
    cells, the marquee arms like on any empty cell. The click-select
    path (with OR without modifiers) never addresses a covering rest
    from a span click. Rests stay selectable on their glyph box and
    via the keyboard walks (FR-12.8.3's owner request stands — the
    selection, not the chrome, is what died).
  - THE STRAY BELOW-STAFF SQUARE DIED AT ITS SOURCE, not at the
    marker: the square was the edit-cursor marker (cell-family box,
    one slot wide × one row high) parked on a rest's STORED string —
    a rest spans every string (03 §REST_FRET), its stored 0 is a
    fixture convention, and the display put that row at the bottom
    line. Both rest consumers of the cursor sync (the click fast
    path, the drag arm) now land the cursor on the POINTER's row;
    the marker itself just paints whatever cell it is given.
  - PROBE NUMBERS (the capture, specs/screenshots/rest_error.png,
    432×164 px): the staff lines sit at y ≈ 56/76/96/116/136 (FIVE
    lines; the rule at y 36 is a stray from the system above — review
    round 2 corrected the six-value list)
    (spacing 20); the band was the rest's note-highlight rect rows
    88–98 spanning the second rest's covered slots (onset column
    ≈ x 224 to the measure end); the square was 23×20 px at x
    213–236, y 126–145 — the edit-cursor box centred on the rest's
    onset column (gridX + 8 slots − half a slot) with its top edge
    half a row above the BOTTOM line (rowY = staffBottomY).
  - UNTOUCHED BY THIS LANE: the truncation planner
    (planRestInsertion / noteSpanCoversSlot — the PLACEMENT covering
    still counts rests, 9e80476 stands; a rest inserted at a cell
    inside a covering NOTE's span still truncates), restsForWidth,
    the glyph bodies, playback and core/tef.
  - PINS: unit — interaction.test.ts (a cell in a rest's span is a
    plain cell, coveringIndex null; a NOTE span still covers);
    e2e — rest-selection-chrome.spec.ts (the owner's flow end to end:
    no band on rest selection, no below-staff square on an in-span
    click, ctrl+click over a rest span selects nothing while the
    same gesture over a NOTE span still selects the covering note,
    and the note-covered truncation regression).

- **AMENDMENT (owner report, library-tags lane).** Owner questions
  (verbatim, first turn): "how would you edit tags? Would that be in
  the sidebar of the editor? How would import flows work to add tags
  at time of import? I'm sure we'd want to filter/search by tags...
  the idea of grouping by tags will take some living with". Owner
  rulings (verbatim, second turn): "the song settings dialog makes
  sense... and wouldn't hurt to allow them on the sidebar too since
  the song settings are present there as well. As far as filtering, I
  think a search should include searching tags, but if we add a
  dropdown type chip then that dropdown should just list all the tags
  in the system sorted of course." LANDED:
  - SCHEMA: `Song.tags` — a `string[]` on the song record, trimmed,
    non-empty and deduped ON WRITE (the one normalizer:
    src/app/library/tags.ts — trim, drop empties, exact-match dedupe,
    first-occurrence order; case-sensitive). Server: migration 0004
    adds `songs.tags JSON DEFAULT NULL` — EXISTING ROWS READ EMPTY
    (NULL decodes to []); the wire shape always carries `tags` as an
    array; bounds are backend-only hardening (≤ 64 chars/tag, ≤ 100
    tags/song — judgment calls, 400 `validation_error`). Tags ride
    the outbox payload + the sync feed like every other song field
    (the drain race guard compares them) and the backup envelope
    carries them under a VERSION BUMP (envelope version 2 — a
    version-1 file is refused, not silently untagged). TEF FILES
    STAY TAG-FREE: tags are library-level metadata, like the import
    meta — the .tef serializer is untouched.
  - SURFACES (two, ONE store action): the SongSettingsDialog gains a
    chip field (type + Enter creates on the song, × removes,
    suggestions from the library's tags) and the sidebar Song section
    wears the SAME chip field (the shared TagChipField component) —
    both dispatch the ONE store action (`editorStore.setSongTags`;
    the dialog routes the working song through
    `libraryStore.setSongTags`, non-working songs ride the cache
    write feed), so the two surfaces cannot disagree. Library rows
    wear MUTED CLICKABLE BADGES (click = filter by that tag — the
    dropdown is the accessible filter surface; the badge is a pointer
    convenience). Removing a tag NEVER removes the song; there is no
    global tag rename/delete surface in this lane (chips list tags IN
    USE — the suggestions prevent spelling drift).
  - LIBRARY FILTER: the toolbar gains a DROPDOWN-TYPE CHIP listing
    EVERY tag in the library SORTED (plain string sort — code-unit
    order, not locale), single-active filter + "All"; the SEARCH box
    ALSO matches tag names (the predicate is title/artist/tags
    space-joined — the server `?q=` mirror and the mock agree).
  - IMPORT: the TefImportDialog review panel gains ONE optional field
    "Tag this import as…" — applied to the WHOLE ready set on
    confirm, create-on-use, empty = untagged (the owner's import-time
    grouping moment; per-file tag inputs were rejected as noise).
  - DEFERRED (RECORDED, NOT BUILT): grouping-by-tag sections — the
    owner's "the idea of grouping by tags will take some living
    with" stands; the 06 ledger carries the deferral.
  - PINS: unit — store tag action (trim/dedupe/append/remove; undo
    rides ONE command), backup envelope round-trip WITH tags + the
    version bump, the search predicate includes tags, the dropdown
    vocabulary is sorted (mutation-proofed both), sync/outbox record
    fields + the drain race guard; e2e — the settings dialog add/
    remove rides the sync feed (the sync suite owns the server
    round-trip), sidebar editing the same action, row badge click
    filters, the dropdown lists sorted + filters, search matches a
    tag name, the import batch tag lands on the whole set; server —
    songs-tests.sh §17 (wire shapes + the legacy-NULL read path) +
    the PHP unit pins (normalizeTags/decodeTags/serializeSong).

- **AMENDMENT (owner report, artist-editing lane).** Owner report
  (verbatim): "I don't see a way to edit the Artist entry." VERIFIED
  GAP: the song record has ALWAYS carried the artist (03 `Song`;
  `src/core/model/types.ts`) — the wire shape carries it, the backup
  envelope carries it, and the library list/search/sort READ it
  (FR-1.2.1: the row displays it, `?q=` searches it, the P4 sort key
  orders by it) — but NO surface ever WROTE it: the settings dialog
  carried Title/Slug/Tags only, and the artist arrived solely from
  the import meta (FR-2.1). SHIPPED (the renameSong discipline,
  verbatim):
  - EDITOR STORE: ONE action `editorStore.setSongArtist(artist)` —
    NORMALIZES (trim; empty = UNATTRIBUTED: null, never '' —
    normalizeSongArtist, library/tags.ts is the one rule), NO-OP for
    an identical value (no undo entry, no autosave schedule — the
    padded re-save pin), undo rides ONE command (the
    `SongArtistEditTarget` sibling of the tags target — same
    edit-target pattern), and the AUTOSAVE commit carries the artist
    like songTitle (buildRecord + the subscription's comparison; the
    outbox payload + the drain PUT + the race guard already carried
    it — the sync plumbing needed no change). hydrateSong carries the
    record's artist (absent = unattributed) — the working song's
    attribution survives the swap like the tags do.
  - LIBRARY STORE: `libraryStore.setSongArtist(songId, artist)` —
    mirrors renameSong's shape: the WORKING song routes through the
    editor action + flush-before-reflect; a NON-working song writes
    the record via the sync write feed
    (`repo.writeSong({...record, artist, updatedAt})`); an identical
    value queues NOTHING; `load()` after; errors honest (the store
    carries them).
  - DIALOG: the SongSettingsDialog gains the Artist field next to the
    Title (`song-settings-artist-input`; trimmed by the store's
    normalizer; EMPTY ALLOWED — no validation error family beyond
    trim; hint: "Who performed it — empty leaves the song
    unattributed."). The `artistChanged` gate JOINS nothingChanged
    (raw comparison — a padded "identical" value reaches the store,
    and the store's no-op gate is what keeps it honest). Save
    dispatch order: title → artist → slug → tags.
  - SCOPE DISCIPLINE: the artist is displayed NOWHERE in the editor
    chrome today — NO display surface was added (the owner's gap is
    closed WHERE song properties live: the settings dialog; the
    library row already displayed the field — FR-1.2.1). The sidebar
    Song section keeps its title-only summary.
  - ALBUM — LATENT-FIELD FOLLOW-UP (RECORDED, NOT BUILT): album is
    the same latent gap (03 `Song` carries it; the wire + the backup
    envelope carry it) BUT nothing displays or edits it anywhere —
    an edit surface for an INVISIBLE field would be chrome without a
    window. Recorded in the 06 ledger as a follow-up: build the
    display surface FIRST, then the edit; do NOT silently ignore the
    field.
  - BACKUP ENVELOPE VERDICT: the entries ALREADY carried
    artist/album (03's entry shape — the parse/plan pins prove the
    read side), so NO version bump (the "no bump without need" rule;
    the bump belongs to the tags lane alone). The round trip is now
    pinned EXPLICITLY (backup.test.ts).
  - SERVER: UNTOUCHED — the artist column exists (migration 0001;
    VARCHAR(200)); create/update accept artist/album string-or-null
    on BOTH backends (the mock: handleSongCreate/handleSongUpdate +
    docs/mock-server.md; the real backend: SongService/SongsRoutes —
    songs-tests.sh §update already pins the artist update + the
    explicit-null clear). The mock and the real backend agree by
    construction (one wire contract); the sync e2e pin runs against
    the real system of record.
  - PINS: unit — editorStore action (trim; empty = unattributed;
    identical no-op mints no undo entry; undo rides ONE command;
    hydrate carries the artist), libraryStore routing (working song
    → editor action + flush; non-working → the write feed; identical
    → nothing queued; empty clears to null), autosave (the record
    carries the artist; an identical value schedules nothing;
    hydration seeds the field; clearing commits null), backup
    envelope artist/album round trip (no bump); e2e (sync suite) —
    the dialog surface (row cell updates on save; the edit rides ONE
    undo entry; an identical padded re-save mints NO undo entry; the
    undo restores the stored attribution) + the server round trip
    (edit → server like title; clear → explicit null; the field
    prefills from the pulled record).

- **AMENDMENT (owner request, comments/copyright lane).** Owner
  request (verbatim): "and I think there should be comments and
  perhaps copyright as well." + the reference note (verbatim):
  "BAN-AngelineBaker-Bas.tef has comments, artist, and title in the
  TEF file source for reference". VERIFIED GAP: the TEF header's
  comments/copyright fields arrived at import and rode the DEVICE-
  LOCAL sidecar only (tefImportMeta — not synced, not backed up,
  invisible in-app, uneditable); in-app songs had neither; export
  re-emitted the sidecar values. The fixture probe pins the header
  shape (title/comments/artist are the reference file's three
  NUL-terminated Family B fields). SHIPPED (the artist lane's
  discipline, verbatim — the fields are song-record metadata now):
  - RECORD SCHEMA: optional `comments` + `copyright` strings on the
    song record (03 `Song` + CachedSongRecord + the wire shapes +
    OutboxPayload + BackupSongEntry): trimmed on every write
    surface; EMPTY = ABSENT (null, never '' — normalizeSongComments /
    normalizeSongCopyright, library/tags.ts is the one rule).
    SERVER: migration 0005 (comments VARCHAR(2000) + copyright
    VARCHAR(200), DEFAULT NULL — existing rows read ABSENT without a
    backfill; the VARCHAR widths MIRROR the validation caps); caps
    2000/200 with honest 400s mirroring the tags caps (the mock
    carries the same ceilings — code-point counting, the 085e5a4
    parity); sync outbox payload / drain PUT+POST / delta-pull apply /
    conflict-overwrite re-PUT / race guard (localStatesMatch compares
    them — the mid-window edit holds) all ride like artist/album.
  - EDITOR STORE: ONE action per field (setSongComments /
    setSongCopyright — normalize, no-op on identical, undo rides ONE
    command each: the SongCommentsEditTarget / SongCopyrightEditTarget
    siblings of the artist target), hydrateSong carries the fields
    (absent = no record value), the autosave commit carries them like
    songArtist (buildRecord + the subscription's comparison).
  - LIBRARY STORE: setSongComments/setSongCopyright route the working
    song through the editor actions + flush, non-working songs through
    the cache write feed; identical values queue nothing; empty
    clears to null. duplicateSong copies the fields (the copy is the
    SONG; the sidecar is per-song — the legacy fallback does not
    transfer, recorded).
  - DIALOG: the SongSettingsDialog gains the COMMENTS textarea
    (comments run long; multi-line — `song-settings-comments-input`)
    - the COPYRIGHT input (`song-settings-copyright-input`), hints in
      house tone; the gates JOIN nothingChanged (RAW comparison — the
      artist posture). Save dispatch order: title → artist → comments →
      copyright → slug → tags.
  - IMPORT/EXPORT PRECEDENCE (the ruling — 04 §header mapping carries
    the full record): import writes the header comments/copyright onto
    the RECORD (not just the sidecar); the sidecar's scope narrows to
    notes/url/lyrics/extras ONLY; export precedence = the RECORD value
    wins, falling back to the sidecar for legacy songs (sidecar-only
    imports keep fidelity forever); after any edit the record wins.
    Legacy songs are NOT migrated on read. The Family B info-block
    field-mapping ruling (field 2 = comments, field 3 = author — the
    owner-reference fixture) landed in the v2 parser; the pre-lane
    hypothesis (field 2 = author) is superseded, the goldens + the
    ER-1 family-b artifact regenerated (author/comments-swaps-only
    diff; ER1-CHECKLIST.md records the owner re-open).
  - BACKUP ENVELOPE: THE VERSION RULING (the task's "bump iff
    strict" test, made by reading the parser): the version gate is
    STRICT (a mismatch is refused before the entries are read) while
    the entry parse is LENIENT (unknown keys ignored) — additive
    fields WITHOUT a bump would be SILENTLY dropped by an older build
    on restore, the exact failure mode the 1→2 tags bump existed to
    prevent. BUMP to version 3; the mirror is the precedent's
    accepted cost (this build refuses version-2 files with the honest
    version error — backup.test.ts pins the ruling both ways).
  - SERVER: migration 0005 + SongService (the caps + create/
    persistUpdate carry the fields + serializeSong ALWAYS emits them —
    NULL legacy rows read as the wire null) + SongsRoutes (create/update
    validation: string-or-null + the width caps, appended AFTER tags —
    the mock's pinned order untouched). The mock agrees by
    construction (handleSongCreate/handleSongUpdate + publicSong +
    the same ceilings; smoke.sh pins it).
  - PINS: unit — the record normalizers (trim/empty-absent/defensive),
    editorStore actions (no-op/undo-one-command/hydrate), libraryStore
    routing (both branches + identical no-op + empty-clears), autosave
    (record ride + identical-no-schedule + hydrate-seeds +
    null-clear), sync (payload/drain/merge/race-guard/overwrite/pull
    apply), backup envelope (the version ruling + round trip + parse
    normalization), export precedence (record wins; sidecar fallback;
    neither → omitted; the narrowed sidecar scope), the wire round
    trip (toSong + create/update omission), the REFERENCE FIXTURE PIN
    (import Ban-AngelineBaker-Bas.tef → record comments == "Basic
    Banjo,Key of D, Drop C Tuning- Capo 2", copyright absent, artist
    "[third-party arranger]"); server — the PHP unit pins (serializeSong +
    the caps) + songs-tests.sh §18 (the wire shapes + caps + the
    ?q= scope discipline + the legacy-NULL read); e2e (sync suite) —
    import → export → parse-back (the owner reference shape), dialog
    edits → export → parse-back (the record wins after any edit), and
    the server round trip (edit → server; clear → explicit null;
    prefill from the pulled record). The serializer round-trips
    already (the existing pins stay).

- **AMENDMENT (owner ruling, sidebar song-metadata lane).** Owner
  ruling verbatim: "should the artist and perhaps other fields also
  be on the sidebar in the editor?" — agent ruling: the sidebar Song
  section grows Artist + Copyright beside the tag chip field; title
  stays the section heading field; comments stay dialog-only; album
  stays latent; slug stays dialog-only. Owner approved the ruling
  verbatim: "ok, make it so." SHIPPED (the artist lane's discipline,
  verbatim — NO new semantics anywhere):
  - SIDEBAR SONG SECTION (FR-12.3): two compact editable inputs —
    ARTIST (`sidebar-song-artist-input`) + COPYRIGHT
    (`sidebar-song-copyright-input`) — beside the existing tag chip
    field (the chip field keeps its place; the inputs sit directly
    after it). House field styling: the title row's pattern (prop-key
    - full-width input — `.prop-row`), compact at the sidebar's
      252px column; no overflow at narrow widths (the layout pin).
      Commit posture mirrors the title field: the draft stages, blur/
      Enter commits.
  - SAME ACTION, NO SECOND SEMANTICS: the inputs dispatch the SAME
    editor store actions the settings dialog routes the working song
    through — `editorStore.setSongArtist` / `setSongCopyright`
    (libraryStore.setSongArtist / setSongCopyright are the dialog's
    routing wrapper to the same actions; the sidebar dispatches them
    directly, exactly like the sidebar chip field dispatches
    setSongTags). MUTATION-PROOFED: dispatching a different action
    from the sidebar reddens the cross-surface pins (tried in the
    sandbox — both pins red, reverted).
  - EMPTY POSTURE (the ruling): empty = unattributed/absent (null,
    never '') — the store's normalizers own the rule (normalizeSong
    Artist/Copyright — trim; empty = null); the inputs show '' for
    absent and the store degrades identically to the dialog route
    (the no-op gate: an identical re-commit mints no undo entry and
    schedules no commit).
  - UNDO + AUTOSAVE: undo rides the existing one-command targets
    (the SongArtistEditTarget / SongCopyrightEditTarget siblings —
    one dispatch = ONE undo entry, the existing store pins cover
    the actions); autosave rides like every record field (the
    debounced commit carries the fields — the sidebar route does NOT
    flush like the dialog route; the ruling: "autosave rides like
    every record field").
  - FIELD POSTURES (the ruling, recorded): TITLE stays the section's
    heading field (editable, blur/Enter — unchanged). COMMENTS stay
    DIALOG-ONLY — long-form text is bad ergonomics in a narrow
    sidebar (the ruling; the textarea keeps its dialog home). ALBUM
    stays LATENT — no display surface anywhere (the 06 follow-up
    stands: build the display surface first, then the edit). SLUG
    stays DIALOG-ONLY — technical plumbing with the validation
    family (FR-1.2.5) that lives with it.
  - PINS: unit — the existing store pins hold the actions' contract
    (normalize/no-op/undo-one-command/hydrate for artist + copyright;
    no extension needed — the sidebar rides the same actions); e2e
    (local suite, tests/e2e/sidebar-song-metadata.spec.ts) — the
    surface: inputs render + start empty (absent posture), commit on
    blur/Enter, ride ONE undo entry each (undo restores, redo
    re-applies), identical re-commit is a no-op (one undo empties
    the stack), and the narrow-column layout pin (no horizontal
    overflow in the sidebar section at 480 drawer + 720 column; the
    inputs match the title row's height — no row-height blowout);
    e2e (sync suite, tests/e2e-sync/sidebar-song-metadata.spec.ts) —
    the CROSS-SURFACE proof: sidebar artist edit → the library row's
    artist cell updates + the dialog prefills the SAME value (one
    source of truth across surfaces; the record carries the edit via
    the debounced autosave); sidebar copyright edit → the RECORD
    field carries it + the dialog prefill matches (light — the TEF
    export's record → header mapping stays unit-pinned).
  - CHIP-FIELD WRAP TREATMENT (found by the relocated extreme-tag
    pin): the sidebar's 480 chip leak was latent (the 085e5a4 pin
    that should have caught it was born red — phantom testid; the
    record lives in 06). `.tag-chip` wears the wrap treatment —
    min-width: 0 + overflow-wrap: anywhere (the badge's pair) PLUS
    max-width: 100%, a superset the badge does not carry (review
    round a5fa015 corrected the lineage) — an extreme tag wraps
    inside its chip instead of leaking the row; the library-row-
    badge geometry witness moved
    to the sync suite (the library is account-gated — the local pin
    could never pass there).

## Non-goals reminder

See 01: no real-time collaboration in v1; standard staff notation for
fretted instruments deferred; piano/keyboard instruments removed from
scope in v0.11.

## Dev plan

No separate stage plan: each feature is tagged with its roadmap phase
(P1–P4), which 06 decomposes into work items; PRs satisfy the cited
FR/IR/ER IDs per the 06 phase-gate process.

## Open Questions

- [x] Q1: ~~Touch fret-pad ergonomics~~ — **resolved in v0.12 (de-gated
      execution):** the usability prototype is approved work gated to P3.6;
      pass bar (approved): 5 users place 10 notes error-free on a
      phone-width viewport, recorded in the P3.6 exit evidence. Recruit the
      5 testers during Phase 2 so P3.6 is not blocked on logistics.
- [x] Q2: ~~Measure auto-fill in P1~~ — **resolved in v0.10: manual
      placement for P1**; auto-fill lands in P3 (06 P3.6, FR-3.2.3).
- [x] Q3: ~~Piano notation style~~ — **withdrawn in v0.11: piano removed
      from scope** (01). Grand-staff/two-Voice design preserved in 03 Q3 as
      the reference if ever revisited.
- [x] Q4: ~~Capo display convention~~ — **resolved in v0.12 (decision
      process pinned; the decision itself is gated):** absolute vs. relative
      fret numbers is settled by the TablEdit parity check (owner has
      TablEdit), scheduled in P0.2 — corpus assets: `Ban-AngelineBaker-Bas.tef`
      ("Capo 2") and `Glory To His Name - C Position .tef` (position-named).
      Must be settled before P3.6 (capo UX finalization); P1.6 note entry
      does not depend on it, so FR-8.1.4 is not blocked.
- [x] Q5: ~~Share-to-user recipient identity~~ — **resolved in v0.5:
      username.**
- [x] Q6: ~~Public discovery~~ — **resolved in v0.5: link-only for now;**
      browsable listing is a possible future addition.
- [x] Q7: ~~Default `.tef` download~~ — **resolved in v0.5: enabled by
      default; owner can disable per song or account-wide.**
- [x] Q8: ~~Email required at registration?~~ — **resolved in v0.6:
      required, verified via link** (Gmail SMTP relay).
- [x] Q9: ~~Username rules~~ — **resolved in v0.6: Linux-style rules,
      permanent (no rename)** — see FR-1.1.1a.
- [x] Q10: ~~Song slug stability~~ — **resolved in v0.6: assigned at
      creation (auto-derived from title), editable thereafter; old slugs
      redirect** (slug history kept server-side — 03 `Song.slug`).
