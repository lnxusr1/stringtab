---
status: active
description: Index, conventions, and status table for the numbered spec documents in specs/.
---

# Specifications — StringTab

A browser-based, PWA tablature editor in the spirit of tunefox.com, with
TablEdit (tabledit.com) as the functionality baseline: multi-instrument
editing (guitar, bass, mandolin, banjo — piano removed from scope, v0.11),
**server-backed accounts —
log in from any browser to reach your library** — `.tef` (TablEdit format)
import/export, and offline editing with sync via the LAMP backend.

## Document index

| #   | Document                                                     | Purpose                                                            |
| --- | ------------------------------------------------------------ | ------------------------------------------------------------------ |
| 01  | [01-vision-and-scope.md](01-vision-and-scope.md)             | What the app is, who it's for, what's explicitly out of scope      |
| 02  | [02-architecture.md](02-architecture.md)                     | Tech stack, PWA strategy, offline-first design, account/sync model |
| 03  | [03-data-model-and-storage.md](03-data-model-and-storage.md) | Entities, persistence (IndexedDB), account isolation               |
| 04  | [04-tef-file-format.md](04-tef-file-format.md)               | `.tef` format research, import/export strategy, validation         |
| 05  | [05-feature-specifications.md](05-feature-specifications.md) | Detailed feature requirements by area (editor, library, accounts)  |
| 06  | [06-roadmap-and-phases.md](06-roadmap-and-phases.md)         | Build phases, milestones, acceptance criteria                      |

## Conventions

- Each spec is numbered `NN-slug.md` and stays self-contained.
- **Unnumbered notes files:** `specs/tef-format-notes.md` (Phase 0
  deep-dive output — 06 P0.2) is exempted from the `NN-slug.md`
  numbering, the frontmatter requirement, and the `Doc revision` rule:
  it is working notes, not a spec, and carries no status. It is
  load-bearing but referenced, never normative — the pinned format
  details it holds (duration unit base, banjo drone index, Family A
  export variant) are cited by 01/03/04/05/06, and the numbered specs
  remain the contract.
- **YAML frontmatter is required** on every spec doc:
  - `status`: `proposed` | `active` | `superseded`. Docs start as
    `proposed`; a doc becomes `active` when the phase implementing it
    starts; superseded docs must name their replacement.
  - `description`: a one-sentence summary of what the doc covers.
- **Two numbering schemes:** the "Doc revision: v0.x" line tracks spec
  revisions; product versions (`v0.1.0`, `v1.0.0`, …) are the tags cut per
  06 phase gates. They are unrelated. Each **numbered** doc carries its
  own `Doc revision` line and bumps it independently — the index (this
  file) is exempt from the revision-line rule: the revision log below is
  its canonical history. The log
  uses the same `v0.x` notation as _round labels_ for cross-document
  changes — a log entry names the round, not a shared doc version.
- Requirements use **MUST / SHOULD / MAY** (RFC 2119 style) so acceptance
  criteria in the roadmap can reference them directly.
- Open questions live in an "Open questions" section at the bottom of each
  doc; resolve them by editing the doc in the PR that answers them.
- Specs are living documents: update them in the same branch/commit as the
  code they govern, and note the spec version/date in the commit message.

## Status

| Document | Status   |
| -------- | -------- |
| 01       | active   |
| 02       | active   |
| 03       | proposed |
| 04       | active   |
| 05       | proposed |
| 06       | active   |

## Revision log (newest first)

- **v0.33 — owner TablEdit session (v3.05 a1): drone tab-line + equivalence
  confirmed; capo parity closed; bend/release convention pinned** —
  notes §8 drone pin: tab-line order confirmed (drone bottom, top = high
  D; matches mockup) + drone-0 ≡ 1st-fret-5 equivalence owner-confirmed;
  new §11 records capo convention (as-written frets + measure-1 “cN”
  annotation — closes Q4/FR-8.1.4/P0.2f), bend/release convention
  (fractions in whole-tone units; release = separate down-arrow + fraction
  event, never a return path), and TablEdit version v3.05 a1; 05 FR-4.1 +
  FR-12.6.3 rewritten for the separate-release convention; mockup m5 gets
  a separate release glyph; 06 P0.2 status updated (P0.2f closed, P0.2d
  partial).
