---
status: active
description: Build phases with work items, evidence-backed exit criteria, the phase gate process, and the post-v1 backlog.
---

# 06 — Roadmap & Build Phases

Doc revision: v0.28

Versioning note: **v1.0 = first stable release, declared after the
≥2-week Phase 3 soak (P3 exit criteria); Phase 3 itself closes with the
`v0.3.0` tag.**
Features the team calls "v2" are collected in the post-v1 backlog below.

## Phase gate process

A phase closes only when **every** exit-criteria item below it is checked,
verified, and recorded:

1. Work items ship via branches/PRs (`phase/N-<slug>`); each PR description
   references the work-item IDs (e.g. `P1.4`) and the requirement IDs it
   satisfies (FR/IR/ER/RT/SR/SY/UR/NFR from specs 02–05).
2. The phase's exit-criteria checklist is pasted into the phase-closing PR
   description; each box is checked **with evidence** — test name/link,
   measurement, demo script, or screenshot. "It works on my machine" is
   not evidence.
3. Owner review + sign-off; a retrospective entry is appended to this doc
   (what slipped, what we learned, spec deltas); the version tag is cut on
   `main`.
4. An unmet exit criterion **blocks the tag**. It is explicitly moved into
   the next phase's work items or descoped via a spec change — never
   silently dropped.

---

## Phase 0 — Foundations & research

**Goal:** de-risk the remaining unknowns (UI framework, `.tef` format)
and stand up scaffold + mock server so Phases 1–2 build against real
contracts instead of guesses.

### Work items

- **P0.1 — Framework spike (A):** build the same tiny editor twice (render
  a static 8-bar tab, edit one fret, keyboard nav) in Preact and Svelte.
  Compare: bundle size, dev velocity, ecosystem fit for context menus and
  SVG interaction. This validates the framework default (Preact, 02 Q1) —
  Svelte may overturn it only via the approved tie-breaker. Record outcome
  - rationale in 02. — **DONE:** both mini-editors built under `spikes/`
    (static 8-bar SVG tab, one-fret edit, arrow-key nav, right-click menu);
    bundles Preact 6,826 B gz vs Svelte 17,913 B gz (+162.42%) — tie-breaker
    band never in play; both passed the SVG hit-test toy (18/18, headless
    Chromium) and the context-menu check; verdict: stay on Preact;
    evidence in `spikes/RESULT.md`, outcome recorded in 02 tech-stack table.
- **P0.2 — TEF format analysis (B) — IN PROGRESS (closing round):**
  samples collected (owner, Dec 2026); living corpus record in
  `specs/fixtures/tef-samples/ANALYSIS.md` (two dialect families:
  "tbed" magic family + text-fields-at-offset-0 family). Deep-dive
  notes + the three pins live in `specs/tef-format-notes.md` —
  **all three pins PINNED**: duration unit base (§13), banjo drone
  index (closed 2026-12-21 — owner TablEdit transpose verification,
  notes §14), Family A export variant (§12/§13). Sub-item status:
  P0.2a probe + outputs committed; P0.2b measure-by-measure decode +
  owner audible verification PASSED (§13); P0.2c magic scan closed
  (Family B: zero hits in all 12); P0.2e chord/section catalog done
  (§4); P0.2f capo parity closed via owner TablEdit session (§11);
  P0.2h technique scan — the initial "negative" result was
  **withdrawn 2026-12-20**: the reference parser locates techniques
  as binary effect fields, in active use across 18/20 parsed files
  (§12); P0.2d partially advanced (owner version known; corpus
  writer attribution open — non-blocking); P0.2g **DEFERRED by owner
  (2026-12-21)** — no access to TuxGuitar/tunefox; 04 claims stay
  unamended until it lands. Remaining:
  - Synthetic technique fixtures for effect codes with zero corpus
    instances (effect1 Vibrato/Tremolo/Tap/Roll/NaturalHarmonic/
    ArtificialHarmonic — notes §5/§12) so P3.2 and the P3 exit
    criterion have verification material.
  - v2 caveat: ~half the notes in four Family B files carry the high
    bit set on effect1 — flag-like, semantics unattributed (notes §12).
  - Family A residuals: 56-byte preamble semantics (candidate:
    track/offset table, pin deferred) + open record layouts (notes §2).
  - P0.2d writer-version attribution cross-check (non-blocking).
  - Output: updated 04 + a `specs/tef-format-notes.md` deep-dive ready
    for parser design (unnumbered working-notes file — exempt from the
    `NN-slug.md` convention per the README Conventions; the three pins
    gate P1.1 / P1.2 / P2.7 — all pinned in notes §6).
  - **Phase 1 close status (v0.26):** the residual list above stays
    open — synthetic technique fixtures for zero-corpus effect codes,
    Family A 56-byte preamble + open record layouts, P0.2d writer
    attribution — scheduled during Phase 2 per owner directive; Phase 1
    proceeded with these open (Phase 1 retrospective). The P0
    exit-criteria boxes stay unchecked until their evidence lands
    (remote/CI green PR, ANALYSIS/04 alignment).
- **P0.3 — Corpus gap fill (owner): DONE (v0.11).** All four v1
  instruments have ≥2 samples (banjo/guitar/mandolin batches +
  owner's bass files). Piano samples no longer needed (piano removed
  from scope). Inventory + coverage in ANALYSIS.md.
- **P0.4 — [Cancelled in v0.11]** Piano notation spike — piano removed
  from scope (01); ID retained to avoid renumbering.
- **P0.5 — Scaffold:** Vite + TypeScript + PWA plugin; Vitest + Playwright;
  ESLint/prettier; directory layout per 02 (incl. `core/instruments/`,
  `server/`, `storage/` placeholders); `.env.example` wiring for frontend
  (`VITE_*`) and backend; commit lockfiles + record chosen versions in the
  02 tech-stack table; verify the Lighthouse device descriptor +
  throttling preset named in the 01 success criterion (built-in or
  custom deviceEmulation/throttling config — exact identifiers recorded
  with the pinned version) and pin the benchmark metric to First
  Contentful Paint (FCP — round 13/C6); resolve the "Zustand or equivalent"
  state-store and
  IndexedDB wrapper-vs-library choices (02 §Tech stack); CI pipeline (lint
  - unit + e2e smoke) on PRs. — **DONE:** scaffold at repo root (Vite 6 +
    Preact + vite-plugin-pwa with devOptions SW in dev; Vitest 3; Playwright
    1.52; ESLint 9 flat config; Prettier 3; TS 5.8); 02 layout placeholders
    (core/, server/, storage/, workers/, pwa/); `.env.example` frontend +
    backend sections; lockfile committed to the tree (git commit pending per
    repo convention); versions + choices recorded in 02 §Tech stack (Zustand;
    thin custom IndexedDB wrapper); Lighthouse 13.9.1 pinned with custom
    deviceEmulation “Moto G Power” (412×732 @ dpr 2.625) + “Slow 4G”
    throttling (rtt 150 ms, 1638.4/768 kbit/s) in `tools/lighthouse/preset.cjs`,
    metric FCP pinned, `npm run lh:report`; CI workflow `.github/workflows/ci.yml`
    (lint + typecheck + unit + build + e2e) — repo has no remote yet, so the
    first green PR is recorded at the P0 gate.
- **P0.6 — Mock server:** in-memory implementation of the API contract
  (`/api/auth/*`, `/api/songs*`, `/api/account*`) with seeded fixtures,
  so Phase 1 UI work never blocks on the LAMP host. Documented in
  `docs/mock-server.md`. — **DONE:** zero-dep Node server at
  `tools/mock-server/server.mjs` (session cookies per Q6, rate limiting,
  verification/reset flows, songs CRUD with 409 stale-version, account
  settings/delete, tombstones + delta pull, optional MOCK_PERSIST);
  `tools/mock-server/smoke.sh` green (97 checks); docs + curl examples in
  `docs/mock-server.md`.
- **P0.7 — Renderer starting point:** quick SVG vs Canvas comparison note
  (preliminary; final call in P1.9 with the stress document). — **DONE:**
  `docs/renderer-starting-point.md` (SVG default per 02 Q2; virtualization
  as the cheap path if P1.9 misses NFR-2; spike hit-test evidence cited).

### Exit criteria

- [x] 02 Q1 outcome recorded (spike validated or overturned the Preact default per the approved tie-breaker; rationale committed) — **done in the probe round:** Preact validated; outcome in 02 tech-stack table + `spikes/RESULT.md`.tie-breaker; rationale committed).
- [ ] ANALYSIS.md complete for both families: field layouts documented,
      note-encoding hypothesis validated on ≥1 file per family (duration
      unit base pinned in `specs/tef-format-notes.md` — gates P1.1 per
      03), preamble characterized; 04 updated to match; `specs/tef-format-notes.md`
      written.
- [x] Probe script runs over every corpus file without crashing; outputs
      committed under `specs/fixtures/tef-samples/probe-output/`.
- [x] Corpus contains ≥2 samples per required instrument (guitar, bass,
      mandolin, banjo) **or** a documented, owner-approved exception
      in ANALYSIS.md (gap closed by P0.3).
- [x] ~~Piano notation decision~~ — **cancelled in v0.11** (piano removed
      from scope).
- [ ] `npm run dev` serves the app shell offline (service worker active in
      dev build); `npm test` (Vitest) and Playwright smoke test pass
      locally and in CI; CI green on a sample PR. — **local green:**
      lint/typecheck/5 unit tests/build/e2e smoke (chromium) all pass; SW
      active in dev via vite-plugin-pwa devOptions; CI workflow committed
      (`.github/workflows/ci.yml`). Repo has no remote yet — the first
      green PR is recorded at the P0 gate.
- [x] Directory layout matches 02; no secrets committed; `.env.example`
      covers every variable the scaffold reads (verified by a
      missing-var-fails-loudly check).
- [ ] Lockfiles committed (`package-lock.json`; `composer.lock` if PHP
      dependencies ever arise) and chosen versions recorded in the 02
      tech-stack table (P0.5); Lighthouse device descriptor + throttling
      preset for the 01 first-paint benchmark verified built-in or
      defined as custom deviceEmulation/throttling config, identifiers
      recorded + metric pinned to First Contentful Paint (FCP) (P0.5). —
      **all but the git commit done:** lockfile + versions in 02 table;
      Lighthouse 13.9.1 custom preset in `tools/lighthouse/preset.cjs`,
      FCP pinned; the lockfile git commit lands with the round's commit
      (repo currently carries the whole round uncommitted by convention).
- [x] Mock server implements the P2-relevant API contract surface (auth +
      songs + account endpoints + error shapes per 02; share/public
      endpoints stubbed or deferred to P3.5) and is swappable with the
      real backend via `VITE_API_BASE` alone for that surface (see
      `tools/mock-server/` + `docs/mock-server.md`).

---

## Phase 1 — MVP editor (fretted instruments)

**Goal:** a usable, mouse-first tab editor for guitar, bass, mandolin, and
banjo — one song at a time, developed against the mock server (no real
accounts yet; product itself has no guest mode, 05 F1).

### Work items

- **P1.1 — Core document model:** types per 03 (Song, TabDocument, Track,
  Measure, Voice, fretted Note), TEF-semantic durations, validation
  helpers. Pure TS, zero DOM deps.
- **P1.2 — Instrument registry:** definitions + tuning presets for guitar,
  bass, mandolin (courses), banjo (drone); custom-tuning editor data model
  (FR-8.1.x). Registry dispatch interface ready for future instruments.
- **P1.3 — Command/undo system:** `Command` with `do()/undo()`, 200-entry
  stack, typing coalescing (UR-1..3) + unit tests for each rule.
- **P1.4 — Layout engine:** measure→system line-breaking, note placement
  math, headless-testable (golden layout snapshots). Owns the slot grid and
  snap math (FR-12.4.1), ruler reflow with system breaks (FR-12.4.2), and
  bar-line/system-gutter geometry (FR-12.7.1–2).
- **P1.5 — SVG renderer (fretted):** string/course lines, fret numbers,
  bar lines, measure numbers, durations, dots, ties, rests, system breaks
  (FR-3.4.x); zoom without reflow bugs. Renders the F12 notation: stems/
  beams/note values (FR-12.5), separators & gutters (FR-12.7.1–2), ruler
  strip (FR-12.4.2).
- **P1.6 — Mouse-first editing:** click place/select, right-click context
  menu (cut/copy/paste/delete, duration, technique placeholder, properties
  skeleton), keyboard navigation as auxiliary (FR-3.2.x per v0.7 input
  decision). Selection affordances per FR-12.8 (pointer cursor on notes,
  text selection off on chrome/canvas, scope-labeled context rows).
- **P1.7 — Editing operations:** insert/delete measure, copy/paste/cut
  selection (FR-3.3.1–2; transpose withdrawn — 05 FR-3.3.3, v0.27).
- **P1.8 — Local persistence:** IndexedDB cache + autosave (SR-2..4:
  transactional writes, 2s debounce, unload/visibility hooks). No real
  server yet — the P0.6 mock server stands in (seeded fixture accounts).
  Autosave stance per FR-12.2.2: no manual save button anywhere.
- **P1.9 — Performance + renderer final call:** 200-measure stress
  document; measure keystroke-to-render (NFR-2 < 50ms); finalize SVG vs
  Canvas (02 Q2); Web Worker decision if needed (02 Q3).
- **P1.10 — Editor shell & chrome:** five-zone chrome scaffold per 05 F12
  (header, toolbar, status bar, sidebar containers — FR-12.1.1); collapsible
  sidebar sections (FR-12.3.1); status-bar scaffold with tempo/zoom
  steppers (FR-12.2.1 — transport buttons arrive with P4, sync dot with
  P2.10); header action slots (FR-12.1.2). Chrome must exist before
  P1.11/P1.12 validate against real UI; read-only stripping is exercised
  by P3.5.
- **P1.11 — E2E suite:** create song → enter notes → reload → intact;
  context-menu operations; undo/redo e2e.
- **P1.12 — Manual validation song:** author a real 2–3 minute tab (guitar
  and mandolin); keep the project file in `specs/fixtures/manual/` as a
  regression asset.

### Exit criteria

