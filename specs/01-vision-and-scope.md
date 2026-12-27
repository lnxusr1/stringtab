---
status: active
description: Vision, scope, target users, and success criteria for the tab editor app (v1 = Phase 3 plus the post-Phase-3 soak; 06).
---

# 01 — Vision & Scope

Doc revision: v0.20

## Vision

A free, offline-capable tab editor that runs entirely in the browser, works
like tunefox.com, targets **TablEdit (tabledit.com) as the functionality
baseline**, and keeps the user's song library in **their app account on our
servers** — log in from any browser and the library is there. Songs remain
portable via `.tef` files, and the editor keeps working offline with a local
cache that syncs when back online.

## References / inspiration

- **TablEdit (tabledit.com)** — functionality baseline: multi-instrument
  tab editing (guitar, bass, mandolin, banjo, piano, …), `.tef` format,
  playback, chords/lyrics. We match its core editing model, not its UI.
- **tunefox.com** — UX reference for the browser-based editing experience.
- **TuxGuitar** — optional secondary reader/writer oracle (see 04).

## Target users

1. **Casual player** — writes down tabs for songs they're learning, wants it
   on their phone and laptop without installing anything, and expects the
   same library on both when they log in.
2. **Tab author** — maintains a personal library of dozens of songs, edits
   and re-exports them, occasionally shares `.tef` files.
3. **Power user** — cares about notation fidelity: time signatures, tempo
   maps, effects (bends, slides, hammer-ons), multi-track songs.

## Core value propositions

- **Zero install**: a URL is all that's needed (PWA); works offline after
  first load.
- **Library that follows you**: server-backed accounts — log in through any
  browser and your song library is there; offline cache keeps editing
  working without a connection.
- **Standard interchange**: load and save `.tef` (TablEdit format) so tabs
  can move to/from the existing ecosystem independently of our servers.

## In scope (v1)

- **Multi-instrument tab editor.** Minimum instrument set:
  - **Guitar** (6-string; tunings incl. Drop D, open tunings; capo)
  - **Bass guitar** (4/5/6-string)
  - **Mandolin** (4 courses / 8 strings — Standard GDAE + octave
    variants; presets pinned in 05 FR-8.1.2)
  - **Banjo** (5-string w/ drone + 4-string; Open G `gDGBD`
    corpus-standard, GDAE variant — presets pinned in 05 FR-8.1.2; the
    4-string entry ships once its pitches are confirmed — not required
    for the P1 demo bar, 05 FR-8.1.2/06 P1 exit)
  - Common fretted-instrument features: notes, rests, string/fret entry,
    basic techniques (bends, slides, hammer-ons, pull-offs, vibrato), bar
    lines, time signatures, key signatures, tempo.
- Library: create / rename / delete / search songs; **server-backed
  accounts** — register/log in from any browser; library synced via the
  LAMP backend; local offline cache with sync queue. **Login is required to
  create or edit** (no guest editing).
- Identity: users are identified by a **username** (Linux-style rules,
  permanent — 05 Q9) forming the owner component of share URLs
  (`/@<username>/<song-slug>`; the song slug is a separate field — 03);
  **email is required** at registration (verified via link) and used for
  password reset, delivered via the LAMP host's Gmail SMTP relay.
- Sharing (read-only): make a song **public** (link-only for now) or
  **share it with specific users**; anonymous visitors can view
  public tabs to learn to play (user-granted tabs require the grantee's
  session — 05 FR-10.2.5; no editing). `.tef` download is
  enabled by default, disableable per song or account-wide. See 05 F10.
- File I/O: import `.tef` (TablEdit format), export `.tef`, plus "Save As"
  download (the per-song "Download .tef" of 05 FR-2.2.1).
- Chords: chord symbols + diagram library on any track (v1 scope — 05
  F11). Lyrics and drum/percussion tracks are deferred to v2.
- PWA: installable, offline-first app shell; cached library + queued edits
  when offline.
- Backend (LAMP on our infrastructure): accounts (username/password +
  verified email) and song library API are **core to v1** (Phase 2 in the
  roadmap); see 02/03. Open signup at launch (01 Q7 resolved) with email
  verification + auth rate limiting.

## Explicitly out of scope (v1)

- Real-time collaboration / multiplayer editing.
- Audio playback of tabs (MIDI rendering) — deferred; see roadmap Phase 4.
- Merging simultaneous edits to the same song — v1 uses
  optimistic-concurrency conflict resolution (409 + explicit user
  choice: keep server / overwrite with mine — 02 §Sync model); true
  collaborative merging is out.
- Passwordless/passkey login — username/password first; passkeys a later
  option.
- Lyrics and drum/percussion tracks — deferred to v2 (post-1.0; see 06
  backlog). Chords are in v1 scope.