- **v0.32 — Phase 0 build-out: scaffold (P0.5), framework spike (P0.1),
  mock server (P0.6), renderer note (P0.7), Lighthouse pin** — repo-root
  Vite+TS+Preact scaffold per 02 layout (placeholders for core/model, edit,
  instruments, tef, layout; server/, workers/, storage/, pwa/), vite-plugin-pwa
  with dev SW, Vitest + Playwright + ESLint 9 + Prettier, CI workflow,
  `.env.example`; local gates green (lint/typecheck/5 unit tests/build/e2e
  smoke). Spike (spikes/): Preact 6,826 B gz vs Svelte 17,913 B gz
  (+162.42%) — tie-breaker never in play, both pass hit-test + context-menu
  checks in headless Chromium; stay on Preact (recorded in 02 table +
  spikes/RESULT.md). Mock server (tools/mock-server + docs/mock-server.md):
  full P2-relevant contract in memory, 97-check smoke green. Renderer note
  docs/renderer-starting-point.md. Lighthouse 13.9.1 pinned with custom
  “Moto G Power” deviceEmulation + “Slow 4G” throttling in
  tools/lighthouse/preset.cjs, FCP metric pinned (02 table). 06 statuses +
  P0 exit criteria updated; State=Zustand and IndexedDB=thin custom wrapper
  resolved in 02 table.
- **v0.31 — P0.2 probe round: tef-probe landed, corpus scans closed,
  deep-dive notes written** — new unnumbered working-notes file
  `specs/tef-format-notes.md` (families + layouts, catalog of section/
  chord/key/capo/tuning strings, technique-scan negative, the three pins
  and their gates — all OPEN pending owner cross-checks); probe
  `tools/tef-probe/probe.py` + per-file dumps + SUMMARY committed under
  `fixtures/tef-samples/probe-output/` (P0.2a); whole-file magic scan of
  Family B closed at zero hits (P0.2c); structural decode pass on
  mountain_music recorded (P0.2b partial — audible verification
  owner-pending); chord/section catalog done (P0.2e); ANALYSIS.md checklist
  updated; 06 P0.2 status line and 04 blockquote point at the notes +
  probe.
- **v0.30 — F12 mapped into 06 phase gates; new P1.10 editor-shell item** —
  06: every F12 direction FR now cited at the work item that owns it
  (P1.4/1.5 grid·ruler·stems·separators, P1.6 affordances, P1.8 autosave
  stance, P2.4 sync dot, P2.5 account menu, P2.8 download, P2.9 switcher,
  P2.10 install, P3.2 glyphs, P3.3 chord centering + library, P3.4 sidebar
  track UI, P3.5 read-only stripping + share, P3.6 header actions, P4
  transport); new work item **P1.10 — Editor shell & chrome** (five-zone
  scaffold, FR-12.1–12.3 containers) sequenced before E2E/validation;
  former P1.10/P1.11 renumbered **P1.11/P1.12** (exit criterion updated);
  P1 exit criterion now includes the P1-tagged F12 items.
- **v0.29 — mockup codification: F12 editor shell & canvas conventions;
  transpose withdrawn; drone rendered as a normal string** — 05: new
  directional section F12 (shell zoning, status bar, sidebar, canvas grid
  & ruler, stems/beams/values, technique glyphs, separators & gutters,
  selection affordances) sourced from the static mockup
  (`mockup/index.html`), which fixes look/vocabulary only — pixel values
  are illustrative, geometry derives from the document model; FR-3.3.3
  (transpose) withdrawn — tab is positional, transposition demands
  unplayable frets, key signature remains metadata (FR-3.1.2); FR-8.2.2
  amended — the banjo drone renders as a normal string (its distinct
  nature is a data property: course grouping, TEF); FR-3.4.1/3.4.2/4.1–
  4.3/11.1 cross-reference F12 for pinned glyphs/rules. 05 Doc revision
  v0.26 → v0.27.
- **v0.28 — post-round-13 clarification (owner decision): time-signature/
  key representation pinned (song-wide document-level lists)** — 03:
  `TabDocument.timeSignatures` declared the song-wide AUTHORITATIVE
  change list (measure-anchored, applies to all tracks — consistent
  with `tempo`/`chords`); new `TabDocument.keySignatures` (same rule)
  replaces `Measure.attributes.key`; `Measure.attributes` removed — the
  effective per-measure value is computed by the layout engine (P1.4),
  never stored per measure; new Notes-on-fidelity bullet records the
  rationale (one source of truth for undo UR-1..2, whole-document
  outbox snapshots Q6, RT-2 deep-equal 04) and notes the TablEdit-side
  storage question as a P0.2 decode item. 05 FR-3.1.2 storage citation
  re-pointed (`Measure.attributes.key` → `TabDocument.keySignatures`).
  Doc revisions bumped: 03 v0.25, 05 v0.26.