- [x] Every P1-level FR in 05 F3.1–3.4, F8.1–8.2 and the P1-tagged F12
      items (shell FR-12.1.1, status scaffold FR-12.2.1, sidebar FR-12.3.1,
      grid/ruler FR-12.4, stems/beams FR-12.5, affordances FR-12.8)
      demoable in a recorded
      walkthrough (script + screen capture committed under
      `specs/fixtures/demos/p1/`). — **done at phase close:**
      `tools/demos/p1-walkthrough.mjs` (`npm run demo:p1`) + 17 committed
      captures (inventory + FR map in that directory's README);
      remaining FR surfaces (overflow refusal, zoom-no-reflow, arrow
      navigation, fret typing, coalescing, affordances) covered by the
      34-test e2e suite.
- [x] Registry: 4 instruments live, each with ≥2 tuning presets (pinned
      strings — 05 FR-8.1.2), with two carve-outs: banjo's second preset
      is the GDAE variant or a 4-string entry, pitches pinned in P0.2
      before P1.2 — owner-confirmed (round 13/C4): the GDAE variant
      alone meets the demo bar; the 4-string entry ships once confirmed,
      never gating the phase; mandolin ships Standard GDAE — its octave variants
      ship once P1.2 pins the course pairing. Mandolin course grouping
      and banjo drone render correctly (screenshot evidence); custom
      tuning accepted and reflected. — **done at phase close:** 4
      instruments × ≥2 presets pinned (`registry.test.ts` — "gives every
      instrument at least two tuning presets (06 P1 exit bar)"; guitar
      carries 5); banjo second preset = the 4-string GDAE tenor ruling
      (Phase 1 retrospective); mandolin course pairing pinned
      (`mandolin.ts`); screenshot evidence
      `specs/fixtures/demos/p1/p1-07-registry-banjo-drone.png` +
      `p1-08-registry-mandolin-courses.png`; custom tuning: data model +
      validation accepted and reflected in rendering
      (`custom-tuning.ts`, `registry.test.ts` "custom tuning
      (FR-8.1.3)"; the octave mandolin track renders a non-preset
      tuning); the tuning-editor UI (FR-8.1.3) is scheduled into P4
      (owner decision at the P3 gate close, 2026-12-21 — the earlier
      "lands with P3.6" wording was the 06-internal delta the P3.8
      triage reported: the P3.6 work items never included it; the P4
      candidate list below carries the item).
- [x] Undo/redo: UR-1..3 verified by named unit tests (stack cap,
      coalescing window, per-song isolation). — **done:**
      `src/core/edit/history.test.ts` — "UR-2 — stack cap: max 200
      entries per song", "UR-2 — typing coalescing: same key within the
      500ms window merges", "UR-2 — per-song isolation: one undo stack
      per open song"; UR-3 session isolation: `editorStore.test.ts`
      ("undo history of the pre-hydration song is gone", "swaps in an
      empty untitled song with a fresh undo stack (UR-3)").
- [x] Durations: whole…16th, dots, ties render and round-trip through the
      in-memory model (unit tests per duration class). — **done:**
      `src/core/model/duration.test.ts` (base mapping, dots ×3/2, double
      dots ×7/4, triplet ×2/3, TEF-enum round-trip per class);
      `core/layout/grid.test.ts` (exact fractional slot widths);
      render evidence `specs/fixtures/demos/p1/p1-09-durations-showcase.png`.
- [x] Persistence: kill the browser tab mid-edit, reopen — zero data loss
      under the pinned protocol (documented manual test + Playwright
      variant): the last edit is made, the SR-3 ≥2 s debounce window
      elapses (the write is committed), and only then the tab is killed;
      a second variant kills after the `visibilitychange`/`beforeunload`
      flush hook fires (the graceful-close path). A hard kill inside the
      debounce window can still lose the last uncommitted edit (the hooks
      cannot run on a hard kill) — accepted residual, documented, not
      gated. — **done:** `tests/e2e/persistence.spec.ts` variants
      (a)/(b)/(c) per the protocol wording; manual protocol
      `docs/persistence-manual-test.md`; capture
      `specs/fixtures/demos/p1/p1-15-persistence-reopen.png` (variant
      a). Accepted residual documented (P1.8 commit + manual-test doc),
      not gated.
- [x] Performance: NFR-2 met on the 200-measure stress doc; measurement
      recorded in the phase retrospective; renderer decision documented.
      — **done:** NFR-2 PASS — p50 16.6 ms / p95 16.8 ms / max 17.0 ms
      vs the 50 ms bound (~3× headroom); methodology + numbers in
      `docs/performance-p1-9.md` (reproduced in the Phase 1
      retrospective below); renderer decision: SVG finalized (02 Q2),
      no Web Worker (02 Q3 — revisit trigger >1 MB TEF parsing, P2.6/2.7).
- [x] Quality gates: unit coverage ≥ 80% on `src/core`; full e2e suite
      green in CI; zero lint errors. — **done at phase close (local):**
      coverage 96.96% stmts on the gate scope (`src/core` +
      `src/app/storage`; ≥80 gate); 385 unit tests; 34/34 e2e green
      against the prod preview build; 0 lint errors. The CI workflow
      (`.github/workflows/ci.yml`) runs the full suite — the repo has
      no remote yet, so the first green remote PR is recorded at the P0
      gate (Phase 0 note).
- [x] P1.12 manual song authored and committed; opens cleanly in the app
      after a fresh install (PWA cache wiped). — **done:**
      `specs/fixtures/manual/ode-to-joy-guitar.json` +
      `mary-lamb-mandolin.json` (deterministic authoring:
      `tools/fixtures/author-manual-songs.mjs`, byte-identical reruns);
      model integrity `src/core/model/manualValidationFixtures.test.ts`;
      fresh-install load (fresh profile per test = PWA cache wiped)
      `tests/e2e/validation-songs.spec.ts`; captures
      `specs/fixtures/demos/p1/p1-16-validation-ode-to-joy.png` +
      `p1-17-validation-mary-lamb.png`.
- [ ] Retrospective appended; tag **`v0.1.0`**. — **retrospective
      appended in this revision (v0.26); box stays unchecked until the
      `v0.1.0` tag lands** — gate process step 3 cuts the tag on `main`
      after owner sign-off + merge, at the owner's direction.

---

## Phase 2 — Accounts, sync, library & TEF I/O (server-backed accounts milestone)

**Goal:** server-backed accounts + a library that follows the user across
browsers, offline editing with sync, and full `.tef` import/export.

### Work items

- **P2.1 — Backend skeleton:** plain PHP + PDO + tiny router (02 Q5
  decision); `.env` config loading (02 §Backend); MySQL schema + migration
  runner (`users`, `songs`, `sessions`, `tokens`, `slug_history`; plus
  `shares`, created empty and used from P3.5); deployed on the
  LAMP host under `/api` with TLS (02 Q4/NFR-1).
- **P2.2 — Auth:** register (username rules FR-1.1.1a incl. reserved
  names; email required + verification link via Gmail SMTP relay +
  re-send on request FR-1.1.1; password policy FR-1.1.7),
  login/logout/me, password reset via email (FR-1.1.6 — moved to P2 in
  v0.10), httpOnly session cookie + remember-me, auth rate limiting
  (02 §Backend), token-row housekeeping (scheduled purge of
  expired/consumed `tokens` rows — 03 Token).
- **P2.3 — Songs API:** list/get/create/update/delete with optimistic
  `version` concurrency (409 on stale), tombstone deletes, list-delta by
  `updatedAt` (02 §Sync model).
- **P2.4 — Client sync layer:** `SyncingRepository` composing
  `RemoteRepository` + `LocalCache`; outbox drain (online/focus/tick);
  delta pull; 409 conflict UX ("keep server / overwrite"); sync status
  indicator (SY-1..7, FR-1.2.3; status-bar dot per FR-12.2.2).
- **P2.5 — Accounts UI:** register/login flows with error states,
  remember-me, account management (display name, password change, delete
  with typed confirmation) (FR-1.1.x); header account menu per FR-12.1.2
  (identity, theme, account settings, sign out).
- **P2.6 — TEF parser:** both dialect families per P0.2 analysis; extras
  bag for unknown constructs; encoding normalization; user-facing errors
  with byte offset/region (IR-1..5).
- **P2.7 — TEF serializer:** deterministic output (ER-2); opens in
  TablEdit (ER-1, manual checklist); golden-file round-trip suite +
  property tests (RT-1..3).
- **P2.8 — Import/export UI:** picker + drag-drop → new synced song; title
  from filename stem; export per song + export-all; File System Access
  save dialog where available (FR-2.2.x); header Download action per
  FR-12.1.2.
- **P2.9 — Library UI:** list/search/sort, rename/duplicate/delete with
  confirmations, backup export/restore (FR-1.2.x); header song switcher
  per FR-12.1.3.
- **P2.10 — PWA & UX polish:** install prompt, offline boot verification,
  update toast (FR-7.1); keyboard shortcut help overlay (FR-7.4);
  Install-app header action per FR-12.1.2.
- **P2.11 — Ops gate:** privacy policy page (docs/ draft, placeholders
  filled) published on the host **before** open signup is enabled (NFR-7);
  DB backup routine documented.

### Exit criteria

- [x] Cross-browser proof: register on browser A, create song; log in on
      browser B (different profile/device) — song present, editable, and
      changes propagate back to A after sync (e2e or scripted manual
      capture). — **done:**
      `tests/e2e-sync/cross-browser-proof.spec.ts`
      ("cross-browser: register on A + create; log in on B — present,
      editable, changes propagate back") — two isolated Playwright
      browser contexts (distinct profiles) against the REAL backend,
      same-origin; part of the 27/27 sync suite.
- [x] Offline proof: disconnect network, edit + create songs, reload app
      offline, reconnect — outbox drains, no data loss, conflict path not
      triggered (SY-5 status UI visible throughout) (e2e). — **done:**
      `tests/e2e-sync/offline-proof.spec.ts` ("offline edit + create
      survive reload and reconnect, draining without loss"); the
      honest-network note in `tests/e2e-sync/helpers.ts` (setOffline +
      setNavigatorOnline — the same observables a real disconnect
      produces; the drain fires the REAL `online` listener, unit-pinned
      in `drainTriggers.test.ts`).
- [x] Conflict proof: two browsers edit the same song offline in
      divergent ways; both resolutions ("keep server" / "overwrite")
      behave per SY-2 with no silent loss (two scripted e2e runs). —
      **done:** `tests/e2e-sync/conflict-proof.spec.ts` — run 1
      ("keep server: discard local outbox + refetch (SY-2)") + run 2
      ("overwrite: re-stamp + re-PUT; the edit propagates back");
      3/3 re-runs green at phase close (plus the full-suite run).
- [x] Auth proof: registration rejects invalid usernames (rules table),
      duplicate usernames, duplicate emails (`email_taken`), reserved
      usernames (`username_reserved`), weak passwords (FR-1.1.7),
      unverified-email login gating; verification re-send works
      (FR-1.1.1; anti-enumeration — identical response for
      unregistered/already-verified emails); rate limiter
      demonstrably engages (test evidence); session survives restart,
      remember-me extends lifetime; password reset email flow completes
      end-to-end (FR-1.1.6) via the captured dev/test mail transport
      (`MAIL_TRANSPORT=log`) — the Gmail relay itself is exercised in the
      manual pre-launch check. — **done:**
      `tools/server/auth-tests.sh` (114 checks): every rejection code +
      the rules table, `email_unverified` gating + re-send, the
      anti-enumeration byte-identical responses (resend + reset),
      429 `rate_limited` + Retry-After on a dedicated low-limit server
      instance (the limiter itself — `/api/auth/me` provably exempt),
      session survives a server restart + remember-me ~30d sliding,
      reset end-to-end via the `MAIL_TRANSPORT=log` capture. Client
      error states: `tests/e2e-sync/accounts.spec.ts` ("register
      rejects...", "login error states...", "password reset completes
      end-to-end...", "session expired mid-session..."). The Gmail
      relay itself stays the manual pre-launch check per the criterion
      wording (and folds into the P2.11 launch checklist).
- [x] TEF round-trip: ≥1 sample per dialect family (Family A: e.g.
      `WhenTheRoll`; Family B: e.g. `tab-dooley`) passes
      import→export→import stability (RT-1) and the property suite
      (RT-2); a round-trip test file exists per v1 instrument (guitar,
      bass, mandolin, banjo — 01 success criterion); a fresh-in-app song
      exports clean (ER-3). — **done:**
      `src/core/tef/serializer-roundtrip.test.ts` (RT-1: the named
      Family A `WhenTheRoll` + Family B `tab-dooley` files and the
      extended corpus; byte idempotency after the first pass) +
      `src/core/tef/serializer-property.test.ts` (RT-2: 40 seeds whose
      `allPresets()` spans the FULL registry — every generated document
      draws from guitar, bass, mandolin, banjo × all presets = the
      per-instrument round-trip coverage of the 01 success criterion) +
      the golden suite (`serializer-golden.test.ts`,
      `specs/fixtures/tef-samples/serializer/golden/`) + ER-3: the
      e2e "export per song: a fresh song matches the golden bytes"
      (`tests/e2e-sync/tef-import-export.spec.ts`) + the ER-1
      `er1-new-song.tef` artifact.
- [x] TablEdit check: at least one exported file opened in TablEdit
      without repair prompts (RT-3 evidence), or a documented,
      owner-approved exception naming the blocker and the spec change
      that descopes ER-1 (phase-gate process step 4 — an exception is a
      recorded descope, never a silent waiver). — **done with OWNER
      EVIDENCE (recorded verbatim in the Phase 2 retrospective
      below):** the owner opened ALL FOUR ER-1 artifacts
      (er1-family-a-WhenTheRoll.tef, er1-family-a-debt-ThereIsPower.tef,
      er1-family-b-tab-dooley.tef, er1-new-song.tef) in TablEdit
      v3.05 a1 — all opened WITHOUT repair prompts, on 2026-12-21.
      Artifacts + checklist: `specs/fixtures/tef-samples/serializer/er1/`
      and `ER1-CHECKLIST.md`; WATCH (review round 53ab24a): the Family B
      field-mapping ruling makes `tab-dooley`'s export semantically
      backwards (its field 2 carries artist NAMES, so the ruling decodes
      them as comments and the prose as author) — if the TablEdit re-open
      reads dooley's field 2 as artist, the ruling flips and the goldens
      regenerate again; result line in
      `specs/tef-format-notes.md` §16f.
- [x] Import errors: malformed/truncated fixture files produce user-facing
      errors with location (IR-3), never partial imports. — **done:**
      `tests/e2e-sync/tef-import-export.spec.ts` ("import error path:
      malformed fixture → IR-3 error with location, no partial song
      (IR-3/FR-2.1.3)" + "drag-drop batch: one good + one malformed
      file → per-file error reporting, only the good one imports")
      against the committed malformed fixtures
      (`specs/fixtures/tef-samples/malformed/` — authored by
      `tools/tef-fixtures/build-malformed.mjs`; `errors.test.ts` pins
      that every one still throws with offset + region).
- [x] Library: FR-1.2.1–1.2.5 each demoable (plus FR-1.2.6's cap-error
      path, demoable with a lowered test limit; FR-1.2.5's slug edit +
      `slug_taken` error demoable at P2 — the old-slug redirect half
      lands with P3.5's public URLs, P3 Sharing exit); backup→restore
      cycle verified (export, wipe account, restore, compare). —
      **done:** `tests/e2e-sync/library.spec.ts` — "library list,
      search and sort (FR-1.2.1)", "rename, slug edit and the
      slug_taken error state (FR-1.2.2/FR-1.2.5)", "duplicate: fresh
      id, (copy) title, server slug auto-suffix (FR-1.2.2)", "delete:
      confirm dialog gates the work; tombstone evicts from the list
      (FR-1.2.2)", "backup → wipe → restore → compare cycle
      (FR-1.2.4)", "restore replace mode: the library becomes exactly
      the backup (03)"; `tests/e2e-sync/library-cap.spec.ts` — "create
      at the cap surfaces the 'library full' error state (FR-1.2.6)"
      (lowered test limit). The old-slug redirect half stays with
      P3.5 per the criterion wording.
- [x] PWA: installable on desktop + mobile Safari; boots fully offline
      after first visit; update toast observed on a version bump. —
      **done (desktop e2e):** `tests/e2e/pwa.spec.ts` — offline boot
      after the first visit (FR-7.1), update toast on a version bump
      (the honest disk-mutation of the served sw.js — Playwright route
      interception does not cover the browser-initiated SW fetch,
      `src/pwa/README.md`), install action + the manual hint fallback
      (FR-7.1/FR-12.1.2), shortcut help overlay (FR-7.4). The
      mobile-Safari real-device half folds into the NFR-7 launch
      checklist (see the P2.11 deferral below) — recorded, never
      silently waived; iOS posture per NFR-6.
- [ ] Privacy policy live; signup open only after NFR-7 gate
      confirmed. — **NOT TICKED — explicit launch-gated deferral
      (phase-gate process step 4, recorded at phase close; never a
      silent waiver).** The repo-side deliverables are done:
      `docs/privacy-policy.md` (relay facts filled; the remaining
      bracketed placeholders need operator values) +
      `docs/development-setup.md` §P2.11 (the NFR-7 gate as an
      operational RUNBOOK — there is NO signup-open flag by design).
      **LAUNCH-GATED ACTION (owner):** supply the placeholder values
      (app URL, contact, hosting location, the children's-age
      decision, publication date) → publish the policy on the host →
      verify reachability (curl returns the policy, not a 404) → ONLY
      THEN open/announce signup. The mobile-Safari real-device check
      folds into the same launch checklist. Signup stays closed/quiet
      until the reachability check passes.
- [x] Quality gates: e2e covers register→import→edit→sync→export end to
      end; coverage ≥ 80% `src/core`; CI green; retrospective appended;
      tag **`v0.2.0`**. — **done at phase close (local):** the e2e
      covers register→import→edit→sync→export end to end (the 27-test
      `tests/e2e-sync/` suite against the REAL backend + the 38-test
      default suite — 65/65 green); coverage 90.03% stmts on the gate
      scope (`src/core` + `src/app/storage` + `src/app/sync` +
      `src/app/library`; ≥80 gate); 1124 unit tests / 64 files; server
      suites 359 checks (smoke 32 + auth 114 + songs 163 + account
      50); lint/typecheck/build clean; conflict-proof 3/3 re-runs. The
      CI workflow (`.github/workflows/ci.yml`) runs the full suite —
      the repo has no remote yet, so the first green remote PR stays
      the P0-gate record (Phase 0 note). Retrospective appended in
      this revision (v0.27); the `v0.2.0` tag is cut on `main` after
      merge at the orchestrator's direction (gate process step 3) —
      tag-pending posture mirrors the Phase 1 box.

---

## Phase 3 — Notation depth, sharing & polish

**Goal:** match TablEdit-baseline expectations — the phase that earns
**v1.0**.

### Work items

- **P3.1 — [Removed in v0.11]** Piano instrument — piano removed from
  scope (01); ID retained. The keyboard extension point stays reserved
  (02/03).
- **P3.2 — Techniques:** bends (up/down/release), slides, hammer-ons/
  pull-offs, tremolo bar, vibrato, harmonics, palm-mute — rendering + TEF
  effect mapping both directions (FR-4.x); glyph vocabulary per FR-12.6;
  verified against technique-
  bearing corpus samples or the P0.2h synthetic fixtures (whichever
  exists — recorded at P0.2).
- **P3.3 — Chords (F11):** chord symbols at beat positions (centered per
  FR-12.7.3), built-in
  diagram library (sidebar section per FR-12.3.1), read-only in learn view,
  TEF chord encoding per P0.2
  findings (FR-11.x).
- **P3.4 — Multi-track & song structure:** add/remove/rename/solo/mute
  tracks (sidebar list + row-switching per FR-12.3.3–4); mixed-instrument
  songs; per-track instrument change with tuning
  migration prompts; mid-song time-signature/key changes (FR-5.x,
  FR-8.4.x, FR-3.1.2 completion).
- **P3.5 — Sharing (F10):** share endpoints (public toggle, share-to-user
  by username, revoke, `allowDownload` override set/update — 02
  contract), slug-based public URLs `/@<username>/<slug>` with
  slug history + redirects, `.tef` download toggles (per song + account-
  wide default) + the server-enforced viewer download endpoint
  (`GET /api/public/@{username}/{songSlug}/tef` — 02/05 FR-10.2.3),
  anonymous read-only learn view (FR-10.x); read-only chrome stripping
  per FR-12.1.1; header Share action per FR-12.1.2.
- **P3.6 — Responsive & polish:** touch editing (on-screen fret pad
  prototype → usability check, 05 Q1), themes, print stylesheet (FR-7.2/
  7.3); header document actions per FR-12.1.2 (Print lives with the print
  stylesheet); measure auto-fill (FR-3.2.3 completion); capo UX finalization
  (05 FR-8.1.4; the TablEdit parity check lands earlier, P0.2f).
- **P3.7 — Crash-reporting checkpoint:** decide self-hosted Sentry/
  GlitchTip vs none before 1.0 (01 decision); implement if chosen.
- **P3.8 — v1.0 hardening pass:** bug triage, performance re-check on a
  large multi-track song, Lighthouse first-paint check per the 01 success
  criterion (FCP metric — 01; named Moto G Power descriptor, 'Slow 4G'
  preset — exact identifiers verified or custom-defined at P0.5, < 2s;
  `lighthouse`
  version pinned at P0.5 — 02 §Tech stack) and NFR-3 bundle
  budget check (initial JS gzipped < 250 KB) — both recorded as exit
  evidence; docs pass (user guide stub). (a11y pass removed — deferred,
  NFR-5 owner decision.)

### Exit criteria

- [x] ~~Piano round-trip~~ — **removed in v0.11** (piano out of scope).
- [x] Techniques: every FR-4.x technique renders correctly and survives
      an import→export→import cycle on technique-bearing samples (corpus
      or P0.2h synthetic fixtures — recorded at P0.2); unknown effects
      preserved via extras bag (IR-1/IR-2 evidence). — **done:**
      round-trip evidence `src/core/tef/technique-roundtrip.test.ts`
      (per-technique count preservation across import→export→import on
      ALL 18 technique-bearing corpus files + both P0.2h synthetic
      fixtures; unknown-effect preservation — v3 unattributed codes stay
      IN the file (merged records re-decoded on re-import), v2 carries
      them hex-exact in carriedExtras + warns (§16b CARRY, incl. the
      NKY 1840-note high-bit population); the bend-magnitude divergence
      warning — notes §15f/§17c) + `technique-fixtures.test.ts`
      (imported bends arrive value-undefined in BOTH families — the
      recorded §11 convention) + `corpus-sweep.test.ts` (per-file
      technique-population pins + the measurement-basis comment — §5's
      per-SLOT counts vs ours per-NOTE, the slide delta 164+3+12=179
      proves the basis). Rendering evidence: `tests/e2e/editor.spec.ts`
      technique suite (the Technique submenu carries the FR-4.x
      vocabulary; bend glyph + §11 ratio label + undo; remove clears;
      vibrato ∼ decoration) + the phase-record captures
      `specs/fixtures/demos/p3/techniques/` (5 PNGs + README; the
      driver's glyph-count assertions ARE the FR-12.6 vocabulary
      check). The FR-12.6 glyph gaps filled at P3.2 are owner-question-
      backed deltas (OQ-1..OQ-5, notes §17b/§17c) — recorded in the
      Phase 3 retrospective + the 05 FR-12.6 amendment, never silently
      pinned.
- [x] Chords: FR-11.1–11.4 demoable; diagrams render for ≥20 common
      shapes; learn view shows chords read-only. — **done:** FR-11.1/
      11.2 demoable — `tests/e2e/chords.spec.ts` (7 tests: insert at
      the clicked beat position, edit/remove + the FR-12.8.2 condition
      rows, grammar rejection, the library grid + click-to-insert,
      Escape disarm, undo/redo) + the phase-record captures
      `specs/fixtures/demos/p3/chords/` (5 PNGs + README); ≥20 common
      shapes — 26 built-in (`src/core/chords/library.ts`;
      `library.test.ts` "holds at least 20 common shapes (FR-11.2 / 06
      P3 exit)" + the chord-theory pins per shape); FR-11.3 (learn view
      read-only) — the shared-renderer path: LearnView lays out the
      document's chords (its layout memo takes chords) and renders via
      TabScore `interactive={false}` → SystemView's ChordLayer (the
      editor's own band — stripping removes hit rects/menus/dialogs,
      never the band; the LearnView module doc's chrome-stripping
      inventory) — the P3.5 sharing e2e proves the read-only learn
      surface renders the document. Recorded honestly: there is NO
      chord-specific learn-view assertion — structural evidence via
      the shared renderer, not an overclaim. FR-11.4 —
      `src/core/tef/chord-roundtrip.test.ts` (decode inventory,
      round-trip equality + byte-idempotence, defs byte-stability,
      pad normalization, IR-1 carry hex-exactness; the pin count
      reconciled at the P3.3 review — 15 it() blocks → 27 runtime
      tests) + the sync-chain e2e
      `tests/e2e-sync/tef-import-export.spec.ts` "chord round-trip: a
      v2 chord-bearing import renders chords and exports them back
      (FR-11.4)".
- [x] Multi-track: a mixed-instrument song (e.g. guitar + mandolin +
      banjo) imports from a corpus sample, renders all tracks, edits
      per-track, and re-exports (FR-5/FR-8.4 evidence). — **done with
      the recorded wording delta (notes §19f/§19g — never silently
      reinterpreted):** EVERY multi-track corpus sample is polyphonic
      (§18e — the overfull guard fails loud by design; P3.4 kept it),
      so the criterion's halves run on separate material. The corpus
      DECODE half: `multitrack-decode.test.ts` (tab-dooley's 4 mixed
      tracks incl. the FR-8.1.2 pitch-keyed "mandolin"→banjo-GDAE
      resolution + name-mismatch warning; leaning's 2-track
      stringInMeasure split; WhenTheRoll's decode-OK/layout-throws
      pair) + the corpus-sweep pins. The RENDER/EDIT/RE-EXPORT half on
      the grid-legal synthetic fixture (`synthetic-multitrack-v3.tef`
      — guitar + mandolin + banjo; `tests/e2e/multitrack.spec.ts` 13
      tests: add-track, per-track string lines 6/8/5 + drone, per-track
      edits, solo/mute dimming, rename/remove/confirm/undo, migration
      prompt, ts/key markers + undo, export download, song-wide
      measure delete + undo) + the real-
      backend chain `tests/e2e-sync/multitrack-import-export.spec.ts`
      (import→render→edit→export→re-import + sync settle). The
      criterion's "imports from a corpus sample" is satisfied at the
      decode level only; the render-level proof is synthetic — the
      P3.3 chord-fixture precedent, recorded at §19f.
- [x] Sharing: anonymous visitor opens a public link and sees the read-
      only learn view (no edit affordances); share-to-user grant is
      listed in the owner's grants UI (FR-10.1.4) and revokes for the
      named username; non-grantee (incl. anonymous) opening a
      user-granted URL gets 404 `song_not_found`; grantee with a
      session sees it read-only (FR-10.2.5); slug redirect works after
      a slug change; download toggles honored per song and account-wide
      (viewer fetch `GET /api/public/@{username}/{songSlug}/tef` when
      disabled → 403 `download_disabled` — public and grantee cases;
      owner downloads unaffected — 02/05 FR-10.1.3). — **done:** the
      criterion's clauses are recorded VERBATIM in
      `tests/e2e-sync/sharing.spec.ts`'s module header (the spec's own
      words; seven: (1) anonymous read-only learn view, (2) grant
      listed in the owner's grants UI, (3) revokes for the named
      username, (4) non-grantee (incl. anonymous) 404 `song_not_found`,
      (5) grantee session read-only, (6) slug redirect after a slug
      change, (7) download toggles per song + account-wide — 403
      `download_disabled` public AND grantee, owner downloads
      unaffected). Five e2e tests cover them ("anonymous public link:
      read-only learn view with no edit affordances"; "share-to-user:
      UI grant listed + revoked; grantee read-only; non-grantees 404";
      "slug change: the old share URL still resolves (redirect)";
      "download toggles: account-wide + per-song override; owner
      unaffected") + the M1 degradation test ("malformed stored
      duration: learn view degrades honestly — no white screen") +
      the interaction bar (share ≠ lock — the owner's editor keeps its
      full chrome while a stranger's learn view is stripped). Server-
      side matrix: `tools/server/share-tests.sh` (147 checks — the
      access matrix, slug redirects incl. retake-wins + tombstoned
      target, the download-permission matrix both directions, the
      404-before-403 order, the Q7 rate buckets, share ≠ lock, no
      write surface on the public namespace). Mock parity:
      `tools/mock-server/smoke.sh` (150 checks).
- [x] Responsive: full editing flow usable on a phone-width viewport
      (touch capture evidence); 05 Q1 fret-pad usability pass bar met
      (5 users place 10 notes error-free; recorded as P3.6 exit
      evidence); print stylesheet produces a sane PDF via browser print.
      — **done; the 05 Q1 pass bar is WAIVED by the owner** (gate-
      process step 4 — an owner-approved exception naming the evidence + the waived bar wording, never a silent waiver; decision
      2026-12-21, recorded verbatim in the Phase 3 retrospective).
      Waived bar wording (06 + 05 Q1): "5 users place 10 notes
      error-free on a phone-width viewport, recorded as P3.6 exit
      evidence". The waiver rests on the committed PROTOTYPE evidence
      — `specs/fixtures/demos/p3/responsive/` (README + 6 captures):
      44×44 CSS px targets (the Apple HIG floor; the recorded judgment
      that seven 48px buttons do not fit 390px), the NO-SCROLL dock
      (scroll + mis-taps is how notes land on the wrong fret — the
      bar's own failure mode), REAL hasTouch tap cycles asserted by
      the driver (ten placements; slot tap → fret tap, each asserted
      against the selected glyph — `npm run demo:p3responsive`,
      captures p3-r-02/03/04), and the 320px wrap escape hatch (rows
      wrap below 364px instead of overflowing; targets stay at the
      44px floor; pinned by the 320px e2e). The other halves of the
      criterion: the full editing flow on phone width —
      `tests/e2e/p36-polish.spec.ts` (chrome reflow, pad targets,
      touch entry, drawer, 320px) + the captures above; print
      stylesheet — `specs/fixtures/demos/p3/print/` (`song-print.pdf`:
      1 A4 page, 4 systems, verified sane by rasterization — pdftoppm + the corner pixel-sampling that caught the dark margin ring,
      P3.6 review MUST-FIX 2; `p3-print-media.png`; driver
      `npm run demo:p3print`).
- [x] Crash-reporting decision recorded (P3.7). — **done — owner
      decision: NONE** (recorded 2026-12-21 at the P3 gate review,
      verbatim in the Phase 3 retrospective): no crash-reporting
      integration in v1. The 01 "revisit before 1.0" checkpoint
      (resolved v0.7) is exercised HERE — the revisit happened, the
      outcome is "none", and no implementation work ships. Re-opening
      is a 01 decision change, not a P4 candidate.
- [x] First paint (FCP) < 2s on the Moto G Power descriptor ('Slow 4G'
      preset; pinned `lighthouse` version per 02 §Tech stack) and bundle
      within the NFR-3 budget — Lighthouse run recorded (01 success
      criterion; measured in P3.8). — **done:** FCP 754 ms / 753 ms vs
      the 2000 ms bound (2.6× headroom) — both runs recorded as JSON
      artifacts + the identifiers of record in
      `specs/fixtures/demos/p3/lighthouse/` (README: FCP metric pinned
      P0.5; Lighthouse 13.9.1 lockfile-pinned; "Moto G Power" custom
      descriptor 412×732 @ dpr 2.625; 'Slow 4G' preset rtt 150 ms /
      1638.4/768 kbit/s simulate; runtimeError none) + the gate doc
      `docs/performance-p3-8.md`. NFR-3: initial JS 97.83 kB gzipped
      vs the 250 KB budget (2.5× headroom — the entry chunk is the
      ONLY initial JS; workbox dynamic, dev-route chunks lazy +
      grep-verified; the phase-close rebuild reproduces 97.82 kB —
      stable within 0.01 kB; the docs' number is the P3.8 artifact).
      NFR-2 re-check (06 P3.8 wording): single-track 16.6/16.9/17.1 ms
      (reproduces the P1.9 record within its ±0.2 ms stability band) + multi-track (3 tracks × 200 measures, ~2400 notes) 22.1/27.1/
      34.3 ms max vs the 50 ms bound (1.5× headroom — no mitigation
      needed, 06 wording "mitigate OR record"; harness
      `npm run measure:perf -- --multi-track`; `stressDocument.test.ts`
      pins the authoring).
- [x] Quality gates: coverage ≥ 80% overall (`src/core` + storage +
      sync); e2e suite extended (sharing, multi-track); CI green;
      retrospective appended; tag **`v0.3.0`**, then declare **`v1.0.0`**
      after a ≥ 2-week soak with zero known severity-1 bugs (S1 = data
      loss/corruption, sync divergence or song resurrection, or a crash
      in core edit/sync/import-export paths; lesser bugs do not block the
      tag but are logged). — **done at phase close (local; the tag-
      pending posture mirrors P1/P2):** 1500 unit tests / 79 files;
      coverage 90.84% stmts / 89.3% branches / 93.12% functions /
      90.84% lines on the gate scope (`src/core` + storage + sync +
      library — `vite.config.ts` coverage.include; ≥80 gate); e2e
      suite extended (sharing: `tests/e2e-sync/sharing.spec.ts`;
      multi-track: `tests/e2e/multitrack.spec.ts` +
      `tests/e2e-sync/multitrack-import-export.spec.ts`) — 75/75
      default e2e + 34/34 sync e2e (real backend) green; server
      suites 716 checks (PHP unit 200 + smoke 32 + auth 114 + songs
      163 + account 60 + share 147); mock smoke 150/150; conflict-
      proof 3/3 re-runs green (the flake-watch item, closed for this
      gate); lint/typecheck/build/format:check clean (the 17-file
      drift swept at 87868ba; the teardown mtrk% leak — the P2
      contract recurrence — fixed + swept at the close, hygiene
      commits). CI: the workflow (`.github/workflows/ci.yml`) runs the
      full suite — the repo has no remote yet, so the first green
      remote PR stays the P0-gate record (Phase 0 note; the CI-local
      precedent of P1/P2). Retrospective appended in this revision
      (v0.28). Tag **`v0.3.0`** is cut on `main` after merge at the
      orchestrator's direction (gate process step 3); **`v1.0.0` is
      declared after the ≥2-week soak with zero known S1 bugs — the
      soak BEGINS at the tag** (owner: the declaration is out of the
      phase-close effort — ≥2 weeks is calendar time, not a commit;
      see the retrospective's soak-start note).

---

## Phase 4 — Playback & platform (candidates, order TBD by usage feedback)

- Playback (F6): MIDI/WebAudio synth, tempo map, metronome, loop
  selection; playback inside the shared learn view (FR-10.2.2); status-bar
  transport controls per FR-12.2.1.
- Server extras (F9): passkeys/WebAuthn, admin/ops tooling (password
  reset moved to P2 — FR-1.1.6).
- Additional instruments via registry (fiddle, ukulele, …) — cheap by
  design (02).
- Standard-notation view alongside tab; PDF/score export.
- TuxGuitar/Guitar Pro (`.gp*`, `.gpx`) + PowerTab (`.ptb`) import —
  04 §Secondary formats (TuxGuitar doubles as a secondary round-trip
  oracle, RT-3 — subject to P0.2g verification).
- Custom-tuning editor UI (FR-8.1.3) — **scheduled into P4 by owner
  decision at the P3 gate close (2026-12-21)**: the data model +
  validation shipped at P1.2 (`src/core/instruments/custom-tuning.ts`,
  the registry tests) and stay; the per-string semitone editor UI is
  the scheduled remainder (the earlier "lands with P3.6" lineage was
  the 06-internal delta the P3.8 triage reported — the P3.6 work items
  never included it; the P1-exit wording above carries the correction).
- v2 backlog items below.

Each Phase 4 candidate gets its own mini-spec (work items + exit criteria
in this doc's format) before implementation starts.

### P4.1 — Playback (F6) mini-spec

Owner-delegated engine recommendation: in-app **Karplus-Strong
plucked-string synth on WebAudio** — no external audio assets (PWA
offline-safe; the plucked-string timbre is the natural fit for fretted
instruments), lookahead note scheduler (two-clock pattern) with an
injectable clock so the scheduler is unit-testable without audio;
tempo map respected; per-track tuning from the registry; the sidebar
S/M controls feed the mix; transport lives in the status bar per
FR-12.2.1 + the mockup status bar (play/stop/metronome/loop); loop
selection = current measure or the selection range; metronome click
per FR-6.2. FR-6.3 (note-name tooltips) stays optional/deferred.

Work items:

- `src/app/playback/` module: scheduler (pure, injectable
  clock/audio context), synth voices (Karplus-Strong per pitch +
  per-track tuning), metronome click, loop bounds; `playback.css`
  owned by this lane (app.css untouched).
- Status-bar transport UI (play/stop/metronome/loop with
  aria-pressed states; Space toggles play/stop) — FR-12.2.1 assigns
  transport to the status bar.
- Editor integration: the transport reads the document model
  (tempo, signatures, onsets); learn-view reuse (FR-10.2.2) is a
  follow-up wave if the engine lands clean.
- Autoplay policy: the AudioContext is created/resumed only on a
  user gesture.

Exit criteria:

- [ ] Unit pins: scheduler (tempo map → schedule times, loop bounds,
      mute/solo), synth smoke (non-silent deterministic buffer),
      metronome cadence.
- [ ] e2e pins: play/stop/metro/loop toggle states; unit + e2e +
      sync suites stay green.
- [ ] No network assets for audio; offline PWA playback works.
- [ ] typecheck/lint/prettier green.

### P4.2 — Server extras (F9) mini-spec

FR-9.1 (passkeys/WebAuthn) is **optional per spec** and heavy in this
dependency-free PHP stack (CBOR/COSE from scratch) — **deferred as a
scheduling candidate**; mini-spec written when scheduled. This
mini-spec covers FR-9.2 ops tooling:

Work items:

- `tools/ops/` PHP CLI: user lookup (masked PII), account deletion
  (confirm flag, FR-1.1.6 deletion semantics), DB backup/restore
  wrappers (pg_dump/psql).
- `docs/ops-runbook.md`: backup/restore runbook (NFR-1), rate-limit
  bucket maintenance, log-mail transport inspection.
- No TS surface; the sync e2e suite must stay green.

Exit criteria:

- [ ] Runbook records the backup + restore proof steps.
- [ ] CLI validation gates (unknown flag → usage text + exit 2).
- [ ] Suite green; prettier/typecheck/lint green (TS side untouched).

## Phase 5 — Owner TODO wave (branch: remaining-todos)

The owner's remaining-list, converted to mini-specs with the decision
each lane must honour. Where the owner's wording left a choice open,
the decision below is the REASONABLE DEFAULT; his TablEdit oracle
outranks all of it. Green bar per lane as always; every lane passes
the review gate before it lands.

- **P5.1 multi-note selection.** Click selects one note; ctrl/cmd+
  click toggles a note in/out; shift+click extends a range from the
  anchor (same string and across strings, onset-ordered); dragging
  on EMPTY staff area marquees. Selection is a pure module
  (selection.ts) with add/toggle/range/marquee/clear operations and
  a stable order. Playback range: with a selection active, the
  transport's loop region defaults to the selection's onset span
  (play-button honours it); the toolbar/transport shows the active
  region honestly. Edits (move, delete, duration) operate on the
  whole selection.
- **P5.2 clipboard bugs (owner report).** Right-click paste does
  not work — diagnose cut/copy/paste end-to-end (clipboard state
  lifetime, menu wiring, store handlers); fix; pin each of the
  three operations in e2e (copy→paste round trip, cut moves, paste
  into measure appends).
- **P5.3 loop semantics (owner report).** Loop is a PURE ATTRIBUTE:
  toggling it while playing must NOT restart or resync playback;
  the transport checks the loop flag only when the end of the
  song/selection region is reached, and then wraps to the region
  start. The old "loop ON restarts the region" resync is deleted.
- **P5.4 note move by drag.** Drag a selected note (or any note —
  drag selects+drags) to a new cell; the move is a single undoable
  operation honouring the onset model (target onset minted from the
  drop cell; timing never moves OTHER notes). Chord stacks drag as
  a stack. Drag must not fire on plain clicks (threshold).
- **P5.5 multi-note move.** Dragging a multi-selection moves the
  whole selection preserving relative onsets (same single undoable
  operation); marquee-then-drag works.
- **P5.6 keyboard navigation rework.** Left/right move the cursor
  by the ruler's logical tick (the visible cell grid), NOT note-to-
  note; up/down switch STRING at the current tick (landing on the
  note of that string if one exists, else bare cursor); ctrl/
  cmd+left/right jump to the previous/next NOTE onset. The old
  note-to-note arrow behaviour is replaced; the shortcut help and
  specs follow.
- **P5.7 PDF export.** A real .pdf download alongside the TEF: a
  dependency-free client-side PDF writer (hand-rolled like the PNG
  encoder) embedding rasterised notation systems (SVG→canvas→JPEG
  XObject, DCTDecode) with one page per system layout; print CSS
  improvements (P5.8) reuse the same system rasterisation. Export
  menu gains "Download PDF"; the file carries song title + page
  numbers.
- **P5.8 print improvements.** Pagination, margins, header/footer
  (song title, page n of m), no clipped systems; combined with
  P5.7's rasterisation so screen-print and PDF agree.
  P5.7/P5.8 suite: 2060 unit tests (104 files) + 142 e2e green at
  the lane's commit 877707c (the lane report carries the counts).
- **P5 print/PDF re-layout lane (print-letter — owner spec landed).**
  Owner spec (quotes verbatim in the 05 FR-7.2 amendment): "US Letter
  stock", portrait, 0.5" margins, "up to 4 scaled measures on a
  horizontal line", text floor "at least 8pt I'd think". LANDED:
  the PRINT_PAGE_* constants are Letter portrait (the A4 record is
  superseded BY DESIGN — every A4-era pin was read + updated
  honestly: the MediaBox e2e pin (612 × 792pt), the page.pdf()
  formats, the @page size fence, the shrink-test inputs); the
  pagination planner itself keeps its structure (bands, gutter, greedy
  packing) and simply reads the new constants — the shorter sheet
  packs more pages. solvePrintLayoutUnit (printPagination.ts) is the
  adaptive solver: N = largest of [4,3,2] whose worst-window slot
  fit AND text-floor viability hold (4/4 → 4 per line at slot
  ≈ 12.83px post-fold (single source: PRINT_LAYOUT_BUDGET_PX); 6/4
  → 3; mixed meters force the worst window; the
  2-per-line fallback + the vacuous no-measure guard are recorded
  pins). The text font DECOUPLES from the unit
  (PRINT_TEXT_FONT_FLOOR_PX = 8 ÷ (0.75 × PRINT_SCALE) = 13.33
  layout px — derived, the chain pinned exact), threaded to the
  renderer as a PrintScore prop (the screen path passes none →
  screen geometry pixel-identical). The label collision posture
  (slot-condense via textLength + isolated-label relief, knockouts
  clamped to the rendered extent) is chosen, recorded at
  resolveFretLabelBox, and pinned by the rendered artifact
  specs/screenshots/print-letter-4up.png (seed + dense song; gated
  PDF_EXPORT_ARTIFACTS=1). The PRINT_LAYOUT_OPTIONS module constant
  is replaced by the document-adaptive solve — EditorShell memoizes
  it on the time-signature events + measure count (memo-dep
  identity preserved). Suite: 2268 unit tests (110 files) + 176 e2e
  (1 gated skip) + 47 sync e2e green at this commit. FOLLOW-UP OPEN
  (measured, pre-existing, NOT this lane): below ~920px viewport the
  header's action cluster crushes the song-switcher trigger to zero
  width (probe: 912px → 0px, 1000px → 41px, 1280px → 92px) — the
  switcher is unusable at narrow viewports independent of the print
  path; recorded for the responsive lane.
- **P5 print readability-floor lane (owner report).** Owner report
  (verbatim): "needs more vertical padding/separation of the notes to
  make them readable when printed out." LANDED: the print solver's
  line spacing is max(unit-scaled spacing,
  PRINT_MIN_LINE_SPACING_PX) = max(~11.45px, 0.72 × 12.5 + 4) =
  13.0 layout px — the floor DECOUPLES print staff height from the
  slot scale; the 4-per-line WIDTH target (the owner's) is untouched.
  CAP_HEIGHT_RATIO moved to core/layout/metrics.ts (single source:
  the knockout-coverage pin and the floor derivation share it;
  SystemView re-exports so its pins keep their import site). PINS
  RE-DERIVED honestly: the spacing pins now carry the max() form on
  BOTH solved branches (legibility 4/4 + the 12/4 fallback — the unit
  scale alone was the ~11.45px cramped report); the floor constant's
  derivation is pinned (margin 4 is the one judgment number);
  the clearance pin holds stacked-digit ink ≥ 3px at print (actual
  4.0); the knockout cap/pad pins re-evaluate at spacing 13 (height
  min(12, 12) = 12 — cap and base MEET; pad min(4, 0) = 0, the float
  pin carries the ulp honestly); the screen path is pinned at the
  base spacing (the floor is print-only). MEASURED PAGE DELTAS:
  seed 1→1 page, dense 1→1, 40 measures 2→2 (6+4), 120 measures
  5→5 (6/page) — systems-per-page is quantization-robust for
  6-string systems (the 7th needs 144.7px against 56.8px of headroom,
  fits neither before nor after); the trade bites at the 6→5
  boundary (139.07 rendered px): text on EVERY system (140.8px) packs
  5 per page — a 120-measure song goes 5 → 6 pages (+20%). Taller
  systems → more pages on long songs is the recorded price of paper
  readability (05 FR-7.2 amendment carries the trade). Suite at this
  commit: 2288 unit tests (111 files) + 1 skipped · 179 e2e passed +
  1 gated skip (PDF_EXPORT_ARTIFACTS) · 47 sync e2e green;
  artifacts regenerated at the new geometry (print-letter-4up.png +
  p58 print/pdf captures — viewed: stacked digits separated, 4-per-
  line packing intact).
- **P5.9 technique vocabulary (TablEdit parity pass).** Add to the
  technique set: strum marks (if not already), ghost notes, dead
  notes, ringing notes, slap, vibrato, tapping, tremolo, staccato,
  tied notes. Tied = tie curve between same-pitch same-string notes
  (distinct glyph from slides); each new technique carries a
  renderer glyph, a context-menu insert, and a lossless TEF extras
  carry (unknown-to-TablEdit values ride the extras like §15/§18c);
  RESTS become an explicit element (insert rest at a cell; glyph
  per standard tab practice — flagged for the owner's TablEdit
  cross-check). **AMENDMENT (owner-report lane — the insert-rest
  dense-song census): insert-rest at a COVERED cell (a cell inside a
  note's span) now TRUNCATES the covering run (all chord members
  sharing its onset) at the clicked onset and inserts the rest at the
  clicked cell — ONE undoable command; a non-representable truncation
  width leaves a bare hole (owner rule: holes render bare, never
  auto-rests).** The census on the owner's playing surface
  (Ban-AngelineBaker-Bas.tef track 0 through resolveCanvasTarget:
  glyph 0 / cellFree 0 / cellCovered 2945 / other 95 — 3040 cells,
  ZERO free) proved the old covered-cell refusal ("rests cannot split
  one") left the row dead EVERYWHERE in a dense song. The old title is
  superseded — a rest now DOES split a note, by truncation. See 05
  FR-4.5 for the full amendment.
  DISPOSITION (P5.9 review round, recorded): strum marks are read as
  the chord stack (the simultaneous stack is already notated); no
  separate strum effect was added. Accounting corrected per
  `git log -S` (P5.9 review round): tremolo joined the union THIS
  round; tap joined at P2.6; ghost-note, dead-note, let-ring, slap
  and staccato have been in the union since P1.1 — P5.9 gave them
  menu entry + glyphs, not new fields; vibrato pre-dated the pass;
  P3.2 joined nothing. Tied was never an effect (Note.tie carries
  it); strum never joined the union.
- **P5.10 fingering/picking indicators.** Right-hand indicators per
  note: finger picks (thumb p / index i / middle m / ring a) and
  straight picks (down/up stroke). Rendered as small glyphs
  adjacent to the fret number; set/clear via context menu; lossless
  extras carry; playback unaffected.
- **P5.11 repeating sections.** Repeat barlines with 1x/2x counts
  (notation), insert/toggle via measure context menu; playback
  EXPANDS repeats (the scheduler walks the repeat structure); TEF
  carry via extras when the v2 vocabulary lacks a repeat token.
  LANDED (lane N2 — recorded decisions):
  - TEF REPEAT FINDINGS (read before inventing, per the task): v2
    (Family B) carries a repeats SECTION (header @222 count; 2-byte
    records — `v2-repeat` extras, semantics beyond the span
    UNATTRIBUTED) + 0x5e repeat-ending components (`v2-repeat-ending`
    extras); v3 (Family A) has NO counterpart (§16b: "0xb7 ending is
    a semantic guess — clean-room rule: do not invent"). NO native
    token maps losslessly to the model, so model-created markers ride
    the serializer's carriedExtras channel hex-exact (the §18c
    pattern): synthetic `model-repeat` entries (canonical 4-byte
    encoding [kind][measureIndex LE16][count]) + the carry warning.
    The DOCUMENT model (IDB/sync JSON) is the native round-trip home;
    re-importing our own .tef export does NOT restore a marker
    (pinned, honest). Source-file repeats keep riding the persisted
    import bag hex-exact (the existing path — untouched).
  - REPEAT-COUNT CONVENTION: count = TOTAL passes (1x = the barlines
    are notation only, the section plays once; 2x = the standard
    repeat — the implicit default, NO digit printed; 3x/4x = the digit
    prints above the end bar line — a digit beats doubling the barline
    pair, which would read as two separate regions; TablEdit
    convention). The count rides the END marker (the closing
    instruction). Menu vocabulary 1x–4x; the model accepts any
    integer >= 1 (validate.ts bounds it).
  - LOOP/REPEAT CONTRACT (the simplest honest one, recorded): region
    bounds stay MEASURE-GRANULAR (LoopBounds untouched); the region's
    seconds map onto the EXPANDED axis (start = the first visit of the
    start measure, end = the LAST visit's end of the end measure). A
    loop over a whole repeat region wraps its FULL expansion per cycle;
    a loop over a PARTIAL overlap drags the intervening measures' visits
    along (the scheduler's pass is a single interval — recorded v1
    limitation). The scheduler itself is UNCHANGED: expansion lives in
    the timeline's visit walk (notes + metronome clicks + duration all
    ride ONE walk). The playhead mapping is visit-aware (one segment
    per visit, time-ordered) so the playhead rides the measure box on
    every pass instead of vanishing into the gap.
  - PLACEMENT RESIDUE (folded micro-fix, N1 review — reviewer-
    confirmed unowned): placeNoteAt + the delete-stretch path take the
    LARGEST representable width <= the span and the residue stays a
    BARE hole (the rest-lane decomposition posture; holes render bare,
    never auto-rests — the owner rule). The old `?? quarter` cast
    fallback was grid-blind; the old delete-stretch silently SKIPPED
    the stretch on unrepresentable spans. The representable-span
    behavior is UNCHANGED (largest-under == the exact duration on every
    representable span — the existing pins stay green).
  - Glyph convention: thin-thick double bar + a two-dot stack facing
    INTO the repeated passage; the glyph OWNS the boundary (the plain
    bar line it replaces is suppressed); at the song end the end glyph
    replaces the final double bar (the glyph's thick line IS the final
    thick line). Capacity/timing UNTOUCHED — repeats are annotation +
    playback structure, not extra slots.
  - PRINT PARITY: PrintScore renders the same SystemView per system —
    the glyphs flow to print without extra work (e2e-pinned against
    the print DOM, lane C needs no routing work).
- **P5.12 text/lyrics/extras in app.** Text sections (the §18f
  carry) render in the editor above the staff and in print; a text
  line is editable inline (click → textarea, Enter commits, Esc
  cancels); chord-name-in-text stays excluded from the chord model
  (§18f decision unchanged).
  LANDED (lane N3 — recorded decisions; full ledger in
  tef-format-notes §21):
  - MODEL HOME: `TabDocument.texts` — document-level, song-wide,
    ordered `TextSection { text, measureIndex? }`. measureIndex is
    OPTIONAL: the v2 text records carry NO position bytes (§18f), so
    carry-derived sections are unpositioned (stacked above the first
    system); a present anchor rides the song-wide measure remap
    (unpositioned sections survive every measure op). Chord names in
    text stay TEXT (§18f unchanged — no ChordEvents minted).
  - CARRY RECONCILIATION (no double carry): import populates the
    model from the carry (v2 texts + v3 text-event bodies; the hex-
    exact decode is the carry's own — flag byte skipped, UTF-8 →
    latin-1); the serializer's single source of truth is then the
    MODEL (bodies regenerate from document.texts; the bag's text
    entries are CONSUMED — not re-emitted, not carried, reported).
    Re-importing our own export restores the edited text (pinned).
    An explicit EMPTY list is kept (the legacy fallback reads absent
    as "pre-P5.12 document — migrate the carry"; collapsing would
    resurrect deleted carry). The legacy path (texts absent) is
    unchanged. RESIDUALS (recorded): the v3 0x39 position components
    stay extras (the position is not modeled; a dangling reference
    after line deletion is carried + warned, never spliced);
    measure anchors are document-model-only (the v3 body carries
    content — re-imported text is unpositioned); a P5.12 edit of a
    pre-P5.12 cached document replaces the (never-rendered) carry
    with the model list.
  - RENDERING: the band sits between the ruler and the chord band —
    small italic muted text, reserved ONLY where lines anchor (no
    clutter; the textless golden geometry is untouched). Print parity
    flows (PrintScore = the same SystemView; e2e-pinned against the
    print DOM).
  - EDITING UX CONTRACT (pinned): click → textarea at the line's
    position (font/size matched); Enter commits; Shift+Enter newline;
    Esc cancels; blur COMMITS; an empty commit DELETES the line;
    identical-text commit mints no undo entry; insert appends at the
    clicked measure + opens the editor immediately. Menu rows live in
    the MEASURE menu (chord-row precedent): insert always, edit/remove
    gate on a measure-anchored line (§18e first-wins; the unpositioned
    carry lines are click-only).
  - LYRICS: per-note lyrics stay OUT of this lane (the spec line is
    text sections). FOLLOW-UP (recorded, NOT built): once text
    sections land, a minimal per-note lyrics affordance (the reserved
    Note.lyric field, a line below the staff) is the natural next
    step — 03 Q2 still carries it as v2.
    Suite: 2065 unit tests (105 files) + 146 e2e green at commit
    (the lane report carries the counts).
- **P5.13 instrument-realistic playback.** Per-instrument synth
  profiles feeding the Karplus-Strong voice (string gauge/decay/
  brightness/body resonance: guitar warm, bass rounder and longer,
  ukulele brighter, mandolin paired-course shimmer, etc.) + per-
  string gauge falloff; the scheduler's voice picks the profile by
  instrument. Audible A/B documented in the lane report.
- **P5.14 more stringed instruments.** Add presets with default
  tunings + string counts: bass (4 & 5), ukulele, mandolin, fiddle,
  12-string guitar; inventory + Add-track list follow.
- **P5.15 Manage Instruments has logic.** The inventory dialog gains
  real behaviour: add a custom instrument (name, string count, per-
  string tunings via the existing custom-tuning editor), delete
  custom ones, and the inventory list reflects the store; built-in
  presets stay read-only.
- **P5 Manage Instruments trim lane (owner report).** Owner report
  (verbatim): "The manage instruments's 'Custom' section needs work
  as it's got a top line over the edit/delete buttons, but those
  buttons cover the majority of the width of the pop-up. Also, it'd
  be easier if the built in were trimmed down in white space and
  information since you can't edit/create tunings from this screen
  (other than editing the default on a custom instrument)." LANDED:
  the custom row no longer reuses the sidebar's STACKED action row
  (width:100% + border-top — its rule drew OVER the buttons while
  space-between spread the pair across most of the card): a compact
  .inventory-custom-actions cluster sits inline-RIGHT of the name,
  flex-basis auto, no rule of its own; the section divider (the
  border-top above the Custom heading) never crosses interactive
  content. BUILT-INS TRIMMED to one compact line each (name +
  default-tuning string count) — 7 sections / 17 preset rows became
  7 rows; the preset family is information this window can't act on
  (Add-track owns preset choice, the default pre-selects there).
  Whitespace cut with it: the card's column gap 14→8px (the
  two-class .settings-card.inventory-card override — the inventory
  block sits ABOVE .settings-card in app.css), row padding 2→3px.
  Every capability kept: choose-as-default lives in Add-track
  (untouched), add/edit/delete custom + the confirm step intact.
  PINS: the editor.spec inventory pin re-pinned to the trimmed
  contract (name + string count, no preset names, no default
  marker); custom-instruments.spec gains a geometry pin at 1280×620
  (cluster < half the card width, inline right of the name, buttons
  ≤32px side by side, the section rule above the row, the cluster's
  border-top computes 0px, no .track-row-actions reuse). EVIDENCE:
  screenshots/instrument-dialog-before.png (the defect) +
  instrument-dialog-trim.png (the fix), both 1280×620, viewed.
  Suite at this commit: 2288 unit tests (111 files) + 1 skipped ·
  180 e2e passed + 1 gated skip (PDF_EXPORT_ARTIFACTS) · 47 sync
  e2e green.
- **P5 roster lane — dobro in, 12-string out (owner decision).** Owner
  quote (verbatim): "Should we add the dobro as a standard instrument
  and drop the 12-string guitar from that list?" — YES to both (agent
  analysis endorsed), with preservation. LANDED:
  `src/core/instruments/dobro.ts` joins the boot-time stringed set
  (`registerP514InstrumentSet` — the name stays: it is the established
  boot registration point, and renaming it would churn the specs'
  historical record for zero behavior change): six SINGLE strings (no
  courses), presets "Open G (DGDGBD)" (default; D2 G2 D3 G3 B3 D4 —
  identical MIDI multiset to guitar's Open G; the TEF resolver's
  first-match order keeps Open G 6-string tracks resolving to guitar
  exactly as before — the recorded fiddle ↔ banjo collision posture)
  and "Open D (DADF#AD)" (D2 A2 D3 F#3 A3 D4 — the guitar DADGAD
  octave placements with G3 → F#3). Playback profile: resonator
  character — burst 0.05 (near-white; the banjo keeps the 0 crown),
  damping 0.9905 (short-ish, between banjo and ukulele), body peak
  480 Hz / 0.45 (the cone reads brighter than the banjo head), gauge
  ref D3 (50); NO course shimmer, NO drone. 12-STRING REMOVAL: the
  module, the registry entry and the profile are gone. PRESERVATION —
  the two real-world conventions live on as custom-reproduction
  recipes (Manage Instruments → Add custom instrument → 12 strings →
  per-string MIDI values; custom instruments carry no preset family
  and NO course grouping — the recipe preserves the tuning, the
  string count and the names; the paired-course display/entry
  convention is NOT carried, recorded limitation — the jangle itself
  rides the tuning). **Recipe 1 — "Standard (Octave Pairs)":** ALL
  six courses octave-paired, course-ordered (lower string of each
  course first): E2 E3 | A2 A3 | D3 D4 | G3 G4 | B3 B4 | E4 E5 =
  [40, 52, 45, 57, 50, 62, 55, 67, 59, 71, 64, 76], names E E A A D
  D G G B B E E. **Recipe 2 — "Standard (Unison Top Courses)":** the
  Rickenbacker convention — the lower four courses octave-paired, the
  B and E courses UNISON (what most production 12-strings ship;
  avoids the top-end chime): [40, 52, 45, 57, 50, 62, 55, 67, 59,
  59, 64, 64], same names. GRACEFUL FALLBACK (verified, not
  invented): a saved song/track referencing the retired id does NOT
  break — tracks render/play from their CAPTURED ref (the registry is
  never consulted for that), playback degrades the id to
  GENERIC_PROFILE (the existing unknown-id fallback, now pinned for
  the retired id), the tuning dropdown shows "Custom (imported)", and
  the sidebar instrument select — the one resolution point with no
  fallback — gains a disabled "<id> (unavailable)" row instead of a
  blank bind (the MigrationDialog's raw-id fallback vocabulary; the
  same class as deleting a custom instrument in use). TEF import:
  the pitch-multiset resolver falls through to its documented string-
  count/pitch-range heuristics with a warning (core/tef lane,
  unchanged). PINS: registry.test (roster keys +dobro/−twelve-string,
  the retired-id pin, the dobro preset pins); instrumentProfiles.test
  (the seven-id selection pin, the retired-id GENERIC pin, the
  mandolin-only shimmer pin + the dobro character pin, PROFILE_IDS
  keys); engine.test (the same-pitch/different-profile fixture rides
  guitar vs dobro); customInstrumentsStore.test (the hydration guard
  denies `dobro` — the swapped P514 id); e2e (editor.spec: built-in
  row count 7→7 + the Dobro row + no 12-String + the Add-track picker
  pin; custom-instruments.spec: the unknown-id fallback pin via the
  delete-in-use flow). A/B: `npm run ab:render` regenerates the
  parameter table and the WAV pairs with the dobro row (the generator
  derives from PROFILE_IDS — eee3570's drift lesson); the
  mandolin/banjo measurements are unchanged. EVIDENCE:
  screenshots/instrument-dialog-roster.png (the dialog after the
  swap, 1280×620, viewed). Suite at this commit: 2291 unit tests
  (111 files) + 1 skipped · 182 e2e passed + 1 gated skip
  (PDF_EXPORT_ARTIFACTS) · 47 sync e2e green.
- **P5 canvas cell hit lane — the drawn slot-region origin (owner
  half-cell report).** Owner quote (verbatim): "on the note canvas
  when I click in a cell it's a little weird. if I click the right
  half of the cell it highlights the cell I'm targeting, but if I
  click the left side of the cell it highlights the cell to the left
  of the one I'm targeting." ROOT CAUSE (agent-verified): the
  resolveCanvasTarget CELL path floored the TICK-GRID coordinate
  (x − gridX)/w, but the drawn cell-family boxes (edit cursor, hover
  cell, ghost) are measure-box slot REGIONS: gridInset = w/2 ("the
  box edge is the indicator, the grid is the rhythm"), so slot s's
  box spans [measure.x + s·w, measure.x + (s + 1)·w) while the floor
  grid sat half a slot right — a left-half click (v ∈ [s − 0.5, s))
  floored to s − 1. FIX (one point): the cell path floors the REGION
  coordinate (x − measure.x)/w; the glyph/box path keeps
  round(gridCoordinate) unchanged (boxes straddle their tick; a box
  hit stays on its own onset — the f01692f/812e578 4.75-beat
  decomposition contract survives UNDER THE NEW ORIGIN: the regions
  are tick-CENTRED, so round(v) ≡ floor(v + 0.5) — the two mappings
  address the same column, and the centre pins re-derive against the
  region origin honestly: the first-beat centre is measure.x + w/2,
  not a shifted tick fraction). gridInset untouched — the DRAWN grid
  is right; the hit mapping rode the wrong origin. Every cell
  consumer (cursor, insert family, menu slotOffset, drag-drop,
  marquee) reads target.slotOffset from resolveCanvasTarget — one
  fix point covers all. PINS: interaction.test (left-half → s /
  right-half → s per region; exact boundary → s on the probe-exact
  list [3, 4, 5, 8, 9, 10, 13, 15] — the 2-decimal roundPx puts the
  other boundaries 1 ulp below s, recorded in the pin; right-edge
  clamp → 15; all-16-region centres; the glyph-box independence pin
  re-derived; MUTATION-PROOF: reverting the origin to gridX in the
  sandbox reddened 6 pins incl. the new left-half and boundary
  pins); e2e (NEW left-half insert-rest pin — the old mapping sends
  it one cell left: 3 rests vs 2; every centre pin re-derived from
  the (k + 1)/16 tick-grid idiom to the (k + 0.5)/16 region idiom
  across editor / drag-move / rest-middle-line / rest-selection-
  chrome — the re-derivation corrected the assumption that the old
  centre pins stayed valid: (k + 1)/16 is the drawn regions'
  BOUNDARY under region-floor, dust-decided); specs 05 FR-12.4.3
  amendment (the THIRD alignment truth). Suite at this commit:
  2295 unit tests (111 files) + 1 skipped · 182 e2e passed + 1 gated
  skip (PDF_EXPORT_ARTIFACTS) · 47 sync e2e green.
- **P5 context-menu rework lane — family submenus (1-level cap), the
  symmetric measure block, the single Paste (owner report).** Owner
  quote (verbatim): "Do we need a 'Insert note at cursor...' in the
  context menu if the cursor is going to move to where we click? that
  seems unnecessary and uninituitive. I'm also wondering if we can
  clean up some of the context menu options because there is insert,
  edit, and delete a couple of times and an insert before/after/
  delete pattern a couple of times as well. I'm also noticing that if
  you click on an actual note you can't add things like repeat/text/
  whatever but you can if you click on any cell that doesn't already
  have a note. That's also unintuitive." RULINGS (verbatim): "I'm
  okay with nesting 1 level deep is fine. If we're going more than 1
  level we need to confirm." + "we don't need two paste button with
  different descriptions, one simple 'Paste' is good enough." SHIPPED:
  (1) the "Insert note at cursor…" row + its action vocabulary
  retired — the click moves the cursor to where it lands and the
  cell-scope fret flyout ALREADY places at the clicked cell, so the
  cursor-targeted row was redundant; the gate planner
  (insertNoteAtCursorBlockFor) retired with it; the insertNoteAtCursor
  ACTION stays — the digit fast-entry lane rides it. The fret flyout
  renamed BY SCOPE ("Insert note ▸" cell / "Set fret ▸" note — the
  action ids insert-fret / set-fret-<n> stable across the rename).
  (2) FAMILY SUBMENUS (1 level): Repeat ▸ / Text ▸ / Chord ▸ /
  Measure ▸ / Signature ▸ replace the root's triple insert/edit/
  delete + double insert-before/after/delete; the Technique ▸ →
  Bend ▸ / Release ▸ nesting FLATTENS (family-prefixed "Bend 1/4"-
  style rows, separator-grouped, checked states + open-string/rest
  conditions preserved per row, §11 notation unchanged); the repeat
  count flyout flattens into the Repeat ▸ rows (the pinned 1x–4x
  vocabulary unchanged — the design's "2x / 3x / 4x" enumeration read
  as shorthand; the spec pins 1x–4x, 1x = the barlines are notation
  only). (3) SYMMETRY: ONE measure-block builder (families + Paste)
  serves BOTH menus — the note menu now carries the measure families
  (the owner's "clicking a note can't add repeat/text/whatever"
  report); the note menu's chord target is the clicked note's own
  beat (derived from the note's onset at the right-click — a
  position-0 default would ignore where the owner clicked). (4) ONE
  "Paste" row per menu (the scope decides the target — note: before
  the selected note, cell: append to the right-clicked measure; the
  disabledTitle states it); "Paste into measure" retired; Cut/Copy
  remain note-scope. (5) The Signature family's key-remove row rides
  the store's existing removeKeySignatureAt (the key dialog was the
  only wired surface — the asymmetry healed; a key event is
  removable at ANY measure, measure 0 included). PINS:
  menuItems.test re-derived (labels, family traversals, the symmetry
  pin — mutation-proved: dropping a row from one scope's block
  reddens it; the 1-level pin — owner ruling verbatim in the pin
  comment; the paste-single + retirement + scope-delta pins);
  editorStore.test (the retired gate's block removed; the digit
  lane's pins stand); e2e re-walked (editor / chords / repeats /
  text-sections / multitrack / chord-manager — the family flyout
  traversals; the cell-flyout places-at-the-clicked-cell pin
  re-derived from the retired cursor-cell pin; the bottom-windowing
  pin's screen shrank 300→240px — the family consolidation shrank
  the measure menu below the old overflow threshold, the same claims
  (fully on-screen + internal scroll) bite again). Specs 05 (FR-3.2.1
  - FR-12.8.2 amendments; FR-12.7.4 + FR-12.7.5 cross-ref
    corrections). Suite at this commit: 2297 unit tests (111 files) +
    1 skipped · 182 e2e passed + 1 gated skip (PDF_EXPORT_ARTIFACTS) ·
    47 sync e2e green.
- **P5.16 Chord Manager.** A manager surface (from the chord dialog
  and/or library): list/search chords, add/edit/delete CUSTOM
  chords (name + fret diagram per current tuning), delete/restore
  built-ins is NOT offered (presets stay read-only); the chord
  dialog's palette consumes the manager's library; persistence via
  the custom-stores pattern (local + sync extras where the pattern
  already does).
- **P5 follow-up (open — P5.2 review round).** Legacy triplet onsets
  are fractional today (normalizeOnsets' cursor accumulates 16/6-slot
  triplet widths), so legacy triplet measures disable the paste rows
  instead of pasting; the real fix is an integer-minting
  normalizeOnsets.
- **P5 follow-up (CLOSED — rests-selectable lane, owner request).** A
  rest is glyph-clickable (resolveCanvasTarget hit-tests rests) and
  selectNote has no rest guard: select-a-rest + type-a-digit ran
  setSelectedNoteFret on a fret:-1 note — the rest became a sounding
  note. FIXED: the refusal landed at the ROUTING POINT (the
  setSelectedNoteFret action — the one surface the keyboard digit AND
  the touch pad share): an isRest target does NOTHING — no command
  fires, canUndo stays false, the fret stays -1 (no silent shrug, no
  sounding rest) — and the note menu's fret row states the condition
  ('Rests cannot take fret numbers' — the FR-12.8.2 gate/action
  agreement the insert family's review recorded; the keys are silent
  by nature, the menu row remains the communicated surface).
  createSetNoteFretCommand itself keeps its documented -1 fret range
  (a sounding note CAN be turned into a rest by other paths — the
  refusal is the digit/edit path's, not the command's vocabulary).
  The owner request folded into the same lane: rests are selectable
  like notes on every keyboard walk (landCursorOn addresses a rest's
  onset column, string-independent; shift extends through rests;
  jumpCursorToNote keeps its note-onset semantics — a rest is not a
  note onset; duration/delete ride the existing contracts — pinned
  unit + e2e). specs/05 FR-3.2.4/FR-3.2.1 carry the wording.
- **P5 follow-up (open — rest-glyph review round 6b145ea).** The
  degeneracy scan's command split still cannot see zero-length
  segments ACROSS command boundaries (M-to-M pen moves) — the
  within-command scan added this round covers the spike class the
  band engine emits; the cross-command blind spot is recorded, not
  fixed (the engine never emits an M inside a contour today).
- **P5 follow-up (open — rest-glyph lane 77dc448).** Three recorded:
  (a) the UNIT WART — SystemView passes unit=16 while layout line
  spacing is 20, so rest metrics ride a v1 constant instead of
  staff-space — **CLOSED by the owner feedback lane (rest-glyph v2
  round):** the rest unit now rides SystemView's lineSpacing(layout,
  system) primitive (one unit == one staff space) and the family was
  re-proportioned against it (REST_GLYPH_METRICS); (b) the rest
  SELECTION HIGHLIGHT box is still the v1 18px rect behind the glyph
  (still open — the v2 lane moved the glyph onto its onset column but
  left the span-hugging highlight alone); (c) paths.ts (~750 lines)
  band engine (offsets, miters, fillets, winding guard) deserves
  extraction before a second glyph family rides it.
- **P5 follow-up (open — insert-rest census lane 586d93f).** Render-
  level pins for the truncation: a truncated chord stack renders one
  column, and an insert-rest residue hole renders bare staff at the
  render level (both behaviors are pinned one level down today — data
  contract + shared layout logic — the render pin would close the
  gap).
- **P5 follow-up (open — rest-glyph lane 82e5573).** Two hygiene
  exports remain: (a) `restBarBandY(base, anchorY)` out of paths.ts so
  the renderer's bar posture (whole hangs / half sits) is single-
  sourced instead of re-derived in SystemView's dot/highlight math;
  (b) the specs/05 FR-3.4.2 amendment's five decision clauses bullet-
  listed for breath (the amendment quotes the owner verbatim and
  keeps the reference filename typo — both stay).
- **P5 OPEN DESIGN (rest-run posture — owner deliberating, no lane yet).**
  Inserting a rest on a covered cell fills the freed span to the next
  event with the greedy restsForWidth run (lane P5.9 contract), which
  reads as "auto-added rests" to the owner (his example: whole rest at
  beat 1 split at 1.5 → 1/8 + half@1.5 + quarter@3.5 + eighth@4.5).
  Options weighed: (A) keep the run (engraver-standard, no unnotated
  silence); (B) match the notes contract (largest single representable
  duration ≤ span, dotted included, residue a bare hole — consistent
  with holes-render-bare and one-duration-per-element); (C) beat-aware
  decomposition (engraved convention: rests don't cross beat/middle-
  of-measure boundaries). Owner's read (verbatim): "(B) sounds more
  correct for the editor, but when printing/exporting to PDF it'd be
  the most incorrect of the three. We'll think on this a bit more."
  Assistant's added consideration for the deliberation: the tension is
  per-OUTPUT, so a split posture is viable — model holds (B)'s single
  rest + bare hole, and the PRINT/PDF renderer expands measure-internal
  holes into beat-grouped rests at render time (display-only, like the
  repeat playback expansion), giving each context its correct posture
  without touching the model. Parked until the owner decides.
- **P5 ledger correction (canvas-zone lane 6a4c4c8).** The commit
  title says "footer overlap killed" but the diff performs NO
  observable behavior change at the default viewport (pre/post
  geometry pixel-identical — review round 2 measured it): the true
  sentence is "pins the scroll posture explicitly and hardens the
  computed flex minimum." History is not rewritten; the correction
  rides here.
- **P5 follow-up (open — rest-truncation lane 9e80476).** The e2e
  centre-fraction idiom hardcodes /16 twice (the new owner-flow pin's
  (k+1)/16 and insertRestAtColumn's hitBox.width/16) — fine while
  every seeded measure is 4/4; a future non-4/4 pin copying the idiom
  lands on a floor boundary. Make the fraction slotsPerMeasure-
  relative when a non-4/4 seed first appears (review round 2).
- **P5 follow-up (open — rest-collision review round bab16e4).** The
  onset-collection scan lives in THREE places (placeNoteAt's atK loop,
  insertNoteAtCursor's atK loop, the gate's notes.some) with two
  near-identical rest-leader exclusions: extract one pure
  resolveOnsetCell(notes, onset) answering select/stack/refuse-rest/
  insert, consumed by both actions AND the gate, so gate/action
  agreement is structural instead of commented.
- **P5 follow-up (open — cursor-walk lane 6785dab).** DRY mirror:
  cursorStringWalkOrder re-implements layoutTrack's options-free
  course-grouping fallback; when the P2.6 explicit-course-pairing
  debt lands, extract effectiveCourseGrouping/effectiveStringLines
  into core/layout/strings.ts and consume it from both sites (the
  try/catch degrade judgment stays at the walk's call site).
- **P5 follow-up (open — P5.13 sign-off round).** e2e flake ticket:
  tests/e2e/text-sections.spec.ts once reddened with 'IntroIntro
  riff' (editor-session lifecycle race: blur/unmount vs fill timing
  under parallel workers; the store has no append path). 3/3
  single-file and 152/152 full-suite on rerun — filed so a once-in-
  ten suite does not someday hide a real regression.
- **P5 follow-up (open — P5.1 review round, deferred gate).** The
  controller subscription's region-driven resync gate was deferred:
  ctrl+click keeps the selection HEAD invariant by canonical order,
  so a head-value-compare gate detonates the re-anchor pins; the
  correct gate computes bounds pre-gate (>5 lines + re-pin).
- **P5 follow-up (open — P5.1 review round).** Undo leaves the
  selection keys clamp-only after a structural edit: the insert/
  delete key-shift rides OUTSIDE the undoable command, so undo
  restores the document but never inverse-shifts the keys — they are
  sanitize-clamped (noteIndex capped to the last note, vanished
  measures dropped) and can therefore address the WRONG note, and
  deleteMeasureAt + undo drops the deleted measure's keys
  permanently. The real fix is an inverse-shift (the command knows
  its insertion/deletion point and undoes the key shift with it) or
  capturing the pre-edit key set in the command so undo restores it
  exactly.
- **P5 selection-gesture + group-menu lane (owner report).** Owner
  report (verbatim): "When I want to select multiple notes right now
  I have to click the first note and then hold SHIFT and click the
  last note in my group. If I click and drag it just moves the note I
  clicked. I still need to be able to move notes by dragging them
  around but the select could be done via drawing a rectangle that
  selects all the items within its boundaries and then right-clicking
  any of the selected notes should give a context menu for the note
  group (thinking specifically things like copy/cut)." RULINGS
  (verbatim): "That sounds reasonable. go for it." (the arming rule:
  plain drag on a glyph moves, Shift+drag on a glyph marquees, empty
  - drag unchanged, the marquee REPLACES the selection) + "(b) is
    fine either way" (the count labels → header count + per-row
    counts). SHIPPED: the arming matrix moved into usePointerDrag's
    armedModeFor (the arming source — the unit pin is mutation-proof:
    reverting the shift branch reddens it); the shared threshold
    decides the gesture (sub-threshold shift+click still extends — the
    click path is separate from arming); the live rect rides every
    marquee arming (not gated on the arming mode); the group menu
    (N>1: "Note — N selected" + "Cut/Copy/Delete N notes" — the rows
    stay live: cut/copy/delete are group-aware at the store; N=1
    keeps the plain labels; Paste unchanged); right-click preserves an
    existing selection (the menu's chord target reads the clicked
    note's onset by position). VERDICTS recorded: Duration ▸ is
    group-aware at the store (verified + pinned — the action iterates
    the selection keys, the gate proves every member's span);
    Technique ▸ is single-note-only at the store → the honest GATE
    (the condition title "Techniques apply to one note at a time —
    select a single note"; the store pin holds the primary-only
    verdict). The dropped add-at-release rule is a recorded decision,
    not an omission (specs/05 FR-3.2.1 + FR-12.8.2 amendments carry
    the verbatim). Suite at this commit: 2314 unit tests (111 files) +
    1 skipped · 186 e2e passed + 1 gated skip (PDF_EXPORT_ARTIFACTS) ·
    47 sync e2e green.
- **P5 marquee-from-anywhere lane (owner report — follow-up to the
  selection-gesture lane).** Owner report (verbatim): "works okay,
  but you have to have a note to start the rectangle with which makes
  it a little awkward. Can we make it so that you can draw the box
  from anywhere on the canvas and it'll highlight the notes within
  the box rather than having to have an existing note as a starting
  point?" SHIPPED: the arming matrix's null landing retired — EVERY
  non-glyph landing arms the marquee (empty cell unchanged; covered
  cell + the outside — above/below a staff band, the canvas margins,
  the gutter, between systems — new), modifier-blind; the glyph row
  untouched (bare → move, Shift → marquee, ctrl/cmd/Alt → nothing).
  The shared threshold is undisturbed: a sub-threshold release keeps
  the CLICK's semantics per landing (the outside click still
  deselects, the covered-cell click still targets — OWNER ITEM 1).
  CONFLICT AUDIT (recorded): the text-line consumer wins first — a
  pointerdown inside a `data-text-line` element never arms, because
  pointer capture RETARGETS the trailing click to the capturing
  wrapper (probed in Chromium) and would blind the P5.12 click-to-edit
  fast path; every other wrapper consumer audited and stands (the
  chrome is outside the score svg; the sticky ruler / overlay /
  playhead are pointer-events:none). The rect paints from the arming
  point anywhere (the overlay spans the whole layout — no staff-band
  clip); the commit is unchanged (selectNotesInRect, replace).
  PINS: usePointerDrag.test (the re-derived matrix — every landing ×
  bare/shift/ctrl/meta/alt, the shape pin holding the glyph row as
  the only modifier-bearing landing); e2e marquee-from-anywhere.spec
  (the top-margin + side-margin + covered-cell drags across the
  3-note group, the rect witnessed mid-gesture, the replace witness,
  the two sub-threshold click-preservation walks). MUTATION PROOF:
  reverting the non-glyph branch reddens the three drag pins;
  removing the text-line exclusion reddens text-sections.spec's
  click-edit walk. Suite at this commit: 2317 unit tests (111 files) +
  1 skipped · 191 e2e passed + 1 gated skip (PDF_EXPORT_ARTIFACTS) ·
  47 sync e2e green.
- **P5 library small-screen design lane (owner report).** Owner report
  (verbatim): "On the Library, can we adjust the buttons to include
  icons to free up some horizontal space on smaller screens? We also
  need to clean up the design for smaller screens on the library as
  there is a lot of white space with text that's all the same size and
  just looks amateurish." SHIPPED (LibraryView.tsx + the library block
  of app.css only — no other view's content moved): the five row
  actions gained the hand-rolled icon set (pencil / sliders / copy /
  file+arrow / trash; plus + cross on the empty-state CTAs), the
  icon-only collapse extended to the row buttons at ≤900px (aria-label
  - title intact — the e2e locators ride data-testid, nothing broke),
    the ≤700px stacked row became a two-line card (grid AREAS on the
    existing DOM: whole-cell clicks + locators survive) with a 15px/600
    title over a muted 12px meta line, and the small-screen rhythm
    tightened (row 124px → ~75px; shell gaps in). Desktop rhythm
    untouched. RECORDED GAP (not fixed here — outside the lane's
    ownership): the sync teardown LIKE list still misses several bespoke
    uniqueUsername prefixes (libicons-, libsort-, libopen-, navexit-,
    longtitle-, libsortphone- — pre-existing leaks, review round
    551de88 caught libsortphone- missing from the first list); this
    lane's spec uses the default
    e2esync- prefix so it leaks nothing. Suite at this commit: 2317 unit
    tests (111 files) + 1 skipped · 191 e2e passed + 1 gated skip
    (PDF_EXPORT_ARTIFACTS) · 50 sync e2e green.
- **P5 library batch-scale lane (owner approval).** Owner verdict
  after the agent assessment of 200-song behavior (verbatim): "I
  like all three options." SHIPPED (05 FR-2.2.1 + FR-1.2.4
  amendments): the export-all MODE-CHOICE DIALOG ("One .zip file
  (recommended)" vs "Separate files (sequential downloads)" +
  Cancel — the RestoreChoice precedent; window.confirm retires for
  the flow; the FR-2.2.1 batch-permission note rides the dialog),
  the hand-rolled STORE-method ZIP writer (library/zipWriter.ts —
  local headers + central directory + EOCD + CRC-32, FIXED 1980
  timestamps for byte-determinism, UTF-8 names with the EFS flag,
  no ZIP64 — bounds guard loudly; ONE download named
  `<user>-library-<N>-songs-<date>.zip`), per-file progress on BOTH
  paths ("Packaging k / N…" / "Exporting k / N…" — state.progress +
  the tef-io-progress line; the sequential writer's hook fires per
  entry before its delay window), restore honesty ("Restored k of
  N songs" / "— failed: …" bounded at 5 titles + "and N more";
  landed-work enumeration on an unexpected throw; outbox semantics
  unchanged — what enqueued stays enqueued), and drain depth (the
  derived "Syncing k of N…" text + the library appbar pill during
  a drain — placement recorded: the pill already existed; no new
  chrome). ZIP cross-checks: the independent test reader
  (zipTestReader.ts — EOCD → central → local) + node:zlib crc32 on
  every CRC field + recorded python zipfile / Info-ZIP CLI dev-step
  verification. Suite at this commit: 2349 unit tests (112 files) +
  1 skipped · 191 e2e passed + 1 gated skip (PDF_EXPORT_ARTIFACTS) ·
  53 sync e2e green.
- **P5 download flyout lane (owner request).** Owner request
  (verbatim): "On the editor, can we combine the 'download .tef' and
  'download pdf' header buttons into one button with either menu or
  dialog options? Then on the library, I'm thinking to change the
  'Download .tef' to follow same logic, but let me know if you
  disagree." DISAGREE-CHECK: the agent agreed both surfaces and
  briefed the owner on the library's hidden-render requirement (the
  library route carries no print DOM); no objection — shipped as
  briefed (05 FR-12.1.2 + FR-2.2.1 amendments carry the verbatim +
  the judgment calls). SHIPPED: the header's two download buttons
  became ONE "Download" trigger + a two-row flyout (the rows ride
  the EXISTING handlers — neither export's behavior changed; the
  old testids moved ONTO the rows, every e2e click site re-pinned);
  the library row's "Download .tef" button became the SAME flyout
  trigger (1:1 replacement — no extra row width; icon-only ≤900px
  with the caret hiding, the small-screen square stays bounded);
  the library PDF rides a hidden-render path (cache record → the
  editor print lane's mirrored layout inputs → PrintScore mounted
  into an offscreen LAID-OUT container (position fixed, never
  display:none — the StressTestView precedent) → host-scoped system
  nodes → the SAME exportSongPdf writer → anchor download named
  under the editor's rule → unmount in `finally`). Flyout mechanics:
  the house popover pattern (useDismiss — Escape + outside click;
  aria-expanded) REUSED, plus the lane's a11y addition — focus
  lands on the first focusable row (useLayoutEffect — the house
  rationale; review-round honesty correction: the pin's timing
  tolerance is bracketed at (16ms, 200ms] — a passive effect's rAF
  flush beats Playwright's click→evaluate round-trip, so reverting
  to useEffect does NOT redden the pin as originally claimed; the
  a synchronous click+read hardening was TRIED and REJECTED
  (preact's flush does not complete inside the dispatched click's
  task — it false-reds on real code), so the pin keeps the
  post-open read with its bracketed tolerance; the development-time
  catch that DID bite was a focusin probe: the pop ref was never
  attached, so focus and measured placement both read a null ref —
  fixed before landing). Review round also: focus
  RETURNS to the trigger on close (Escape / outside-click / row-
  click all stranded keyboard users on <body> otherwise), and
  .pdf-render-host joins the @media print chrome-hide list (a
  Ctrl+P inside the 1-2s export window must not print the
  offscreen blocks). FOLLOW-UP RECORDED: the library row PDF
  prints the FIRST track with no UI qualifier — a multi-track
  song's "Download PDF" silently drops tracks 2..n (the judgment
  is recorded; a "printed track 1 of N" toast line or a
  multi-track pin is the candidate next step — the list view
  carries no track count today). Measured
  placement for the library pop (the row lives inside an
  overflow:hidden table + overflow:auto main — an absolute pop would
  clip; the sync-panel-below/ContextMenu precedent). Suite at this
  commit: 2357 unit tests (113 files) + 1 skipped · 193 e2e passed +
  1 gated skip (PDF_EXPORT_ARTIFACTS) · 56 sync e2e green.
- **P5 chord-neck lane — the chord form's visual neck (owner
  request).** Owner quote (verbatim): "Chord editor ... should work
  visually via clicking on strings at frets offset from the nut
  rather than via the current dropdowns. That would be much more
  intuitive. Just make sure to sort out how to switch from muted to
  open strings along with fretted notes (maybe doubleclick or
  shift+click?)". SHIPPED (05 FR-11.2 amendment carries the full
  ruling): the six per-string <select>s + their FRET_OPTIONS
  vocabulary RETIRED; the add/edit form's fret input is a visual neck
  riding the preview glyph's diagram family (same metrics, 3× editor
  scale — recorded judgment call; hit mapping = region floor on the
  drawn origin, the canvas house rule, clamped into the surface).
  Gestures: cell click → fret; cap-marker click → X ⇄ O; dot
  double-click OR shift+click → release (the owner's "maybe?" honoured
  in full); fretted→muted is the documented TWO-STEP path (release,
  then cap — a fretted string carries no cap marker, the glyph
  family's own rule). Keyboard: one slider stop per string below the
  neck (SVG aria-hidden; stops carry the AT semantics; Tab in string
  order), ArrowUp/ArrowDown walk [muted, open, 1..12] LIVE with NO
  wrap (clamped at both ends — recorded), aria-label "String E —
  fret 2". Window: 1..max(4, maxUsed+1) clamped at CUSTOM_CHORD_MAX
  _FRET (headroom row above the highest used fret). Pure logic in a
  new module (src/app/components/chordNeck.ts — geometry, hit
  mapping, ladder, gesture dispatch, reachability matrix) so the
  node-env unit suite pins the contract without a DOM (the
  AppHeader.test.ts split); decorative strokes pointer-inert so cell
  -centre clicks never land on a string line first (Playwright
  actionability caught it live). Suite at this commit: 2391 unit
  tests (114 files) + 1 skipped · 198 e2e passed + 1 gated skip
  (PDF_EXPORT_ARTIFACTS) · 56 sync e2e green. Screenshots
  specs/screenshots/chord-neck-before/after.png viewed + committed.
- **P5 chord-dialog instrument-awareness lane (owner report).** Owner
  report (verbatim): "the insert chords dialog isn't tied to a
  specific instrument and should be. I have a guitar and banjo track
  in one of my songs and when I go to the chord manager it always
  shows the guitar chords, but the chord library in the sidebar it is
  instrument aware." LANDED (05 FR-11.2 amendment carries the full
  record): the insert dialog's palette + preview and the manager's
  list + form preview re-voice every shape — built-ins AND customs
  (the merged library rides the identical path, custom-wins
  collisions unchanged) — through the SIDEBAR's derivation
  (`diagramTuningForInstrument` + `deriveShapeForTuning`; the
  reference implementation stays untouched); source of truth is the
  editor's SELECTED track (the track the chord rides — FR-12.3.2;
  `insertChordAt` places on it), read from the store via the new
  shared module (components/chordVoicing.ts — pure track→tuning
  resolution + the selected-track hook; the manager's only render site
  is inside the chord dialog, so both dialogs read the same selector
  — no standalone fallback posture exists). Authoring box UNCHANGED
  (recorded): the neck edits the standard guitar box; the form's note
  now states the pair explicitly (authored box vs. preview voicing —
  on a banjo track the mismatch reads as design, not bug). Symbols
  stay instrument-agnostic (FR-11.1 — submit carries the symbol;
  pinned). PINS: unit (chordVoicing.test.ts — pipeline identity on
  standard tuning, banjo re-voice differs, drone/course/custom-tuning
  conventions, customs ride the path, symbol invariance) + e2e
  (chord-dialog-instrument.spec.ts — TWO-TRACK fixture: banjo re-voice
  vs. guitar identity witness, submit symbol unchanged, custom rides
  the path); mutation-proofed (bypassing the derivation reddens the
  concrete e2e pins — tried, both redden, reverted). Suite at this
  commit: 2401 unit tests (115 files) + 1 skipped · 202 e2e passed +
  1 gated skip (PDF_EXPORT_ARTIFACTS) · 56 sync e2e green.
  FOLLOW-UP RECORDED (not built): per-instrument AUTHORING — a banjo
  5-string authoring box + per-instrument custom-chord storage +
  migration (the authoring box is the guitar box today; the follow-up
  would make custom chords instrument-native).
- **P5 per-instrument chord authoring lane (owner report).** Owner
  report (verbatim): "the chords displaying are correct, but when I
  click 'Add custom chord...' it goes back to the 6 guitar strings
  even though I had the 5 string banjo selected." SUPERSEDES the
  713552c / 05 FR-11.2 AUTHORING-BOX DECISION (the superseded sentence
  is marked in 05, not rewritten; history stands). LANDED (the 05
  FR-11.2 amendment carries the full record): the add form authors
  against the SELECTED TRACK's instrument — CONVENTION ANCHOR (agent
  ruling): the box shows the instrument's CHORD-BOOK string set,
  exactly what the sidebar/preview diagrams render (banjo = drone-
  omitted 4 strings; mandolin = course-collapsed; guitar = 6) — NOT
  the physical 5-string count (the owner accepts the 4-string banjo
  diagrams as correct, so diagram-family consistency is the anchor;
  the follow-up above said "5-string box" — the ruling deviates and
  records why). The neck editor + string labels ride the same
  derivation (chordVoicing.authoringReferenceForTrack — instrumentId +
  the track's diagram tuning); the entry STORES the reference
  (instrumentId + the reference tuning's string signature — recorded
  choice over a preset id: storable, comparable, covers custom
  tunings, what the derivation consumes natively); legacy entries
  (no field) default to the guitar standard box AT READ (migration by
  read, not write-rewrite). EDIT re-authors within the entry's own
  reference (recorded judgment: the stored frets only make sense in
  their box). The derivation generalized: library.ts shapePitchClasses
  / deriveShapeForTuning take an optional reference tuning (default
  unchanged — the library's own tests stay exactly as written; the
  identity short-circuit now keys on the reference); custom re-voicing
  measures against the entry's reference (the merged library carries
  it), built-ins stay guitar-referenced; banjo→banjo identity, banjo→
  guitar derives. The FOLLOW-UP recorded above is now BUILT.
  LIMITATION (recorded, lane ownership): the sidebar (untouched) keeps
  the guitar-referenced derivation for custom shapes — a non-guitar-
  authored custom renders guitar-referenced THERE (follow-up). Side
  effect: the neck's string labels ride the reference's names (the
  seed guitar track's own E A D G B e) — the hard-coded label list is
  retired. PINS: unit (customChordsStore.test.ts — schema + reference-
  driven validation + legacy read-time default + tamper guards +
  mixed-reference custom-wins merge; chordVoicing.test.ts — the
  track→reference seam + the round trip; library.test.ts — a new
  reference-parameter describe appended, own tests untouched) + e2e
  (chord-dialog-instrument.spec.ts — the 4-string banjo add form +
  banjo open-string labels + the shipped note wording, author →
  submit → manager list, the guitar-track add-form 6-string identity
  witness, the round trip + the mismatched edit form). Suite at this
  commit: 2424 unit tests (115 files) + 1 skipped · 203 e2e passed +
  1 gated skip (PDF_EXPORT_ARTIFACTS) · 56 sync e2e green.
  MUTATION-PROOFED: swapping the reference source
  (authoringReferenceForTrack → hardcoded guitar box) reddens all
  three instrument-spec tests (tried — reddens — and reverted).
- **P5 chord display-order lane (owner report).** Owner report
  (verbatim): "On the editor screen, in the Chord dropdown in the top
  toolbar as well as the 'key' drop down on the sidebar... are the
  chords in some sort of understood order? They seem a bit random and
  thereby not intuitive to find in the list." ASSESSMENT (verified):
  the chord lists rendered BUILT_IN_CHORD_LIBRARY's AUTHORING order
  (insertion order — genuinely arbitrary; the owner's "a bit random"
  was accurate); the key dropdown renders KEY_SIGNATURE_VOCABULARY,
  whose order IS the circle of fifths — an understood order. LANDED
  (the 05 FR-11.2 amendment carries the full record): the four chord
  display lists (toolbar ChordMenu, sidebar chord-library grid,
  chord-manager list, chord-dialog palette) render ALPHABETICALLY —
  plain string order (UTF-16 code units, NO locale traps) through ONE
  shared comparator + helper (core/chords/library.ts
  compareChordSymbols / sortChordShapesForDisplay) so the four
  surfaces can't disagree; each renders a SORTED COPY — the library
  array keeps its insertion order (storage truth, unit-pinned) and
  the merge rule is unchanged (custom entries join the sorted DISPLAY
  list; sorting is display-only, never the source arrays). KEY
  DROPDOWN: order KEPT as-is — the circle of fifths IS the understood
  order (comment recorded at the Sidebar key select + the vocabulary
  doc; deliberately NOT alphabetical; no behavior change). PINS:
  unit (library.test.ts — insertion-order pin; comparator examples
  incl. accidental/suffix/case ranks; sorted-copy + source-untouched
  semantics; merged-shape payload; the customChordsStore merge pins
  stay green untouched) + e2e (chord-display-order.spec.ts — all
  four surfaces' rendered order + the key dropdown pinned as the
  circle of fifths). Suite at this commit: 2429 unit tests (115
  files) + 1 skipped · 208 e2e passed + 1 gated skip
  (PDF_EXPORT_ARTIFACTS) · 56 sync e2e green. MUTATION-PROOFED:
  reversing the comparator reddens the unit pins AND all four e2e
  order pins (tried — reddens — and reverted; the key pin stays green
  — the key list never rides the comparator).

- **P5 library-tags lane (owner rulings; grouping DEFERRED).** Owner
  questions (verbatim): "how would you edit tags? Would that be in
  the sidebar of the editor? How would import flows work to add tags
  at time of import? I'm sure we'd want to filter/search by tags...
  the idea of grouping by tags will take some living with". Rulings
  (verbatim): "the song settings dialog makes sense... and wouldn't
  hurt to allow them on the sidebar too since the song settings are
  present there as well. As far as filtering, I think a search should
  include searching tags, but if we add a dropdown type chip then
  that dropdown should just list all the tags in the system sorted of
  course." LANDED (the 05 FR-1.2 amendment carries the full record):
  `Song.tags` string[] (trim/dedupe on write — library/tags.ts is the
  one normalizer), server column via migration 0004 (existing rows
  read empty; ≤ 64 chars/tag, ≤ 100 tags/song hardening), sync/outbox
  record fields + the drain race guard, backup envelope version 2
  (round-trip pinned; v1 files refused), TEF files stay tag-free.
  Editing surfaces: the settings dialog chip field + the sidebar Song
  section chip field (the shared TagChipField) dispatch ONE store
  action (editorStore.setSongTags; the dialog routes the working song
  through libraryStore.setSongTags) — they cannot disagree; library
  rows wear muted clickable badges (click = filter). Filter: toolbar
  dropdown chip listing EVERY library tag SORTED (plain string sort)
  - single-active "All"; search matches title/artist/tags (the server
    `?q=` mirror + the mock agree). Import: the review panel's ONE
    batch field "Tag this import as…" lands on the WHOLE set on
    confirm, create-on-use, empty = untagged. Semantics: removing a tag
    never removes the song; no global rename/delete surface this lane.
    **DEFERRED (recorded, not built): grouping-by-tag sections** — the
    owner's "will take some living with" stands; the lane ships filtering
  - search, not grouping. PINS: unit (store action trim/dedupe/
    append/remove + undo-one-command; backup round-trip + version bump;
    search predicate; dropdown sort — both mutation-proofed; sync record
    fields + race guard; import batch tag) + e2e (sync suite: settings
    dialog rides the sync feed end-to-end, sidebar editing, badge
    filter, dropdown sorted + filtering, search-by-tag, import batch
    tag on the whole set; default suite: the sidebar chip field) +
    server (songs-tests.sh §17 + the PHP unit pins + the mock smoke
    tags checks). Suite at this commit: see the lane report (unit +
    default e2e + sync e2e + the server suites, all green).

- **P5 artist-editing lane (owner report).** Owner report (verbatim):
  "I don't see a way to edit the Artist entry." Verified gap: the
  song record carried the artist all along (03 `Song` + the wire +
  the backup envelope; the library row/search/sort READ it —
  FR-1.2.1), but NO surface wrote it — the settings dialog carried
  Title/Slug/Tags only; the artist arrived solely from the import
  meta. LANDED (the 05 FR-1.2 amendment carries the full record):
  `editorStore.setSongArtist` — ONE action (normalize: trim; empty =
  unattributed, null; identical = no-op, no undo entry; undo rides
  ONE command, the `SongArtistEditTarget` sibling of the tags
  target), the autosave commit carries the artist like songTitle
  (record + outbox ride — the sync plumbing already carried it),
  hydration carries it; `libraryStore.setSongArtist` — the
  renameSong-shaped routing wrapper (working song → the editor
  action + flush; non-working → the write feed; identical → nothing
  queued); the SongSettingsDialog Artist field next to the Title
  (trimmed; EMPTY ALLOWED — no validation family beyond trim; the
  gate joins nothingChanged; save order title → artist → slug →
  tags). SCOPE DISCIPLINE: no editor-chrome display surface added
  (the artist is displayed nowhere in the editor today — the dialog
  is where song properties live; the library row already displayed
  the field). SERVER UNTOUCHED (the artist column exists —
  migration 0001; mock + real backend agree on the string-or-null
  contract; songs-tests.sh §update already pins the update + the
  explicit-null clear). BACKUP ENVELOPE VERDICT: the entries ALREADY
  carried artist/album — NO version bump (no bump without need); the
  round trip is pinned explicitly instead.
  **FOLLOW-UP RECORDED (album — latent field, NOT built): album is
  the same latent gap (the record + wire + envelope carry it) BUT
  nothing displays or edits it anywhere — an edit surface for an
  invisible field would be chrome without a window. Build the
  display surface FIRST, then the edit; do NOT silently ignore the
  field.**
  PINS: unit (editorStore action trim/no-op/undo-one-command/hydrate;
  libraryStore both branches + identical no-op + empty-clears;
  autosave record ride + identical-no-schedule + hydrate-seeds +
  null-clear; backup envelope artist/album round trip, no bump) +
  e2e-sync (the dialog surface: row cell updates + ONE undo entry +
  the identical padded re-save mints none + the undo restores the
  stored attribution; the server round trip: edit → server like
  title, clear → explicit null, prefill from the pulled record).
  Suite at this commit: 2496 unit tests (116 files) + 1 skipped ·
  209 default e2e passed + 1 skipped + **1 PRE-EXISTING red pin
  recorded, NOT touched**: song-tags-sidebar.spec.ts "an extreme tag
  wraps inside its chip and never leaks the row at 480" (84121f9)
  clicks `back-to-library-button` — a testid that has NEVER existed
  in src (the only library-navigation entry is the song switcher's
  `switcher-browse-library`); stash-proven red at the pristine
  HEAD (84121f9), sidebar zone outside this lane's ownership —
  recorded here so the next reader does not re-derive it · 63 sync
  e2e passed · server PHP unit collector (tools/server/tests/run.php)
  309 passed, 0 failed (the .sh suites were NOT touched — schema
  untouched; the collector ran per the green bar).

- **P5 comments/copyright lane (owner request).** Owner request
  (verbatim): "and I think there should be comments and perhaps
  copyright as well." + the reference note (verbatim):
  "BAN-AngelineBaker-Bas.tef has comments, artist, and title in the
  TEF file source for reference". Verified gap: the TEF header's
  comments/copyright fields arrived at import and rode the DEVICE-
  LOCAL sidecar only (tefImportMeta — not synced, not backed up,
  invisible in-app, uneditable); in-app songs had neither; export
  re-emitted the sidecar values. LANDED (the 05 FR-1.2 amendment +
  04 §header mapping carry the full record; the artist lane's
  discipline, verbatim — the fields are song-record metadata now):
  record schema (optional comments/copyright — trimmed, empty =
  absent, null never ''; normalizeSongComments/normalizeSongCopyright
  in library/tags.ts is the one rule) + migration 0005 (VARCHAR
  2000/200 DEFAULT NULL — existing rows read ABSENT without a
  backfill; the widths MIRROR the caps) + caps 2000/200 with honest
  400s mirroring the tags caps (SongService + SongsRoutes appended
  AFTER tags — the mock's pinned order untouched; the mock carries
  the same ceilings, code-point counting per 085e5a4) + the sync ride
  (outbox payload / drain PUT+POST / delta-pull apply /
  conflict-overwrite re-PUT / race guard — localStatesMatch compares
  them, the mid-window edit holds) + editorStore ONE actions
  (setSongComments/setSongCopyright — normalize, no-op on identical,
  undo ONE command each: the comments/copyright edit-target siblings
  of the artist target) + autosave ride (record + subscription) +
  libraryStore routing (working song → editor action + flush;
  non-working → the write feed; identical → nothing queued; empty →
  null) + duplicateSong copies the fields + the SongSettingsDialog
  fields (COMMENTS textarea + COPYRIGHT input — testids
  song-settings-comments-input/-copyright-input; gates join
  nothingChanged; save order title → artist → comments → copyright →
  slug → tags) + the IMPORT/EXPORT PRECEDENCE RULING (04 §header
  mapping): import writes the header text onto the RECORD; the
  sidecar's scope narrows to notes/url/lyrics/extras ONLY; export =
  record wins, sidecar fallback for legacy songs (sidecar-only
  imports keep fidelity forever); after any edit the record wins;
  legacy songs NOT migrated on read (the clearing residual recorded).
  THE FAMILY B FIELD-MAPPING RULING (04): the info block's three
  strings decode title/comments/author — the owner-reference fixture
  (field 2 = the performance prose, field 3 = the artist); the corpus
  is NOT consistent across writers (recorded limitation); the
  pre-lane hypothesis (field 2 = author) is SUPERSEDED; the v2-golden
  capo-prose pin moved with it; the Family B goldens + the ER-1
  family-b artifact REGENERATED (author/comments-swaps-only diff —
  ER1-CHECKLIST.md records the owner re-open, which joins the
  outstanding list). THE BACKUP VERSION RULING (the task's "bump iff
  strict" test, made by reading the parser): the version gate is
  STRICT (mismatches refused before the entries are read) while the
  entry parse is LENIENT (unknown keys ignored) — additive fields
  without a bump would be SILENTLY dropped by an older build on
  restore (the 1→2 tags failure mode) → BUMP to version 3; the
  mirror is the precedent's accepted cost (version-2 files refused
  with the honest version error — pinned both ways in backup.test.ts).
  The core buildExportBundle deliberately did NOT gain the mapping
  (the zero-change preference — the app never calls it; tefExport.ts
  owns the UI path; recorded so the divergence is known, not found).
  PINS: unit — normalizers (trim/empty-absent/defensive), editorStore
  actions (no-op/undo-one-command/hydrate), libraryStore routing
  (both branches + identical no-op + empty-clears), autosave (record
  ride + identical-no-schedule + hydrate-seeds + null-clear), sync
  (payload/drain/merge/race-guard/overwrite/pull-apply), backup
  envelope (the version ruling + round trip + parse normalization +
  restore ride), export precedence (record wins; sidecar fallback;
  neither → omitted; the narrowed sidecar scope), wire round trip
  (toSong + create/update omission), THE REFERENCE FIXTURE PIN (import
  Ban-AngelineBaker-Bas.tef → record comments == "Basic Banjo,Key of
  D, Drop C Tuning- Capo 2", copyright absent, artist "[third-party
  arranger]" — tefIoStore.test.ts + the e2e import→export→parse-back);
  server — the PHP unit pins (serializeSong always carries the fields
  - the caps) + songs-tests.sh §18 (wire shapes + caps + ?q= scope
    discipline + legacy-NULL read); e2e (sync suite) — import → export
    → parse-back (the owner reference shape), dialog edits → export →
    parse-back (the record wins after any edit; the drain gives the
    imported song its server-derived slug first — the dialog's
    pre-existing slug gate needs a valid slug before Save arms), and
    the server round trip (edit → server; clear → explicit null;
    prefill from the pulled record); the mock smoke pins the same
    contract (177 checks). The serializer round-trips already (the
    existing pins stay — the gt-guitar fidelity-metadata pin passes
    through the record chain unchanged). Suite at this commit: 2534
    unit tests (116 files) + 1 skipped · 209 default e2e passed + 1
    skipped + the SAME 1 PRE-EXISTING red pin recorded above (NOT
    touched — re-confirmed red at this commit; the sidebar zone stays
    outside this lane's ownership) · 66 sync e2e passed · server PHP
    unit collector 320 passed, 0 failed · .sh suites (server code
    TOUCHED — migration + SongService + SongsRoutes): songs-tests.sh
    212 passed / smoke.sh 32 / account-tests.sh 60 / auth-tests.sh 116
    / share-tests.sh 147 — all 0 failed · mock smoke 177 passed, 0
    failed · lint/typecheck/build/format:check clean.

- **P5 sidebar song-metadata lane (owner ruling).** Owner ruling
  verbatim: "should the artist and perhaps other fields also be on
  the sidebar in the editor?" — agent ruling: the sidebar Song
  section grows Artist + Copyright beside the tag chip field; title
  stays the section heading field; comments stay DIALOG-ONLY (long-
  form text is bad ergonomics in a narrow sidebar); album stays
  latent (no display surface anywhere — the follow-up stands);
  slug stays dialog-only (the validation family lives with it).
  Owner approved the ruling verbatim: "ok, make it so." LANDED (the
  05 FR-12.3 + FR-1.2 amendments carry the full record; the artist
  lane's discipline verbatim — NO new semantics anywhere): the Song
  section's two compact inputs (`sidebar-song-artist-input` /
  `sidebar-song-copyright-input` — prop-row house styling, beside
  the chip field which keeps its place) dispatch the SAME editor
  store actions the settings dialog routes the working song through
  (setSongArtist / setSongCopyright — one source of truth, no
  second semantics; MUTATION-PROOFED: swapped the sidebar dispatches
  in the sandbox — BOTH cross-surface pins reddened, reverted).
  Empty posture: the inputs show '' for absent (null) and the
  store's normalizers own the rule (trim; empty = unattributed /
  absent); an identical re-commit is the store's no-op (no undo
  entry, no autosave schedule). Commit posture mirrors the title
  field (draft stages; blur/Enter commits). Undo rides the existing
  one-command targets (the store pins cover the actions — no
  extension needed); autosave rides like every record field
  (debounced — the sidebar route does NOT flush like the dialog
  route; the ruling's posture, recorded). PINS: unit — the existing
  store pins (normalize/no-op/undo-one-command/hydrate — no
  extension); e2e LOCAL (tests/e2e/sidebar-song-metadata.spec.ts) —
  the surface: inputs render + start empty (absent posture), commit
  on blur/Enter, ride ONE undo entry each (undo restores, redo
  re-applies), identical re-commit is a no-op (one undo empties the
  stack), + the narrow-column layout pin (no horizontal overflow in
  the sidebar section at 480 drawer + 720 column; the inputs match
  the title row's height — no row-height blowout); e2e SYNC (tests/
  e2e-sync/sidebar-song-metadata.spec.ts) — the CROSS-SURFACE proof:
  sidebar artist edit → the library row's artist cell updates + the
  dialog prefills the SAME value (one source of truth across
  surfaces; the record carries the edit via the debounced autosave —
  the pins poll the cache record, not a blind sleep); sidebar
  copyright edit → the RECORD field carries it + the dialog prefill
  matches (light — the TEF export's record → header mapping stays
  unit-pinned). RED-PIN REPAIR (this lane owns the sidebar tests):
  the 085e5a4 extreme-tag 480 pin was BORN RED (phantom
  `back-to-library-button` testid — recorded twice as pre-existing,
  deferred to the sidebar lane by its own record); repaired: the
  local pin now witnesses the sidebar-side chip wrap (the drawer at
  480 — document + sidebar never overflow, the chip box stays inside
  the sidebar) and the library-row-badge geometry witness MOVED to
  tests/e2e-sync/library-tags.spec.ts (the library is account-gated
  — the local premise could never hold; the small-screen lane's
  precedent). The repair SURFACED a latent leak: `.tag-chip` lacked
  the badge's wrap treatment — the extreme chip leaked the 320px
  drawer by 156px; `.tag-chip` wears the wrap treatment — min-width:
  0 + overflow-wrap: anywhere (the badge's pair) PLUS max-width: 100%
  (a SUPERSET the badge does not carry — review round a5fa015
  corrected the "joins the badge's treatment" lineage). Suite at this
  commit: 2534 unit tests (116 files) + 1 skipped (unchanged — the
  house rule keeps .tsx components e2e-covered) · 214 default e2e
  passed + 1 skipped — THE SUITE IS GREEN (the recorded red pin
  repaired, not re-recorded) · 69 sync e2e passed (66 + the 2
  cross-surface pins + the relocated badge witness) · server suites
  NOT run (server code NOT touched this lane) · lint/typecheck/
  build/format:check clean.

- **Teardown sweep made STRUCTURAL (review round a5fa015).** The
  username LIKE list had drifted a third time (tefopt 95 rows, mtrk
  31 rows, and the eight-prefix list this review found uncovered —
  tags/libsort/libsortphone/libopen/longtitle/libicons/navexit/
  sidebar-meta). helpers.ts constructs every test account's email as
  `${username}@example.com`, so the teardown now sweeps
  `DELETE FROM users WHERE email LIKE '%@example.com'` — the email
  shape IS the contract, no list to drift. The structural sweep also
  cleared the accumulated backlog in one pass: 1483 test-shaped rows
  gone, 6 non-test accounts remain (verified live). WATCH ITEMS
  (recorded, not built): a `useMetadataCommitField` helper would
  retire the third copy of the draft-stages-commit pattern in the
  sidebar (title/artist/copyright); and the sidebar's staged-draft
  posture lets a draft win over an external store change until
  blur (identical to the title field's posture — consistent, not a
  regression; first cross-surface race report gets this record).

- **Sidebar field alignment (owner review).** Owner verbatim: "clean
  up the alignment in the sidebar for the fields. Especially the Song
  section — the fields layout doesn't look professional." Diagnosis:
  one panel, three rhythms — inline prop rows with space-between
  values pushed right, right-pushed natural-width selects, and the
  Selected-track auth fields already stacked (label above,
  full-width control); label widths varied per row so control left
  edges never lined up; input and select heights differed by a pixel
  pair. Fix (CSS-only, `.sidebar`-scoped): ONE stacked field rhythm
  everywhere (mockup `.field` vocabulary — 11px muted label above a
  full-width control), single-line controls share one height / one
  inset ground / one focus ring, section-body gap 6→8 for the
  stacked rhythm's breathing room; the tag field keeps its roomier
  inner gap; the tuning editor's modal rows keep the inline rhythm
  (scope). Evidence: before/after sidebar captures (dev server,
  1280×900, element shot). Battery: prettier clean; 214 default e2e
  passed + 1 skipped; 69 sync e2e passed. Spec record: 05 FR-12.3.4
  amendment.

- **Sidebar drops the course count (owner ruling).** Owner verbatim: "I'm not sure 'courses' is of any importance in the app. We can probably drop that from the sidebar." The track-row subtitle's "· N courses" fragment and the Selected-track Courses row are gone; the MODEL is untouched (FR-8.2.1 preset grouping, TEF courseCount, mandolin voicing collapse, layout line order). Context: the owner asked what Courses means, then challenged the banjo's "2 courses" — correct challenge: the banjo's four long strings are independent (D G B D + drone), NOT unison pairs, so the preset's pairwise grouping is a display/entry convention (FR-8.2.1, P1.2 registry pin) with no unison meaning; its display order is identical to plain high→low with the drone at the bottom, and playback explicitly ignores it for banjo (no course detune). FOLLOW-UP recorded, not built: FR-8.2.1's course-wide-edit option ("edits both strings of a course") has NO wiring in the app (verified: no input/selection surface reads courses for editing); if it is ever wired, banjo's pairwise grouping would pair independent strings — scope course-wide edit to true unison-pair instruments (mandolin) or withdraw it for banjo first. Battery: prettier + eslint + tsc clean; 214 default e2e passed + 1 skipped; 69 sync e2e passed.

- **Canvas cell activation + outside-hide (owner selection report).**
  Owner verbatim item 1: "When clicking on the canvas in the editor if
  your click (right or left click) targets a cell then it should
  activate that cell. Right now only the left click activates the
  cell." Item 2: "If your left or right click targets an area that
  isn't a cell (say the vertical space between the measures as an
  example or somewhere in the margin) then the activated cell should
  have its square highlight hidden (same as 'esc' would do). It's not
  intuitive how it works right now in that if you click anywhere on
  the canvas that isn't a targetable cell that it activates the last
  selected cell." The fix, in EditorCanvas: a shared
  landCursorOnNoteGlyph helper so BOTH buttons land the cursor on the
  clicked glyph's cell (rest-row nuance included); the right-click
  cell path lands the cursor on the clicked cell and reveals the
  chrome (selection untouched — the group-menu ruling owns it);
  outside landings (both buttons) call hideActiveChrome — the
  pre-fix left path re-showed the stale square and the right path
  left it visible. Acting landings (armed-chord cancel, text-line
  fast path) still reveal. The editor.spec flyout pin was re-derived
  (its old "the right-click only opened the menu, it never moved the
  cursor" contract is superseded by item 1). Battery: tsc/eslint/
  prettier clean; vitest 2534 passed + 1 skipped; default e2e 218
  passed + 1 skipped (canvas-cell-activation.spec's four walks: three
  are witnesses — stashing the EditorCanvas change reddens them);
  sync e2e 69 passed. Spec record: 05 FR-3.2.1 amendment.

## Post-v1 backlog ("v2")

Deferred beyond v1.0 by decision (01/03/05 resolutions):

- Drum/percussion tracks (01 Q2).
- Lyrics / chord lyrics (03 Q2; model field already reserved).
- Multi-voice measures (03 Q1 resolved v0.8).
- Browsable/searchable public-song listing (F10.3; link-only for now).
- Piano/keyboard instrument support — **removed from scope in v0.11**
  (uncommon for tab apps); revisit on demand. Reference design: 03 Q3
  (grand staff, two Voices).
- Accessibility pass (NFR-5) — **deferred (owner decision, v0.11 review
  round)**: not a v1 priority; best-effort only until post-1.0.
- Default-instrument account setting (03 `Account.settings.defaultInstrument`;
  no v1 phase schedules it — 02 §Backend).
- "Offline available" pin option for cached songs (03 Q5, amended round
  13/C5; the ~50 MB LRU cap remains policy-only storage hygiene in v1).

## Retrospectives

(Appended at each phase close — see Phase gate process.)

### Phase 0 (in progress)

- Samples delivered by owner 2026-12-20: 12 `.tef` + 1 stray PDF; two
  dialect families identified (ANALYSIS.md). Corpus gap: no
  guitar/bass/mandolin/piano samples yet (P0.3).
- v0.11 correction (appended): the corpus-gap entry above is superseded —
  P0.3 CLOSED; corpus now 20 `.tef` files with ≥2 samples per v1
  instrument (guitar, bass, mandolin, banjo); piano no longer relevant
  (removed from scope).

### Phase 1 (closed 2026-12-21)

- **Review round 6a785b0 follow-ups (recorded, not built).**
  (1) The TOOLBAR chord menu renders the built-in library only —
  custom chords never rode it (pre-existing posture). The owner's
  report named that dropdown; if he adds a custom chord and wonders
  why the toolbar lacks it, the report comes back twice — the
  ChordShapeList component (merge → sort → render in one place) is
  the candidate that closes the gap physically. (2) The library
  array is now Object.freeze(d) at module load (drive-by) — the
  "immutable source" comments are true. (3) FLAKE OBSERVATION:
  text-sections.spec.ts:223 ("Esc cancels, an empty commit deletes,
  undo restores") reddened on one full e2e run and passed in
  isolation + on rerun — timing-sensitive waits deserve a look;
  distinct from the recorded IntroIntro-riff parallel-load race.
- **Review round afdd9b8 (chord neck editor).** Four fixes + nits:
  (1) the keyboard ladder's step moved into a FUNCTIONAL updater —
  the closure's `fret` dropped a step under two synchronous arrows
  (the same hazard the click path's updater exists to cure); the
  now-unused absolute setter retired. (2) The EMERGENT gesture path
  documented: dblclick on a MUTED string's empty cell nets OPEN
  (click one frets, click two releases) — harmless, arguably a
  feature, but the reachability matrix is single-gesture and the
  help note now carries the sequence. (3) The dot hit radius is
  DERIVED — the cell's INSCRIBED circle — replacing a fixed 6px
  slop that stayed inside the cell only by coincidence of the 3×
  scale (at 2× it would overflow and steal neighbour clicks).
  (4) Headroom attribution corrected in code + spec (the headroom
  row and store clamp are the neck's invention; the glyph window is
  max(BASE, maxUsed) — the old comment attributed the improvement
  to the ancestor). Nits taken: APG slider-key omission recorded;
  TOUCH POSTURE DEFERRED (dblclick/shift+click are mouse-only; on
  touch the two-step is the only path to mute a fretted string —
  recorded like f4999b1, fix if touch becomes a target); two e2e
  gaps closed (single-click-on-dot does NOT release; Tab walks the
  six stops in string order); `?? 0` defense on the last string-x
  paint.
  Owner hit
  "Export failed — Could not export 'String riff': … fret 28 exceeds
  the v3-representable range 0..24" after the flyout offered 25-28.
  The v3 note type byte carries fret as (type & 0x1f) − 1 → cap 24;
  offering 25-28 was a trap (the serializer guard was the only
  witness, and it fires at EXPORT, after the trap was sprung).
  FRET_MENU_RANGE is now 0..24; digit entry never exceeded 9; the
  serializer guard stays as the backstop for legacy/imported
  anomalies. Pins: submenu length 25 + absence of 25-28 (unit) +
  set-fret-24 visible / set-fret-28 absent (e2e).
  Four honesty fixes
  - two missing pins, all owner-facing: (1) ZIP entry names de-duped
    — ER-4 stems collide (Song / Song! → Song.tef) and extractors
    overwrite the first entry: `dedupeBatchFilenames` suffixes -2/-3
    inside the ER-4 charset, pinned unit + store; (2) a cancelled save
    dialog no longer claims an export — `write()` resolves TRUE/FALSE
    (written vs cancelled), the zip path says "Export cancelled —
    nothing was downloaded." on FALSE, and the save-dialog filter is
    parameterized (.zip declares .zip, not .tef); (3) the progress
    line lost its `role="status"` — decoration contradicted its own
    comment and would have interrupted assistive tech 200 times per
    batch (the FINAL notice remains the announcement surface);
    (4) the pull window now PUBLISHES the drain-reset — without it the
    last drain stamp ("Syncing 1 of 1…") rode the whole pull window
    (draining stays true across drain-then-pull) and read as a stuck
    drain: folklore without the publish. Pins added: first-LANDED-
    import working-song swap (the failed head must not claim the
    swap), pull-window depth observation (gated list call), cancelled-
    dialog notice, colliding-stem zip entries.
- **Touch posture decision (recorded, deferred — review round
  75d4b92).** Arming-everywhere enlarges a pre-existing wrinkle: on
  touch devices a pan gesture can arm-and-cancel (pointercancel →
  abort resets state; there is no touch-action CSS anywhere in the
  app). Desktop-first app, the abort path is honest, and touch is
  not a target today — if it ever becomes one, `touch-action: pan-y`
  on `.canvas-zone` is the fix. Recorded here so the deferral is a
  decision, not an omission. The same round armored the machine (a
  second pointerdown mid-gesture no longer stomps the live drag) and
  derived the e2e glyph-half witness from `GLYPH_HIT_HALF_PX`
  instead of mirroring the literal 8.
- **What slipped:** chunk-2 geometry bugs caught in review before ship —
  the song-end double bar clipped on fully-stretched single systems,
  overfull measures overflowing silently (layout now throws; two
  fixtures that encoded the bug were repaired), and the dev render demo
  leaking into the prod bundle through a static import chain (the
  lazy-chunk gating precedent, main-bundle grep-verified). Chunk-5: the
  committed validation songs were MELODICALLY WRONG — fret maps authored
  high→low against the model's low→high storage, corrupting 48/64
  measures of Ode to Joy — caught by the reviewer's human decode, not
  by any automated pin (the quantity pins passed while the melody was
  wrong). Fixture comment drift: the layout golden-fixture comment
  claimed every measure exactly full while odd measures carried two
  empty slots (corrected in re-review; the underfull measures keep
  underfilled-measure coverage), and the barline stroke coupling was
  promoted to a KNOWN DEBT marker (→ P3).
- **What we learned:** authoring-time assertions beat review-time
  discovery — `tools/fixtures/author-manual-songs.mjs` now throws when a
  fret placement does not decode to the melody MIDI pitch (the check
  whose absence let the chunk-5 corruption ship); reviewer-as-oracle
  works — human decode caught what quantity pins could not, and the
  pitch spot-check unit test is the quality-drift companion to the
  quantity pins; the dev-demo bundle-leak precedent (dynamic import +
  hash gate + bundle grep) is reused for `#validation-songs` and for
  the P1 walkthrough's IndexedDB-injection capture path.
- **Spec deltas (v0.26):** 03 amended — the structured duration
  `{base, dots, triplet}` supersedes the flat whole-note-division
  number (P1.1 decision, notes §6 alignment directive); the tuning
  invariant reworded to course-ordered semantics (lower string of each
  course first; non-monotonic allowed) in all four places it appeared;
  tie storage `{starts, stops}` recorded as the P1 modeling decision
  pending P2.6 confirmation. Banjo GDAE ruling: the second banjo preset
  is the 4-string GDAE tenor spacing (G3 D4 A4 E5 — the only
  non-invented GDAE banjo tuning; a 5-string GDAE would require
  inventing a drone pitch); the owner may re-pin from TablEdit
  documentation, swapping pitches is a one-line change. 06 P0.2 status:
  residual list open, scheduled during Phase 2 (owner directive).
- **Phase 0 formal-close note:** the P0.2 residuals (synthetic
  technique fixtures for zero-corpus effect codes, Family A 56-byte
  preamble + open record layouts, P0.2d writer attribution) are
  scheduled during Phase 2 per owner directive; Phase 1 proceeded per
  that directive with the P0 residual open. The P0 exit-criteria boxes
  (ANALYSIS/04 alignment, offline dev + CI green PR, lockfile commit
  round) stay unchecked until their evidence lands — the P0 gate record
  completes at the first green remote PR.
- **Gate numbers at close:** 385 unit tests; coverage 96.96% stmts on
  the gate scope (`src/core` + `src/app/storage`, ≥80 gate); 34/34 e2e
  against the prod preview; NFR-2 p50 16.6 ms / p95 16.8 ms / max
  17.0 ms vs the 50 ms bound (`docs/performance-p1-9.md`); walkthrough:
  17 captures under `specs/fixtures/demos/p1/` (`npm run demo:p1`).

### Phase 2 (closed 2026-12-21)

- **What slipped (the per-chunk review findings — every defect below
  was reviewer-demonstrated before the fix):** chunk mapping is
  recorded below. P2.2 (auth): the login timing oracle (the null-user
  path skipped bcrypt — ghost-vs-real medians sat ~20× apart; now a
  fixed dummy-hash equalizer, suite medians ratio 1.01×); the VARCHAR
  overflow family (email/displayName over-width hit SQLSTATE 22001 →
  500; now bounded to 400 `validation_error`, boundary-exact
  fixtures); the SMTP defects the harness caught — the TLS context
  had to ride at stream creation (`enable_crypto` ignores
  `stream_context_set_params`), and the DATA terminator itself was
  dot-stuffed into '..' so NO send could ever complete (plus unstuffed
  interior dot-lines); the unanchored route regex (/D — 'register%0a'
  matched). P2.3 (songs API): the {}→[] collapse (PHP's associative
  decode turned an empty document into a JSON array on re-encode — the
  mock returns {} and the frontend is built against that); the
  concurrent same-UUID create 500 (the 1062 catch mapped only the slug
  index; the PRIMARY-key duplicate rethrew — now 409 `song_exists`);
  single-worker race blindness (php -S serializes — staged races
  proved nothing until the server booted with
  PHP_CLI_SERVER_WORKERS=2 and requests fired concurrently); 1e400
  ({"version": 1e400} decodes to INF; the int cast was precision-loss
  garbage). P2.4 (sync): the drain-stamp clobber race — a commit
  landing in the PUT window was clobbered in cache and then drained
  from the clobbered record (silent data loss; the create path worse:
  the edit rode the create, present in NO entry and NO record); the
  SR-2 composed-transaction atomicity gap (syncWrites had zero tests;
  now pinned in both directions); the missing top-level boot/
  requestSync error guards. P2.5 (accounts UI): the delete-trim
  parity gap (register/login/password-change all trim via
  requireString — the raw read on DELETE /api/account let a
  trailing-space registrant log in but never delete); the client
  bounds counting UTF-16 units while the server counts code points
  (40 emoji were server-legal but client-rejected); ~59 orphan
  php -S workers accumulated on the dev box (forked workers outlive
  the master — SIGTERM AND SIGKILL both left them reparented). P2.6
  (parser): the phantom byteOffset (a corrupt section-table entry
  reported the location it POINTED at — outside the file — violating
  the offending-byte contract; the offending byte is the table
  ENTRY); corrupt track stringCount silently produced negative model
  string indices (declared 190 / physical 30); the oracle-ledger
  overclaim (§10 normalization BEHAVIOR reported as owner-verified
  against an oracle the owner had deferred — P0.2g — only the
  reporting changed). P2.7 (serializer): the url-slot lyrics orphan
  (the five metadata section-table slots were a positional slice of
  the write order — with url set, @80 pointed at url and lyrics got no
  slot; the sequential-read round-trip hides it, the ER-1 oracle
  TablEdit reads via the table); the NUL track name truncating
  silently; the footer length byte wrapping above 255 (Uint8Array.of
  masks: 300 → 44 — the file failed its own re-import); the unassigned
  v3-track-fields vanishing on track delete (IR-1 "never lose
  silently" violation); the test-count overclaim in the round commit
  ledger (999/105 claimed vs 878/126 measured — corrected in notes
  §16d). P2.9 (library): the sort-epoch bug (sort keyed the
  cache-write epoch, not the server-updated timestamp — a pull
  re-ordered the library); the replace-mode mint (restoring into an
  empty library minted an extra "Untitled song" onto the sync feed —
  the working-song decision moved AFTER the imports); the
  flush→hydrate window (keystrokes in the load window between the two
  flushes belonged to the OUTGOING song and died at hydrate). P2.14
  (the cross-cutting review round over the shipped import/export +
  PWA surfaces): the unbounded import (a 2 GB drop or a
  cloud-placeholder arrayBuffer() could OOM the tab or swallow the
  whole panel); export errors invisible on the editor route (the
  header Download failure landed in a store nothing on that route
  read); the confirmImport races (a row removed mid-flight was still
  imported; a row appended mid-flight was silently discarded); the
  installed-app icon set missing (the gate item — now generated
  deterministically, manifest + artifact test).
- **What we learned:** reviewer-as-oracle works at phase scale — every
  defect above was reviewer-demonstrated, and the regression
  discipline held: each fix landed with a test that FAILS against the
  pre-fix code first (the drain-stamp, phantom-offset, and
  replace-mint regressions were verified to fail before passing);
  harnesses catch send-path defects no unit test sees (the SMTP
  harness exposed the TLS-context and dot-stuffing defects together —
  no mock-level test could); races need REAL parallelism —
  single-worker php -S serializes, so staged races prove nothing;
  ledger numbers come from artifacts, not memory (the test-count
  overclaim was corrected against the measured suites); the php -S
  worker lifecycle is its own trap (reaping needs a backgrounded
  master + traps — the serve script now owns the port exclusively
  while it runs); the teardown namespacing is a CONTRACT — every
  prefix `uniqueUsername()` is called with must live in the teardown
  LIKE list (the missing `tefopt%` leaked 95 accounts across the two
  gate-review runs — swept by the phase-close hygiene commit, the
  sweep verified 103 → 0) — SUPERSEDED at review round a5fa015+:
  the LIKE list drifted a THIRD time, so the sweep is now STRUCTURAL
  (every test account's email ends in @example.com, helpers.ts
  constructs it that way — no list to drift); and Playwright route
  interception does not
  cover the browser-initiated SW script fetch (the update-toast proof
  mutates the served sw.js on disk instead — `src/pwa/README.md`).
- **Spec deltas (v0.28 — 02/03/05 amended in the phase-close
  spec-sync):** 20 deltas, recorded in the spec-sync commit — 02: the
  error contract adopts the shipped code set (`validation_error` /
  `unauthenticated` / `not_found` / `forbidden` + `song_exists` +
  `method_not_allowed`); the login identifier superset (username OR
  email on one wire field); reset-confirm revokes all sessions; login
  destroys the presented session; ALLOWED_ORIGINS; the DB-backed rate
  limiter + migration 0003; the account delete trim + the
  password-oracle asymmetry note; the {} round-trip; the
  VITE_API_BASE=/api alignment (incl. the e2e-sync build); the dual
  session probe; registerType 'prompt'; no SIGNUP_OPEN flag (NFR-7 is
  a runbook gate, not a config switch). 03: token hashes SHA-256;
  SY-1 duplicate-UUID 409; the SR-3 drain-trigger set (focus +
  visibilitychange + the 30 s tick pinned); the fidelity-store
  device-local residual; the backup envelope + wipe=empty-library +
  replace semantics. 05: the FR-2.2.1 anchor-batch shape; the
  FR-1.2.3/FR-12.2.2 dual-reference reconciliation. Ledger
  corrections cross-ref: the TEF residual ledger lives in the working
  notes (`specs/tef-format-notes.md` §15/§16 — §15c corrected, §16d
  test-count corrected against the measured artifacts); the numbered
  specs carry no ledger content (house rule).
- **Chunk mapping (reviewer's note):** 14 chunks — the P2.1–P2.11
  work items with P2.8 and P2.9 split across two chunks each (chunks
  1–7 = P2.1–P2.7; chunks 8–9 = P2.8: core+fixtures / UI+proofs;
  chunks 10–11 = P2.9: module+view / proofs+review; chunk 12 =
  P2.10; chunk 13 = P2.11), plus the cross-cutting P2.14 review round
  over the shipped import/export + PWA surfaces (chunk 14).
- **Owner evidence — ER-1/RT-3 (TablEdit check), recorded verbatim
  per the gate review:** the owner opened ALL FOUR ER-1 artifacts
  (er1-family-a-WhenTheRoll.tef, er1-family-a-debt-ThereIsPower.tef,
  er1-family-b-tab-dooley.tef, er1-new-song.tef) in TablEdit v3.05 a1
  — all opened WITHOUT repair prompts, on 2026-12-21. Artifacts +
  checklist: `specs/fixtures/tef-samples/serializer/er1/` +
  `ER1-CHECKLIST.md`; the result line is recorded in
  `specs/tef-format-notes.md` §16f.
- **P2.11 deferral (gate-process step 4 — recorded, never waived):**
  the "privacy policy live" criterion is NOT satisfied by the runbook
  and the filled draft — it is a launch-gated action: the owner
  supplies the placeholder values (app URL, contact, hosting location,
  the age decision, date), publishes the policy, verifies
  reachability, and only then announces signup. The mobile-Safari
  real-device check folds into the same launch checklist. See the
  exit-criteria box above — it stays UNTICKED on purpose.
- **Gate numbers at close:** 1124 unit tests / 64 files; coverage
  90.03% stmts on the gate scope (`src/core` + `src/app/storage` +
  `src/app/sync` + `src/app/library`, ≥80 gate); 38/38 default e2e;
  27/27 sync e2e against the real backend; server suites 359 checks
  (smoke 32 + auth 114 + songs 163 + account 50); conflict-proof 3/3
  re-runs; lint/typecheck/build clean. The repo has no remote — the
  first green remote PR stays the P0-gate record (Phase 0 note).

### Phase 3 (closed 2026-12-21)

- **What slipped (the per-chunk review findings — every defect below
  was reviewer-demonstrated before the fix):** chunk mapping is
  recorded below. P3.2 (techniques): the rest-guard silent loss (a
  technique applied to a rest rendered NOTHING — the glyph planner
  skips rests — and the serializer's rest record dropped it silently;
  fixed defense-in-depth at BOTH layers: every technique row condition-
  disables on a rest + the command hard-stops with a RangeError at
  construction, so the undo stack stays clean) + the Man-NoPower
  ledger overclaim (the round-trip row claimed export survival, but
  its technique population IS the §15c type-bit-5 notes — 36 of 37
  effect notes, fret > 24, max 135 — export-dropped (warned) +
  carried as v2-note-flags extras; import-decode + IR-1 evidence only;
  corrected in notes §17a). P3.3 (chords): the prettier regression
  (27 files touched unformatted — the baseline was clean; sweep + all
  suites re-run) + the STALE ER-1 evidence (the §18c chord
  regeneration changed `er1-family-a-debt-ThereIsPower.tef` — 665
  bytes; its Phase-2 owner evidence is stale for that artifact — see
  the ER-1 note below) + the A7 dispute RESOLVED by corpus ground
  truth (the review claimed §18a's 'G-C#-A-E' was wrong; re-verified
  against the corpus bytes — leaning rec6 = '05 02 02 02' on
  D4/B3/G3/D3 tab-line order = G4-C#4-A3-E3 = G-C#-A-E ✓; the review
  claim misattributed the 05 byte to D3) + the pin-count reconciliation
  (the commit said 23, the brief said 25 — the truth is 15 it()
  blocks → 27 runtime tests; recorded in the test file header —
  history is immutable, the header is the record). P3.4 (multi-track):
  the cross-track chord loss (createDeleteMeasureCommand was per-track
  and dropped EVERY at-M document event — including chord events on
  OTHER tracks' chord lines while those tracks still held the
  measure; confirmed data loss) + the measure-divergence model (the
  fix is the divergence-model DECISION — measure insert/delete are
  SONG-WIDE: the grid is the song's, TablEdit parity, the serializer's
  song-level measures-block contract; notes §19c) + the review-round
  SHOULD-FIX family (change-marker paint order vs technique glyphs;
  the key dialog's disabled states — no silent no-ops, no redundant-
  event undo burn; the stale structure-dialog guard — Ctrl+Z shrinking
  the track under an open dialog closed the undefined-numerator crash
  path; the instrumentChangeImpact bound mismatch). P3.5 (sharing):
  the gcd infinite recursion on the ANONYMOUS surface (the API stores
  documents as opaque JSON — a malformed `duration: 1` is storable;
  it reached durationAsWholeNoteFraction with dots === undefined →
  gcd(NaN, NaN) recursed forever: the server viewer /tef CLI stack-
  overflowed to a 500, and — new in P3.5 — LearnView's layout memo
  white-screened the share link of a poisoned song; fixed with the
  assertRepresentableDuration guard at the one funnel + the finiteness
  belt + the serializer's NAMED refusal + the honest learn-view
  degradation) + the 127 log (proc_open does NOT fail on a missing
  binary — with the argv array the child exits 127 with EMPTY stderr;
  the failure line ended in a blank tail; it now names the binary +
  both deployment fixes) + the bundle drift guard (the gitignored
  dist/cli.mjs is a build artifact — a deploy that skips
  build:tef-export after serializer changes serves STALE
  serialization silently on the anonymous public surface; the build
  now records the exact esbuild input-closure hash + a sidecar
  manifest, and the bridge re-hashes per viewer request and LOGS
  named staleness — log-only because the 02 error set has no
  'deployment is old' code; inventing one is a contract change) +
  the .env.example inline-comment trap (parseEnvFile does NOT strip
  inline comments — uncommenting the new tuning lines parsed the
  comment INTO the value). P3.6 (responsive & polish): the DEBUG-
  PLACE line in prod (a console.error with a stack trace on EVERY
  placement, above the refusal guard, on the touch path — gone; the
  class is now a LINT failure: a scoped no-console rule over the
  interaction surface with member-scoped allowlists for the
  deliberate sites — including the third site the review named two
  and missed: editorStore's hydrateSong guard warn) + the print dark
  margin ring (:root's color-scheme:dark painted the page-margin
  canvas dark around the white page — @media print now forces :root
  color-scheme light; the fix targeted the right layer even though
  the viewport screenshot came back byte-identical — the ring was a
  PDF page-margin artifact only the rasterized-corner sampling could
  see) + the false auto-fill invariants ("≤4 rests per fill" holds
  only to 7/4 — 8/4 + a sixteenth leaves FIVE rests, 16/4 seven; sub-
  16th residuals ARE reachable — the toolbar triplet toggle is an
  entry path — and NOT epsilon-bounded; comments corrected + the
  truth pinned in tests) + the stale captures (p3-r-01/p3-r-06
  predated the live Print slot — regenerated; HEAD-built-now ==
  my-build capture proved staleness, not the change) + the latent
  stray-placement bug (canvas-mounted dialogs bubbled clicks through
  to the P1.6 placement handler — auto-fill made the stray measure-
  completing; the ContextMenu precedent: the dialog root stops
  propagation). P3.8 (hardening) + close: the boot-state race family
  (0cbb466/828d776 — see "what we learned" below) + the lint
  binding (58be8a9) + the mtrk% teardown leak (36c4e29 — see below).
- **What we learned:** reviewer-as-oracle holds at phase scale — every
  defect above was reviewer-demonstrated before the fix, and the
  regression discipline held (each fix lands with a test that fails
  against the pre-fix code first where a test surface exists);
  PIXEL-SAMPLING catches what e2e cannot — the print dark ring was
  invisible to the viewport screenshot (byte-identical before/after):
  the e2e pins what's observable in the DOM, the print surface lives
  below it, and only the rasterized-PDF corner sampling (poppler +
  ImageMagick) caught it — the manual verification stays recorded in
  the demo README (the host dependency stays out of the portable
  suite); the BOOT-STATE RACE family — boot() is fire-and-forget and
  the FR-1.2.3 status vocabulary carries no "booting" state, so
  "Synced" renders while the first-login full fetch is still in
  flight: three test sites read the cache one-shot and raced it
  (cross-browser-proof B-side, the sharing grant flow + download
  toggles, the conflict-proof latent twin). The fix polls the
  ARTIFACT (the cache record IS the hydration precondition —
  waitForSongInCache), not the status word; a real regression still
  fails loudly at the timeout. The app-side observation stays
  recorded, NOT fixed: the status can read "Synced" during the
  initial pull — no data loss (the pull is a fetch, not a save); a
  "booting" state would be an FR-1.2.3 vocabulary change, a product
  decision, not a gate one-liner. Ledger numbers come from artifacts,
  not memory — the pin-count reconciliation (23/25/27), the Man-
  NoPower export-survival overclaim, and the close gate numbers below
  (measured fresh at the gate battery, not carried from chunk
  reports); and the teardown LIKE list is a CONTRACT that the close
  had to re-enforce (below) — a best-effort teardown that swallows
  errors cannot be verified by runs alone.
- **Owner decisions recorded (gate review, 2026-12-21, verbatim):**
  1. **P3.7 crash reporting = NONE** — no crash-reporting integration
     in v1. The 01 "revisit before 1.0" checkpoint (resolved v0.7) is
     exercised HERE: the revisit happened, the outcome is "none", no
     implementation work ships; re-opening is a 01 decision change.
  2. **P3.6 Q1 fret-pad usability bar = WAIVED by the owner** on the
     committed prototype evidence (gate-process step 4 — an owner-
     approved exception naming the evidence
     `specs/fixtures/demos/p3/responsive/` — 44px targets, no-scroll
     dock, real hasTouch tap cycles asserted, the 320px wrap escape
     hatch — and the waived bar wording "5 users place 10 notes
     error-free on a phone-width viewport, recorded as P3.6 exit
     evidence"). Recorded in the Responsive exit box above; never a
     silent waiver.
  3. **FR-8.1.3 custom-tuning editor UI = SCHEDULED INTO P4** — the
     P4 candidate list gains the item; the stale "lands with P3.6"
     lineage is corrected (the P1-exit wording + the P4 list; the P3.8
     triage commit 3e1c5c2 already corrected the code/UI claims — the
     Sidebar note, the module docs, the editorStore comment). The
     notes §19g "stay P3.6" line is superseded by this record.
- **§18e polyphonic disposition (recorded explicitly — never silently
  dropped):** DEFERRED — a MODEL decision (multi-voice representation,
  or an import-time clamp mirroring §16e; the v1 single-voice model —
  03 Q1 — cannot carry polyphonic stacks), LOUD BY DESIGN (the
  layoutTrack overfull guard fails loudly; the serializer clamps on
  export §16e; the e2e suite deliberately avoids importing a
  polyphonic file through the UI — notes §18e/§19f). P3.3 surfaced
  it; P3.4 kept the guard untouched; the multi-track exit box carries
  the wording delta that follows from it.
- **OQ-1..OQ-5 status: OPEN** — the owner TablEdit verification paths
  are documented in notes §17c (each question names the exact check
  the owner can run in TablEdit v3.05 a1). The FR-12.6 glyph
  vocabulary additions shipped at P3.2 are OWNER-QUESTION-BACKED
  DELTAS (the 05 FR-12.6 amendment — tremolo-bar double arrow,
  unpinned effects get NO mark, slide = straight, h/p/s join the
  previous note, the bend stroke through the lines) pending those
  pins. They are recorded as deltas, not final pins.
- **ER-1 ledger debt (explicit, not silently dropped):** the
  regenerated artifact `er1-family-a-debt-ThereIsPower.tef` (P3.3 §18c
  regeneration — 665 bytes differ; still 7140 bytes; the §6 tbed pin
  intact) has STALE Phase-2 owner evidence — the owner re-open in
  TablEdit for THIS file is an OPEN owner action at close (the P3
  gate decisions did not include it; `ER1-CHECKLIST.md` records the
  re-open steps + the spot-check). The other three ER-1 artifacts are
  byte-identical to Phase-2 — their 2026-12-21 evidence stands.
- **Soak-start note (v1.0.0 posture):** the ≥2-week soak BEGINS at
  the `v0.3.0` tag (cut on `main` after merge at the orchestrator's
  direction). `v1.0.0` is declared after ≥2 weeks of soak with zero
  known S1 bugs (S1 per the quality-gates box) — the declaration is
  OUT of the phase-close effort (owner: stop after P3 approval; ≥2
  weeks is calendar time, not a commit). The versioning note at the
  top of this doc carries the same rule.
- **The teardown contract, re-enforced at close (hygiene commit
  36c4e29):** the P3.4 multitrack proof introduced
  `uniqueUsername('mtrk')` WITHOUT joining the teardown LIKE list —
  the EXACT tefopt% leak class the P2 phase-close hygiene commit
  fixed (that commit recorded the contract: every prefix
  uniqueUsername() is called with lives in the list). Verified live
  at close: 31 mtrk rows across the P3 dev sessions; swept 31 → 0,
  no orphan songs (FK cascade check). Two latent defects surfaced
  while proving the fix: the LIKE SQL had 3 placeholders while the
  param list now carries 4 (PDO threw on EVERY prefix sweep — and the
  best-effort catch swallowed it; the SQL now carries 4 placeholders,
  php -l verified), and the silent catch is itself the lesson —
  best-effort must not mask test results (no throw — exit code
  untouched), but it must not be SILENT either: the catch now logs
  to stderr. The multitrack spec re-run proves the sweep end-to-end
  (run + teardown → 0 rows).
- **Chunk mapping:** P3.2 techniques (model → layout band → glyph
  rendering → entry UX → round-trip evidence → showcase + captures →
  notes §17 → review round 891423d); P3.3 chords (model + library →
  TEF decode/serialize both directions → rendering + sidebar library
  - entry UX + e2e → edge clamp + demo captures → notes §18 → review
    round bac2ebf); P3.4 multi-track & song structure (core commands +
    store → sidebar track management + migration UI → mid-song ts/key
    entry + change markers → multi-track fixture + e2e proofs → re-
    import temp-path fix → notes §19 → review round a71b4e2); P3.5
    sharing (server endpoints + public surfaces → the 140-check
    integration suite → app ShareDialog + LearnView → mock parity +
    contract docs → review rounds a61a868/8adeabd/06f3187/196590b);
    P3.6 responsive & polish (auto-fill → capo UX finalization → stray-
    placement fix → themes → responsive + fret pad + print stylesheet
    → P1-walkthrough unbreak → review round 05d707c); P3.7 crash-
    reporting checkpoint (decision NONE — this record, no code); P3.8
    hardening (stress harness → perf evidence + Lighthouse artifacts →
    format sweep → docs pass → triage → the boot-state race fixes
    0cbb466/828d776); close (lint fix 58be8a9, teardown hygiene
    36c4e29, this gate record + the spec-sync + the version bump).
- **Gate numbers at close (measured fresh at the gate battery, not
  carried from chunk reports):** 1500 unit tests / 79 files;
  coverage 90.84% stmts / 89.3% branches / 93.12% functions / 90.84%
  lines on the gate scope (≥80 gate); 75/75 default e2e; 34/34 sync
  e2e (real backend); server suites 716 checks (PHP unit 200 + smoke
  32 + auth 114 + songs 163 + account 60 + share 147); mock smoke
  150/150; conflict-proof 3/3 re-runs; lint/typecheck/build/
  format:check clean. NFR-2 multi-track max 34.3 ms vs the 50 ms
  bound; FCP 754 ms vs the 2000 ms bound; bundle 97.83 kB vs the
  250 KB budget (docs/performance-p3-8.md). The repo has no remote —
  the first green remote PR stays the P0-gate record (Phase 0 note).