- Standard staff notation for fretted instruments — deferred.
- Piano/keyboard instrument support — **removed from scope in v0.11**
  (uncommon for tab apps); revisit on demand (06 post-v1 backlog). The
  keyboard-instrument extension point stays reserved in the architecture
  (02/03).
- Additional instruments beyond the minimum set (fiddle, ukulele, dulcimer,
  accordion…) — the instrument model must make adding them cheap.
- Mobile native apps — the PWA covers mobile browsers.
- Localization — English-only UI for v1 (resolved v0.7).
- Monetization, ads. Telemetry: none at launch — server-side error logs
  only; crash reporting (e.g. self-hosted Sentry) to be revisited before
  1.0 (resolved v0.7).

## Success criteria (v1)

- A user can register an account, write a 2-minute 4-string bass tab, then
  **log in from a second browser/device and find the song in their
  library**.
- An owner can make a song public — an **anonymous visitor can open it
  and read the tab without an account** — or share it with a named user,
  who opens it after logging in (05 FR-10.2.5).
- A user can edit offline (no network); on reconnect the edits sync to the
  server without data loss, and the offline session survives a reload.
- A `.tef` file exported by the app opens in TablEdit without errors, and a
  typical TablEdit `.tef` (guitar, bass, mandolin, banjo) opens in the app
  with the content rendered correctly. (Corpus dependency satisfied:
  ≥2 samples per instrument — see ANALYSIS.md coverage, P0.3 done.)
- Each minimum instrument (guitar, bass, mandolin, banjo) has a working
  tuning preset and a round-trip test file.
- First paint (Lighthouse **First Contentful Paint** — FCP; metric pinned
  round 13) < 2s on a mid-range phone over 4G — measured via a Lighthouse
  mobile run: Lighthouse is a devDependency whose exact version is
  recorded at P0.5 alongside the lockfiles (02 §Tech stack), using a
  named device descriptor and throttling preset — **Moto G Power** +
  'Slow 4G' (exact identifiers recorded at P0.5 with the pinned
  version; custom deviceEmulation/throttling config if not built-in),
  during the Phase 3 hardening pass (06 P3.8); app shell fully cached
  for offline use after one visit.

## Open Questions

- [x] Q1: ~~`.tef` dialect target~~ — **resolved in v0.12 (v0.10 partial
      resolution completed):** two families observed in the corpus (04 +
      ANALYSIS.md); **import both; export target = Family A ("tbed")**.
      Decision rule (approved): the exact Family A variant — including the
      `tbed`/`debt` magic/endian question — and the Family B
      import-tolerance priority (input: 04 Q2 writer attribution) are pinned
      in `tef-format-notes.md` after the P0.2b measure-by-measure decode,
      before P2.7 serializer work starts. Empirical confirmation (P0.2
      decoding + TablEdit cross-check, owner has TablEdit) is execution work
      gated in 06 (P0.2 output → P2.7 gate), not an open question here; if
      decode contradicts the Family A export choice, this doc is amended.
- [x] Q2: ~~Drum/percussion tracks in v1~~ — **resolved in v0.6: deferred
      to v2** (post-1.0 backlog, 06).
- [x] Q3: ~~Product name~~ — **resolved in v0.15: StringTab**
      (`stringtab.com`). History: "TabForge" rejected (v0.7 — domain
      parked/for sale, name scattered on GitHub); shortlist re-verified
      2026-12-20 via .com RDAP (no DNS records alone is NOT evidence of
      availability): `fretly.com` registered since 2009 (consistent with
      Fretly Inc, a social-screening company — trademark risk) and
      `fretbook.com` recently registered (2026-07), both dropped;
      `stringtab.com` unregistered per RDAP and chosen. Settled ahead of
      the binding deadline (before P1.8): the IndexedDB store name (03)
      is `stringtab` and ships with local persistence in P1.8 (Phase 1
      closes with tag `v0.1.0`); the backup `format` string (03, lands
      P2.9) is `stringtab-backup`. Remaining pre-launch tasks: confirm
      the domain at a registrar and run the trademark search.
- [x] Q4: ~~Piano notation style~~ — **withdrawn in v0.11: piano removed
      from scope** (see out of scope). The grand-staff/two-Voice design is
      preserved in 03 Q3 as the reference if piano is ever revisited.
- [x] Q5: ~~Guest mode~~ — **resolved in v0.4: no guest editing.** Login is
      required to create/edit songs; anonymous users get read-only access to
      public songs to learn to play (user-granted tabs require the grantee's
      session — 05 F10, FR-10.2.5).
- [x] Q6: ~~Password reset~~ — **resolved in v0.5: the host cannot send
      mail directly but can relay via a Gmail login** — self-service reset
      emails are feasible (Gmail SMTP relay + app password).
- [x] Q7: ~~Registration policy~~ — **resolved in v0.6: open signup at
      launch**, with mandatory email verification (Gmail SMTP relay) and auth
      rate limiting as abuse controls.