- **v0.27 — spec-review round 13 applied (clarification answers C1–C4 +
  recommended defaults):** C1 (viewer `.tef` download is server-side):
  new `GET /api/public/@{username}/{songSlug}/tef` endpoint in the 02
  contract (server-serialized via the 04 serializer — never
  client-side; grant resolution per FR-10.2.5; the effective
  `allowDownload` permission gates the response — disabled → new 403
  `download_disabled` in the 02 error set; `PUBLIC_RATE_LIMIT_PER_MIN`
  bucket; owner downloads never gated), share endpoints gain the
  `allowDownload` body field + new `PUT /api/songs/{id}/share/{shareId}`
  override update, and the learn response carries the effective
  `allowDownload` flag; 03 Share comment, 05 FR-10.1.3/FR-10.2.3, and
  06 P3.5 + P3 Sharing exit aligned (sub-decision pinned: the per-song
  toggle sets/clears the override on all of the song's current
  grants). C2 (key signatures in v1 scope): FR-3.1.2 extended (tempo +
  time signature + key signature per song; mid-song changes P3; tab-only
  display treatment pinned at P1.5; TEF round-trip) — per-song key
  setting thereby enters the P1 demo bar (06 P1 exit set unchanged; the
  P3.4 citation is now accurate); 01 in-scope features list gains key
  signatures. C3: 01 "Save As" pinned as the per-song "Download .tef"
  of 05 FR-2.2.1. C4 (owner-confirmed): the 4-string banjo entry is not
  required for the P1 demo bar — the GDAE-variant carve-out alone
  satisfies it (01/05 FR-8.1.2/06 P1 exit aligned); the entry ships once
  its pitches are confirmed. C5 default: the ~50 MB LRU cap stays
  policy-only storage hygiene; the "offline available" pin option moves
  to the post-v1 backlog (03 Q5 amended; 06 backlog entry added). C6
  default: the 01 first-paint benchmark metric pinned to First
  Contentful Paint (FCP), recorded at P0.5 (01/02/06 P0.5 + P0 exit +
  P3.8/P3 exit aligned). Bundled one-liner minors: RT added to the 06
  phase-gate requirement-ID list; FR-1.1.3 mirrors the server-side
  current-password requirement on account deletion (02); 04 "P0.2a–e"
  range corrected (effects/techniques catalog is P0.2h); token-row
  housekeeping pinned (03 Token + 06 P2.2 — scheduled purge of
  expired/consumed rows). Not applied (deferred to later passes):
  request/response body schema table (m5), displayName limits (m8),
  slug-derivation fallback (m9), NFR-2 measurement protocol (m10). Doc
  revisions bumped: 01 v0.20, 02 v0.27, 03 v0.24, 04 v0.20, 05 v0.25,
  06 v0.25.
- **v0.26 — spec-review round 12 applied (fixer pass over the round-11
  review — final polish round, H1–H6):** H1 kills the G5 residue for
  real: 05 FR-8.1.4 now quotes 06's P1 demo-bar criterion verbatim
  ("Every P1-level FR in 05 F3.1–3.4 and F8.1–8.2 demoable in a
  recorded walkthrough"), the capo gloss kept outside the quote — the
  v0.25 re-point had left a paraphrase where a verbatim quote was
  required; H2 scopes 02's sharing bullet (public songs to anonymous
  viewers, user grants to the named grantees — 05 FR-10.2.5),
  replacing the unscoped shared-viewer phrasing; H3 closes the
  anonymity cluster in 05 FR-10.2.1 ("opens a public song — or one
  shared with them"); H4 sharpens 06's P3 Sharing exit evidence (grant
  "listed in the owner's grants UI (FR-10.1.4)" instead of "appears";
  plus the FR-10.2.5 negative case: non-grantee — incl. anonymous —
  opening a user-granted URL gets 404 `song_not_found`, grantee with a
  session sees it read-only); H5 corrects 06's P0.2 output gate
  mapping (duration unit base gates P1.1, banjo drone index gates
  P1.2, Family A export variant gates P2.7 — per 01 Q1 / 04 Q1 / 03,
  the export variant gates the P2.7 serializer, not the P1.1/P1.2
  parser gates); H6 aligns 02's share-lookup enumeration wording with
  its own registration-probe framing (username probing via
  `user_not_found` remains possible but rate-limited — accepted
  residual — rather than "must not be able"). Doc revisions bumped:
  02 v0.26, 05 v0.24, 06 v0.24.
- **v0.25 — spec-review round 11 applied (fixer pass over the round-10
  review):** sharing-anonymity contradiction cluster closed — FR-10.2.5
  is now the single pin for grant resolution: 01 success criterion +
  in-scope + Q5, 05 F10 intro + FR-1.1.4, and 02 §Sync model all scope
  anonymous read-only access to public grants (user grants require the
  grantee's session; non-grantees get 404 `song_not_found`); 02 learn
  endpoint names its rate-limit bucket (`PUBLIC_RATE_LIMIT_PER_MIN`
  covers all `/api/public/*` requests, authenticated or not — 02 Q7 +
  `.env.example`) and `SHARE_LOOKUP_RATE_LIMIT_PER_MIN` is defined as
  the username-resolution step inside `POST /api/songs/{id}/share`;
  "user-granted songs never appear in `GET /api/songs`" scoped to the
  recipient's list; `GET /api/auth/verify` Origin-check exemption
  pinned (top-level email-link navigation carries no Origin header;
  CSRF exposure bounded by single-use tokens + session regeneration;
  the query-string token may be captured by access logs — accepted for
  single-use TTLs); registration relay-failure behavior pinned (account
  persists unverified — no rollback — 502 `email_send_failed`; the
  FR-1.1.1 re-send is the recovery route — 02 + 05); FR-1.1.1a
  availability check pinned inside `POST /api/auth/register` (no
  pre-check endpoint in the v1 contract); mandolin preset shortfall
  carved out in 06 P1 exit (ships Standard GDAE; octave variants once
  P1.2 pins the course pairing — banjo carve-out unchanged); 05
  FR-8.1.4 capo reference re-pointed to the real 06 P1 demo-bar wording
  (fake quote struck); 4-string banjo confirmation source named
  (TablEdit documentation / owner knowledge, recorded in
  `tef-format-notes.md` during P0.2 — 05 FR-8.1.2); 06 P2 Library exit
  gains FR-1.2.5 (slug edit + `slug_taken` demoable at P2; the
  redirect half lands with P3.5); Lighthouse benchmark re-worded
  ("named device descriptor + throttling preset"; P0.5 must verify
  built-in or define custom deviceEmulation/throttling config —
  01/02/06); privacy-policy draft notes the account export contains
  the account's email; README corrected in place: the v0.24
  registration-collision references are 03/05/06 (01 never referenced
  them) and the Conventions tef-format-notes citation list gains 05
  (01/03/04/05/06). Doc revisions bumped: 01 v0.19, 02 v0.25, 05
  v0.23, 06 v0.23.
- **v0.24 — spec-review round 10 applied (fixer pass over the round-9
  review):** registration collisions pinned (02 error set gains
  `email_taken` + `username_reserved`; disclosure scoped to the
  registration commitment flow — anti-enumeration stays on the
  discovery flows; 03/05/06 referenced (06 P2 auth proof lists both);
  reset-token validity pinned (02 confirm endpoint + new 400
  `reset_token_invalid`; the 03 Token comment no longer punts to the
  FR-1.1.6 relay-failure path — that path covers relay outages);
  share-target lookups gain their own rate-limit bucket
  (`SHARE_LOOKUP_RATE_LIMIT_PER_MIN` = 30 — 02 + `.env.example`;
  `GET /api/auth/verify` explicitly inside the auth limit); `?since=`
  delta semantics pinned (inclusive `>=` boundary, `updated_at`
  DATETIME(3), tombstone writes bump `updated_at`, idempotent re-apply
  — 02 §Backend/§Sync model + 03 SY-3; strictly-newer rejected: equal
  timestamps could silently skip updates); localStorage outbox-mirror
  quota behavior pinned (best-effort mirror; `QuotaExceededError` → IDB
  write proceeds, IDB-only durability + warning — 02 §Sync model +
  03 SR-2); 06 P0 exit gains the lockfile/versions checkbox; 04 Family
  B field order softened to unconfirmed (2026-12-20 ANALYSIS.md
  byte-check addendum; confirmation is P0.2a); TuxGuitar/tunefox
  `.tef` import claims flagged unverified (new P0.2g — 04 claims
  struck/amended if a tool cannot import); tuning-preset strings pinned
  per instrument (05 FR-8.1.2 owns the list; banjo reconciled to the
  corpus "Open G gDGBD" label — the "5-string GDAE w/ drone" wording
  struck, WhenTheRoll "in GDAE" recorded as a per-file annotation
  pinned in P0.2; bass presets enumerated 4/5/6-string; 01/03/06
  reference the pin); technique-bearing corpus samples may not exist
  (new P0.2h check → synthetic technique fixtures; P3.2/P3 exit
  re-pointed); kill-tab persistence criterion given a measurable
  protocol (≥2 s debounce elapsed or post-flush-hook kill; in-window
  hard-kill loss documented as accepted residual — 06 P1 exit);
  FR-8.1.4 capo phase split stated (storage P1 + in the P1 demo bar;
  convention settled P0.2f; UX finalization P3.6 — 05 + 06 P3.6
  re-pointed); Lighthouse first-paint benchmark pinned (devDependency +
  version recorded at P0.5 with the lockfiles; Moto G Power descriptor
  - 'Slow 4G' preset — 01/02/06); session-fixation hygiene added (02
    Session design — ID regenerated on login/privilege change); backup
    envelope `account` field defined (provenance-only; cross-username
    restore allowed, share URLs not rewritten — 03); Phase 2 subtitle
    "(tunefox parity milestone)" → "(server-backed accounts milestone)"
    (06); 02 Q7 document limit written as "2 MiB (2,097,152 bytes)" to
    match `MAX_DOCUMENT_BYTES`; FR-2.2.1 notes browser multi-download
    permission behavior (05); resend-verification anti-enumeration
    pinned (identical response for unregistered/already-verified emails
    — 02 + 05 FR-1.1.1); `specs/tef-format-notes.md` status clarified
    (unnumbered notes file, exempt in Conventions; 06 P0.2 output);
    README Conventions exempt the index from the per-doc `Doc revision`
    line; src/README.md directory tree aligned with 02 (partial —
    `tests/`+`tools/` at repo root); 01 "last-writer-wins" aligned with
    02's actual mechanism (409 + explicit user choice). Doc revisions
    bumped: 01 v0.18, 02 v0.24, 03 v0.23, 04 v0.19, 05 v0.22, 06 v0.22.
- **v0.23 — spec-review round 9 applied (combined all-docs review):**
  share-endpoint auth pinned (02 learn endpoint resolves the grant:
  public → open; user-grant → grantees' session required, non-grantees
  get 404 `song_not_found` — new code in the 02 set; new FR-10.2.5 in
  05, incl. URL-only access for user-granted songs); auth storage modeled
  (03 Account gains `passwordHash` + `emailVerifiedAt` + username
  uniqueness; new 03 `Token` entity — hashed, single-use, expiring; 02
  schema summary + 06 P2.1 gain the `tokens` table); error-contract
  code→status mapping added (02 — 409 is no longer version-conflict-only;
  502 `email_send_failed`); banjo/mandolin string-index mapping pinned
  where unambiguous (03 fidelity notes), the banjo drone index deferred
  to `tef-format-notes.md` (P0.2, before P1.2) — the old "index 4" claim
  was provisional; FR-7.3 split → FR-7.3 theme (P3) / FR-7.4 shortcut
  overlay (P2; 06 P2.10 re-pointed); 02 directory layout gains `tools/`
  (06 P0.2a); `@vitest/coverage-v8` added to 02 Additional dependencies;
  share-target enumeration note (02 share endpoints); 03 slug "fixed at
  creation" → "assigned at creation … editable thereafter"; v1-timing
  wording aligned (01 description + 06 versioning note — v1.0 declared
  after the Phase 3 soak); privacy-policy draft mentions the outbox
  mirror; ANALYSIS.md gains dated byte-check addenda (Family A magic
  verified ×8; post-magic bytes look structured, not a version digit;
  tab-dooley field order; partial Family B magic scan 3/12). Doc
  revisions bumped: 01 v0.17, 02 v0.23, 03 v0.22, 05 v0.21, 06 v0.21.
- **v0.22 — spec-review round 8 applied:** verification re-send pinned
  (02 contract `POST /api/auth/resend-verification`; FR-1.1.1 + the
  `email_unverified` screen affordance; P2.2 scope; auth-proof evidence);
  password policy FR-1.1.7 added (≥12 chars, no composition rules;
  `password_too_weak` in the 02 code set); `email_send_failed` gloss
  re-pointed (registration send + FR-1.1.1 re-send; retry/contact-support
  fallback); 02 diagram "per-account namespaced" → "account-scoped"
  (03's scoping note updated to match); drain/pull trigger vocabulary
  unified (03 SR-3 ↔ SY-3); delete-op outbox payload clarified (no
  snapshot — the server tombstones by `songId`); 03 unit-base
  cross-reference trimmed (the `tef-format-notes.md` pin is already
  named); FR-11.1 "above the staff" → above the tab lines/staff; P3
  Responsive exit gains the 05 Q1 5-user pass bar; `.env.example`
  `AUTH_RATE_LIMIT_PER_MIN` comment matches the 02 scope; fast-check
  named for RT-2 (02 deps + 04); `docs/mock-server.md` marked as a P0.6
  deliverable; Conventions note on per-doc revision numbers.
- **v0.21 — cosmetic follow-up (round 7):** 02 directory-layout comment
  for `server/` now reads "auth + songs + account endpoints" — aligns the
  sketch with the API contract and the P0.6 mock-scope wording.
- **v0.20 — spec-review round 6 applied:** quarantine↔404 interaction
  pinned (03 SY-7: a quarantined `create` holds — not drops — the song's
  later ops; re-queue re-snapshots cache state so edits survive;
  discarding the create drops held ops behind explicit confirmation;
  SY-4 cross-ref added; 02 Sync-model summary updated); 02 mock-scope
  wording "account settings" → "account endpoints" (matches 06 + the
  `/api/account*` glob); `email_send_failed` gloss clarified
  (verification re-sends only; reset failures logged server-side per the
  anti-enumeration rule); error-contract "stable" redundancy fixed
  ("not renamed or removed once shipped"); 03 "IR-registry" pseudo-ID
  dropped (rule kept as a plain MUST; the 04 IR family covers import
  only).
- **v0.19 — spec-review round 5 applied:** outbox drain-failure handling
  specified (new 03 SY-7 + 02 §Sync model bullet; FR-1.2.3/FR-1.2.6
  cross-refs; 06 P2.4 now cites SY-1..7): 401 → pause + prompt re-login
  with outbox preserved; permanent 4xx → quarantine the op + SY-5
  surfacing; 5xx/network → retry; SY-3/SY-4 precedence pinned (tombstone
  eviction overrides the dirty-skip) + SHOULD toast when eviction
  discards unsynced edits; token lifetimes named as `.env.example` vars
  (`VERIFY_TOKEN_TTL_HOURS` = 48, `RESET_TOKEN_TTL_MINUTES` = 60);
  bug-severity scale renamed "P1-severity" → "severity-1 (S1)" (collision
  with Phase 1 naming); P0.6 mock-scope glob gains `/api/account*`;
  02 error-contract line wrap fixed.
- **v0.18 — spec-review round 4 applied:** tombstone delta-sync contract
  pinned (02 `?since=` includes tombstones; GET/PUT/DELETE on a
  tombstoned/unknown id → 404 + queued op dropped; 03 SY-4 mechanism);
  02 logout wording aligned with 03 SR-5 (discard-with-confirmation
  path); NFR-2 bound made inclusive (≤ 200 measures, matching the P1.9
  stress doc); song-cap enforcement specified (400 `song_limit_reached`,
  FR-1.2.6, `MAX_SONGS_PER_ACCOUNT` named in 02 Q7; 06 P2 Library exit
  adds the cap-error demo); 03 IndexedDB store topology pinned
  (meta/session/songs/outbox; account scoping by index, not per-account
  stores; autoIncrement outbox = drain order); banjo drone-string
  indexing convention pinned; `defaultInstrument` marked post-v1 backlog
  (02/03/06); duplicate/import slug auto-suffix rule (FR-1.2.2; 03
  backup import); v1.0.0 soak quantified (≥ 2 weeks; P1 severity
  defined); mock-server scope clarified (P2-relevant subset, share/public
  from P3.5; 02/06); password-reset anti-enumeration stated (02);
  outbox drain triggers aligned (02 lists app focus per 03 SR-3).
- **v0.17 — spec-review round 3 follow-ups:** 02 — session default
  lifetime (120 min, `.env.example`) named in the Session design; schema
  sketch marked summary-level (03 domain model authoritative for columns).
  03 — rest representation pinned (rest = `Note` with `fret: -1`, `string`
  ignored; renderer spans strings/course); slug field cross-refs FR-1.2.5.
  04 — IR-1 "lines" → "records" (binary format). 05 — FR-1.1.1 states the
  login gating on unverified email (`email_unverified`); FR-1.2.5 slug
  editing added. 06 — P0.2f capo
  parity check scheduled (05 FR-8.1.4); P0 exit names the duration
  unit-base pin (gates P1.1 per 03); P0.5 explicit on lockfiles/versions +
  state-store/IDB-wrapper choices; P2.10 absorbs the keyboard-shortcut
  help overlay (FR-7.3); P2 TEF exit adds per-instrument round-trip test
  files (01 success criterion); sharing criterion "title change" → "slug
  change"; Phase 4 list gains 04's TuxGuitar/.gp import candidate.
  `.env.example` + `docs/development-setup.md` — same-origin dev guidance
  (Vite proxy) and `src/server/public` path aligned with 02.
- **v0.16 — spec-review round 3 applied:** 01 flipped to `active` (all
  open questions closed; it governs every phase); 02's endpoint list is
  now the normative API contract — email-verification
  (`GET /api/auth/verify`), password-reset-confirm
  (`POST /api/auth/password-reset/confirm`), and account-deletion
  (`DELETE /api/account`) endpoints added, plus a token policy (single-use,
  expiring) and auth rate-limit scope; mail transport made configurable
  (`MAIL_TRANSPORT`: `log` capture keeps the P2 email e2e hermetic, `smtp`
  = Gmail relay in production — 06 criterion clarified); P0 deliverable
  path pinned to `specs/tef-format-notes.md` (06 P0.2); privacy-policy
  draft aligned with 03 SR-5 (username released for reuse after account
  deletion).
- **v0.15 — product name decided:** StringTab (`stringtab.com`, RDAP-
  verified unregistered 2026-12-20) — 01 Q3 closed; **all spec open
  questions are now closed**. IndexedDB store name `stringtab` and
  backup `format` string `stringtab-backup` pinned in 03; root README,
  specs/README title, `.env.example`, and `docs/development-setup.md`
  placeholders renamed. Pre-launch tasks remain: registrar
  confirmation + trademark search.
- **v0.14 — post-review fixes:** delta-sync param (`?since=`) added to the
  02 API contract + login-sync first-fetch rule; error-code set widened
  (`invalid_credentials`, `email_send_failed`, `document_too_large`);
  02 Q7 records the 60 req/min/IP public-endpoint limit; 02 flipped to
  `active` (Phase 0 implements P0.1/P0.5–P0.7); this README gained
  frontmatter and a per-document status table; 01 Q3 shortlist re-verified
  via RDAP (fretly.com/fretbook.com are registered — dropped) and the
  deadline wording aligned with 03; 03 SR-4/SY-1 clarifications added;
  04 "P0.2a–e" fix; 05 duplicate-song behavior specified; 06 TablEdit
  exception tied to the phase-gate descope mechanism.
- v0.13 — review round 2: 01 Q3 name deadline moved up to before P1.8;
  04 IR-3 clarified (best-effort region = error diagnostics only); 04/06
  flipped to `active` (Phase 0 underway); 02 API gaps closed
  (password-change, account-settings endpoints; server-side song search
  param); 03 SY-1 create-op drain path specified.
- v0.12 — spec-review round applied: all open questions closed except 01
  Q3 (product name); added outbox-durability mechanism, slug/share/logout
  edge-case rules, error-code set, dev-plan sections, and P3.8
  performance-evidence ownership.
- v0.11 — piano/keyboard instruments removed from scope (fretted minimum
  set = guitar, bass, mandolin, banjo); corpus COMPLETE (≥2 samples per
  v1 instrument).
